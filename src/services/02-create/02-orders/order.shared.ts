import crypto from "node:crypto";
import type mongoose from "mongoose";
import { logger } from "../../../config/01-core/logger.js";
import { AppError } from "../../../middleware/error.middleware.js";
import { OrderModel, PaymentModel, ProductModel } from "../../../models/index.js";
import type {
  CheckoutInput,
  IOrderItem,
  PaymentGateway,
} from "../../../types/index.js";
import {
  calculateItemPricing,
  getBlockedSellerIds,
  roundCurrency,
  toObjectId,
} from "../../01-shared/helper.js";

export function generateOrderNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `PM-${datePart}-${randomPart}`;
}

export async function prepareAndCreatePendingOrder(
  buyerId: string,
  buyerEmail: string,
  input: CheckoutInput,
  gatewayMeta: {
    paymentGateway: PaymentGateway;
    gatewayAmount?: number;
    gatewayCurrency?: string;
  }
) {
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

  // Cancel stale/superseded pending checkouts for the same buyer & items to avoid duplicate pending orders
  await OrderModel.updateMany(
    {
      buyerId: buyerObjectId,
      paymentStatus: "pending",
      "items.productId": { $in: productObjectIds },
    },
    { $set: { paymentStatus: "cancelled", orderStatus: "cancelled" } }
  );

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
    paymentGateway: gatewayMeta.paymentGateway,
    ...(gatewayMeta.gatewayAmount !== undefined
      ? { gatewayAmount: gatewayMeta.gatewayAmount }
      : {}),
    ...(gatewayMeta.gatewayCurrency
      ? { gatewayCurrency: gatewayMeta.gatewayCurrency }
      : {}),
  });

  return { order, orderItems, subtotal, totalDiscount, totalAmount };
}

export async function finalizePaidOrderAtomic(params: {
  orderId: mongoose.Types.ObjectId;
  transactionId: string;
  gateway: PaymentGateway;
  chargedAmount: number;
  chargedCurrency: string;
  gatewaySummary: {
    paymentIntentId?: string;
    paymentMethodType?: string;
    gatewayStatus?: string;
  };
}) {
  // Atomic guard ensures idempotency even if callback/IPN/verify execute more than once
  const updatedOrder = await OrderModel.findOneAndUpdate(
    { _id: params.orderId, paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        orderStatus: "completed",
        paymentGateway: params.gateway,
        transactionId: params.transactionId,
        paidAt: new Date(),
      },
    },
    { returnDocument: "after" }
  );

  if (!updatedOrder) {
    // Ensure idempotent Payment audit record exists even if a prior attempt crashed after marking Order paid
    const existingPaid = await OrderModel.findById(params.orderId)
      .select("-items.commission -items.netEarnings -stripeSessionId -__v")
      .lean();
    if (existingPaid && existingPaid.paymentStatus === "paid") {
      await PaymentModel.findOneAndUpdate(
        { transactionId: params.transactionId },
        {
          $setOnInsert: {
            transactionId: params.transactionId,
            orderId: existingPaid._id,
            buyerId: existingPaid.buyerId,
            gateway: params.gateway,
            amount: roundCurrency(params.chargedAmount),
            currency: params.chargedCurrency.toUpperCase(),
            status: "paid",
            validatedAt: new Date(),
            gatewaySummary: params.gatewaySummary,
          },
        },
        { upsert: true }
      );
    }
    return existingPaid;
  }

  await PaymentModel.findOneAndUpdate(
    { transactionId: params.transactionId },
    {
      $setOnInsert: {
        transactionId: params.transactionId,
        orderId: updatedOrder._id,
        buyerId: updatedOrder.buyerId,
        gateway: params.gateway,
        amount: roundCurrency(params.chargedAmount),
        currency: params.chargedCurrency.toUpperCase(),
        status: "paid",
        validatedAt: new Date(),
        gatewaySummary: params.gatewaySummary,
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  await Promise.all(
    updatedOrder.items.map((item) =>
      ProductModel.findByIdAndUpdate(item.productId, {
        $inc: { totalSales: item.quantity },
      })
    )
  );

  logger.info(
    {
      orderNumber: updatedOrder.orderNumber,
      gateway: params.gateway,
      transactionId: params.transactionId,
    },
    "Payment verified and order completed"
  );

  return OrderModel.findById(params.orderId)
    .select("-items.commission -items.netEarnings -stripeSessionId -__v")
    .lean();
}
