# BF-028 — Quản lý nguyên liệu

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (đơn vị và dữ liệu kho) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên tạo, sửa hoặc gỡ hồ sơ nguyên liệu để nhập, pha chế và theo dõi tồn.

## 1. Mục đích, actor và trigger

ADMIN từ W22/W23; API đọc ADMIN/STAFF, ghi hồ sơ ADMIN.

## 2. Điều kiện thực hiện

Tạo kiểm danh mục INGREDIENT và SKU duy nhất. Khi đã có tồn hoặc tham chiếu, không được đổi đơn vị cơ sở; giá vốn gốc không được sửa khi đã có dữ liệu kho.

## 3. Các bước xử lý

Tạo ghi hồ sơ Ingredient với SKU, đơn vị cơ sở, giá vốn và ngưỡng; sửa khóa hàng trong transaction rồi cập nhật các trường được gửi.

## 4. Quy tắc và phân quyền

API kiểm quyền trước khi thay đổi dữ liệu; chỉ mô tả cơ chế có bằng chứng dưới đây.

## 5. Dữ liệu và kết quả

Đọc/ghi Ingredient, kiểm lô, giao dịch, recipe, topping, nguồn cung và phiếu mua. BF-030/BF-032/BF-033 xử lý biến động số lượng riêng.

## 6. Ngoại lệ quan trọng

Không tìm thấy ID trả 404; SKU trùng hoặc đổi đơn vị/giá vốn trái điều kiện bị chặn. Không coi sửa hồ sơ là nhập kho.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/ingredient/ingredient.route.ts:125 — ingredientRoutes.post()`; `apps/api/src/modules/ingredient/ingredient.service.ts:212 — create()`; `apps/api/src/modules/ingredient/ingredient.service.ts:243 — update()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm quyền và dữ liệu]
 B --> C[Dịch vụ áp dụng quy tắc]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
