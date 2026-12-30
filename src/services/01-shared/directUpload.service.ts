import crypto from "node:crypto";
import { env } from "../../config/01-core/env.js";
import { logger } from "../../config/01-core/logger.js";
import { resolveVaultFolderId } from "../../config/02-integrations/googleDrive.auth.js";
import {
  buildGoogleDriveStorageKey,
  createGoogleDriveResumableUploadSession,
  deleteGoogleDriveFile,
  getGoogleDriveFileMetadata,
  readGoogleDriveFileSlice,
} from "../../config/02-integrations/googleDrive.js";
import { AppError } from "../../middleware/error.middleware.js";
import { ProductModel } from "../../models/index.js";
import {
  formatDigitalFileSize,
  MAGIC_READ_BYTES,
  MAX_DIGITAL_FILE_BYTES,
  MAX_JSON_BYTES,
  MAX_SVG_BYTES,
  validateDeclaredDigitalFileMeta,
  validateDigitalFileBuffer,
} from "./fileValidation.js";
import { inferContentType } from "./storage.service.js";

const UPLOAD_TOKEN_TTL_MS = 30 * 60_000;
const DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;

interface DirectUploadTokenPayload {
  sub: string;
  ext: string;
  vaultName: string;
  expectedSize: number;
  exp: number;
}

function getUploadSigningKey(): Buffer {
  return crypto
    .createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update("pixelmart-direct-drive-upload-v1")
    .digest();
}

function signUploadToken(payload: DirectUploadTokenPayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = crypto
    .createHmac("sha256", getUploadSigningKey())
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function verifyUploadToken(token: string): DirectUploadTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSigBuf = crypto
    .createHmac("sha256", getUploadSigningKey())
    .update(encodedPayload)
    .digest();
  const providedSigBuf = Buffer.from(providedSig, "base64url");

  if (expectedSigBuf.length !== providedSigBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(expectedSigBuf, providedSigBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as Partial<DirectUploadTokenPayload>;

    if (
      typeof parsed.sub !== "string" ||
      typeof parsed.ext !== "string" ||
      typeof parsed.vaultName !== "string" ||
      typeof parsed.expectedSize !== "number" ||
      typeof parsed.exp !== "number" ||
      !Number.isInteger(parsed.expectedSize) ||
      parsed.expectedSize <= 0 ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    return parsed as DirectUploadTokenPayload;
  } catch {
    return null;
  }
}

export async function initiateDirectDriveUpload(params: {
  sellerId: string;
  fileName: string;
  fileSize: number;
  clientOrigin: string;
}): Promise<{
  uploadUrl: string;
  uploadToken: string;
  contentType: string;
  maxBytes: number;
  expiresAt: string;
}> {
  const ext = validateDeclaredDigitalFileMeta(params.fileName, params.fileSize);
  const vaultName = `${crypto.randomUUID()}${ext}`;
  const contentType = inferContentType(ext);

  const { uploadUrl } = await createGoogleDriveResumableUploadSession({
    fileName: vaultName,
    fileSize: params.fileSize,
    contentType,
    clientOrigin: params.clientOrigin,
  });

  const exp = Date.now() + UPLOAD_TOKEN_TTL_MS;
  const uploadToken = signUploadToken({
    sub: params.sellerId,
    ext,
    vaultName,
    expectedSize: params.fileSize,
    exp,
  });

  return {
    uploadUrl,
    uploadToken,
    contentType,
    maxBytes: MAX_DIGITAL_FILE_BYTES,
    expiresAt: new Date(exp).toISOString(),
  };
}

export async function finalizeDirectDriveUpload(params: {
  sellerId: string;
  uploadToken: string;
  uploadedFileId: string;
  fileTypeOverride?: string;
}): Promise<{
  fileStorageKey: string;
  fileType: string;
  fileSize: string;
}> {
  const payload = verifyUploadToken(params.uploadToken);
  if (!payload || payload.sub !== params.sellerId) {
    throw new AppError(
      400,
      "Upload session token is invalid or expired. Please upload the file again."
    );
  }

  const trimmedFileId = params.uploadedFileId.trim();
  if (!DRIVE_FILE_ID_REGEX.test(trimmedFileId)) {
    throw new AppError(400, "Invalid uploaded file identifier");
  }

  const vaultFolderId = await resolveVaultFolderId();
  const metadata = await getGoogleDriveFileMetadata(trimmedFileId);

  // Critical anti-IDOR check: NEVER delete any Drive file before proving vault ownership & vaultName match
  if (
    !metadata ||
    metadata.trashed ||
    !metadata.parents.includes(vaultFolderId) ||
    metadata.name !== payload.vaultName
  ) {
    logger.warn(
      { sellerId: params.sellerId, found: Boolean(metadata) },
      "Direct Drive upload metadata verification failed"
    );
    throw new AppError(
      400,
      "Uploaded file could not be verified. Please upload the file again."
    );
  }

  const fileStorageKey = buildGoogleDriveStorageKey(trimmedFileId, payload.ext);

  // Anti-replay check: NEVER delete a file already attached to an existing product
  const alreadyAttached = await ProductModel.exists({
    $or: [{ fileStorageKey }, { pendingFileStorageKey: fileStorageKey }],
  });
  if (alreadyAttached) {
    throw new AppError(
      409,
      "This uploaded file is already attached to another product"
    );
  }

  // Proven to be this seller's newly uploaded unattached vault file — clean up on validation failure
  try {
    if (
      !Number.isFinite(metadata.size) ||
      metadata.size <= 0 ||
      metadata.size !== payload.expectedSize ||
      metadata.size > MAX_DIGITAL_FILE_BYTES
    ) {
      throw new AppError(
        400,
        "Uploaded file size did not match the declared upload session"
      );
    }

    const sliceBytes =
      payload.ext === ".svg"
        ? MAX_SVG_BYTES + 1
        : payload.ext === ".json"
          ? MAX_JSON_BYTES + 1
          : MAGIC_READ_BYTES;

    const slice = await readGoogleDriveFileSlice(trimmedFileId, sliceBytes);
    validateDigitalFileBuffer(payload.ext, slice, metadata.size);
  } catch (err: unknown) {
    await deleteGoogleDriveFile(trimmedFileId);
    throw err;
  }

  const derivedType = payload.ext.replace(".", "").toUpperCase();
  const fileType = params.fileTypeOverride?.trim() || derivedType;
  const fileSize = formatDigitalFileSize(metadata.size);

  return { fileStorageKey, fileType, fileSize };
}
