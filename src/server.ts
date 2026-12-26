import type { Server } from "node:http";
import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import {
  env,
  isGeminiConfigured,
  isStripeConfigured,
  stripeMode,
} from "./config/env.js";
import { logger } from "./config/logger.js";

let httpServer: Server | null = null;
let isShuttingDown = false;

async function startServer(): Promise<void> {
  await connectDatabase();

  const app = createApp();
  httpServer = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        env: env.NODE_ENV,
        payment: isStripeConfigured ? `configured (${stripeMode})` : "not_configured",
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
