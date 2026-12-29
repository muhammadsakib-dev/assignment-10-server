import type { QueryFilter } from "mongoose";
import { OrderModel, ProductModel, ReviewModel } from "../../models/index.js";
import type {
  IProduct,
  IReview,
  PaginationMeta,
  ProductStatus,
} from "../../types/index.js";
import { buildPaginationMeta, roundCurrency, toObjectId } from "../01-shared/helper.js";

export async function getSellerOverview(sellerId: string) {
  const sellerObjectId = toObjectId(sellerId, "sellerId");

  const [productStats, salesStats, monthlyChart, bestSellingProducts] =
    await Promise.all([
      ProductModel.aggregate<{
        _id: ProductStatus;
        count: number;
        ratingSum: number;
        ratedCount: number;
      }>([
        { $match: { sellerId: sellerObjectId } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            ratingSum: {
              $sum: { $cond: [{ $gt: ["$reviewCount", 0] }, "$averageRating", 0] },
            },
            ratedCount: {
              $sum: { $cond: [{ $gt: ["$reviewCount", 0] }, 1, 0] },
            },
          },
        },
      ]),
      OrderModel.aggregate<{
        _id: null;
        totalSales: number;
        grossRevenue: number;
        platformCommission: number;
        estimatedEarnings: number;
      }>([
        { $match: { paymentStatus: "paid", "items.sellerId": sellerObjectId } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": sellerObjectId } },
        {
          $group: {
            _id: null,
            totalSales: { $sum: "$items.quantity" },
            grossRevenue: { $sum: "$items.grossSale" },
            platformCommission: { $sum: "$items.commission" },
            estimatedEarnings: { $sum: "$items.netEarnings" },
          },
        },
      ]),
      OrderModel.aggregate<{
        month: string;
        sales: number;
        grossSales: number;
        netEarnings: number;
      }>([
        { $match: { paymentStatus: "paid", "items.sellerId": sellerObjectId } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": sellerObjectId } },
        {
          $group: {
            _id: {
              year: { $year: { $ifNull: ["$paidAt", "$createdAt"] } },
              month: { $month: { $ifNull: ["$paidAt", "$createdAt"] } },
            },
            sales: { $sum: "$items.quantity" },
            grossSales: { $sum: "$items.grossSale" },
            netEarnings: { $sum: "$items.netEarnings" },
          },
        },
        { $sort: { "_id.year": -1, "_id.month": -1 } },
        { $limit: 12 },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        {
          $project: {
            _id: 0,
            month: {
              $concat: [
                { $toString: "$_id.year" },
                "-",
                {
                  $cond: [
                    { $lt: ["$_id.month", 10] },
                    { $concat: ["0", { $toString: "$_id.month" }] },
                    { $toString: "$_id.month" },
                  ],
                },
              ],
            },
            sales: 1,
            grossSales: { $round: ["$grossSales", 2] },
            netEarnings: { $round: ["$netEarnings", 2] },
          },
        },
      ]),
      ProductModel.find({ sellerId: sellerObjectId, status: "approved" })
        .sort({ totalSales: -1, averageRating: -1 })
        .limit(5)
        .select("name thumbnail regularPrice discountPrice totalSales averageRating")
        .lean(),
    ]);

  const statusCounts: Record<ProductStatus, number> = {
    approved: 0,
    pending: 0,
    rejected: 0,
    archived: 0,
  };

  let ratingSum = 0;
  let ratedCount = 0;
  for (const row of productStats) {
    statusCounts[row._id] = row.count;
    ratingSum += row.ratingSum;
    ratedCount += row.ratedCount;
  }

  const totalProducts =
    statusCounts.approved +
    statusCounts.pending +
    statusCounts.rejected +
    statusCounts.archived;

  const sales = salesStats[0];

  return {
    stats: {
      totalProducts,
      approvedProducts: statusCounts.approved,
      pendingProducts: statusCounts.pending,
      rejectedProducts: statusCounts.rejected,
      totalSales: sales?.totalSales ?? 0,
      grossRevenue: roundCurrency(sales?.grossRevenue ?? 0),
      estimatedEarnings: roundCurrency(sales?.estimatedEarnings ?? 0),
      averageProductRating:
        ratedCount > 0 ? Math.round((ratingSum / ratedCount) * 10) / 10 : 0,
    },
    monthlyStats: monthlyChart,
    bestSellingProducts,
  };
}

export async function getSellerProducts(
  sellerId: string,
  page: number,
  limit: number,
  status?: ProductStatus
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const filter: QueryFilter<IProduct> = {
    sellerId: toObjectId(sellerId, "sellerId"),
  };
  if (status) {
    filter.status = status;
  }

  const skip = (page - 1) * limit;
  const [rawItems, totalCount] = await Promise.all([
    ProductModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select("+fileStorageKey")
      .populate("categoryId", "name slug")
      .lean(),
    ProductModel.countDocuments(filter),
  ]);

  const items = rawItems.map(({ fileStorageKey, ...publicFields }) => ({
    ...publicFields,
    hasDeliverableFile: Boolean(fileStorageKey),
  }));

  return {
    items,
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getSellerSales(
  sellerId: string,
  page: number,
  limit: number
): Promise<{ items: unknown[]; meta: PaginationMeta }> {
  const sellerObjectId = toObjectId(sellerId, "sellerId");
  const skip = (page - 1) * limit;

  const [result] = await OrderModel.aggregate<{
    metadata: Array<{ totalCount: number }>;
    data: unknown[];
  }>([
    { $match: { paymentStatus: "paid", "items.sellerId": sellerObjectId } },
    { $unwind: "$items" },
    { $match: { "items.sellerId": sellerObjectId } },
    { $sort: { paidAt: -1, createdAt: -1 } },
    {
      $facet: {
        metadata: [{ $count: "totalCount" }],
        data: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              orderId: "$_id",
              orderNumber: "$orderNumber",
              productId: "$items.productId",
              productName: "$items.productName",
              thumbnail: "$items.thumbnail",
              purchaseDate: { $ifNull: ["$paidAt", "$createdAt"] },
              quantity: "$items.quantity",
              grossSale: "$items.grossSale",
              commission: "$items.commission",
              netEarnings: "$items.netEarnings",
            },
          },
        ],
      },
    },
  ]);

  const totalCount = result?.metadata[0]?.totalCount ?? 0;
  return {
    items: result?.data ?? [],
    meta: buildPaginationMeta(totalCount, page, limit),
  };
}

export async function getSellerEarnings(sellerId: string) {
  const sellerObjectId = toObjectId(sellerId, "sellerId");

  const [totals, history] = await Promise.all([
    OrderModel.aggregate<{
      _id: null;
      totalGrossSales: number;
      platformCommission: number;
      estimatedNetEarnings: number;
      totalUnitsSold: number;
    }>([
      { $match: { paymentStatus: "paid", "items.sellerId": sellerObjectId } },
      { $unwind: "$items" },
      { $match: { "items.sellerId": sellerObjectId } },
      {
        $group: {
          _id: null,
          totalGrossSales: { $sum: "$items.grossSale" },
          platformCommission: { $sum: "$items.commission" },
          estimatedNetEarnings: { $sum: "$items.netEarnings" },
          totalUnitsSold: { $sum: "$items.quantity" },
        },
      },
    ]),
    OrderModel.aggregate([
      { $match: { paymentStatus: "paid", "items.sellerId": sellerObjectId } },
      { $unwind: "$items" },
      { $match: { "items.sellerId": sellerObjectId } },
      { $sort: { paidAt: -1, createdAt: -1 } },
      { $limit: 50 },
      {
        $project: {
          _id: 0,
          orderId: "$_id",
          orderNumber: "$orderNumber",
          transactionId: "$transactionId",
          productName: "$items.productName",
          grossSale: "$items.grossSale",
          commission: "$items.commission",
          netEarnings: "$items.netEarnings",
          paidAt: { $ifNull: ["$paidAt", "$createdAt"] },
        },
      },
    ]),
  ]);

  const summary = totals[0];
  return {
    summary: {
      totalGrossSales: roundCurrency(summary?.totalGrossSales ?? 0),
      platformCommission: roundCurrency(summary?.platformCommission ?? 0),
      estimatedNetEarnings: roundCurrency(summary?.estimatedNetEarnings ?? 0),
      totalUnitsSold: summary?.totalUnitsSold ?? 0,
      commissionRatePercent: 10,
    },
    history,
  };
}

export async function getSellerReviews(
  sellerId: string,
  productId?: string,
  rating?: number
) {
  const filter: QueryFilter<IReview> = {
    sellerId: toObjectId(sellerId, "sellerId"),
    isRemoved: false,
  };

  if (productId) {
    filter.productId = toObjectId(productId, "productId");
  }
  if (typeof rating === "number") {
    filter.rating = rating;
  }

  return ReviewModel.find(filter)
    .select("rating comment createdAt buyerId productId")
    .sort({ createdAt: -1 })
    .limit(100)
    .populate("buyerId", "name image")
    .populate("productId", "name slug thumbnail")
    .lean();
}
