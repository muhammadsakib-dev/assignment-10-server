import crypto from "node:crypto";
import mongoose from "mongoose";
import type Stripe from "stripe";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { getStripeClient } from "../../config/stripe.js";
import { AppError } from "../../middleware/error.middleware.js";
import { OrderModel, PaymentModel, ProductModel } from "../../models/index.js";
import type { CheckoutInput, IOrderItem } from "../../types/index.js";
import {
  calculateItemPricing,
  getBlockedSellerIds,
  roundCurrency,
  toObjectId,
} from "../helper.js";

function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `PM-${datePart}-${randomPart}`;
}

function getSafeStripeProductImages(thumbnail: string): string[] {
  const trimmed = thumbnail.trim();
  if (!trimmed || trimmed.length > 2048) {
    return [];
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? [parsed.toString()] : [];
  } catch {
    return [];
  }
}

export async function initiateStripeCheckout(
  buyerId: string,
  buyerEmail: string,
  input: CheckoutInput
) {
  // Verify payment gateway availability BEFORE creating any Order document
  const stripe = getStripeClient();

  const uniqueIds = Array.from(
    new Set(input.items.map((item) => item.productId))
  );
  if (uniqueIds.length === 0) {
    throw new AppError(400, "Cart cannot be empty");
  }

  const productObjectIds = uniqueIds.map((id) => toObjectId(id, "productId"));
  const blockedSellerIds = await getBlockedSellerIds();

  const products = await ProductModel.find({
    _id: { $in: productObjectIds },
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  }).lean();

  if (products.length !== uniqueIds.length) {
    throw new AppError(
      400,
      "One or more selected products are unavailable, not approved, or from a suspended seller"
    );
  }

  const buyerObjectId = toObjectId(buyerId, "buyerId");

  // Prevent Buyers from accidentally paying twice for digital assets they already own
  const alreadyOwnedOrder = await OrderModel.exists({
    buyerId: buyerObjectId,
    paymentStatus: "paid",
    "items.productId": { $in: productObjectIds },
  });
  if (alreadyOwnedOrder) {
    throw new AppError(
      409,
      "You already own one or more products in your cart. Visit My Purchases to download them."
    );
  }

  const orderItems: IOrderItem[] = [];
  let subtotal = 0;
  let totalDiscount = 0;
  let totalAmount = 0;

  for (const product of products) {
    if (product.sellerId.toString() === buyerId) {
      throw new AppError(400, "You cannot purchase your own digital product");
    }

    const pricing = calculateItemPricing(
      product.regularPrice,
      product.discountPrice
    );

    subtotal = roundCurrency(subtotal + product.regularPrice);
    totalDiscount = roundCurrency(totalDiscount + pricing.discountAmount);
    totalAmount = roundCurrency(totalAmount + pricing.effectivePrice);

    orderItems.push({
      productId: product._id,
      sellerId: product.sellerId,
      productName: product.name,
      thumbnail: product.thumbnail,
      regularPrice: product.regularPrice,
      effectivePrice: pricing.effectivePrice,
      quantity: 1,
      grossSale: pricing.grossSale,
      commission: pricing.commission,
      netEarnings: pricing.netEarnings,
    });
  }

  if (totalAmount <= 0) {
    throw new AppError(400, "Order total must be greater than zero");
  }

  const orderNumber = generateOrderNumber();
  const order = await OrderModel.create({
    orderNumber,
    buyerId: buyerObjectId,
    buyerEmail: buyerEmail.toLowerCase(),
    items: orderItems,
    subtotal,
    discountAmount: totalDiscount,
    totalAmount,
    paymentStatus: "pending",
    orderStatus: "pending",
  });

  const orderMetadata = {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    buyerId,
  };

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: buyerEmail,
      line_items: orderItems.map((item) => ({
        quantity: item.quantity,
        price_data: {
          currency: "usd",
          unit_amount: Math.round(item.effectivePrice * 100),
          product_data: {
            name: item.productName,
            images: getSafeStripeProductImages(item.thumbnail),
          },
        },
      })),
      metadata: orderMetadata,
      payment_intent_data: {
        metadata: orderMetadata,
      },
      success_url: `${env.PAYMENT_SUCCESS_URL}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.PAYMENT_CANCEL_URL}?order=${order.orderNumber}`,
    });
  } catch (stripeErr: unknown) {
    await OrderModel.deleteOne({ _id: order._id });
    logger.error({ err: stripeErr, orderNumber }, "Stripe session creation failed");
    throw new AppError(
      502,
      "Unable to initiate payment session. Please try again."
    );
  }

  order.stripeSessionId = session.id;
  await order.save();

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    checkoutUrl: session.url,
    sessionId: session.id,
    summary: {
      subtotal,
      discountAmount: totalDiscount,
      totalAmount,
    },
  };
}

async function finalizePaidStripeSession(session: Stripe.Checkout.Session) {
  const orderId = session.metadata?.orderId;
  if (
    !orderId ||
    !mongoose.isValidObjectId(orderId) ||
    session.payment_status !== "paid"
  ) {
    return null;
  }

  const orderObjectId = toObjectId(orderId, "orderId");
  const existingOrder = await OrderModel.findById(orderObjectId).lean();
  if (!existingOrder) {
    return null;
  }

  // Strictly verify session binding, currency, and exact charged amount against the server Order
  const expectedCents = Math.round(existingOrder.totalAmount * 100);
  const actualCents = session.amount_total ?? -1;
  const currency = (session.currency ?? "").toLowerCase();

  if (
    existingOrder.stripeSessionId !== session.id ||
    actualCents !== expectedCents ||
    currency !== "usd"
  ) {
    logger.error(
      {
        orderId,
        expectedCents,
        actualCents,
        currency,
        sessionMatches: existingOrder.stripeSessionId === session.id,
      },
      "Stripe payment verification integrity mismatch"
    );
    throw new AppError(400, "Payment verification integrity check failed");
  }

  const transactionId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id ?? session.id;

  // Atomic guard ensures idempotency if verify endpoint is called multiple times
  const updatedOrder = await OrderModel.findOneAndUpdate(
    { _id: orderObjectId, paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        orderStatus: "completed",
        transactionId,
        paidAt: new Date(),
      },
    },
    { new: true }
  );

  if (!updatedOrder) {
    return OrderModel.findById(orderObjectId)
      .select("-items.commission -items.netEarnings -stripeSessionId -__v")
      .lean();
  }

  await PaymentModel.findOneAndUpdate(
    { transactionId },
    {
      $setOnInsert: {
        transactionId,
        orderId: updatedOrder._id,
        buyerId: updatedOrder.buyerId,
        gateway: "stripe",
        amount: roundCurrency(actualCents / 100),
        currency: "USD",
        status: "paid",
        validatedAt: new Date(),
        gatewaySummary: {
          paymentIntentId: transactionId,
          paymentMethodType: session.payment_method_types?.[0] ?? "card",
          gatewayStatus: session.payment_status,
        },
      },
    },
    { upsert: true, new: true }
  );

  await Promise.all(
    updatedOrder.items.map((item) =>
      ProductModel.findByIdAndUpdate(item.productId, {
        $inc: { totalSales: item.quantity },
      })
    )
  );

  logger.info(
    { orderNumber: updatedOrder.orderNumber, transactionId },
    "Stripe payment verified and order completed"
  );

  return OrderModel.findById(orderObjectId)
    .select("-items.commission -items.netEarnings -stripeSessionId -__v")
    .lean();
}

export async function verifyStripePaymentSession(
  buyerId: string,
  sessionId: string
) {
  const stripe = getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  const orderId = session.metadata?.orderId;
  if (!orderId || session.metadata?.buyerId !== buyerId) {
    throw new AppError(403, "Payment session does not belong to this user");
  }

  if (session.status === "expired") {
    if (mongoose.isValidObjectId(orderId)) {
      await OrderModel.findOneAndUpdate(
        {
          _id: toObjectId(orderId, "orderId"),
          buyerId: toObjectId(buyerId, "buyerId"),
          paymentStatus: "pending",
        },
        { $set: { paymentStatus: "cancelled", orderStatus: "cancelled" } }
      );
    }
    throw new AppError(
      400,
      "Checkout session has expired. Please start a new checkout."
    );
  }

  if (session.payment_status !== "paid") {
    throw new AppError(
      400,
      `Payment is not completed yet (status: ${session.payment_status})`
    );
  }

  const order = await finalizePaidStripeSession(session);
  if (!order) {
    throw new AppError(404, "Associated order not found");
  }

  return order;
}

export async function cancelPendingStripeOrder(
  buyerId: string,
  orderNumber: string
): Promise<{
  orderNumber: string;
  status: "cancelled" | "paid" | "failed" | "refunded" | "pending";
  alreadyPaid: boolean;
}> {
  const buyerObjectId = toObjectId(buyerId, "buyerId");
  const order = await OrderModel.findOne({
    orderNumber,
    buyerId: buyerObjectId,
  });

  if (!order) {
    throw new AppError(404, "Order not found");
  }

  if (order.paymentStatus === "paid") {
    return {
      orderNumber: order.orderNumber,
      status: "paid",
      alreadyPaid: true,
    };
  }

  if (order.paymentStatus !== "pending") {
    return {
      orderNumber: order.orderNumber,
      status: order.paymentStatus,
      alreadyPaid: false,
    };
  }

  if (order.stripeSessionId) {
    try {
      const stripe = getStripeClient();
      const session = await stripe.checkout.sessions.retrieve(
        order.stripeSessionId
      );

      // Guard against cancelling an order whose payment actually succeeded on Stripe
      if (session.payment_status === "paid") {
        await finalizePaidStripeSession(session);
        return {
          orderNumber: order.orderNumber,
          status: "paid",
          alreadyPaid: true,
        };
      }

      if (session.status === "open") {
        try {
          await stripe.checkout.sessions.expire(session.id);
        } catch (expireErr: unknown) {
          logger.warn(
            { err: expireErr, orderNumber: order.orderNumber },
            "Unable to expire open Stripe Checkout session during cancellation"
          );
        }
      }
    } catch (retrieveErr: unknown) {
      logger.warn(
        { err: retrieveErr, orderNumber: order.orderNumber },
        "Unable to retrieve Stripe Checkout session during order cancellation"
      );
    }
  }

  await OrderModel.findOneAndUpdate(
    { _id: order._id, paymentStatus: "pending" },
    { $set: { paymentStatus: "cancelled", orderStatus: "cancelled" } }
  );

  return {
    orderNumber: order.orderNumber,
    status: "cancelled",
    alreadyPaid: false,
  };
}
