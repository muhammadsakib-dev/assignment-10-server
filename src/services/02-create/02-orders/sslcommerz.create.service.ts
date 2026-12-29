import { logger } from "../../../config/01-core/logger.js";
import {
  getSslcommerzCallbackUrls,
  getSslcommerzConfig,
  initSslcommerzSession,
} from "../../../config/02-integrations/sslcommerz.js";
import { AppError } from "../../../middleware/error.middleware.js";
import { OrderModel, UserModel } from "../../../models/index.js";
import type { CheckoutInput } from "../../../types/index.js";
import { roundCurrency, toObjectId } from "../../01-shared/helper.js";
import { prepareAndCreatePendingOrder } from "./order.shared.js";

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
