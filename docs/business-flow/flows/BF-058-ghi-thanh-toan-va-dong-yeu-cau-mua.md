# BF-058 · Ghi thanh toán và đóng yêu cầu mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên có thể ghi rằng quán đã trả tiền nhà cung cấp sau khi nhận đủ hàng. Số tiền được lấy từ giá trị hàng đã nhận trên phiếu. Đóng phiếu là thao tác riêng, nên phiếu đã đóng vẫn có thể chưa được đánh dấu đã trả [A–E].

## 1. Mục đích nghiệp vụ

Phân biệt ghi nhận khoản đã trả với kết thúc xử lý phiếu yêu cầu mua (PR). Lệnh ghi tiền chỉ cập nhật chứng từ, chưa có bằng chứng thực hiện chuyển khoản [C–E].

## 2. Actor và phân quyền

Hai API yêu cầu đăng nhập và vai trò ADMIN. Trên trang chi tiết, điều kiện hiện nút ghi đã trả xét !isStaff, trạng thái nhận và thanh toán. Chưa xác minh nút web gọi thao tác đóng [A–C].

## 3. Điều kiện thực hiện

Web hiện nút khi RECEIVED hoặc COMPLETED và paymentStatus là UNPAID, mặc định UNPAID nếu thiếu. Máy chủ ghi tiền khi RECEIVED hoặc COMPLETED, không thấy kiểm tra phải UNPAID. Đóng phiếu chỉ nhận RECEIVED, không thấy yêu cầu trước đó phải PAID [A,D].

## 4. Trigger

Ghi đã trả qua biểu mẫu xác nhận và POST /api/purchase-requests/:id/mark-paid. Đóng qua PATCH /api/purchase-requests/:id/complete. Chỉ xác nhận điểm vào API cho nhánh đóng [A–C].

## 5. Luồng chính

**Ghi đã trả.** Web gửi ghi chú đã cắt khoảng trắng nếu có. Dịch vụ đọc PR, kiểm tra trạng thái, lấy receivedAmount làm amountPaid, đặt PAID, thời điểm hiện tại và ghi chú. Web thay dữ liệu phiếu bằng phản hồi, xóa ghi chú và đóng hộp thoại [A–E].

## 6. Luồng thay thế

**Đóng phiếu.** Dịch vụ đọc PR, yêu cầu RECEIVED rồi chỉ ghi status = COMPLETED. Có thể ghi đã trả sau đóng. Nếu ghi tiền trước thì phiếu vẫn RECEIVED cho đến khi có thao tác đóng riêng [D–E].

## 7. Luồng ngoại lệ

Không tìm thấy phiếu trả 404. Ghi tiền khi chưa ở một trong hai trạng thái nhận hợp lệ trả 400. Đóng khi chưa RECEIVED hoặc gọi lại sau COMPLETED trả 400. Web báo lỗi khi ghi tiền thất bại [A,C–D].

## 8. Quy tắc nghiệp vụ và validation

paymentNote tùy chọn, cho phép null, tối đa 1.000 ký tự sau cắt khoảng trắng. Ghi chú trống được lưu null. Giá trị ghi trả là toàn bộ receivedAmount tại lần đọc. Không thấy nhập số tiền riêng, cộng dồn khoản trả từng phần hay lấy tổng từ hóa đơn đối chiếu [B–E].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseRequest theo ID. Cả hai nhánh dùng updateStatus và trả DTO có paymentStatus, paidAt, paymentNote, receivedAmount và amountPaid. Không thấy ghi PO, dòng nhận hàng, lô, tồn hoặc chứng từ thanh toán riêng trong hai hàm [C–E].

## 10. Trạng thái trước và sau

Ghi tiền giữ nguyên status và đặt paymentStatus = PAID. Đóng chuyển RECEIVED → COMPLETED, giữ nguyên paymentStatus. Model khai báo mặc định UNPAID, receivedAmount và amountPaid ban đầu bằng 0. Đây là hai trường trạng thái độc lập [D–E].

## 11. Transaction và rollback

Mỗi nhánh đọc rồi gọi một lệnh cập nhật theo ID. Chưa thấy giao dịch bao cả đọc, kiểm tra và ghi hoặc cơ chế đảo cả hai thao tác. Lỗi ở bước kiểm tra ngăn lệnh cập nhật của lần gọi đó [C–E].

## 12. Concurrency, retry và idempotency

Không thấy khóa yêu cầu, khóa dòng tường minh hoặc điều kiện trạng thái trong bộ lọc ghi. Nếu gọi lại markPaid khi trạng thái vẫn hợp lệ, hàm đặt lại paidAt, amountPaid và paymentNote, kể cả khi đã PAID. Gọi complete tuần tự lần hai bị chặn sau khi đọc trạng thái mới. Chưa xác minh kết quả hai yêu cầu đồng thời [D–E].

## 13. Kết quả nghiệp vụ

Cả hai API trả HTTP 200 kèm purchaseRequest khi thành công. Web hiển thị trạng thái tiền, ngày và ghi chú nếu có. Không dùng phản hồi này làm bằng chứng nhà cung cấp đã nhận tiền [A–C].

## 14. Quan hệ với nghiệp vụ khác

[BF-054](BF-054-nhan-hang-mua.md) cộng receivedAmount theo đợt và đặt RECEIVED khi đủ dòng. [BF-057](BF-057-doi-chieu-hoa-don-mua.md) trả NOT_GRANTED. Không thấy đọc MATCHED hoặc DISPUTED làm điều kiện của hai lệnh. Quy định mong đợi về thứ tự đối chiếu, thanh toán và đóng phiếu chưa được xác minh [D–F].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:391-408 — handleMarkPaid()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:472-474 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:838-851 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1157-1177 — LegacyAdminPurchaseRequestDetailPage()`
- [B] `apps/web/src/api/purchaseRequests.api.ts:147-150 — markPurchaseRequestPaid()`, `apps/api/src/index.ts:72-72 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:162-163 — router.post(), router.patch()`, `apps/api/src/modules/purchase/purchase.validator.ts:73-75 — markPurchaseRequestPaidSchema`
- [C] `apps/api/src/modules/purchase/purchase.controller.ts:78-79 — markPurchaseRequestPaid(), completePurchaseRequest()`, `apps/api/src/modules/purchase/purchase.service.ts:316-329 — ensureRequest(), ensureNotCompleted(), ensureStatus()`
- [D] `apps/api/src/modules/purchase/purchase.service.ts:816-834 — markPaid(), complete()`
- [E] `apps/api/src/modules/purchase/purchase.repository.ts:282-284 — updateStatus()`, `apps/api/src/modules/purchase/purchase.service.ts:254-290 — toDto()`, `packages/database/prisma/schema/purchase.prisma:38-42 — PurchaseRequest`
- [F] `apps/api/src/modules/purchase/purchase.repository.ts:671-701 — receive()`, `apps/api/src/modules/purchase/purchase-order.service.ts:1528-1536 — reconcileInvoice()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN chọn thao tác] --> B{Ghi tiền hay đóng}
B -->|Ghi tiền| C{RECEIVED hoặc COMPLETED}
B -->|Đóng| D{RECEIVED}
C -->|Không| E[Từ chối]
D -->|Không| E
C -->|Có| F[Đặt PAID và ghi toàn bộ giá trị đã nhận]
D -->|Có| G[Đặt COMPLETED và giữ trạng thái tiền]
F --> H[Trả phiếu cập nhật]
G --> H
```
