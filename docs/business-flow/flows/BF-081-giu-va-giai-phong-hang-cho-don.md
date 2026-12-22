# BF-081 — Giữ và giải phóng hàng cho đơn

Nhóm: AUTOMATED · Mức độ: CRITICAL (tính đúng tồn khả dụng) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi tạo đơn, hệ thống giữ hàng hoặc nguyên liệu; khi bắt đầu chuẩn bị thì dùng phần đã giữ, khi hủy đúng thời điểm thì nhả phần giữ.

## 1. Actor, trigger và quyền

Tự động trong tạo đơn BF-010/BF-079 và đổi trạng thái BF-012; không có scheduler riêng.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Món pha chế phải đủ nguyên liệu khả dụng sau trừ reserved và lô không dùng được; hàng đóng gói phải đủ lô còn hạn. Chỉ finalize khi chưa stockDeductedAt và chuyển PREPARING; chỉ release khi chưa trừ kho và hủy từ PENDING/PROCESSING.

## 3. Chuỗi xử lý

Trong transaction tạo đơn, tăng Ingredient.reserved hoặc Inventory.reservedStock có điều kiện, ghi InventoryTransaction. updateStatus kiểm version/status, gọi consumeReservedOrder hoặc releaseReservedOrder, ghi OrderOperation.

## 4. Quy tắc và trạng thái

Đọc Product, Recipe, IngredientBatch/InventoryBatch và Order. Ghi reserved, tồn thực khi tiêu hao, InventoryTransaction/OrderOperation. Logic nguồn tồn ở BF-008/BF-029; BF-019 có thể gọi hủy tự động, BF-083 xử lý tiền độc lập.

## 5. Dữ liệu và tác động

Trạng thái và đối tượng thay đổi được nêu trong chuỗi xử lý; kết quả runtime chưa chạy nên chỉ xác nhận đường mã.

## 6. Ngoại lệ, retry và giới hạn

Thiếu tồn hoặc lệch tổng lô làm tạo đơn thất bại và transaction rollback. updateStatus có khóa/điều kiện version; không coi hàng đã trừ có thể nhả lại bằng nhánh hủy sớm. Runtime NOT_RUN nên chưa kết luận mọi cuộc đua đã được kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/order/order.repository.ts:804 — create()`; `apps/api/src/modules/order/order.repository.ts:859 — create()`; `apps/api/src/modules/order/order.repository.ts:1014 — updateStatus()`; `apps/api/src/modules/order/order.repository.ts:1130 — consumeReservedOrder()`; `apps/api/src/modules/order/order.repository.ts:1132 — releaseReservedOrder()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Điều kiện}
 C -->|đủ| P[Xử lý]
 C -->|thiếu| H[Giữ hoặc từ chối]
 P --> D[(Dữ liệu)]
```
