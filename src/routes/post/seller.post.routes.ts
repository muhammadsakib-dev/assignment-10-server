import fs from "node:fs";
import path from "node:path";
import { Router } from "express";
import { isServerlessRuntime } from "../../config/env.js";
import { verifySeller, verifyToken } from "../../middleware/auth.middleware.js";
import { AppError } from "../../middleware/error.middleware.js";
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
  createSellerProduct,
  deletePrivateFile,
  persistPrivateFileToGridFs,
  submitSellerVerification,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  CreateProductInput,
  SellerVerificationInput,
} from "../../types/index.js";
import {
  createProductBodySchema,
  sellerVerificationBodySchema,
} from "../schemas.js";

const router = Router();

const uploadRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 15,
  message: "Too many file upload attempts. Please wait before uploading again.",
  keyGenerator: keyByUserOrIp,
});

router.post(
  "/seller/verification",
  verifyToken,
  verifySeller,
  validateRequest({ body: sellerVerificationBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const body = req.body as SellerVerificationInput;
    const verification = await submitSellerVerification(req.user!.id, body);
    res.status(201).json({
      success: true,
      data: verification,
      message: "Seller verification request submitted",
    });
  }
);

router.post(
  "/seller/products",
  verifyToken,
  verifySeller,
  uploadRateLimiter,
  uploadDigitalProductFile.single("file"),
  validateUploadedDigitalFile,
  validateRequest({ body: createProductBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    if (!req.file) {
      throw new AppError(400, "Digital product file upload is required");
    }

    const body = req.body as Omit<
      CreateProductInput,
      "fileStorageKey" | "fileType" | "fileSize"
    > & {
      fileType?: string;
      fileSize?: string;
    };

    const derivedType = path
      .extname(req.file.originalname)
      .replace(".", "")
      .toUpperCase();
    const derivedSize =
      req.file.size >= 1024 * 1024
        ? `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(req.file.size / 1024))} KB`;

    const fileType = body.fileType ?? derivedType;
    const fileSize = body.fileSize ?? derivedSize;
    if (!fileType || !fileSize) {
      throw new AppError(400, "fileType and fileSize are required");
    }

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

    let product: Awaited<ReturnType<typeof createSellerProduct>>;
    try {
      product = await createSellerProduct(req.user!.id, {
        ...body,
        fileStorageKey: req.file.filename,
        fileType,
        fileSize,
      });
    } catch (err: unknown) {
      await deletePrivateFile(req.file.filename);
      throw err;
    }
    res.status(201).json({
      success: true,
      data: product,
      message: "Product submitted for Admin approval",
    });
  }
);

export const sellerPostRouter = router;
