# BF-002 · Đăng nhập và nhận diện phiên

SUPPORTING · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khách dùng mật khẩu hoặc Google để vào tài khoản. Khi mở lại trang, trình duyệt hỏi máy chủ xem tài khoản còn dùng được không. Máy chủ kiểm tra quyền hiện tại trước khi cho làm việc cần quyền cụ thể. [A–H]

## 1. Mục đích nghiệp vụ

Nhận diện đúng người dùng cho các yêu cầu tiếp theo. CRITICAL vì danh tính và quyền quyết định dữ liệu được truy cập, ví dụ đơn của chính khách ở [BF-011](BF-011-theo-doi-don.md) §2. [F]

## 2. Actor và phân quyền

Khách đăng nhập tại W03 hoặc chọn Google tại W03/W04. Các POST đăng nhập công khai. GET /api/auth/me yêu cầu xác thực. roleMiddleware kiểm tra quyền riêng ở nơi được gắn, thiếu danh tính trả 401 và sai vai trò trả 403. [A,B,F]

## 3. Điều kiện thực hiện

UI kiểm email và mật khẩu không rỗng sau trim. API chuẩn hóa email thành chữ thường, kiểm định dạng, cắt khoảng trắng mật khẩu và yêu cầu không rỗng. Google nhận đúng một trường id_token hoặc access_token dài 1–8192 sau trim. Hai POST có hạn mức riêng 20 yêu cầu mỗi 15 phút theo khóa địa chỉ. [A,B]

## 4. Trigger

Gửi biểu mẫu → authApi.login hoặc chọn Google → authApi.google. Khi mở trang có access_token, AuthProvider bắt đầu ở initializing và lên lịch gọi getMe. Không có token thì anonymous. [A,G,H]

## 5. Luồng chính

1. POST /api/auth/login tra email, kiểm isActive, có mật khẩu và bcrypt.compare. Thành công cập nhật lastLoginAt, ký JWT, trả HTTP 200 với accessToken và user. [B,C]

2. Web kiểm hồ sơ và token, ghi localStorage, rời phiên cũ. Đăng nhập thường ưu tiên returnUrl nội bộ cùng origin, mặc định ADMIN/STAFF tới /admin/dashboard, khách tới /. Google dùng đích mặc định. [A,G,H]

3. Client gửi Bearer ngoài nhóm auth công khai. Middleware xác minh chữ ký rồi lấy User theo id. GET /me đọc lại hồ sơ, web cập nhật user và trạng thái authenticated. [B,E–H]

## 6. Luồng thay thế

Web gửi access_token của Google. Backend kiểm đối tượng nhận, ứng dụng, hạn và sub khớp hồ sơ. Nhánh id_token kiểm RS256, chứng thư, issuer và audience. Hồ sơ cần email đã xác minh. Tìm bằng googleId trước. Bản ghi đã liên kết cần hoạt động, provider google và vai trò CUSTOMER, STAFF hoặc ADMIN. Nếu chưa có, chỉ tạo CUSTOMER khi email Gmail hoặc có hd không rỗng và email chưa được dùng. Không tự ghép tài khoản trùng email. Sau đó cập nhật lần đăng nhập và cấp JWT ứng dụng. [A,C,D]

## 7. Luồng ngoại lệ

Không tìm thấy email, thiếu mật khẩu cục bộ hoặc sai mật khẩu trả 401. Tài khoản khóa trả 403 trước bước so mật khẩu. Google không hợp lệ trả 401, không đủ điều kiện liên kết trả 403, tranh chấp P2002 khi tạo trả 409, thiếu cấu hình hoặc dịch vụ Google không sẵn sàng có nhánh 503. Sai schema trả 400, vượt hạn mức trả 429. [B–D]

Thiếu hoặc sai Bearer, JWT hết hạn hay không còn User trả 401. Tài khoản bị khóa trả 403. Lỗi tra cứu ngoài HttpError trả 503. Lỗi quyền thông thường không phải tín hiệu khóa tài khoản. [E–H]

## 8. Quy tắc nghiệp vụ và validation

JWT HS256 chứa id, email, role. expiresIn lấy JWT_EXPIRES_IN, mặc định 7d, chưa xác nhận giá trị triển khai. Verifier kiểm thuật toán, chữ ký, hạn và cấu trúc gồm exp, iat hữu hạn. req.user lấy email và role hiện tại từ DB. Sau đổi quyền, yêu cầu kế tiếp qua middleware dùng quyền mới, UI cập nhật khi lấy lại hồ sơ. validUser phía web còn nhận USER trong khi verifier và enum UserRole chỉ nhận ba vai trò trên. [E–I]

## 9. Dữ liệu đọc và ghi

Đọc User theo email, googleId hoặc id. Ghi lastLoginAt, có thể tạo User Google với password null, googleId, email, tên và avatar. Web lưu access_token và user. Trong các lệnh này chưa thấy ghi bản ghi phiên hoặc refresh token ở backend. [B,C,G,I]

## 10. Trạng thái trước và sau

Khi nhận 401 từ API nghiệp vụ của phiên hiện tại, web yêu cầu kiểm lại /me. Nếu /me trả 401 thì dọn phiên và tới /login?session=expired. Nếu nhận 403 đúng thông báo khóa hoặc hồ sơ báo bất hoạt thì dọn phiên và hiện disabled. Xác minh không thành công vì lỗi tạm thời có thể vào unavailable, giữ thông tin để thử lại. Không thấy gia hạn JWT khi /me thành công. [F–H]

## 11. Transaction và rollback

Tạo User Google, cập nhật lần đăng nhập, ký và ghi localStorage là các bước riêng. Không thấy transaction xuyên các bước hay hoàn tác tài khoản nếu bước sau thất bại. [C,H,I]

## 12. Concurrency, retry và idempotency

Web bỏ kết quả đăng nhập đã bị lần mới thay thế hoặc đổi phiên. Dùng chung lần xác minh đang chạy, giới hạn kích hoạt nền từ 401 cách nhau 15 giây. /me timeout 10 giây, thử thêm một lần khi lỗi mạng, 429 hoặc 5xx nếu chưa hủy và Retry-After quy đổi không quá 10 giây, mặc định 1. Không thấy tự gửi lại lệnh nghiệp vụ hay làm mới token. [A,G,H]

## 13. Kết quả nghiệp vụ

Đăng nhập trả danh tính và token. /me trả hồ sơ hiện hành. Trình duyệt chặn nội dung trong lúc xác minh ban đầu, cho thử lại hoặc đăng xuất khi không xác minh được. Chưa kiểm chứng OAuth hay thời hạn thực tế bằng runtime. [B,G,H]

## 14. Quan hệ với nghiệp vụ khác

[BF-001](BF-001-dang-ky-tai-khoan.md) tạo tài khoản local. [BF-003](BF-003-dang-xuat.md) mô tả dọn phiên. BF-082 dùng chung finish khi phiên mất hiệu lực. [BF-074](BF-074-kiem-soat-phien-ban-de-xuat-mua.md) §2 phân biệt đường ADMIN với token dịch vụ. [H]

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/LoginPage.tsx:50-91 — handleSubmit(), handleGoogleLogin()`, `apps/web/src/pages/RegisterPage.tsx:80-96 — handleGoogleRegister()`, `apps/web/src/api/auth.api.ts:5-23 — login(), google(), getMe()`
- [B] `apps/api/src/index.ts:61-61 — app.use()`, `apps/api/src/modules/auth/auth.routes.ts:11-18 — router.post(), router.get()`, `apps/api/src/modules/auth/auth.validation.ts:16-24 — loginSchema, googleAuthSchema`, `apps/api/src/modules/auth/auth.throttle.ts:23-43 — throttleAuth()`, `apps/api/src/common/validate.ts:5-15 — validateBody()`, `apps/api/src/modules/auth/auth.controller.ts:13-45 — login(), google(), me()`
- [C] `apps/api/src/modules/auth/auth.service.ts:143-214 — loginUser(), loginWithGoogle()`
- [D] `apps/api/src/modules/auth/auth.google.ts:5-92 — googleJson(), verifyIdToken(), verifyAccessToken(), verifyGoogleCredential()`
- [E] `apps/api/src/modules/auth/auth.service.ts:29-41 — signAccessToken()`, `apps/api/src/common/env.ts:33-33 — jwtExpiresIn`, `apps/api/src/modules/auth/auth.tokens.ts:5-21 — verifySignedToken()`
- [F] `apps/api/src/modules/auth/auth.middleware.ts:12-74 — getBearerToken(), createAuthMiddleware(), roleMiddleware()`, `apps/api/src/modules/auth/auth.service.ts:246-261 — getCurrentUser(), verifyAuthToken()`
- [G] `apps/web/src/api/client.ts:37-71 — interceptors.request.use(), interceptors.response.use()`, `apps/web/src/api/session.ts:12-33 — validUser(), disabledMessage(), isPublicAuth(), current()`
- [H] `apps/web/src/contexts/AuthProvider.tsx:15-98 — AuthProvider(), finish(), verifySession()`, `apps/web/src/contexts/AuthProvider.tsx:101-175 — challenge(), authenticate(), loadMe()`
- [I] `apps/api/src/modules/auth/auth.repository.ts:7-35 — findByEmail(), findById(), findByGoogleId(), create(), updateLastLoginAt()`, `packages/database/prisma/schema/user.prisma:1-19 — UserRole, User`

## 16. Sơ đồ nghiệp vụ

~~~mermaid
flowchart TD
A[Mật khẩu hoặc Google] --> B{Danh tính hợp lệ và được phép?}
B -->|Không| C[Trả lỗi]
B -->|Có| D[Ghi lần đăng nhập và cấp JWT]
D --> E[Web lưu token]
E --> F[Yêu cầu có Bearer]
F --> G{JWT và tài khoản hợp lệ?}
G -->|Không| H[401 hoặc 403 khi khóa]
G -->|Có| I{Đủ quyền nếu được yêu cầu?}
I -->|Không| J[403 thiếu quyền]
I -->|Có| K[Tiếp tục theo danh tính hiện tại]
~~~
