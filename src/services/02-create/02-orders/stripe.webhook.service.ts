import mongoose from "mongoose";
import type Stripe from "stripe";
import { env, isStripeWebhookConfigured } from "../../../config/01-core/env.js";
import { logger } from "../../../config/01-core/logger.js";
import { getStripeClient } from "../../../config/02-integrations/stripe.js";
import { AppError } from "../../../middleware/error.middleware.js";
import { OrderModel } from "../../../models/index.js";
import type { PaymentStatus } from "../../../types/index.js";
import { toObjectId } from "../../01-shared/helper.js";
import { finalizePaidStripeSession } from "./order.create.service.js";

export async function cancelPendingStripeOrder(
  buyerId: string,
  orderNumber: string
): Promise<{
  orderNumber: string;
  status: PaymentStatus;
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

  if (order.paymentGateway !== "stripe") {
    throw new AppError(
      400,
      "Only pending Stripe orders can be cancelled through this endpoint"
    );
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
      logger.error(
        { err: retrieveErr, orderNumber: order.orderNumber },
        "Unable to verify Stripe Checkout session before cancelling order"
      );
      throw new AppError(
        502,
        "Unable to verify payment status with Stripe right now. Please retry cancellation shortly."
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

export async function handleStripeWebhookEvent(
  rawBody: Buffer,
  signatureHeader: string | undefined
): Promise<{ received: boolean; eventType: string }> {
  if (!isStripeWebhookConfigured) {
    throw new AppError(
      503,
      "Stripe webhook endpoint is not configured. Set STRIPE_WEBHOOK_SECRET in server/.env."
    );
  }

  if (!signatureHeader || signatureHeader.trim().length === 0) {
    throw new AppError(400, "Missing Stripe-Signature header");
  }

  const stripe = getStripeClient();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      rawBody,
      signatureHeader,
      env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err: unknown) {
    logger.warn({ err }, "Stripe webhook signature verification failed");
    throw new AppError(400, "Invalid Stripe webhook signature");
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        await finalizePaidStripeSession(session);
      }
      break;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = session.metadata?.orderId;
      if (orderId && mongoose.isValidObjectId(orderId)) {
        const nextStatus =
          event.type === "checkout.session.async_payment_failed"
            ? "failed"
            : "cancelled";
        await OrderModel.findOneAndUpdate(
          {
            _id: toObjectId(orderId, "orderId"),
            stripeSessionId: session.id,
            paymentStatus: "pending",
          },
          { $set: { paymentStatus: nextStatus, orderStatus: "cancelled" } }
        );
      }
      break;
    }
    default:
      break;
  }

  return { received: true, eventType: event.type };
}
