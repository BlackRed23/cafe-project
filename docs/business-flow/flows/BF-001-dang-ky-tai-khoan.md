# BF-001 · Đăng ký tài khoản

SUPPORTING · CRITICAL · VERIFIED_STATIC · Runtime NOT_RUN

## 0. Giải thích bằng ngôn ngữ đời thường

Khách tạo tài khoản bằng tên, email, điện thoại và mật khẩu. Sau khi đăng ký thành công, khách được đưa đến trang đăng nhập. Nút Google đi theo quy trình khác. [A–C,F]

## 1. Mục đích nghiệp vụ

Tạo danh tính khách hàng để dùng khi đặt và theo dõi đơn. CRITICAL vì bước này xác lập quyền truy cập ban đầu. [E,F] và [danh mục Phase 2](../../_work/phase2_flow_catalog.md) BF-001.

## 2. Actor và phân quyền

Khách tại W04. POST /api/auth/register không gắn middleware yêu cầu đăng nhập. API chỉ nhận vai trò CUSTOMER hoặc bỏ trống để dùng mặc định. Dịch vụ tự gán CUSTOMER. [A,C,D,E]

## 3. Điều kiện thực hiện

UI yêu cầu tên không trống, email có dạng địa chỉ, điện thoại không trống và độ dài chuỗi ban đầu ít nhất 10. Mật khẩu và xác nhận phải khớp sau khi bỏ khoảng trắng hai đầu. Nếu có lỗi, biểu mẫu dừng trước khi gửi. [A]

## 4. Trigger

Gửi biểu mẫu gọi register qua AuthProvider và authApi. Chỉ gửi bốn trường đã cắt khoảng trắng, không gửi xác nhận mật khẩu. [A,B]

## 5. Luồng chính

1. Giới hạn tần suất rồi phân tích dữ liệu, thay req.body bằng kết quả chuẩn hóa. [C,D]

2. Tra email, kiểm mật khẩu, băm bcrypt với hệ số 10 rồi tạo User. [E]

3. Controller trả HTTP 201 với user. Web kiểm hồ sơ và chuyển tới /login?registered=true khi không có token. [B,F]

## 6. Luồng thay thế

Nút đăng ký Google gửi access_token qua loginWithGoogle. Việc nhận diện hoặc tạo mới thuộc [BF-002](BF-002-dang-nhap-va-nhan-dien-phien.md) §6. [A,B]

## 7. Luồng ngoại lệ

Vượt hạn mức 10 yêu cầu theo khóa địa chỉ trong cửa sổ 15 phút hoặc hết chỗ cho khóa mới trả 429 kèm Retry-After. Sai schema hoặc thiếu mật khẩu trả 400. Email đã tìm thấy trả 409, không xét provider hay trạng thái. UI hiện lỗi khi lời gọi thất bại. [A,C–E]

## 8. Quy tắc nghiệp vụ và validation

API cắt khoảng trắng, chuyển email thành chữ thường, yêu cầu tên 2–100 và điện thoại 10–15 ký tự, không thấy kiểm toàn chữ số trong schema. UI và API cùng yêu cầu mật khẩu 8–64 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt trong tập @$!%*?&#, chỉ dùng chữ Latin ASCII và các nhóm ký tự trên. UI không kiểm đủ giới hạn tên và điện thoại như API. [A,D]

## 9. Dữ liệu đọc và ghi

Tra User theo email. Ghi name, email, phone, password đã băm, provider local và role CUSTOMER. Schema Prisma đặt email duy nhất, isActive mặc định true, cho phép phone và password null dù API đăng ký yêu cầu cả hai. Chưa xác nhận schema đang chạy. [D,E,G]

## 10. Trạng thái trước và sau

Từ chưa tìm thấy email thành tài khoản khách hoạt động theo mặc định. Không có bước cấp JWT trong kết quả đăng ký local. [B,E–G]

## 11. Transaction và rollback

Tra cứu và tạo là hai lời gọi riêng. Không thấy transaction bao cả hai hay thao tác xóa bù nếu trình duyệt không nhận kết quả. [B,E]

## 12. Concurrency, retry và idempotency

Hai yêu cầu cùng email có thể cùng qua bước tra cứu. Ràng buộc unique là lớp kiểm tra khi ghi. Không thấy registerUser bắt riêng P2002, tự thử lại hoặc nhận khóa chống trùng. Chưa xác nhận HTTP của tranh chấp ghi. [D,E,G]

## 13. Kết quả nghiệp vụ

Hồ sơ trả về gồm id, email, name, phone, avatar và role, không kèm mật khẩu. Web có nhánh thông báo thành công và điều hướng đăng nhập. [A,B,E,F]

## 14. Quan hệ với nghiệp vụ khác

Sau [BF-002](BF-002-dang-nhap-va-nhan-dien-phien.md), danh tính có thể dùng tại [BF-010](BF-010-dat-don-ban.md) và [BF-011](BF-011-theo-doi-don.md). Xem các dòng tương ứng trong [bảng truy vết](../../_work/phase3_traceability.md).

## 15. Bằng chứng mã nguồn

- [A] `apps/web/src/pages/RegisterPage.tsx:24-96 — handleSubmit(), handleGoogleRegister()`
- [B] `apps/web/src/contexts/AuthProvider.tsx:135-175 — authenticate(), register(), loginWithGoogle()`, `apps/web/src/api/auth.api.ts:10-17 — register(), google()`
- [C] `apps/api/src/index.ts:61-61 — app.use()`, `apps/api/src/modules/auth/auth.routes.ts:9-13 — router.post()`, `apps/api/src/modules/auth/auth.throttle.ts:23-43 — throttleAuth()`
- [D] `apps/api/src/common/validate.ts:5-15 — validateBody()`, `apps/api/src/modules/auth/auth.validation.ts:4-14 — registerSchema`
- [E] `apps/api/src/modules/auth/auth.service.ts:16-27 — toAuthUser()`, `apps/api/src/modules/auth/auth.service.ts:80-104 — registerUser()`, `apps/api/src/modules/auth/auth.repository.ts:7-23 — findByEmail(), create()`
- [F] `apps/api/src/modules/auth/auth.controller.ts:7-11 — register()`
- [G] `packages/database/prisma/schema/user.prisma:7-19 — User`, `packages/database/prisma/schema/migrations/20260718025427_init_schema_and_unique_keys/migration.sql:243-255 — CREATE TABLE User`, `packages/database/prisma/schema/migrations/20260718025427_init_schema_and_unique_keys/migration.sql:294-297 — CREATE UNIQUE INDEX User_email_key, User_googleId_key`

## 16. Sơ đồ nghiệp vụ

~~~mermaid
flowchart TD
A[Khách đăng ký] --> B{Cách đăng ký}
B -->|Google| C[BF-002]
B -->|Mật khẩu| D{UI và API chấp nhận?}
D -->|Không| E[Hiện lỗi]
D -->|Có| F{Email đã có?}
F -->|Có| G[409]
F -->|Chưa| H[Băm mật khẩu và tạo khách]
H -->|201| I[Chuyển tới đăng nhập]
~~~
