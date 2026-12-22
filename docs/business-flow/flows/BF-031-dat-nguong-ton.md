# BF-031 — Đặt ngưỡng tồn

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (cảnh báo và kế hoạch mua) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên chọn mốc tồn tối thiểu, có thể xem gợi ý dựa trên tiêu thụ đã xác minh.

## 1. Mục đích, actor và trigger

ADMIN từ W27/W29; GET gợi ý và POST /inventory/threshold chỉ ADMIN.

## 2. Điều kiện thực hiện

Ngưỡng là số nguyên không âm. Gợi ý chỉ hỗ trợ hàng quản lý kho trực tiếp; thiếu lịch sử đủ tin cậy không khóa thao tác nhập ngưỡng thủ công.

## 3. Các bước xử lý

Service tính gợi ý từ 30 ngày tiêu thụ và thời gian giao của nguồn chính; khi lưu, so ngưỡng với gợi ý nếu có, ghi minThreshold và trả warnings.

## 4. Quy tắc và phân quyền

API kiểm quyền trước khi thay đổi dữ liệu; chỉ mô tả cơ chế có bằng chứng dưới đây.

## 5. Dữ liệu và kết quả

Đọc Inventory/Product, lịch sử nhu cầu và nguồn cung; ghi ngưỡng Inventory. BF-029/BF-067/BF-069 có thể dùng mốc này theo đường riêng.

## 6. Ngoại lệ quan trọng

Không có dữ liệu gợi ý đáng tin thì lưu ngưỡng cùng cảnh báo. Không coi gợi ý là chính sách mua đã duyệt.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/inventory/inventory.route.ts:17 — inventoryRoutes.get()`; `apps/api/src/modules/inventory/inventory.route.ts:24 — inventoryRoutes.post()`; `apps/api/src/modules/inventory/inventory.service.ts:600 — updateInventoryThreshold()`; `apps/api/src/modules/inventory/inventory.service.ts:630 — getInventoryThresholdSuggestion()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm quyền và dữ liệu]
 B --> C[Dịch vụ áp dụng quy tắc]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
