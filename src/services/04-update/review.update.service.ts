import { AppError } from "../../middleware/error.middleware.js";
import { ReviewModel } from "../../models/index.js";
import type { UpdateReviewInput } from "../../types/index.js";
import { recalculateProductRating, toObjectId } from "../01-shared/helper.js";

export async function updateOwnReview(
  buyerId: string,
  reviewId: string,
  input: UpdateReviewInput
) {
  const review = await ReviewModel.findOne({
    _id: toObjectId(reviewId, "reviewId"),
    buyerId: toObjectId(buyerId, "buyerId"),
    isRemoved: false,
  });

  if (!review) {
    throw new AppError(404, "Review not found or you cannot edit this review");
  }

  if (input.rating !== undefined) review.rating = input.rating;
  if (input.comment !== undefined) review.comment = input.comment;

  await review.save();
  await recalculateProductRating(review.productId);

  return review.toObject();
}
