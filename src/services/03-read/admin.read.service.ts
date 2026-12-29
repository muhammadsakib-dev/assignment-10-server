import type { QueryFilter } from "mongoose";
import { AppError } from "../../middleware/error.middleware.js";
import {
  OrderModel,
  PaymentModel,
  ProductModel,
  ReviewModel,
  UserModel,
} from "../../models/index.js";
import type {
  AccountStatus,
  IOrder,
  IPayment,
  IProduct,
  IUser,
  OrderStatus,
  PaginationMeta,
  PaymentStatus,
  ProductStatus,
  SellerApplicationStatus,
  SellerVerificationStatus,
  UserRole,
} from "../../types/index.js";
import {
  buildPaginationMeta,
  escapeRegex,
  SAFE_USER_FIELDS,
  toObjectId,
} from "../01-shared/helper.js";

export async function getAdminUsers(
  page: number,
  limit: number,
  search?: string,
  role?: UserRole,
  accountStatus?: AccountStatus
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: QueryFilter<IUser> = {};
  if (role) filter.role = role;
  if (accountStatus) filter.accountStatus = accountStatus;
  if (search && search.trim().length > 0) {
    const pattern = new RegExp(escapeRegex(search.trim()), "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }

  const skip = (page - 1) * limit;
  const [items, totalCount] = await Promise.all([
    UserModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select(SAFE_USER_FIELDS)
      .lean(),
    UserModel.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getAdminUserById(userId: string) {
  const user = await UserModel.findById(toObjectId(userId, "userId"))
    .select(SAFE_USER_FIELDS)
    .lean();
  if (!user) {
    throw new AppError(404, "User not found");
  }
  return user;
}

export async function getAdminSellerApplications(
  status?: Exclude<SellerApplicationStatus, "none">
) {
  const filter: QueryFilter<IUser> = {
    ...(status === "pending" ? { role: "buyer" } : {}),
    "sellerApplication.status": status ?? {
      $in: ["pending", "approved", "rejected"],
    },
  };
  return UserModel.find(filter)
    .sort({ "sellerApplication.submittedAt": -1 })
    .limit(100)
    .select("name email image role accountStatus sellerApplication createdAt")
    .lean();
}

export async function getAdminSellerVerifications(
  status?: Exclude<SellerVerificationStatus, "unverified">
) {
  const filter: QueryFilter<IUser> = {
    role: "seller",
    "sellerVerification.status": status ?? {
      $in: ["pending", "verified", "rejected"],
    },
  };
  return UserModel.find(filter)
    .sort({ "sellerVerification.submittedAt": -1 })
    .limit(100)
    .select("name email image sellerApplication.storeName sellerVerification")
    .lean();
}

export async function getAdminProducts(
  page: number,
  limit: number,
  status?: ProductStatus,
  search?: string
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: QueryFilter<IProduct> = {};
  if (status) filter.status = status;
  if (search && search.trim().length > 0) {
    filter.name = new RegExp(escapeRegex(search.trim()), "i");
  }

  const skip = (page - 1) * limit;
  const [items, totalCount] = await Promise.all([
    ProductModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("categoryId", "name slug")
      .populate("sellerId", "name email sellerApplication.storeName")
      .lean(),
    ProductModel.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getAdminOrders(
  page: number,
  limit: number,
  search?: string,
  orderStatus?: OrderStatus,
  paymentStatus?: PaymentStatus
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: QueryFilter<IOrder> = {};
  if (orderStatus) filter.orderStatus = orderStatus;
  if (paymentStatus) filter.paymentStatus = paymentStatus;
  if (search && search.trim().length > 0) {
    const pattern = new RegExp(escapeRegex(search.trim()), "i");
    filter.$or = [{ orderNumber: pattern }, { buyerEmail: pattern }];
  }

  const skip = (page - 1) * limit;
  const [items, totalCount] = await Promise.all([
    OrderModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select("-stripeSessionId -__v")
      .populate("buyerId", "name email")
      .lean(),
    OrderModel.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getAdminPayments(
  page: number,
  limit: number,
  search?: string,
  status?: PaymentStatus
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: QueryFilter<IPayment> = {};
  if (status) filter.status = status;
  if (search && search.trim().length > 0) {
    filter.transactionId = new RegExp(escapeRegex(search.trim()), "i");
  }

  const skip = (page - 1) * limit;
  const [items, totalCount] = await Promise.all([
    PaymentModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("buyerId", "name email")
      .populate("orderId", "orderNumber totalAmount orderStatus")
      .lean(),
    PaymentModel.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getAdminReviews(
  page: number,
  limit: number
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const skip = (page - 1) * limit;
  const [items, totalCount] = await Promise.all([
    ReviewModel.find({})
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("buyerId", "name email")
      .populate("productId", "name slug")
      .lean(),
    ReviewModel.countDocuments({}),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}
