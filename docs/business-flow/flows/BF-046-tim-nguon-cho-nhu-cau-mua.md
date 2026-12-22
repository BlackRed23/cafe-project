# BF-046 · Tìm nguồn cho nhu cầu mua

CORE · IMPORTANT · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi chưa có nơi cung cấp phù hợp, quản trị viên lưu nhu cầu để xử lý sau. Khi tìm được nhà cung cấp, người quản lý gắn họ vào phiếu và hệ thống tính lại tiền. Nếu đơn mua trước đã bị từ chối hoặc hủy, việc đổi nhà cung cấp còn phụ thuộc vào giá đã duyệt [A–H].

## 1. Mục đích, actor và trigger

Giữ nhu cầu chưa có nguồn và chọn đối tác cho phiếu mua. Từ trang yêu cầu mua, ADMIN kiểm tra nguồn hoặc lưu chờ. Tại chi tiết, ADMIN chọn bổ sung hoặc thay thế, nhập lý do và xác nhận. API dùng chung quyền với [BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) mục 2. Web còn có nhánh STAFF đề nghị mua, nhưng API giữ phiếu giới hạn ADMIN [A–C].

## 2. Điều kiện thực hiện

GET /api/purchase-requests/ingredients/:ingredientId/eligible-suppliers xét nguyên liệu hoạt động, chưa xóa, nhà cung cấp ACTIVE chưa xóa, liên kết có hệ số dương và đích đúng đơn vị gốc. Trả READY hoặc NEEDS_SUPPLIER. Bộ chọn ở trang chi tiết chỉ nhận các dòng nguyên liệu, lấy giao nhà cung cấp của mọi dòng và loại nhà cung cấp hiện tại [B–D].

## 3. Các bước xử lý

1. POST /sourcing-holds dưới đường gốc yêu cầu mua. Kiểm tra lại nguồn, nếu chưa có thì lưu một dòng với lượng nguyên dương, lý do và UUID. Nếu đã có nguồn hợp lệ, trả 409 để đi theo BF-045 [A,C,E].

2. POST /:id/assign-supplier. Khóa phiếu, kiểm tra điều kiện, kiểm tra lại nhà cung cấp và quy cách từng dòng, tính giá, cập nhật phiếu trong một giao dịch [D,F–G].

3. Đường thay thế POST /:id/select-supplier xét phiếu APPROVED và đơn mua mới nhất theo ngày tạo phải REJECTED hoặc CANCELLED. Chỉ hỗ trợ dòng nguyên liệu, giá mới làm tròn 2 số phải bằng giá dòng đã duyệt [H].

## 4. Quy tắc và phân quyền

Gán lần đầu hoặc xác nhận chỉ cho PENDING có lý do NO_ELIGIBLE_SUPPLIER, PRELIMINARY_NO_CONSUMPTION_HISTORY hoặc PRELIMINARY_SUPPLY_VERIFICATION_REQUIRED. Web chi tiết hiện lựa chọn gán khi đang chờ, lý do đầu tiên và chưa có nhà cung cấp. Nhánh đổi yêu cầu đã kiểm tra đơn, không có createdPo và đơn gần nhất đã hủy hoặc bị từ chối. Cả hai còn yêu cầu ADMIN và !isPendingDelete [B,F].

Nguyên liệu dùng giá gốc nhân hệ số quy đổi, làm tròn 2 số. Riêng API gán còn xử lý hàng đóng gói đang bán, không chờ xóa, khớp kho và liên kết SupplierProduct. Cần đơn vị mua, đích đúng đơn vị kho, hệ số nguyên dương hợp lệ, quy đổi chuẩn khi áp dụng, mức tối thiểu nguyên dương và giá dương. Lượng nâng lên bội số hệ số đủ mức tối thiểu, dùng giá liên kết [D,F–G].

## 5. Dữ liệu và kết quả

Giữ trả 201, tạo PurchaseRequest mã PR-HOLD-UUID ở PENDING, chưa có nhà cung cấp, lý do NO_ELIGIBLE_SUPPLIER, dòng chưa có giá. Gán trả 200, giữ PENDING, xóa lý do chờ, lưu người, thời điểm, mã gán và tổng giá × lượng các dòng. Đổi trả 200, giữ APPROVED, cập nhật nhà cung cấp và ghi PurchaseOrderEvent SUPPLIER_RESELECT trên đơn cũ kèm nhà cung cấp cũ, mới và lý do. Các lệnh này chưa tạo đơn mua mới [C,E–H].

## 6. Ngoại lệ quan trọng

Không tìm thấy nguyên liệu khi giữ hoặc phiếu khi khóa trả 404. Sai điều kiện, liên kết thiếu, giá thay thế khác hoặc đổi sau duyệt có hàng đóng gói trả 409. Lỗi trong giao dịch hủy các ghi cùng lần [D–H].

Giữ khóa theo nguyên liệu, tra demandSourceKey hoặc supplier-hold:UUID, so người và mã băm. Gán khóa phiếu, so UUID và mã băm đã lưu. Đổi khóa phiếu rồi kiểm tra sự kiện theo UUID, đơn, loại, người và mã băm sau bước xét trạng thái. Khớp trả replayed, xung đột trả 409. Các nguồn khác nhau không được tự gộp trong bước giữ [D–H].

## 7. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:72-75 — AdminPurchaseRequestsPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:177-206 — handleSubmit()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:475-481 — AdminPurchaseRequestsPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:553-558 — eligibleSuppliers()`
- [B] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:50-77 — PurchaseSupplierSelection(), check(), save()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:646-648 — PurchaseSupplierSelection()`
- [C] `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:111-114 — createSourcingHold()`, `apps/api/src/modules/purchase/purchase.route.ts:127-152 — assignSupplier(), router.get(), selectSupplier()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:3-18 — purchasingHoldSchema, purchasingAssignSchema`, `apps/api/src/modules/purchase/purchase-order.validator.ts:57-59 — poSelectSupplierSchema`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:20-26 — onlyAdmin(), lockRequest()`, `apps/api/src/modules/purchase/purchase-order.service.ts:217-241 — demand(), event()`, `apps/api/src/modules/purchase/purchase-order.service.ts:242-266 — eligibleSupplier()`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:396-428 — createSourcingHold()`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:430-463 — assignSupplier()`
- [G] `apps/api/src/modules/purchase/purchase-order.service.ts:464-517 — assignSupplier()`
- [H] `apps/api/src/modules/purchase/purchase-order.service.ts:1042-1075 — selectSupplier()`
