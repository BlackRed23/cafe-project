# BF-045 · Lập và quản lý yêu cầu mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên ghi mặt hàng cần bổ sung, số lượng và nhà cung cấp để đưa vào danh sách chờ xét. Phiếu cho biết chi phí dự kiến. Tạo phiếu chưa làm tăng tồn hay đặt hàng với nhà cung cấp [A–F].

## 1. Mục đích nghiệp vụ

Ghi nhận nhu cầu mua nguyên liệu hoặc hàng đóng gói, tra cứu và xóa phiếu khi được phép. Xóa tác động trực tiếp đến chứng từ nguồn [B–C,J].

## 2. Actor và phân quyền

ADMIN qua authenticate và requireRole. Các đường danh sách, chi tiết, tạo và xóa đều dùng adminOnly, kể cả khi controller đọc có nhánh rút gọn cho nhân viên [B].

## 3. Điều kiện thực hiện

Có nhà cung cấp chưa xóa, trạng thái khác INACTIVE. Nguyên liệu đang hoạt động, chưa xóa. Hàng đóng gói cần kho gắn sản phẩm hoạt động, không theo công thức, không bị xóa hoặc chờ xóa [D–E].

## 4. Trigger

Trang yêu cầu mua lập dòng nguyên liệu, danh sách và chi tiết kho lập dòng hàng đóng gói. GET /api/purchase-requests và /:id tra cứu, POST tại đường gốc tạo phiếu. DELETE /:id được xác nhận ở API, chưa xác minh nút xóa trên web [A–B].

## 5. Luồng chính

1. Web kiểm tra lượng, giá nếu nhập và lựa chọn nhà cung cấp cho nguyên liệu. API kiểm tra cấu trúc, nguồn đã xử lý và phiếu đang mở [A–D].

2. Khóa nguồn, đọc hàng và thông tin cung ứng, xác định giá từng dòng rồi tính tổng [E–H].

3. Lưu đầu phiếu và các dòng, trả phiếu cho web. Trang danh sách tải lại sau khi tạo [A–C,F].

## 6. Luồng thay thế

Tra cứu lọc trạng thái, nhà cung cấp, cờ aiGenerated, mới nhất trước. Dịch vụ đọc đề xuất đối chiếu đã xác minh cho PENDING, APPROVED, SENT. Xóa đọc phiếu, chặn thành viên hoặc kết quả gộp (409) và COMPLETED (400), sau đó gọi xóa bản ghi trực tiếp. Không suy ra mọi trạng thái khác đều xóa thành công [C–D,J].

## 7. Luồng ngoại lệ

Không tìm thấy phiếu hay nhà cung cấp hợp lệ trả 404. Kiểm tra trước phát hiện yêu cầu đang xử lý trả 400. Khi khóa hàng đóng gói, phiếu mở hoặc đơn mua chưa nhận đủ ngoài CANCELLED, REJECTED có thể chặn với 409. Lỗi tạo khác ngoài HttpError được dịch vụ chuyển thành 400 [C–E,H].

## 8. Quy tắc nghiệp vụ và validation

Ít nhất một dòng, mỗi dòng chọn đúng một inventoryId hoặc ingredientId, lượng nguyên dương, giá tùy chọn hữu hạn không âm. Giá nguyên liệu ưu tiên giá gửi, kế đến giá đơn vị gốc của nhà cung cấp nhân hệ số, cuối cùng là costPerBaseUnit. Hàng đóng gói thiếu giá dùng 0. Làm tròn giá và tổng tiền đến 2 số lẻ. Web kiểm tra danh sách đủ điều kiện, nhánh tạo nguyên liệu ở máy chủ vẫn có giá dự phòng khi thiếu liên kết [A–B,F].

## 9. Dữ liệu đọc và ghi

Đọc Supplier, Ingredient, SupplierIngredient, Inventory, Product, phiếu và đơn mua liên quan. Ghi PurchaseRequest với mã PR-UUID, người yêu cầu, nguồn, ghi chú, tổng tiền và PurchaseRequestItem. Nhánh xác minh tự động có ghi AgentLog [C–I].

## 10. Trạng thái trước và sau

Tạo mới → PENDING. Hàm lưu đặt aiGenerated theo userId có null hay không. Cờ đầu vào aiGenerated hoặc nguồn bắt đầu bằng ai-ln-agent- lại dùng để chọn nhánh kiểm tra tự động. Hai điều kiện có vai trò khác nhau [C,F–G].

## 11. Transaction và rollback

Tạo trong giao dịch Prisma. Ngoại lệ làm hủy ghi phiếu và dòng. Nhánh tự động ghi log thành công cùng giao dịch. Khi bắt mã nhu cầu trùng hoặc nguồn không còn phù hợp, dịch vụ ghi log SKIPPED sau khi giao dịch thất bại. Đường xóa đọc kiểm tra rồi gọi delete riêng [C,E–G,J].

## 12. Concurrency, retry và idempotency

Nếu có demandSourceKey, đối chiếu người tạo và mã băm nhà cung cấp, ghi chú, các dòng trước và trong giao dịch có khóa. Khớp trả phiếu cũ, khác trả 409. Web nguyên liệu giữ payload manual-pr khi kết quả chưa rõ. Kiểm tra phiếu nguyên liệu mở thông thường chỉ áp dụng khi thiếu khóa nguồn. Không suy rộng chống trùng sang hai khóa khác nhau [A,C–G].

## 13. Kết quả nghiệp vụ

POST trả 201 kèm phiếu, kể cả nhánh trả lại phiếu đã có. GET và DELETE thành công trả 200. Chưa thấy tạo đơn mua, nhập kho hoặc gửi thư trong bước tạo này [B–C,F,J].

## 14. Quan hệ với nghiệp vụ khác

[BF-039](BF-039-xu-ly-phien-kiem-ke-da-co.md) có dòng nguyên liệu ở phiên DRAFT, PENDING_APPROVAL hoặc NEEDS_INVESTIGATION sẽ chặn kiểm tra nhu cầu tự động. Nhánh này còn xét tổng lô, phần giữ, ngưỡng dương, khả dụng dưới ngưỡng, hàng đang về và phiếu mở. Không áp điều kiện này cho mọi phiếu thủ công [G–I]. [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) xử lý khi thiếu nguồn. BF-047 liên quan giới hạn xóa [J].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:118-138 — fetchPRs()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:177-245 — handleSubmit()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:142-148 — fetchPR()`, `apps/web/src/pages/admin/AdminInventoryPage.tsx:293-332 — handleModalSubmit()`, `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx:172-209 — handleModalSubmit()`
- [B] `apps/api/src/index.ts:72-72 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:110-110 — router.get()`, `apps/api/src/modules/purchase/purchase.route.ts:156-164 — router.post(), router.delete()`, `apps/api/src/modules/purchase/purchase.controller.ts:53-65 — listPurchaseRequests(), findPurchaseRequest(), storePurchaseRequest()`, `apps/api/src/modules/purchase/purchase.controller.ts:80-80 — removePurchaseRequest()`, `apps/api/src/modules/purchase/purchase.validator.ts:5-27 — createPurchaseRequestSchema`
- [C] `apps/api/src/modules/purchase/purchase.service.ts:316-348 — ensureRequest(), list(), get()`, `apps/api/src/modules/purchase/purchase.service.ts:351-398 — create()`
- [D] `apps/api/src/modules/purchase/purchase.repository.ts:49-62 — purchaseDemandHash()`, `apps/api/src/modules/purchase/purchase.repository.ts:98-144 — findMany(), supplierExists(), hasActiveRequestForInventory(), hasActiveRequestForIngredient()`
- [E] `apps/api/src/modules/purchase/purchase.repository.ts:146-190 — create()`
- [F] `apps/api/src/modules/purchase/purchase.repository.ts:239-277 — createRequest()`, `apps/api/src/modules/purchase/purchase.repository.ts:74-93 — persistPendingPurchaseRequest()`
- [G] `apps/api/src/modules/purchase/purchase.repository.ts:199-238 — create()`
- [H] `apps/api/src/modules/purchase/purchase-need.guard.ts:42-68 — lockProductPurchaseSource(), ensureNoProductPurchaseInProgress()`
- [I] `apps/api/src/modules/purchase/purchase-need.guard.ts:74-137 — verifyAndLockAutomaticNeed()`
- [J] `apps/api/src/modules/purchase/purchase.service.ts:316-325 — ensureNotCompleted()`, `apps/api/src/modules/purchase/purchase.service.ts:836-841 — delete()`, `apps/api/src/modules/purchase/purchase.repository.ts:722-723 — delete()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN gửi yêu cầu mua] --> B{Nguồn đã ghi}
B -->|Cùng người và nội dung| C[Trả phiếu cũ]
B -->|Mâu thuẫn| D[Từ chối]
B -->|Chưa có| E[Kiểm tra hàng và khóa nguồn]
E --> F{Đủ điều kiện}
F -->|Không| D
F -->|Có| G[Tính giá và lưu PENDING]
G --> H[Tra cứu phiếu]
H --> I{Yêu cầu xóa}
I -->|Đã gộp hoặc hoàn tất| D
I -->|Qua kiểm tra| J[Gọi xóa phiếu]
```
