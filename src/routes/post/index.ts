import path from "node:path";
import { Router } from "express";
import {
  verifyAdmin,
  verifyBuyer,
  verifySeller,
  verifyToken,
} from "../../middleware/auth.middleware.js";
import { AppError } from "../../middleware/error.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimit.middleware.js";
import { uploadDigitalProductFile } from "../../middleware/upload.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  createAdminCategory,
  createSellerProduct,
  createVerifiedReview,
  generateAiProductRecommendations,
  handleStripeWebhookEvent,
  initiateStripeCheckout,
  submitSellerApplication,
  submitSellerVerification,
  toggleWishlistProduct,
  verifyStripePaymentSession,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  CheckoutInput,
  CreateProductInput,
  CreateReviewInput,
  SellerApplicationInput,
  SellerVerificationInput,
} from "../../types/index.js";
import {
  adminCategoryBodySchema,
  aiRecommendationBodySchema,
  checkoutBodySchema,
  createProductBodySchema,
  createReviewBodySchema,
  idParamSchema,
  sellerApplicationBodySchema,
  sellerVerificationBodySchema,
  verifyPaymentBodySchema,
} from "../schemas.js";

const router = Router();

const aiRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 15,
  message: "Too many AI recommendation requests. Please wait a minute.",
});

const checkoutRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: "Too many checkout attempts. Please wait a moment.",
});

const uploadRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 15,
  message: "Too many file upload attempts. Please wait before uploading again.",
});

router.post(
  "/ai/recommendations",
  aiRateLimiter,
  validateRequest({ body: aiRecommendationBodySchema }),
  async (req, res) => {
    const { query } = req.body as { query: string };
    const result = await generateAiProductRecommendations(query);
    res.json({ success: true, data: result });
  }
);

router.post(
  "/seller-applications",
  verifyToken,
  verifyBuyer,
  validateRequest({ body: sellerApplicationBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as SellerApplicationInput;
    const application = await submitSellerApplication(req.user!.id, body);
    res.status(201).json({
      success: true,
      data: application,
      message: "Seller application submitted and pending Admin approval",
    });
  }
);

router.post(
  "/seller/verification",
  verifyToken,
  verifySeller,
  validateRequest({ body: sellerVerificationBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as SellerVerificationInput;
    const verification = await submitSellerVerification(req.user!.id, body);
    res.status(201).json({
      success: true,
      data: verification,
      message: "Seller verification request submitted",
    });
  }
);

router.post(
  "/orders/checkout",
  checkoutRateLimiter,
  verifyToken,
  verifyBuyer,
  validateRequest({ body: checkoutBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as CheckoutInput;
    const session = await initiateStripeCheckout(
      req.user!.id,
      req.user!.email,
      body
    );
    res.status(201).json({
      success: true,
      data: session,
      message: "Checkout session initiated",
    });
  }
);

// Raw body is captured specifically for this path in app.ts before express.json()
router.post("/payments/webhook", async (req, res) => {
  const signature = req.headers["stripe-signature"];
  const sigValue = Array.isArray(signature) ? signature[0] : signature;
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(400, "Raw webhook payload is required");
  }
  const result = await handleStripeWebhookEvent(req.body, sigValue);
  res.json({ success: true, data: result });
});

router.post(
  "/payments/verify",
  checkoutRateLimiter,
  verifyToken,
  verifyBuyer,
  validateRequest({ body: verifyPaymentBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { sessionId } = req.body as { sessionId: string };
    const order = await verifyStripePaymentSession(req.user!.id, sessionId);
    res.json({
      success: true,
      data: order,
      message: "Payment verified successfully",
    });
  }
);

router.post(
  "/reviews",
  verifyToken,
  verifyBuyer,
  validateRequest({ body: createReviewBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as CreateReviewInput;
    const review = await createVerifiedReview(req.user!.id, body);
    res.status(201).json({
      success: true,
      data: review,
      message: "Review submitted successfully",
    });
  }
);

router.post(
  "/buyer/wishlist/:id",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: idParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await toggleWishlistProduct(req.user!.id, id);
    res.json({
      success: true,
      data: result,
      message: result.saved ? "Added to wishlist" : "Removed from wishlist",
    });
  }
);

router.post(
  "/seller/products",
  uploadRateLimiter,
  verifyToken,
  verifySeller,
  uploadDigitalProductFile.single("file"),
  validateRequest({ body: createProductBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new AppError(400, "Digital product file upload is required");
    }

    const body = req.body as Omit<
      CreateProductInput,
      "fileStorageKey" | "fileType" | "fileSize"
    > & {
      fileType?: string;
      fileSize?: string;
    };

    const derivedType = path
      .extname(req.file.originalname)
      .replace(".", "")
      .toUpperCase();
    const derivedSize =
      req.file.size >= 1024 * 1024
        ? `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(req.file.size / 1024))} KB`;

    const fileType = body.fileType ?? derivedType;
    const fileSize = body.fileSize ?? derivedSize;
    if (!fileType || !fileSize) {
      throw new AppError(400, "fileType and fileSize are required");
    }

    const product = await createSellerProduct(req.user!.id, {
      ...body,
      fileStorageKey: req.file.filename,
      fileType,
      fileSize,
    });
    res.status(201).json({
      success: true,
      data: product,
      message: "Product submitted for Admin approval",
    });
  }
);

router.post(
  "/admin/categories",
  verifyToken,
  verifyAdmin,
  validateRequest({ body: adminCategoryBodySchema }),
  async (req, res) => {
    const body = req.body as { name: string; description?: string };
    const category = await createAdminCategory(body);
    res.status(201).json({
      success: true,
      data: category,
      message: "Category created successfully",
    });
  }
);

export const postRouter = router;
