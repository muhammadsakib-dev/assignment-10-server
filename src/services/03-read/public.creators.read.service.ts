import { AppError } from "../../middleware/error.middleware.js";
import { ProductModel, ReviewModel, UserModel } from "../../models/index.js";
import { getBlockedSellerIds, toObjectId } from "../01-shared/helper.js";

export async function getFeaturedCreators(limit = 6) {
  const blockedSellerIds = await getBlockedSellerIds();
  return ProductModel.aggregate([
    {
      $match: {
        status: "approved",
        ...(blockedSellerIds.length > 0
          ? { sellerId: { $nin: blockedSellerIds } }
          : {}),
      },
    },
    {
      $group: {
        _id: "$sellerId",
        publishedProducts: { $sum: 1 },
        totalSales: { $sum: "$totalSales" },
        avgRating: {
          $avg: {
            $cond: [{ $gt: ["$reviewCount", 0] }, "$averageRating", null],
          },
        },
      },
    },
    { $sort: { totalSales: -1, publishedProducts: -1 } },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "seller",
      },
    },
    { $unwind: "$seller" },
    {
      $match: {
        "seller.role": "seller",
        "seller.accountStatus": "active",
      },
    },
    { $limit: limit },
    {
      $project: {
        _id: "$seller._id",
        name: "$seller.name",
        image: "$seller.image",
        storeName: "$seller.sellerApplication.storeName",
        isVerified: {
          $eq: ["$seller.sellerVerification.status", "verified"],
        },
        publishedProducts: 1,
        totalSales: 1,
        averageRating: { $ifNull: [{ $round: ["$avgRating", 1] }, 0] },
      },
    },
  ]);
}

export async function getPublicCreatorProfile(sellerId: string) {
  const objectId = toObjectId(sellerId, "sellerId");
  const seller = await UserModel.findOne({
    _id: objectId,
    role: "seller",
    accountStatus: "active",
  })
    .select(
      "name image bio sellerApplication.storeName sellerApplication.storeDescription sellerApplication.portfolioUrl sellerVerification.status createdAt"
    )
    .lean();

  if (!seller) {
    throw new AppError(404, "Creator profile not found");
  }

  const products = await ProductModel.find({
    sellerId: objectId,
    status: "approved",
  })
    .select("-rejectionReason -__v")
    .sort({ totalSales: -1, createdAt: -1 })
    .limit(50)
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image sellerApplication.storeName sellerVerification.status"
    )
    .lean();

  return { seller, products };
}

export async function getFeaturedReviews(limit = 6) {
  const blockedSellerIds = await getBlockedSellerIds();
  return ReviewModel.aggregate([
    {
      $match: {
        isRemoved: false,
        ...(blockedSellerIds.length > 0
          ? { sellerId: { $nin: blockedSellerIds } }
          : {}),
      },
    },
    { $sort: { rating: -1, createdAt: -1 } },
    {
      $lookup: {
        from: "products",
        localField: "productId",
        foreignField: "_id",
        pipeline: [
          { $match: { status: "approved" } },
          { $project: { _id: 1, name: 1, slug: 1, thumbnail: 1 } },
        ],
        as: "product",
      },
    },
    { $unwind: "$product" },
    { $limit: Math.max(4, limit) },
    {
      $lookup: {
        from: "users",
        localField: "buyerId",
        foreignField: "_id",
        pipeline: [{ $project: { _id: 1, name: 1, image: 1 } }],
        as: "buyer",
      },
    },
    { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 1,
        rating: 1,
        comment: 1,
        createdAt: 1,
        buyerId: "$buyer",
        productId: "$product",
      },
    },
  ]);
}
