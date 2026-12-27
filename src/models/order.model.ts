import { Schema, model } from "mongoose";
import type { IOrder, IOrderItem } from "../types/index.js";

const orderItemSchema = new Schema<IOrderItem>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    productName: { type: String, required: true, trim: true },
    thumbnail: { type: String, required: true, trim: true },
    regularPrice: { type: Number, required: true, min: 0 },
    effectivePrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, default: 1 },
    grossSale: { type: Number, required: true, min: 0 },
    commission: { type: Number, required: true, min: 0 },
    netEarnings: { type: Number, required: true, min: 0 },
    lastDownloadedAt: { type: Date },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true, trim: true },
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    buyerEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, required: true, min: 0, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed", "cancelled"],
      default: "pending",
      required: true,
    },
    orderStatus: {
      type: String,
      enum: ["pending", "completed", "cancelled"],
      default: "pending",
      required: true,
    },
    paymentGateway: {
      type: String,
      enum: ["stripe", "sslcommerz"],
      default: "stripe",
    },
    gatewayAmount: { type: Number, min: 0 },
    gatewayCurrency: { type: String, uppercase: true, trim: true },
    transactionId: { type: String, trim: true },
    stripeSessionId: { type: String, trim: true },
    paidAt: { type: Date },
  },
  {
    timestamps: true,
    collection: "orders",
  }
);

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ buyerEmail: 1 });
orderSchema.index({ "items.sellerId": 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ "items.productId": 1, paymentStatus: 1 });
orderSchema.index({ paymentStatus: 1, orderStatus: 1, createdAt: -1 });
orderSchema.index({ stripeSessionId: 1 }, { sparse: true });

export const OrderModel = model<IOrder>("Order", orderSchema);
