# BF-082 — Ngắt phiên không còn hợp lệ

Nhóm: AUTOMATED · Mức độ: CRITICAL (bảo mật phiên) · Xác minh: VERIFIED_STATIC · Runtime: NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khi trình duyệt xác minh thấy phiên hết hạn hoặc tài khoản bị vô hiệu, hệ thống xóa thông tin đăng nhập cục bộ và chuyển về trạng thái chưa đăng nhập.

## 1. Actor, trigger và quyền

AuthProvider gọi GET /auth/me khi tải trang hoặc có auth:verify; auth:disabled có thể kích hoạt xử lý trực tiếp.

## 2. Điều kiện kích hoạt, bỏ qua và dừng

Kết quả /me 401 dẫn tới expired; 403 có thông điệp disabled hoặc user.isActive=false dẫn tới disabled. Lỗi mạng, 429, 5xx thử lại tối đa một lần rồi giữ unavailable.

## 3. Chuỗi xử lý

finish hủy yêu cầu, xóa user/access_token trong localStorage; expired chuyển /login?session=expired, disabled đặt state disabled.

## 4. Quy tắc và trạng thái

Các trạng thái, lịch và điều kiện ở trên là nhánh mã; cấu hình đang có hiệu lực và kết quả chạy thực tế chưa được kiểm chứng.

## 5. Dữ liệu và tác động

Đọc token/user ở browser và User từ /me; chỉ ghi trạng thái trình duyệt. Liên hệ BF-002/BF-003/BF-007; không chứng minh thu hồi JWT đã phát hành.

## 6. Ngoại lệ, retry và giới hạn

Business 401 khác chỉ yêu cầu xác minh lại, không tự ngắt phiên đã xác minh. Không coi lỗi mạng là phiên vô hiệu.

## 7. Bằng chứng mã nguồn

`apps/api/src/modules/auth/auth.routes.ts:16 — router.get()`; `apps/web/src/contexts/AuthProvider.tsx:24 — finish()`; `apps/web/src/contexts/AuthProvider.tsx:39 — verifySession()`; `apps/web/src/contexts/AuthProvider.tsx:103 — useEffect()`

## 8. Sơ đồ

```mermaid
flowchart LR
 T[Trigger] --> C{Điều kiện}
 C -->|đủ| P[Xử lý]
 C -->|không| S[Bỏ qua hoặc trả lỗi]
 P --> D[(Dữ liệu)]
 P --> R[Phản hồi hoặc log]
```
