import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";

const DEFAULT_MONGODB_DB = "pixelmart";

function resolveFallbackDbName(uri: string): string | undefined {
  const withoutScheme = uri.replace(/^mongodb(?:\+srv)?:\/\//i, "");
  const slashIndex = withoutScheme.indexOf("/");
  if (slashIndex === -1) {
    return DEFAULT_MONGODB_DB;
  }
  const afterSlash = withoutScheme.slice(slashIndex + 1);
  const dbSegment = (afterSlash.split("?")[0] ?? "").trim();
  return dbSegment.length > 0 ? undefined : DEFAULT_MONGODB_DB;
}

let listenersAttached = false;
let pendingConnection: Promise<typeof mongoose> | null = null;

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) {
    return;
  }

  if (!listenersAttached) {
    listenersAttached = true;
    mongoose.set("strictQuery", true);

    mongoose.connection.on("error", (err: unknown) => {
      logger.error({ err }, "MongoDB connection error");
    });

    mongoose.connection.on("disconnected", () => {
      pendingConnection = null;
      logger.warn("MongoDB disconnected");
    });
  }

  if (!pendingConnection) {
    const fallbackDbName = resolveFallbackDbName(env.MONGODB_URI);
    pendingConnection = mongoose
      .connect(env.MONGODB_URI, {
        ...(fallbackDbName ? { dbName: fallbackDbName } : {}),
        maxPoolSize: 5,
        minPoolSize: 0,
        maxIdleTimeMS: 20_000,
        connectTimeoutMS: 10_000,
        socketTimeoutMS: 20_000,
        serverSelectionTimeoutMS: 10_000,
      })
      .then((conn) => {
        logger.info({ database: conn.connection.name }, "Connected to MongoDB");
        return conn;
      })
      .finally(() => {
        pendingConnection = null;
      });
  }

  await pendingConnection;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    pendingConnection = null;
    logger.info("MongoDB connection closed cleanly");
  }
}
