import path from "node:path";
import { Router } from "express";
import {
  verifyAdmin,
  verifyBuyer,
  verifySeller,
  verifyToken,
} from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimit.middleware.js";
import { uploadDigitalProductFile } from "../../middleware/upload.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  adminChangeUserRole,
  adminChangeUserStatus,
  adminReviewSellerApplication,
  adminReviewSellerVerification,
  adminUpdateCategory,
  adminUpdateProductStatus,
  updateOwnProfile,
  updateOwnReview,
  updateSellerProduct,
} from "../../services/index.js";
import type {
  AccountStatus,
  AuthenticatedRequest,
  ProductStatus,
  UpdateProductInput,
  UpdateProfileInput,
  UpdateReviewInput,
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
  updateProductBodySchema,
  updateProfileBodySchema,
  updateReviewBodySchema,
  userIdParamSchema,
} from "../schemas.js";

const router = Router();

const productUpdateRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 25,
  message: "Too many product update requests. Please wait a moment.",
});

router.patch(
  "/users/me",
  verifyToken,
  validateRequest({ body: updateProfileBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as UpdateProfileInput;
    const updated = await updateOwnProfile(req.user!.id, body);
    res.json({
      success: true,
      data: updated,
      message: "Profile updated successfully",
    });
  }
);

router.patch(
  "/reviews/:id",
  verifyToken,
  verifyBuyer,
  validateRequest({ params: idParamSchema, body: updateReviewBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const body = req.body as UpdateReviewInput;
    const updated = await updateOwnReview(req.user!.id, id, body);
    res.json({
      success: true,
      data: updated,
      message: "Review updated successfully",
    });
  }
);

router.patch(
  "/seller/products/:id",
  productUpdateRateLimiter,
  verifyToken,
  verifySeller,
  validateRequest({ params: idParamSchema }),
  uploadDigitalProductFile.single("file"),
  validateRequest({ body: updateProductBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const body = req.body as Omit<UpdateProductInput, "fileStorageKey">;

    const uploadedFileFields: Partial<UpdateProductInput> = req.file
      ? {
          fileStorageKey: req.file.filename,
          fileType:
            body.fileType ??
            path.extname(req.file.originalname).replace(".", "").toUpperCase(),
          fileSize:
            body.fileSize ??
            (req.file.size >= 1024 * 1024
              ? `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`
              : `${Math.max(1, Math.round(req.file.size / 1024))} KB`),
        }
      : {};

    const updated = await updateSellerProduct(req.user!.id, id, {
      ...body,
      ...uploadedFileFields,
    });
    res.json({
      success: true,
      data: updated,
      message: "Product updated successfully",
    });
  }
);

router.patch(
  "/admin/users/:id/role",
  verifyToken,
  verifyAdmin,
  validateRequest({ params: idParamSchema, body: adminChangeRoleBodySchema }),
  async (req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { role } = req.body as { role: UserRole };
    const updated = await adminChangeUserRole(id, role);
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
  async (req, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const { accountStatus } = req.body as { accountStatus: AccountStatus };
    const updated = await adminChangeUserStatus(id, accountStatus);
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

export const patchRouter = router;
