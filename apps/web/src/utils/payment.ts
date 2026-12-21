import type { PaymentMethod } from "../types/order.types";

// ── Label hiển thị phương thức thanh toán (UTF-8 chuẩn) ─────────────────────
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: "Tiền mặt",
  VNPAY: "VNPay",
  VIET_QR: "Chuyển khoản VietQR",
};

export function getPaymentMethodLabel(method: PaymentMethod | string | null | undefined): string {
  if (!method) return "Không rõ";
  return PAYMENT_METHOD_LABELS[method as PaymentMethod] ?? method;
}

/**
 * Tách orderId từ merchantRef có dạng `${orderId}_${attemptNo}`.
 */
export function extractOrderIdFromMerchantRef(merchantRef: string | null | undefined): string {
  const raw = String(merchantRef ?? "").trim();
  if (!raw) return "";
  const lastUnderscore = raw.lastIndexOf("_");
  if (lastUnderscore <= 0) return raw;
  const suffix = raw.slice(lastUnderscore + 1);
  if (/^\d+$/.test(suffix)) {
    return raw.slice(0, lastUnderscore);
  }
  return raw;
}
