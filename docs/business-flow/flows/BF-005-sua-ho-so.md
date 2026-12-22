# BF-005 · Sửa hồ sơ

SUPPORTING · MINOR · VERIFIED_STATIC · Runtime NOT_RUN

Người đã đăng nhập có thể sửa tên và số điện thoại của mình. Trang gửi cả hai ô, kể cả số điện thoại để trống, rồi đọc lại hồ sơ. Email chỉ để xem. Nếu hai thẻ cùng sửa, lần lưu sau có thể đưa một ô về giá trị cũ dù người dùng chỉ định sửa ô kia. [A–D]

| Điểm đối chiếu | Hành vi và giới hạn |
|---|---|
| Mở trang W14 | /profile nằm trong CustomerLayout và ProtectedRoute. Khách chưa đăng nhập tới /login, ADMIN bị layout chuyển tới /admin/dashboard. Quyền API dựa trên [BF-002](BF-002-dang-nhap-va-nhan-dien-phien.md) §2, §8. [A,E] |
| Gửi và xác định chủ hồ sơ | Web bỏ khoảng trắng hai đầu, chặn tên trống, khóa hai ô lúc lưu. usersApi gọi PATCH /api/auth/profile. Backend dùng req.user.id, chỉ lấy name và phone, không chuyển id, email, role, isActive, avatar, password hay trường nội bộ từ body vào lệnh ghi. Không thấy đường chọn tài khoản khác qua hai trường này. [B,C,E] |
| Cập nhật một phần | Prisma cập nhật theo id. Bỏ name hoặc gửi chuỗi rỗng thì không ghi tên. Bỏ phone thì giữ nguyên, chuỗi rỗng được ghi và cột cho phép null. API không gắn schema đăng ký, không tự trim ở các hàm này. Tên toàn khoảng trắng là chuỗi có giá trị nếu gọi API trực tiếp. Không thấy kiểm trùng tên hay điện thoại, schema không đánh dấu hai trường này unique. So với [BF-001](BF-001-dang-ky-tai-khoan.md) §8–9. [C,E,F] |
| Kết quả | HTTP 200 trả user gồm id, email, name, phone, avatar, role. Trang không dùng trực tiếp kết quả này mà chờ loadMe. Khi /me thành công, AuthProvider ghi user vào localStorage và state, không cấp lại JWT. Khi đối tượng user đổi, biểu mẫu nạp lại cả hai ô, có thể thay bản nháp. Lỗi bị ném khi lưu đi vào thông báo thất bại. [B–E] |
| Giới hạn đồng bộ | loadMe dùng chung lần xác minh đang chạy. verifySession có thể chuyển sang unavailable mà không ném lỗi ra ngoài. Nhánh đặt saved sau await không tự chứng minh giao diện đã nhận dữ liệu mới. Chưa thấy hoàn tác ghi nếu lần đọc lại thất bại. [B,D] |

**Đánh giá cho Phase 4.** Chưa có căn cứ buộc tên hoặc số điện thoại phải duy nhất hay kết luận có thể nâng quyền. Cần xác nhận quy tắc giữ số liên hệ sau đăng ký và kỳ vọng khi chỉnh sửa đồng thời. Nếu yêu cầu giữ thay đổi độc lập ở từng ô thì cần xử lý việc gửi cả hai giá trị mà không đối chiếu phiên bản. Nếu giữ nguyên, thẻ cũ có thể ghi đè số mới hoặc lưu số trống. Đây là hệ quả có điều kiện của biểu mẫu, khác với việc API bỏ qua trường vắng mặt. [B,C,F]

### Bằng chứng

- [A] `apps/web/src/routes/AppRoutes.tsx:71-77 — AppRoutes()`, `apps/web/src/routes/AppRoutes.tsx:121-125 — AppRoutes()`, `apps/web/src/routes/ProtectedRoute.tsx:10-21 — ProtectedRoute()`, `apps/web/src/layouts/CustomerLayout.tsx:99-107 — CustomerLayout()`.
- [B] `apps/web/src/pages/ProfilePage.tsx:9-44 — ProfilePage(), handleSubmit()`, `apps/web/src/pages/ProfilePage.tsx:53-117 — ProfilePage()`, `apps/web/src/api/users.api.ts:38-40 — updateProfile()`.
- [C] `apps/api/src/modules/auth/auth.controller.ts:50-59 — updateProfile()`, `apps/api/src/modules/auth/auth.service.ts:106-109 — updateUserProfile()`, `apps/api/src/modules/auth/auth.repository.ts:38-46 — updateProfile()`.
- [D] `apps/web/src/contexts/AuthProvider.tsx:39-101 — loadMe(), verifySession()`, `apps/web/src/api/auth.api.ts:20-24 — getMe()`.
- [E] `apps/api/src/index.ts:61-61 — app.use()`, `apps/api/src/modules/auth/auth.routes.ts:17-17 — router.patch()`, `apps/api/src/modules/auth/auth.middleware.ts:28-58 — createAuthMiddleware()`, `apps/api/src/modules/auth/auth.service.ts:20-27 — toAuthUser()`.
- [F] `packages/database/prisma/schema/user.prisma:7-19 — User`, `apps/api/src/modules/auth/auth.validation.ts:4-14 — registerSchema`.
