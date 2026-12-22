# BF-020 — Quản lý danh mục

Nhóm: ADMINISTRATIVE · Mức độ: IMPORTANT (phân nhóm dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên sắp xếp nhóm sản phẩm và nguyên liệu để dùng khi bán và quản lý kho.

## 1. Mục đích, actor và trigger

ADMIN từ W26; API POST/PUT/DELETE /categories adminOnly; GET quản trị cho ADMIN/STAFF, storefront riêng.

## 2. Điều kiện thực hiện

Danh mục có kind PRODUCT hoặc INGREDIENT. Khi sửa không đổi kind; tên phải duy nhất trong cùng kind.

## 3. Các bước xử lý

Tạo chuẩn hóa tên/mô tả, ghi category; sửa chỉ cập nhật trường được gửi; xóa kiểm sản phẩm, nguyên liệu và quy tắc hạn dùng còn tham chiếu.

## 4. Quy tắc và phân quyền

Quyền API là ranh giới thực thi; thao tác UI không thay thế kiểm tra ở API. Chỉ mô tả các nhánh có bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi Category. Liên hệ BF-021/BF-028 khi gán danh mục, BF-044 khi quy tắc hạn dùng tham chiếu.

## 6. Ngoại lệ quan trọng

Xóa bị từ chối 409 khi còn tham chiếu. Trùng tên trong cùng loại trả 409.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/category/category.route.ts:20 — router.get()`; `apps/api/src/modules/category/category.service.ts:124 — updateCategory()`; `apps/api/src/modules/category/category.service.ts:156 — deleteCategory()`
