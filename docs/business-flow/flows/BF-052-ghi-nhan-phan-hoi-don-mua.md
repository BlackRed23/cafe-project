# BF-052 · Ghi nhận phản hồi đơn mua

CORE · CRITICAL · VERIFIED_STATIC · Tài liệu hoàn thành · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi nhận được phản hồi, quản trị viên ghi lại nhà cung cấp đồng ý giao hay từ chối, kèm lý do và thông tin làm căn cứ. Nếu đồng ý, đơn chuyển sang bước có thể xem xét nhận hàng. Hệ thống lưu lời xác nhận của người nhập, chưa tự kiểm chứng phản hồi với nhà cung cấp [A–G].

## 1. Mục đích nghiệp vụ

Ghi quyết định trên đơn mua (PO) và cập nhật phiếu yêu cầu mua (PR) liên kết. Đây là căn cứ cho bước nhận hàng hoặc xem xét lại nguồn cung. Chưa ghi hàng về kho [B,F–H].

## 2. Actor và phân quyền

Chỉ ADMIN qua xác thực và phân quyền của hai API. Màn hình quản lý mua hàng có cả hai lựa chọn, yêu cầu lý do, bằng chứng và đánh dấu xác nhận. Khung trên chi tiết PR có thao tác xác nhận giao hàng, dùng lý do định sẵn và yêu cầu nhập phản hồi [A–C].

## 3. Điều kiện thực hiện

**Đồng ý.** Web quản lý xét SMTP_SUBMITTED. API yêu cầu đồng thời trạng thái đó và ít nhất một lần mode SMTP với providerStatus SMTP_ACCEPTED. Dù kiểm tra đầu tiên liệt kê cả CREATED, SANDBOX_SENT và DISPATCH_UNKNOWN, các trạng thái này không vượt được kiểm tra tiếp theo [A,F].

**Từ chối.** Web quản lý xét CREATED, SANDBOX_SENT, DISPATCH_UNKNOWN, SMTP_SUBMITTED hoặc CONFIRMED và mọi dòng có lượng đã nhận bằng 0. API xét cùng nhóm trạng thái, chặn nếu có dòng đã nhận lớn hơn 0 hoặc bất kỳ lần SMTP nào còn SUBMISSION_RESERVED [A,G].

## 4. Trigger

Trong quản lý mua hàng, poAction tạo UUID và gửi quyết định. Trên chi tiết PR, openAction đọc lại PO, kiểm tra đúng ID đơn và PR, có dòng, chỉ gồm nguyên liệu và đúng trạng thái. Nút bị khóa nếu sản phẩm chờ xóa hoặc đơn có dòng không phải nguyên liệu. Hai API POST /api/purchase-orders/:id/confirm và /:id/reject không có điều kiện loại hàng tương ứng trong hàm quyết định [A–C,F–G].

## 5. Luồng chính

1. Khóa PR liên kết và PO, đọc lại đơn, tra sự kiện cùng UUID. Với yêu cầu mới, kiểm tra điều kiện xác nhận [D,F].

2. Kiểm tra nguồn và mốc thời gian, lưu bằng chứng rồi ghi MANUAL_CONFIRM. Cập nhật PO và PR trực tiếp [E–F].

3. Trả đơn hiện tại. Web quản lý cập nhật đơn và tải lại danh sách. Trang chi tiết kiểm tra ID và trạng thái kết quả rồi tải lại phiếu [A–B,F].

## 6. Luồng thay thế

Từ chối đi qua kiểm tra riêng ở mục 3. Lưu bằng chứng REJECTED, sự kiện MANUAL_REJECT, thời điểm và lý do từ chối. Có thể từ chối đơn từng CONFIRMED nếu chưa nhận hàng và không còn lần gửi đang giữ chỗ. Không thấy xóa thông tin xác nhận trước đó trong lệnh này [G].

## 7. Luồng ngoại lệ

Không tìm thấy PO khi bắt đầu giao dịch trả 404. Sai trạng thái, chưa đủ bằng chứng SMTP để xác nhận, đang chờ kết quả SMTP khi từ chối, thời điểm không hợp lệ, thiếu danh tính nguồn tài liệu hoặc dùng lại UUID khác nội dung trả 409. DISPATCH_UNKNOWN với lần gửi đã ghi UNKNOWN khác với lần còn SUBMISSION_RESERVED khi xét từ chối [D–G].

## 8. Quy tắc nghiệp vụ và validation

API yêu cầu UUID, lý do và tham chiếu bằng chứng sau cắt khoảng trắng dài 1–1.000 ký tự. Web gửi ba trường này. Nguồn mặc định ADMIN_ATTESTATION, danh tính mặc định ADMIN:ID người nhập. SUPPLIER_DOCUMENT cần sourceIdentity. observedAt tùy chọn, mặc định thời điểm hiện tại. Không được sớm hơn lúc tạo PO quá 1 giây hoặc muộn hơn hiện tại quá 5 phút [A–C,E].

## 9. Dữ liệu đọc và ghi

Đọc PurchaseOrder, dòng, lần điều phối và sự kiện. Ghi PurchaseSupplierEvidence gồm nguồn, danh tính, tham chiếu, thời điểm quan sát, người nhập, quyết định, mã băm và NOT_VERIFIED_EXTERNAL. Ghi PurchaseOrderEvent, PurchaseOrder và PurchaseRequest. Hai lệnh không ghi lượng đặt, giá, tồn, lô hay giao dịch nhập kho. Lượng đã nhận được dùng để chặn từ chối [D–G].

## 10. Trạng thái trước và sau

Xác nhận mới chuyển PO SMTP_SUBMITTED → CONFIRMED, ghi confirmedAt, confirmedById, confirmationSource và confirmationReference, đặt PR thành SENT. Từ chối mới chuyển PO sang REJECTED, đặt PR thành APPROVED. Hai hàm ghi PR theo po.purchaseRequestId, không lặp qua danh sách PR trong sự kiện gom [F–H].

## 11. Transaction và rollback

Hai quyết định dùng chung giao dịch khóa PR rồi PO trong [BF-050](BF-050-soan-va-gui-don-mua.md) mục 11. Bằng chứng, sự kiện và hai thay đổi trạng thái nằm trong cùng giao dịch. Nếu một bước ghi ném lỗi trước commit, các thay đổi của lần quyết định đó bị hủy [D–G].

## 12. Concurrency, retry và idempotency

Tra sự kiện trước khi kiểm tra trạng thái mới. Trùng UUID, PO, loại quyết định, người và mã băm nội dung thì trả lại đơn hiện tại với replayed, không ghi lần nữa. Schema khai báo duy nhất requestId và evidenceFingerprint của bằng chứng. Mã băm bằng chứng gồm nhà cung cấp, danh tính nguồn và tham chiếu đã chuẩn hóa chữ thường và khoảng trắng đầu cuối, cùng quyết định. Không có ID PO trong mã băm này [D–G].

Khi mất phản hồi, lỗi 5xx hoặc 408, web quản lý giữ thao tác, hỗ trợ tải lại để tìm UUID. Nếu chưa tìm thấy và đủ dữ liệu đối chiếu, có thể xác nhận thử lại cùng nội dung. Trang chi tiết cũng giữ yêu cầu chưa rõ để thử lại [A–B,I].

## 13. Kết quả nghiệp vụ

HTTP 200 trả order và replayed. Nhánh xác nhận còn trả ADMIN_ATTESTATION_NOT_INDEPENDENTLY_VERIFIED. Trên chi tiết PR, CONFIRMED hoặc PARTIALLY_RECEIVED mở điều kiện trạng thái cho bước nhận hàng, vẫn còn các điều kiện UI khác [B–C,F–G].

## 14. Quan hệ với nghiệp vụ khác

[BF-050](BF-050-soan-va-gui-don-mua.md) cung cấp bằng chứng SMTP cần cho xác nhận. [BF-048](BF-048-xet-duyet-yeu-cau-mua.md) xét PR trước khi lập PO. Từ chối PO khác từ chối PR. Sau khi trả PR về APPROVED, [BF-046](BF-046-tim-nguon-cho-nhu-cau-mua.md) mục 3 có thể chọn lại nhà cung cấp nếu đủ điều kiện. Với PO gom từ [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md), chỉ thấy cập nhật PR ở đầu đơn. Cần đối chiếu trạng thái các phiếu nguồn còn lại tại Phase 4 [F–H].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:219-258 — execute(), run(), poAction()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:268-269 — AdminPurchasingWorkspace()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:353-370 — AdminPurchasingWorkspace()`
- [B] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:725-736 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1278-1315 — PurchaseOrderFulfillmentPanel(), openAction()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1334-1379 — perform(), submit()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1420-1425 — PurchaseOrderFulfillmentPanel()`
- [C] `apps/web/src/api/purchasing.api.ts:21-22 — decision()`, `apps/api/src/index.ts:73-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:64-71 — purchaseOrderRoutes.post()`, `apps/api/src/modules/purchase/purchase-order.validator.ts:3-4 — uuid, nonempty`, `apps/api/src/modules/purchase/purchase-order.validator.ts:48-53 — poDecisionSchema`
- [D] `apps/api/src/modules/purchase/purchase-order.service.ts:20-46 — onlyAdmin(), lockRequest(), lockOrder(), detail()`, `apps/api/src/modules/purchase/purchase-order.service.ts:220-240 — orderTransaction(), event()`, `packages/database/prisma/schema/purchase.prisma:214-218 — PurchaseOrderEvent`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:370-393 — evidenceAt(), captureSupplierEvidence()`, `packages/database/prisma/schema/purchase.prisma:300-314 — PurchaseSupplierEvidence`
- [F] `apps/api/src/modules/purchase/purchase-order.service.ts:986-1013 — confirm()`
- [G] `apps/api/src/modules/purchase/purchase-order.service.ts:1016-1039 — reject()`
- [H] `apps/api/src/modules/purchase/purchase-order.service.ts:898-936 — consolidateApprovedRequestsToOrder()`, `apps/api/src/modules/purchase/purchase-order.service.ts:1042-1058 — selectSupplier()`
- [I] `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:185-210 — loadOrder()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:329-331 — AdminPurchasingWorkspace()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[ADMIN nhập phản hồi] --> B[Khóa PR và PO, tra UUID]
B -->|Đã ghi khớp| C[Trả trạng thái hiện tại]
B -->|Xung đột| D[Chặn thao tác]
B -->|Mới| E{Quyết định}
E -->|Đồng ý| F{SMTP_SUBMITTED và có SMTP_ACCEPTED}
E -->|Từ chối| G{Trạng thái cho phép, chưa nhận hàng và không giữ chỗ SMTP}
F -->|Không| D
G -->|Không| D
F -->|Có| H[Kiểm tra và ghi bằng chứng xác nhận]
G -->|Có| I[Kiểm tra và ghi bằng chứng từ chối]
H -->|Hợp lệ| J[PO CONFIRMED và PR SENT]
I -->|Hợp lệ| K[PO REJECTED và PR APPROVED]
H -->|Lỗi| L[Rollback]
I -->|Lỗi| L
```
