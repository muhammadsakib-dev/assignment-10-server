import { Router } from "express";
import { verifyBuyer, verifyToken } from "../../middleware/auth.middleware.js";
import {
  createRateLimiter,
  keyByUserOrIp,
} from "../../middleware/rateLimit.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  cancelPendingStripeOrder,
  createVerifiedReview,
  initiateCheckout,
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
  cancelPaymentBodySchema,
  checkoutBodySchema,
  createReviewBodySchema,
  idParamSchema,
  sellerApplicationBodySchema,
  verifyPaymentBodySchema,
} from "../01-schemas/index.js";

const router = Router();

const checkoutRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  message: "Too many checkout attempts. Please wait a moment.",
  keyGenerator: keyByUserOrIp,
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
  verifyToken,
  verifyBuyer,
  checkoutRateLimiter,
  validateRequest({ body: checkoutBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as CheckoutInput;
    const session = await initiateCheckout(
      req.user!.id,
      req.user!.email,
      req.user!.name,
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
  verifyToken,
  verifyBuyer,
  checkoutRateLimiter,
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
  "/payments/cancel",
  verifyToken,
  verifyBuyer,
  checkoutRateLimiter,
  validateRequest({ body: cancelPaymentBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { orderNumber } = req.body as { orderNumber: string };
    const result = await cancelPendingStripeOrder(req.user!.id, orderNumber);
    res.json({
      success: true,
      data: result,
      message: result.alreadyPaid
        ? "This order was already paid and completed"
        : "Pending checkout order cancelled",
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
