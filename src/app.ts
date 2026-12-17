import cors from "cors";
import express from "express";
import { ALLOWED_ORIGINS, env } from "./config/env.js";
import { logger } from "./config/logger.js";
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

  // Explicit CORS allow-list with credentials support (never wildcard with credentials)
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, "Origin not allowed by CORS policy"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "stripe-signature"],
    })
  );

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

  // Stripe webhook requires raw Buffer body for cryptographic signature verification
  app.use(
    "/api/payments/webhook",
    express.raw({ type: "application/json", limit: "2mb" })
  );

  // JSON-only body parsing (urlencoded intentionally omitted to reduce cross-origin form CSRF surface)
  app.use(express.json({ limit: "1mb" }));

  // Global API rate limiter (skips Stripe webhooks so gateway retries are never throttled)
  const globalApiRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    message: "Too many API requests from this IP. Please slow down.",
  });
  app.use("/api", (req, res, next) => {
    if (req.path === "/payments/webhook") {
      next();
      return;
    }
    globalApiRateLimiter(req, res, next);
  });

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

  app.use("/api", apiRouter);
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}
