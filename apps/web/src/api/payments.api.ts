import { apiClient, unwrapApiData, unwrapApiField } from "./client";
import type { OrderStatus, PaymentAttempt, PaymentStatus } from "../types/order.types";

export interface VietQrConfigResponse {
  enabled: boolean;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface OrderVietQrResponse {
  src: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  memo: string;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  orderId: string;
  paymentId: string;
  demoConfirmEnabled?: boolean;
  expiresAt?: string | null;
  serverNow?: string;
  expired?: boolean;
}

export type PaymentRefundStatus = "REQUESTED" | "PENDING" | "SUCCEEDED" | "FAILED";

export interface PaymentRefundEvent {
  id: string;
  status: PaymentRefundStatus;
  kind: string;
  actorId?: string | null;
  providerRef?: string | null;
  createdAt: string;
}

export interface PaymentRefundRecord {
  id: string;
  paymentId: string;
  requestId: string;
  amount: number | string;
  reason: string;
  approvalRef: string;
  policyVersion: string;
  status: PaymentRefundStatus;
  providerRefundId?: string | null;
  providerCode?: string | null;
  requestedBy: string;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  events?: PaymentRefundEvent[];
}

export interface RequestRefundPayload {
  requestId: string;
  amount: string;
  reason: string;
  approvalRef: string;
}

export interface AttestCashRefundPayload {
  receiptRef: string;
}

export const paymentsApi = {
  getVietQrConfig: async (): Promise<VietQrConfigResponse> => {
    const response = await apiClient.get("/payments/vietqr-config");
    return unwrapApiData<VietQrConfigResponse>(response.data);
  },

  getOrderVietQr: async (orderId: string): Promise<OrderVietQrResponse> => {
    const response = await apiClient.get(
      `/payments/order/${encodeURIComponent(orderId)}/vietqr`
    );
    return unwrapApiData<OrderVietQrResponse>(response.data);
  },

  confirmOrderVietQrDemo: async (orderId: string): Promise<OrderVietQrResponse> => {
    const response = await apiClient.post(
      `/payments/order/${encodeURIComponent(orderId)}/vietqr/demo-confirm`
    );
    return unwrapApiData<OrderVietQrResponse>(response.data);
  },
  getPaymentByOrder: async (orderId: string): Promise<PaymentAttempt> => {
    const response = await apiClient.get(`/payments/order/${encodeURIComponent(orderId)}`);
    return unwrapApiField<PaymentAttempt>(response.data, "payment");
  },

  markPaymentRefunded: async (paymentId: string, note?: string): Promise<PaymentAttempt> => {
    const response = await apiClient.post(
      `/payments/${encodeURIComponent(paymentId)}/mark-refunded`,
      {
        ...(note ? { note } : {}),
      }
    );
    return unwrapApiField<PaymentAttempt>(response.data, "payment");
  },

  requestRefund: async (
    paymentId: string,
    payload: RequestRefundPayload
  ): Promise<PaymentRefundRecord> => {
    const response = await apiClient.post(
      `/payments/${encodeURIComponent(paymentId)}/refunds`,
      payload
    );
    return unwrapApiField<PaymentRefundRecord>(response.data, "refund");
  },

  getRefund: async (
    paymentId: string,
    refundId: string
  ): Promise<PaymentRefundRecord> => {
    const response = await apiClient.get(
      `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`
    );
    return unwrapApiField<PaymentRefundRecord>(response.data, "refund");
  },

  attestCashRefund: async (
    paymentId: string,
    refundId: string,
    payload: AttestCashRefundPayload
  ): Promise<PaymentRefundRecord> => {
    const response = await apiClient.post(
      `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}/attest-cash`,
      payload
    );
    return unwrapApiField<PaymentRefundRecord>(response.data, "refund");
  },
};
