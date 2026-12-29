import { z } from "zod";

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const objectIdSchema = z
  .string()
  .regex(objectIdRegex, "Must be a valid MongoDB ObjectId");

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "::" ||
    lower === "::1" ||
    lower === "0:0:0:0:0:0:0:1" ||
    lower.startsWith("::ffff:") ||
    /^fe[89ab][0-9a-f]:/.test(lower) ||
    /^f[cd][0-9a-f]{2}:/.test(lower)
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(500, "URL must be at most 500 characters")
  .refine((val) => {
    try {
      const parsed = new URL(val);
      if (parsed.username || parsed.password) {
        return false;
      }
      if (isPrivateOrLocalHost(parsed.hostname)) {
        return false;
      }
      if (process.env.NODE_ENV === "production") {
        return parsed.protocol === "https:";
      }
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "Must be a valid public http or https URL");

const parseStringArrayInput = (val: unknown): unknown => {
  if (val === undefined) return undefined;
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : val;
      } catch {
        return val;
      }
    }
    return trimmed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return val;
};

export const previewImagesArraySchema = z.preprocess(
  parseStringArrayInput,
  z
    .array(safeHttpUrlSchema)
    .max(10, "A maximum of 10 preview images is allowed")
);

export const tagsArraySchema = z.preprocess(
  parseStringArrayInput,
  z
    .array(z.string().trim().min(1).max(40))
    .max(15, "A maximum of 15 tags is allowed")
);

export const MAX_PRODUCT_PRICE = 100_000;

export const emptyStringToUndefined = (val: unknown): unknown =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

export const idParamSchema = z.object({
  id: objectIdSchema,
});

export const orderIdParamSchema = z.object({
  orderId: objectIdSchema,
});

export const orderDownloadParamSchema = z.object({
  orderId: objectIdSchema,
  productId: objectIdSchema,
});

export const userIdParamSchema = z.object({
  userId: objectIdSchema,
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const updateProfileBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    image: safeHttpUrlSchema.optional().or(z.literal("")),
    phone: z.string().trim().max(30).optional(),
    bio: z.string().trim().max(600).optional(),
  })
  .strict();
