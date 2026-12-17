import crypto from "node:crypto";
import type { NextFunction, Response } from "express";
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from "jose";
import mongoose from "mongoose";
import { ALLOWED_ORIGINS, env } from "../config/env.js";
import { UserModel } from "../models/index.js";
import type { AuthenticatedRequest, UserRole } from "../types/index.js";
import { AppError } from "./error.middleware.js";

const jwksUrl = new URL("/api/auth/jwks", env.BETTER_AUTH_URL);
const remoteJwks = createRemoteJWKSet(jwksUrl);
const sharedSecretKey = new TextEncoder().encode(env.BETTER_AUTH_SECRET);

const ASYMMETRIC_JWT_ALGS = ["EdDSA", "ES256", "RS256"];
const JWT_AUDIENCE = "pixelmart-api";
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type BetterAuthSessionDoc = {
  token: string;
  userId: string | mongoose.Types.ObjectId;
  expiresAt: Date | string;
};

interface VerifiedIdentity {
  userId?: string;
  email?: string;
}

interface ExtractedAuth {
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

function extractAuthToken(req: AuthenticatedRequest): ExtractedAuth | null {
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

function assertValidCookieOrigin(req: AuthenticatedRequest): void {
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

async function verifyJwtToken(token: string): Promise<VerifiedIdentity> {
  try {
    const { payload } = await jwtVerify(token, remoteJwks, {
      issuer: env.BETTER_AUTH_URL,
      audience: JWT_AUDIENCE,
      algorithms: ASYMMETRIC_JWT_ALGS,
    });
    return {
      userId:
        typeof payload.sub === "string"
          ? payload.sub
          : typeof payload.id === "string"
            ? payload.id
            : undefined,
      email: typeof payload.email === "string" ? payload.email : undefined,
    };
  } catch (jwksError: unknown) {
    if (jwksError instanceof joseErrors.JWTExpired) {
      throw new AppError(401, "Authentication token has expired");
    }

    // Symmetric HS256 fallback strictly pinned to HS256, issuer, and audience
    try {
      const { payload } = await jwtVerify(token, sharedSecretKey, {
        issuer: env.BETTER_AUTH_URL,
        audience: JWT_AUDIENCE,
        algorithms: ["HS256"],
      });
      return {
        userId:
          typeof payload.sub === "string"
            ? payload.sub
            : typeof payload.id === "string"
              ? payload.id
              : undefined,
        email: typeof payload.email === "string" ? payload.email : undefined,
      };
    } catch (secretError: unknown) {
      if (secretError instanceof joseErrors.JWTExpired) {
        throw new AppError(401, "Authentication token has expired");
      }
      throw new AppError(401, "Invalid authentication token");
    }
  }
}

async function verifyBetterAuthSession(
  rawSessionToken: string
): Promise<VerifiedIdentity> {
  const dotIndex = rawSessionToken.indexOf(".");
  let lookupToken = rawSessionToken;

  if (dotIndex !== -1) {
    const tokenPart = rawSessionToken.slice(0, dotIndex);
    const sigPart = rawSessionToken.slice(dotIndex + 1);
    if (
      !tokenPart ||
      !sigPart ||
      !verifyBetterAuthCookieSignature(tokenPart, sigPart)
    ) {
      throw new AppError(401, "Invalid session cookie signature");
    }
    lookupToken = tokenPart;
  }

  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(503, "Authentication service unavailable");
  }

  const sessionCollection = db.collection<BetterAuthSessionDoc>("session");
  const sessionDoc = await sessionCollection.findOne({
    token: lookupToken,
  });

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

export async function verifyToken(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const extracted = extractAuthToken(req);
  if (!extracted) {
    next(new AppError(401, "Authentication token is required"));
    return;
  }

  if (extracted.source === "cookie") {
    assertValidCookieOrigin(req);
  }

  const isJwtFormat = extracted.token.split(".").length === 3;
  const identity = isJwtFormat
    ? await verifyJwtToken(extracted.token)
    : await verifyBetterAuthSession(extracted.token);

  if (!identity.userId && !identity.email) {
    next(new AppError(401, "Unable to identify user from token"));
    return;
  }

  // Always resolve live role & accountStatus from MongoDB so blocks and role changes apply immediately
  const user =
    identity.userId && mongoose.isValidObjectId(identity.userId)
      ? await UserModel.findById(identity.userId)
          .select("_id email name role accountStatus")
          .lean()
      : identity.email
        ? await UserModel.findOne({ email: identity.email.toLowerCase() })
            .select("_id email name role accountStatus")
            .lean()
        : null;

  if (!user) {
    next(new AppError(401, "Authenticated user account no longer exists"));
    return;
  }

  if (user.accountStatus === "blocked") {
    next(
      new AppError(
        403,
        "Your account has been blocked by an administrator. Platform access is suspended."
      )
    );
    return;
  }

  req.user = {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    accountStatus: user.accountStatus,
  };

  next();
}

export function verifyRole(...allowedRoles: UserRole[]) {
  return (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): void => {
    if (!req.user) {
      next(new AppError(401, "Authentication required"));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          `Access denied. Required role: ${allowedRoles.join(" or ")}`
        )
      );
      return;
    }

    next();
  };
}

export const verifyAdmin = verifyRole("admin");
export const verifySeller = verifyRole("seller");
export const verifyBuyer = verifyRole("buyer");
