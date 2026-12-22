# BF-034 — Xử lý sự cố nguyên liệu

Nhóm: RECOVERY · Mức độ: CRITICAL (quyền truy cập hoặc toàn vẹn dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Nhân viên ghi số đếm thấp hơn sổ để quản trị viên xác minh hao hụt trước khi giảm tồn.

## 1. Actor, trigger và quyền

STAFF/ADMIN tạo và xem incident ở W23; chỉ ADMIN duyệt. API ingredientRoutes phân quyền từng route.

## 2. Trạng thái bất thường và điều kiện

Tạo incident khi actualQuantity < Ingredient.quantity. Duyệt chỉ StockCount PENDING một nguyên liệu, lượng hệ thống chưa đổi và số thực không thấp hơn reserved.

## 3. Chuỗi xử lý

create khóa Ingredient, tạo StockCount PENDING với systemQty, actualQty và variance. approve khóa Ingredient/StockCount, phân bổ thiếu theo FIFO, giảm từng lô, ghi InventoryTransaction và đổi Ingredient.quantity, StockCount COMPLETED trong transaction.

## 4. Dữ liệu, trạng thái và quan hệ

Trước duyệt không giảm tồn. Sau duyệt giảm tồn/lô và ghi giá trị từng giao dịch; BF-033 ghi hao hụt trực tiếp, BF-035 là phiếu điều chỉnh khác.

## 5. Transaction, xử lý trùng và thất bại

COMPLETED được trả lại khi duyệt lặp; thay đổi tồn kể từ lúc ghi incident trả 409 và cần đếm lại. Runtime NOT_RUN.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; điều kiện runtime và kết quả thực tế chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/ingredient/ingredient.route.ts:92 — ingredientRoutes.post()`; `apps/api/src/modules/ingredient/ingredient.route.ts:101 — ingredientRoutes.post()`; `apps/api/src/modules/ingredient/ingredient-incident.service.ts:9 — create()`; `apps/api/src/modules/ingredient/ingredient-incident.service.ts:32 — approve()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc điều chỉnh]
 C -->|không| H[Từ chối hoặc giữ trạng thái]
 P --> D[(Dữ liệu)]
```
