import mongoose from "mongoose";
import { AppError } from "../../middleware/error.middleware.js";
import { ProductModel, UserModel } from "../../models/index.js";
import type {
  AccountStatus,
  UpdateProfileInput,
  UserRole,
} from "../../types/index.js";
import {
  getBlockedSellerIds,
  invalidateBlockedSellersCache,
  SAFE_USER_FIELDS,
  toObjectId,
} from "../01-shared/helper.js";

export async function updateOwnProfile(
  userId: string,
  input: UpdateProfileInput
) {
  const allowedUpdates: Partial<UpdateProfileInput> = {};
  if (input.name !== undefined) allowedUpdates.name = input.name;
  if (input.image !== undefined) allowedUpdates.image = input.image;
  if (input.phone !== undefined) allowedUpdates.phone = input.phone;
  if (input.bio !== undefined) allowedUpdates.bio = input.bio;

  const updated = await UserModel.findByIdAndUpdate(
    toObjectId(userId, "userId"),
    { $set: allowedUpdates },
    { returnDocument: "after", runValidators: true }
  )
    .select(SAFE_USER_FIELDS)
    .lean();

  if (!updated) {
    throw new AppError(404, "User profile not found");
  }

  return updated;
}

export async function toggleWishlistProduct(buyerId: string, productId: string) {
  const buyerObjectId = toObjectId(buyerId, "buyerId");
  const productObjectId = toObjectId(productId, "productId");

  const user = await UserModel.findById(buyerObjectId).select("wishlist");
  if (!user) {
    throw new AppError(404, "User not found");
  }

  const alreadySaved = user.wishlist.some(
    (id) => id.toString() === productObjectId.toString()
  );

  // Always allow removing previously saved items even if archived/rejected/deleted
  if (alreadySaved) {
    await UserModel.updateOne(
      { _id: buyerObjectId },
      { $pull: { wishlist: productObjectId } }
    );
    return { saved: false, productId };
  }

  const blockedSellerIds = await getBlockedSellerIds();
  const product = await ProductModel.findOne({
    _id: productObjectId,
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("_id")
    .lean();

  if (!product) {
    throw new AppError(404, "Approved product not found");
  }

  await UserModel.updateOne(
    { _id: buyerObjectId },
    { $addToSet: { wishlist: productObjectId } }
  );
  return { saved: true, productId };
}

async function assertNotLastActiveAdmin(targetUserId: string): Promise<void> {
  const target = await UserModel.findById(
    toObjectId(targetUserId, "userId")
  ).lean();
  if (!target) {
    throw new AppError(404, "User not found");
  }

  if (target.role === "admin" && target.accountStatus === "active") {
    const otherActiveAdmins = await UserModel.countDocuments({
      _id: { $ne: target._id },
      role: "admin",
      accountStatus: "active",
    });

    if (otherActiveAdmins === 0) {
      throw new AppError(
        400,
        "Cannot demote or block the only remaining active Admin account"
      );
    }
  }
}

export async function adminChangeUserRole(
  targetUserId: string,
  newRole: UserRole,
  actorAdminId?: string
) {
  if (actorAdminId && actorAdminId === targetUserId) {
    throw new AppError(400, "Administrators cannot change their own role");
  }
  if (newRole !== "admin") {
    await assertNotLastActiveAdmin(targetUserId);
  }

  const targetObjectId = toObjectId(targetUserId, "userId");
  const existingUser = await UserModel.findById(targetObjectId)
    .select("role")
    .lean();
  if (!existingUser) {
    throw new AppError(404, "User not found");
  }

  const updated = await UserModel.findByIdAndUpdate(
    targetObjectId,
    { $set: { role: newRole } },
    { returnDocument: "after", runValidators: true }
  )
    .select(SAFE_USER_FIELDS)
    .lean();

  if (!updated) {
    throw new AppError(404, "User not found");
  }

  // Archive active listings if a Seller's selling privileges are revoked
  if (existingUser.role === "seller" && newRole !== "seller") {
    await ProductModel.updateMany(
      {
        sellerId: targetObjectId,
        status: { $in: ["approved", "pending"] },
      },
      { $set: { status: "archived" } }
    );
  }

  invalidateBlockedSellersCache();
  return updated;
}

export async function adminChangeUserStatus(
  targetUserId: string,
  newStatus: AccountStatus,
  actorAdminId?: string
) {
  if (actorAdminId && actorAdminId === targetUserId) {
    throw new AppError(
      400,
      "Administrators cannot change their own account status"
    );
  }
  if (newStatus === "blocked") {
    await assertNotLastActiveAdmin(targetUserId);
  }

  const targetObjectId = toObjectId(targetUserId, "userId");
  const updated = await UserModel.findByIdAndUpdate(
    targetObjectId,
    { $set: { accountStatus: newStatus } },
    { returnDocument: "after", runValidators: true }
  )
    .select(SAFE_USER_FIELDS)
    .lean();

  if (!updated) {
    throw new AppError(404, "User not found");
  }

  if (newStatus === "blocked" && mongoose.connection.db) {
    await mongoose.connection.db
      .collection("session")
      .deleteMany({ userId: { $in: [targetObjectId, targetUserId] } });
  }

  invalidateBlockedSellersCache();
  return updated;
}

export async function adminReviewSellerApplication(
  targetUserId: string,
  decision: "approved" | "rejected",
  rejectionReason?: string
) {
  const user = await UserModel.findById(toObjectId(targetUserId, "userId"));
  if (!user) {
    throw new AppError(404, "User not found");
  }

  if (user.accountStatus === "blocked") {
    throw new AppError(
      400,
      "Cannot review or approve a seller application for a blocked user"
    );
  }

  if (user.role !== "buyer") {
    throw new AppError(
      400,
      "Only Buyer accounts can have seller applications reviewed"
    );
  }

  if (user.sellerApplication.status !== "pending") {
    throw new AppError(
      400,
      `Seller application is not pending (current status: ${user.sellerApplication.status})`
    );
  }

  if (decision === "rejected" && (!rejectionReason || !rejectionReason.trim())) {
    throw new AppError(400, "A rejection reason is required when rejecting an application");
  }

  user.sellerApplication.status = decision;
  user.sellerApplication.reviewedAt = new Date();

  if (decision === "approved") {
    user.role = "seller";
    user.sellerApplication.rejectionReason = undefined;
  } else {
    user.sellerApplication.rejectionReason = rejectionReason?.trim();
  }

  await user.save();
  return UserModel.findById(user._id).select(SAFE_USER_FIELDS).lean();
}

export async function adminReviewSellerVerification(
  targetUserId: string,
  decision: "verified" | "rejected",
  rejectionReason?: string
) {
  const user = await UserModel.findById(toObjectId(targetUserId, "userId"));
  if (!user || user.role !== "seller") {
    throw new AppError(404, "Seller account not found");
  }

  if (user.accountStatus === "blocked") {
    throw new AppError(400, "Cannot verify a blocked seller account");
  }

  if (user.sellerVerification.status !== "pending") {
    throw new AppError(400, "Seller verification request is not pending");
  }

  if (decision === "rejected" && (!rejectionReason || !rejectionReason.trim())) {
    throw new AppError(400, "A rejection reason is required");
  }

  user.sellerVerification.status = decision;
  user.sellerVerification.reviewedAt = new Date();
  user.sellerVerification.rejectionReason =
    decision === "rejected" ? rejectionReason?.trim() : undefined;

  await user.save();
  return UserModel.findById(user._id).select(SAFE_USER_FIELDS).lean();
}
