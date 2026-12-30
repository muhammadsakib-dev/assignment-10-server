import crypto from "node:crypto";
import { isGoogleDriveConfigured } from "../01-core/env.js";
import { logger } from "../01-core/logger.js";
import { AppError } from "../../middleware/error.middleware.js";
import {
  assertGoogleDriveConfigured,
  fetchWithDriveAuth,
  GOOGLE_DRIVE_API_BASE,
  GOOGLE_DRIVE_UPLOAD_BASE,
  resolveVaultFolderId,
} from "./googleDrive.auth.js";

const DRIVE_UPLOAD_TIMEOUT_MS = 120_000;
const SAFE_DRIVE_KEY_PATTERN =
  /^gdrive\/([a-zA-Z0-9_-]{10,128})(\.[a-z0-9]{1,10})$/;
const SAFE_MIME_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

export interface ParsedDriveStorageKey {
  fileId: string;
  extension: string;
}

export interface GoogleDriveDownloadObject {
  body: NonNullable<globalThis.Response["body"]>;
  contentType?: string;
  contentLength?: string;
}

function sanitizeMimeContentType(contentType: string): string {
  const cleaned = contentType.split(";")[0]?.trim() ?? "";
  return SAFE_MIME_TYPE_PATTERN.test(cleaned)
    ? cleaned
    : "application/octet-stream";
}

export function buildGoogleDriveStorageKey(
  fileId: string,
  extension: string
): string {
  const normalizedExt = extension.startsWith(".")
    ? extension.toLowerCase()
    : `.${extension.toLowerCase()}`;
  const key = `gdrive/${fileId.trim()}${normalizedExt}`;
  if (!SAFE_DRIVE_KEY_PATTERN.test(key)) {
    throw new AppError(500, "Invalid Google Drive storage identifier");
  }
  return key;
}

export function parseGoogleDriveStorageKey(
  rawKey: string
): ParsedDriveStorageKey | null {
  const match = SAFE_DRIVE_KEY_PATTERN.exec(rawKey.trim());
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return { fileId: match[1], extension: match[2] };
}

export async function uploadGoogleDriveFile(
  fileName: string,
  fileBuffer: Buffer,
  contentType: string
): Promise<string> {
  assertGoogleDriveConfigured();

  const folderId = await resolveVaultFolderId();
  const safeContentType = sanitizeMimeContentType(contentType);
  const boundary = `pixelmart_drive_${crypto.randomBytes(16).toString("hex")}`;
  const metadataJson = JSON.stringify({ name: fileName, parents: [folderId] });

  const preambleBuf = Buffer.from(
    `--${boundary}\r\n` +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      `${metadataJson}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${safeContentType}\r\n\r\n`,
    "utf8"
  );
  const closingBuf = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");

  const multipartBody = new Uint8Array(
    preambleBuf.byteLength + fileBuffer.byteLength + closingBuf.byteLength
  );
  multipartBody.set(preambleBuf, 0);
  multipartBody.set(fileBuffer, preambleBuf.byteLength);
  multipartBody.set(closingBuf, preambleBuf.byteLength + fileBuffer.byteLength);

  let response: globalThis.Response;
  try {
    response = await fetchWithDriveAuth(
      `${GOOGLE_DRIVE_UPLOAD_BASE}?uploadType=multipart&fields=id`,
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: multipartBody,
      },
      DRIVE_UPLOAD_TIMEOUT_MS
    );
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    logger.error({ err, fileName }, "Google Drive file upload request failed");
    throw new AppError(
      502,
      "Failed to upload digital asset to Google Drive private storage"
    );
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.error(
      { status: response.status, fileName, errorSnippet },
      "Google Drive rejected file upload"
    );
    throw new AppError(
      502,
      "Failed to upload digital asset to Google Drive private storage"
    );
  }

  const uploaded = (await response.json()) as { id?: unknown };
  if (typeof uploaded.id !== "string" || uploaded.id.length === 0) {
    throw new AppError(502, "Google Drive returned an invalid upload ID");
  }
  return uploaded.id;
}

export async function downloadGoogleDriveFile(
  fileId: string
): Promise<GoogleDriveDownloadObject | null> {
  assertGoogleDriveConfigured();

  const url = `${GOOGLE_DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media`;

  let response: globalThis.Response;
  try {
    response = await fetchWithDriveAuth(url, { method: "GET" });
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    logger.error({ err, fileId }, "Google Drive file download request failed");
    throw new AppError(
      502,
      "Failed to retrieve digital asset from Google Drive private storage"
    );
  }

  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.error(
      { status: response.status, fileId, errorSnippet },
      "Google Drive rejected file download"
    );
    throw new AppError(
      502,
      "Failed to retrieve digital asset from Google Drive private storage"
    );
  }

  const body: NonNullable<globalThis.Response["body"]> =
    response.body ??
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        controller.close();
      },
    });

  return {
    body,
    contentType: response.headers.get("content-type") ?? undefined,
    contentLength: response.headers.get("content-length") ?? undefined,
  };
}

export async function deleteGoogleDriveFile(fileId: string): Promise<void> {
  if (!isGoogleDriveConfigured) return;

  const url = `${GOOGLE_DRIVE_API_BASE}/${encodeURIComponent(fileId)}`;
  try {
    const response = await fetchWithDriveAuth(url, { method: "DELETE" });
    if (response.ok || response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return;
    }
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.warn(
      { status: response.status, fileId, errorSnippet },
      "Google Drive returned unexpected status during file deletion"
    );
  } catch (err: unknown) {
    logger.warn({ err, fileId }, "Google Drive file deletion request failed");
  }
}
