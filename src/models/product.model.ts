import { Schema, model } from "mongoose";
import type { IProduct } from "../types/index.js";

const productSchema = new Schema<IProduct>(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    shortDescription: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    fullDescription: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8000,
    },
    thumbnail: { type: String, required: true, trim: true },
    previewImages: { type: [String], default: [] },
    // Hidden by default so private Google Drive file keys never leak in public queries;
    // unset when Admin rejects an unsold product and deletes its deliverable from Google Drive.
    fileStorageKey: {
      type: String,
      required: false,
      select: false,
    },
    pendingFileStorageKey: {
      type: String,
      select: false,
    },
    pendingFileType: {
      type: String,
      trim: true,
      uppercase: true,
      select: false,
    },
    pendingFileSize: {
      type: String,
      trim: true,
      select: false,
    },
    fileType: { type: String, required: true, trim: true, uppercase: true },
    fileSize: { type: String, required: true, trim: true },
    regularPrice: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, min: 0 },
    tags: { type: [String], default: [] },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "archived"],
      default: "pending",
      required: true,
    },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    totalSales: { type: Number, default: 0, min: 0 },
    averageRating: { type: Number, default: 0, min: 0, max: 5 },
    reviewCount: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    collection: "products",
  }
);

productSchema.index({
  name: "text",
  shortDescription: "text",
  fullDescription: "text",
  tags: "text",
});
productSchema.index({ status: 1, categoryId: 1, regularPrice: 1 });
productSchema.index({ status: 1, totalSales: -1 });
productSchema.index({ status: 1, createdAt: -1 });
productSchema.index({ status: 1, averageRating: -1 });
productSchema.index({ status: 1, fileType: 1 });
productSchema.index({ sellerId: 1, status: 1 });

export const ProductModel = model<IProduct>("Product", productSchema);
