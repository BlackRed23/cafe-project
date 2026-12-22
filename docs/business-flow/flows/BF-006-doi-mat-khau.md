# BF-006 · Đổi mật khẩu

SUPPORTING · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Người dùng nhập mật khẩu đang dùng và xác nhận mật khẩu mới. Khi máy chủ báo thành công, trang đợi ba giây rồi gọi đăng xuất. Liên kết đặt lại mật khẩu cũ mất dữ liệu đối chiếu. Việc các thiết bị khác có phải đăng nhập lại hay không thuộc điểm mở của BF-003. [A–F]

## 1. Mục đích nghiệp vụ

Thay mật khẩu cục bộ của chính tài khoản đang sử dụng. CRITICAL vì thay đổi thông tin dùng cho lần đăng nhập tiếp theo. Xem [BF-002](BF-002-dang-nhap-va-nhan-dien-phien.md) §5. [C–E]

## 2. Actor và phân quyền

W13 /change-password dùng ProtectedRoute, CustomerLayout chuyển ADMIN sang dashboard. W41 /admin/change-password dùng AdminRoute cho ADMIN hoặc STAFF. Cả hai dùng ChangePasswordPage. PATCH /api/auth/change-password chỉ gắn authMiddleware, không có ID đích trong đường dẫn. Controller lấy req.user.id và đúng hai trường mật khẩu. ID hoặc vai trò trong body không quyết định tài khoản được sửa. [A,C]

## 3. Điều kiện thực hiện

Cần phiên được chấp nhận theo BF-002 §8 và bản ghi User có mật khẩu cục bộ. Kiểm theo trường password, không chặn chỉ vì provider là Google. Tài khoản chưa có mật khẩu nhận hướng dẫn dùng quên mật khẩu. [C,D]

## 4. Trigger

handleSubmit kiểm các ô, gọi authApi.changePassword với currentPassword nguyên dạng và newPassword đã bỏ khoảng trắng hai đầu. Không gửi phần xác nhận. Client gắn Bearer theo BF-002. [B,C]

## 5. Luồng chính

1. Controller chặn thiếu giá trị. Dịch vụ đọc User bằng ID từ phiên và so mật khẩu hiện tại bằng bcrypt.compare. [C–E]

2. Kiểm độ dài, thành phần và sự khác biệt, băm giá trị mới đã trim bằng bcrypt với hệ số 10. [D]

3. Prisma ghi băm mới và đặt resetToken, resetTokenExpiresAt thành null trong một lần update. Controller trả HTTP 200 với thông báo. [C,E]

4. Trang chuyển sang trạng thái thành công và đặt hẹn logout sau 3.000 ms. [B,F]

## 6. Luồng thay thế

Hai đường vào dùng chung lệnh và phản hồi. Khi gọi API trực tiếp, chỉ nhận phản hồi đổi mật khẩu, bộ hẹn giờ đăng xuất nằm trong component web. [A–C]

## 7. Luồng ngoại lệ

Thiếu danh tính trả 401. Nếu bản ghi mất sau bước xác thực thì service có nhánh 404. Thiếu một trong hai giá trị, không có mật khẩu, sai mật khẩu cũ, mật khẩu mới không đạt hoặc trùng chuỗi gốc trả 400. Trang dừng tải và hiển thị thông báo lỗi, không đặt hẹn logout trong catch. Route không gắn validateBody, ép kiểu TypeScript không chứng minh kiểm kiểu lúc chạy. Chưa xác minh mọi đầu vào sai kiểu. [B–D,G]

## 8. Quy tắc nghiệp vụ và validation

UI yêu cầu ba ô không trống sau trim và hai lần nhập mới khớp sau trim. Web và API cùng kiểm mật khẩu mới sau trim dài 8–64, có chữ hoa, chữ thường, số và ký tự đặc biệt, chỉ cho chữ Latin ASCII, số và @$!%*?&# như [BF-001](BF-001-dang-ky-tai-khoan.md) §8. Kiểm khác mật khẩu cũ ở API so input.currentPassword với input.newPassword trước chuẩn hóa, trong khi bcrypt.hash dùng trimmedNew. [B,D]

## 9. Dữ liệu đọc và ghi

Đọc User theo id, chỉ ghi ba trường nêu ở §5. Phản hồi thành công không chứa mật khẩu, băm hoặc token. Các lỗi nghiệp vụ dùng thông báo cố định. observeHttp ghi siêu dữ liệu yêu cầu, lỗi 500 chung ghi loại lỗi, mã yêu cầu và trạng thái. Khi xác thực bị từ chối, nhánh SECURITY_DENIAL nếu bật ghi thông tin tương quan và lý do. Không thấy mật khẩu, băm hay Bearer trong các lệnh log đã đối chiếu. Chưa xác minh log ngoài ứng dụng. [C–E,G,H]

## 10. Trạng thái trước và sau

Mật khẩu mới thay băm cũ, thông tin đặt lại bị xóa. resetToken là dữ liệu đặt lại mật khẩu, không phải refresh token. Không thấy lệnh cấp mới, thu hồi access token hay đổi refresh token ở đường ghi này. Web dọn phiên theo [BF-003](BF-003-dang-xuat.md) §5–13 nếu callback chạy và phiên còn khớp. [B,E,F]

## 11. Transaction và rollback

Đọc, so sánh và băm diễn ra trước một lệnh ghi. Không thấy transaction bao cả lần đọc và lần ghi hoặc thao tác hoàn tác khi mất phản hồi hay đóng trang trước hẹn. [B,D,E]

## 12. Concurrency, retry và idempotency

UI khóa nút khi gửi. Lệnh update lọc theo id, không đối chiếu băm cũ trong điều kiện ghi. Nếu hai yêu cầu đều xác thực trước lần ghi đầu, lần ghi thành công sau cùng có thể thay kết quả trước. Chưa thấy khóa chống trùng hay tự gửi lại PATCH. Chưa có bằng chứng về tần suất hoặc yêu cầu loại trừ hai lần đổi đồng thời. [B,C,E]

## 13. Kết quả nghiệp vụ

**Cần xử lý để bảo đảm quy tắc đã nêu trong API.** Với tài khoản có mật khẩu hiện tại thỏa chính sách mới, nếu client trực tiếp gửi giá trị mới chỉ khác khoảng trắng ở hai đầu, so sánh chuỗi có thể cho qua nhưng giá trị được băm vẫn là mật khẩu đang dùng. Nếu giữ nguyên, API có thể báo thành công và xóa thông tin đặt lại dù mật khẩu hiệu lực không đổi. UI hiện tại đã trim trước khi gửi. Đây là kết luận tĩnh về tính nhất quán của quy tắc, chưa phải kết quả thử runtime. [B,D,E]

## 14. Quan hệ với nghiệp vụ khác

**Phase 4** dùng lại điểm JWT của BF-003. Bộ xác minh ở BF-002 §8 kiểm JWT và tài khoản hiện tại, chưa thấy đối chiếu lần đổi mật khẩu. Nếu yêu cầu chấm dứt mọi phiên ngay khi đổi, thao tác web hiện tại chưa chứng minh đạt yêu cầu đó. Bản JWT còn hạn trên thiết bị khác có thể vẫn được chấp nhận khi tài khoản còn hợp lệ. Chưa đủ căn cứ kết luận phải thu hồi toàn bộ phiên. [C,E,F]

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/routes/AppRoutes.tsx:112-117 — AppRoutes()`, `apps/web/src/routes/AppRoutes.tsx:131-137 — AppRoutes()`, `apps/web/src/routes/AppRoutes.tsx:170-170 — AppRoutes()`, `apps/web/src/routes/ProtectedRoute.tsx:10-21 — ProtectedRoute()`, `apps/web/src/routes/AdminRoute.tsx:10-28 — AdminRoute()`, `apps/web/src/layouts/CustomerLayout.tsx:99-107 — CustomerLayout()`
- [B] `apps/web/src/pages/ChangePasswordPage.tsx:10-79 — ChangePasswordPage(), handleSubmit()`, `apps/web/src/pages/ChangePasswordPage.tsx:159-160 — ChangePasswordPage()`, `apps/web/src/api/auth.api.ts:27-29 — changePassword()`, `apps/web/src/api/client.ts:37-82 — interceptors.request.use(), interceptors.response.use()`
- [C] `apps/api/src/index.ts:61-61 — app.use()`, `apps/api/src/modules/auth/auth.routes.ts:18-18 — router.patch()`, `apps/api/src/modules/auth/auth.middleware.ts:28-58 — createAuthMiddleware()`, `apps/api/src/modules/auth/auth.controller.ts:62-76 — changePassword()`
- [D] `apps/api/src/modules/auth/auth.service.ts:16-16 — PASSWORD_SALT_ROUNDS`, `apps/api/src/modules/auth/auth.service.ts:111-141 — changeUserPassword()`
- [E] `apps/api/src/modules/auth/auth.repository.ts:13-17 — findById()`, `apps/api/src/modules/auth/auth.repository.ts:48-57 — updatePassword()`, `packages/database/prisma/schema/user.prisma:7-19 — User`
- [F] `apps/web/src/contexts/AuthProvider.tsx:24-36 — finish()`, `apps/web/src/contexts/AuthProvider.tsx:175-175 — logout()`, `apps/web/src/api/session.ts:31-51 — current(), leaveSession(), audit()`
- [G] `apps/api/src/index.ts:46-46 — observeHttp`, `apps/api/src/index.ts:88-88 — errorHandler`, `apps/api/src/common/http-observability.ts:5-25 — observeHttp()`, `apps/api/src/common/error-handler.ts:11-29 — errorHandler()`, `apps/api/src/common/error-handler.ts:63-72 — errorHandler()`
- [H] `apps/api/src/modules/auth/security-denial-audit.ts:32-67 — recordBackendDenial()`

## 16. Sơ đồ nghiệp vụ

~~~mermaid
flowchart TD
A[Nhập và xác nhận] --> B{UI hợp lệ?}
B -->|Không| C[Hiện lỗi]
B -->|Có| D[PATCH theo danh tính phiên]
D --> E{Phiên và mật khẩu cũ hợp lệ?}
E -->|Không| C
E -->|Có| F{Đạt chính sách và khác chuỗi đầu vào?}
F -->|Không| C
F -->|Có| G[Băm và cập nhật User]
G -->|Ghi thất bại| C
G -->|200| H[Web hiển thị thành công]
H --> I[Hẹn đăng xuất sau ba giây]
~~~
