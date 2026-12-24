import { Router } from "express";
import { verifyBuyer, verifyToken } from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimit.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  createVerifiedReview,
  initiateStripeCheckout,
  submitSellerApplication,
  toggleWishlistProduct,
  verifyStripePaymentSession,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  CheckoutInput,
  CreateReviewInput,
  SellerApplicationInput,
} from "../../types/index.js";
import {
  checkoutBodySchema,
  createReviewBodySchema,
  idParamSchema,
  sellerApplicationBodySchema,
  verifyPaymentBodySchema,
} from "../schemas.js";

const router = Router();

const checkoutRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: "Too many checkout attempts. Please wait a moment.",
});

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

export const buyerPostRouter = router;
