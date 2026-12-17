import type { PipelineStage, QueryFilter } from "mongoose";
import { AppError } from "../../middleware/error.middleware.js";
import {
  CategoryModel,
  ProductModel,
  ReviewModel,
  UserModel,
} from "../../models/index.js";
import type {
  IProduct,
  PaginationMeta,
  ProductFilterQuery,
} from "../../types/index.js";
import {
  buildPaginationMeta,
  escapeRegex,
  getBlockedSellerIds,
  toObjectId,
} from "../helper.js";

export async function listActiveCategories() {
  return CategoryModel.find({ isActive: true }).sort({ name: 1 }).lean();
}

export async function exploreApprovedProducts(
  filter: ProductFilterQuery
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const blockedSellerIds = await getBlockedSellerIds();
  const matchConditions: QueryFilter<IProduct> = {
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  };

  if (filter.q && filter.q.trim().length > 0) {
    const safePattern = new RegExp(escapeRegex(filter.q.trim()), "i");
    matchConditions.$or = [
      { name: safePattern },
      { shortDescription: safePattern },
      { fullDescription: safePattern },
      { tags: safePattern },
    ];
  }

  if (filter.category) {
    if (filter.category.match(/^[a-fA-F0-9]{24}$/)) {
      matchConditions.categoryId = toObjectId(filter.category, "category");
    } else {
      const catDoc = await CategoryModel.findOne({
        slug: filter.category.toLowerCase(),
        isActive: true,
      })
        .select("_id")
        .lean();
      if (!catDoc) {
        return {
          items: [],
          meta: buildPaginationMeta(0, filter.page, filter.limit),
        };
      }
      matchConditions.categoryId = catDoc._id;
    }
  }

  if (filter.fileType && filter.fileType.trim().length > 0) {
    matchConditions.fileType = filter.fileType.trim().toUpperCase();
  }

  if (typeof filter.minRating === "number") {
    matchConditions.averageRating = { $gte: filter.minRating };
  }

  // Only compute effectivePrice when filtering or sorting by price so newest/best_selling use indexes directly
  const needsEffectivePrice =
    typeof filter.minPrice === "number" ||
    typeof filter.maxPrice === "number" ||
    filter.sort === "price_asc" ||
    filter.sort === "price_desc";

  const pipeline: PipelineStage[] = [{ $match: matchConditions }];

  if (needsEffectivePrice) {
    pipeline.push({
      $addFields: {
        effectivePrice: {
          $cond: {
            if: {
              $and: [
                { $ne: ["$discountPrice", null] },
                { $gt: ["$discountPrice", 0] },
                { $lt: ["$discountPrice", "$regularPrice"] },
              ],
            },
            then: "$discountPrice",
            else: "$regularPrice",
          },
        },
      },
    });
  }

  const priceBounds: Record<string, number> = {};
  if (typeof filter.minPrice === "number") {
    priceBounds.$gte = filter.minPrice;
  }
  if (typeof filter.maxPrice === "number") {
    priceBounds.$lte = filter.maxPrice;
  }
  if (Object.keys(priceBounds).length > 0) {
    pipeline.push({ $match: { effectivePrice: priceBounds } });
  }

  const sortStage: Record<string, 1 | -1> =
    filter.sort === "price_asc"
      ? { effectivePrice: 1, createdAt: -1 }
      : filter.sort === "price_desc"
        ? { effectivePrice: -1, createdAt: -1 }
        : filter.sort === "best_selling"
          ? { totalSales: -1, averageRating: -1 }
          : { createdAt: -1 };

  const skip = (filter.page - 1) * filter.limit;

  pipeline.push(
    { $sort: sortStage },
    {
      $facet: {
        metadata: [{ $count: "totalCount" }],
        data: [
          { $skip: skip },
          { $limit: filter.limit },
          {
            $lookup: {
              from: "categories",
              localField: "categoryId",
              foreignField: "_id",
              as: "category",
            },
          },
          { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: "users",
              localField: "sellerId",
              foreignField: "_id",
              pipeline: [
                {
                  $project: {
                    _id: 1,
                    name: 1,
                    image: 1,
                    "sellerApplication.storeName": 1,
                    "sellerVerification.status": 1,
                  },
                },
              ],
              as: "seller",
            },
          },
          { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
          {
            $project: {
              fileStorageKey: 0,
              rejectionReason: 0,
              __v: 0,
            },
          },
        ],
      },
    }
  );

  const [result] = await ProductModel.aggregate<{
    metadata: Array<{ totalCount: number }>;
    data: unknown[];
  }>(pipeline);

  const totalCount = result?.metadata[0]?.totalCount ?? 0;
  return {
    items: result?.data ?? [],
    meta: buildPaginationMeta(totalCount, filter.page, filter.limit),
  };
}

export async function getFeaturedProducts() {
  const blockedSellerIds = await getBlockedSellerIds();
  return ProductModel.find({
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("-rejectionReason -__v")
    .sort({ averageRating: -1, totalSales: -1, createdAt: -1 })
    .limit(6)
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image sellerApplication.storeName sellerVerification.status"
    )
    .lean();
}

export async function getTrendingProducts(limit = 6) {
  const blockedSellerIds = await getBlockedSellerIds();
  return ProductModel.find({
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("-rejectionReason -__v")
    .sort({ totalSales: -1, averageRating: -1 })
    .limit(limit)
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image sellerApplication.storeName sellerVerification.status"
    )
    .lean();
}

export async function getRecentProducts(limit = 6) {
  const blockedSellerIds = await getBlockedSellerIds();
  return ProductModel.find({
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("-rejectionReason -__v")
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image sellerApplication.storeName sellerVerification.status"
    )
    .lean();
}

export async function getPublicProductById(productId: string) {
  const objectId = toObjectId(productId, "productId");
  const blockedSellerIds = await getBlockedSellerIds();
  const product = await ProductModel.findOne({
    _id: objectId,
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("-rejectionReason -__v")
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image bio sellerApplication.storeName sellerApplication.storeDescription sellerVerification.status"
    )
    .lean();

  if (!product) {
    throw new AppError(404, "Product not found");
  }

  const reviews = await ReviewModel.find({
    productId: objectId,
    isRemoved: false,
  })
    .select("rating comment createdAt buyerId productId")
    .sort({ createdAt: -1 })
    .limit(100)
    .populate("buyerId", "name image")
    .lean();

  return { product, reviews };
}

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
        avgRating: { $avg: "$averageRating" },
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
        averageRating: { $round: ["$avgRating", 1] },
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
