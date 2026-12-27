import type { Server } from "node:http";
import app from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import {
  ALLOWED_ORIGINS,
  env,
  isGeminiConfigured,
  isServerlessRuntime,
  isSslcommerzConfigured,
  isStripeConfigured,
  isStripeWebhookConfigured,
  sslcommerzMode,
  stripeMode,
} from "./config/env.js";
import { logger } from "./config/logger.js";

let httpServer: Server | null = null;
let isShuttingDown = false;

async function startServer(): Promise<void> {
  await connectDatabase();

  httpServer = app.listen(env.PORT, () => {
    const hasNonLocalOrigin = ALLOWED_ORIGINS.some((origin) => {
      try {
        const host = new URL(origin).hostname;
        return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
      } catch {
        return false;
      }
    });
    if (env.NODE_ENV !== "production" && hasNonLocalOrigin) {
      logger.warn(
        { env: env.NODE_ENV },
        "Non-local CLIENT_URL detected while NODE_ENV is not production; ensure NODE_ENV=production in live deployments"
      );
    }

    logger.info(
      {
        port: env.PORT,
        env: env.NODE_ENV,
        stripe: isStripeConfigured ? `configured (${stripeMode})` : "not_configured",
        stripeWebhook: isStripeWebhookConfigured
          ? "configured"
          : "not_configured",
        sslcommerz: isSslcommerzConfigured
          ? `configured (${sslcommerzMode})`
          : "not_configured",
        ai: isGeminiConfigured ? "configured" : "not_configured",
      },
      "PixelMart API server is listening"
    );
  });
}

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal }, "Graceful shutdown initiated");

  if (httpServer) {
    await new Promise<void>((resolve) => {
      httpServer?.close(() => resolve());
    });
  }

  await disconnectDatabase();
  process.exit(0);
}

if (!isServerlessRuntime) {
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  process.on("unhandledRejection", (reason: unknown) => {
    logger.error({ reason }, "Unhandled promise rejection");
    void shutdown("unhandledRejection");
  });

  startServer().catch((err: unknown) => {
    logger.fatal({ err }, "Failed to start PixelMart API server");
    process.exit(1);
  });
}

export default app;
