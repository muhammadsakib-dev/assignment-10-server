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
const DRIVE_MULTIPART_THRESHOLD_BYTES = 4 * 1024 * 1024; // Google Drive multipart limit is 5 MB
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

export interface GoogleDriveFileMetadata {
  id: string;
  name: string;
  size: number;
  parents: string[];
  trashed: boolean;
}

function sanitizeMimeContentType(contentType: string): string {
  const cleaned = contentType.split(";")[0]?.trim() ?? "";
  return SAFE_MIME_TYPE_PATTERN.test(cleaned)
    ? cleaned
    : "application/octet-stream";
}

function isTrustedGoogleDriveUploadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === "www.googleapis.com" &&
      parsed.pathname.startsWith("/upload/drive/v3/files")
    );
  } catch {
    return false;
  }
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

export async function createGoogleDriveResumableUploadSession(params: {
  fileName: string;
  fileSize: number;
  contentType: string;
  clientOrigin?: string;
}): Promise<{ uploadUrl: string; folderId: string }> {
  assertGoogleDriveConfigured();

  const folderId = await resolveVaultFolderId();
  const safeContentType = sanitizeMimeContentType(params.contentType);

  let response: globalThis.Response;
  try {
    response = await fetchWithDriveAuth(
      `${GOOGLE_DRIVE_UPLOAD_BASE}?uploadType=resumable&fields=id`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": safeContentType,
          "X-Upload-Content-Length": String(params.fileSize),
          ...(params.clientOrigin ? { Origin: params.clientOrigin } : {}),
        },
        body: JSON.stringify({ name: params.fileName, parents: [folderId] }),
      }
    );
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    logger.error({ err }, "Google Drive resumable session initiation failed");
    throw new AppError(
      502,
      "Failed to initialize direct upload to Google Drive private storage"
    );
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.error(
      { status: response.status, errorSnippet },
      "Google Drive rejected resumable upload session request"
    );
    throw new AppError(
      502,
      "Failed to initialize direct upload to Google Drive private storage"
    );
  }

  await response.body?.cancel().catch(() => undefined);

  const location = response.headers.get("location")?.trim() ?? "";
  if (!location || !isTrustedGoogleDriveUploadUrl(location)) {
    logger.error(
      { hasLocation: Boolean(location) },
      "Google Drive returned missing or untrusted resumable upload Location header"
    );
    throw new AppError(
      502,
      "Google Drive did not return a valid resumable upload URL"
    );
  }

  return { uploadUrl: location, folderId };
}

export async function getGoogleDriveFileMetadata(
  fileId: string
): Promise<GoogleDriveFileMetadata | null> {
  assertGoogleDriveConfigured();

  const url = `${GOOGLE_DRIVE_API_BASE}/${encodeURIComponent(fileId)}?fields=id,name,size,parents,trashed`;
  let response: globalThis.Response;
  try {
    response = await fetchWithDriveAuth(url, { method: "GET" });
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    logger.error({ err }, "Google Drive file metadata request failed");
    throw new AppError(
      502,
      "Failed to verify uploaded file in Google Drive private storage"
    );
  }

  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.error(
      { status: response.status, errorSnippet },
      "Google Drive rejected file metadata lookup"
    );
    throw new AppError(
      502,
      "Failed to verify uploaded file in Google Drive private storage"
    );
  }

  const data = (await response.json()) as {
    id?: unknown;
    name?: unknown;
    size?: unknown;
    parents?: unknown;
    trashed?: unknown;
  };

  if (typeof data.id !== "string" || typeof data.name !== "string") {
    throw new AppError(502, "Google Drive returned invalid file metadata");
  }

  const parsedSize = Number(data.size ?? 0);
  const parents = Array.isArray(data.parents)
    ? data.parents.filter((item): item is string => typeof item === "string")
    : [];

  return {
    id: data.id,
    name: data.name,
    size: Number.isFinite(parsedSize) ? parsedSize : 0,
    parents,
    trashed: Boolean(data.trashed),
  };
}

export async function readGoogleDriveFileSlice(
  fileId: string,
  maxBytes: number
): Promise<Buffer> {
  assertGoogleDriveConfigured();

  const limit = Math.max(1, maxBytes);
  const url = `${GOOGLE_DRIVE_API_BASE}/${encodeURIComponent(fileId)}?alt=media`;

  let response: globalThis.Response;
  try {
    response = await fetchWithDriveAuth(url, {
      method: "GET",
      headers: { Range: `bytes=0-${limit - 1}` },
    });
  } catch (err: unknown) {
    if (err instanceof AppError) throw err;
    logger.error({ err }, "Google Drive file slice request failed");
    throw new AppError(
      502,
      "Failed to inspect uploaded file in Google Drive private storage"
    );
  }

  if (response.status === 404) {
    await response.body?.cancel().catch(() => undefined);
    throw new AppError(404, "Uploaded file could not be found in storage");
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    logger.error(
      { status: response.status, errorSnippet },
      "Google Drive rejected file slice request"
    );
    throw new AppError(
      502,
      "Failed to inspect uploaded file in Google Drive private storage"
    );
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = limit - total;
      const sliceLen = Math.min(value.byteLength, remaining);
      chunks.push(Buffer.from(value.buffer, value.byteOffset, sliceLen));
      total += sliceLen;

      if (total >= limit) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

export async function uploadGoogleDriveFile(
  fileName: string,
  fileBuffer: Buffer,
  contentType: string
): Promise<string> {
  assertGoogleDriveConfigured();

  const safeContentType = sanitizeMimeContentType(contentType);

  if (fileBuffer.byteLength > DRIVE_MULTIPART_THRESHOLD_BYTES) {
    const { uploadUrl } = await createGoogleDriveResumableUploadSession({
      fileName,
      fileSize: fileBuffer.byteLength,
      contentType: safeContentType,
    });

    let putRes: globalThis.Response;
    try {
      putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": safeContentType,
          "Content-Length": String(fileBuffer.byteLength),
        },
        body: new Uint8Array(fileBuffer),
        signal: AbortSignal.timeout(DRIVE_UPLOAD_TIMEOUT_MS),
      });
    } catch (err: unknown) {
      logger.error({ err, fileName }, "Google Drive resumable PUT failed");
      throw new AppError(
        502,
        "Failed to upload digital asset to Google Drive private storage"
      );
    }

    if (!putRes.ok) {
      const errorSnippet = (await putRes.text().catch(() => "")).slice(0, 300);
      logger.error(
        { status: putRes.status, fileName, errorSnippet },
        "Google Drive rejected resumable PUT upload"
      );
      throw new AppError(
        502,
        "Failed to upload digital asset to Google Drive private storage"
      );
    }

    const uploaded = (await putRes.json()) as { id?: unknown };
    if (typeof uploaded.id !== "string" || uploaded.id.length === 0) {
      throw new AppError(502, "Google Drive returned an invalid upload ID");
    }
    return uploaded.id;
  }

  const folderId = await resolveVaultFolderId();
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
