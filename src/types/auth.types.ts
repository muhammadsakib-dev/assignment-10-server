import type { Request } from "express";

export type UserRole = "buyer" | "seller" | "admin";
export type AccountStatus = "active" | "blocked";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  accountStatus: AccountStatus;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}
