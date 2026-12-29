import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { AppError } from "./error.middleware.js";

const UPLOAD_STAGING_DIR = path.join(os.tmpdir(), "pixelmart-staging");

function ensureUploadStagingDir(): string {
  if (!fs.existsSync(UPLOAD_STAGING_DIR)) {
    fs.mkdirSync(UPLOAD_STAGING_DIR, { recursive: true, mode: 0o700 });
  }
  return UPLOAD_STAGING_DIR;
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
const MAX_SVG_BYTES = 2 * 1024 * 1024; // 2 MB full-file inspection cap
const MAX_JSON_BYTES = 5 * 1024 * 1024; // 5 MB full-file JSON parse cap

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

const UNSAFE_SVG_PATTERN =
  /<(?:[a-z0-9_-]+:)?(?:script|foreignobject|iframe|object|embed|applet|meta|link|base|animate|set|handler|style)\b|<\/(?:[a-z0-9_-]+:)?script\b|<!doctype\b|<!entity\b|<!\[cdata\[|<\?|&#|javascript\s*:|vbscript\s*:|data\s*:\s*(?:text\/html|image\/svg|application\/)|\burl\s*\(\s*["']?\s*(?!#)|\bon[a-z]+\s*=|(?:[a-z0-9_-]+:)?href\s*=\s*["']?\s*(?!#)/i;

function isValidSafeTextAsset(ext: string, text: string): boolean {
  if (text.includes("\0")) return false;
  const cleaned = text.replace(/^\uFEFF/, "").trimStart();
  if (ext === ".json") {
    if (!cleaned.startsWith("{") && !cleaned.startsWith("[")) {
      return false;
    }
    try {
      const parsed: unknown = JSON.parse(cleaned);
      return typeof parsed === "object" && parsed !== null;
    } catch {
      return false;
    }
  }
  if (ext === ".svg") {
    const withoutXmlProlog = cleaned.replace(
      /^<\?xml\s+version=["']1\.[01]["'](?:\s+encoding=["'][a-z0-9._-]+["'])?(?:\s+standalone=["'](?:yes|no)["'])?\s*\?>/i,
      ""
    );
    const withoutComments = withoutXmlProlog.replace(/<!--[\s\S]*?-->/g, "");
    const hasSvgTag = /<svg[\s>]/i.test(withoutComments);
    return hasSvgTag && !UNSAFE_SVG_PATTERN.test(withoutComments);
  }
  return false;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      cb(null, ensureUploadStagingDir());
    } catch {
      cb(new AppError(500, "Private upload staging storage is unavailable"), "");
    }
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
    fields: 30,
    fieldSize: 64 * 1024,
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

  if (req.file.size === 0) {
    next(new AppError(400, "Uploaded file cannot be empty"));
    return;
  }

  const ext = path.extname(req.file.originalname).toLowerCase();
  try {
    if (ext === ".svg" || ext === ".json") {
      const maxAllowedSize = ext === ".svg" ? MAX_SVG_BYTES : MAX_JSON_BYTES;
      if (req.file.size > maxAllowedSize) {
        throw new AppError(
          400,
          `${ext.toUpperCase()} assets must be ${Math.round(maxAllowedSize / (1024 * 1024))} MB or smaller (package larger bundles as .zip)`
        );
      }
      const text = await fs.promises.readFile(req.file.path, "utf8");
      if (!isValidSafeTextAsset(ext, text)) {
        throw new AppError(
          400,
          "Uploaded file contents do not match the declared file format or contain unsafe content"
        );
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
      if (signatureMatch !== true) {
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
