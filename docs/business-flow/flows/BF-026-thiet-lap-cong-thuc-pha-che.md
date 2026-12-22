# BF-026 — Thiết lập công thức pha chế

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (định mức kho và giá vốn) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên tạo phiên bản công thức cho món pha chế và chọn phiên bản đang áp dụng.

## 1. Mục đích, actor và trigger

ADMIN từ W18/W19/W21; đọc/ước tính chi phí cho ADMIN/STAFF, tạo và kích hoạt chỉ ADMIN.

## 2. Điều kiện thực hiện

Sản phẩm phải là món cần công thức; nguyên liệu không được lặp. Kích hoạt yêu cầu công thức thuộc đúng sản phẩm, định mức dương và nguyên liệu đang hoạt động.

## 3. Các bước xử lý

API kiểm đầu vào, lưu phiên bản; khi kích hoạt dùng transaction, khóa sản phẩm, tắt bản đang áp dụng rồi bật bản chọn.

## 4. Quy tắc và phân quyền

API kiểm quyền trước khi thay đổi dữ liệu; chỉ mô tả cơ chế có bằng chứng dưới đây.

## 5. Dữ liệu và kết quả

Đọc Product/Ingredient/Recipe; ghi Recipe và RecipeItem. BF-021 định nghĩa món, BF-028 định nghĩa nguyên liệu, BF-008 và BF-010 dùng công thức hiệu lực.

## 6. Ngoại lệ quan trọng

Nguyên liệu không hợp lệ làm kích hoạt trả 409. Chưa kết luận tác động lên đơn cũ; không sao chép cơ chế trừ kho BF-010.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/recipe/recipe.route.ts:30 — productRecipeRoutes.post()`; `apps/api/src/modules/recipe/recipe.service.ts:258 — createVersion()`; `apps/api/src/modules/recipe/recipe.service.ts:345 — activateVersion()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm quyền và dữ liệu]
 B --> C[Dịch vụ áp dụng quy tắc]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
