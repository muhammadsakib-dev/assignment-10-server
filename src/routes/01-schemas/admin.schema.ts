import { z } from "zod";
import { paginationQuerySchema } from "./common.schema.js";

export const adminUsersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  role: z.enum(["buyer", "seller", "admin"]).optional(),
  accountStatus: z.enum(["active", "blocked"]).optional(),
});

export const adminSellerApplicationsQuerySchema = z.object({
  status: z.enum(["pending", "approved", "rejected"]).optional(),
});

export const adminSellerVerificationsQuerySchema = z.object({
  status: z.enum(["pending", "verified", "rejected"]).optional(),
});

export const adminProductsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["pending", "approved", "rejected", "archived"]).optional(),
  search: z.string().trim().max(120).optional(),
});

export const adminOrdersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  orderStatus: z.enum(["pending", "completed", "cancelled"]).optional(),
  paymentStatus: z.enum(["pending", "paid", "failed", "cancelled"]).optional(),
});

export const adminPaymentsQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  status: z.enum(["pending", "paid", "failed", "cancelled"]).optional(),
});

export const adminChangeRoleBodySchema = z.object({
  role: z.enum(["buyer", "seller", "admin"]),
});

export const adminChangeStatusBodySchema = z.object({
  accountStatus: z.enum(["active", "blocked"]),
});

export const adminReviewApplicationBodySchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  rejectionReason: z.string().trim().max(500).optional(),
});

export const adminReviewVerificationBodySchema = z.object({
  decision: z.enum(["verified", "rejected"]),
  rejectionReason: z.string().trim().max(500).optional(),
});

export const adminProductStatusBodySchema = z.object({
  status: z.enum(["approved", "rejected", "archived"]),
  rejectionReason: z.string().trim().max(500).optional(),
});

export const adminCategoryBodySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
});

export const adminUpdateCategoryBodySchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  isActive: z.boolean().optional(),
});

export const adminRemoveReviewBodySchema = z.object({
  moderationReason: z
    .string()
    .trim()
    .min(5, "Moderation reason must be at least 5 characters")
    .max(500),
});
