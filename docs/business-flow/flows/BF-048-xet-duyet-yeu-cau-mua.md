# BF-048 · Xét duyệt yêu cầu mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên xem nhu cầu rồi quyết định có cho mua hay không. Trước khi đồng ý, hệ thống kiểm tra từng mặt hàng xem nhà cung cấp còn xác nhận đủ số lượng và đáp ứng hạn sử dụng tối thiểu hay không. Khi từ chối, người xử lý phải nêu lý do [A–F].

## 1. Mục đích nghiệp vụ

Ghi quyết định trên phiếu nguồn hoặc phiếu tổng hợp trước bước lập đơn mua. Duyệt chỉ làm phiếu đủ điều kiện về trạng thái cho bước tiếp theo [D–E,I].

## 2. Actor và phân quyền

ADMIN tại chi tiết phiếu. Cả hai API dùng adminOnly, controller chuyển ID tài khoản đăng nhập làm người quyết định. Không thấy điều kiện người duyệt phải khác người lập tại approve [A,C–E].

## 3. Điều kiện thực hiện

Web chỉ mở bước duyệt cho ADMIN khi PENDING, vô hiệu hóa nếu có dòng chờ xóa, thiếu nhà cung cấp, đối tác INACTIVE hoặc đang gửi. Dịch vụ còn chặn MERGED và thành viên nhóm tổng hợp. Từ chối chỉ chấp nhận PENDING [A,D,F].

## 4. Trigger

Xác nhận duyệt hoặc gửi biểu mẫu lý do gọi PATCH /api/purchase-requests/:id/approve hoặc /reject. Web có nút hủy cả khi APPROVED hoặc có dấu hiệu đã gửi, nhưng biểu mẫu vẫn gọi reject. Không suy ra API cho hủy các trạng thái đó [A–C,F].

## 5. Luồng chính

1. Đọc phiếu, trạng thái và liên kết nhóm. Kiểm tra sản phẩm chờ xóa, nguyên liệu đã xóa, nhà cung cấp và liên kết từng mặt hàng [D].

2. Tìm chính sách và xác nhận cung ứng đúng phiên bản liên kết. Đối chiếu số đơn vị mua còn cần và hạn tối thiểu [D–E].

3. Cập nhật có điều kiện, lưu người và giờ duyệt, xóa lý do chờ nhà cung cấp. Đọc lại phiếu. Web đặt lại bước kiểm tra đối tác trước khi lập đơn [A,E].

## 6. Luồng thay thế

Từ chối thường cần lý do đã cắt khoảng trắng dài 1–1.000 ký tự. Web cho xác nhận đề xuất hủy khi PENDING, đề xuất CANCEL còn hiệu lực, cho hủy toàn phiếu và chưa có createdPo. Nếu gửi proposalId hoặc expectedStateVersion, API đọc đề xuất lưu, kiểm tra hủy toàn phiếu, mã nếu có và tính lại phiên bản thực tế. Không thấy yêu cầu mã đề xuất ở đường từ chối thường [B–C,F–G].

## 7. Luồng ngoại lệ

Phiếu không tồn tại trả 404. Duyệt sai trạng thái thông thường hoặc hàng chờ xóa, đối tác đã xóa hay INACTIVE trả 400. Phiếu MERGED, thiếu nguồn, thiếu liên kết, xác nhận hết hiệu lực, thiếu lượng hay không đạt hạn trả 409. Từ chối bị chặn 409 khi phiếu không còn chờ, đề xuất không khớp hoặc có dòng gắn PO ngoài REJECTED, CANCELLED, COMPLETED [C–G].

## 8. Quy tắc nghiệp vụ và validation

Lấy POLICY và CONFIRMATION mới nhất đến thời điểm xét, cùng mappingId, phiên bản updatedAt, loại hàng, ID hàng và đối tác. Xác nhận phải còn hạn và có lượng bằng 0 hoặc lịch giao không trước lúc xét [E].

Lượng còn cần = max(0, yêu cầu − đã nhận). Nguyên liệu dùng thẳng lượng còn cần. Hàng đóng gói chia cho hệ số dương hữu hạn rồi làm tròn lên, nếu hệ số không hợp lệ dùng lượng còn cần. Kiểm tra sức cung theo từng dòng. Phải có ngưỡng hạn và ngày tối thiểu được xác nhận không thấp hơn ngưỡng [D–E].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseRequest và dòng, thành viên nhóm, SupplierIngredient hoặc SupplierProduct, SupplierSupplyEvidence. Khi từ chối còn đọc liên kết dòng PO, SystemSetting nếu đối chiếu đề xuất. Ghi quyết định trên phiếu, xóa đề xuất đối chiếu khi từ chối thành công, ghi AgentLog theo nhánh [D–H].

## 10. Trạng thái trước và sau

PENDING → APPROVED lưu approvedBy, approvedAt và đặt supplierHoldReason về null. PENDING → REJECTED lưu rejectedById, rejectionReason và rejectedAt. Không có bước tạo PO trong hai lệnh [E–H].

## 11. Transaction và rollback

Duyệt đọc và kiểm tra trước updateMany, không thấy giao dịch bao cả chuỗi. Từ chối đọc lại, kiểm tra PO, cập nhật và xóa đề xuất trong giao dịch giới hạn 10 giây. Lỗi trong giao dịch hủy các ghi đó. Log đề xuất lỗi thời nằm ở nhánh bắt lỗi, log xác nhận hủy nằm sau giao dịch [D–H].

## 12. Concurrency, retry và idempotency

Hai nhánh yêu cầu updateMany khớp đúng một phiếu PENDING. Duyệt lại khi APPROVED bởi cùng người trả phiếu hiện tại, kể cả sau khi thua lần cập nhật. Trường hợp cạnh tranh khác khi cập nhật không trúng trả 409. Từ chối lặp sau REJECTED không phát lại thành công [D–G].

## 13. Kết quả nghiệp vụ

HTTP 200 trả purchaseRequest. Một số lần duyệt bị chặn ghi lý do vào AgentLog. Từ chối khi hàng chờ xóa có log riêng, hủy theo đề xuất đã xác nhận ghi PR_CANCEL_CONFIRMED. Chưa xác minh việc gửi thông báo ngoài hệ thống từ dữ liệu log [C–H].

## 14. Quan hệ với nghiệp vụ khác

[BF-045](BF-045-lap-va-quan-ly-yeu-cau-mua.md) hoặc [BF-047](BF-047-gop-nhu-cau-mua.md) cung cấp phiếu chờ. Có nhà cung cấp từ [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) vẫn phải qua kiểm tra cung ứng. [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md) đọc cả người và thời điểm duyệt [D–E,I].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:207-222 — handleApprove()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:460-476 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:649-667 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1216-1230 — LegacyAdminPurchaseRequestDetailPage()`
- [B] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:411-440 — handleReject()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:566-585 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:628-636 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:955-960 — LegacyAdminPurchaseRequestDetailPage()`
- [C] `apps/web/src/api/purchaseRequests.api.ts:120-130 — approvePurchaseRequest(), rejectPurchaseRequest()`, `apps/api/src/index.ts:72-72 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:158-159 — router.patch()`, `apps/api/src/modules/purchase/purchase.controller.ts:66-67 — approvePurchaseRequest(), rejectPurchaseRequest()`, `apps/api/src/modules/purchase/purchase.validator.ts:29-33 — rejectPurchaseRequestSchema`, `apps/api/src/modules/purchase/purchase.service.ts:316-329 — ensureRequest(), ensureStatus()`
- [D] `apps/api/src/modules/purchase/purchase.service.ts:401-485 — approve(), logApproveBlocked()`
- [E] `apps/api/src/modules/supplier/supplier-supply-evidence.service.ts:44-64 — currentSupplyEvidence()`, `apps/api/src/modules/purchase/purchase.service.ts:486-523 — approve()`
- [F] `apps/api/src/modules/purchase/purchase.service.ts:526-561 — reject()`
- [G] `apps/api/src/modules/purchase/purchase.service.ts:562-614 — reject(), computeLiveReconciliationStateVersion(), clearPurchaseReconciliationProposal()`
- [H] `apps/api/src/modules/purchase/purchase.service.ts:615-700 — reject()`
- [I] `apps/api/src/modules/purchase/purchase-order.service.ts:268-270 — requireApprovedDemand()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN xem phiếu] --> B{Quyết định}
B -->|Duyệt| C{Đã duyệt bởi cùng người}
C -->|Có| D[Trả lại phiếu]
C -->|Chưa| E{Chờ duyệt độc lập và đủ bằng chứng cung ứng}
E -->|Có và cập nhật được| F[APPROVED]
E -->|Không đủ| G[Chặn thao tác]
B -->|Từ chối có lý do| H{PENDING và không có PO đang xử lý}
H -->|Không| G
H -->|Có| I{Đề xuất hợp lệ nếu gửi kèm}
I -->|Không| G
I -->|Có và cập nhật được| J[REJECTED và xóa đề xuất]
```
