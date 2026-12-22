# BF-043 — Quản lý nguồn cung sản phẩm

Nhóm: ADMINISTRATIVE · Mức độ: IMPORTANT (điều khoản nguồn hàng) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên liên kết mặt hàng với nhà cung cấp, lưu giá và chứng cứ điều khoản cung ứng.

## 1. Mục đích, actor và trigger

ADMIN từ W30 và panel nguồn cung; API ghi liên kết và bằng chứng adminOnly.

## 2. Điều kiện thực hiện

Liên kết nguyên liệu yêu cầu nguyên liệu hoạt động, cặp nhà cung cấp–nguyên liệu chưa có; giá sau quy đổi phải nằm trong giới hạn.

## 3. Các bước xử lý

API tạo/sửa/xóa liên kết. Đường with-evidence lưu mapping và bằng chứng trong cùng transaction Serializable; API riêng lưu bằng chứng cho liên kết đã có.

## 4. Quy tắc và phân quyền

Quyền API kiểm soát thao tác ghi; chỉ khẳng định hành vi được chỉ ra trong bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi SupplierProduct hoặc SupplierIngredient và SupplierSupplyEvidence. BF-046/BF-049/BF-069 dùng nguồn cung ở các bước sau.

## 6. Ngoại lệ quan trọng

Không cho đổi danh tính hai đầu của liên kết nguyên liệu khi sửa. Chưa suy ra gợi ý điều khoản do agent được tự động chấp nhận.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/supplier/supplier.route.ts:65 — supplierProductRoutes.post()`; `apps/api/src/modules/supplier/supplier.route.ts:72 — supplierProductRoutes.post()`; `apps/api/src/modules/supplier/supplier.service.ts:340 — createSupplierProduct()`; `apps/api/src/modules/supplier/supplier.service.ts:396 — updateSupplierProduct()`
