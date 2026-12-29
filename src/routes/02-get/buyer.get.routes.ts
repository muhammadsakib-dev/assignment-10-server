import { Router } from "express";
import { verifyBuyer, verifyToken } from "../../middleware/auth.middleware.js";
import {
  createRateLimiter,
  keyByUserOrIp,
} from "../../middleware/rateLimit.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  getAuthenticatedUserProfile,
  getBuyerOrderById,
  getBuyerOrderByNumber,
  getBuyerOrders,
  getBuyerOverview,
  getBuyerReviewsAndEligibleProducts,
  getBuyerWishlist,
  prepareAuthorizedDownload,
  streamAuthorizedPrivateFile,
} from "../../services/index.js";
import type { AuthenticatedRequest, PaginationParams } from "../../types/index.js";
import {
  orderDownloadParamSchema,
  orderIdParamSchema,
  orderNumberParamSchema,
  paginationQuerySchema,
} from "../01-schemas/index.js";

const router = Router();

const downloadRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 30,
  message: "Too many download requests. Please wait a few minutes.",
  keyGenerator: keyByUserOrIp,
});

router.get("/users/me", verifyToken, async (req: AuthenticatedRequest, res) => {
  const user = await getAuthenticatedUserProfile(req.user!.id);
  res.json({ success: true, data: user });
});

router.get(
  "/seller-applications/me",
  verifyToken,
  async (req: AuthenticatedRequest, res) => {
    const user = await getAuthenticatedUserProfile(req.user!.id);
    res.json({ success: true, data: user.sellerApplication });
  }
);

router.get(
  "/buyer/overview",
  verifyToken,
  verifyBuyer,
  async (req: AuthenticatedRequest, res) => {
    const overview = await getBuyerOverview(req.user!.id);
    res.json({ success: true, data: overview });
  }
);

router.get(
  "/buyer/orders",
  verifyToken,
  verifyBuyer,
  validateRequest({ query: paginationQuerySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { page, limit } = res.locals.validatedQuery as PaginationParams;
    const { items, meta } = await getBuyerOrders(req.user!.id, page, limit);
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/buyer/orders/by-number/:orderNumber",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: orderNumberParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { orderNumber } = res.locals.validatedParams as {
      orderNumber: string;
    };
    const order = await getBuyerOrderByNumber(req.user!.id, orderNumber);
    res.json({ success: true, data: order });
  }
);

router.get(
  "/buyer/orders/:orderId",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: orderIdParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { orderId } = res.locals.validatedParams as { orderId: string };
    const order = await getBuyerOrderById(req.user!.id, orderId);
    res.json({ success: true, data: order });
  }
);

router.get(
  "/buyer/orders/:orderId/download/:productId",
  verifyToken,
  verifyBuyer,
  downloadRateLimiter,
  validateRequest({ params: orderDownloadParamSchema }),
  async (req: AuthenticatedRequest, res) => {
    const { orderId, productId } = res.locals.validatedParams as {
      orderId: string;
      productId: string;
    };
    const downloadMeta = await prepareAuthorizedDownload(
      req.user!.id,
      orderId,
      productId
    );
    await streamAuthorizedPrivateFile(res, downloadMeta);
  }
);

router.get(
  "/buyer/reviews",
  verifyToken,
  verifyBuyer,
  async (req: AuthenticatedRequest, res) => {
    const data = await getBuyerReviewsAndEligibleProducts(req.user!.id);
    res.json({ success: true, data });
  }
);

router.get(
  "/buyer/wishlist",
  verifyToken,
  verifyBuyer,
  async (req: AuthenticatedRequest, res) => {
    const wishlist = await getBuyerWishlist(req.user!.id);
    res.json({ success: true, data: wishlist });
  }
);

export const buyerGetRouter = router;
