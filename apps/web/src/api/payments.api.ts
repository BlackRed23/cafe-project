import { apiClient, unwrapApiData, unwrapApiField } from "./client";
import type { OrderStatus, PaymentAttempt, PaymentStatus } from "../types/order.types";

export interface CreatePaymentUrlResponse {
  payUrl: string;
  paymentId: string;
  merchantRef: string;
  expiresAt: string;
}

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

  createPaymentUrl: async (
    orderId: string,
    method: "VNPAY"
  ): Promise<CreatePaymentUrlResponse> => {
    const response = await apiClient.post("/payments/create-url", { orderId, method });
    return unwrapApiData<CreatePaymentUrlResponse>(response.data);
  },

  getPaymentByOrder: async (orderId: string): Promise<PaymentAttempt> => {
    const response = await apiClient.get(`/payments/order/${encodeURIComponent(orderId)}`);
    return unwrapApiField<PaymentAttempt>(response.data, "payment");
  },

  markPaymentRefunded: async (paymentId: string, note?: string): Promise<PaymentAttempt> => {
    const response = await apiClient.post(`/payments/${paymentId}/mark-refunded`, {
      ...(note ? { note } : {}),
    });
    return unwrapApiField<PaymentAttempt>(response.data, "payment");
  },
};
