# BF-003 · Đăng xuất

SUPPORTING · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Đăng xuất đưa người dùng về trang đăng nhập và xóa thông tin tài khoản mà trang đang dùng. Các thẻ cùng dùng vùng lưu trữ này có thể nhận ra thay đổi. Chưa có bằng chứng thao tác đó đăng xuất mọi thiết bị. [A–E]

## 1. Mục đích nghiệp vụ

Kết thúc việc dùng tài khoản trên trình duyệt chung. CRITICAL vì lần sử dụng kế tiếp phải được tách khỏi danh tính trước. [B–D]

## 2. Actor và phân quyền

Người dùng chọn đăng xuất ở giao diện khách hoặc quản trị. Khi không xác minh được phiên, AuthProvider cũng có nút đăng xuất. Không thấy yêu cầu quyền riêng hay nhập lại mật khẩu. [A,B]

## 3. Điều kiện thực hiện

finish chỉ chạy nếu current(owner) đúng, tức trang chưa rời phiên, thế hệ phiên và token lưu trữ vẫn khớp. Không yêu cầu gọi /me thành công hay kiểm hạn JWT trước khi dọn. [B,C]

## 4. Trigger

CustomerLayout.handleLogout hoặc nút trong Header gọi logout → finish("logout"). CustomerLayout còn gọi navigate("/login") sau logout. [A,B]

## 5. Luồng chính

1. Ghi AUTH_LOGOUT qua console.info, gọi leaveSession đánh dấu rời phiên và tăng thế hệ. [B,C]

2. Dọn dữ liệu tạm, hủy yêu cầu xác minh đang theo dõi, xóa user và access_token. [B,C]

3. Đặt anonymous rồi thay địa chỉ bằng /login. [B]

## 6. Luồng thay thế

Sau khi đổi mật khẩu thành công, ChangePasswordPage đặt hẹn gọi logout sau ba giây. Trên trang khác, sự kiện storage hoặc pageshow làm sync so token, nếu khác thì rời phiên cũ, hủy xác minh và tải lại. [B,F]

## 7. Luồng ngoại lệ

Nếu phiên đã đổi, finish trả về trước khi xóa dữ liệu. Token hết hạn hoặc sai nhưng còn khớp vẫn có thể được xóa chủ động. Khi /me phát hiện phiên sai trước đó, nhánh expired dẫn tới trang đăng nhập có thông báo, nhánh disabled hiển thị trạng thái khóa. Xem [BF-002](BF-002-dang-nhap-va-nhan-dien-phien.md) §10. [B,C]

## 8. Quy tắc nghiệp vụ và validation

Đăng xuất chủ động là thao tác phía web. Router auth đã kiểm tra không khai báo logout hay revoke. Không thấy yêu cầu kết thúc phiên Google, thu hồi JWT hoặc xóa phiên trên thiết bị khác trong đường gọi này. [A,B,E]

## 9. Dữ liệu đọc và ghi

Đọc token và thế hệ. Xóa localStorage gồm user, access_token, admin_local_toasts. sessionStorage chỉ xóa nhóm lịch sử và thông báo tạm, phiên quét Agent, phân tích tồn và ý định tạo đơn theo mẫu khóa trong clearTransient. Không thấy ghi DB từ logout. [B,C,E]

## 10. Trạng thái trước và sau

Trang cũ chuyển sang trạng thái rời phiên. Khi trang mới không đọc được token vì khóa đã xóa, AuthProvider khởi tạo anonymous. Một thẻ khác chỉ xử lý thay đổi khi nhận sự kiện và phát hiện token khác. [B,C]

## 11. Transaction và rollback

Các thao tác dọn chạy tuần tự tại trình duyệt. Không thấy transaction hay khôi phục dữ liệu đã xóa nếu thao tác lưu trữ gián đoạn. Hủy xác minh hoặc bỏ phản hồi cũ không chứng minh lệnh backend đã được hoàn tác. [B–D]

## 12. Concurrency, retry và idempotency

Sau leaveSession, current trả false cho chủ phiên cũ. Client chặn yêu cầu hoặc loại phản hồi thuộc phiên cũ. Không thấy cơ chế thử lại hay chờ máy chủ xác nhận đăng xuất. [B–D]

## 13. Kết quả nghiệp vụ

Trình duyệt không còn token cũ để tự gắn. Theo điều kiện ở BF-002 §8, nếu một bản JWT vẫn còn thì việc chấp nhận phụ thuộc xác minh JWT, tài khoản và quyền hiện tại. Không thấy kiểm dấu đăng xuất trong middleware. Chưa thử sử dụng lại token hay xác minh phạm vi nhiều thiết bị. [C–E]

## 14. Quan hệ với nghiệp vụ khác

BF-006 có điểm gọi sau đổi mật khẩu, BF-082 dùng chung finish với lý do khác. Sau khi mất danh tính, [BF-011](BF-011-theo-doi-don.md) §2 yêu cầu đăng nhập khi mở lại trang đơn cá nhân. [B,F]

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/layouts/CustomerLayout.tsx:101-104 — handleLogout()`, `apps/web/src/components/admin/Header.tsx:166-169 — Header(), logout()`
- [B] `apps/web/src/contexts/AuthProvider.tsx:15-36 — AuthProvider(), finish()`, `apps/web/src/contexts/AuthProvider.tsx:54-77 — verifySession()`, `apps/web/src/contexts/AuthProvider.tsx:103-123 — sync()`, `apps/web/src/contexts/AuthProvider.tsx:158-175 — AuthProvider(), logout()`
- [C] `apps/web/src/api/session.ts:22-51 — readToken(), current(), leaveSession(), clearTransient(), audit()`
- [D] `apps/web/src/api/client.ts:37-66 — interceptors.request.use(), interceptors.response.use()`
- [E] `apps/api/src/modules/auth/auth.routes.ts:9-20 — Router()`, `apps/api/src/modules/auth/auth.middleware.ts:28-52 — createAuthMiddleware()`, `apps/api/src/modules/auth/auth.service.ts:246-261 — getCurrentUser(), verifyAuthToken()`
- [F] `apps/web/src/pages/ChangePasswordPage.tsx:25-68 — handleSubmit(), logout()`

## 16. Sơ đồ nghiệp vụ

~~~mermaid
flowchart TD
A[Chọn đăng xuất] --> B{Còn đúng phiên?}
B -->|Không| C[Không xóa thông tin phiên mới]
B -->|Có| D[Rời phiên và dọn dữ liệu tạm]
D --> E[Hủy xác minh và xóa token cùng hồ sơ]
E --> F[Về trang đăng nhập]
E --> G[Thẻ khác phát hiện token thay đổi]
G --> H[Tải lại trang]
~~~
