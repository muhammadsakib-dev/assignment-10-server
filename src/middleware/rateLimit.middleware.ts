import type { NextFunction, Request, Response } from "express";
import { AppError } from "./error.middleware.js";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
  message?: string;
}) {
  const store = new Map<string, RateLimitEntry>();
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;

  const pruneExpired = (now: number): void => {
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  };

  const cleanupTimer = setInterval(() => {
    pruneExpired(Date.now());
  }, options.windowMs);
  cleanupTimer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip ?? req.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const current = store.get(clientIp);

    if (!current || current.resetAt <= now) {
      if (!current && store.size >= maxEntries) {
        pruneExpired(now);
        if (store.size >= maxEntries) {
          const oldestKey = store.keys().next().value;
          if (oldestKey !== undefined) {
            store.delete(oldestKey);
          }
        }
      }

      store.set(clientIp, {
        count: 1,
        resetAt: now + options.windowMs,
      });
      next();
      return;
    }

    if (current.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((current.resetAt - now) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      next(
        new AppError(
          429,
          options.message ?? "Too many requests. Please try again shortly."
        )
      );
      return;
    }

    current.count += 1;
    next();
  };
}
