import { Schema, model } from "mongoose";
import type { IReview } from "../types/index.js";

const reviewSchema = new Schema<IReview>(
  {
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, required: true, trim: true, maxlength: 1500 },
    isRemoved: { type: Boolean, default: false, required: true },
    moderationReason: { type: String, trim: true, maxlength: 500 },
  },
  {
    timestamps: true,
    collection: "reviews",
  }
);

reviewSchema.index({ productId: 1, buyerId: 1 }, { unique: true });
reviewSchema.index({ productId: 1, isRemoved: 1, createdAt: -1 });
reviewSchema.index({ sellerId: 1, isRemoved: 1, rating: 1 });
reviewSchema.index({ buyerId: 1, createdAt: -1 });

export const ReviewModel = model<IReview>("Review", reviewSchema);
