import { Router } from "express";
import { ALLOWED_ORIGINS } from "../../config/01-core/env.js";
import { verifySeller, verifyToken } from "../../middleware/auth.middleware.js";
import { AppError } from "../../middleware/error.middleware.js";
import {
  createRateLimiter,
  keyByUserOrIp,
} from "../../middleware/rateLimit.middleware.js";
import {
  maybeUploadSingleDigitalFile,
  validateUploadedDigitalFile,
} from "../../middleware/upload.middleware.js";
import { validateRequest } from "../../middleware/validate.middleware.js";
import {
  assertSellerCanEditProduct,
  createSellerProduct,
  deletePrivateFile,
  deriveUploadedFileMeta,
  finalizeDirectDriveUpload,
  initiateDirectDriveUpload,
  submitSellerVerification,
  uploadPrivateDeliverable,
} from "../../services/index.js";
import type {
  AuthenticatedRequest,
  CreateProductInput,
  SellerVerificationInput,
} from "../../types/index.js";
import {
  createProductBodySchema,
  initDirectUploadBodySchema,
  sellerVerificationBodySchema,
} from "../01-schemas/index.js";

const router = Router();

const uploadRateLimiter = createRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 15,
  message: "Too many file upload attempts. Please wait before uploading again.",
  keyGenerator: keyByUserOrIp,
});

function resolveTrustedClientOrigin(req: AuthenticatedRequest): string {
  const candidate =
    req.header("x-pixelmart-origin")?.trim() ||
    req.header("origin")?.trim() ||
    "";
  if (candidate && ALLOWED_ORIGINS.includes(candidate)) {
    return candidate;
  }
  return ALLOWED_ORIGINS[0] ?? "http://localhost:3000";
}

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
  "/seller/uploads/init",
  verifyToken,
  verifySeller,
  uploadRateLimiter,
  validateRequest({ body: initDirectUploadBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const { fileName, fileSize, productId } = req.body as {
      fileName: string;
      fileSize: number;
      productId?: string;
    };

    if (productId) {
      await assertSellerCanEditProduct(req.user!.id, productId);
    }

    const session = await initiateDirectDriveUpload({
      sellerId: req.user!.id,
      fileName,
      fileSize,
      clientOrigin: resolveTrustedClientOrigin(req),
    });

    res.status(201).json({
      success: true,
      data: session,
      message: "Direct upload session initialized",
    });
  }
);

router.post(
  "/seller/products",
  verifyToken,
  verifySeller,
  uploadRateLimiter,
  maybeUploadSingleDigitalFile,
  validateUploadedDigitalFile,
  validateRequest({ body: createProductBodySchema }),
  async (req: AuthenticatedRequest, res) => {
    const rawBody = req.body as Omit<
      CreateProductInput,
      "fileStorageKey" | "fileType" | "fileSize"
    > & {
      fileType?: string;
      fileSize?: string;
      uploadToken?: string;
      uploadedFileId?: string;
    };

    const { uploadToken, uploadedFileId, ...productFields } = rawBody;

    let fileStorageKey: string;
    let fileType: string;
    let fileSize: string;

    if (req.file) {
      const meta = deriveUploadedFileMeta(req.file, {
        fileType: productFields.fileType,
      });
      fileType = meta.fileType;
      fileSize = meta.fileSize;
      fileStorageKey = await uploadPrivateDeliverable(req.file);
    } else if (uploadToken && uploadedFileId) {
      const finalized = await finalizeDirectDriveUpload({
        sellerId: req.user!.id,
        uploadToken,
        uploadedFileId,
        fileTypeOverride: productFields.fileType,
      });
      fileStorageKey = finalized.fileStorageKey;
      fileType = finalized.fileType;
      fileSize = finalized.fileSize;
    } else {
      throw new AppError(400, "Digital product file upload is required");
    }

    let product: Awaited<ReturnType<typeof createSellerProduct>>;
    try {
      product = await createSellerProduct(req.user!.id, {
        ...productFields,
        fileStorageKey,
        fileType,
        fileSize,
      });
    } catch (err: unknown) {
      await deletePrivateFile(fileStorageKey);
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
