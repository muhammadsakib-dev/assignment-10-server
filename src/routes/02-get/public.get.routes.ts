import { Router } from "express";
import mongoose from "mongoose";
import {
  env,
  isGeminiConfigured,
  isGoogleDriveConfigured,
  isSslcommerzConfigured,
  isStripeConfigured,
  sslcommerzMode,
  stripeMode,
} from "../../config/01-core/env.js";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimit.middleware.js";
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
  handleSslcommerzCancelCallback,
  handleSslcommerzFailCallback,
  handleSslcommerzSuccessCallback,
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

const gatewayCallbackRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
  message: "Too many payment callback requests. Please try again shortly.",
});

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
              sslcommerz: isSslcommerzConfigured
                ? `configured (${sslcommerzMode})`
                : "not_configured",
              ai: isGeminiConfigured ? "configured" : "not_configured",
              googleDrive: isGoogleDriveConfigured
                ? "configured"
                : "not_configured",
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
      sslcommerz: {
        enabled: isSslcommerzConfigured,
        mode: sslcommerzMode,
        currency: "BDT",
        usdToBdtRate: env.SSLCOMMERZ_USD_TO_BDT_RATE,
      },
    },
  });
});

router.get(
  "/payments/sslcommerz/success",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const { redirectUrl } = await handleSslcommerzSuccessCallback(
      req.query as Record<string, unknown>
    );
    res.redirect(303, redirectUrl);
  }
);

router.get(
  "/payments/sslcommerz/fail",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const cbToken =
      typeof req.query.cb_token === "string" ? req.query.cb_token : "";
    const { redirectUrl } = await handleSslcommerzFailCallback(
      req.query as Record<string, unknown>,
      cbToken
    );
    res.redirect(303, redirectUrl);
  }
);

router.get(
  "/payments/sslcommerz/cancel",
  gatewayCallbackRateLimiter,
  async (req, res) => {
    const cbToken =
      typeof req.query.cb_token === "string" ? req.query.cb_token : "";
    const { redirectUrl } = await handleSslcommerzCancelCallback(
      req.query as Record<string, unknown>,
      cbToken
    );
    res.redirect(303, redirectUrl);
  }
);

router.get("/categories", async (_req, res) => {
  const categories = await listActiveCategories();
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
  res.json({ success: true, data: products });
});

router.get("/products/trending", async (_req, res) => {
  const products = await getTrendingProducts(6);
  res.json({ success: true, data: products });
});

router.get("/products/recent", async (_req, res) => {
  const products = await getRecentProducts(6);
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
  res.json({ success: true, data: reviews });
});

export const publicGetRouter = router;
