import { Router } from "express";
import { verifySeller, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  getSellerEarnings,
  getSellerOverview,
  getSellerProducts,
  getSellerReviews,
  getSellerSales,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  PaginationParams,
  ProductStatus,
} from "../../types/index.js";
import {
  paginationQuerySchema,
  sellerProductsQuerySchema,
  sellerReviewsQuerySchema,
} from "../01-schemas/index.js";

const router = Router();

router.get(
  "/seller/overview",
  verifyToken,
  verifySeller,
  async (req: AuthenticatedRequest, res) => {
    const overview = await getSellerOverview(req.user!.id);
    res.json({ success: true, data: overview });
  }
);

router.get(
  "/seller/products",
  verifyToken,
  verifySeller,
  validateRequest({ query: sellerProductsQuerySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { page, limit, status } = res.locals.validatedQuery as PaginationParams & {
      status?: ProductStatus;
    };
    const { items, meta } = await getSellerProducts(
      req.user!.id,
      page,
      limit,
      status
    );
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/seller/sales",
  verifyToken,
  verifySeller,
  validateRequest({ query: paginationQuerySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { page, limit } = res.locals.validatedQuery as PaginationParams;
    const { items, meta } = await getSellerSales(req.user!.id, page, limit);
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/seller/earnings",
  verifyToken,
  verifySeller,
  async (req: AuthenticatedRequest, res) => {
    const earnings = await getSellerEarnings(req.user!.id);
    res.json({ success: true, data: earnings });
  }
);

router.get(
  "/seller/reviews",
  verifyToken,
  verifySeller,
  validateRequest({ query: sellerReviewsQuerySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { productId, rating } = res.locals.validatedQuery as {
      productId?: string;
      rating?: number;
    };
    const reviews = await getSellerReviews(req.user!.id, productId, rating);
    res.json({ success: true, data: reviews });
  }
);

export const sellerGetRouter = router;
