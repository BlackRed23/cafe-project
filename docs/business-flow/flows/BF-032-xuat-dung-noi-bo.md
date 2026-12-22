# BF-032 · Xuất dùng nội bộ

CORE · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên ghi lượng nguyên liệu quán sử dụng ngoài đơn bán, người nhận và mục đích. Kho chỉ xuất phần còn dùng được sau khi chừa hàng đã giữ. Nếu phải lấy từ nhiều lô, từng phần có chi phí riêng [A–E].

## 1. Mục đích nghiệp vụ

Theo dõi người nhận, mục đích và giá trị tiêu dùng nội bộ, tránh trừ lại khi xác nhận cùng yêu cầu [G–H].

## 2. Actor và phân quyền

ADMIN trên chi tiết nguyên liệu. API kiểm tra đăng nhập và vai trò trước khi nhận nội dung, thiếu đăng nhập trả 401, sai quyền trả 403 [A–B].

## 3. Điều kiện thực hiện

Giao dịch mới cần nguyên liệu chưa xóa và đang hoạt động. Web yêu cầu xác nhận, lượng dương không vượt tồn khả dụng, có mục đích và người nhận [B,G].

## 4. Trigger

IngredientOperations gửi POST /api/ingredients/:id/internal-use kèm UUID, lượng, đơn vị gốc, mục đích và người nhận. Router lấy người thao tác từ phiên [A–B].

## 5. Luồng chính

Khóa nguyên liệu, đổi lượng, tra lần xuất cùng mã. Với lần mới, so tồn khả dụng, lọc lô, phân bổ, trừ từng lô rồi giảm tổng một lần và trả kết quả [D–E,G–H].

## 6. Luồng thay thế

Một lần xuất có thể dùng nhiều lô. Ưu tiên hạn gần nhất, lô không hạn sau cùng, tiếp theo ngày nhận tăng dần rồi ID. Mỗi lô lấy tối đa phần còn thiếu và lượng lô còn lại [E,H].

## 7. Luồng ngoại lệ

Không tìm thấy trả 404, lượng làm tròn về 0 hoặc thiếu tồn trả 400, ngừng hoạt động hoặc mã đã dùng khác nội dung trả 409. Không xuất một phần khi thiếu [E,G].

## 8. Quy tắc nghiệp vụ và validation

Schema strict, UUID, lượng hữu hạn dương tối đa 99.999.999.999,999, đơn vị 1–50 ký tự, mục đích 1–500, người nhận 1–200. Đổi về đơn vị gốc làm tròn 3 số lẻ. Gọi Q là tồn sổ, R là giữ chỗ, U là tổng lô dương AVAILABLE chưa hết hạn hoặc không hạn. Khả dụng = max(0, min(Q,U) − max(0,R)), làm tròn 3 số. Không thấy chặn riêng theo stockValid [C–E,G].

## 9. Dữ liệu đọc và ghi

Đọc Ingredient, IngredientBatch và giao dịch trước. Ghi mỗi lô một InventoryTransaction CONSUME âm, InternalUsage cùng requestId, người thực hiện, lý do JSON chứa mục đích, người nhận và lượng gốc. Thành tiền từng dòng bằng lượng lấy nhân giá lô làm tròn 4 số, kết quả làm tròn 2 số rồi cộng [E,G–H].

## 10. Trạng thái trước và sau

Lô i giảm qᵢ, Q giảm tổng qᵢ, rowVersion tăng 1. Không thấy đổi giữ chỗ hoặc tính lại giá vốn bình quân [H].

## 11. Transaction và rollback

Khóa Ingredient FOR UPDATE và ghi trong một giao dịch. Lỗi trong giao dịch hủy các thay đổi lô, lịch sử và tổng tồn [G–H].

## 12. Concurrency, retry và idempotency

Web khóa lúc gửi, giữ mã cho lần thử lại trừ khi thành công hoặc lỗi 4xx khác 409. API tra theo nguyên liệu, InternalUsage và UUID trước kiểm tra hoạt động. Phải khớp người thao tác, loại CONSUME, lý do và tổng lượng đã trừ. Khớp trả replayed, không trừ thêm [B,G].

## 13. Kết quả nghiệp vụ

HTTP 200 trả nguyên liệu, consumedQuantityBase, totalCost, transactionIds và cờ phát lại. Web báo kết quả và tải lại. Không thấy gọi quét Agent trong confirm [A–B,G–H].

## 14. Quan hệ với nghiệp vụ khác

BF-030 tạo lô. BF-033 ghi mất mát theo nguyên nhân. BF-038 xét nhận lại theo dòng CONSUME âm có lô, BF-035 có đường đính chính riêng [F]. Xem [đối chiếu kho](../../_work/phase3_traceability.md#kho4).

## 15. Bằng chứng mã nguồn

- [A] `apps/api/src/index.ts:67-68 — app.use()`, `apps/api/src/modules/auth/auth.middleware.ts:28-74 — createAuthMiddleware(), roleMiddleware()`, `apps/api/src/modules/ingredient/ingredient.route.ts:30-30 — authMiddleware()`, `apps/api/src/modules/ingredient/ingredient.route.ts:86-89 — confirm()`
- [B] `apps/web/src/pages/admin/AdminIngredientDetailPage.tsx:120-124 — IngredientOperations`, `apps/web/src/features/ingredients/IngredientOperations.tsx:26-65 — execute(), submit()`, `apps/web/src/features/ingredients/ingredientFeedback.ts:23-23 — availableStock()`, `apps/web/src/api/ingredients.api.ts:43-45 — internalUse()`
- [C] `apps/api/src/modules/ingredient/ingredient.validator.ts:67-73 — ingredientInternalUseSchema`
- [D] `apps/api/src/modules/ingredient/ingredient.repository.ts:12-21 — ingredientInclude`, `apps/api/src/modules/ingredient/ingredient.repository.ts:84-89 — findById()`, `apps/api/src/modules/ingredient/ingredient.service.ts:39-48 — toIngredientDto()`, `apps/api/src/common/ingredient-batch-availability.ts:2-11 — isIngredientBatchUsable()`
- [E] `apps/api/src/common/unit-conversion.ts:13-69 — getUnitConversionFactor(), convertToBaseQuantity()`, `apps/api/src/common/ingredient-cost.utils.ts:89-162 — sortBatchesForFifo(), allocateFifoBatches()`
- [F] `apps/api/src/modules/ingredient/ingredient.route.ts:60-64 — roleMiddleware()`, `apps/api/src/modules/inventory/inventory-correction.service.ts:5-52 — compensate()`, `apps/api/src/modules/ingredient/ingredient-lot.service.ts:103-109 — returnStock()`
- [G] `apps/api/src/modules/ingredient/ingredient-internal-use.service.ts:9-38 — confirm()`
- [H] `apps/api/src/modules/ingredient/ingredient-internal-use.service.ts:39-55 — confirm()`

## 16. Sơ đồ nghiệp vụ

```mermaid
flowchart TD
A[Xác nhận người nhận và mục đích] --> B[Khóa nguyên liệu và đổi lượng]
B --> C{Mã yêu cầu}
C -->|Khớp| D[Trả lần trước]
C -->|Xung đột| E[Từ chối]
C -->|Mới| F{Đang hoạt động và đủ khả dụng}
F -->|Không| E
F -->|Có| G[Trừ theo hạn và ghi từng dòng CONSUME]
G --> H[Giảm tổng, commit và trả chi phí]
```
