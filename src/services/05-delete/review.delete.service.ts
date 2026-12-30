import { AppError } from "../../middleware/error.middleware.js";
import { ReviewModel } from "../../models/index.js";
import { recalculateProductRating, toObjectId } from "../01-shared/helper.js";

export async function deleteOwnReview(buyerId: string, reviewId: string) {
  const review = await ReviewModel.findOneAndDelete({
    _id: toObjectId(reviewId, "reviewId"),
    buyerId: toObjectId(buyerId, "buyerId"),
    isRemoved: false,
  });

  if (!review) {
    throw new AppError(404, "Review not found or you cannot delete this review");
  }

  await recalculateProductRating(review.productId);
  return { deleted: true, reviewId };
}

export async function adminRemoveReview(
  reviewId: string,
  moderationReason: string
) {
  const reason = moderationReason.trim();
  if (!reason) {
    throw new AppError(
      400,
      "A moderation reason is required when removing a review"
    );
  }

  const review = await ReviewModel.findByIdAndUpdate(
    toObjectId(reviewId, "reviewId"),
    {
      $set: {
        isRemoved: true,
        moderationReason: reason,
      },
    },
    { returnDocument: "after" }
  );

  if (!review) {
    throw new AppError(404, "Review not found");
  }

  await recalculateProductRating(review.productId);
  return review.toObject();
}
