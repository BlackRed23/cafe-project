# BF-036 — Điều chỉnh và đối chiếu tồn hàng

Nhóm: RECOVERY · Mức độ: CRITICAL (quyền truy cập hoặc toàn vẹn dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên nhập số đếm thực tế để sửa chênh lệch tồn; hệ thống kiểm số kỳ vọng trước khi ghi để tránh điều chỉnh trên bản đã đổi.

## 1. Actor, trigger và quyền

ADMIN từ W27/W29; POST /inventory/adjust hoặc /inventory/reconcile đều adminOnly.

## 2. Trạng thái bất thường và điều kiện

Reconcile yêu cầu actual khác expected. Với hàng đóng gói, chỉ sản phẩm requiresRecipe=false. Với nguyên liệu cần đúng lô, rowVersion và số lô kỳ vọng; không có phiếu kiểm kê đang mở, lô còn dùng được và không xâm phạm reserved.

## 3. Chuỗi xử lý

reconcileStock tính delta, tạo eventId từ nội dung và requestId. Hàng đóng gói gọi inventoryRepository.adjustStock; nguyên liệu khóa Ingredient, kiểm idempotencyKey, áp delta trong transaction. Sau commit, nếu không replay, phát sự kiện BF-065.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi Inventory hoặc Ingredient/Batch/InventoryTransaction; trả replayed, difference và requestId. Khác BF-035 phiếu chờ duyệt; liên hệ BF-029 và BF-039.

## 5. Transaction, xử lý trùng và thất bại

requestId đã dùng khác nội dung trả 409; tồn thay đổi, lô không dùng hoặc thiếu hàng giữ đều chặn. Lỗi Agent sau commit không rollback thay đổi tồn.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; điều kiện runtime và kết quả thực tế chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/inventory/inventory.route.ts:20 — inventoryRoutes.post()`; `apps/api/src/modules/inventory/inventory.route.ts:21 — inventoryRoutes.post()`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:29 — reconcileStock()`; `apps/api/src/modules/inventory/inventory-adjustment.service.ts:48 — reconcileStock()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc điều chỉnh]
 C -->|không| H[Từ chối hoặc giữ trạng thái]
 P --> D[(Dữ liệu)]
```
