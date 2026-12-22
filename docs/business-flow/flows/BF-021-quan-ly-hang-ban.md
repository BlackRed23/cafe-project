# BF-021 — Quản lý hàng bán

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (giá bán và điều kiện bán) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên tạo hoặc sửa món bán, gồm giá và thông tin dùng khi hiển thị cho khách.

## 1. Mục đích, actor và trigger

ADMIN từ W18/W20/W21; POST/PUT /products adminOnly, GET có authenticateReader.

## 2. Điều kiện thực hiện

Sản phẩm phải thuộc category PRODUCT; SKU được chuẩn hóa/tạo duy nhất. Body và ảnh qua middleware/validator.

## 3. Các bước xử lý

API lưu Product và có nhánh xử lý ảnh; kết quả trả ProductDto, trong đó điều kiện khả dụng của món pha chế được tính từ công thức và lô nguyên liệu.

## 4. Quy tắc và phân quyền

Quyền API là ranh giới thực thi; thao tác UI không thay thế kiểm tra ở API. Chỉ mô tả các nhánh có bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc Category, Product, công thức/kho khi dựng DTO; ghi Product và ảnh nếu có. BF-008 đọc món, BF-010 đặt hàng, BF-026 gắn công thức.

## 6. Ngoại lệ quan trọng

SKU trùng trả 409. Ghi ảnh có xử lý dọn bản tạm khi lỗi; không suy ra giao dịch ảnh và DB nguyên tử.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/product/product.route.ts:36 — router.post()`; `apps/api/src/modules/product/product.service.ts:207 — ensureCategoryExists()`; `apps/api/src/modules/product/product.service.ts:222 — ensureUniqueSku()`; `apps/api/src/modules/product/product.service.ts:58 — toProductDto()`; `apps/api/src/modules/product/product.service.ts:308 — createProduct()`; `apps/api/src/modules/product/product.service.ts:354 — updateProduct()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm tra quyền và đầu vào]
 B --> C[Dịch vụ xử lý]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
