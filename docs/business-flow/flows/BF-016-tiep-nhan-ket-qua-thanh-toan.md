# BF-016 — Tiếp nhận kết quả thanh toán

Nhóm: AUTOMATED · Mức độ: CRITICAL (tiền và trạng thái đơn) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi VNPay gửi thông báo, hệ thống kiểm tra chứng từ rồi ghi kết quả trả tiền cho đúng lần thanh toán và đơn. Thông báo không hợp lệ không được chốt tiền.

## 1. Actor, trigger và quyền

VNPay gọi `GET /api/payments/webhook/vnpay-ipn`; không dùng JWT, xác thực bằng HMAC-SHA512 và mã merchant.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Kiểm chữ ký và mã TMN; tìm Payment theo vnp_TxnRef; so số tiền vnp_Amount với Payment.amount × 100, phương thức và VND. Thành công cần mã giao dịch VNPay.

## 3. Chuỗi xử lý

Ghi PaymentCallback; event ID gồm ref, mã giao dịch và kết quả để nhận diện lần gửi lại. Nhánh thành công gọi applySuccessfulWebhookTx; nhánh thất bại gọi applyFailedWebhookTx.

## 4. Quy tắc và trạng thái

Các trạng thái, lịch và điều kiện ở trên là nhánh mã; cấu hình đang có hiệu lực và kết quả chạy thực tế chưa được kiểm chứng.

## 5. Dữ liệu và tác động

Đọc Payment/Order; ghi callback, Payment và Order trong các transaction repository. Đơn đã hủy nhưng được trả sau đó chuyển khoản thu thành cần hoàn; chỉ phát log Agent phụ.

## 6. Ngoại lệ, retry và giới hạn

Chữ ký sai trả `97`, không tìm thấy trả `01`, sai tiền trả `04`, trùng hoặc đã trả trả `02` (bao gồm nhánh `DUPLICATE_PAYMENT_OTHER_ATTEMPT` kèm cảnh báo hoàn tiền thủ công). Nhánh `PAID_AFTER_CANCEL` (ghi nhận `REFUND_REQUIRED` và cảnh báo `PAYMENT_PAID_AFTER_CANCEL`) và nhánh thất bại (`applyFailedWebhookTx`) đều trả `RspCode: '00'`. Lỗi khác trả `99`; không coi callback là hoàn tiền. Liên hệ BF-015, BF-018, BF-083.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/payment/payment.route.ts:30 — router.get()`; `apps/api/src/modules/payment/payment.service.ts:285 — processVNPayIpn()`; `apps/api/src/modules/payment/payment.service.ts:342 — processVNPayIpn()`; `apps/api/src/modules/payment/payment.service.ts:361 — processVNPayIpn()`; `apps/api/src/modules/payment/payment.service.ts:391 — processVNPayIpn()`; `apps/api/src/modules/payment/payment.service.ts:404-438 — processVNPayIpn()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Điều kiện}
 C -->|đủ| P[Xử lý]
 C -->|không| S[Bỏ qua hoặc trả lỗi]
 P --> D[(Dữ liệu)]
 P --> R[Phản hồi hoặc log]
```
