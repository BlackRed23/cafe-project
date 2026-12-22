# BF-018 — Xử lý hoàn tiền

Nhóm: RECOVERY · Mức độ: CRITICAL (tiền, đơn hoặc tồn) · Xác minh: PARTIAL · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Sau khi đơn bị hủy hoặc đã thu sai, ADMIN quản lý khoản hoàn: ghi yêu cầu, thực thi qua cổng hoặc xác nhận đã trao tiền mặt. Dấu cần hoàn chưa phải tiền đã trả cho khách.

## 1. Actor, trigger và quyền

ADMIN qua W32 và API refund E106–E109; route yêu cầu authenticate/ADMIN. Nhánh mark-refunded riêng ghi xác nhận thủ công cho Payment PAID có REFUND_REQUIRED.

## 2. Trạng thái bất thường và điều kiện

Yêu cầu hoàn cần policy bật, version, hạn mức, requestId, approvalRef và Payment PAID. Tổng tiền đã hoàn/đang giữ không vượt số đã thu. Online thực thi cần cờ riêng PAYMENT_REFUND_EXECUTION_ENABLED và định danh provider; CASH dùng biên nhận riêng.

## 3. Chuỗi xử lý

requestPaymentRefund tạo PaymentRefund REQUESTED cùng event trong transaction, requestId+hash chống trùng. executePaymentRefund chuyển PROCESSING trước khi gọi provider; kết quả SUCCEEDED/FAILED/UNKNOWN được ghi. UNKNOWN hoặc PROCESSING quá lâu phải tra provider trước khi thử lại. CASH attest dùng receiptRef duy nhất.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi Payment, PaymentRefund, PaymentRefundEvent, Order. Chỉ khi tổng SUCCEEDED đủ số Payment mới đổi Payment REFUNDED và, nếu không còn khoản PAID khác, Order.paymentStatus REFUNDED. BF-083 chỉ đặt dấu REFUND_REQUIRED; BF-017 đối soát tiền thu, khác đối soát khoản hoàn.

## 5. Transaction, xử lý trùng và thất bại

Transport timeout/crash không chứng minh provider thất bại: đánh `UNKNOWN` và chặn gửi lại mù. **Lỗi tĩnh đã xác nhận (`NEW-01`, Phase 4.2 quyết định `FIX` P0, chưa sửa source):** trong `executePaymentRefund()`, kiểm tra `!payment.providerTxnId || !payment.merchantRef || payment.method === PaymentMethod.CASH` ném `HttpError(409)` **bên trong** khối `try/catch` transport, nên bị `catch` gọi `markTransportUnknown(refund.id, error)` (chuyển trạng thái refund thành `UNKNOWN`) và ném lại `502 REFUND_OUTCOME_UNKNOWN`. `PARTIAL` theo U01/U08 và cấu hình/chứng từ thực tế chưa xác minh; không nâng `VERIFIED_STATIC`, không khẳng định tiền đã đến khách.

## 6. Giới hạn xác minh

Chỉ xác nhận cơ chế trong mã nguồn. Cấu hình, dữ liệu và kết quả chạy thực tế chưa kiểm chứng; giữ các điểm mở Phase 4 đã ghi trước đó.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/payment/payment.route.ts:36 — router.post()`; `apps/api/src/modules/payment/payment-refund.service.ts:13 — requestPaymentRefund()`; `apps/api/src/modules/payment/payment-refund.service.ts:25 — executePaymentRefund()`; `apps/api/src/modules/payment/payment-refund.service.ts:45 — reconcilePaymentRefund()`; `apps/api/src/modules/payment/payment-refund.repository.ts:30 — request()`; `apps/api/src/modules/payment/payment-refund.repository.ts:79 — beginDispatch()`; `apps/api/src/modules/payment/payment-refund.repository.ts:168 — attestCashRefund()`; `apps/api/src/modules/payment/payment.service.ts:171 — markPaymentRefunded()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> G{Điều kiện và quyền}
 G -->|đủ| P[Khôi phục hoặc bù trừ]
 G -->|thiếu| H[Giữ trạng thái hoặc từ chối]
 P --> D[(Dữ liệu)]
```
