import { Router } from "express";
import mongoose from "mongoose";
import {
  env,
  isGeminiConfigured,
  isGoogleDriveConfigured,
  isStripeConfigured,
  stripeMode,
} from "../../config/01-core/env.js";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  exploreApprovedProducts,
  getFeaturedCreators,
  getFeaturedProducts,
  getFeaturedReviews,
  getProductSearchSuggestions,
  getPublicCreatorProfile,
  getPublicProductById,
  getRecentProducts,
  getTrendingProducts,
  listActiveCategories,
} from "../../services/index.js";
import { buildPaginationMeta } from "../../services/01-shared/helper.js";
import type { ProductFilterQuery } from "../../types/index.js";
import {
  exploreProductsQuerySchema,
  idParamSchema,
  searchSuggestionsQuerySchema,
} from "../01-schemas/index.js";

const router = Router();
const PUBLIC_CATALOG_CACHE_CONTROL =
  "public, max-age=15, stale-while-revalidate=45";

router.get("/", (_req, res) => {
  res.json({
    success: true,
    data: {
      name: "PixelMart API",
      status: "running",
      health: "/api/health",
    },
  });
});

router.get("/health", (_req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    success: dbReady,
    ...(dbReady
      ? {}
      : { message: "Database service is temporarily unavailable" }),
    data: {
      status: dbReady ? "healthy" : "degraded",
      database: dbReady ? "connected" : "disconnected",
      ...(env.NODE_ENV !== "production"
        ? {
            integrations: {
              stripe: isStripeConfigured
                ? `configured (${stripeMode})`
                : "not_configured",
              ai: isGeminiConfigured ? "configured" : "not_configured",
              googleDrive: isGoogleDriveConfigured
                ? "configured"
                : "gridfs_fallback",
            },
          }
        : {}),
      timestamp: new Date().toISOString(),
    },
  });
});

router.get("/payments/gateways", verifyToken, (_req, res) => {
  res.json({
    success: true,
    data: {
      stripe: {
        enabled: isStripeConfigured,
        mode: stripeMode,
        currency: "USD",
      },
    },
  });
});

router.get("/categories", async (_req, res) => {
  const categories = await listActiveCategories();
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: categories });
});

router.get(
  "/products",
  validateRequest({ query: exploreProductsQuerySchema }),
  async (_req, res) => {
    const query = res.locals.validatedQuery as ProductFilterQuery;
    const { items, meta } = await exploreApprovedProducts(query);
    res.json({ success: true, data: items, meta });
  }
);

router.get("/products/featured", async (_req, res) => {
  const products = await getFeaturedProducts();
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: products });
});

router.get("/products/trending", async (_req, res) => {
  const products = await getTrendingProducts(6);
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: products });
});

router.get("/products/recent", async (_req, res) => {
  const products = await getRecentProducts(6);
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: products });
});

router.get(
  "/products/suggestions",
  validateRequest({ query: searchSuggestionsQuerySchema }),
  async (_req, res) => {
    const { q, limit } = res.locals.validatedQuery as {
      q: string;
      limit: number;
    };
    const { items, totalCount } = await getProductSearchSuggestions(q, limit);
    res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
    res.json({
      success: true,
      data: items,
      meta: buildPaginationMeta(totalCount, 1, limit),
    });
  }
);

router.get(
  "/products/:id",
  validateRequest({ params: idParamSchema }),
  async (_req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const result = await getPublicProductById(id);
    res.json({ success: true, data: result });
  }
);

router.get("/creators/featured", async (_req, res) => {
  const creators = await getFeaturedCreators(6);
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: creators });
});

router.get(
  "/creators/:id",
  validateRequest({ params: idParamSchema }),
  async (_req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const profile = await getPublicCreatorProfile(id);
    res.json({ success: true, data: profile });
  }
);

router.get("/reviews/featured", async (_req, res) => {
  const reviews = await getFeaturedReviews(6);
  res.setHeader("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
  res.json({ success: true, data: reviews });
});

export const publicGetRouter = router;
