# BF-027 — Quản lý topping

Nhóm: ADMINISTRATIVE · Mức độ: IMPORTANT (lựa chọn bán kèm) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên duy trì topping và nguyên liệu đi kèm để khách có thể chọn thêm khi đặt.

## 1. Mục đích, actor và trigger

API-only E056–E058 cho ghi; authMiddleware và ADMIN. API đọc topping công khai.

## 2. Điều kiện thực hiện

Tạo/sửa kiểm schema và nguyên liệu liên quan; lượng quy đổi về đơn vị cơ sở.

## 3. Các bước xử lý

API tạo/sửa topping trong transaction. Khi xóa, nếu topping đã nằm trong dòng đơn thì đặt isActive=false; nếu chưa dùng thì xóa bản ghi.

## 4. Quy tắc và phân quyền

API kiểm quyền trước khi thay đổi dữ liệu; chỉ mô tả cơ chế có bằng chứng dưới đây.

## 5. Dữ liệu và kết quả

Đọc/ghi Topping và ToppingIngredient, kiểm OrderItemTopping. Liên hệ BF-009/BF-010 và BR-Q06 về UI chọn topping.

## 6. Ngoại lệ quan trọng

Topping thiếu trả 404. Chưa xác nhận UI quản trị gọi API ghi; giữ U07.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/recipe/recipe.route.ts:58 — toppingRoutes.post()`; `apps/api/src/modules/recipe/recipe.service.ts:397 — createTopping()`; `apps/api/src/modules/recipe/recipe.service.ts:439 — updateTopping()`; `apps/api/src/modules/recipe/recipe.service.ts:491 — deleteTopping()`
