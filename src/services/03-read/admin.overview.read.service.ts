import { OrderModel, ProductModel, UserModel } from "../../models/index.js";
import type { ProductStatus, UserRole } from "../../types/index.js";
import { roundCurrency } from "../01-shared/helper.js";

export async function getAdminOverview() {
  const [
    userCounts,
    productCounts,
    orderTotals,
    monthlySalesRevenue,
    userRegistrations,
    categoryDistribution,
  ] = await Promise.all([
    UserModel.aggregate<{ _id: UserRole; count: number }>([
      { $group: { _id: "$role", count: { $sum: 1 } } },
    ]),
    ProductModel.aggregate<{ _id: ProductStatus; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    OrderModel.aggregate<{
      _id: null;
      totalOrders: number;
      paidOrders: number;
      verifiedGrossRevenue: number;
    }>([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          paidOrders: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
          },
          verifiedGrossRevenue: {
            $sum: {
              $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$totalAmount", 0],
            },
          },
        },
      },
    ]),
    OrderModel.aggregate([
      { $match: { paymentStatus: "paid" } },
      {
        $group: {
          _id: {
            year: { $year: { $ifNull: ["$paidAt", "$createdAt"] } },
            month: { $month: { $ifNull: ["$paidAt", "$createdAt"] } },
          },
          orders: { $sum: 1 },
          revenue: { $sum: "$totalAmount" },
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
          orders: 1,
          revenue: { $round: ["$revenue", 2] },
        },
      },
    ]),
    UserModel.aggregate([
      { $match: { createdAt: { $type: "date" } } },
      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
            month: { $month: "$createdAt" },
          },
          registrations: { $sum: 1 },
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
          registrations: 1,
        },
      },
    ]),
    ProductModel.aggregate([
      { $match: { status: "approved" } },
      { $group: { _id: "$categoryId", productCount: { $sum: 1 } } },
      {
        $lookup: {
          from: "categories",
          localField: "_id",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          categoryId: "$_id",
          categoryName: { $ifNull: ["$category.name", "Uncategorized"] },
          productCount: 1,
        },
      },
      { $sort: { productCount: -1 } },
    ]),
  ]);

  const roleMap: Record<UserRole, number> = { buyer: 0, seller: 0, admin: 0 };
  for (const row of userCounts) {
    roleMap[row._id] = row.count;
  }

  const productMap: Record<ProductStatus, number> = {
    approved: 0,
    pending: 0,
    rejected: 0,
    archived: 0,
  };
  for (const row of productCounts) {
    productMap[row._id] = row.count;
  }

  const orderStat = orderTotals[0];

  return {
    stats: {
      totalUsers: roleMap.buyer + roleMap.seller + roleMap.admin,
      totalSellers: roleMap.seller,
      totalBuyers: roleMap.buyer,
      totalAdmins: roleMap.admin,
      totalProducts:
        productMap.approved +
        productMap.pending +
        productMap.rejected +
        productMap.archived,
      pendingApprovals: productMap.pending,
      totalOrders: orderStat?.totalOrders ?? 0,
      paidOrders: orderStat?.paidOrders ?? 0,
      verifiedGrossRevenue: roundCurrency(orderStat?.verifiedGrossRevenue ?? 0),
    },
    charts: {
      monthlySalesRevenue,
      userRegistrations,
      categoryDistribution,
    },
  };
}
