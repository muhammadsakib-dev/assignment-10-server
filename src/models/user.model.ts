import { Schema, model } from "mongoose";
import type { IUser } from "../types/index.js";

const sellerApplicationSchema = new Schema(
  {
    status: {
      type: String,
      enum: ["none", "pending", "approved", "rejected"],
      default: "none",
    },
    storeName: { type: String, trim: true, maxlength: 100 },
    storeDescription: { type: String, trim: true, maxlength: 1000 },
    portfolioUrl: { type: String, trim: true, maxlength: 500 },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    submittedAt: { type: Date },
    reviewedAt: { type: Date },
  },
  { _id: false }
);

const sellerVerificationSchema = new Schema(
  {
    status: {
      type: String,
      enum: ["unverified", "pending", "verified", "rejected"],
      default: "unverified",
    },
    documentUrl: { type: String, trim: true, maxlength: 500 },
    notes: { type: String, trim: true, maxlength: 500 },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    submittedAt: { type: Date },
    reviewedAt: { type: Date },
  },
  { _id: false }
);

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    image: { type: String, trim: true },
    role: {
      type: String,
      enum: ["buyer", "seller", "admin"],
      default: "buyer",
      required: true,
    },
    accountStatus: {
      type: String,
      enum: ["active", "blocked"],
      default: "active",
      required: true,
    },
    phone: { type: String, trim: true, maxlength: 30 },
    bio: { type: String, trim: true, maxlength: 600 },
    sellerApplication: {
      type: sellerApplicationSchema,
      default: () => ({ status: "none" }),
    },
    sellerVerification: {
      type: sellerVerificationSchema,
      default: () => ({ status: "unverified" }),
    },
    wishlist: [{ type: Schema.Types.ObjectId, ref: "Product" }],
  },
  {
    timestamps: true,
    collection: "users",
  }
);

userSchema.index({ role: 1, accountStatus: 1 });
userSchema.index({ "sellerApplication.status": 1 });
userSchema.index({ "sellerVerification.status": 1 });
userSchema.index({ createdAt: -1 });

export const UserModel = model<IUser>("User", userSchema);
