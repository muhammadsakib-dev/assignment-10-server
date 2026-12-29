import type { NextFunction, Response } from "express";
import mongoose from "mongoose";
import { UserModel } from "../models/index.js";
import type { AuthenticatedRequest, UserRole } from "../types/index.js";
import {
  assertValidCookieOrigin,
  extractAuthToken,
  type VerifiedIdentity,
  verifyBetterAuthSession,
  verifyJwtToken,
} from "./auth.verify.js";
import { AppError } from "./error.middleware.js";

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

  let identity: VerifiedIdentity;
  if (extracted.source === "bearer") {
    if (extracted.token.split(".").length !== 3) {
      next(new AppError(401, "Invalid authentication token"));
      return;
    }
    identity = await verifyJwtToken(extracted.token);
  } else {
    assertValidCookieOrigin(req);
    identity = await verifyBetterAuthSession(extracted.token);
  }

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
