import crypto from "node:crypto";
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  errors as joseErrors,
  type JSONWebKeySet,
  type JWK,
  jwtVerify,
} from "jose";
import mongoose from "mongoose";
import { ALLOWED_ORIGINS, env } from "../config/01-core/env.js";
import type { AuthenticatedRequest } from "../types/index.js";
import { AppError } from "./error.middleware.js";

const normalizedAuthUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");
const jwksUrl = new URL("/api/auth/jwks", `${normalizedAuthUrl}/`);
const remoteJwks = createRemoteJWKSet(jwksUrl);

const ASYMMETRIC_JWT_ALGS = ["EdDSA", "ES256", "RS256"];
const JWT_AUDIENCE = "pixelmart-api";
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MONGO_JWKS_CACHE_TTL_MS = 5 * 60_000;
const JWKS_GRACE_PERIOD_MS = 2_592_000 * 1000; // 30 days (matches Better Auth default)

type BetterAuthJwkDoc = {
  _id: mongoose.Types.ObjectId | string;
  id?: string;
  alg?: string;
  publicKey: string;
  expiresAt?: Date | string | null;
};

type BetterAuthSessionDoc = {
  token: string;
  userId: string | mongoose.Types.ObjectId;
  expiresAt: Date | string;
};

let mongoJwksCache: {
  keySet: JSONWebKeySet;
  expiresAt: number;
} | null = null;

export interface VerifiedIdentity {
  userId?: string;
  email?: string;
}

export interface ExtractedAuth {
  token: string;
  source: "bearer" | "cookie";
}

function parseCookies(
  cookieHeader: string | undefined
): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const cookies: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = part.slice(0, separatorIndex).trim();
    const rawValue = part.slice(separatorIndex + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(rawValue);
      } catch {
        cookies[key] = rawValue;
      }
    }
  }
  return cookies;
}

export function extractAuthToken(
  req: AuthenticatedRequest
): ExtractedAuth | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken.length > 0) {
      return { token: bearerToken, source: "bearer" };
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const sessionCookie =
    cookies["__Secure-better-auth.session_token"] ??
    cookies["better-auth.session_token"];

  if (sessionCookie && sessionCookie.length > 0) {
    return { token: sessionCookie, source: "cookie" };
  }

  return null;
}

export function assertValidCookieOrigin(req: AuthenticatedRequest): void {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return;
  }

  const originHeader = req.headers.origin;
  let candidateOrigin: string | null = originHeader ?? null;

  if (!candidateOrigin && typeof req.headers.referer === "string") {
    try {
      candidateOrigin = new URL(req.headers.referer).origin;
    } catch {
      candidateOrigin = null;
    }
  }

  if (!candidateOrigin || !ALLOWED_ORIGINS.includes(candidateOrigin)) {
    throw new AppError(
      403,
      "Cross-site cookie mutation blocked by CSRF origin protection"
    );
  }
}

function verifyBetterAuthCookieSignature(
  tokenValue: string,
  providedSig: string
): boolean {
  const expectedBase64 = crypto
    .createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(tokenValue)
    .digest("base64");
  const expectedBase64Url = expectedBase64
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  const safeEqual = (a: string, b: string): boolean => {
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
  };

  return (
    safeEqual(providedSig, expectedBase64) ||
    safeEqual(providedSig, expectedBase64Url)
  );
}

async function loadMongoJwks(): Promise<JSONWebKeySet | null> {
  const now = Date.now();
  if (mongoJwksCache && mongoJwksCache.expiresAt > now) {
    return mongoJwksCache.keySet;
  }

  const db = mongoose.connection.db;
  if (!db) {
    return null;
  }

  const docs = await db
    .collection<BetterAuthJwkDoc>("jwks")
    .find({})
    .toArray();

  const keys: JWK[] = [];
  for (const doc of docs) {
    if (doc.expiresAt) {
      const expiresMs = new Date(doc.expiresAt).getTime();
      if (
        !Number.isNaN(expiresMs) &&
        expiresMs + JWKS_GRACE_PERIOD_MS <= now
      ) {
        continue;
      }
    }

    try {
      const parsed: unknown = JSON.parse(doc.publicKey);
      if (typeof parsed !== "object" || parsed === null) continue;
      const parsedJwk = parsed as JWK;
      // Reject symmetric keys from JWKS cache to enforce asymmetric-only verification
      if (parsedJwk.kty === "oct") continue;
      const kid = typeof doc.id === "string" ? doc.id : doc._id.toString();
      keys.push({
        alg: typeof doc.alg === "string" ? doc.alg : "EdDSA",
        ...parsedJwk,
        kid,
      });
    } catch {
      continue;
    }
  }

  if (keys.length === 0) {
    return null;
  }

  const keySet: JSONWebKeySet = { keys };
  mongoJwksCache = {
    keySet,
    expiresAt: now + MONGO_JWKS_CACHE_TTL_MS,
  };
  return keySet;
}

function extractIdentityFromPayload(
  payload: Record<string, unknown>
): VerifiedIdentity {
  return {
    userId:
      typeof payload.sub === "string"
        ? payload.sub
        : typeof payload.id === "string"
          ? payload.id
          : undefined,
    email: typeof payload.email === "string" ? payload.email : undefined,
  };
}

async function verifyJwtWithMongoJwks(token: string): Promise<VerifiedIdentity> {
  const keySet = await loadMongoJwks();
  if (!keySet) {
    throw new AppError(401, "No active JWKS keys available");
  }
  const localJwks = createLocalJWKSet(keySet);
  const { payload } = await jwtVerify(token, localJwks, {
    issuer: normalizedAuthUrl,
    audience: JWT_AUDIENCE,
    algorithms: ASYMMETRIC_JWT_ALGS,
  });
  return extractIdentityFromPayload(payload);
}

export async function verifyJwtToken(token: string): Promise<VerifiedIdentity> {
  // Fast path: verify locally using shared MongoDB "jwks" keys (in-memory cached, 0 cross-service HTTP latency)
  try {
    return await verifyJwtWithMongoJwks(token);
  } catch (localErr: unknown) {
    if (localErr instanceof joseErrors.JWTExpired) {
      throw new AppError(401, "Authentication token has expired");
    }

    // Invalidate local cache once in case Better Auth rotated keys, then retry local or remote JWKS
    if (mongoJwksCache) {
      mongoJwksCache = null;
      try {
        return await verifyJwtWithMongoJwks(token);
      } catch (retryErr: unknown) {
        if (retryErr instanceof joseErrors.JWTExpired) {
          throw new AppError(401, "Authentication token has expired");
        }
      }
    }

    try {
      const { payload } = await jwtVerify(token, remoteJwks, {
        issuer: normalizedAuthUrl,
        audience: JWT_AUDIENCE,
        algorithms: ASYMMETRIC_JWT_ALGS,
      });
      return extractIdentityFromPayload(payload);
    } catch (remoteErr: unknown) {
      if (remoteErr instanceof joseErrors.JWTExpired) {
        throw new AppError(401, "Authentication token has expired");
      }
      throw new AppError(401, "Invalid authentication token");
    }
  }
}

export async function verifyBetterAuthSession(
  rawSessionToken: string
): Promise<VerifiedIdentity> {
  const dotIndex = rawSessionToken.indexOf(".");
  if (dotIndex === -1) {
    throw new AppError(401, "Invalid session cookie signature");
  }

  const tokenPart = rawSessionToken.slice(0, dotIndex);
  const sigPart = rawSessionToken.slice(dotIndex + 1);
  if (
    !tokenPart ||
    !sigPart ||
    !verifyBetterAuthCookieSignature(tokenPart, sigPart)
  ) {
    throw new AppError(401, "Invalid session cookie signature");
  }

  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(503, "Authentication service unavailable");
  }

  const sessionCollection = db.collection<BetterAuthSessionDoc>("session");
  const sessionDoc = await sessionCollection.findOne({ token: tokenPart });

  if (!sessionDoc) {
    throw new AppError(401, "Invalid or unknown session token");
  }

  const expiresAt = new Date(sessionDoc.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, "Session has expired. Please log in again.");
  }

  return {
    userId: sessionDoc.userId.toString(),
  };
}
