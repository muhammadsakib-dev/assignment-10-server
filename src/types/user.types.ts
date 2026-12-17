import type { Types } from "mongoose";
import type { AccountStatus, UserRole } from "./auth.types.js";

export type SellerApplicationStatus = "none" | "pending" | "approved" | "rejected";
export type SellerVerificationStatus = "unverified" | "pending" | "verified" | "rejected";

export interface ISellerApplication {
  status: SellerApplicationStatus;
  storeName?: string;
  storeDescription?: string;
  portfolioUrl?: string;
  rejectionReason?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
}

export interface ISellerVerification {
  status: SellerVerificationStatus;
  documentUrl?: string;
  notes?: string;
  rejectionReason?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
}

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  image?: string;
  role: UserRole;
  accountStatus: AccountStatus;
  phone?: string;
  bio?: string;
  sellerApplication: ISellerApplication;
  sellerVerification: ISellerVerification;
  wishlist: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateProfileInput {
  name?: string;
  image?: string;
  phone?: string;
  bio?: string;
}

export interface SellerApplicationInput {
  storeName: string;
  storeDescription: string;
  portfolioUrl?: string;
}

export interface SellerVerificationInput {
  documentUrl: string;
  notes?: string;
}
