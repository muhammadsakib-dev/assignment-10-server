import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const emptyToUndefined = (val: unknown): unknown =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

const isPlaceholderValue = (val: string): boolean => {
  const trimmed = val.trim();
  return (
    trimmed.length === 0 ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("<") ||
    trimmed.includes("your_dev_") ||
    trimmed.includes("your_prod_") ||
    trimmed.toLowerCase().includes("placeholder")
  );
};

const stripeSecretKeyPattern = /^(sk|rk)_(test|live)_[a-zA-Z0-9_-]{10,}$/;

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  CLIENT_URL: z
    .string()
    .min(1, "CLIENT_URL is required")
    .refine(
      (val) =>
        val
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
          .every((origin) => z.string().url().safeParse(origin).success),
      "CLIENT_URL must contain one or more comma-separated valid URLs"
    ),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  BETTER_AUTH_SECRET: z
    .string()
    .min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),
  BETTER_AUTH_URL: z.string().url("BETTER_AUTH_URL must be a valid URL"),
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
  PAYMENT_SUCCESS_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().default("http://localhost:3000/payment/success")
  ),
  PAYMENT_FAIL_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().default("http://localhost:3000/payment/failed")
  ),
  PAYMENT_CANCEL_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().default("http://localhost:3000/payment/cancelled")
  ),
  GEMINI_API_KEY: z.preprocess(emptyToUndefined, z.string().default("")),
  AI_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default("gemma-4-26b-a4b-it")
  ),
  UPLOAD_STORAGE_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  SEED_ADMIN_EMAIL: z.preprocess(
    emptyToUndefined,
    z.string().email().optional()
  ),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const env = parsedEnv.data;

export const isStripeConfigured = !isPlaceholderValue(env.STRIPE_SECRET_KEY);
export const stripeMode: "test" | "live" | "unconfigured" = !isStripeConfigured
  ? "unconfigured"
  : env.STRIPE_SECRET_KEY.includes("_live_")
    ? "live"
    : "test";
export const isGeminiConfigured = !isPlaceholderValue(env.GEMINI_API_KEY);

export const ALLOWED_ORIGINS: readonly string[] = env.CLIENT_URL.split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);
