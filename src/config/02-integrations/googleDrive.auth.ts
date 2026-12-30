import {
  env,
  googleDriveFolderId,
  isGoogleDriveConfigured,
  missingGoogleDriveEnvVars,
} from "../01-core/env.js";
import { logger } from "../01-core/logger.js";
import { AppError } from "../../middleware/error.middleware.js";

export const GOOGLE_DRIVE_API_BASE = "https://www.googleapis.com/drive/v3/files";
export const GOOGLE_DRIVE_UPLOAD_BASE =
  "https://www.googleapis.com/upload/drive/v3/files";

const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_DRIVE_FOLDER_NAME = "PixelMart Private Vault";
const DRIVE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
export const DRIVE_REQUEST_TIMEOUT_MS = 30_000;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;

type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;
export type DriveRequestInit = Omit<FetchInit, "headers"> & {
  headers?: Record<string, string>;
};

let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let inflightTokenPromise: Promise<string> | null = null;
let cachedVaultFolderId: string | null = null;
let inflightFolderPromise: Promise<string> | null = null;

export function assertGoogleDriveConfigured(): void {
  if (!isGoogleDriveConfigured) {
    logger.error(
      { missingEnvVars: missingGoogleDriveEnvVars },
      "Google Drive private storage is not configured"
    );
    throw new AppError(
      503,
      "Google Drive private storage is not configured on this server"
    );
  }
}

async function fetchFreshAccessToken(): Promise<string> {
  assertGoogleDriveConfigured();

  const body = new URLSearchParams({
    client_id: env.GOOGLE_DRIVE_CLIENT_ID,
    client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
    refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN,
    grant_type: "refresh_token",
  });

  let response: globalThis.Response;
  try {
    response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(DRIVE_REQUEST_TIMEOUT_MS),
    });
  } catch (err: unknown) {
    logger.error({ err }, "Google OAuth token refresh request failed");
    throw new AppError(
      502,
      "Could not authenticate with Google Drive private storage"
    );
  }

  if (!response.ok) {
    const errorSnippet = (await response.text().catch(() => "")).slice(0, 300);
    const isInvalidGrant = errorSnippet.toLowerCase().includes("invalid_grant");
    logger.error(
      {
        status: response.status,
        errorSnippet,
        ...(isInvalidGrant
          ? {
              hint: "Refresh token may be expired or revoked; set Google OAuth consent screen to Production or regenerate GOOGLE_DRIVE_REFRESH_TOKEN",
            }
          : {}),
      },
      "Google OAuth rejected Drive refresh token"
    );
    throw new AppError(
      502,
      "Google Drive authentication failed. Please verify your OAuth refresh token."
    );
  }

  const data = (await response.json()) as {
    access_token?: unknown;
    expires_in?: unknown;
  };
  if (typeof data.access_token !== "string" || data.access_token.length === 0) {
    throw new AppError(
      502,
      "Google OAuth returned an invalid access token response"
    );
  }

  const expiresInSec =
    typeof data.expires_in === "number" && data.expires_in > 120
      ? data.expires_in
      : 3600;
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + expiresInSec * 1000 - TOKEN_EXPIRY_BUFFER_MS,
  };
  return data.access_token;
}

async function getAccessToken(forceRefresh = false): Promise<string> {
  if (
    !forceRefresh &&
    cachedAccessToken &&
    cachedAccessToken.expiresAt > Date.now()
  ) {
    return cachedAccessToken.token;
  }
  if (forceRefresh) {
    cachedAccessToken = null;
  }
  if (!inflightTokenPromise) {
    inflightTokenPromise = fetchFreshAccessToken().finally(() => {
      inflightTokenPromise = null;
    });
  }
  return inflightTokenPromise;
}

export async function fetchWithDriveAuth(
  url: string,
  init: DriveRequestInit,
  timeoutMs = DRIVE_REQUEST_TIMEOUT_MS
): Promise<globalThis.Response> {
  const execute = async (forceRefresh: boolean): Promise<globalThis.Response> => {
    const token = await getAccessToken(forceRefresh);
    // Timeout guards only establishing the HTTP response, never slow buyer download streams
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      return response;
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      throw err;
    }
  };

  const firstResponse = await execute(false);
  if (firstResponse.status !== 401) {
    return firstResponse;
  }
  await firstResponse.body?.cancel().catch(() => undefined);
  return execute(true);
}

export async function resolveVaultFolderId(): Promise<string> {
  if (googleDriveFolderId) return googleDriveFolderId;
  if (cachedVaultFolderId) return cachedVaultFolderId;

  if (!inflightFolderPromise) {
    inflightFolderPromise = (async () => {
      const query = `name='${DEFAULT_DRIVE_FOLDER_NAME}' and mimeType='${DRIVE_FOLDER_MIME_TYPE}' and trashed=false`;
      const searchUrl = `${GOOGLE_DRIVE_API_BASE}?q=${encodeURIComponent(query)}&orderBy=createdTime&fields=files(id)&pageSize=1`;

      try {
        const listRes = await fetchWithDriveAuth(searchUrl, { method: "GET" });
        if (!listRes.ok) {
          const errorSnippet = (await listRes.text().catch(() => "")).slice(
            0,
            300
          );
          logger.error(
            { status: listRes.status, errorSnippet },
            "Google Drive failed to list private vault folder"
          );
          throw new AppError(
            502,
            "Could not access private Google Drive storage folder"
          );
        }

        const payload = (await listRes.json()) as {
          files?: Array<{ id?: string }>;
        };
        const existingId = payload.files?.[0]?.id;
        if (existingId) {
          cachedVaultFolderId = existingId;
          return existingId;
        }

        const createRes = await fetchWithDriveAuth(
          `${GOOGLE_DRIVE_API_BASE}?fields=id`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=UTF-8" },
            body: JSON.stringify({
              name: DEFAULT_DRIVE_FOLDER_NAME,
              mimeType: DRIVE_FOLDER_MIME_TYPE,
            }),
          }
        );

        if (!createRes.ok) {
          const errorSnippet = (await createRes.text().catch(() => "")).slice(
            0,
            300
          );
          logger.error(
            { status: createRes.status, errorSnippet },
            "Google Drive failed to create private vault folder"
          );
          throw new AppError(
            502,
            "Could not initialize private Google Drive storage folder"
          );
        }

        const created = (await createRes.json()) as { id?: unknown };
        if (typeof created.id !== "string" || created.id.length === 0) {
          throw new AppError(
            502,
            "Google Drive returned an invalid vault folder response"
          );
        }

        cachedVaultFolderId = created.id;
        return created.id;
      } catch (err: unknown) {
        if (err instanceof AppError) throw err;
        logger.error({ err }, "Google Drive folder initialization failed");
        throw new AppError(
          502,
          "Could not connect to Google Drive private storage"
        );
      }
    })().finally(() => {
      inflightFolderPromise = null;
    });
  }

  return inflightFolderPromise;
}
