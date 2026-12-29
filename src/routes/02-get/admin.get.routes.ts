import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  getAdminOrders,
  getAdminOverview,
  getAdminPayments,
  getAdminProducts,
  getAdminReviews,
  getAdminSellerApplications,
  getAdminSellerVerifications,
  getAdminUserById,
  getAdminUsers,
} from "../../services/index.js";
import type {
  AccountStatus,
  OrderStatus,
  PaginationParams,
  PaymentStatus,
  ProductStatus,
  SellerApplicationStatus,
  SellerVerificationStatus,
  UserRole,
} from "../../types/index.js";
import {
  adminOrdersQuerySchema,
  adminPaymentsQuerySchema,
  adminProductsQuerySchema,
  adminSellerApplicationsQuerySchema,
  adminSellerVerificationsQuerySchema,
  adminUsersQuerySchema,
  idParamSchema,
  paginationQuerySchema,
} from "../01-schemas/index.js";

const router = Router();

router.get("/admin/overview", verifyToken, verifyAdmin, async (_req, res) => {
  const overview = await getAdminOverview();
  res.json({ success: true, data: overview });
});

router.get(
  "/admin/users",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminUsersQuerySchema }),
  async (_req, res) => {
    const { page, limit, search, role, accountStatus } =
      res.locals.validatedQuery as PaginationParams & {
        search?: string;
        role?: UserRole;
        accountStatus?: AccountStatus;
      };
    const { items, meta } = await getAdminUsers(
      page,
      limit,
      search,
      role,
      accountStatus
    );
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/admin/users/:id",
  verifyToken,
  verifyAdmin,
  validateRequest({ params: idParamSchema }),
  async (_req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const user = await getAdminUserById(id);
    res.json({ success: true, data: user });
  }
);

router.get(
  "/admin/seller-applications",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminSellerApplicationsQuerySchema }),
  async (_req, res) => {
    const { status } = res.locals.validatedQuery as {
      status?: Exclude<SellerApplicationStatus, "none">;
    };
    const applications = await getAdminSellerApplications(status);
    res.json({ success: true, data: applications });
  }
);

router.get(
  "/admin/seller-verifications",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminSellerVerificationsQuerySchema }),
  async (_req, res) => {
    const { status } = res.locals.validatedQuery as {
      status?: Exclude<SellerVerificationStatus, "unverified">;
    };
    const requests = await getAdminSellerVerifications(status);
    res.json({ success: true, data: requests });
  }
);

router.get(
  "/admin/products",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminProductsQuerySchema }),
  async (_req, res) => {
    const { page, limit, status, search } =
      res.locals.validatedQuery as PaginationParams & {
        status?: ProductStatus;
        search?: string;
      };
    const { items, meta } = await getAdminProducts(page, limit, status, search);
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/admin/orders",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminOrdersQuerySchema }),
  async (_req, res) => {
    const { page, limit, search, orderStatus, paymentStatus } =
      res.locals.validatedQuery as PaginationParams & {
        search?: string;
        orderStatus?: OrderStatus;
        paymentStatus?: PaymentStatus;
      };
    const { items, meta } = await getAdminOrders(
      page,
      limit,
      search,
      orderStatus,
      paymentStatus
    );
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/admin/payments",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: adminPaymentsQuerySchema }),
  async (_req, res) => {
    const { page, limit, search, status } =
      res.locals.validatedQuery as PaginationParams & {
        search?: string;
        status?: PaymentStatus;
      };
    const { items, meta } = await getAdminPayments(page, limit, search, status);
    res.json({ success: true, data: items, meta });
  }
);

router.get(
  "/admin/reviews",
  verifyToken,
  verifyAdmin,
  validateRequest({ query: paginationQuerySchema }),
  async (_req, res) => {
    const { page, limit } = res.locals.validatedQuery as PaginationParams;
    const { items, meta } = await getAdminReviews(page, limit);
    res.json({ success: true, data: items, meta });
  }
);

export const adminGetRouter = router;
