import { z } from "zod";

const objectIdRegex = /^[a-fA-F0-9]{24}$/;
const stripeSessionIdRegex = /^cs_(test|live)_[a-zA-Z0-9_-]+$/;
const orderNumberRegex = /^PM-\d{8}-[A-F0-9]{6}$/;

export const objectIdSchema = z
  .string()
  .regex(objectIdRegex, "Must be a valid MongoDB ObjectId");

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "::" ||
    lower === "::1" ||
    lower === "0:0:0:0:0:0:0:1" ||
    lower.startsWith("::ffff:") ||
    /^fe[89ab][0-9a-f]:/.test(lower) ||
    /^f[cd][0-9a-f]{2}:/.test(lower)
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(500, "URL must be at most 500 characters")
  .refine((val) => {
    try {
      const parsed = new URL(val);
      if (parsed.username || parsed.password) {
        return false;
      }
      if (isPrivateOrLocalHost(parsed.hostname)) {
        return false;
      }
      if (process.env.NODE_ENV === "production") {
        return parsed.protocol === "https:";
      }
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid public http or https URL");

const parseStringArrayInput = (val: unknown): unknown => {
  if (val === undefined) return undefined;
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : val;
      } catch {
        return val;
      }
    }
    return trimmed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return val;
};

const previewImagesArraySchema = z.preprocess(
  parseStringArrayInput,
  z
    .array(safeHttpUrlSchema)
    .max(10, "A maximum of 10 preview images is allowed")
);

const tagsArraySchema = z.preprocess(
  parseStringArrayInput,
  z
    .array(z.string().trim().min(1).max(40))
    .max(15, "A maximum of 15 tags is allowed")
);

const MAX_PRODUCT_PRICE = 100_000;

const emptyStringToUndefined = (val: unknown): unknown =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

export const idParamSchema = z.object({
  id: objectIdSchema,
});

export const orderIdParamSchema = z.object({
  orderId: objectIdSchema,
});

export const orderDownloadParamSchema = z.object({
  orderId: objectIdSchema,
  productId: objectIdSchema,
});

export const userIdParamSchema = z.object({
  userId: objectIdSchema,
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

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

export const updateProfileBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    image: safeHttpUrlSchema.optional().or(z.literal("")),
    phone: z.string().trim().max(30).optional(),
    bio: z.string().trim().max(600).optional(),
  })
  .strict();

export const sellerApplicationBodySchema = z.object({
  storeName: z.string().trim().min(2).max(100),
  storeDescription: z.string().trim().min(10).max(1000),
  portfolioUrl: safeHttpUrlSchema,
});

export const sellerVerificationBodySchema = z.object({
  documentUrl: safeHttpUrlSchema,
  notes: z.string().trim().max(500).optional(),
});

export const checkoutBodySchema = z.object({
  items: z
    .array(
      z.object({
        productId: objectIdSchema,
      })
    )
    .min(1, "At least one product is required for checkout")
    .max(20),
  gateway: z.enum(["stripe", "sslcommerz"]).default("stripe"),
});

export const orderNumberParamSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(orderNumberRegex, "Invalid PixelMart order number format"),
});

export const verifyPaymentBodySchema = z.object({
  sessionId: z
    .string()
    .trim()
    .regex(stripeSessionIdRegex, "Invalid Stripe Checkout Session ID format"),
});

export const cancelPaymentBodySchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(orderNumberRegex, "Invalid PixelMart order number format"),
});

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

export const aiChatHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(600),
});

export const aiRecommendationBodySchema = z.object({
  query: z.string().trim().min(2).max(300),
  history: z.array(aiChatHistoryItemSchema).max(6).optional(),
});

// fileStorageKey is intentionally excluded from client schemas (always generated server-side by multer)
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
