import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { isServerlessRuntime } from "../../config/env.js";
import { verifySeller, verifyToken } from "../../middleware/auth.middleware.js";
import {
  createRateLimiter,
  keyByUserOrIp,
} from "../../middleware/rateLimit.middleware.js";
import {
  uploadDigitalProductFile,
  validateUploadedDigitalFile,
} from "../../middleware/upload.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  deletePrivateFile,
  persistPrivateFileToGridFs,
  updateSellerProduct,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  UpdateProductInput,
} from "../../types/index.js";
import { idParamSchema, updateProductBodySchema } from "../schemas.js";

const router = Router();

const productUpdateRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 25,
  message: "Too many product update requests. Please wait a moment.",
  keyGenerator: keyByUserOrIp,
});

router.patch(
  "/seller/products/:id",
  verifyToken,
  verifySeller,
  productUpdateRateLimiter,
  validateRequest({ params: idParamSchema }),
  uploadDigitalProductFile.single("file"),
  validateUploadedDigitalFile,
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

    if (req.file) {
      try {
        await persistPrivateFileToGridFs(
          req.file.filename,
          req.file.path,
          req.file.mimetype
        );
      } finally {
        if (isServerlessRuntime) {
          await fs.promises.unlink(req.file.path).catch(() => undefined);
        }
      }
    }

    let updated: Awaited<ReturnType<typeof updateSellerProduct>>;
    try {
      updated = await updateSellerProduct(req.user!.id, id, {
        ...body,
        ...uploadedFileFields,
      });
    } catch (err: unknown) {
      if (req.file) {
        await deletePrivateFile(req.file.filename);
      }
      throw err;
    }
    res.json({
      success: true,
      data: updated,
      message: "Product updated successfully",
    });
  }
);

export const sellerPatchRouter = router;
