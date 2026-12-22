# BF-030 · Nhập kho trực tiếp

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi hàng về, người có quyền ghi lượng nhận, chi phí và thông tin lô. Kho tăng theo đơn vị đang quản lý, kể cả khi mua theo thùng. Giá vốn thay đổi theo cả hàng cũ và hàng mới [B–I].

## 1. Mục đích nghiệp vụ

Ghi tăng nguyên liệu hoặc hàng đóng gói ngoài bước nhận đơn mua. Thao tác ảnh hưởng đồng thời tồn và giá vốn [F–J].

## 2. Actor và phân quyền

API nguyên liệu cho ADMIN và STAFF, hàng đóng gói chỉ ADMIN. Thiếu xác thực trả 401, sai vai trò trả 403 [A].

## 3. Điều kiện thực hiện

Nguyên liệu phải tìm được theo ID chưa xóa, không thấy kiểm tra isActive tại bước nhập. Hàng đóng gói cần sản phẩm hoạt động với requiresRecipe bằng false [E,H].

## 4. Trigger

Danh sách nguyên liệu và kho gửi POST /api/ingredients/:id/import hoặc /api/inventories/import. Biểu mẫu giữ UUID cho lần thử lại khi mất phản hồi, lỗi máy chủ, 408 hoặc 429 [A–C].

## 5. Luồng chính

1. Chọn hàng và nhập số lượng, một trong đơn giá hoặc tổng tiền [B–D].
2. Máy chủ kiểm tra đơn vị, số lượng, hạn và đối chiếu lần nhập trước [E–I].
3. Với lần mới, tạo lô, ghi IMPORT, tăng tồn và tính lại giá vốn. Sau khi ghi thành công mới gọi xử lý sự kiện [F–K].

## 6. Luồng thay thế

Với bao bì nguyên liệu, web có thể gửi lượng đã đổi về đơn vị gốc, tổng tiền và ghi chú. Nếu gửi đơn vị khác, API đổi cùng nhóm khối lượng hoặc thể tích, ví dụ 1 kg = 1.000 g. Đơn vị giống nhau sau chuẩn hóa có hệ số 1. Hàng đóng gói nhận số nguyên trực tiếp hoặc lượng mua nhân hệ số SupplierProduct khớp sản phẩm và đơn vị đích [B–E,H].

## 7. Luồng ngoại lệ

Thiếu phân loại hạn cần thiết trả 409, nguyên liệu PERISHABLE thiếu hạn trả 400. Hàng đóng gói luôn cần hạn, mã lô trùng trong kho bị từ chối 409. Với lần mới, hạn nếu có phải sau hiện tại. Ngày chỉ có năm tháng ngày được hiểu lúc 0 giờ UTC+7. Trang chi tiết kho gửi thiếu requestId và chi phí theo schema, chưa xác minh kết quả trên trình duyệt [C–I,L].

## 8. Quy tắc nghiệp vụ và validation

UUID bắt buộc. Lượng nguyên liệu dương, tối đa 3 số lẻ cả sau đổi, tồn tối đa 99.999.999.999,999. Lượng nhập kho đóng gói sau đổi phải nguyên dương, tồn tối đa 2.147.483.647. Chi phí không âm. Tổng từ số tiền hoặc đơn giá nhân lượng đầu vào, làm tròn 2 số lẻ. Đơn giá gốc làm tròn 4 số. Bình quân dùng giá trị tồn cũ cộng giá trị nhập chia tổng lượng, nếu tồn cũ không dương dùng giá nhập [D–I,M].

## 9. Dữ liệu đọc và ghi

Đọc Ingredient hoặc Inventory và Product, thông tin quy đổi nếu mua theo quy cách. Tạo IngredientBatch với lượng nhận và còn lại bằng nhau, đơn giá, đơn vị nhận, nhà cung cấp nếu có, hoặc InventoryBatch với lượng và hạn. Mã do người dùng gửi hoặc sinh khi thiếu. InventoryTransaction dương lưu người nhập và chi phí, ManualImport trỏ lô nguyên liệu, InventoryImport trỏ UUID và legacyBatchId trỏ lô đóng gói [F–I].

## 10. Trạng thái trước và sau

Tồn Q thành Q + q. Nguyên liệu tăng rowVersion và đổi costPerBaseUnit, tính lại costPrice sản phẩm theo công thức đang hoạt động. Hàng đóng gói đổi thẳng Product.costPrice. Không thấy ghi giá bán tại các bước này [F–J].

## 11. Transaction và rollback

Mỗi nhánh khóa dòng tồn FOR UPDATE trong giao dịch. Lỗi chưa commit làm hủy nhóm ghi lô, tồn, lịch sử và giá vốn. Lỗi quét sau commit không đảo phiếu [F–K].

## 12. Concurrency, retry và idempotency

Khóa duy nhất có tiền tố ingredient-import hoặc inventory-import kèm UUID. Đối chiếu người, đối tượng, lượng, chi phí, ghi chú, hạn và mã lô nếu gửi. Nguyên liệu còn xét lượng và đơn vị nhận, nhà cung cấp. Khác trả 409, khớp trả lại trước kiểm tra hạn tương lai, bỏ qua ghi và sự kiện. Nhánh nguyên liệu thử tối đa 3 lần khi giao dịch bị hủy do xung đột thuộc nhóm được nhận diện, chờ 50 rồi 100 ms [F–I,N].

## 13. Kết quả nghiệp vụ

HTTP 200. Nguyên liệu trả tồn hiện tại, lô, số sản phẩm tính lại và replayed. Kho đóng gói trả tồn trước đọc ngoài giao dịch, tồn sau và cảnh báo theo ngưỡng, không suy ra tồn gốc của lần nhập đầu khi gửi lại. Lần mới gọi INGREDIENT_IMPORTED theo lô hoặc INVENTORY_IMPORTED theo UUID, nhánh đóng gói còn gọi ghi log [A,F–K].

## 14. Quan hệ với nghiệp vụ khác

Lô nguyên liệu là nguồn của BF-032 và BF-033. Quét cảnh báo có thể dừng khi không có thiếu hụt mới hoặc AI bị tắt. Chưa xác nhận tự tạo yêu cầu mua [K]. Xem [đối chiếu kho](../../_work/phase3_traceability.md#kho4).

## 15. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:67-68 — app.use()`, `apps/api/src/modules/auth/auth.middleware.ts:28-74 — createAuthMiddleware(), roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.route.ts:145-157 — roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.controller.ts:39-46 — importStock()`, `apps/api/src/modules/inventory/inventory.route.ts:13-19 — validateBody()`, `apps/api/src/modules/inventory/inventory.controller.ts:32-40 — importStock()`
- [B] `apps/web/src/pages/admin/AdminIngredientsPage.tsx:390-461 — handleImportSubmit()`, `apps/web/src/api/ingredients.api.ts:103-104 — importStock()`
- [C] `apps/web/src/pages/admin/AdminInventoryPage.tsx:367-416 — handleModalSubmit()`, `apps/web/src/api/inventory.api.ts:193-207 — importInventory()`
- [D] `apps/api/src/modules/ingredient/ingredient.validator.ts:75-97 — importIngredientSchema`, `apps/api/src/modules/inventory/inventory.validator.ts:3-33 — importInventorySchema`, `apps/api/src/modules/ingredient/ingredient.validator.ts:4-7 — cost`
- [E] `apps/api/src/modules/ingredient/ingredient.repository.ts:84-89 — findById()`, `apps/api/src/modules/ingredient/ingredient.service.ts:351-405 — importStock()`, `apps/api/src/common/unit-conversion.ts:13-57 — getUnitConversionFactor()`
- [F] `apps/api/src/modules/ingredient/ingredient.service.ts:410-524 — importStock()`
- [G] `apps/api/src/modules/inventory/inventory.repository.ts:143-232 — importStock()`
- [H] `apps/api/src/modules/inventory/inventory.service.ts:207-221 — ensureInventoryExists()`, `apps/api/src/modules/inventory/inventory.repository.ts:112-120 — findById()`, `apps/api/src/modules/inventory/inventory.service.ts:434-488 — importInventory()`
- [I] `apps/api/src/modules/inventory/inventory.service.ts:489-540 — importInventory()`
- [J] `apps/api/src/modules/recipe/recipe.service.ts:115-166 — recalculateCostsForIngredient(), recalculateProductCost()`
- [K] `apps/api/src/modules/agent/agent.client.ts:850-870 — scanCommittedBusinessEvent()`
- [L] `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx:172-176 — handleModalSubmit()`, `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx:228-235 — handleModalSubmit()`, `apps/web/src/pages/admin/AdminInventoryDetailPage.tsx:323-338 — handleOpenModal()`
- [M] `apps/api/src/common/ingredient-cost.utils.ts:12-66 — roundMoney2(), roundCost4(), calculateMovingAverageCost()`
- [N] `apps/api/src/common/pg-transaction-retry.ts:6-29 — retryAbortedPgTransaction()`, `packages/database/prisma/schema/inventory.prisma:118-119 — idempotencyKey`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Chọn hàng] --> B{Loại kho}
B -->|Nguyên liệu| C[Đổi đơn vị và xét yêu cầu hạn]
B -->|Đóng gói| D[Kiểm tra lượng nguyên và hạn]
C --> E{Đối chiếu mã trong giao dịch}
D --> E
E -->|Khác nội dung| F[Từ chối]
E -->|Khớp| G[Trả kết quả không cộng lại]
E -->|Mới| H{Hạn và tồn hợp lệ}
H -->|Không| F
H -->|Có| I[Ghi lô và lịch sử, tăng tồn, tính giá vốn]
I --> J[Commit rồi gọi quét]
```
