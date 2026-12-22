# BF-017 — Đối soát giao dịch bán

Nhóm: RECOVERY · Mức độ: CRITICAL (tiền, đơn hoặc tồn) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

ADMIN yêu cầu tra lại một lần thanh toán VNPay khi chưa biết chắc cổng đã thu tiền hay chưa. Kết quả tra cứu có thể chốt đã thu, thất bại, hoặc giữ nguyên nếu nhà cung cấp chưa xác nhận.

## 1. Actor, trigger và quyền

ADMIN gọi POST /api/payments/:id/reconcile (API-only E105); authenticate và requireRole ADMIN.

## 2. Trạng thái bất thường và điều kiện

Payment phải tồn tại, phương thức VNPAY, có merchantRef, chưa PAID/REFUNDED. Đây là tra cứu chủ động, không phát lại callback BF-016.

## 3. Chuỗi xử lý

reconcileProviderPayment gọi queryProviderPayment với ref, amount, payload và providerTxnId. Mỗi lần tra tạo PaymentCallback PROVIDER_STATUS_LOOKUP. PAID có providerTxnId dùng applySuccessfulWebhookTx; FAILED khóa Order và chỉ đổi Payment INITIATED/PENDING thành FAILED; kết quả khác chỉ ghi callback và giữ Payment.

## 4. Dữ liệu, trạng thái và quan hệ

Trước: Payment chưa chốt. Sau: PAID/FAILED nếu nhà cung cấp xác nhận, còn không giữ nguyên. Đọc/ghi Payment, Order, PaymentCallback. Transaction ở các nhánh ghi; không tự hoàn tiền.

## 5. Transaction, xử lý trùng và thất bại

Lỗi kết nối tạo callback FAILED rồi trả 502 PROVIDER_LOOKUP_UNKNOWN. Không mặc định timeout là thất bại; người quản trị có thể đối soát lại. Liên hệ BF-015/BF-016/BF-018.

## 6. Giới hạn xác minh

Chỉ xác nhận cơ chế trong mã nguồn. Cấu hình, dữ liệu và kết quả chạy thực tế chưa kiểm chứng; giữ các điểm mở Phase 4 đã ghi trước đó.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/payment/payment.route.ts:35 — router.post()`; `apps/api/src/modules/payment/payment-reconciliation.service.ts:8 — reconcileProviderPayment()`; `apps/api/src/modules/payment/payment-reconciliation.service.ts:22 — queryProviderPayment()`; `apps/api/src/modules/payment/payment-reconciliation.service.ts:38 — applySuccessfulWebhookTx()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> G{Điều kiện và quyền}
 G -->|đủ| P[Khôi phục hoặc bù trừ]
 G -->|thiếu| H[Giữ trạng thái hoặc từ chối]
 P --> D[(Dữ liệu)]
```
