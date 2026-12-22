# BF-042 — Quản lý nhà cung cấp

Nhóm: ADMINISTRATIVE · Mức độ: IMPORTANT (hồ sơ chọn nguồn) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên duy trì thông tin nhà cung cấp để chọn nơi mua hàng.

## 1. Mục đích, actor và trigger

ADMIN từ W30; API POST/PUT/DELETE /suppliers adminOnly; đọc cho vai trò được phép xem.

## 2. Điều kiện thực hiện

Sửa/xóa cần đối tác tồn tại. Xóa bị chặn khi còn liên kết mặt hàng, phiếu mua, PO, nhật ký agent hoặc bằng chứng cung ứng.

## 3. Các bước xử lý

Service chuẩn hóa liên hệ, email, địa chỉ; cập nhật/xóa dùng transaction Serializable và trả hồ sơ.

## 4. Quy tắc và phân quyền

Quyền API kiểm soát thao tác ghi; chỉ khẳng định hành vi được chỉ ra trong bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi Supplier; quan hệ BF-043 về liên kết mặt hàng, BF-045–BF-049 về chọn và đặt mua.

## 6. Ngoại lệ quan trọng

Khi có tham chiếu, trả 409 và gợi ý chuyển sang ngưng hoạt động; không suy ra đã ngừng tự động.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/supplier/supplier.route.ts:57 — supplierRoutes.post()`; `apps/api/src/modules/supplier/supplier.service.ts:273 — createSupplier()`; `apps/api/src/modules/supplier/supplier.service.ts:280 — updateSupplier()`; `apps/api/src/modules/supplier/supplier.service.ts:294 — deleteSupplier()`
