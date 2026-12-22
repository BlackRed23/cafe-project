# BF-039 · Xử lý phiên kiểm kê đã có

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Người được phân công ghi số thực đếm từng lô rồi nộp cho quản trị viên không trực tiếp đếm xem xét. Nếu kho có phát sinh trong lúc kiểm, hệ thống đối chiếu sổ trước khi cho điều chỉnh. Chỉ khi duyệt thành công, kho mới cộng hoặc trừ phần chênh lệch [A–H].

## 1. Mục đích nghiệp vụ

Chốt chênh lệch nguyên liệu của phiên đã mở mà vẫn giữ các giao dịch xảy ra sau lúc đếm. Duyệt tác động trực tiếp tới tồn và phần dành cho đơn hàng [F–H].

## 2. Actor và phân quyền

ADMIN xem mọi phiên, STAFF chỉ xem phiên mình tạo hoặc được giao. Chỉ người được giao mới ghi và nộp, kể cả khi người thao tác là ADMIN. Chỉ ADMIN quyết định và người được giao không được tự duyệt. Vi phạm phạm vi đi qua bước ghi nhận từ chối [B–D,G,I].

## 3. Điều kiện thực hiện

Danh sách lọc loại STOCKTAKE theo phiên đang xử lý hoặc lịch sử COMPLETED, REJECTED. Có thể tìm theo mã, ID hoặc tên người đếm. Ghi số và nộp chỉ ở DRAFT [C–E].

## 4. Trigger

Mục lịch sử kho mở AdminStocktakesPage. GET /api/stocktakes và /:id đọc phiên. POST dưới /:id gồm entries, submit, approve, reject, reopen. POST tạo phiên mới trả 410 [A–B].

## 5. Luồng chính

1. Đối chiếu lô, mốc biến động và phiên bản. Lưu số thực đếm, số sổ tại thời điểm đếm, chênh lệch bằng thực đếm trừ số sổ và lịch sử lần sửa [D].

2. Khi nộp, kiểm tra đủ lô và đối chiếu từ lúc mở đến lúc đếm rồi từ lúc đếm đến hiện tại. Đủ căn cứ thì chuyển PENDING_APPROVAL [E–F].

3. Khi duyệt, kiểm tra lại, cộng chênh lệch vào lượng hiện tại từng lô, cộng tổng chênh lệch vào nguyên liệu rồi chốt COMPLETED [G–H].

## 6. Luồng thay thế

Lô phát sinh trong phạm vi có thể thêm với phiên bản 0, lượng mở 0 và mốc mở lấy từ dòng cùng nguyên liệu. ADMIN được từ chối cả ba trạng thái đang xử lý, ghi người, thời gian, lý do và chuyển REJECTED. Chỉ NEEDS_INVESTIGATION được mở lại về DRAFT, xóa số đếm hiện hành, tăng phiên bản và giữ lịch sử [C–D,I].

## 7. Luồng ngoại lệ

Phiên hoặc lô ngoài phạm vi ghi không tìm được trả 404. Mốc hoặc phiên bản cũ, thiếu dòng khi nộp trả 409. Tổng lô lệch sổ, biến động không chứng minh được, chênh khác 0 với UNEXPLAINED hoặc VERIFIED_WASTE, hay chênh âm kèm WASTE sau đếm đều dẫn tới điều tra. Khi duyệt, thiếu lô cũng chuyển NEEDS_INVESTIGATION và trả blockedForInvestigation thay vì điều chỉnh [D–G].

## 8. Quy tắc nghiệp vụ và validation

Lượng từ 0 đến 99.999.999.999,999, tối đa 3 số lẻ. Số 0 khác chưa đếm. Ghi đếm cần lý do và nhóm nguyên nhân, từ chối hoặc mở lại cần lý do. WRONG_LOT cần đúng hai lô thay đổi cùng nguyên liệu, đều chọn sai lô, tổng bằng 0 và cả hai còn dùng được. Chặn lô âm, tổng âm, tổng hoặc phần dùng được thấp hơn lượng giữ [B,F–H].

## 9. Dữ liệu đọc và ghi

Đọc StockCount, Ingredient, IngredientBatch và InventoryTransaction theo movementSeq. Ghi StocktakeEntry, StocktakeEntryHistory, StocktakeRequest và phiên. Khi duyệt, mỗi chênh khác 0 tạo ADJUSTMENT có dấu, giá trị bằng chênh nhân giá lô làm tròn 2 số, tham chiếu Stocktake hoặc StocktakeTransfer [C–H,J].

## 10. Trạng thái trước và sau

DRAFT → PENDING_APPROVAL → COMPLETED khi đủ điều kiện. Nếu chuyển lô, tổng tồn không đổi. Nguyên liệu có điều chỉnh tăng rowVersion. Nộp, từ chối và mở lại không ghi bút toán điều chỉnh [E,G–I].

## 11. Transaction và rollback

Mỗi lệnh ghi chạy trong giao dịch riêng, khóa nguyên liệu theo thứ tự và khóa phiên. Ngoại lệ hủy thay đổi của lệnh. Chuyển điều tra là nhánh trả kết quả và lưu trạng thái [C–J].

## 12. Concurrency, retry và idempotency

Đối chiếu UUID với phiên, hành động, người gửi và mã băm nội dung. Khớp trả chi tiết hiện tại kèm replayed, khác trả 409. Bút toán còn có khóa theo phiên và dòng. Web có đường đọc lại khi chưa rõ kết quả [A,D–J].

## 13. Kết quả nghiệp vụ

HTTP 200 có thể là yêu cầu điều tra. Chỉ duyệt mới hoàn tất, không phát lại và không bị chặn mới gọi STOCKTAKE_APPROVED sau giao dịch. Chưa có căn cứ rằng mỗi lần duyệt đều tạo yêu cầu mua [B,G–H].

## 14. Quan hệ với nghiệp vụ khác

Đối chiếu [lượt 4](../../_work/phase3_traceability.md#kho4). IMPORT nguyên liệu của BF-030, CONSUME của BF-032 và WASTE của BF-033 thuộc nhóm cộng theo dấu. RESERVE, RELEASE, CANCEL không cộng vào biến động vật lý. Sự kiện duyệt liên quan BF-065 [C,F,H].

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/admin/AdminInventoryPage.tsx:861-861 — LegacyAdminInventoryPage()`, `apps/web/src/pages/admin/AdminStocktakesPage.tsx:54-98 — AdminStocktakesPage(), perform()`, `apps/web/src/pages/admin/AdminStocktakesPage.tsx:120-159 — refresh(), saveCount()`, `apps/web/src/pages/admin/AdminStocktakesPage.tsx:221-228 — AdminStocktakesPage()`
- [B] `apps/api/src/index.ts:83-83 — app.use()`, `apps/api/src/modules/inventory/stocktake.route.ts:14-53 — stocktakeRoutes.get(), stocktakeRoutes.post()`, `apps/api/src/modules/inventory/stocktake.validator.ts:3-28 — stocktakeEntrySchema, stocktakeDecisionSchema`
- [C] `apps/api/src/modules/inventory/stocktake.service.ts:17-46 — lockIngredients(), readSession(), see(), countPermission()`, `apps/api/src/modules/inventory/stocktake.service.ts:85-110 — details()`, `apps/api/src/modules/inventory/stocktake.service.ts:142-191 — list(), get()`
- [D] `apps/api/src/modules/inventory/stocktake.service.ts:193-242 — save()`
- [E] `apps/api/src/modules/inventory/stocktake.service.ts:245-265 — submit()`
- [F] `apps/api/src/modules/inventory/stocktake.service.ts:112-132 — track(), prove()`, `apps/api/src/modules/inventory/stocktake.service.ts:396-432 — examine()`
- [G] `apps/api/src/modules/inventory/stocktake.service.ts:267-315 — approve()`
- [H] `apps/api/src/modules/inventory/stocktake.service.ts:316-346 — approve(), scanCommittedBusinessEvent()`
- [I] `apps/api/src/modules/inventory/stocktake.service.ts:349-390 — reject(), reopen()`
- [J] `apps/api/src/modules/inventory/stocktake.service.ts:48-61 — action()`, `apps/api/src/modules/inventory/stocktake.service.ts:135-139 — controlled()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[DRAFT] --> B[Ghi và nộp số đếm]
B -->|Thiếu lô| A
B -->|Cần điều tra| C[NEEDS_INVESTIGATION]
B -->|Đủ căn cứ| D[PENDING_APPROVAL]
D -->|Dữ liệu thiếu hoặc mâu thuẫn| C
C -->|Mở lại| A
D -->|Duyệt hợp lệ| E[Điều chỉnh và chốt COMPLETED]
A -->|Từ chối| F[REJECTED]
C -->|Từ chối| F
D -->|Từ chối| F
```
