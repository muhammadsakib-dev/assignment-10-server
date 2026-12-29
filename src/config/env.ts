import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const DEV_CLIENT_URL = "http://localhost:3000";

const emptyToUndefined = (val: unknown): unknown =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

const parseBooleanEnv = (val: unknown): unknown => {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const normalized = val.trim().toLowerCase();
    if (normalized === "true" || normalized === "1" || normalized === "yes") {
      return true;
    }
    if (
      normalized === "false" ||
      normalized === "0" ||
      normalized === "no" ||
      normalized === ""
    ) {
      return false;
    }
  }
  return val;
};

const isPlaceholderValue = (val: string): boolean => {
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  return (
    trimmed.length === 0 ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("<") ||
    lower.includes("your_dev_") ||
    lower.includes("your_prod_") ||
    /(?:^|_)your_/i.test(trimmed) ||
    lower.includes("your-pixelmart-") ||
    lower.includes("placeholder") ||
    lower.includes("yourdomain.com") ||
    lower.includes("changeme")
  );
};

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";

const isHttpsOrLocalLoopback = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
};

const isPublicHttpsUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && !isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
};

const stripeSecretKeyPattern = /^(sk|rk)_(test|live)_[a-zA-Z0-9_-]{10,}$/;
const stripeWebhookSecretPattern = /^whsec_[a-zA-Z0-9_-]{10,}$/;

const rawEnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  CLIENT_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine(
        (val) =>
          val
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
            .every((origin) => z.string().url().safeParse(origin).success),
        "CLIENT_URL must contain one or more comma-separated valid URLs"
      )
      .optional()
  ),
  SERVER_URL: z.preprocess(
    emptyToUndefined,
    z.string().url("SERVER_URL must be a valid URL").optional()
  ),
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, "MONGODB_URI is required")
    .refine(
      (val) => !isPlaceholderValue(val),
      "MONGODB_URI must not use a placeholder value"
    ),
  BETTER_AUTH_SECRET: z
    .string()
    .trim()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters")
    .refine(
      (val) => !isPlaceholderValue(val),
      "BETTER_AUTH_SECRET must not use a placeholder value"
    ),
  STRIPE_SECRET_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .default("")
      .refine(
        (val) => isPlaceholderValue(val) || stripeSecretKeyPattern.test(val),
        "STRIPE_SECRET_KEY must start with sk_test_, sk_live_, rk_test_, or rk_live_ (never use a publishable pk_ key on the backend)"
      )
  ),
  STRIPE_WEBHOOK_SECRET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .default("")
      .refine(
        (val) =>
          isPlaceholderValue(val) || stripeWebhookSecretPattern.test(val),
        "STRIPE_WEBHOOK_SECRET must start with whsec_"
      )
  ),
  SSLCOMMERZ_STORE_ID: z.preprocess(
    emptyToUndefined,
    z.string().trim().default("")
  ),
  SSLCOMMERZ_STORE_PASSWORD: z.preprocess(
    emptyToUndefined,
    z.string().trim().default("")
  ),
  SSLCOMMERZ_IS_LIVE: z.preprocess(parseBooleanEnv, z.boolean().default(false)),
  SSLCOMMERZ_USD_TO_BDT_RATE: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number()
      .positive("SSLCOMMERZ_USD_TO_BDT_RATE must be a positive number")
      .default(120)
  ),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().default("")),
  AI_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("gemma-4-26b-a4b-it")
  ),
  GOOGLE_DRIVE_CLIENT_ID: z.preprocess(
    emptyToUndefined,
    z.string().trim().default("")
  ),
  GOOGLE_DRIVE_CLIENT_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().trim().default("")
  ),
  GOOGLE_DRIVE_REFRESH_TOKEN: z.preprocess(
    emptyToUndefined,
    z.string().trim().default("")
  ),
  GOOGLE_DRIVE_FOLDER_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .default("")
      .refine(
        (val) => isPlaceholderValue(val) || /^[a-zA-Z0-9_-]{10,128}$/.test(val),
        "GOOGLE_DRIVE_FOLDER_ID must be a valid Google Drive folder ID"
      )
  ),
  SEED_ADMIN_EMAIL: z.preprocess(
    emptyToUndefined,
    z.string().email().optional()
  ),
});

const parsedEnv = rawEnvSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
);

const isProduction = parsedEnv.data.NODE_ENV === "production";
const devServerUrl = `http://localhost:${parsedEnv.data.PORT}`;

// Local development always uses localhost origins so .env stays production-ready
const resolvedClientUrl = isProduction
  ? (parsedEnv.data.CLIENT_URL ?? DEV_CLIENT_URL)
  : DEV_CLIENT_URL;
const vercelHost =
  process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
  process.env.VERCEL_URL?.trim();
const fallbackProdServerUrl = vercelHost
  ? `https://${vercelHost.replace(/^https?:\/\//i, "")}`
  : devServerUrl;
const resolvedServerUrl = isProduction
  ? (parsedEnv.data.SERVER_URL ?? fallbackProdServerUrl)
  : devServerUrl;

if (isProduction) {
  const prodOrigins = resolvedClientUrl
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const validateProdUrl = isServerlessRuntime
    ? isPublicHttpsUrl
    : isHttpsOrLocalLoopback;

  for (const origin of prodOrigins) {
    if (!validateProdUrl(origin) || isPlaceholderValue(origin)) {
      throw new Error(
        `Invalid environment configuration: CLIENT_URL origin "${origin}" must be a valid non-placeholder https:// URL in production`
      );
    }
  }

  if (
    !validateProdUrl(resolvedServerUrl) ||
    isPlaceholderValue(resolvedServerUrl)
  ) {
    throw new Error(
      "Invalid environment configuration: SERVER_URL must be a valid non-placeholder https:// URL in production"
    );
  }
}

export const ALLOWED_ORIGINS: readonly string[] = Array.from(
  new Set(
    resolvedClientUrl
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0)
      .map((origin) => new URL(origin).origin)
  )
);

const primaryClientOrigin = ALLOWED_ORIGINS[0] ?? DEV_CLIENT_URL;

export const env = {
  ...parsedEnv.data,
  CLIENT_URL: resolvedClientUrl,
  SERVER_URL: resolvedServerUrl,
  BETTER_AUTH_URL: primaryClientOrigin,
  PAYMENT_SUCCESS_URL: `${primaryClientOrigin}/payment/success`,
  PAYMENT_FAIL_URL: `${primaryClientOrigin}/payment/failed`,
  PAYMENT_CANCEL_URL: `${primaryClientOrigin}/payment/cancelled`,
};

export const isStripeConfigured = !isPlaceholderValue(env.STRIPE_SECRET_KEY);
export const isStripeWebhookConfigured = !isPlaceholderValue(
  env.STRIPE_WEBHOOK_SECRET
);
export const stripeMode: "test" | "live" | "unconfigured" = !isStripeConfigured
  ? "unconfigured"
  : env.STRIPE_SECRET_KEY.includes("_live_")
    ? "live"
    : "test";
export const isSslcommerzConfigured =
  !isPlaceholderValue(env.SSLCOMMERZ_STORE_ID) &&
  !isPlaceholderValue(env.SSLCOMMERZ_STORE_PASSWORD);
export const sslcommerzMode: "live" | "sandbox" | "unconfigured" =
  !isSslcommerzConfigured
    ? "unconfigured"
    : env.SSLCOMMERZ_IS_LIVE
      ? "live"
      : "sandbox";
export const isGeminiConfigured = !isPlaceholderValue(env.GEMINI_API_KEY);
export const isGoogleDriveConfigured =
  !isPlaceholderValue(env.GOOGLE_DRIVE_CLIENT_ID) &&
  !isPlaceholderValue(env.GOOGLE_DRIVE_CLIENT_SECRET) &&
  !isPlaceholderValue(env.GOOGLE_DRIVE_REFRESH_TOKEN);
export const googleDriveFolderId: string | undefined = !isPlaceholderValue(
  env.GOOGLE_DRIVE_FOLDER_ID
)
  ? env.GOOGLE_DRIVE_FOLDER_ID
  : undefined;
