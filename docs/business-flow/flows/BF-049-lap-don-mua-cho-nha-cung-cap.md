# BF-049 · Lập đơn mua cho nhà cung cấp

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên xem lại hàng cần mua, quy cách và tiền dự kiến rồi lập đơn cho nhà cung cấp. Có thể lập từ một phiếu hoặc gom nhiều phiếu đã duyệt cùng đối tác qua API. Đơn vừa lập chưa được gửi đi và chưa làm tăng tồn kho [A–D,H–L].

## 1. Mục đích nghiệp vụ

Chuyển lượng còn cần mua trên phiếu đã duyệt thành dòng đặt hàng theo đơn vị của nhà cung cấp. Phân biệt số đơn vị kho với số kiện mua để đọc đúng lượng và giá cam kết [E–K].

## 2. Actor và phân quyền

ADMIN xem trước, tạo, gom và xem chi tiết. GET /api/purchase-orders còn cho STAFF xem ID, mã, trạng thái và ngày tạo của CONFIRMED, PARTIALLY_RECEIVED, RECEIVED, COMPLETED. ADMIN nhận thêm thông tin đối tác, dòng, hóa đơn và số chứng từ liên quan. Khi mở đơn, web dùng getOrder cho ADMIN và ngữ cảnh nhận hàng cho STAFF [B–C,M].

## 3. Điều kiện thực hiện

Cả hai nhánh cần APPROVED có người và thời điểm duyệt, có nhà cung cấp, có dòng xác định được hàng và lượng còn lại dương. Dùng điều kiện đối tác và nguyên liệu của [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) mục 2. Lệnh tạo dùng UUID, tiền VND [C–E,I–J].

## 4. Trigger

Từ chi tiết phiếu, web đối chiếu PO theo purchaseRequestId, gọi GET /api/purchase-requests/:id/po-readiness, hiển thị dự toán và yêu cầu xác nhận. POST /api/purchase-orders tạo từ một phiếu. POST /api/purchase-orders/consolidate nhận 2–50 ID khác nhau và lý do tùy chọn. Đã xác minh đường API gom, chưa xác minh nút web gọi đường này [A–D,H–I].

## 5. Luồng chính

1. checkCreate đọc phiếu và chuẩn bị dòng trong giao dịch RepeatableRead. Trả nhà cung cấp, dòng, tổng và previewHash tính từ ID phiếu, thời điểm duyệt, nhà cung cấp, tiền tệ, dòng đã sắp xếp và tổng [G–H].

2. Web cần kiểm tra đơn xong, không có đơn hiện hành, không chờ xóa, có bản xem trước hợp lệ và xác nhận. Trước khi gửi, web đọc lại trạng thái và nhà cung cấp. API khóa phiếu, xét duyệt, tra lần xử lý trước và tính lại dòng [A,H].

3. Ghi đơn, các dòng và sự kiện CREATED. Trả chi tiết, web hiển thị mã và đường dẫn mở đơn [A,H,L].

## 6. Luồng thay thế

Gom sau duyệt kiểm tra tất cả phiếu cùng nhà cung cấp, không có liên kết PO trước đó qua đầu phiếu, dòng hay danh sách nguồn trong sự kiện CONSOLIDATED_CREATED. Nhóm theo nguyên liệu hoặc kho với productId dự phòng. Giá phải dương và khớp giữa các dòng trùng. Cộng lượng còn cần. Nguyên liệu lấy số lớn hơn giữa tổng và mức tối thiểu. Hàng đóng gói lấy số lớn hơn giữa tổng và mức tối thiểu, làm tròn lên bội số quy cách rồi chia hệ số để ra số kiện. Giá kiện bằng giá nguồn nhân hệ số [I–K].

## 7. Luồng ngoại lệ

Không tìm thấy phiếu trả 404. ID gom trùng trả 400. Sai phê duyệt, thiếu lượng, xung đột giá, sai quy cách hay đơn đã tồn tại theo điều kiện từng nhánh trả 409. Khi lập riêng, web gửi previewHash cho cả hai loại hàng. Máy chủ bắt buộc mã này nếu có hàng đóng gói và từ chối mọi mã đã gửi không còn khớp [A,D–J].

## 8. Quy tắc nghiệp vụ và validation

Lập riêng dùng lượng yêu cầu trừ lượng đã nhận. Nguyên liệu đặt đúng lượng còn lại theo đơn vị mua, lấy giá phiếu hoặc 0 khi thiếu. Với dòng nguyên liệu đã gộp có aggregationUnit, kiểm tra thêm mức tối thiểu và giá hiện tại. Các dòng có aggregationUnit phải giữ nguyên đơn vị và hệ số [E,G].

Hàng đóng gói cần kho đúng sản phẩm đang bán, không theo công thức, không xóa hoặc chờ xóa, liên kết nhà cung cấp và đơn vị đích đúng. Hệ số nguyên dương hợp lệ, kiểm tra quy đổi chuẩn khi áp dụng. Lượng phải đạt mức tối thiểu và chia hết hệ số. Giá dương khớp liên kết. Số kiện = lượng còn lại chia hệ số, giá kiện = giá phiếu nhân hệ số, không vượt 9.999.999.999,99. Nhánh gom dùng phép làm tròn ở mục 6, không thấy đối chiếu previewHash tại đó [F,I–K].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseRequest, dòng nguồn, nhà cung cấp, liên kết giá, hàng và PO cũ. Ghi PurchaseOrder mã PO-UUID, người tạo, thông tin nhà cung cấp, email nhận, tiền tệ và PurchaseOrderItem. Khi gom, đầu đơn trỏ requests[0], mỗi dòng trỏ một dòng nguồn đại diện. Danh sách đầy đủ ID phiếu và dòng nguồn nằm trong chi tiết sự kiện CONSOLIDATED_CREATED [H–L].

## 10. Trạng thái trước và sau

Đơn mới mặc định CREATED theo schema. CONSOLIDATED_CREATED là loại sự kiện. Hai đường tạo không cập nhật trạng thái phiếu nguồn hay số lượng tồn trong các khối ghi đã truy vết [H,K–L].

## 11. Transaction và rollback

Xem trước là lần đọc riêng. Mỗi lệnh tạo dùng giao dịch giới hạn 20 giây, ghi đơn, dòng và sự kiện cùng nhau. Lỗi trước commit hủy nhóm ghi. Lập riêng khóa một phiếu, gom khóa lần lượt theo ID đã sắp xếp [D,H–L].

## 12. Concurrency, retry và idempotency

Web khóa gửi, giữ mã cũ khi chưa rõ kết quả. Máy chủ tra requestId duy nhất của sự kiện, đối chiếu loại, người và mã băm nội dung. Khớp trả lại chi tiết, khác trả 409. Lập riêng tra sau khóa và xét duyệt, gom tra trước khóa. Lập riêng chỉ kiểm tra PO trực tiếp theo purchaseRequestId ngoài REJECTED, CANCELLED. Nhánh gom kiểm tra rộng hơn như mục 6. Chưa xác minh kết quả khi lập riêng từ nguồn phụ sau gom [A,D–E,H–L].

## 13. Kết quả nghiệp vụ

POST trả 201 với order, replayed và thêm sourcePurchaseRequestIds khi gom. GET danh sách hoặc chi tiết trả 200. Tạo đơn và gửi email có đường vào riêng [C,H,K,M].

## 14. Quan hệ với nghiệp vụ khác

[BF-048](BF-048-xet-duyet-yeu-cau-mua.md) cung cấp quyết định duyệt. [BF-047](BF-047-gop-nhu-cau-mua.md) gom trước duyệt và lưu quy cách. BF-046 có nhánh chọn lại đối tác sau từ chối hoặc hủy. Không thấy yêu cầu đọc phiên BF-039 trực tiếp trong hai lệnh tạo PO [D–K].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:142-160 — fetchPR()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:229-290 — checkApprovedSupplier(), createPurchaseOrder()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:670-736 — LegacyAdminPurchaseRequestDetailPage()`
- [B] `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:174-190 — refreshOrders(), loadOrder()`, `apps/web/src/api/purchasing.api.ts:7-8 — listOrders(), getOrder()`, `apps/web/src/api/purchasing.api.ts:15-18 — checkCreateOrder(), createOrder()`
- [C] `apps/api/src/index.ts:72-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-44 — requireRole(), purchaseOrderRoutes.post(), purchaseOrderRoutes.get()`, `apps/api/src/modules/purchase/purchase.route.ts:153-155 — checkCreate()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:3-11 — poCreateSchema`, `apps/api/src/modules/purchase/purchase-order.validator.ts:119-124 — poConsolidateSchema`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:20-26 — onlyAdmin(), lockRequest()`, `apps/api/src/modules/purchase/purchase-order.service.ts:242-271 — eligibleSupplier(), requireApprovedDemand()`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:274-299 — prepareOrder()`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:302-350 — prepareOrder()`
- [G] `apps/api/src/modules/purchase/purchase-order.service.ts:351-368 — prepareOrder()`
- [H] `apps/api/src/modules/purchase/purchase-order.service.ts:690-733 — checkCreate(), create()`
- [I] `apps/api/src/modules/purchase/purchase-order.service.ts:736-786 — consolidateApprovedRequestsToOrder()`
- [J] `apps/api/src/modules/purchase/purchase-order.service.ts:788-858 — consolidateApprovedRequestsToOrder()`
- [K] `apps/api/src/modules/purchase/purchase-order.service.ts:860-936 — consolidateApprovedRequestsToOrder()`
- [L] `apps/api/src/modules/purchase/purchase-order.service.ts:228-240 — event()`, `packages/database/prisma/schema/purchase.prisma:162-172 — PurchaseOrder`, `packages/database/prisma/schema/purchase.prisma:211-218 — PurchaseOrderItem, PurchaseOrderEvent`
- [M] `apps/api/src/modules/purchase/purchase-order.service.ts:519-543 — list(), get()`, `apps/api/src/modules/purchase/purchase-order.service.ts:45-48 — detail()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Phiếu đã duyệt] --> B{Số phiếu}
B -->|Một| C[Xem trước và xác nhận trên web]
C --> D[Khóa phiếu và kiểm tra lại]
B -->|Nhiều| E[API gom cùng nhà cung cấp]
E --> F[Khóa nguồn mới, kiểm tra liên kết và cộng lượng]
D -->|Lần mới hợp lệ| G[Ghi đơn và sự kiện CREATED]
F -->|Đủ điều kiện| H[Ghi đơn và sự kiện CONSOLIDATED_CREATED]
D -->|Mã đã xử lý khớp| I[Trả đơn cũ]
E -->|Mã đã xử lý khớp| I
G --> J[Commit và trả đơn ở trạng thái CREATED]
H --> J
```
