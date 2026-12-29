import crypto from "node:crypto";
import net from "node:net";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/01-core/env.js";
import type { AuthenticatedRequest } from "../types/index.js";
import { AppError } from "./error.middleware.js";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_ENTRIES = 10_000;
const PROXY_IP_MAX_SKEW_SECONDS = 60;
const PROXY_IP_KEY = crypto
  .createHmac("sha256", env.BETTER_AUTH_SECRET)
  .update("pixelmart-proxy-ip-v1")
  .digest();

function getSingleHeader(req: Request, name: string): string {
  const raw = req.headers[name];
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === "string") return raw[0].trim();
  return "";
}

export function resolveTrustedClientIp(req: Request): string {
  const forwardedIp = getSingleHeader(req, "x-pixelmart-client-ip");
  const timestampRaw = getSingleHeader(req, "x-pixelmart-client-ts");
  const providedSig = getSingleHeader(req, "x-pixelmart-client-sig");

  if (
    forwardedIp &&
    forwardedIp.length <= 64 &&
    net.isIP(forwardedIp) !== 0 &&
    timestampRaw &&
    providedSig.length === 64
  ) {
    const timestamp = Number.parseInt(timestampRaw, 10);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      Number.isFinite(timestamp) &&
      Math.abs(nowSec - timestamp) <= PROXY_IP_MAX_SKEW_SECONDS
    ) {
      const expectedSig = crypto
        .createHmac("sha256", PROXY_IP_KEY)
        .update(`${forwardedIp}:${timestampRaw}`)
        .digest("hex");
      const providedBuf = Buffer.from(providedSig, "utf8");
      const expectedBuf = Buffer.from(expectedSig, "utf8");
      if (
        providedBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(providedBuf, expectedBuf)
      ) {
        return forwardedIp;
      }
    }
  }

  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

export function keyByUserOrIp(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (authReq.user?.id) {
    return `user:${authReq.user.id}`;
  }
  return `ip:${resolveTrustedClientIp(req)}`;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
}) {
  const store = new Map<string, RateLimitEntry>();
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const resolveKey =
    options.keyGenerator ??
    ((req: Request) => `ip:${resolveTrustedClientIp(req)}`);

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
    const bucketKey = resolveKey(req);
    const now = Date.now();
    const current = store.get(bucketKey);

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

      store.set(bucketKey, {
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
