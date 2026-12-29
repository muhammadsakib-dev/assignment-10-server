import crypto from "node:crypto";
import { AppError } from "../../middleware/error.middleware.js";
import { env, isSslcommerzConfigured } from "../01-core/env.js";
import { logger } from "../01-core/logger.js";

const SSLCOMMERZ_CB_KEY = crypto
  .createHmac("sha256", env.BETTER_AUTH_SECRET)
  .update("pixelmart-sslcommerz-cb-v1")
  .digest();

export function createSslcommerzCallbackToken(orderNumber: string): string {
  return crypto
    .createHmac("sha256", SSLCOMMERZ_CB_KEY)
    .update(orderNumber.trim())
    .digest("hex");
}

export function verifySslcommerzCallbackToken(
  orderNumber: string,
  providedToken: string
): boolean {
  const cleanOrder = orderNumber.trim();
  const cleanToken = providedToken.trim();
  if (!cleanOrder || cleanToken.length !== 64) {
    return false;
  }
  const expected = createSslcommerzCallbackToken(cleanOrder);
  const providedBuf = Buffer.from(cleanToken, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  return (
    providedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(providedBuf, expectedBuf)
  );
}

export interface SslcommerzConfig {
  storeId: string;
  storePassword: string;
  isLive: boolean;
  baseUrl: string;
  usdToBdtRate: number;
}

export interface SslcommerzCallbackUrls {
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  callbackToken: string;
}

export interface SslcommerzInitPayload {
  total_amount: string;
  currency: "BDT";
  tran_id: string;
  success_url: string;
  fail_url: string;
  cancel_url: string;
  ipn_url: string;
  shipping_method: "NO";
  product_name: string;
  product_category: string;
  product_profile: "non-physical-goods";
  cus_name: string;
  cus_email: string;
  cus_add1: string;
  cus_city: string;
  cus_country: string;
  cus_phone: string;
  value_a: string;
  value_b: string;
  value_c: string;
}

export interface SslcommerzInitResponse {
  status?: string;
  failedreason?: string;
  sessionkey?: string;
  GatewayPageURL?: string;
}

export interface SslcommerzValidationResponse {
  status?: string;
  tran_id?: string;
  val_id?: string;
  amount?: string;
  currency?: string;
  currency_type?: string;
  currency_amount?: string;
  bank_tran_id?: string;
  card_type?: string;
  card_issuer?: string;
  value_a?: string;
  value_b?: string;
}

export function getSslcommerzConfig(): SslcommerzConfig {
  if (!isSslcommerzConfigured) {
    throw new AppError(
      503,
      "SSLCommerz payment gateway is not configured. Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD in server/.env."
    );
  }

  return {
    storeId: env.SSLCOMMERZ_STORE_ID,
    storePassword: env.SSLCOMMERZ_STORE_PASSWORD,
    isLive: env.SSLCOMMERZ_IS_LIVE,
    baseUrl: env.SSLCOMMERZ_IS_LIVE
      ? "https://securepay.sslcommerz.com"
      : "https://sandbox.sslcommerz.com",
    usdToBdtRate: env.SSLCOMMERZ_USD_TO_BDT_RATE,
  };
}

export function getSslcommerzCallbackUrls(
  orderNumber: string
): SslcommerzCallbackUrls {
  const apiOrigin = env.SERVER_URL.replace(/\/+$/, "");
  const callbackToken = createSslcommerzCallbackToken(orderNumber);
  const encodedToken = encodeURIComponent(callbackToken);
  return {
    successUrl: `${apiOrigin}/api/payments/sslcommerz/success`,
    failUrl: `${apiOrigin}/api/payments/sslcommerz/fail?cb_token=${encodedToken}`,
    cancelUrl: `${apiOrigin}/api/payments/sslcommerz/cancel?cb_token=${encodedToken}`,
    ipnUrl: `${apiOrigin}/api/payments/sslcommerz/ipn`,
    callbackToken,
  };
}

export async function initSslcommerzSession(
  payload: SslcommerzInitPayload
): Promise<{ gatewayPageUrl: string; sessionKey: string }> {
  const config = getSslcommerzConfig();
  const formParams = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,
    total_amount: payload.total_amount,
    currency: payload.currency,
    tran_id: payload.tran_id,
    success_url: payload.success_url,
    fail_url: payload.fail_url,
    cancel_url: payload.cancel_url,
    ipn_url: payload.ipn_url,
    shipping_method: payload.shipping_method,
    product_name: payload.product_name,
    product_category: payload.product_category,
    product_profile: payload.product_profile,
    cus_name: payload.cus_name,
    cus_email: payload.cus_email,
    cus_add1: payload.cus_add1,
    cus_city: payload.cus_city,
    cus_country: payload.cus_country,
    cus_phone: payload.cus_phone,
    value_a: payload.value_a,
    value_b: payload.value_b,
    value_c: payload.value_c,
  });

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: formParams.toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err: unknown) {
    logger.error(
      { err, tranId: payload.tran_id, isLive: config.isLive },
      "SSLCommerz init request failed"
    );
    throw new AppError(
      502,
      "Unable to reach SSLCommerz payment gateway. Please try again."
    );
  }

  const data = (await response
    .json()
    .catch(() => null)) as SslcommerzInitResponse | null;

  const gatewayUrl = data?.GatewayPageURL?.trim() ?? "";
  let isTrustedGatewayUrl = false;
  try {
    const parsedGateway = new URL(gatewayUrl);
    const host = parsedGateway.hostname.toLowerCase();
    isTrustedGatewayUrl =
      parsedGateway.protocol === "https:" &&
      (host === "sslcommerz.com" || host.endsWith(".sslcommerz.com"));
  } catch {
    isTrustedGatewayUrl = false;
  }

  if (!response.ok || data?.status !== "SUCCESS" || !isTrustedGatewayUrl) {
    logger.error(
      {
        statusCode: response.status,
        gatewayStatus: data?.status,
        reason: data?.failedreason,
        tranId: payload.tran_id,
      },
      "SSLCommerz session initiation rejected"
    );
    throw new AppError(
      502,
      "Unable to start SSLCommerz checkout right now. Please try again shortly."
    );
  }

  return {
    gatewayPageUrl: gatewayUrl,
    sessionKey: data.sessionkey?.trim() ?? "",
  };
}

export async function validateSslcommerzTransaction(
  valId: string
): Promise<SslcommerzValidationResponse> {
  const config = getSslcommerzConfig();
  const validationUrl = new URL(
    "/validator/api/validationserverAPI.php",
    config.baseUrl
  );
  validationUrl.searchParams.set("val_id", valId);
  validationUrl.searchParams.set("store_id", config.storeId);
  validationUrl.searchParams.set("store_passwd", config.storePassword);
  validationUrl.searchParams.set("format", "json");

  let response: Response;
  try {
    response = await fetch(validationUrl.toString(), {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err: unknown) {
    // Log only error name/code rather than raw fetch error to avoid leaking store_passwd from query string
    const errName = err instanceof Error ? err.name : "UnknownError";
    logger.error(
      { errName, isLive: config.isLive },
      "SSLCommerz validation API request failed"
    );
    throw new AppError(
      502,
      "Unable to verify transaction with SSLCommerz right now."
    );
  }

  const data = (await response
    .json()
    .catch(() => null)) as SslcommerzValidationResponse | null;

  if (!response.ok || !data) {
    logger.error(
      { statusCode: response.status, valId },
      "SSLCommerz validation API returned an invalid response"
    );
    throw new AppError(502, "Invalid response from SSLCommerz validation API");
  }

  return data;
}
