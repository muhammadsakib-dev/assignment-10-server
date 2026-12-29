import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import {
  getSslcommerzCallbackUrls,
  getSslcommerzConfig,
  initSslcommerzSession,
  validateSslcommerzTransaction,
  verifySslcommerzCallbackToken,
} from "../../config/sslcommerz.js";
import { AppError } from "../../middleware/error.middleware.js";
import { OrderModel, UserModel } from "../../models/index.js";
import type { CheckoutInput } from "../../types/index.js";
import { roundCurrency, toObjectId } from "../helper.js";
import {
  finalizePaidOrderAtomic,
  prepareAndCreatePendingOrder,
} from "./order.shared.js";

function extractCallbackField(
  payload: Record<string, unknown>,
  key: string
): string {
  const value = payload[key];
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].trim();
  }
  return "";
}

function buildClientRedirectUrl(
  baseUrl: string,
  params: Record<string, string | undefined>
): string {
  const target = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    if (value && value.trim().length > 0) {
      target.searchParams.set(key, value.trim());
    }
  }
  return target.toString();
}

export async function initiateSslcommerzCheckout(
  buyerId: string,
  buyerEmail: string,
  buyerName: string,
  input: CheckoutInput
) {
  // Verify SSLCommerz configuration BEFORE creating any Order document
  const config = getSslcommerzConfig();

  const user = await UserModel.findById(toObjectId(buyerId, "buyerId"))
    .select("phone")
    .lean();
  const customerPhone = user?.phone?.trim() || "01700000000";

  const { order, orderItems, subtotal, totalDiscount, totalAmount } =
    await prepareAndCreatePendingOrder(buyerId, buyerEmail, input, {
      paymentGateway: "sslcommerz",
      gatewayCurrency: "BDT",
    });

  const bdtAmount = roundCurrency(totalAmount * config.usdToBdtRate);
  if (bdtAmount < 10) {
    await OrderModel.deleteOne({ _id: order._id });
    throw new AppError(
      400,
      "Minimum payable amount for SSLCommerz is 10 BDT."
    );
  }

  order.gatewayAmount = bdtAmount;
  await order.save();

  const callbacks = getSslcommerzCallbackUrls(order.orderNumber);
  const productSummary = orderItems
    .map((item) => item.productName)
    .join(", ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

  let session: { gatewayPageUrl: string; sessionKey: string };
  try {
    session = await initSslcommerzSession({
      total_amount: bdtAmount.toFixed(2),
      currency: "BDT",
      tran_id: order.orderNumber,
      success_url: callbacks.successUrl,
      fail_url: callbacks.failUrl,
      cancel_url: callbacks.cancelUrl,
      ipn_url: callbacks.ipnUrl,
      shipping_method: "NO",
      product_name: productSummary || "PixelMart Digital Assets",
      product_category: "Digital Assets",
      product_profile: "non-physical-goods",
      cus_name: buyerName.trim() || "PixelMart Buyer",
      cus_email: buyerEmail,
      cus_add1: "Dhaka",
      cus_city: "Dhaka",
      cus_country: "Bangladesh",
      cus_phone: customerPhone,
      value_a: order._id.toString(),
      value_b: buyerId,
      value_c: callbacks.callbackToken,
    });
  } catch (err: unknown) {
    await OrderModel.deleteOne({ _id: order._id });
    if (err instanceof AppError) {
      throw err;
    }
    logger.error(
      { err, orderNumber: order.orderNumber },
      "SSLCommerz session creation failed"
    );
    throw new AppError(
      502,
      "Unable to initiate SSLCommerz payment session. Please try again."
    );
  }

  return {
    orderId: order._id.toString(),
    orderNumber: order.orderNumber,
    gateway: "sslcommerz" as const,
    checkoutUrl: session.gatewayPageUrl,
    sessionId: session.sessionKey,
    summary: {
      subtotal,
      discountAmount: totalDiscount,
      totalAmount,
      gatewayAmount: bdtAmount,
      gatewayCurrency: "BDT",
      exchangeRate: config.usdToBdtRate,
    },
  };
}

async function verifyAndFinalizeSslcommerzPayload(
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  orderNumber: string;
  reason?: string;
}> {
  const tranId = extractCallbackField(payload, "tran_id");
  const valId = extractCallbackField(payload, "val_id");

  if (!tranId || !valId || !/^[a-zA-Z0-9_-]{6,120}$/.test(valId)) {
    return {
      ok: false,
      orderNumber: tranId,
      reason: "missing_validation_id",
    };
  }

  const order = await OrderModel.findOne({ orderNumber: tranId });
  if (!order) {
    return {
      ok: false,
      orderNumber: tranId,
      reason: "order_not_found",
    };
  }

  if (order.paymentGateway !== "sslcommerz") {
    logger.warn(
      { orderNumber: order.orderNumber, gateway: order.paymentGateway },
      "Rejected SSLCommerz validation callback for non-SSLCommerz order"
    );
    return {
      ok: false,
      orderNumber: order.orderNumber,
      reason: "validation_failed",
    };
  }

  if (order.paymentStatus === "paid") {
    return { ok: true, orderNumber: order.orderNumber };
  }

  let validated: Awaited<ReturnType<typeof validateSslcommerzTransaction>>;
  try {
    validated = await validateSslcommerzTransaction(valId);
  } catch (err: unknown) {
    logger.error(
      { err, orderNumber: tranId, valId },
      "SSLCommerz server-to-server validation failed"
    );
    return {
      ok: false,
      orderNumber: order.orderNumber,
      reason: "validation_unreachable",
    };
  }

  const status = (validated.status ?? "").toUpperCase();
  const isStatusValid = status === "VALID" || status === "VALIDATED";
  const tranMatches = validated.tran_id === order.orderNumber;

  const expectedCurrency = (order.gatewayCurrency ?? "BDT").toUpperCase();
  const actualCurrency = (
    validated.currency_type?.trim() ||
    validated.currency?.trim() ||
    ""
  ).toUpperCase();

  const expectedAmount =
    typeof order.gatewayAmount === "number" && order.gatewayAmount > 0
      ? order.gatewayAmount
      : roundCurrency(order.totalAmount * env.SSLCOMMERZ_USD_TO_BDT_RATE);
  const rawActualAmount =
    validated.currency_amount?.trim() || validated.amount?.trim() || "";
  const actualAmount = Number.parseFloat(rawActualAmount);
  const amountMatches =
    Number.isFinite(actualAmount) &&
    Math.abs(actualAmount - expectedAmount) <= 0.05;
  const valueAMatches = validated.value_a?.trim() === order._id.toString();
  const valueBMatches = validated.value_b?.trim() === order.buyerId.toString();

  if (
    !isStatusValid ||
    !tranMatches ||
    !valueAMatches ||
    !valueBMatches ||
    actualCurrency !== expectedCurrency ||
    !amountMatches
  ) {
    logger.error(
      {
        orderNumber: order.orderNumber,
        status,
        tranMatches,
        valueAMatches,
        valueBMatches,
        expectedCurrency,
        actualCurrency,
        expectedAmount,
        actualAmount,
      },
      "SSLCommerz payment integrity check failed"
    );
    if (tranMatches) {
      await OrderModel.findOneAndUpdate(
        { _id: order._id, paymentStatus: "pending" },
        { $set: { paymentStatus: "failed", orderStatus: "cancelled" } }
      );
    }
    return {
      ok: false,
      orderNumber: order.orderNumber,
      reason: "validation_failed",
    };
  }

  const transactionId = validated.bank_tran_id?.trim() || valId;
  await finalizePaidOrderAtomic({
    orderId: order._id,
    transactionId,
    gateway: "sslcommerz",
    chargedAmount: actualAmount,
    chargedCurrency: actualCurrency,
    gatewaySummary: {
      paymentIntentId: valId,
      paymentMethodType:
        validated.card_type?.trim() ||
        validated.card_issuer?.trim() ||
        "sslcommerz",
      gatewayStatus: status,
    },
  });

  return { ok: true, orderNumber: order.orderNumber };
}

export async function handleSslcommerzSuccessCallback(
  payload: Record<string, unknown>
): Promise<{ redirectUrl: string }> {
  try {
    const result = await verifyAndFinalizeSslcommerzPayload(payload);
    if (!result.ok) {
      return {
        redirectUrl: buildClientRedirectUrl(env.PAYMENT_FAIL_URL, {
          order: result.orderNumber || undefined,
          gateway: "sslcommerz",
          reason: result.reason,
        }),
      };
    }

    return {
      redirectUrl: buildClientRedirectUrl(env.PAYMENT_SUCCESS_URL, {
        gateway: "sslcommerz",
        order: result.orderNumber,
      }),
    };
  } catch (err: unknown) {
    const tranId = extractCallbackField(payload, "tran_id");
    logger.error(
      { err, tranId },
      "Unexpected error in SSLCommerz success callback"
    );
    return {
      redirectUrl: buildClientRedirectUrl(env.PAYMENT_FAIL_URL, {
        order: tranId || undefined,
        gateway: "sslcommerz",
        reason: "validation_unreachable",
      }),
    };
  }
}

export async function handleSslcommerzFailCallback(
  payload: Record<string, unknown>,
  callbackToken = ""
): Promise<{ redirectUrl: string }> {
  const tranId = extractCallbackField(payload, "tran_id");
  const token = callbackToken.trim() || extractCallbackField(payload, "value_c");

  try {
    if (tranId) {
      if (verifySslcommerzCallbackToken(tranId, token)) {
        await OrderModel.findOneAndUpdate(
          { orderNumber: tranId, paymentStatus: "pending" },
          { $set: { paymentStatus: "failed", orderStatus: "cancelled" } }
        );
      } else {
        logger.warn(
          { tranId },
          "Rejected unverified SSLCommerz fail callback order mutation"
        );
      }
    }
  } catch (err: unknown) {
    logger.error(
      { err, tranId },
      "Unexpected error updating order in SSLCommerz fail callback"
    );
  }

  return {
    redirectUrl: buildClientRedirectUrl(env.PAYMENT_FAIL_URL, {
      order: tranId || undefined,
      gateway: "sslcommerz",
    }),
  };
}

export async function handleSslcommerzCancelCallback(
  payload: Record<string, unknown>,
  callbackToken = ""
): Promise<{ redirectUrl: string }> {
  const tranId = extractCallbackField(payload, "tran_id");
  const token = callbackToken.trim() || extractCallbackField(payload, "value_c");

  try {
    if (tranId) {
      if (verifySslcommerzCallbackToken(tranId, token)) {
        await OrderModel.findOneAndUpdate(
          { orderNumber: tranId, paymentStatus: "pending" },
          { $set: { paymentStatus: "cancelled", orderStatus: "cancelled" } }
        );
      } else {
        logger.warn(
          { tranId },
          "Rejected unverified SSLCommerz cancel callback order mutation"
        );
      }
    }
  } catch (err: unknown) {
    logger.error(
      { err, tranId },
      "Unexpected error updating order in SSLCommerz cancel callback"
    );
  }

  return {
    redirectUrl: buildClientRedirectUrl(env.PAYMENT_CANCEL_URL, {
      order: tranId || undefined,
      gateway: "sslcommerz",
    }),
  };
}

export async function handleSslcommerzIpnCallback(
  payload: Record<string, unknown>
): Promise<{ received: boolean; status: string }> {
  const statusParam = extractCallbackField(payload, "status").toUpperCase();
  const tranId = extractCallbackField(payload, "tran_id");

  if (statusParam === "VALID" || statusParam === "VALIDATED") {
    const result = await verifyAndFinalizeSslcommerzPayload(payload);
    if (!result.ok && result.reason === "validation_unreachable") {
      throw new AppError(
        503,
        "SSLCommerz validation service temporarily unreachable"
      );
    }
    return {
      received: true,
      status: result.ok ? "validated" : (result.reason ?? "validation_failed"),
    };
  }

  if (tranId && (statusParam === "FAILED" || statusParam === "CANCELLED")) {
    const token = extractCallbackField(payload, "value_c");
    if (!verifySslcommerzCallbackToken(tranId, token)) {
      logger.warn(
        { tranId, statusParam },
        "Rejected unverified SSLCommerz IPN failure/cancel mutation"
      );
      return { received: true, status: "unverified_ignored" };
    }
    const nextStatus = statusParam === "FAILED" ? "failed" : "cancelled";
    await OrderModel.findOneAndUpdate(
      { orderNumber: tranId, paymentStatus: "pending" },
      { $set: { paymentStatus: nextStatus, orderStatus: "cancelled" } }
    );
  }

  return { received: true, status: statusParam || "ignored" };
}
