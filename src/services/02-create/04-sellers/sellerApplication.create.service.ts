import { AppError } from "../../../middleware/error.middleware.js";
import { UserModel } from "../../../models/index.js";
import type {
  SellerApplicationInput,
  SellerVerificationInput,
} from "../../../types/index.js";
import { toObjectId } from "../../01-shared/helper.js";

export async function submitSellerApplication(
  userId: string,
  input: SellerApplicationInput
) {
  const user = await UserModel.findById(toObjectId(userId, "userId"));
  if (!user) {
    throw new AppError(404, "User not found");
  }

  if (user.role !== "buyer") {
    throw new AppError(400, "Only Buyer accounts can apply to become a Seller");
  }

  if (user.sellerApplication.status === "pending") {
    throw new AppError(
      409,
      "You already have a pending seller application under review"
    );
  }

  if (user.sellerApplication.status === "approved") {
    throw new AppError(409, "Your seller application has already been approved");
  }

  user.sellerApplication = {
    status: "pending",
    storeName: input.storeName,
    storeDescription: input.storeDescription,
    portfolioUrl: input.portfolioUrl,
    submittedAt: new Date(),
  };

  await user.save();
  return user.sellerApplication;
}

export async function submitSellerVerification(
  sellerId: string,
  input: SellerVerificationInput
) {
  const user = await UserModel.findById(toObjectId(sellerId, "sellerId"));
  if (!user) {
    throw new AppError(404, "Seller account not found");
  }

  if (user.role !== "seller") {
    throw new AppError(403, "Only approved Sellers can request verification");
  }

  if (
    user.sellerVerification.status === "pending" ||
    user.sellerVerification.status === "verified"
  ) {
    throw new AppError(
      409,
      `Seller verification is already ${user.sellerVerification.status}`
    );
  }

  user.sellerVerification = {
    status: "pending",
    documentUrl: input.documentUrl,
    notes: input.notes,
    submittedAt: new Date(),
  };

  await user.save();
  return user.sellerVerification;
}
