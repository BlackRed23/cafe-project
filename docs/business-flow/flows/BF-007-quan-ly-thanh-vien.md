# BF-007 — Quản lý thành viên

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (quyền truy cập) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên tạo tài khoản nhân sự, sửa vai trò/trạng thái hoặc xóa tài khoản.

## 1. Mục đích, actor và trigger

ADMIN từ W40; API GET/POST/PUT/DELETE /users đều adminOnly.

## 2. Điều kiện thực hiện

Tạo cần mật khẩu, email không trùng; cập nhật/xóa cần ID hiện có. Không thể tự hạ quyền, tự khóa, tự xóa hoặc làm mất ADMIN hoạt động cuối cùng.

## 3. Các bước xử lý

API kiểm tra schema, service băm mật khẩu khi tạo/sửa. Sửa và xóa dùng transaction Serializable với retry lỗi giao dịch; trả dữ liệu công khai.

## 4. Quy tắc và phân quyền

Quyền API là ranh giới thực thi; thao tác UI không thay thế kiểm tra ở API. Chỉ mô tả các nhánh có bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi User. Tạo provider local; sửa role/isActive ảnh hưởng quyền truy cập tương lai. Quan hệ BF-002 về nhận diện phiên, BF-005/BF-006 là tự sửa hồ sơ/mật khẩu.

## 6. Ngoại lệ quan trọng

Email trùng trả 409. Chưa xác minh việc vô hiệu hóa JWT đã cấp khi đổi quyền hoặc khóa; giữ điểm chung BF-003/BF-002.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/user/user.route.ts:11 — router.get()`; `apps/api/src/modules/user/user.service.ts:29 — createUser()`; `apps/api/src/modules/user/user.service.ts:61 — updateUser()`; `apps/api/src/modules/user/user.service.ts:118 — deleteUser()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm tra quyền và đầu vào]
 B --> C[Dịch vụ xử lý]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
