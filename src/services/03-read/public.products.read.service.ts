import type { PipelineStage, QueryFilter } from "mongoose";
import { AppError } from "../../middleware/error.middleware.js";
import {
  CategoryModel,
  ProductModel,
  ReviewModel,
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
} from "../01-shared/helper.js";

async function findApprovedProductList(
  sort: Record<string, 1 | -1>,
  limit: number
) {
  const blockedSellerIds = await getBlockedSellerIds();
  return ProductModel.find({
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
  })
    .select("-rejectionReason -__v")
    .sort(sort)
    .limit(limit)
    .populate("categoryId", "name slug")
    .populate(
      "sellerId",
      "name image sellerApplication.storeName sellerVerification.status"
    )
    .lean();
}

export async function listActiveCategories() {
  const blockedSellerIds = await getBlockedSellerIds();
  return CategoryModel.aggregate([
    { $match: { isActive: true } },
    {
      $lookup: {
        from: "products",
        let: { catId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$categoryId", "$$catId"] },
              status: "approved",
              ...(blockedSellerIds.length > 0
                ? { sellerId: { $nin: blockedSellerIds } }
                : {}),
            },
          },
          { $count: "count" },
        ],
        as: "productStats",
      },
    },
    {
      $addFields: {
        productCount: {
          $ifNull: [{ $arrayElemAt: ["$productStats.count", 0] }, 0],
        },
      },
    },
    { $project: { productStats: 0, __v: 0 } },
    { $sort: { productCount: -1, name: 1 } },
  ]);
}

export async function getProductSearchSuggestions(q: string, limit = 5) {
  const trimmed = q.trim();
  if (!trimmed) {
    return { items: [], totalCount: 0 };
  }

  const blockedSellerIds = await getBlockedSellerIds();
  const safePattern = new RegExp(escapeRegex(trimmed), "i");
  const matchFilter: QueryFilter<IProduct> = {
    status: "approved",
    ...(blockedSellerIds.length > 0
      ? { sellerId: { $nin: blockedSellerIds } }
      : {}),
    $or: [{ name: safePattern }, { tags: safePattern }],
  };

  const candidateLimit = Math.min(Math.max(limit * 3, 12), 30);
  const [candidates, totalCount] = await Promise.all([
    ProductModel.find(matchFilter)
      .select(
        "_id name slug thumbnail categoryId regularPrice discountPrice fileType totalSales"
      )
      .sort({ totalSales: -1, averageRating: -1 })
      .limit(candidateLimit)
      .populate("categoryId", "name slug")
      .lean(),
    ProductModel.countDocuments(matchFilter),
  ]);

  const lowerQuery = trimmed.toLowerCase();
  const ranked = candidates
    .map((item, idx) => {
      const lowerName = item.name.toLowerCase();
      const tier = lowerName.startsWith(lowerQuery)
        ? 0
        : lowerName.includes(lowerQuery)
          ? 1
          : 2;
      return { item, tier, idx };
    })
    .sort((a, b) => a.tier - b.tier || a.idx - b.idx)
    .slice(0, limit)
    .map((entry) => entry.item);

  return { items: ranked, totalCount };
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
      ? { effectivePrice: 1, createdAt: -1, _id: -1 }
      : filter.sort === "price_desc"
        ? { effectivePrice: -1, createdAt: -1, _id: -1 }
        : filter.sort === "best_selling"
          ? { totalSales: -1, averageRating: -1, _id: -1 }
          : { createdAt: -1, _id: -1 };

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
              pendingFileStorageKey: 0,
              pendingFileType: 0,
              pendingFileSize: 0,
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
  return findApprovedProductList(
    { averageRating: -1, totalSales: -1, createdAt: -1 },
    6
  );
}

export async function getTrendingProducts(limit = 6) {
  return findApprovedProductList({ totalSales: -1, averageRating: -1 }, limit);
}

export async function getRecentProducts(limit = 6) {
  return findApprovedProductList({ createdAt: -1 }, limit);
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
