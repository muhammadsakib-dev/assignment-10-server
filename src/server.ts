import type { Server } from "node:http";
import app from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/01-core/db.js";
import {
  env,
  isGeminiConfigured,
  isGoogleDriveConfigured,
  isServerlessRuntime,
  isSslcommerzConfigured,
  isStripeConfigured,
  isStripeWebhookConfigured,
  sslcommerzMode,
  stripeMode,
} from "./config/01-core/env.js";
import { logger } from "./config/01-core/logger.js";

let httpServer: Server | null = null;
let isShuttingDown = false;

async function startServer(): Promise<void> {
  await connectDatabase();

  httpServer = app.listen(env.PORT, () => {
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
        googleDrive: isGoogleDriveConfigured ? "configured" : "not_configured",
      },
      "PixelMart API server is listening"
    );
  });
}

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal, exitCode }, "Graceful shutdown initiated");

  const forceExitTimer = setTimeout(() => {
    logger.warn({ signal }, "Forced shutdown after timeout");
    httpServer?.closeAllConnections?.();
    process.exit(exitCode);
  }, 10_000);
  forceExitTimer.unref();

  if (httpServer) {
    httpServer.closeIdleConnections?.();
    await new Promise<void>((resolve) => {
      httpServer?.close(() => resolve());
    });
  }

  await disconnectDatabase();
  clearTimeout(forceExitTimer);
  process.exit(exitCode);
}

if (!isServerlessRuntime) {
  process.on("SIGINT", () => {
    void shutdown("SIGINT", 0);
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM", 0);
  });

  process.on("unhandledRejection", (reason: unknown) => {
    logger.error({ reason }, "Unhandled promise rejection");
    void shutdown("unhandledRejection", 1);
  });

  startServer().catch((err: unknown) => {
    logger.fatal({ err }, "Failed to start PixelMart API server");
    process.exit(1);
  });
}

export default app;
