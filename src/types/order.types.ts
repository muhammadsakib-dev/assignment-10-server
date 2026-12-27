import type { Types } from "mongoose";

export type PaymentStatus = "pending" | "paid" | "failed" | "cancelled";
export type OrderStatus = "pending" | "completed" | "cancelled";
export type PaymentGateway = "stripe" | "sslcommerz";

export interface IOrderItem {
  productId: Types.ObjectId;
  sellerId: Types.ObjectId;
  productName: string;
  thumbnail: string;
  regularPrice: number;
  effectivePrice: number;
  quantity: number;
  grossSale: number;
  commission: number;
  netEarnings: number;
  lastDownloadedAt?: Date;
}

export interface IOrder {
  _id: Types.ObjectId;
  orderNumber: string;
  buyerId: Types.ObjectId;
  buyerEmail: string;
  items: IOrderItem[];
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  paymentGateway?: PaymentGateway;
  gatewayAmount?: number;
  gatewayCurrency?: string;
  transactionId?: string;
  stripeSessionId?: string;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IPayment {
  _id: Types.ObjectId;
  transactionId: string;
  orderId: Types.ObjectId;
  buyerId: Types.ObjectId;
  gateway: PaymentGateway;
  amount: number;
  currency: string;
  status: PaymentStatus;
  validatedAt?: Date;
  gatewaySummary?: {
    paymentIntentId?: string;
    paymentMethodType?: string;
    gatewayStatus?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface CheckoutInput {
  items: Array<{
    productId: string;
  }>;
  gateway?: PaymentGateway;
}
