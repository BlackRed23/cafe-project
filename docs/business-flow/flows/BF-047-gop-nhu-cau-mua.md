# BF-047 · Gộp nhu cầu mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi nhiều phiếu cùng cần mua từ một nhà cung cấp, quản trị viên có thể gom chúng để xét duyệt một lần. Các mặt hàng trùng được cộng số lượng nếu giá và thông tin sản phẩm khớp. Phiếu gốc vẫn được lưu để tra cứu, còn phiếu mới phải chờ duyệt [A,D–G].

## 1. Mục đích nghiệp vụ

Tập hợp nhu cầu trước khi đặt hàng, giữ dấu vết từng dòng và ngăn duyệt riêng các phiếu đã gộp [E–H].

## 2. Actor và phân quyền

ADMIN chọn phiếu tại trang yêu cầu mua. API kiểm tra đăng nhập và quyền ADMIN, dịch vụ kiểm tra lại vai trò [A–C].

## 3. Điều kiện thực hiện

Web cho chọn phiếu PENDING có nhà cung cấp và không có danh sách nguồn, khóa lựa chọn khác nhà cung cấp. API yêu cầu 2–50 ID khác nhau, UUID và lý do 1–1.000 ký tự. Mỗi phiếu phải PENDING, có dòng, chưa nhận lượng nào, chưa có PO trực tiếp, chưa là kết quả gộp và không thuộc nhóm khác [A–D].

## 4. Trigger

Web xem trước theo mặt hàng và giá, yêu cầu xác nhận rồi POST /api/purchase-requests/demand-aggregations. Bản xem trước không quyết định khả năng gộp [A–B,E].

## 5. Luồng chính

1. Sắp ID, khóa các phiếu và kiểm tra yêu cầu đã xử lý. Đọc lại dòng, liên kết nhóm, PO và đề xuất Agent [C–D].

2. Kiểm tra cùng nhà cung cấp, cộng lượng từng mặt hàng và tính tổng. Tạo phiếu mới trong giao dịch, kiểm tra quy cách rồi lưu đơn vị mua và hệ số quy đổi [D–F].

3. Liên kết dòng nguồn với dòng mới, chuyển trạng thái các phiếu nguồn và ghi nhóm. Web mở chi tiết phiếu tổng hợp [A,G].

## 6. Luồng thay thế

Web có nút hợp nhất nhóm cũ để dùng lại mã, danh sách và lý do. Nếu nhóm đã có phiếu kết quả, API trả ID đó. Nếu chưa có, thành viên, khóa và mã băm nguồn phải còn khớp trước khi tiếp tục [A,C–D].

## 7. Luồng ngoại lệ

ID trùng trả 400, không tìm thấy phiếu khi khóa trả 404. Sai trạng thái, khác nhà cung cấp, đã nhận hàng hoặc cùng mặt hàng nhưng khác giá hay productId trả 409. Với nguyên liệu có đề xuất Agent, ID, đơn vị mua và hệ số trong đề xuất phải khớp quy cách hiện tại [C–E].

## 8. Quy tắc nghiệp vụ và validation

Dòng cần lượng và giá dương, có ingredientId hoặc inventoryId. Khóa gộp theo nguyên liệu hoặc kho. Khi cộng dồn không vượt 2.147.483.647, tổng giá × lượng không vượt 9.999.999.999,99. Dùng bước chuẩn bị dòng của [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md) mục 8. Nguyên liệu gộp còn phải đạt lượng mua tối thiểu và khớp giá gốc nhân hệ số làm tròn 2 số [E–F].

## 9. Dữ liệu đọc và ghi

Ghi PurchaseRequest mã PR-MERGED-UUID với người lập, lý do, tổng tiền, nguồn aggregation:requestId và mã băm dữ liệu nguồn. Ghi PurchaseRequestItem, mergedIntoItemId trên dòng cũ, PurchaseDemandAggregation và thành viên kèm khóa và mã băm nguồn [E–G].

## 10. Trạng thái trước và sau

Phiếu nguồn PENDING → MERGED. Phiếu mới PENDING. Nhóm MERGED_PENDING_APPROVAL. Giá trị fulfillment trả về là PENDING_APPROVAL, khác trường trạng thái phiếu. approvedById của nhóm chỉ người thực hiện gộp [F–G].

## 11. Transaction và rollback

Một giao dịch Prisma giới hạn 20 giây bao trùm cả bước kiểm tra sau tạo. Ngoại lệ trước commit hủy cả phiếu mới, liên kết và đổi trạng thái. Cập nhật có điều kiện PENDING phải khớp đủ số phiếu [C–G].

## 12. Concurrency, retry và idempotency

Web khóa gửi và giữ nội dung khi chưa rõ kết quả. API khóa theo thứ tự ID, đối chiếu requestId với người thao tác, lý do và tập ID đã sắp xếp. Khác trả 409, khớp và đã có kết quả trả replayed. Schema đặt duy nhất mã yêu cầu nhóm, ID phiếu kết quả và ID phiếu thành viên [A,C,G].

## 13. Kết quả nghiệp vụ

HTTP 201 trả nhóm, purchaseRequestId, fulfillment và replayed. Chưa có PO hoặc thay đổi tồn trong giao dịch gộp [B,F–G].

## 14. Quan hệ với nghiệp vụ khác

[BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) mục 6 chặn xóa chứng từ thuộc nhóm. [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) cung cấp điều kiện đối tác. [BF-048](BF-048-xet-duyet-yeu-cau-mua.md) xét phiếu mới, chặn duyệt nguồn MERGED [D,H].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:85-114 — submitMerge()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:273-282 — AdminPurchaseRequestsPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:440-447 — AdminPurchaseRequestsPage()`
- [B] `apps/web/src/api/purchaseRequests.api.ts:96-99 — aggregate()`, `apps/api/src/index.ts:72-72 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:115-118 — router.post()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:3-5 — uuid, nonempty`, `apps/api/src/modules/purchase/purchase-order.validator.ts:115-118 — purchasingAggregationSchema`
- [C] `apps/api/src/modules/purchase/purchase-order.service.ts:20-26 — onlyAdmin(), lockRequest()`, `apps/api/src/modules/purchase/purchase-order.service.ts:1218-1235 — aggregateIndependentDemand()`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:1236-1253 — aggregateIndependentDemand(), eligibleSupplier()`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:1254-1285 — aggregateIndependentDemand()`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:1286-1305 — aggregateIndependentDemand(), prepareOrder()`
- [G] `apps/api/src/modules/purchase/purchase-order.service.ts:1306-1323 — aggregateIndependentDemand()`, `packages/database/prisma/schema/purchase.prisma:345-362 — PurchaseDemandAggregation, PurchaseDemandAggregationMember`
- [H] `apps/api/src/modules/purchase/purchase.service.ts:401-409 — approve()`, `apps/api/src/modules/purchase/purchase.service.ts:836-841 — delete()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Chọn phiếu và xác nhận lý do] --> B[Khóa phiếu và đối chiếu mã]
B -->|Đã gộp đúng yêu cầu| C[Trả phiếu cũ]
B -->|Mã xung đột| D[Từ chối]
B -->|Mới hoặc nhóm chưa hoàn tất| E{Nguồn và giá hợp lệ}
E -->|Không| D
E -->|Có| F[Tạo phiếu tổng hợp và kiểm tra quy cách]
F -->|Không đạt| G[Rollback]
F -->|Đạt| H[Liên kết dòng và chuyển nguồn sang MERGED]
H -->|Số phiếu thay đổi| G
H -->|Đủ số phiếu| I[Commit và mở phiếu PENDING]
```
