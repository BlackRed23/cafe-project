# BF-033 · Ghi nhận hao hụt

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi phải bỏ nguyên liệu, nhân viên chọn lý do và lượng mất. Có thể chỉ rõ lô hoặc để hệ thống chọn theo hạn. Sổ kho giảm và ghi giá trị phần bỏ theo từng lô [B,G–H].

## 1. Mục đích nghiệp vụ

Phản ánh phần nguyên liệu mất, hỏng hoặc đã pha nhưng khách hủy. Đây là lượng bỏ có lý do, khác lượng giao cho người nhận dùng nội bộ [B,H].

## 2. Actor và phân quyền

ADMIN và STAFF được ghi hao hụt. API yêu cầu đăng nhập, thiếu xác thực trả 401, sai vai trò trả 403. Đính chính riêng cần ADMIN [A,F].

## 3. Điều kiện thực hiện

Nguyên liệu chưa xóa. Web kiểm tra lượng hữu hạn dương trong mức khả dụng và giới hạn lô nếu chọn. API so với tồn sổ trừ phần giữ, không thấy xét isActive hoặc chỉ lấy lô dùng được [B,D,G].

## 4. Trigger

Từ danh sách nguyên liệu, xác nhận gửi POST /api/ingredients/:id/waste gồm lượng, đơn vị gốc, nguyên nhân, tùy chọn lô và ghi chú [A–C].

## 5. Luồng chính

Máy chủ tạo mã sự kiện, khóa nguyên liệu, đổi lượng, so giới hạn và tìm lô. Phân bổ xong mới trừ từng lô, ghi WASTE rồi trừ tổng. Sau commit gọi quét [E,G–I].

## 6. Luồng thay thế

Chỉ định lô thì chỉ dùng lô đó. Bỏ trống thì xét mọi lô còn dương, kể cả lô hết hạn hoặc cách ly. Thứ tự và cách cộng chi phí như [BF-032](BF-032-xuat-dung-noi-bo.md) mục 6 và 9. Tên tùy chọn trên web không xác nhận bộ lọc trạng thái của API [B,D–E,G].

## 7. Luồng ngoại lệ

Không thấy nguyên liệu hoặc lô đã chọn trong tập còn dương trả 404. Vượt phần chưa giữ hoặc lô được chọn không đủ trả 400, không chuyển sang lô khác. Đầu vào dương rất nhỏ có thể làm tròn về 0, khi qua các điều kiện khác thì phân bổ rỗng, chi phí 0, vẫn đi tới cập nhật phiên bản và gọi quét [C,E,G–H].

## 8. Quy tắc nghiệp vụ và validation

EXPIRED hết hạn (mặc định), DAMAGED hư hỏng hoặc đổ vỡ, STAFF_ERROR pha chế hoặc thao tác sai, CUSTOMER_CANCELLED khách hủy sau pha. Schema ép lượng thành số dương, đơn vị tùy chọn, lý do theo enum, batchId có thể null, ghi chú tối đa 1.000 ký tự. Quy đổi làm tròn 3 số lẻ [B–C,E].

## 9. Dữ liệu đọc và ghi

Đọc Ingredient và lô còn dương. Ghi InventoryTransaction WASTE lượng âm từng lô, đơn giá lô, thành tiền, wasteReason, ghi chú hoặc lý do mặc định, người ghi và cùng referenceId loại Waste [D,G–H].

## 10. Trạng thái trước và sau

Lô i giảm qᵢ, tổng Q thành Q − q, phiên bản tăng 1. Không thấy thay đổi giữ chỗ hoặc giá bình quân. Giá trị hao hụt là tổng thành tiền từng dòng [E,H].

## 11. Transaction và rollback

Khóa Ingredient FOR UPDATE, thay đổi lô, lịch sử và tổng trong cùng giao dịch. Lỗi trong giao dịch làm rollback. Lỗi quét sau commit được bắt riêng [G–H].

## 12. Concurrency, retry và idempotency

Web khóa lúc gửi. API dùng UUID mới mỗi lần gọi, không thấy tra lại yêu cầu hao hụt cũ. Khóa dòng tuần tự hóa ghi, chưa chứng minh có chống ghi lần hai khi gửi lại [B–C,G].

## 13. Kết quả nghiệp vụ

HTTP 200 trả nguyên liệu, wastedQuantityBase và totalWasteCost. Web báo chi phí rồi tải lại. INGREDIENT_WASTE dùng mã sự kiện chung, không đảm bảo Agent thực hiện tác vụ tiếp theo [A–B,H–I].

## 14. Quan hệ với nghiệp vụ khác

BF-035 cho ADMIN ghi bù từng giao dịch gốc có lô qua POST /api/ingredients/:id/transactions/:transactionId/corrections. Kiểm tra mã, giao dịch gốc khác 0, chưa bù, giới hạn tồn và giữ chỗ. Đảo dấu lượng, cập nhật lô và tổng, ghi ADJUSTMENT theo giá gốc trỏ dòng cũ. Chưa thấy sửa trực tiếp hoặc hủy cả nhóm. BF-038 yêu cầu CONSUME nên không dùng để nhận lại WASTE [F,J]. Xem [đối chiếu kho](../../_work/phase3_traceability.md#kho4).

## 15. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:67-68 — app.use()`, `apps/api/src/modules/auth/auth.middleware.ts:28-74 — createAuthMiddleware(), roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.route.ts:145-157 — roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.controller.ts:39-46 — recordWaste()`
- [B] `apps/web/src/pages/admin/AdminIngredientsPage.tsx:42-47 — WasteReason`, `apps/web/src/pages/admin/AdminIngredientsPage.tsx:472-507 — handleWasteSubmit()`, `apps/web/src/pages/admin/AdminIngredientsPage.tsx:567-574 — openWasteModal()`, `apps/web/src/pages/admin/AdminIngredientsPage.tsx:1023-1065 — AdminIngredientsPage()`, `apps/web/src/api/ingredients.api.ts:119-124 — recordWaste()`
- [C] `apps/api/src/modules/ingredient/ingredient.validator.ts:99-107 — wasteIngredientSchema`, `packages/database/prisma/schema/inventory.prisma:16-21 — WasteReason`
- [D] `apps/api/src/modules/ingredient/ingredient.repository.ts:12-21 — ingredientInclude`, `apps/api/src/modules/ingredient/ingredient.repository.ts:84-89 — findById()`, `apps/api/src/modules/ingredient/ingredient.service.ts:39-48 — toIngredientDto()`, `apps/api/src/common/ingredient-batch-availability.ts:2-11 — isIngredientBatchUsable()`
- [E] `apps/api/src/common/unit-conversion.ts:13-69 — getUnitConversionFactor(), convertToBaseQuantity()`, `apps/api/src/common/ingredient-cost.utils.ts:89-162 — sortBatchesForFifo(), allocateFifoBatches()`
- [F] `apps/api/src/modules/ingredient/ingredient.route.ts:60-64 — roleMiddleware()`, `apps/api/src/modules/inventory/inventory-correction.service.ts:5-52 — compensate()`, `apps/api/src/modules/ingredient/ingredient-lot.service.ts:103-109 — returnStock()`
- [G] `apps/api/src/modules/ingredient/ingredient.service.ts:526-559 — recordWaste()`
- [H] `apps/api/src/modules/ingredient/ingredient.service.ts:561-605 — recordWaste()`
- [I] `apps/api/src/modules/agent/agent.client.ts:850-870 — scanCommittedBusinessEvent()`
- [J] `apps/api/src/modules/ingredient/ingredient.validator.ts:49-52 — correction`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Chọn lý do và lượng] --> B{Đủ tồn chưa giữ}
B -->|Không| C[Từ chối]
B -->|Có| D{Chọn lô}
D -->|Có| E[Chỉ lô đã chọn]
D -->|Không| F[Mọi lô còn dương theo hạn]
E --> G{Đủ lượng}
F --> G
G -->|Không| C
G -->|Có| H[Ghi WASTE theo phân bổ và cập nhật tổng]
H --> I[Commit rồi quét sự kiện]
```
