import { Router } from "express";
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
  assertSellerCanEditProduct,
  deletePrivateFile,
  deriveUploadedFileMeta,
  updateSellerProduct,
  uploadPrivateDeliverable,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  UpdateProductInput,
} from "../../types/index.js";
import { idParamSchema, updateProductBodySchema } from "../01-schemas/index.js";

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
  async (req: AuthenticatedRequest, res, next) => {
    const { id } = res.locals.validatedParams as { id: string };
    // Verify ownership & non-archived state BEFORE staging any multipart upload on disk
    await assertSellerCanEditProduct(req.user!.id, id);
    next();
  },
  uploadDigitalProductFile.single("file"),
  validateUploadedDigitalFile,
  validateRequest({ body: updateProductBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { id } = res.locals.validatedParams as { id: string };
    const body = req.body as Omit<UpdateProductInput, "fileStorageKey">;

    let uploadedStorageKey: string | undefined;
    let uploadedFileFields: Partial<UpdateProductInput> = {};

    if (req.file) {
      const { fileType, fileSize } = deriveUploadedFileMeta(req.file, {
        fileType: body.fileType,
      });
      uploadedStorageKey = await uploadPrivateDeliverable(req.file);
      uploadedFileFields = {
        fileStorageKey: uploadedStorageKey,
        fileType,
        fileSize,
      };
    }

    let updated: Awaited<ReturnType<typeof updateSellerProduct>>;
    try {
      updated = await updateSellerProduct(req.user!.id, id, {
        ...body,
        ...uploadedFileFields,
      });
    } catch (err: unknown) {
      if (uploadedStorageKey) {
        await deletePrivateFile(uploadedStorageKey);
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
