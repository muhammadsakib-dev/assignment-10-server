import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { AppError } from "./error.middleware.js";

export const PRIVATE_STORAGE_DIR = env.UPLOAD_STORAGE_DIR
  ? path.resolve(env.UPLOAD_STORAGE_DIR)
  : path.resolve(process.cwd(), "storage", "private");

if (!fs.existsSync(PRIVATE_STORAGE_DIR)) {
  fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set<string>([
  ".zip",
  ".rar",
  ".7z",
  ".pdf",
  ".epub",
  ".fig",
  ".psd",
  ".ai",
  ".sketch",
  ".xd",
  ".pptx",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".json",
]);

const DANGEROUS_INNER_EXTENSIONS = new Set<string>([
  "exe",
  "bat",
  "cmd",
  "sh",
  "msi",
  "dll",
  "ps1",
  "vbs",
  "js",
  "mjs",
  "cjs",
  "php",
  "html",
  "htm",
]);

const MAX_DIGITAL_FILE_BYTES = 50 * 1024 * 1024; // 50 MB
const MAGIC_READ_BYTES = 4096;
const TEXT_VALIDATION_LIMIT = 512 * 1024;

function hasDangerousInnerExtension(filename: string): boolean {
  const baseName = path.basename(filename).toLowerCase();
  const segments = baseName.split(".").slice(1);
  return segments.some((ext) => DANGEROUS_INNER_EXTENSIONS.has(ext));
}

function startsWithBytes(buffer: Buffer, signature: readonly number[]): boolean {
  if (buffer.length < signature.length) return false;
  return signature.every((byte, idx) => buffer[idx] === byte);
}

function isZipSignature(buffer: Buffer): boolean {
  return (
    startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(buffer, [0x50, 0x4b, 0x07, 0x08])
  );
}

function matchesBinarySignature(ext: string, buffer: Buffer): boolean | null {
  switch (ext) {
    case ".zip":
    case ".epub":
    case ".pptx":
    case ".sketch":
    case ".xd":
      return isZipSignature(buffer);
    case ".pdf":
      return startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case ".png":
      return startsWithBytes(
        buffer,
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
      );
    case ".jpg":
    case ".jpeg":
      return startsWithBytes(buffer, [0xff, 0xd8, 0xff]);
    case ".webp":
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case ".rar":
      return startsWithBytes(buffer, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]);
    case ".7z":
      return startsWithBytes(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
    case ".psd":
      return startsWithBytes(buffer, [0x38, 0x42, 0x50, 0x53]);
    case ".fig":
      return (
        startsWithBytes(
          buffer,
          [0x66, 0x69, 0x67, 0x2d, 0x6b, 0x69, 0x77, 0x69]
        ) || isZipSignature(buffer)
      );
    case ".ai":
      return (
        startsWithBytes(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]) ||
        startsWithBytes(
          buffer,
          [0x25, 0x21, 0x50, 0x53, 0x2d, 0x41, 0x64, 0x6f, 0x62, 0x65]
        )
      );
    default:
      return null;
  }
}

function isValidSafeTextAsset(ext: string, text: string): boolean {
  const cleaned = text.replace(/^\uFEFF/, "").trimStart();
  if (ext === ".json") {
    return cleaned.startsWith("{") || cleaned.startsWith("[");
  }
  if (ext === ".svg") {
    const hasSvgTag = /<svg[\s>]/i.test(cleaned);
    const hasScriptOrHandler =
      /<script\b|javascript\s*:|on[a-z]+\s*=/i.test(cleaned);
    return hasSvgTag && !hasScriptOrHandler;
  }
  return false;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, PRIVATE_STORAGE_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeKey = `${crypto.randomUUID()}${ext}`;
    cb(null, safeKey);
  },
});

export const uploadDigitalProductFile = multer({
  storage,
  limits: {
    fileSize: MAX_DIGITAL_FILE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new AppError(
          400,
          `Unsupported file type "${ext}". Allowed formats: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`
        )
      );
      return;
    }
    if (hasDangerousInnerExtension(file.originalname)) {
      cb(
        new AppError(
          400,
          "File name contains a disallowed executable or script extension"
        )
      );
      return;
    }
    cb(null, true);
  },
});

export async function validateUploadedDigitalFile(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.file) {
    next();
    return;
  }

  const ext = path.extname(req.file.originalname).toLowerCase();
  try {
    if (ext === ".svg" || ext === ".json") {
      const handle = await fs.promises.open(req.file.path, "r");
      try {
        const readCap = Math.min(req.file.size, TEXT_VALIDATION_LIMIT);
        const textBuf = Buffer.alloc(readCap);
        const { bytesRead } = await handle.read(textBuf, 0, readCap, 0);
        const text = textBuf.subarray(0, bytesRead).toString("utf8");
        if (!isValidSafeTextAsset(ext, text)) {
          throw new AppError(
            400,
            "Uploaded file contents do not match the declared file format or contain unsafe content"
          );
        }
      } finally {
        await handle.close();
      }
      next();
      return;
    }

    const handle = await fs.promises.open(req.file.path, "r");
    try {
      const headerBuf = Buffer.alloc(MAGIC_READ_BYTES);
      const { bytesRead } = await handle.read(
        headerBuf,
        0,
        MAGIC_READ_BYTES,
        0
      );
      const sliced = headerBuf.subarray(0, bytesRead);
      const signatureMatch = matchesBinarySignature(ext, sliced);
      if (signatureMatch === false) {
        throw new AppError(
          400,
          "Uploaded file contents do not match the declared file format or contain unsafe content"
        );
      }
    } finally {
      await handle.close();
    }

    next();
  } catch (err) {
    next(
      err instanceof AppError
        ? err
        : new AppError(
            400,
            "Uploaded file contents do not match the declared file format or contain unsafe content"
          )
    );
  }
}
