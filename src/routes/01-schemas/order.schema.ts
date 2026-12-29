import { z } from "zod";
import { objectIdSchema } from "./common.schema.js";

const stripeSessionIdRegex = /^cs_(test|live)_[a-zA-Z0-9_-]+$/;
const orderNumberRegex = /^PM-\d{8}-[A-F0-9]{6}$/;

export const checkoutBodySchema = z.object({
  items: z
    .array(
      z.object({
        productId: objectIdSchema,
      })
    )
    .min(1, "At least one product is required for checkout")
    .max(20),
  gateway: z.enum(["stripe", "sslcommerz"]).default("stripe"),
});

export const orderNumberParamSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(orderNumberRegex, "Invalid PixelMart order number format"),
});

export const verifyPaymentBodySchema = z.object({
  sessionId: z
    .string()
    .trim()
    .regex(stripeSessionIdRegex, "Invalid Stripe Checkout Session ID format"),
});

export const cancelPaymentBodySchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(orderNumberRegex, "Invalid PixelMart order number format"),
});
