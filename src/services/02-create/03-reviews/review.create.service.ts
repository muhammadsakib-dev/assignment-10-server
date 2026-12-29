import { AppError } from "../../../middleware/error.middleware.js";
import { OrderModel, ProductModel, ReviewModel } from "../../../models/index.js";
import type { CreateReviewInput } from "../../../types/index.js";
import { recalculateProductRating, toObjectId } from "../../01-shared/helper.js";

export async function createVerifiedReview(
  buyerId: string,
  input: CreateReviewInput
) {
  const buyerObjectId = toObjectId(buyerId, "buyerId");
  const productObjectId = toObjectId(input.productId, "productId");

  const product = await ProductModel.findOne({
    _id: productObjectId,
    status: "approved",
  }).lean();

  if (!product) {
    throw new AppError(404, "Product not found");
  }

  if (product.sellerId.toString() === buyerId) {
    throw new AppError(403, "Sellers cannot review their own products");
  }

  const verifiedOrder = await OrderModel.findOne({
    buyerId: buyerObjectId,
    paymentStatus: "paid",
    "items.productId": productObjectId,
  })
    .select("_id")
    .lean();

  if (!verifiedOrder) {
    throw new AppError(
      403,
      "Only verified purchasers can submit a review for this product"
    );
  }

  const existing = await ReviewModel.findOne({
    productId: productObjectId,
    buyerId: buyerObjectId,
  }).lean();

  if (existing) {
    throw new AppError(409, "You have already submitted a review for this product");
  }

  const review = await ReviewModel.create({
    productId: productObjectId,
    buyerId: buyerObjectId,
    sellerId: product.sellerId,
    orderId: verifiedOrder._id,
    rating: input.rating,
    comment: input.comment,
  });

  await recalculateProductRating(productObjectId);
  return review;
}
