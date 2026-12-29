import { Router } from "express";
import { verifyAdmin, verifyToken } from "../../middleware/auth.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  adminChangeUserRole,
  adminChangeUserStatus,
  adminReviewSellerApplication,
  adminReviewSellerVerification,
  adminUpdateCategory,
  adminUpdateProductStatus,
} from "../../services/index.js";
import type {
  AccountStatus,
  AuthenticatedRequest,
  ProductStatus,
  UserRole,
} from "../../types/index.js";
import {
  adminChangeRoleBodySchema,
  adminChangeStatusBodySchema,
  adminProductStatusBodySchema,
  adminReviewApplicationBodySchema,
  adminReviewVerificationBodySchema,
  adminUpdateCategoryBodySchema,
  idParamSchema,
  userIdParamSchema,
} from "../01-schemas/index.js";

const router = Router();

router.patch(
  "/admin/users/:id/role",
  verifyToken,
  verifyAdmin,
  validateRequest({ params: idParamSchema, body: adminChangeRoleBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { role } = req.body as { role: UserRole };
    const updated = await adminChangeUserRole(id, role, req.user!.id);
    res.json({
      success: true,
      data: updated,
      message: `User role updated to ${role}`,
    });
  }
);

router.patch(
  "/admin/users/:id/status",
  verifyToken,
  verifyAdmin,
  validateRequest({ params: idParamSchema, body: adminChangeStatusBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { accountStatus } = req.body as { accountStatus: AccountStatus };
    const updated = await adminChangeUserStatus(
      id,
      accountStatus,
      req.user!.id
    );
    res.json({
      success: true,
      data: updated,
      message: `User account ${accountStatus === "blocked" ? "blocked" : "unblocked"}`,
    });
  }
);

router.patch(
  "/admin/seller-applications/:userId",
  verifyToken,
  verifyAdmin,
  validateRequest({
    params: userIdParamSchema,
    body: adminReviewApplicationBodySchema,
  }),
  async (req, res) => {
    const { userId } = res.locals.validatedParams as { userId: string };
    const { decision, rejectionReason } = req.body as {
      decision: "approved" | "rejected";
      rejectionReason?: string;
    };
    const updated = await adminReviewSellerApplication(
      userId,
      decision,
      rejectionReason
    );
    res.json({
      success: true,
      data: updated,
      message: `Seller application ${decision}`,
    });
  }
);

router.patch(
  "/admin/seller-verifications/:userId",
  verifyToken,
  verifyAdmin,
  validateRequest({
    params: userIdParamSchema,
    body: adminReviewVerificationBodySchema,
  }),
  async (req, res) => {
    const { userId } = res.locals.validatedParams as { userId: string };
    const { decision, rejectionReason } = req.body as {
      decision: "verified" | "rejected";
      rejectionReason?: string;
    };
    const updated = await adminReviewSellerVerification(
      userId,
      decision,
      rejectionReason
    );
    res.json({
      success: true,
      data: updated,
      message: `Seller verification ${decision}`,
    });
  }
);

router.patch(
  "/admin/products/:id/status",
  verifyToken,
  verifyAdmin,
  validateRequest({
    params: idParamSchema,
    body: adminProductStatusBodySchema,
  }),
  async (req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { status, rejectionReason } = req.body as {
      status: Exclude<ProductStatus, "pending">;
      rejectionReason?: string;
    };
    const updated = await adminUpdateProductStatus(id, status, rejectionReason);
    res.json({
      success: true,
      data: updated,
      message: `Product marked as ${status}`,
    });
  }
);

router.patch(
  "/admin/categories/:id",
  verifyToken,
  verifyAdmin,
  validateRequest({
    params: idParamSchema,
    body: adminUpdateCategoryBodySchema,
  }),
  async (req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const body = req.body as {
      name?: string;
      description?: string;
      isActive?: boolean;
    };
    const updated = await adminUpdateCategory(id, body);
    res.json({
      success: true,
      data: updated,
      message: "Category updated successfully",
    });
  }
);

export const adminPatchRouter = router;
