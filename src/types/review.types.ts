import type { Types } from "mongoose";

export interface IReview {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  orderId: Types.ObjectId;
  rating: number;
  comment: string;
  isRemoved: boolean;
  moderationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateReviewInput {
  productId: string;
  rating: number;
  comment: string;
}

export interface UpdateReviewInput {
  rating?: number;
  comment?: string;
}
