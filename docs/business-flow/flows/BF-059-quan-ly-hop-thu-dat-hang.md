# BF-059 — Quản lý hộp thư đặt hàng

Nhóm: ADMINISTRATIVE · Mức độ: CRITICAL (quyền gửi thư mua hàng) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Quản trị viên kiểm tra kết nối, kích hoạt hoặc đổi thông tin đăng nhập hộp thư dùng gửi đơn mua.

## 1. Mục đích, actor và trigger

ADMIN từ W42; router email-account GET/verify/activate/credential/history đều adminOnly.

## 2. Điều kiện thực hiện

Kiểm kết nối bị giới hạn tần suất; kích hoạt và đổi mật khẩu ứng dụng cần khóa mã hóa cấu hình. Có thể dùng proof còn hiệu lực hoặc xác minh SMTP lại.

## 3. Các bước xử lý

Verify kết nối SMTP và cấp proof. Activate mã hóa credential, kích hoạt nguyên tử theo expectedConfigurationVersion và ghi audit; đổi credential của hộp thư đang hoạt động cũng xác minh rồi mã hóa.

## 4. Quy tắc và phân quyền

Quyền API kiểm soát thao tác ghi; chỉ khẳng định hành vi được chỉ ra trong bằng chứng bên dưới.

## 5. Dữ liệu và kết quả

Đọc/ghi EmailAccount và audit. BF-050 dùng hộp thư đã kích hoạt để gửi; BF-060 quản lý store.email khi chưa có hộp thư hoạt động.

## 6. Ngoại lệ quan trọng

Thiếu khóa mã hóa hoặc hộp thư đang hoạt động cho cập nhật bị từ chối. Kiểm kết nối thành công chưa chứng minh thư PO đã chuyển phát; giữ điểm BF-050/BF-051.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/email-account/email-account.route.ts:21 — router.get()`; `apps/api/src/modules/email-account/email-account.service.ts:317 — verify()`; `apps/api/src/modules/email-account/email-account.service.ts:365 — activate()`; `apps/api/src/modules/email-account/email-account.service.ts:433 — updateCredential()`

## 8. Sơ đồ luồng

```mermaid
flowchart LR
 A[ADMIN] --> B[API kiểm quyền và dữ liệu]
 B --> C[Dịch vụ áp dụng quy tắc]
 C --> D[(Dữ liệu)]
 C --> E[Phản hồi hoặc lỗi]
```
