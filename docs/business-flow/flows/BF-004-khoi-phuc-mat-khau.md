# BF-004 — Khôi phục mật khẩu

Nhóm: RECOVERY · Mức độ: CRITICAL (quyền truy cập hoặc toàn vẹn dữ liệu) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Người dùng quên mật khẩu yêu cầu thư đặt lại, rồi dùng mã còn hạn để tạo mật khẩu mới.

## 1. Actor, trigger và quyền

Khách dùng W05/W06; POST /auth/forgot-password và /auth/reset-password, không đòi phiên cũ.

## 2. Trạng thái bất thường và điều kiện

Email không có tài khoản hoạt động vẫn trả cùng thông báo. Với tài khoản hoạt động, tạo token ngẫu nhiên 32 byte có hạn, lưu và gửi thư. Reset cần token hợp lệ, mật khẩu mới theo validator.

## 3. Chuỗi xử lý

forgotPassword ghi reset token và gửi thư; resetPassword tìm token, băm mật khẩu sau trim rồi consumeResetToken để ghi mật khẩu và vô hiệu token.

## 4. Dữ liệu, trạng thái và quan hệ

Đọc/ghi User và reset token. Khác BF-006 đổi mật khẩu bằng phiên đang dùng; liên hệ BF-002 và BF-082. Không khẳng định JWT đang tồn tại bị thu hồi.

## 5. Transaction, xử lý trùng và thất bại

Token sai/hết hạn trả 400. Nếu gửi thư thất bại, mã có thể đã được lưu trước lỗi; chưa xác minh chuyển phát thực. Runtime NOT_RUN.

## 6. Giới hạn xác minh

Chỉ xác nhận đường mã đã dẫn; điều kiện runtime và kết quả thực tế chưa kiểm chứng.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/auth/auth.routes.ts:14 — router.post()`; `apps/api/src/modules/auth/auth.service.ts:216 — forgotPassword()`; `apps/api/src/modules/auth/auth.service.ts:232 — resetPassword()`; `apps/api/src/modules/auth/auth.repository.ts:78 — consumeResetToken()`

## 8. Sơ đồ

```mermaid
flowchart LR
 A[Actor] --> C{Quyền và điều kiện}
 C -->|đủ| P[Khôi phục hoặc điều chỉnh]
 C -->|không| H[Từ chối hoặc giữ trạng thái]
 P --> D[(Dữ liệu)]
```
