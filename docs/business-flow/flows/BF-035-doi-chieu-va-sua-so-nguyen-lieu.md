# BF-035 — Đối chiếu và sửa sổ nguyên liệu

Nhóm: RECOVERY · Mức độ: CRITICAL (quyền truy cập hoặc toàn vẹn dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên xem chênh lệch sổ, lập phiếu đo lại lô; ADMIN duyệt, từ chối hoặc ghi bút toán đảo cho giao dịch đủ điều kiện.

## 1. Actor, trigger và quyền

STAFF/ADMIN xem đối chiếu và tạo phiếu; ADMIN duyệt, từ chối và đính chính giao dịch.

## 2. Trạng thái bất thường và điều kiện

Phiếu đo lô cần chênh lệch, requestId chưa dùng khác nội dung. Duyệt chỉ PENDING, lượng gốc của nguyên liệu/lô chưa đổi và không xâm phạm reserved. Bút toán đảo chỉ cho loại giao dịch đủ điều kiện, còn tồn/lô để đảo.

## 3. Chuỗi xử lý

Đối chiếu read-only dùng RepeatableRead và công khai baseline sổ chưa xác minh. Tạo phiếu PENDING; duyệt áp delta và ghi giao dịch rồi COMPLETED; từ chối đặt CANCELLED. compensate tạo giao dịch ADJUSTMENT ngược dấu, giữ giao dịch gốc.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi Ingredient, IngredientBatch, StockCount, InventoryTransaction. BF-036 là điều chỉnh trực tiếp theo số thực, BF-039 là phiên kiểm kê rộng hơn.

## 5. Transaction, xử lý trùng và thất bại

Duyệt lặp trả replayed; requestId mâu thuẫn trả 409, giao dịch gốc đã đảo bị từ chối. Khi thiếu tồn hoặc thay đổi row/lô phải đo lại.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; điều kiện runtime và kết quả thực tế chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/ingredient/ingredient.route.ts:36 — ingredientRoutes.get()`; `apps/api/src/modules/ingredient/ingredient.route.ts:40 — ingredientRoutes.post()`; `apps/api/src/modules/inventory/inventory-reconciliation.service.ts:5 — reconcileIngredientInventory()`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:119 — create()`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:154 — approve()`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:190 — reject()`; `apps/api/src/modules/inventory/inventory-correction.service.ts:8 — compensate()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc điều chỉnh]
 C -->|không| H[Từ chối hoặc giữ trạng thái]
 P --> D[(Dữ liệu)]
```
