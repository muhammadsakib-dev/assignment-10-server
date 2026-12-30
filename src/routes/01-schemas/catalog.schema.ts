import { z } from "zod";
import {
  emptyStringToUndefined,
  MAX_PRODUCT_PRICE,
  objectIdSchema,
  previewImagesArraySchema,
  safeHttpUrlSchema,
  tagsArraySchema,
} from "./common.schema.js";

export const searchSuggestionsQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

export const exploreProductsQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    category: z.string().trim().max(80).optional(),
    minPrice: z.preprocess(
      emptyStringToUndefined,
      z.coerce.number().finite().min(0).max(MAX_PRODUCT_PRICE).optional()
    ),
    maxPrice: z.preprocess(
      emptyStringToUndefined,
      z.coerce.number().finite().min(0).max(MAX_PRODUCT_PRICE).optional()
    ),
    minRating: z.preprocess(
      emptyStringToUndefined,
      z.coerce.number().finite().min(0).max(5).optional()
    ),
    fileType: z.string().trim().max(20).optional(),
    sort: z
      .enum(["price_asc", "price_desc", "newest", "best_selling"])
      .default("newest"),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(48).default(12),
  })
  .refine(
    (data) =>
      data.minPrice === undefined ||
      data.maxPrice === undefined ||
      data.minPrice <= data.maxPrice,
    {
      message: "minPrice cannot be greater than maxPrice",
      path: ["minPrice"],
    }
  );

// fileStorageKey is intentionally excluded from client schemas (always generated server-side)
const driveFileIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{10,128}$/, "Invalid uploaded file identifier");

const directUploadTokenSchema = z.string().trim().min(20).max(2048);

export const initDirectUploadBodySchema = z.object({
  fileName: z.string().trim().min(1, "File name is required").max(255),
  fileSize: z.coerce
    .number()
    .int("File size must be an integer number of bytes")
    .min(1, "Uploaded file cannot be empty")
    .max(50 * 1024 * 1024, "Uploaded file cannot exceed 50 MB"),
  productId: objectIdSchema.optional(),
});

export const createProductBodySchema = z
  .object({
    name: z.string().trim().min(3).max(150),
    categoryId: objectIdSchema,
    shortDescription: z.string().trim().min(10).max(300),
    fullDescription: z.string().trim().min(20).max(8000),
    thumbnail: safeHttpUrlSchema,
    previewImages: previewImagesArraySchema.default([]),
    fileType: z.string().trim().min(1).max(20).optional(),
    fileSize: z.string().trim().min(1).max(40).optional(),
    regularPrice: z.coerce
      .number()
      .finite()
      .positive("Regular price must be positive")
      .max(MAX_PRODUCT_PRICE, `Price cannot exceed ${MAX_PRODUCT_PRICE}`),
    discountPrice: z.preprocess(
      (val) =>
        val === "" ||
        (typeof val === "string" && val.trim() === "") ||
        val === undefined ||
        val === null
          ? undefined
          : val,
      z.coerce
        .number()
        .finite()
        .positive("Discount price must be greater than 0")
        .max(MAX_PRODUCT_PRICE)
        .optional()
    ),
    tags: tagsArraySchema.default([]),
    uploadToken: directUploadTokenSchema.optional(),
    uploadedFileId: driveFileIdSchema.optional(),
  })
  .refine(
    (data) =>
      data.discountPrice === undefined ||
      data.discountPrice < data.regularPrice,
    {
      message: "Discount price must be strictly lower than regular price",
      path: ["discountPrice"],
    }
  );

export const updateProductBodySchema = z.object({
  name: z.string().trim().min(3).max(150).optional(),
  categoryId: objectIdSchema.optional(),
  shortDescription: z.string().trim().min(10).max(300).optional(),
  fullDescription: z.string().trim().min(20).max(8000).optional(),
  thumbnail: safeHttpUrlSchema.optional(),
  previewImages: previewImagesArraySchema.optional(),
  fileType: z.string().trim().min(1).max(20).optional(),
  fileSize: z.string().trim().min(1).max(40).optional(),
  regularPrice: z.coerce
    .number()
    .finite()
    .positive()
    .max(MAX_PRODUCT_PRICE)
    .optional(),
  discountPrice: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? null : val),
    z
      .union([
        z.null(),
        z.coerce.number().finite().positive().max(MAX_PRODUCT_PRICE),
      ])
      .optional()
  ),
  tags: tagsArraySchema.optional(),
  uploadToken: directUploadTokenSchema.optional(),
  uploadedFileId: driveFileIdSchema.optional(),
});
