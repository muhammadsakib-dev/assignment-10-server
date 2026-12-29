import path from "node:path";
import { AppError } from "../../middleware/error.middleware.js";
import {
  OrderModel,
  ProductModel,
  ReviewModel,
  UserModel,
} from "../../models/index.js";
import type { PaginationMeta } from "../../types/index.js";
import {
  buildPaginationMeta,
  getBlockedSellerIds,
  SAFE_USER_FIELDS,
  toObjectId,
} from "../01-shared/helper.js";
import type { AuthorizedDownloadPayload } from "../01-shared/storage.service.js";

export async function getAuthenticatedUserProfile(userId: string) {
  const user = await UserModel.findById(toObjectId(userId, "userId"))
    .select(SAFE_USER_FIELDS)
    .lean();

  if (!user) {
    throw new AppError(404, "User profile not found");
  }

  return {
    ...user,
    sellerApplication: user.sellerApplication ?? { status: "none" },
    sellerVerification: user.sellerVerification ?? { status: "unverified" },
    wishlist: user.wishlist ?? [],
  };
}

export async function getBuyerOverview(buyerId: string) {
  const buyerObjectId = toObjectId(buyerId, "buyerId");

  const [orderSummary, totalReviews, recentPurchases, recentDownloads] =
    await Promise.all([
      OrderModel.aggregate<{
        _id: null;
        totalPurchases: number;
        totalSpent: number;
        downloadableProducts: number;
      }>([
        { $match: { buyerId: buyerObjectId, paymentStatus: "paid" } },
        {
          $group: {
            _id: null,
            totalPurchases: { $sum: 1 },
            totalSpent: { $sum: "$totalAmount" },
            downloadableProducts: { $sum: { $size: "$items" } },
          },
        },
      ]),
      ReviewModel.countDocuments({
        buyerId: buyerObjectId,
        isRemoved: false,
      }),
      OrderModel.find({ buyerId: buyerObjectId })
        .sort({ createdAt: -1 })
        .limit(5)
        .select(
          "orderNumber items.productId items.productName items.thumbnail items.effectivePrice items.quantity totalAmount paymentStatus orderStatus createdAt"
        )
        .lean(),
      OrderModel.aggregate([
        { $match: { buyerId: buyerObjectId, paymentStatus: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.lastDownloadedAt": { $ne: null } } },
        { $sort: { "items.lastDownloadedAt": -1 } },
        { $limit: 5 },
        {
          $project: {
            orderId: "$_id",
            orderNumber: 1,
            productId: "$items.productId",
            productName: "$items.productName",
            thumbnail: "$items.thumbnail",
            lastDownloadedAt: "$items.lastDownloadedAt",
          },
        },
      ]),
    ]);

  const stats = orderSummary[0];

  return {
    stats: {
      totalPurchases: stats?.totalPurchases ?? 0,
      totalSpent: Math.round((stats?.totalSpent ?? 0) * 100) / 100,
      downloadableProducts: stats?.downloadableProducts ?? 0,
      totalReviews,
    },
    recentPurchases,
    recentDownloads,
  };
}

export async function getBuyerOrders(
  buyerId: string,
  page: number,
  limit: number
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const buyerObjectId = toObjectId(buyerId, "buyerId");
  const skip = (page - 1) * limit;

  const [items, totalCount] = await Promise.all([
    OrderModel.find({ buyerId: buyerObjectId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select("-items.commission -items.netEarnings -stripeSessionId -__v")
      .lean(),
    OrderModel.countDocuments({ buyerId: buyerObjectId }),
  ]);

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getBuyerOrderById(buyerId: string, orderId: string) {
  const order = await OrderModel.findOne({
    _id: toObjectId(orderId, "orderId"),
    buyerId: toObjectId(buyerId, "buyerId"),
  })
    .select("-items.commission -items.netEarnings -stripeSessionId -__v")
    .lean();

  if (!order) {
    throw new AppError(404, "Order not found");
  }

  return order;
}

export async function getBuyerOrderByNumber(
  buyerId: string,
  orderNumber: string
) {
  const order = await OrderModel.findOne({
    orderNumber,
    buyerId: toObjectId(buyerId, "buyerId"),
  })
    .select("-items.commission -items.netEarnings -stripeSessionId -__v")
    .lean();

  if (!order) {
    throw new AppError(404, "Order not found");
  }

  return order;
}

export async function prepareAuthorizedDownload(
  buyerId: string,
  orderId: string,
  productId: string
): Promise<AuthorizedDownloadPayload> {
  const buyerObjectId = toObjectId(buyerId, "buyerId");
  const orderObjectId = toObjectId(orderId, "orderId");
  const productObjectId = toObjectId(productId, "productId");

  const order = await OrderModel.findOne({
    _id: orderObjectId,
    buyerId: buyerObjectId,
    paymentStatus: "paid",
    "items.productId": productObjectId,
  });

  if (!order) {
    throw new AppError(
      403,
      "Download access denied. You must own a verified paid order for this product."
    );
  }

  const product = await ProductModel.findById(productObjectId)
    .select("+fileStorageKey name slug fileType")
    .lean();

  if (!product || !product.fileStorageKey) {
    throw new AppError(404, "Digital asset file is unavailable");
  }

  const sanitizedBase = product.name
    .replace(/[^a-zA-Z0-9-_ ]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  const ext = path.extname(product.fileStorageKey);

  return {
    fileStorageKey: product.fileStorageKey,
    downloadName: `${sanitizedBase || "pixelmart-asset"}${ext}`,
    productName: product.name,
    productSlug: product.slug,
    fileType: product.fileType,
    onDownloadReady: async () => {
      await OrderModel.updateOne(
        { _id: orderObjectId, "items.productId": productObjectId },
        { $set: { "items.$.lastDownloadedAt": new Date() } }
      );
    },
  };
}

export async function getBuyerReviewsAndEligibleProducts(buyerId: string) {
  const buyerObjectId = toObjectId(buyerId, "buyerId");

  const [reviews, allBuyerReviews, paidOrders, blockedSellerIds] =
    await Promise.all([
      ReviewModel.find({ buyerId: buyerObjectId, isRemoved: false })
        .sort({ createdAt: -1 })
        .populate("productId", "name slug thumbnail")
        .lean(),
      ReviewModel.find({ buyerId: buyerObjectId }).select("productId").lean(),
      OrderModel.find({ buyerId: buyerObjectId, paymentStatus: "paid" })
        .select("items.productId items.productName items.thumbnail")
        .lean(),
      getBlockedSellerIds(),
    ]);

  // Include admin-removed reviews so buyers cannot hit a 409 trying to re-review the same product
  const reviewedIds = new Set<string>(
    allBuyerReviews.map((rev) => rev.productId.toString())
  );

  const eligibleMap = new Map<
    string,
    { productId: string; productName: string; thumbnail: string }
  >();

  for (const order of paidOrders) {
    for (const item of order.items) {
      const pid = item.productId.toString();
      if (!reviewedIds.has(pid) && !eligibleMap.has(pid)) {
        eligibleMap.set(pid, {
          productId: pid,
          productName: item.productName,
          thumbnail: item.thumbnail,
        });
      }
    }
  }

  const candidateIds = Array.from(eligibleMap.keys()).map((id) =>
    toObjectId(id, "productId")
  );
  const approvedProducts =
    candidateIds.length > 0
      ? await ProductModel.find({
          _id: { $in: candidateIds },
          status: "approved",
          ...(blockedSellerIds.length > 0
            ? { sellerId: { $nin: blockedSellerIds } }
            : {}),
        })
          .select("_id")
          .lean()
      : [];
  const approvedIdSet = new Set(
    approvedProducts.map((prod) => prod._id.toString())
  );

  return {
    reviews,
    eligibleProducts: Array.from(eligibleMap.values()).filter((item) =>
      approvedIdSet.has(item.productId)
    ),
  };
}

export async function getBuyerWishlist(buyerId: string) {
  const blockedSellerIds = await getBlockedSellerIds();
  const user = await UserModel.findById(toObjectId(buyerId, "buyerId"))
    .select("wishlist")
    .populate({
      path: "wishlist",
      match: {
        status: "approved",
        ...(blockedSellerIds.length > 0
          ? { sellerId: { $nin: blockedSellerIds } }
          : {}),
      },
      select:
        "-fileStorageKey -pendingFileStorageKey -pendingFileType -pendingFileSize -rejectionReason -__v",
      populate: [
        { path: "categoryId", select: "name slug" },
        {
          path: "sellerId",
          select:
            "name image sellerApplication.storeName sellerVerification.status",
        },
      ],
    })
    .lean();

  if (!user) {
    throw new AppError(404, "User not found");
  }

  return user.wishlist ?? [];
}
