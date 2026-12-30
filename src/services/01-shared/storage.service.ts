import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import mongoose from "mongoose";
import { isGoogleDriveConfigured } from "../../config/01-core/env.js";
import { logger } from "../../config/01-core/logger.js";
import {
  buildGoogleDriveStorageKey,
  deleteGoogleDriveFile,
  downloadGoogleDriveFile,
  parseGoogleDriveStorageKey,
  uploadGoogleDriveFile,
} from "../../config/02-integrations/googleDrive.js";
import { AppError } from "../../middleware/error.middleware.js";
import { formatDigitalFileSize } from "./fileValidation.js";

const PRIVATE_GRIDFS_BUCKET = "private_assets";
const SAFE_GRIDFS_KEY_PATTERN = /^gridfs\/([a-zA-Z0-9._-]{5,140})$/;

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

function getPrivateAssetsBucket(): mongoose.mongo.GridFSBucket {
  const db = mongoose.connection.db;
  if (!db) {
    throw new AppError(
      503,
      "Private asset storage is temporarily unavailable. Please try again."
    );
  }
  return new mongoose.mongo.GridFSBucket(db, {
    bucketName: PRIVATE_GRIDFS_BUCKET,
  });
}

function buildGridFsStorageKey(filename: string): string {
  const safeName = path.basename(filename).trim();
  const key = `gridfs/${safeName}`;
  if (!SAFE_GRIDFS_KEY_PATTERN.test(key) || safeName.includes("..")) {
    throw new AppError(500, "Invalid private asset storage identifier");
  }
  return key;
}

function parseGridFsStorageKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (trimmed.includes("..")) {
    return null;
  }
  const match = SAFE_GRIDFS_KEY_PATTERN.exec(trimmed);
  return match?.[1] ?? null;
}

async function persistPrivateFileToGridFs(
  safeFilename: string,
  localFilePath: string,
  contentType: string
): Promise<string> {
  const bucket = getPrivateAssetsBucket();
  const existingFiles = await bucket.find({ filename: safeFilename }).toArray();
  for (const existing of existingFiles) {
    await bucket.delete(existing._id).catch(() => undefined);
  }

  await new Promise<void>((resolve, reject) => {
    const readStream = fs.createReadStream(localFilePath);
    const uploadStream = bucket.openUploadStream(safeFilename, {
      metadata: { contentType },
    });

    readStream.once("error", reject);
    uploadStream.once("error", reject);
    uploadStream.once("finish", () => resolve());

    readStream.pipe(uploadStream);
  });

  return buildGridFsStorageKey(safeFilename);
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
    "Note: This demo deliverable manifest was served because this seeded demo catalog item has no uploaded binary on the current storage host.",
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
  const fileSize = formatDigitalFileSize(file.size);
  const fileType = overrides?.fileType?.trim() || derivedType;

  if (!fileType || !fileSize) {
    throw new AppError(400, "fileType and fileSize are required");
  }

  return { fileType, fileSize };
}

/**
 * Uploads a validated Multer-staged deliverable (up to 4 MB) to Google Drive
 * Private Vault when configured, or automatically persists to MongoDB GridFS
 * (`private_assets` bucket) so uploads succeed reliably on Vercel without
 * requiring external Google Drive env vars.
 */
export async function uploadPrivateDeliverable(
  file: Express.Multer.File
): Promise<string> {
  const safeFilename = path.basename(file.filename);
  const ext = path.extname(safeFilename).toLowerCase();
  const contentType = inferContentType(ext);

  try {
    if (isGoogleDriveConfigured) {
      try {
        const fileBuffer = await fs.promises.readFile(file.path);
        const driveFileId = await uploadGoogleDriveFile(
          safeFilename,
          fileBuffer,
          contentType
        );
        return buildGoogleDriveStorageKey(driveFileId, ext);
      } catch (err: unknown) {
        logger.warn(
          { err },
          "Google Drive upload unavailable; storing private deliverable in MongoDB GridFS"
        );
      }
    }

    return await persistPrivateFileToGridFs(
      safeFilename,
      file.path,
      contentType
    );
  } finally {
    await fs.promises.unlink(file.path).catch(() => undefined);
  }
}

export async function deletePrivateFile(fileStorageKey: string): Promise<void> {
  const parsedDrive = parseGoogleDriveStorageKey(fileStorageKey);
  if (parsedDrive) {
    await deleteGoogleDriveFile(parsedDrive.fileId);
    return;
  }

  const gridFilename = parseGridFsStorageKey(fileStorageKey);
  if (gridFilename) {
    try {
      const db = mongoose.connection.db;
      if (!db) return;
      const bucket = new mongoose.mongo.GridFSBucket(db, {
        bucketName: PRIVATE_GRIDFS_BUCKET,
      });
      const existingFiles = await bucket
        .find({ filename: gridFilename })
        .toArray();
      for (const existing of existingFiles) {
        await bucket.delete(existing._id).catch(() => undefined);
      }
    } catch (err: unknown) {
      logger.warn(
        { err },
        "Non-fatal MongoDB GridFS private asset cleanup miss"
      );
    }
  }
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

  // Storage Engine 1: MongoDB GridFS private_assets bucket
  const gridFilename = parseGridFsStorageKey(params.fileStorageKey);
  if (gridFilename) {
    const bucket = getPrivateAssetsBucket();
    const matches = await bucket
      .find({ filename: gridFilename })
      .sort({ uploadDate: -1 })
      .limit(1)
      .toArray();
    const gridFile = matches[0];

    if (!gridFile) {
      throw new AppError(
        404,
        "Digital asset file could not be found in private storage"
      );
    }

    if (res.destroyed || res.closed) {
      return;
    }

    if (params.onDownloadReady) {
      await params.onDownloadReady().catch(() => undefined);
    }

    if (res.destroyed || res.closed) {
      return;
    }

    const rawMetaContentType =
      typeof gridFile.metadata?.contentType === "string"
        ? gridFile.metadata.contentType
        : undefined;

    applyPrivateDownloadHeaders(res, safeDownloadName);
    res.setHeader(
      "Content-Type",
      resolveSafeDownloadContentType(
        path.extname(gridFilename),
        rawMetaContentType
      )
    );
    res.setHeader("Content-Length", String(gridFile.length));

    await new Promise<void>((resolve, reject) => {
      const downloadStream = bucket.openDownloadStream(gridFile._id);
      downloadStream.once("error", (err) => {
        if (!res.headersSent) {
          reject(err);
          return;
        }
        if (!res.destroyed) {
          res.destroy();
        }
        resolve();
      });
      res.once("close", () => {
        if (!downloadStream.destroyed) {
          downloadStream.destroy();
        }
        resolve();
      });
      downloadStream.once("end", () => resolve());
      downloadStream.pipe(res);
    });
    return;
  }

  // Storage Engine 2: Google Drive Private Vault (when configured)
  const parsedDriveKey = parseGoogleDriveStorageKey(params.fileStorageKey);
  if (parsedDriveKey && isGoogleDriveConfigured) {
    let driveObject: Awaited<ReturnType<typeof downloadGoogleDriveFile>> = null;
    let driveUnavailable = false;

    try {
      driveObject = await downloadGoogleDriveFile(parsedDriveKey.fileId);
    } catch (err: unknown) {
      driveUnavailable = true;
      logger.warn(
        { err, productSlug: params.productSlug },
        "Google Drive download unavailable; falling back to deliverable manifest"
      );
    }

    if (!driveUnavailable) {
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
        if (
          !clientClosed &&
          !res.destroyed &&
          !res.closed &&
          !res.writableEnded
        ) {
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
  }

  // Graceful demo deliverable manifest fallback for seeded catalog assets when Drive is unconfigured
  if (params.onDownloadReady) {
    await params.onDownloadReady().catch(() => undefined);
  }
  logger.warn(
    { productSlug: params.productSlug },
    "Serving demo deliverable manifest fallback"
  );
  const fallbackBuffer = buildSeededDeliverableFallback(params);
  applyPrivateDownloadHeaders(res, ensureTxtDownloadFilename(safeDownloadName));
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Length", String(fallbackBuffer.length));
  res.send(fallbackBuffer);
}
