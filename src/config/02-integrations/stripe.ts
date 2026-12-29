import Stripe from "stripe";
import { env, isStripeConfigured } from "../01-core/env.js";
import { AppError } from "../../middleware/error.middleware.js";

let stripeInstance: Stripe | null = null;

export function getStripeClient(): Stripe {
  if (!isStripeConfigured) {
    throw new AppError(
      503,
      "Stripe payment gateway is not configured. Set STRIPE_SECRET_KEY in server/.env."
    );
  }

  if (!stripeInstance) {
    stripeInstance = new Stripe(env.STRIPE_SECRET_KEY);
  }

  return stripeInstance;
}
