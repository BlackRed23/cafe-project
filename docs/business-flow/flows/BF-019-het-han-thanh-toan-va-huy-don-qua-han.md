# BF-019 — Hết hạn thanh toán và hủy đơn quá hạn

Nhóm: AUTOMATED · Mức độ: CRITICAL (công nợ và giữ hàng) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Theo lịch, hệ thống đóng lần thanh toán chưa gửi đi đã quá hạn; nếu được bật, hệ thống hủy đơn trực tuyến lâu chưa trả và nhả hàng giữ chỗ.

## 1. Actor, trigger và quyền

API scheduleJobs lúc khởi động; cron mặc định mỗi 5 phút nếu ENABLE_PAYMENT_EXPIRE_CRON khác false; RUN_CRON_ON_START=true chạy thêm ngay.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Chỉ Payment VNPAY INITIATED, expiresAt trước hiện tại và requestPayload null được tự đánh EXPIRED. Hủy đơn khi ENABLE_UNPAID_ORDER_AUTO_CANCEL khác false, theo hạn resolveUnpaidOnlineOrderCancelMinutes và tập đơn đủ điều kiện.

## 3. Chuỗi xử lý

runPaymentExpiration gọi expireStaleOnlinePayments; sau đó autoCancelStaleUnpaidOnlineOrders duyệt từng đơn, đổi CANCELLED/FAILED và phát AgentLog không chặn kết quả.

## 4. Quy tắc và trạng thái

Các trạng thái, lịch và điều kiện ở trên là nhánh mã; cấu hình đang có hiệu lực và kết quả chạy thực tế chưa được kiểm chứng.

## 5. Dữ liệu và tác động

Đọc/ghi Payment, Order và phần hàng giữ qua updateStatus. Liên hệ BF-015, BF-016, BF-081, BF-083.

## 6. Ngoại lệ, retry và giới hạn

Lỗi một đơn được đếm failed, các đơn khác tiếp tục. Job bắt lỗi và trả 0; chưa có bằng chứng lịch thực tế bật hay cron phân tán chống chạy đồng thời. Không đánh EXPIRED lần đã gửi URL cho VNPay chỉ vì URL quá hạn.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/cron/cron.service.ts:59 — runPaymentExpiration()`; `apps/api/src/modules/cron/cron.service.ts:95 — schedulePaymentExpirationCron()`; `apps/api/src/modules/cron/cron.service.ts:107 — scheduleJobs()`; `apps/api/src/modules/payment/payment.repository.ts:592 — expireStaleOnlinePayments()`; `apps/api/src/modules/order/order.service.ts:384 — autoCancelStaleUnpaidOnlineOrders()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Điều kiện}
 C -->|đủ| P[Xử lý]
 C -->|không| S[Bỏ qua hoặc trả lỗi]
 P --> D[(Dữ liệu)]
 P --> R[Phản hồi hoặc log]
```
