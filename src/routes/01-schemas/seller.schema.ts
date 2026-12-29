import { z } from "zod";
import {
  emptyStringToUndefined,
  objectIdSchema,
  paginationQuerySchema,
  safeHttpUrlSchema,
} from "./common.schema.js";

export const sellerProductsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["pending", "approved", "rejected", "archived"]).optional(),
});

export const sellerReviewsQuerySchema = z.object({
  productId: objectIdSchema.optional(),
  rating: z.preprocess(
    emptyStringToUndefined,
    z.coerce.number().int().min(1).max(5).optional()
  ),
});

export const sellerApplicationBodySchema = z.object({
  storeName: z.string().trim().min(2).max(100),
  storeDescription: z.string().trim().min(10).max(1000),
  portfolioUrl: safeHttpUrlSchema,
});

export const sellerVerificationBodySchema = z.object({
  documentUrl: safeHttpUrlSchema,
  notes: z.string().trim().max(500).optional(),
});
