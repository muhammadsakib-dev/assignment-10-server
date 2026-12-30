import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import multer from "multer";
import {
  ALLOWED_EXTENSIONS,
  MAGIC_READ_BYTES,
  MAX_DIGITAL_FILE_BYTES,
  MAX_JSON_BYTES,
  MAX_SVG_BYTES,
  hasDangerousInnerExtension,
  validateDigitalFileBuffer,
} from "../services/01-shared/fileValidation.js";
import { AppError } from "./error.middleware.js";

const UPLOAD_STAGING_DIR = path.join(os.tmpdir(), "pixelmart-staging");

function ensureUploadStagingDir(): string {
  if (!fs.existsSync(UPLOAD_STAGING_DIR)) {
    fs.mkdirSync(UPLOAD_STAGING_DIR, { recursive: true, mode: 0o700 });
  }
  return UPLOAD_STAGING_DIR;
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

export const maybeUploadSingleDigitalFile: RequestHandler = (
  req,
  res,
  next
) => {
  if (req.is("multipart/form-data")) {
    uploadDigitalProductFile.single("file")(req, res, next);
    return;
  }
  next();
};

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
      const buffer = await fs.promises.readFile(req.file.path);
      validateDigitalFileBuffer(ext, buffer, req.file.size);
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
      validateDigitalFileBuffer(ext, sliced, req.file.size);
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
