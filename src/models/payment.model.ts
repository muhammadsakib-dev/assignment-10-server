import { Schema, model } from "mongoose";
import type { IPayment } from "../types/index.js";

const gatewaySummarySchema = new Schema(
  {
    paymentIntentId: { type: String, trim: true },
    paymentMethodType: { type: String, trim: true },
    gatewayStatus: { type: String, trim: true },
  },
  { _id: false }
);

const paymentSchema = new Schema<IPayment>(
  {
    transactionId: { type: String, required: true, unique: true, trim: true },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    gateway: {
      type: String,
      enum: ["stripe", "sslcommerz"],
      default: "stripe",
      required: true,
    },
    amount: { type: Number, required: true, min: 0 },
    currency: {
      type: String,
      default: "USD",
      uppercase: true,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "paid", "failed", "cancelled"],
      default: "pending",
      required: true,
    },
    validatedAt: { type: Date },
    gatewaySummary: { type: gatewaySummarySchema },
  },
  {
    timestamps: true,
    collection: "payments",
  }
);

paymentSchema.index({ orderId: 1 });
paymentSchema.index({ buyerId: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });

export const PaymentModel = model<IPayment>("Payment", paymentSchema);
