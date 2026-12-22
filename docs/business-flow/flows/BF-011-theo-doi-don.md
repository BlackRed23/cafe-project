# BF-011 · Theo dõi đơn của mình

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Người đã đăng nhập vào lịch sử để xem các đơn của mình, mới nhất trước. Mở một đơn sẽ thấy món, phí giao, tổng tiền và tình hình xử lý. Dòng báo đặt hàng thành công chưa chứng minh đã trả tiền, và nút thử lại vẫn phải qua bước kiểm tra của máy chủ. [A–F]

## 1. Mục đích, actor và trigger

Người dùng vào /my-orders từ trang khách, sau khi checkout hoặc từ trang kết quả thanh toán. Khi trang được mở, hiệu ứng tải danh sách theo tài khoản hiện tại. Mục tiêu là biết quán đang xử lý đến đâu và có cần tiếp tục thanh toán hay không. [A,B]

## 2. Điều kiện thực hiện

ProtectedRoute đợi xác thực, chuyển người chưa đăng nhập sang /login. GET /api/orders/me yêu cầu đăng nhập. Controller dùng req.user.id, không nhận mã khách từ bộ lọc giao diện. Không có yêu cầu phải có đơn trước khi mở trang. [A,C]

## 3. Các bước xử lý

1. fetchOrders() gọi ordersApi.getMyOrders(). listMyOrders() chuyển ID tài khoản cho getMyOrders(), sau đó findByUser() lọc Order.userId và sắp xếp createdAt giảm dần. [B–D]
2. Service chuyển từng đơn thành dữ liệu hiển thị với includeCost bằng false. Controller trả HTTP 200 kèm orders. Client chuẩn hóa từng đơn, sắp xếp lại theo thời gian tạo và lưu trong trạng thái trang. [B–D]
3. Người dùng mở hoặc thu gọn một đơn bằng toggleExpand(). Nội dung lấy từ danh sách đã tải, không cần gọi GET /api/orders/:id cho thao tác mở rộng này. Màn hình dùng dữ liệu giao, dòng món, phí và tổng tiền. [B,E]
4. Nếu đủ điều kiện hiển thị, khách chọn thanh toán lại. Web gọi [BF-015](BF-015-thanh-toan-truc-tuyen.md), không gửi lại yêu cầu tạo đơn. [B,E,F]

## 4. Quy tắc và phân quyền

| Dấu hiệu | Ý nghĩa khi đọc lịch sử |
|---|---|
| Order.status | Tiến độ phục vụ. Web đặt nhãn trạng thái đơn riêng. [D,E] |
| Order.paymentStatus | Tình trạng thu ở cấp đơn. Web ưu tiên giá trị này. Khi thiếu, dùng trạng thái giao dịch nếu thuộc tập được chấp nhận, nếu không dùng PENDING. Khi cả hai trạng thái đơn và thu đều PENDING, giao diện ẩn nhãn thu riêng. [B,E] |
| Payment.status | Kết quả của một lần giao dịch. orderInclude xếp các lần theo attemptNo rồi createdAt giảm dần, DTO chọn lần đầu trong danh sách đó. Nhánh thông báo thất bại có thể làm lần này FAILED trong khi đơn vẫn chờ thu. [D,F] |
| success=true | Tham số điều khiển thông báo đặt đơn thành công, không phải cờ đã thanh toán. [B,E] |

Web cho thử lại khi phương thức VNPAY, Order.paymentStatus còn PENDING và Order.status khác CANCELLED. Không có điều kiện yêu cầu đơn phải chưa COMPLETED trong phép kiểm tra nút này. API tạo URL còn kiểm tra giao dịch khác đã thu hoặc chưa đối soát. [E,F]

## 5. Dữ liệu và kết quả

- Đọc Order và các quan hệ User, OrderItem, Product, Recipe, OrderItemTopping, Topping, OrderOperation, Payment. Danh sách món chính bỏ dòng VOIDED, đã bị thay hoặc thuộc lần làm lại REMAKE. Không đồng nhất danh sách món chính với toàn bộ lịch sử dòng. [D]
- GET không ghi đơn, tồn hoặc thanh toán. Web giữ danh sách và mã đơn đang mở trong trạng thái trang. Tiền hàng hiển thị từ tổng đơn trừ phí giao, không tính lại chính sách vận chuyển ở đây. [B–E]
- [BF-010](BF-010-dat-don-ban.md) tạo đơn theo tài khoản khách. [BF-079](BF-079-lap-don-tai-quan.md) dùng tài khoản nhân sự tạo đơn, nên trùng số điện thoại người nhận chưa đủ để đơn xuất hiện trong lịch sử tài khoản khách. [BF-080](BF-079-lap-don-tai-quan.md#bf-080) tìm theo mã yêu cầu, không phải đường truy vấn của trang này. [C,D,G]
- [BF-012](BF-012-xu-ly-don.md) và [BF-014](BF-014-ghi-nhan-thanh-toan.md) thay đổi các trạng thái mà trang đọc khi tải lại. Sau [BF-083](BF-012-xu-ly-don.md#bf-083), đơn có thể là CANCELLED nhưng đã thu PAID. Không suy ra đã hoàn tiền từ nhãn hủy. [E,F,G]

## 6. Ngoại lệ quan trọng

Khi không có đơn, trang hiển thị lịch sử trống. Nếu tải lỗi, người dùng có thể tải lại trang. Nếu xin liên kết VNPay bị từ chối, web báo lỗi và kết thúc trạng thái đang thử lại. Không thấy cơ chế tự thăm dò định kỳ trong hiệu ứng tải danh sách đã xét, khác trang kết quả VNPay. [B,E,F]

## 7. Bằng chứng mã nguồn

- **A** `apps/web/src/routes/AppRoutes.tsx:104-110 — AppRoutes()`, `apps/web/src/routes/ProtectedRoute.tsx:13-21 — ProtectedRoute()`, `apps/web/src/pages/CheckoutPage.tsx:255-276 — handleSubmit()`, `apps/web/src/pages/PaymentResultPage.tsx:257-260 — PaymentResultPage()`.
- **B** `apps/web/src/pages/MyOrdersPage.tsx:30-90 — MyOrdersPage(), fetchOrders(), toggleExpand(), handleRetryOnlinePayment()`, `apps/web/src/api/orders.api.ts:65-93 — orderList(), normalizeOrder()`, `apps/web/src/api/orders.api.ts:186-189 — getMyOrders()`.
- **C** `apps/api/src/modules/order/order.route.ts:23-23 — router.get()`, `apps/api/src/modules/order/order.controller.ts:36-40 — listMyOrders()`, `apps/api/src/modules/order/order.service.ts:275-277 — getMyOrders()`.
- **D** `apps/api/src/modules/order/order.repository.ts:54-69 — orderInclude`, `apps/api/src/modules/order/order.repository.ts:564-566 — findByUser()`, `apps/api/src/modules/order/order.service.ts:48-145 — toOrderDto()`.
- **E** `apps/web/src/pages/MyOrdersPage.tsx:92-164 — MyOrdersPage()`, `apps/web/src/pages/MyOrdersPage.tsx:220-242 — MyOrdersPage()`, `apps/web/src/pages/MyOrdersPage.tsx:275-377 — MyOrdersPage()`.
- **F** `apps/api/src/modules/payment/payment.repository.ts:95-138 — createAttemptSupersedingActive()`, `apps/api/src/modules/payment/payment.repository.ts:351-382 — applySuccessfulWebhookTx()`, `apps/api/src/modules/payment/payment.repository.ts:432-469 — applyFailedWebhookTx()`, `apps/web/src/pages/PaymentResultPage.tsx:63-100 — poll()`.
- **G** `apps/api/src/modules/order/order.controller.ts:21-24 — storeOrder()`, `apps/api/src/modules/order/order.repository.ts:705-718 — create()`, `apps/api/src/modules/order/order.controller.ts:48-55 — findOrderByRequest()`, `apps/api/src/modules/order/order.repository.ts:899-914 — confirmManualPayment()`, `apps/api/src/modules/order/order.repository.ts:1021-1045 — updateStatus()`.
