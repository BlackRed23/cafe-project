# BF-054 · Nhận hàng mua

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi hàng về, người nhận ghi lượng thực nhận theo từng lô và hạn dùng. Có thể nhận nhiều đợt. Kho chỉ cộng lượng của đợt được ghi thành công. Đơn mua và phiếu yêu cầu mua được kiểm tra riêng để biết đã nhận đủ hay chưa [A–C,F–K].

## 1. Mục đích nghiệp vụ

Gắn hàng nhập với đơn mua (PO) hoặc phiếu yêu cầu mua (PR), lưu giá trị nhận thực tế và lịch sử kho. Khác [BF-030](BF-030-nhap-kho-truc-tiep.md), đường này đối chiếu phần còn thiếu của chứng từ [G–K].

## 2. Actor và phân quyền

Cả hai API cho ADMIN và STAFF. Web quản lý đơn chặn STAFF nếu có dòng hàng đóng gói. Ngữ cảnh nhận cũng giới hạn theo loại hàng. Hàm ghi PO kiểm tra vai trò và dòng thuộc đơn, chưa thấy cùng điều kiện loại hàng theo vai trò ở đường ghi. Đường nhận trực tiếp trên trang chi tiết PR hiện cho ADMIN đủ điều kiện [A–E,M].

## 3. Điều kiện thực hiện

Web quản lý yêu cầu PO CONFIRMED hoặc PARTIALLY_RECEIVED còn lượng chưa giao, tích xác nhận và có lô hợp lệ. Khung chi tiết PR nhận theo PO chỉ hỗ trợ nguyên liệu. Nút nhận trực tiếp cần đã tải danh sách PO, không có PO liên quan, có dấu hiệu đã gửi, chưa RECEIVED hay COMPLETED và không chờ xóa [A–B].

Máy chủ yêu cầu PR có trạng thái SENT hoặc có emailSentAt, chưa RECEIVED hay COMPLETED. Sản phẩm chờ xóa hoặc nguyên liệu đã xóa bị chặn và ghi log. Trong giao dịch, nếu thiếu ID PO nhưng PR đã có PO trực tiếp ở bất kỳ trạng thái nào thì từ chối. Nếu có ID, PO phải trỏ đúng PR và còn ở một trong hai trạng thái nhận [F–G].

## 4. Trigger

POST /api/purchase-orders/:id/receipts nhận ID dòng PO. PATCH /api/purchase-requests/:id/receive nhận ID dòng PR và có thể kèm purchaseOrderId. Web quản lý gọi đường PO. Biểu mẫu trực tiếp gửi lượng, giá và lô theo PR [A–D].

## 5. Luồng chính

1. Với PO mới nhận, tra ngưỡng hạn DRAFT mới nhất theo nguyên liệu trước, rồi theo danh mục. Chặn lô có hạn sớm hơn hiện tại cộng số ngày tối thiểu. Đổi dòng PO sang dòng PR và requestId sang idempotencyKey [E].

2. Tra lần nhận cũ, khóa PR, kiểm tra lại trạng thái và số lượng còn thiếu. Tạo GoodsReceipt CONFIRMED. Mỗi dòng tăng lượng đã nhận, phân bổ về dòng nguồn nếu có [F–H].

3. Khóa tồn, ghi lô và bút toán IMPORT, tính lại giá vốn, cập nhật trạng thái, thời điểm và giá trị nhận. Sau commit mới kiểm tra ngưỡng và ghi log [I–L].

## 6. Luồng thay thế

Không qua PO, biểu mẫu PR cần đơn giá dương. Schema cho phép bỏ giá nhưng bước ghi từ chối nếu không có giá hợp lệ. Mã lô PR có thể để trống để sinh tự động. Đường PO bắt buộc mã lô và lấy giá từ dòng PO. Khi PATCH kèm ID PO, giá gửi nếu có phải bằng giá PO. Bước kiểm tra ngưỡng DRAFT nằm ở dịch vụ PO, chưa thấy trong chuỗi PATCH trực tiếp [B,D–H].

## 7. Luồng ngoại lệ

Chặn dòng lặp, lượng không nguyên dương, tổng lô khác lượng nhận, mã lô trùng trong một dòng, ngày sai hoặc không còn ở tương lai. PO không khớp, lượng vượt phần còn lại PO hoặc không phân bổ hết về nguồn trả 409. Vượt phần còn lại PR làm giao dịch thất bại. Không dùng số hóa đơn để cho phép nhận vượt [D–H].

## 8. Quy tắc nghiệp vụ và validation

**Số lượng và chi phí.** Mỗi dòng tính tiền bằng giá hiệu lực nhân lượng nhận. Giá trị đã nhận cộng đợt này phải dưới 10 tỷ. PR nguyên liệu đếm đơn vị mua, kho tăng theo hệ số PO hoặc quy đổi nhà cung cấp khi nhận trực tiếp, mặc định hệ số 1 nếu thiếu liên kết. Lượng mỗi lô sau đổi phải khớp 3 số lẻ. Chặn khi thiếu phân loại hạn bắt buộc hoặc tồn sau nhập từ 100 tỷ đơn vị. Giá gốc lấy tiền dòng chia lượng gốc [H–I].

**Hàng đóng gói.** PR và tồn đếm đơn vị kho. Khi có PO, nhân lượng nhận với conversionToBase, nhận trực tiếp dùng hệ số 1. Lượng quy đổi nguyên dương, tồn sau nhập tối đa 2.147.483.647. Kiểm tra sản phẩm, tổng lô bằng tồn, lô và giữ chỗ không âm. Mã lô có sẵn chỉ cộng khi xác định duy nhất và trùng hạn, nếu chưa có thì tạo [H,J].

## 9. Dữ liệu đọc và ghi

Đọc PR, PO, dòng, quy cách, lô và tồn. Ghi GoodsReceipt, lượng nhận từng dòng, IngredientBatch hoặc InventoryBatch và InventoryTransaction tham chiếu GoodsReceipt. Cập nhật giá bình quân như [BF-030](BF-030-nhap-kho-truc-tiep.md) mục 8, tăng phiên bản nguyên liệu và tính lại giá vốn sản phẩm liên quan. Giá đã thỏa thuận trên dòng PR không bị ghi đè [G–K].

## 10. Trạng thái trước và sau

PR nhận thiếu giữ trạng thái hiện tại, đủ mọi dòng chuyển RECEIVED. Mỗi đợt ghi receivedAt và tăng receivedAmount theo tiền đợt làm tròn 2 số. PO chuyển PARTIALLY_RECEIVED nếu đã nhận một phần, RECEIVED khi đủ mọi dòng, còn CONFIRMED nếu chưa có dòng đã nhận. GoodsReceipt CONFIRMED không biểu thị đã trả tiền [G,K].

## 11. Transaction và rollback

Giao dịch Prisma giới hạn 25 giây, khóa PR rồi khóa từng Ingredient hoặc Inventory cần ghi. Lỗi trước commit hủy cả phiếu nhận, tăng lượng, lô, bút toán và giá vốn. Kiểm tra ngưỡng, ghi AgentLog và gọi quét sau giao dịch. Lỗi tại các bước sau không đảo tồn đã commit [G–L].

## 12. Concurrency, retry và idempotency

Khóa PR 1–200 ký tự, đường PO dùng UUID. So PR, người nhận và mã băm PO, số hóa đơn, ghi chú, danh sách dòng. Kiểm tra trước và sau khóa. Xung đột trả 409. Khớp sớm tại dịch vụ trả replayed và isStockSafe=true mà không tính lại ngưỡng. Nếu chỉ khớp tại repository, trả PR hiện có, không ghi lô mới, không kèm receiptId mới. Lỗi ràng buộc duy nhất được thử tối đa 3 lần, chờ 100 rồi 200 ms. Web giữ yêu cầu chưa rõ kết quả để đối chiếu hoặc thử lại [A–B,F–H,K–M].

## 13. Kết quả nghiệp vụ

PO trả 201, PR trả 200, STAFF nhận dữ liệu rút gọn. Đường ghi mới xét tồn vật lý từng mặt hàng trên PR, đánh dấu không an toàn nếu tồn tìm thấy nhỏ hơn hoặc bằng ngưỡng. Ghi log nhận một phần hoặc đủ, gọi PURCHASE_RECEIVED khi có receiptId. Chưa xác minh tác vụ ngoài tiến trình [C,E,L–M].

## 14. Quan hệ với nghiệp vụ khác

[BF-052](BF-052-ghi-nhan-phan-hoi-don-mua.md) xác nhận PO và đặt PR thành SENT. Với [BF-047](BF-047-gop-nhu-cau-mua.md), phân bổ lượng cho dòng trỏ mergedIntoItemId theo ngày tạo rồi ID, chỉ nhập kho một lần. PO gom ở [BF-049](BF-049-lap-don-mua-cho-nha-cung-cap.md) dùng PR đầu đơn và dòng đại diện. Chưa xác minh nhận đủ khi dòng thuộc PR phụ hoặc lượng đặt đã nâng vượt phần còn của PR. [BF-057](BF-057-doi-chieu-hoa-don-mua.md) đọc lượng nhận PO. [BF-058](BF-058-ghi-thanh-toan-va-dong-yeu-cau-mua.md) đọc trạng thái và tiền nhận PR [E,H,K,N].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:37-48 — AdminPurchaseRequestsPage()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:219-258 — execute(), run()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:260-307 — submitReceipt()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:329-337 — AdminPurchasingWorkspace()`, `apps/web/src/pages/admin/AdminPurchasingWorkspace.tsx:377-390 — AdminPurchasingWorkspace()`
- [B] `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:321-385 — handleReceive()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:460-476 — LegacyAdminPurchaseRequestDetailPage()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:542-545 — openReceiveModal()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1292-1324 — openAction()`, `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:1382-1405 — submit()`
- [C] `apps/api/src/index.ts:72-73 — app.use()`, `apps/api/src/modules/purchase/purchase.route.ts:24-25 — requireRole()`, `apps/api/src/modules/purchase/purchase.route.ts:84-88 — purchaseOrderRoutes.post()`, `apps/api/src/modules/purchase/purchase.route.ts:161-161 — router.patch()`, `apps/api/src/modules/purchase/purchase.controller.ts:69-76 — receivePurchaseRequest()`, `apps/web/src/api/purchasing.api.ts:25-26 — receipt()`, `apps/web/src/api/purchaseRequests.api.ts:133-144 — receivePurchaseRequest()`
- [D] `apps/api/src/modules/purchase/purchase-order.validator.ts:60-72 — poReceiptSchema`, `apps/api/src/modules/purchase/purchase.validator.ts:35-71 — receivePurchaseRequestSchema`
- [E] `apps/api/src/modules/purchase/purchase-order.service.ts:1326-1378 — receive()`
- [F] `apps/api/src/modules/purchase/purchase.service.ts:712-759 — receive()`
- [G] `apps/api/src/modules/purchase/purchase.repository.ts:286-377 — receive()`
- [H] `apps/api/src/modules/purchase/purchase.repository.ts:383-466 — receive()`
- [I] `apps/api/src/modules/purchase/purchase.repository.ts:469-555 — receive(), calculateMovingAverageCost()`
- [J] `apps/api/src/modules/purchase/purchase.repository.ts:562-665 — receive(), calculateMovingAverageCost()`
- [K] `apps/api/src/modules/purchase/purchase.repository.ts:667-720 — receive(), recalculateCostsForIngredient()`
- [L] `apps/api/src/modules/purchase/purchase.service.ts:761-813 — receive(), scanCommittedBusinessEvent()`
- [M] `apps/api/src/modules/purchase/purchase-receipt-context.service.ts:8-66 — get()`, `apps/api/src/modules/purchase/purchase-receipt-context.service.ts:80-101 — staffReceiptResult()`, `packages/database/prisma/schema/purchase.prisma:139-146 — GoodsReceipt`
- [N] `apps/api/src/modules/purchase/purchase-order.service.ts:898-935 — consolidateApprovedRequestsToOrder()`, `apps/api/src/modules/purchase/purchase-order.service.ts:1005-1010 — confirm()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Nhận theo PO] --> B[Kiểm tra hạn và ánh xạ dòng]
B --> C[Đối chiếu mã và PR]
D[Nhận theo PR] --> C
C -->|Đã ghi khớp| E[Trả phiếu hiện tại]
C -->|Mới| F[Khóa PR và kiểm tra lại]
F --> G{Đủ điều kiện và đúng lượng}
G -->|Không| H[Rollback]
G -->|Có| I[Ghi phiếu nhận, lô, tồn và giá vốn]
I -->|Lỗi| H
I -->|Thành công| J[Cập nhật riêng PR và PO nếu có]
J --> K[Commit rồi kiểm tra ngưỡng và ghi log]
```
