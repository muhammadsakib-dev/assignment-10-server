import { z } from "zod";
import { objectIdSchema } from "./common.schema.js";

export const createReviewBodySchema = z.object({
  productId: objectIdSchema,
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(5).max(1500),
});

export const updateReviewBodySchema = z
  .object({
    rating: z.coerce.number().int().min(1).max(5).optional(),
    comment: z.string().trim().min(5).max(1500).optional(),
  })
  .refine(
    (data) => data.rating !== undefined || data.comment !== undefined,
    "At least one of rating or comment must be provided"
  );
