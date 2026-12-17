import { Schema, model } from "mongoose";
import type { ICategory } from "../types/index.js";

const categorySchema = new Schema<ICategory>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: { type: String, trim: true, maxlength: 300 },
    isActive: { type: Boolean, default: true, required: true },
  },
  {
    timestamps: true,
    collection: "categories",
  }
);

categorySchema.index({ isActive: 1 });

export const CategoryModel = model<ICategory>("Category", categorySchema);
