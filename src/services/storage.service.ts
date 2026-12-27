import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import mongoose from "mongoose";
import { isServerlessRuntime } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AppError } from "../middleware/error.middleware.js";
import { resolvePrivateFilePath } from "./helper.js";

const PRIVATE_BUCKET_NAME = "private_assets";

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

function getPrivateAssetsBucket(): mongoose.mongo.GridFSBucket | null {
  const db = mongoose.connection.db;
  if (!db) {
    return null;
  }
  return new mongoose.mongo.GridFSBucket(db, {
    bucketName: PRIVATE_BUCKET_NAME,
  });
}

function inferContentType(fileKey: string): string {
  const ext = path.extname(fileKey).toLowerCase();
  return EXTENSION_CONTENT_TYPES[ext] ?? "application/octet-stream";
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"]/g, "")
    .replace(/[^\x20-\x7E]/g, "_")
    .trim();
  return cleaned || "pixelmart-asset";
}

function buildSeededDeliverableFallback(params: {
  productName: string;
  productSlug: string;
  fileType: string;
  fileStorageKey: string;
}): Buffer {
  const content = [
    "PixelMart Digital Deliverable",
    `Asset: ${params.productName}`,
    `Slug: ${params.productSlug}`,
    `Format: ${params.fileType}`,
    "License: Verified single-buyer PixelMart marketplace download.",
    "Note: This demo deliverable manifest was served because the original local stub file is not present on this deployment host.",
  ].join("\n");
  return Buffer.from(content, "utf8");
}

export async function persistPrivateFileToGridFs(
  fileStorageKey: string,
  localFilePath: string,
  contentType?: string
): Promise<void> {
  const bucket = getPrivateAssetsBucket();
  if (!bucket) {
    throw new AppError(
      503,
      "Private asset storage is temporarily unavailable. Please try again."
    );
  }

  const safeKey = path.basename(fileStorageKey);
  const existingFiles = await bucket.find({ filename: safeKey }).toArray();
  for (const existing of existingFiles) {
    await bucket.delete(existing._id).catch(() => undefined);
  }

  const resolvedContentType =
    contentType && contentType.trim().length > 0
      ? contentType
      : inferContentType(safeKey);

  await new Promise<void>((resolve, reject) => {
    const readStream = fs.createReadStream(localFilePath);
    const uploadStream = bucket.openUploadStream(safeKey, {
      metadata: {
        contentType: resolvedContentType,
      },
    });

    readStream.once("error", reject);
    uploadStream.once("error", reject);
    uploadStream.once("finish", () => resolve());

    readStream.pipe(uploadStream);
  });
}

export async function deletePrivateFile(fileStorageKey: string): Promise<void> {
  const safeKey = path.basename(fileStorageKey);

  try {
    const bucket = getPrivateAssetsBucket();
    if (bucket) {
      const existingFiles = await bucket.find({ filename: safeKey }).toArray();
      for (const existing of existingFiles) {
        await bucket.delete(existing._id).catch(() => undefined);
      }
    }
  } catch (err: unknown) {
    logger.warn(
      { err, fileStorageKey: safeKey },
      "Non-fatal GridFS private asset cleanup miss"
    );
  }

  try {
    const localPath = resolvePrivateFilePath(safeKey);
    await fs.promises.unlink(localPath);
  } catch {
    // Non-fatal cleanup miss for missing local artifact
  }
}

export interface AuthorizedDownloadPayload {
  fileStorageKey: string;
  downloadName: string;
  productName: string;
  productSlug: string;
  fileType: string;
}

export async function streamAuthorizedPrivateFile(
  res: Response,
  params: AuthorizedDownloadPayload
): Promise<void> {
  const safeKey = path.basename(params.fileStorageKey);
  const safeDownloadName = sanitizeDownloadFilename(params.downloadName);

  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${safeDownloadName}"`
  );

  // Priority 1: Durable MongoDB GridFS private asset bucket
  const bucket = getPrivateAssetsBucket();
  if (bucket) {
    try {
      const matches = await bucket
        .find({ filename: safeKey })
        .sort({ uploadDate: -1 })
        .limit(1)
        .toArray();
      const gridFile = matches[0];

      if (gridFile) {
        const rawMetaContentType =
          typeof gridFile.metadata?.contentType === "string"
            ? gridFile.metadata.contentType
            : undefined;
        const safeContentType =
          !rawMetaContentType ||
          safeKey.toLowerCase().endsWith(".svg") ||
          /svg|html/i.test(rawMetaContentType)
            ? inferContentType(safeKey)
            : rawMetaContentType;
        res.setHeader("Content-Type", safeContentType);
        res.setHeader("Content-Length", String(gridFile.length));

        await new Promise<void>((resolve, reject) => {
          const downloadStream = bucket.openDownloadStream(gridFile._id);
          downloadStream.once("error", reject);
          res.once("close", () => {
            if (!downloadStream.destroyed) {
              downloadStream.destroy();
            }
            resolve();
          });
          downloadStream.once("end", resolve);
          downloadStream.pipe(res);
        });
        return;
      }
    } catch (err: unknown) {
      logger.error(
        { err, fileStorageKey: safeKey },
        "Failed while streaming private asset from GridFS"
      );
      if (res.headersSent) {
        res.end();
        return;
      }
    }
  }

  // Priority 2: Local private disk (non-serverless only; auto-backfills GridFS in background)
  if (!isServerlessRuntime) {
    const localPath = resolvePrivateFilePath(safeKey);
    let localReadable = false;
    try {
      await fs.promises.access(localPath, fs.constants.R_OK);
      localReadable = true;
    } catch {
      localReadable = false;
    }

    if (localReadable) {
      void persistPrivateFileToGridFs(safeKey, localPath).catch(
        (err: unknown) => {
          logger.warn(
            { err, fileStorageKey: safeKey },
            "Background GridFS backfill skipped for local private file"
          );
        }
      );
      res.setHeader("Content-Type", inferContentType(safeKey));
      await new Promise<void>((resolve, reject) => {
        res.download(localPath, safeDownloadName, (err) => {
          if (err && !res.headersSent) {
            reject(err);
            return;
          }
          resolve();
        });
      });
      return;
    }
  }

  // Priority 3: Graceful demo deliverable manifest fallback for seeded assets
  logger.warn(
    { fileStorageKey: safeKey, productSlug: params.productSlug },
    "Private file missing from GridFS and local disk; serving demo deliverable fallback"
  );
  const fallbackBuffer = buildSeededDeliverableFallback(params);
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Length", String(fallbackBuffer.length));
  res.send(fallbackBuffer);
}
