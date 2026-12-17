import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { AppError } from "./error.middleware.js";

export const PRIVATE_STORAGE_DIR = path.resolve(
  process.cwd(),
  "storage",
  "private"
);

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

const MAX_DIGITAL_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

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
    cb(null, true);
  },
});
