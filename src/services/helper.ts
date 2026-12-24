import crypto from "node:crypto";
import path from "node:path";
import mongoose from "mongoose";
import Stripe from "stripe";
import { env, isStripeConfigured } from "../config/env.js";
import { AppError } from "../middleware/error.middleware.js";
import { PRIVATE_STORAGE_DIR } from "../middleware/upload.middleware.js";
import { ProductModel, ReviewModel, UserModel } from "../models/index.js";
import type { PaginationMeta } from "../types/index.js";

const PLATFORM_COMMISSION_RATE = 0.1;

let stripeInstance: Stripe | null = null;

export function getStripeClient(): Stripe {
  if (!isStripeConfigured) {
    throw new AppError(
      503,
      "Stripe payment gateway is currently skipped/not configured on the server"
    );
  }
  if (!stripeInstance) {
    stripeInstance = new Stripe(env.STRIPE_SECRET_KEY);
  }
  return stripeInstance;
}

export function toObjectId(
  id: string,
  fieldName = "id"
): mongoose.Types.ObjectId {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, `Invalid ObjectId for "${fieldName}"`);
  }
  return new mongoose.Types.ObjectId(id);
}

export function buildPaginationMeta(
  totalCount: number,
  page: number,
  limit: number
): PaginationMeta {
  const safeLimit = Math.max(1, limit);
  const totalPages = Math.max(1, Math.ceil(totalCount / safeLimit));
  return {
    totalCount,
    currentPage: page,
    totalPages,
    pageSize: safeLimit,
  };
}

export function generateUniqueSlug(title: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 60);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "asset"}-${suffix}`;
}

export function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export interface ItemPricingSplit {
  effectivePrice: number;
  discountAmount: number;
  grossSale: number;
  commission: number;
  netEarnings: number;
}

export function calculateItemPricing(
  regularPrice: number,
  discountPrice?: number
): ItemPricingSplit {
  const hasValidDiscount =
    typeof discountPrice === "number" &&
    discountPrice >= 0 &&
    discountPrice < regularPrice;
  const effectivePrice = hasValidDiscount ? discountPrice : regularPrice;
  const discountAmount = roundCurrency(regularPrice - effectivePrice);
  const grossSale = roundCurrency(effectivePrice);
  const commission = roundCurrency(grossSale * PLATFORM_COMMISSION_RATE);
  const netEarnings = roundCurrency(grossSale - commission);

  return {
    effectivePrice,
    discountAmount,
    grossSale,
    commission,
    netEarnings,
  };
}

export async function recalculateProductRating(
  productId: mongoose.Types.ObjectId
): Promise<void> {
  const stats = await ReviewModel.aggregate<{
    _id: mongoose.Types.ObjectId;
    averageRating: number;
    reviewCount: number;
  }>([
    { $match: { productId, isRemoved: false } },
    {
      $group: {
        _id: "$productId",
        averageRating: { $avg: "$rating" },
        reviewCount: { $sum: 1 },
      },
    },
  ]);

  const first = stats[0];
  await ProductModel.findByIdAndUpdate(productId, {
    averageRating: first ? Math.round(first.averageRating * 10) / 10 : 0,
    reviewCount: first ? first.reviewCount : 0,
  });
}

export function resolvePrivateFilePath(fileStorageKey: string): string {
  // Prevent directory traversal attacks by strictly normalizing to basename within private dir
  const safeName = path.basename(fileStorageKey);
  const resolved = path.resolve(PRIVATE_STORAGE_DIR, safeName);
  const privatePrefix = PRIVATE_STORAGE_DIR.endsWith(path.sep)
    ? PRIVATE_STORAGE_DIR
    : `${PRIVATE_STORAGE_DIR}${path.sep}`;
  if (!resolved.startsWith(privatePrefix)) {
    throw new AppError(400, "Invalid file storage key");
  }
  return resolved;
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const SAFE_USER_FIELDS =
  "_id name email image role accountStatus phone bio sellerApplication sellerVerification wishlist createdAt updatedAt";

const BLOCKED_SELLERS_TTL_MS = 15_000;
let blockedSellersCache: {
  ids: mongoose.Types.ObjectId[];
  expiresAt: number;
} | null = null;

export function invalidateBlockedSellersCache(): void {
  blockedSellersCache = null;
}

export async function getBlockedSellerIds(): Promise<mongoose.Types.ObjectId[]> {
  const now = Date.now();
  if (blockedSellersCache && blockedSellersCache.expiresAt > now) {
    return blockedSellersCache.ids;
  }
  const ids = await UserModel.find({
    role: "seller",
    accountStatus: "blocked",
  }).distinct("_id");
  blockedSellersCache = {
    ids,
    expiresAt: now + BLOCKED_SELLERS_TTL_MS,
  };
  return ids;
}
