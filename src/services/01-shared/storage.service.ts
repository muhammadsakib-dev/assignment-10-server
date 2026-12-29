import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import { isGoogleDriveConfigured } from "../../config/01-core/env.js";
import {
  buildGoogleDriveStorageKey,
  deleteGoogleDriveFile,
  downloadGoogleDriveFile,
  parseGoogleDriveStorageKey,
  uploadGoogleDriveFile,
} from "../../config/02-integrations/googleDrive.js";
import { logger } from "../../config/01-core/logger.js";
import { AppError } from "../../middleware/error.middleware.js";

const EXTENSION_CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".zip": "application/zip",
  ".rar": "application/vnd.rar",
  ".7z": "application/x-7z-compressed",
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Always force download as octet-stream for SVG to prevent active-content rendering
  ".svg": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
};

function inferContentType(extOrKey: string): string {
  const ext = extOrKey.startsWith(".")
    ? extOrKey.toLowerCase()
    : path.extname(extOrKey).toLowerCase();
  return EXTENSION_CONTENT_TYPES[ext] ?? "application/octet-stream";
}

function resolveSafeDownloadContentType(
  ext: string,
  upstreamContentType?: string
): string {
  if (
    !upstreamContentType ||
    ext.toLowerCase() === ".svg" ||
    /svg|html|javascript/i.test(upstreamContentType)
  ) {
    return inferContentType(ext);
  }
  return upstreamContentType;
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"\\/;<>:|?*]/g, "")
    .replace(/[^\x20-\x7E]/g, "_")
    .trim();
  return cleaned || "pixelmart-asset";
}

function applyPrivateDownloadHeaders(
  res: Response,
  safeDownloadName: string
): void {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${safeDownloadName}"`
  );
}

function buildSeededDeliverableFallback(params: {
  productName: string;
  productSlug: string;
  fileType: string;
}): Buffer {
  const content = [
    "PixelMart Digital Deliverable",
    `Asset: ${params.productName}`,
    `Slug: ${params.productSlug}`,
    `Format: ${params.fileType}`,
    "License: Verified single-buyer PixelMart marketplace download.",
    "Note: This demo deliverable manifest was served because this seeded demo catalog item has no uploaded binary in Google Drive.",
  ].join("\n");
  return Buffer.from(content, "utf8");
}

function ensureTxtDownloadFilename(name: string): string {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  return `${base || "pixelmart-asset"}.txt`;
}

export function deriveUploadedFileMeta(
  file: Express.Multer.File,
  overrides?: { fileType?: string }
): { fileType: string; fileSize: string } {
  const derivedType = path
    .extname(file.originalname)
    .replace(".", "")
    .toUpperCase();
  const fileSize =
    file.size >= 1024 * 1024
      ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
      : `${Math.max(1, Math.round(file.size / 1024))} KB`;

  const fileType = overrides?.fileType?.trim() || derivedType;

  if (!fileType || !fileSize) {
    throw new AppError(400, "fileType and fileSize are required");
  }

  return { fileType, fileSize };
}

/**
 * Uploads a validated Multer-staged deliverable directly to the private
 * Google Drive vault and immediately deletes the temporary staging file.
 */
export async function uploadPrivateDeliverable(
  file: Express.Multer.File
): Promise<string> {
  const safeFilename = path.basename(file.filename);
  const ext = path.extname(safeFilename).toLowerCase();
  const contentType = inferContentType(ext);

  try {
    if (!isGoogleDriveConfigured) {
      throw new AppError(
        503,
        "Google Drive private storage is not configured on this server"
      );
    }

    const fileBuffer = await fs.promises.readFile(file.path);
    const driveFileId = await uploadGoogleDriveFile(
      safeFilename,
      fileBuffer,
      contentType
    );
    return buildGoogleDriveStorageKey(driveFileId, ext);
  } finally {
    await fs.promises.unlink(file.path).catch(() => undefined);
  }
}

export async function deletePrivateFile(fileStorageKey: string): Promise<void> {
  const parsed = parseGoogleDriveStorageKey(fileStorageKey);
  if (!parsed) {
    return;
  }

  await deleteGoogleDriveFile(parsed.fileId);
}

export interface AuthorizedDownloadPayload {
  fileStorageKey: string;
  downloadName: string;
  productName: string;
  productSlug: string;
  fileType: string;
  onDownloadReady?: () => Promise<void>;
}

function waitForDrainOrClose(res: Response): Promise<void> {
  if (res.destroyed || res.closed || res.writableEnded) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const cleanup = (): void => {
      res.off("drain", cleanup);
      res.off("close", cleanup);
      resolve();
    };
    res.once("drain", cleanup);
    res.once("close", cleanup);
  });
}

export async function streamAuthorizedPrivateFile(
  res: Response,
  params: AuthorizedDownloadPayload
): Promise<void> {
  const safeDownloadName = sanitizeDownloadFilename(params.downloadName);
  const parsedDriveKey = parseGoogleDriveStorageKey(params.fileStorageKey);

  if (parsedDriveKey) {
    if (!isGoogleDriveConfigured) {
      throw new AppError(
        503,
        "Google Drive private storage is not configured on this server"
      );
    }

    const driveObject = await downloadGoogleDriveFile(parsedDriveKey.fileId);
    if (!driveObject) {
      throw new AppError(
        404,
        "Digital asset file could not be found in private Google Drive storage"
      );
    }

    if (res.destroyed || res.closed) {
      await driveObject.body.cancel().catch(() => undefined);
      return;
    }

    if (params.onDownloadReady) {
      await params.onDownloadReady().catch(() => undefined);
    }

    if (res.destroyed || res.closed) {
      await driveObject.body.cancel().catch(() => undefined);
      return;
    }

    applyPrivateDownloadHeaders(res, safeDownloadName);
    res.setHeader(
      "Content-Type",
      resolveSafeDownloadContentType(
        parsedDriveKey.extension,
        driveObject.contentType
      )
    );
    if (driveObject.contentLength) {
      res.setHeader("Content-Length", driveObject.contentLength);
    }

    const reader = driveObject.body.getReader();
    let clientClosed = false;
    const handleClose = (): void => {
      clientClosed = true;
      void reader.cancel().catch(() => undefined);
    };
    res.once("close", handleClose);

    try {
      while (!clientClosed && !res.destroyed && !res.closed) {
        const { done, value } = await reader.read();
        if (done || clientClosed || res.destroyed || res.closed) break;
        if (!value || value.byteLength === 0) continue;

        const chunk = Buffer.from(
          value.buffer,
          value.byteOffset,
          value.byteLength
        );
        const canContinue = res.write(chunk);
        if (!canContinue && !clientClosed && !res.destroyed && !res.closed) {
          await waitForDrainOrClose(res);
        }
      }
      if (!clientClosed && !res.destroyed && !res.closed && !res.writableEnded) {
        res.end();
      } else if (clientClosed || res.destroyed || res.closed) {
        await reader.cancel().catch(() => undefined);
      }
    } catch (err: unknown) {
      await reader.cancel().catch(() => undefined);
      logger.error(
        { err, productSlug: params.productSlug },
        "Interrupted while streaming private asset from Google Drive"
      );
      if (!res.destroyed) {
        res.destroy();
      }
    } finally {
      res.off("close", handleClose);
      reader.releaseLock();
    }
    return;
  }

  // Graceful demo deliverable manifest fallback exclusively for legacy seeded catalog assets
  if (params.onDownloadReady) {
    await params.onDownloadReady().catch(() => undefined);
  }
  logger.warn(
    { productSlug: params.productSlug },
    "Seeded catalog asset has no Google Drive file; serving demo deliverable manifest"
  );
  const fallbackBuffer = buildSeededDeliverableFallback(params);
  applyPrivateDownloadHeaders(res, ensureTxtDownloadFilename(safeDownloadName));
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Length", String(fallbackBuffer.length));
  res.send(fallbackBuffer);
}
