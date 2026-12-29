import cors from "cors";
import express from "express";
import { connectDatabase } from "./config/01-core/db.js";
import { ALLOWED_ORIGINS, env } from "./config/01-core/env.js";
import { logger } from "./config/01-core/logger.js";
import {
  AppError,
  globalErrorHandler,
  notFoundHandler,
} from "./middleware/error.middleware.js";
import { createRateLimiter } from "./middleware/rateLimit.middleware.js";
import { apiRouter } from "./routes/index.js";

export function createApp(): express.Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Explicit CORS allow-list with credentials support (never wildcard with credentials).
  // SSLCommerz browser form-POST callbacks arrive directly from gateway origins.
  const corsMiddleware = cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new AppError(403, "Origin not allowed by CORS policy"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });
  app.use((req, res, next) => {
    const lowerPath = req.path.toLowerCase();
    if (
      lowerPath.startsWith("/api/payments/sslcommerz/") ||
      lowerPath === "/api/payments/stripe/webhook"
    ) {
      next();
      return;
    }
    corsMiddleware(req, res, next);
  });

  // Strict API security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'"
    );
    res.setHeader(
      "Permissions-Policy",
      "geolocation=(), microphone=(), camera=()"
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-site");
    if (env.NODE_ENV === "production") {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains"
      );
    }
    next();
  });

  // Raw body parser exclusively for Stripe webhook signature verification
  app.use(
    "/api/payments/stripe/webhook",
    express.raw({ type: "application/json", limit: "256kb" })
  );

  // Scoped urlencoded parser exclusively for SSLCommerz form-POST callbacks
  app.use(
    "/api/payments/sslcommerz",
    express.urlencoded({ extended: false, limit: "64kb" })
  );

  // JSON-only body parsing for all standard API routes (preserve raw Buffer on Stripe webhook)
  const jsonParser = express.json({ limit: "1mb" });
  app.use((req, res, next) => {
    if (req.path.toLowerCase() === "/api/payments/stripe/webhook") {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  // Global API rate limiter
  const globalApiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    message: "Too many API requests from this IP. Please slow down.",
  });
  app.use("/api", globalApiRateLimiter);

  // Lightweight structured request logging
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info(
        {
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        },
        "HTTP request completed"
      );
    });
    next();
  });

  app.get("/", (_req, res) => {
    res.json({
      success: true,
      data: {
        name: "PixelMart API",
        status: "running",
      },
    });
  });

  // Ensure MongoDB is connected on serverless cold starts before API routes execute
  app.use("/api", async (req, _res, next) => {
    if (req.path === "/") {
      next();
      return;
    }
    try {
      await connectDatabase();
    } catch (err: unknown) {
      if (req.path === "/health") {
        logger.error({ err }, "Database unavailable during health check");
        next();
        return;
      }
      logger.error({ err, path: req.path }, "Database connection failed");
      throw new AppError(503, "Database service is temporarily unavailable");
    }
    next();
  });

  app.use("/api", apiRouter);
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

const app = createApp();
export default app;
