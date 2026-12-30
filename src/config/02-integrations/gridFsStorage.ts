import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { logger } from "../01-core/logger.js";
import { AppError } from "../../middleware/error.middleware.js";

const PRIVATE_GRIDFS_BUCKET = "private_assets";
const SAFE_GRIDFS_KEY_PATTERN = /^gridfs\/([a-zA-Z0-9._-]{5,140})$/;

export interface GridFsDownloadObject {
  stream: mongoose.mongo.GridFSBucketReadStream;
  contentType?: string;
  contentLength: number;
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

export function parseGridFsStorageKey(rawKey: string): string | null {
  const trimmed = rawKey.trim();
  if (trimmed.includes("..")) {
    return null;
  }
  const match = SAFE_GRIDFS_KEY_PATTERN.exec(trimmed);
  return match?.[1] ?? null;
}

export async function uploadGridFsFile(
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

export async function openGridFsDownloadStream(
  gridFilename: string
): Promise<GridFsDownloadObject | null> {
  const bucket = getPrivateAssetsBucket();
  const matches = await bucket
    .find({ filename: gridFilename })
    .sort({ uploadDate: -1 })
    .limit(1)
    .toArray();
  const gridFile = matches[0];

  if (!gridFile) {
    return null;
  }

  const contentType =
    typeof gridFile.metadata?.contentType === "string"
      ? gridFile.metadata.contentType
      : undefined;

  return {
    stream: bucket.openDownloadStream(gridFile._id),
    contentType,
    contentLength: gridFile.length,
  };
}

export async function deleteGridFsFile(gridFilename: string): Promise<void> {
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
