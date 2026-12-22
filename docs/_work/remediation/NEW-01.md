# Remediation Log — `NEW-01` (`BF-018`)

## 1. Thời điểm
- **Bắt đầu**: `2026-12-20T19:30+07:00`
- **Kết thúc**: `2026-12-20T19:32+07:00`

## 2. Mã lỗi & Flow ID
- **Issue ID**: `NEW-01`
- **Flow ID**: `BF-018` (`BR-PAY-05`)

## 3. Mô tả nghiệp vụ bị ảnh hưởng
Thực thi hoàn tiền trực tuyến qua provider (`executePaymentRefund`). Chỉ `ADMIN` được gọi; giao dịch `CASH` hoặc thiếu `providerTxnId` / `merchantRef` phải bị từ chối với HTTP `409`, không được đánh dấu `UNKNOWN` hoặc trả `502 REFUND_OUTCOME_UNKNOWN`.

## 4. Trạng thái trước khi đánh giá
- `payment-refund.service.ts:28-31` đặt guard `if (!payment.providerTxnId || !payment.merchantRef || payment.method === PaymentMethod.CASH)` bên trong khối `try/catch` của transport mạng.
- `payment-refund.repository.ts:99-101` (`beginDispatch`) đã có guard tương đương bên trong `$transaction` trước khi cập nhật `PROCESSING`.

## 5. Danh sách file đã đọc
- `apps/api/src/modules/payment/payment-refund.service.ts` (toàn bộ 73 dòng)
- `apps/api/src/modules/payment/payment-refund.repository.ts` (dòng 75–130)
- `apps/api/src/modules/payment/payment.controller.ts` (tìm qua caller scan)

## 6. Vị trí mã nguồn
- `apps/api/src/modules/payment/payment-refund.service.ts:25-43`
- `apps/api/src/modules/payment/payment-refund.repository.ts:79-118` (guard dòng `99-101`)
- `apps/api/src/modules/payment/payment.controller.ts:91` (caller duy nhất)

## 7. Nguyên nhân gốc
Guard kiểm tra tiền điều kiện nghiệp vụ (`CASH`/thiếu mã provider) bị lặp lại trong khối `try/catch` vốn dành cho lỗi transport mạng (`submitProviderRefund`).

## 8. Điều kiện phát sinh lỗi
Chỉ có thể phát sinh nếu `paymentRefundRepository.beginDispatch()` bị bypass, thay đổi hoặc mock trong test để trả về `payment` có `method === CASH` hoặc thiếu `providerTxnId`/`merchantRef`.

## 9. Các giả định và kết quả xác minh giả định
- Giả định: Có thể có caller khác gọi `executePaymentRefund` mà không qua `beginDispatch`.
  - **Kết quả xác minh**: **SAI**. Caller duy nhất trong toàn bộ `apps/api/src` là `payment.controller.ts:91`. `executePaymentRefund` luôn gọi `paymentRefundRepository.beginDispatch()` ở dòng `27` trước khi vào `try` ở dòng `28`.
- Giả định: `beginDispatch()` có thể trả payment `CASH` hoặc thiếu mã provider.
  - **Kết quả xác minh**: **SAI**. Dòng `99-101` của `payment-refund.repository.ts` kiểm tra nguyên tử trong `$transaction` sau `lockOrder(tx, payment.orderId)` và ném `HttpError(409, ...)` trước khi đổi trạng thái sang `PROCESSING` hoặc trả kết quả.

## 10. Các phương án đã xem xét
1. **KEEP**: Giữ nguyên mã nguồn vì `beginDispatch()` đã bảo vệ đầy đủ ở đường thực thi thật, không có rủi ro thực tế làm sai HTTP status.
2. **FIX (defense-in-depth)**: Chuyển dòng `29-31` ra trước `try` trong `payment-refund.service.ts`.

## 11. Phản biện (10 câu hỏi)
1. **Vấn đề có thực sự tồn tại trong mã nguồn hiện tại không?** Guard lặp vẫn nằm trong `try`, nhưng **không có đường thực thi production nào** đi tới nhánh ném 409 trong `try`.
2. **Nguyên nhân gốc?** Trùng guard giữa repository và service; bản sao ở service nằm sai vị trí trong `try`.
3. **Điều kiện phát sinh?** Chỉ khi `beginDispatch()` bị sửa đổi/bypass hoặc mock.
4. **Có thực sự cần sửa không?** **Không** theo tiêu chí FIX có điều kiện của FIX-1 (`chỉ sửa nếu tồn tại đường thực thi có thể làm sai HTTP status hoặc hành vi nghiệp vụ`).
5. **Hậu quả nếu không sửa?** Không có hậu quả trên production hiện tại vì `beginDispatch:99-101` chặn 409 trước `try`.
6. **Lớp bảo vệ đã tồn tại?** Có: `payment-refund.repository.ts:99-101` chạy trong `$transaction` với `lockOrder`.
7. **Tại sao chọn KEEP thay vì FIX?** Tuân thủ nguyên tắc FIX có điều kiện và giữ diff nhỏ nhất, tránh sửa file không có lỗi thực tế.
8. **Nếu giả định ban đầu không đúng?** Nếu sau này `beginDispatch` bị tách/bỏ guard thì mới phát sinh rủi ro 409→502.
9. **Ảnh hưởng nghiệp vụ khác?** Không (không sửa code).
10. **Phương án nhỏ hơn?** Không sửa mã nguồn (`KEEP`).

## 12. Lý do lựa chọn
**`KEEP`** — Đã xác minh trực tiếp mã nguồn và toàn bộ caller trong `apps/api/src`: `beginDispatch()` đã bảo vệ đầy đủ HTTP `409` trong transaction. Không tồn tại đường thực thi thật nào có thể làm sai HTTP status `409` → `502`.

## 13. Phạm vi sửa được phê duyệt
Không sửa file nào (`KEEP`).

## 14. Đoạn mã liên quan trước và sau khi sửa
Không thay đổi mã nguồn.

## 15. Các thay đổi thực tế
Không có thay đổi mã nguồn.

## 16. Ảnh hưởng nghiệp vụ liên quan
Không ảnh hưởng.

## 17. Lệnh kiểm chứng đã thực hiện
- `Get-ChildItem -Path apps\api\src -Recurse -Filter *.ts | Select-String -Pattern 'executePaymentRefund|beginDispatch'` (exit code `0`).

## 18. Kết quả thực tế và mong đợi
- **Mong đợi**: Xác định rõ có đường thực thi nào vượt qua `beginDispatch` không.
- **Thực tế**: Chỉ 1 caller (`payment.controller.ts:91`), `executePaymentRefund` luôn gọi `beginDispatch` trước `try`.
- **Trạng thái kiểm chứng**: `PASS_STATIC`.

## 19. Vấn đề còn tồn tại
Lưu ý defense-in-depth: nếu sau này viết unit test stub `beginDispatch` trả payment `CASH` hoặc thiếu mã provider, hoặc refactor bỏ guard ở `beginDispatch`, nên chuyển dòng `29-31` ra trước `try`.

## 20. Kết luận và trạng thái cuối cùng
**`KEEP`** (`PASS_STATIC`). Không sửa `apps/api/src/modules/payment/payment-refund.service.ts`.
