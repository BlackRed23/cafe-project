# BF-014 · Ghi nhận thanh toán tại quán

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên hoặc quản trị viên mở đơn tiền mặt và xác nhận đã nhận tiền. Hệ thống đánh dấu đã thu trên đơn và giao dịch, đồng thời lưu người xác nhận. Đơn đã hủy hoặc đã thu không được xác nhận lần nữa, còn việc hoàn tất phục vụ là một bước riêng. [A–E]

## 1. Mục đích nghiệp vụ

Ghi nhận số tiền quán đã nhận cho một đơn có sẵn. Lệnh xác nhận nhận mã đơn và ghi chú tùy chọn, không nhận số tiền khách đưa, tiền thừa hay khoản thu từng phần. [B,D]

## 2. Actor và phân quyền

STAFF và ADMIN được gọi POST /api/orders/:id/confirm-payment và PATCH /api/payments/:id/status. Cả hai kiểm tra đăng nhập và vai trò trước validation. Thiếu danh tính bị chặn 401, sai vai trò bị chặn 403. Quyền yêu cầu hoàn qua trạng thái REFUNDED còn bị giới hạn riêng cho ADMIN. [B,F]

## 3. Điều kiện thực hiện

- Giao diện chỉ hiện nút khi đúng vai trò, đơn chưa CANCELLED, Order.paymentStatus là PENDING và Order.paymentMethod là CASH. Nút bị vô hiệu khi đang xử lý hoặc dữ liệu đã cũ. [A]
- Lệnh xác nhận trên máy chủ tìm đơn, loại đơn hủy, đơn đã PAID hoặc có bất kỳ Payment nào PAID. Phương thức được xét từ giao dịch mới nhất, rồi phương thức của đơn, cuối cùng mặc định CASH. Trong đường xác nhận này, phương thức khác CASH chưa thu bị từ chối. Không thấy điều kiện máy chủ buộc Order.paymentStatus phải đúng PENDING như điều kiện hiển thị. [C,D]

## 4. Trigger

Từ /admin/orders/:id, nhân sự chọn “Xác nhận đã nhận tiền”, rồi xác nhận hành động. perform() gọi ordersApi.confirmPayment(order.id) không truyền ghi chú. Client có hỗ trợ gửi note. [A,B]

## 5. Luồng chính

1. Router kiểm tra quyền, kiểm tra note nếu có, sau đó confirmOrderPaymentHandler() chuyển ID đơn, người thao tác và dữ liệu cho confirmOrderPayment(). [B,C]
2. Service kiểm tra điều kiện mục 3. Repository bắt đầu giao dịch, cập nhật có điều kiện để đặt Order.paymentStatus thành PAID và ghi paidAt. [C,D]
3. Tìm giao dịch có attemptNo lớn nhất, ưu tiên createdAt mới nhất nếu cùng số lần. Chuyển giao dịch sang PAID, giữ paidAt cũ nếu có, xóa mã và mô tả thất bại. Thêm lịch sử gồm người thực hiện, trạng thái cũ và mới, thời điểm và ghi chú. [D]
4. Đọc lại đơn trong giao dịch. Sau khi ghi thành công, service yêu cầu ghi nhật ký PAYMENT_CONFIRMED_MANUAL. Controller trả HTTP 200 kèm order, web dùng dữ liệu trả về để cập nhật màn hình. [A–D]

## 6. Luồng thay thế

| Điểm vào | Khác biệt cần giữ |
|---|---|
| POST xác nhận, chưa có Payment | Tạo lần 1 có merchantRef ghép từ ID đơn và hậu tố _1, số tiền lấy từ Order.totalAmount, phương thức của đơn hoặc CASH, trạng thái PAID và lịch sử thủ công. [D] |
| PATCH /api/payments/:id/status | Dùng **ID giao dịch**, không phải ID đơn. patchPaymentStatus() gọi updatePaymentStatus(), kiểm tra chuyển trạng thái, ghi theo giao dịch và trả 200 kèm payment. Chưa xác định nút gọi PATCH này trên trang chi tiết đã xét. [F,G] |
| PATCH /api/orders/:id/status kèm paymentStatus | Có thể giữ nguyên trạng thái đơn khi kèm yêu cầu PAID hoặc thực hiện cùng một bước hợp lệ. Không được dùng để chuyển từ chưa thu sang đã thu khi hủy. Giao diện perform() tách lệnh trạng thái khỏi nút nhận tiền. Xem [BF-012](BF-012-xu-ly-don.md). [A,E] |

## 7. Luồng ngoại lệ

Không tìm thấy đơn hoặc giao dịch trả 404. Xác nhận đơn hủy, đã thu, chờ cổng thanh toán hoặc không cập nhật được đúng một đơn trả 409. Trang quản trị đánh dấu dữ liệu cũ khi gặp 409. Lỗi gửi nhật ký sau khi thu được bắt riêng, không đảo khoản đã ghi. [A,C,D,F]

## 8. Quy tắc nghiệp vụ và validation

- POST chỉ có note dạng chuỗi tùy chọn, được cắt khoảng trắng. Khi sửa giao dịch đã có, lệnh này không thay số tiền. [B,D]
- Với PATCH giao dịch, SUCCESS được chuẩn hóa thành PAID. Từ INITIATED hoặc PENDING chỉ cho PAID, FAILED hoặc CANCELLED. Đích PAID yêu cầu CASH. Danh sách giá trị trong schema rộng hơn các bước chuyển thực sự được phép. [F]
- Từ PAID sang REFUNDED đi qua kiểm tra ADMIN và markPaymentRefunded(), không dùng updateStatus() thông thường. Điều kiện ghi hoàn thủ công gồm giao dịch CASH đã PAID có REFUND_REQUIRED. Đây là ranh giới với BF-018, chưa xác minh toàn bộ nghiệp vụ hoàn. [F,G]

## 9. Dữ liệu đọc và ghi

| Dữ liệu | Tác động |
|---|---|
| Order | Đọc trạng thái đơn và thanh toán. POST ghi paymentStatus và paidAt, không cập nhật tiến độ phục vụ, tổng tiền hay tồn kho trong lệnh này. [D] |
| Payment | Đọc các lần thu. POST cập nhật lần mới nhất hoặc tạo mới. PATCH chọn đúng ID. Lịch sử thủ công nằm trong responsePayload.manualUpdates. [C,D,G] |
| Nhật ký | Nhánh POST chuyển thông tin xác nhận sang dịch vụ agent sau giao dịch. Chưa xác nhận agent nhận thành công. [C] |

## 10. Trạng thái trước và sau

| Khía cạnh | Trước | Sau |
|---|---|---|
| Order.status qua POST | Đơn chưa hủy, có thể đã COMPLETED | Giữ nguyên. Xác nhận thu không tự hoàn tất đơn. [C–E] |
| Order.paymentStatus qua POST | UI yêu cầu PENDING | PAID, có thời điểm thu. [A,D] |
| Payment.status qua POST | Chưa có hoặc lần mới nhất chưa PAID, không có lần nào PAID | PAID. [C,D] |
| PATCH giao dịch thất bại hoặc bị hủy | INITIATED hoặc PENDING | Payment thành FAILED hoặc CANCELLED. Đồng bộ Order.paymentStatus thành FAILED trừ khi có giao dịch khác PAID. Không hủy Order.status. [F,G] |

## 11. Transaction và rollback

POST ghi Order, Payment và đọc lại đơn trong một transaction. Nếu cập nhật không trúng đúng một đơn hoặc ghi giao dịch thất bại, lần xác nhận không commit. PATCH có transaction riêng, khóa đơn, đọc lại giao dịch, cập nhật và đồng bộ khoản thu khi phù hợp. Không có giao dịch chung với nhật ký agent. [C,D,G]

## 12. Concurrency, retry và idempotency

POST kiểm tra lại tại lệnh ghi theo ID, trạng thái đơn khác CANCELLED và thanh toán khác PAID. Không dùng expectedVersion hoặc requestId của bước tạo đơn. Nếu lần đầu đã thành công, gửi lại thường gặp 409 thay vì trả lại kết quả cũ như BF-080. PATCH khóa Order bằng FOR UPDATE, chỉ chấp nhận giao dịch còn INITIATED hoặc PENDING, kiểm tra lại đơn chưa hủy và chưa PAID khi ghi thu. Đây là các điều kiện tĩnh, chưa thử hai yêu cầu đồng thời. [B–D,G]

## 13. Kết quả nghiệp vụ

Quán thấy đã thu và có lịch sử thao tác. Mã nguồn không xác minh việc trao tiền ngoài đời. Nếu hủy sau khi đã thu, [BF-083](BF-012-xu-ly-don.md#bf-083) đánh dấu khoản cần hoàn theo từng đường hủy. [A,D,H]

## 14. Quan hệ với nghiệp vụ khác

[BF-010](BF-010-dat-don-ban.md) và [BF-079](BF-079-lap-don-tai-quan.md) tạo đơn và khoản thu ban đầu. [BF-080](BF-079-lap-don-tai-quan.md#bf-080) tìm lại đơn, không xác nhận khách đã trả. BF-012 kiểm tra hoàn tất theo tình trạng món, còn BF-014 ghi nhận tiền. [BF-015](BF-015-thanh-toan-truc-tuyen.md) dựa vào cổng cho VNPay. [BF-011](BF-011-theo-doi-don.md) đọc kết quả trên đơn. [C–H]

## 15. Bằng chứng mã nguồn

- **A** `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:74-109 — perform()`, `apps/web/src/pages/admin/AdminOrderDetailPage.tsx:122-141 — SalesDetailContent()` và dòng 402–414 — setAction(), `apps/web/src/api/orders.api.ts:207-212 — confirmPayment()`.
- **B** `apps/api/src/modules/auth/auth.middleware.ts:28-74 — createAuthMiddleware(), roleMiddleware()`, `apps/api/src/modules/order/order.route.ts:51-57 — router.post()`, `apps/api/src/modules/order/order.validator.ts:52-54 — confirmPaymentSchema`, `apps/api/src/modules/order/order.controller.ts:72-76 — confirmOrderPaymentHandler()`.
- **C** `apps/api/src/modules/order/order.service.ts:162-189 — ensureOrderExists(), assertCanManuallyMarkPaid()`, `apps/api/src/modules/order/order.service.ts:293-325 — confirmOrderPayment()`, `apps/api/src/modules/payment/payment.service.ts:35-37 — MANUAL_CONFIRMABLE_METHODS`.
- **D** `apps/api/src/modules/order/order.repository.ts:54-69 — orderInclude`, `apps/api/src/modules/order/order.repository.ts:894-967 — confirmManualPayment()`, `apps/api/src/modules/payment/payment.repository.ts:32-46 — appendManualPaymentAudit()`.
- **E** `apps/api/src/modules/order/order.service.ts:191-206 — assertTransition()`, `apps/api/src/modules/order/order.service.ts:327-346 — updateOrderStatus()`, `apps/api/src/modules/order/order.repository.ts:1021-1096 — updateStatus()`.
- **F** `apps/api/src/modules/payment/payment.route.ts:48-54 — router.patch()`, `apps/api/src/modules/payment/payment.validator.ts:3-16 — paymentStatusSchema`, `apps/api/src/modules/payment/payment.controller.ts:44-48 — patchPaymentStatus()`, `apps/api/src/modules/payment/payment.service.ts:74-141 — normalizeStatus(), ensurePayment(), assertManualPaymentTransition()`, `apps/api/src/modules/payment/payment.service.ts:150-191 — updatePaymentStatus(), markPaymentRefunded()`.
- **G** `apps/api/src/modules/payment/payment.repository.ts:48-61 — mapTransactionToOrderPaymentStatus()`, `apps/api/src/modules/payment/payment.repository.ts:471-544 — updateStatus()`, `apps/api/src/modules/payment/payment.repository.ts:546-561 — markRefunded()`.
- **H** `apps/api/src/modules/order/order.repository.ts:1100-1128 — updateStatus()`, `apps/api/src/modules/order/order-operations.ts:125-129 — approveOrderOperation()`.

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
 A[Nhân sự có quyền] --> B{Lệnh thực hiện}
 B -->|Xác nhận trên đơn| C{Đơn còn hợp lệ và chưa thu tiền mặt?}
 C -->|Không| X[Từ chối hoặc yêu cầu tải lại]
 C -->|Có| D{Ghi được đúng một đơn?}
 D -->|Không| X
 D -->|Có| E[Cập nhật hoặc tạo giao dịch PAID]
 E --> F[Commit và gửi nhật ký]
 F --> G[Trả đơn, giữ nguyên tiến độ]
 B -->|Sửa giao dịch| H{Chuyển hợp lệ?}
 H -->|Không| X
 H -->|Hoàn tiền| I[Kiểm tra riêng BF-018]
 H -->|Thu hoặc báo thất bại hay hủy| J[Khóa và kiểm tra lại]
 J -->|Hợp lệ| K[Ghi giao dịch, đồng bộ đơn nếu phù hợp]
 J -->|Xung đột| X
```
