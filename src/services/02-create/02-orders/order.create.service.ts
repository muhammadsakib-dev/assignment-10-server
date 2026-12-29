import mongoose from "mongoose";
import type Stripe from "stripe";
import { env } from "../../../config/01-core/env.js";
import { logger } from "../../../config/01-core/logger.js";
import { getStripeClient } from "../../../config/02-integrations/stripe.js";
import { AppError } from "../../../middleware/error.middleware.js";
import { OrderModel } from "../../../models/index.js";
import type { CheckoutInput } from "../../../types/index.js";
import { roundCurrency, toObjectId } from "../../01-shared/helper.js";
import {
  finalizePaidOrderAtomic,
  prepareAndCreatePendingOrder,
} from "./order.shared.js";
import { initiateSslcommerzCheckout } from "./sslcommerz.create.service.js";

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

function isTrustedStripeCheckoutUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      parsed.protocol === "https:" &&
      (host === "stripe.com" || host.endsWith(".stripe.com"))
    );
  } catch {
    return false;
  }
}

export async function finalizePaidStripeSession(
  session: Stripe.Checkout.Session
) {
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

  return finalizePaidOrderAtomic({
    orderId: orderObjectId,
    transactionId,
    gateway: "stripe",
    chargedAmount: roundCurrency(actualCents / 100),
    chargedCurrency: "USD",
    gatewaySummary: {
      paymentIntentId: transactionId,
      paymentMethodType: session.payment_method_types?.[0] ?? "card",
      gatewayStatus: session.payment_status,
    },
  });
}

export async function initiateStripeCheckout(
  buyerId: string,
  buyerEmail: string,
  input: CheckoutInput
) {
  // Verify payment gateway availability BEFORE creating any Order document
  const stripe = getStripeClient();

  const { order, orderItems, subtotal, totalDiscount, totalAmount } =
    await prepareAndCreatePendingOrder(buyerId, buyerEmail, input, {
      paymentGateway: "stripe",
      gatewayCurrency: "USD",
    });

  order.gatewayAmount = totalAmount;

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
    logger.error(
      { err: stripeErr, orderNumber: order.orderNumber },
      "Stripe session creation failed"
    );
    throw new AppError(
      502,
      "Unable to initiate payment session. Please try again."
    );
  }

  if (!isTrustedStripeCheckoutUrl(session.url)) {
    await OrderModel.deleteOne({ _id: order._id });
    logger.error(
      { orderNumber: order.orderNumber },
      "Stripe Checkout session returned missing or untrusted URL"
    );
    throw new AppError(
      502,
      "Stripe did not return a valid checkout URL. Please try again."
    );
  }

  order.stripeSessionId = session.id;
  await order.save();

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    gateway: "stripe" as const,
    checkoutUrl: session.url as string,
    sessionId: session.id,
    summary: {
      subtotal,
      discountAmount: totalDiscount,
      totalAmount,
      gatewayAmount: totalAmount,
      gatewayCurrency: "USD",
    },
  };
}

export async function initiateCheckout(
  buyerId: string,
  buyerEmail: string,
  buyerName: string,
  input: CheckoutInput
) {
  if (input.gateway === "sslcommerz") {
    return initiateSslcommerzCheckout(buyerId, buyerEmail, buyerName, input);
  }
  return initiateStripeCheckout(buyerId, buyerEmail, input);
}

export async function verifyStripePaymentSession(
  buyerId: string,
  sessionId: string
) {
  const stripe = getStripeClient();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (err: unknown) {
    const stripeErr = err as { statusCode?: number; type?: string };
    if (
      stripeErr?.statusCode === 404 ||
      stripeErr?.type === "StripeInvalidRequestError"
    ) {
      throw new AppError(404, "Payment session not found");
    }
    logger.error({ err }, "Failed to retrieve Stripe session");
    throw new AppError(
      502,
      "Unable to verify payment session with Stripe right now."
    );
  }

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
