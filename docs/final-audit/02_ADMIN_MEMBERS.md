# Rà soát và Tối ưu Trang Thành viên (`/admin/users`)

- **Ngày thực hiện**: 2026-12-17
- **Phạm vi trực tiếp**:
  - `apps/web/src/pages/admin/AdminUsersPage.tsx`
  - `apps/web/src/api/users.api.ts`
  - `apps/api/src/modules/user/user.route.ts`
  - `apps/api/src/modules/user/user.controller.ts`
  - `apps/api/src/modules/user/user.service.ts`
  - `apps/api/src/modules/user/user.validator.ts`
- **File dùng chung đã đối chiếu**: `packages/database/prisma/schema/user.prisma`, `packages/database/prisma/schema/order.prisma`, `packages/database/prisma/schema/purchase.prisma`, `packages/database/prisma/schema/inventory.prisma`, `apps/api/src/common/validate.ts`, `apps/api/src/common/error-handler.ts`, `apps/api/src/common/http-error.ts`, `apps/api/src/common/response.ts`, `apps/api/src/modules/auth/auth.controller.ts`, `apps/api/src/modules/auth/auth.validation.ts`, `apps/web/src/api/client.ts`, `apps/web/src/types/auth.types.ts`, `apps/web/src/components/admin/DataTable.tsx`, `apps/web/src/pages/admin/AdminStocktakesPage.tsx`.

---

## USR-B01 — Validation số điện thoại

- **DG-01 (Yêu cầu nghiệp vụ)**: Số điện thoại thành viên là trường tùy chọn; nếu có nhập thì phải đúng định dạng hợp lệ (10–15 chữ số, có thể bắt đầu bằng `+`), loại bỏ khoảng trắng thừa và lưu chính xác vào DB; nếu để trống khi cập nhật thì lưu `null`.
- **DG-02 (Cách triển khai hiện tại trước sửa)**: `AdminUsersPage.tsx` cho phép nhập `phone` và gửi `phone` trong payload, nhưng `createUserSchema` và `updateUserSchema` không khai báo field `phone`. `validateBody` gán `req.body = parsed.data`, nên Zod tự động strip `phone`.
- **DG-03 (Bằng chứng file/function/dòng)**:
  - `apps/api/src/modules/user/user.validator.ts`: `createUserSchema` (dòng 4–10), `updateUserSchema` (dòng 12–18) thiếu `phone`.
  - `apps/api/src/common/validate.ts`: `validateBody` (dòng 14) gán `req.body = parsed.data`.
  - `apps/web/src/pages/admin/AdminUsersPage.tsx`: `handleSubmit` (dòng 88–95) gửi `phone` nhưng không kiểm tra định dạng trước khi gọi API.
- **DG-04 (Vấn đề thực tế)**: Mọi thao tác tạo/cập nhật thành viên từ `/admin/users` đều bị mất giá trị `phone`, không bao giờ lưu được vào DB.
- **DG-05 (Nguyên nhân gốc)**: Schema Zod thiếu định nghĩa `phone`, kết hợp với hành vi strip unknown keys mặc định của `z.object`.
- **DG-06 (Giả định)**: Số điện thoại hợp lệ theo chuẩn 10–15 chữ số (tùy chọn `+` đầu, tương thích `auth.validation.ts:12`), và chuỗi rỗng `""` mang nghĩa xóa/không có SĐT (`null`).
- **DG-07 (Kiểm chứng giả định)**: Đã kiểm chứng qua `packages/database/prisma/schema/user.prisma:12` (`phone String?`) và `apps/api/src/modules/auth/auth.validation.ts:12` (`min(10).max(15)`).
- **DG-08 (Các phương án)**: (1) Thêm `phoneSchema` chuẩn hóa `"" -> null` và regex `/^\+?[0-9]{10,15}$/` vào `user.validator.ts` + validate client-side ở `AdminUsersPage.tsx`; (2) Chỉ thêm `z.string().optional()` không kiểm tra format.
- **DG-09 (Phương án tối ưu)**: Phương án (1) — **FIX**.
- **DG-10 (Lý do lựa chọn)**: Đảm bảo cả dữ liệu lưu được vào DB lẫn chất lượng dữ liệu đầu vào ở cả UI và API.
- **DG-11 (Nếu giả định sai)**: Nếu doanh nghiệp cần số nội bộ ngắn hơn 10 số, chỉ cần nới regex ở `phoneSchema` và `AdminUsersPage.tsx`.
- **DG-12 (Nếu giả định không còn đúng)**: Nếu sau này hỗ trợ định dạng quốc tế có dấu cách/gạch ngang, cần normalize ký tự phân cách trước regex.
- **DG-13 (Có thực sự cần thực hiện không?)**: Có, lỗi chức năng trực tiếp khiến SĐT không lưu được.
- **DG-14 (Hậu quả nếu không thực hiện)**: Admin nhập SĐT nhưng DB vẫn `null`, hiển thị `---` sau khi reload.
- **DG-15 (Giữ nguyên có tốt hơn không?)**: Không, vì tính năng đang hỏng hoàn toàn.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.validator.ts` (thêm `phoneSchema` vào `createUserSchema` và `updateUserSchema`); `apps/web/src/pages/admin/AdminUsersPage.tsx` (trim, kiểm tra `/^\+?[0-9]{10,15}$/`, gửi `phone: trimmedPhone || null`).
- **Kiểm tra trước/sau**: Trước: `phone` bị strip bởi Zod. Sau: `tsc --noEmit` & `eslint` đạt, `phone` được giữ lại và chuẩn hóa trong `CreateUserInput`/`UpdateUserInput`.
- **Rủi ro còn tồn tại**: Chưa chạy kiểm thử HTTP live với PostgreSQL trong sandbox.
- **Trạng thái**: **PARTIAL** (đã xác minh code + typecheck + lint; chưa chạy E2E DB live).

---

## USR-B02 — Trùng lặp `isActive` và `is_active`

- **DG-01**: Một hợp đồng trạng thái hoạt động nhất quán (`isActive: boolean`) giữa UI, API client và Backend.
- **DG-02**: Backend (`user.prisma:19`, `user.validator.ts`, `user.service.ts`) chỉ dùng `isActive`. `AdminUsersPage.tsx` trước khi sửa đọc cả `is_active` lẫn `isActive` (dòng 61, 199) và gửi cả hai (dòng 93–94).
- **DG-03**: `apps/web/src/pages/admin/AdminUsersPage.tsx` (dòng 61, 93–94, 199); `apps/api/src/modules/user/user.service.ts` (dòng 14, 30, 62, 85, 103); `apps/web/src/types/auth.types.ts` (dòng 10–11).
- **DG-04**: `AdminUsersPage.tsx` gửi dư thừa `is_active` (bị Zod strip) và kiểm tra dư thừa `user.is_active` trong phạm vi trang Thành viên.
- **DG-05**: Tàn dư tương thích ngược từ giai đoạn chuyển đổi snake_case sang camelCase.
- **DG-06**: Endpoint `/api/users` luôn trả về `isActive` từ Prisma `userPublicSelect`; giữ `is_active?: boolean` trên `auth.types.ts` vì các trang ngoài phạm vi (`session.ts`, `AdminStocktakesPage.tsx`) còn tham chiếu.
- **DG-07**: Đã kiểm chứng qua `git grep -n "is_active"`.
- **DG-08**: (1) Chuẩn hóa `AdminUsersPage.tsx` chỉ dùng `isActive`, giữ nguyên `auth.types.ts` để không phá vỡ ngoài phạm vi; (2) Xóa `is_active` khỏi `auth.types.ts`.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10 (Lý do)**: Thống nhất hợp đồng trên `/admin/users` mà không ảnh hưởng `session.ts`, `AuthProvider.tsx`, `AdminStocktakesPage.tsx`.
- **DG-11 / DG-12**: Nếu một endpoint khác trả `is_active` cho `AdminUsersPage`, có thể thêm mapper ở `users.api.ts`.
- **DG-13 / DG-14 / DG-15**: Cần thiết để code sạch và đúng hợp đồng API `/users`.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/web/src/pages/admin/AdminUsersPage.tsx` (loại bỏ `is_active` khỏi `handleOpenModal`, `handleSubmit`, `columns`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B03 — Role và giá trị mặc định

- **DG-01**: Giá trị mặc định khi tạo tài khoản phải tuân theo nguyên tắc đặc quyền tối thiểu (`CUSTOMER`), khớp DB schema và UI; không tồn tại role không hợp lệ.
- **DG-02**: `user.prisma:18` mặc định `CUSTOMER`, `AdminUsersPage.tsx:67` mặc định `"CUSTOMER"`, nhưng `user.validator.ts:8` mặc định `UserRole.STAFF`. Ngoài ra `AdminUsersPage.tsx:29` khai báo thừa `"USER"` trong union type dù Prisma `UserRole` chỉ có `ADMIN | STAFF | CUSTOMER`.
- **DG-03**: `apps/api/src/modules/user/user.validator.ts:8`; `apps/web/src/pages/admin/AdminUsersPage.tsx:29`; `packages/database/prisma/schema/user.prisma:1-5,18`.
- **DG-04**: API caller bỏ qua field `role` khi `POST /users` sẽ vô tình tạo tài khoản quyền `STAFF` thay vì `CUSTOMER`; UI có type `"USER"` chết.
- **DG-05**: Khai báo mặc định trong `createUserSchema` lệch với Prisma schema và UI.
- **DG-06**: Tạo user qua API không truyền `role` nên mặc định `CUSTOMER` giống DB.
- **DG-07**: Đã đối chiếu `user.prisma:1-5,18` và `AdminUsersPage.tsx:29,67,316-320`.
- **DG-08**: (1) Đổi default ở `createUserSchema` thành `UserRole.CUSTOMER` và bỏ `"USER"` khỏi `AdminUsersPage.tsx`; (2) Giữ `STAFF` ở validator.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Tránh cấp nhầm quyền nhân viên khi thiếu `role`, đồng bộ hoàn toàn UI–Validator–DB.
- **DG-11 / DG-12**: Nếu có script seed/automation gọi `POST /users` không truyền `role` mà kỳ vọng `STAFF`, script đó cần truyền rõ `role: 'STAFF'`.
- **DG-13 / DG-14 / DG-15**: Cần sửa để đảm bảo an toàn phân quyền.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.validator.ts` (`UserRole.STAFF` → `UserRole.CUSTOMER`); `apps/web/src/pages/admin/AdminUsersPage.tsx` (bỏ `"USER"` khỏi `role` state type).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có trong phạm vi; nếu có caller bên ngoài bỏ qua `role` khi tạo `STAFF`, cần truyền tường minh.
- **Trạng thái**: **PASS**

---

## USR-B04 — Xóa tài khoản

- **DG-01**: Không cho phép xóa `ADMIN` cuối cùng, không cho phép tự xóa tài khoản đang đăng nhập, và xử lý an toàn ràng buộc dữ liệu nghiệp vụ (đơn hàng, phiếu mua hàng, kiểm kê).
- **DG-02**: `user.service.ts:94-110` gọi thẳng `prisma.user.delete({ where: { id } })`, không kiểm tra tự xóa, không kiểm tra ADMIN cuối cùng, không bắt `P2003`.
- **DG-03**: `apps/api/src/modules/user/user.service.ts:94-110`; `apps/api/src/modules/user/user.controller.ts:43-50`; `packages/database/prisma/schema/order.prisma:61`, `purchase.prisma:29`, `inventory.prisma:180` (`ON DELETE RESTRICT`).
- **DG-04**: Admin có thể xóa chính mình hoặc xóa ADMIN cuối cùng (mất toàn quyền quản trị), hoặc gặp lỗi Prisma P2003 thô khi user đã có đơn hàng/phiếu mua/kiểm kê.
- **DG-05**: Thiếu guard nghiệp vụ trước khi xóa và thiếu xử lý FK constraint.
- **DG-06**: Không được xóa nếu là tài khoản đang đăng nhập, hoặc là ADMIN cuối cùng đang hoạt động, hoặc đã có dữ liệu nghiệp vụ ràng buộc (`RESTRICT`).
- **DG-07**: Đã xác minh các khóa ngoại `RESTRICT` trong Prisma schema (`Order`, `PurchaseRequest`, `StockCount`).
- **DG-08**: (1) Bổ sung kiểm tra `currentUserId`, `otherActiveAdmins === 0`, user tồn tại (404), và bắt `P2003` -> `HttpError(409, ...)`; (2) Chỉ bắt `P2003` mà không bảo vệ ADMIN cuối cùng.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Bảo vệ tính toàn vẹn hệ thống quản trị và dữ liệu nghiệp vụ.
- **DG-11 / DG-12**: Nếu chuyển sang soft-delete trong tương lai, vẫn giữ nguyên guard self-delete và last-ADMIN.
- **DG-13 / DG-14 / DG-15**: Bắt buộc thực hiện; nếu bỏ qua có nguy cơ mất toàn bộ tài khoản ADMIN.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.controller.ts` (`removeUser` truyền `req.user?.id`); `apps/api/src/modules/user/user.service.ts` (`deleteUser` kiểm tra tự xóa, tồn tại 404, ADMIN cuối cùng, và bắt `P2003` -> `HttpError(409)`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Chưa chạy kiểm thử tích hợp HTTP với DB thật trong sandbox.
- **Trạng thái**: **PARTIAL**

---

## USR-B05 — Thay đổi quyền và trạng thái

- **DG-01**: Không cho phép Admin tự hạ quyền hoặc tự khóa tài khoản đang đăng nhập; không cho phép hạ quyền hoặc khóa `ADMIN` cuối cùng đang hoạt động.
- **DG-02**: `user.service.ts:71-92` cho phép `prisma.user.update` mọi `role` và `isActive` mà không có guard.
- **DG-03**: `apps/api/src/modules/user/user.service.ts:71-92`; `apps/api/src/modules/user/user.controller.ts:34-41`.
- **DG-04**: Admin có thể tự khóa mình hoặc hạ quyền/khóa ADMIN duy nhất còn hoạt động, gây mất quyền quản trị toàn hệ thống.
- **DG-05**: `patchUser` không truyền `req.user?.id` và `updateUser` không kiểm tra trạng thái hiện tại trước khi ghi DB.
- **DG-06**: Hệ thống luôn phải còn ít nhất 1 tài khoản `ADMIN` đang `isActive = true`.
- **DG-07**: Đã kiểm chứng luồng `authenticate` (`auth.middleware.ts:41`) kiểm tra tài khoản active; nếu bị khóa sẽ trả 403 `ACCOUNT_DISABLED`.
- **DG-08**: (1) Truyền `req.user?.id` vào `updateUser`, chặn tự đổi quyền/tự khóa và chặn hạ quyền/khóa ADMIN cuối cùng đang hoạt động; (2) Chỉ chặn ở UI.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Guard ở tầng Service bảo vệ cả UI lẫn API trực tiếp.
- **DG-11 / DG-12**: Nếu có cơ chế super-admin riêng sau này, vẫn cần giữ invariant ≥ 1 ADMIN active.
- **DG-13 / DG-14 / DG-15**: Cần thiết để tránh tự khóa hệ thống.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.controller.ts` (`patchUser` truyền `req.user?.id`); `apps/api/src/modules/user/user.service.ts` (`updateUser` kiểm tra tồn tại 404, chặn self-demote/self-lock, chặn hạ quyền/khóa ADMIN cuối cùng).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Chưa chạy kiểm thử HTTP live với DB trong sandbox.
- **Trạng thái**: **PARTIAL**

---

## USR-B06 — Cấu trúc `select` lặp lại

- **DG-01**: Tái sử dụng một định nghĩa `select` công khai duy nhất trong `user.service.ts` để tránh trùng lặp và tránh rò rỉ trường nhạy cảm (`password`, `resetToken`, `googleId`).
- **DG-02**: `user.service.ts` lặp lại cùng block `select` 9 dòng ở 5 hàm (`getUsers`, `getUserById`, `createUser`, `updateUser`, `deleteUser`).
- **DG-03**: `apps/api/src/modules/user/user.service.ts` (dòng 8–17, 24–33, 56–65, 79–88, 97–106).
- **DG-04**: Trùng lặp code, dễ sai sót nếu sau này thêm/bớt field công khai của User.
- **DG-05**: Viết inline object literal cho từng query Prisma.
- **DG-06**: 4 hàm đọc/tạo/sửa (`getUsers`, `getUserById`, `createUser`, `updateUser`) dùng chung `userPublicSelect`; riêng `deleteUser` chỉ cần `select: { id: true }` (kết hợp USR-B15).
- **DG-07**: Đã xác minh tất cả field trong `userPublicSelect` khớp `User` type ở frontend.
- **DG-08**: (1) Tách `const userPublicSelect = { ... } satisfies Prisma.UserSelect`; (2) Giữ nguyên 5 bản sao.
- **DG-09**: Phương án (1) — **MERGE**.
- **DG-10**: Hợp nhất cùng trách nhiệm, an toàn kiểu dữ liệu với `satisfies Prisma.UserSelect`.
- **DG-11 / DG-12**: Không có tác dụng phụ.
- **DG-13 / DG-14 / DG-15**: Nên hợp nhất để giảm trùng lặp.
- **Quyết định cuối cùng**: **MERGE**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.service.ts` (tạo `userPublicSelect` và dùng cho `getUsers`, `getUserById`, `createUser`, `updateUser`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B07 — `GET` sau `POST`/`PUT`

- **DG-01**: Đồng bộ chính xác danh sách thành viên với DB sau khi thêm mới hoặc cập nhật.
- **DG-02**: `AdminUsersPage.tsx:114` gọi `await fetchUsers()` sau `createUser` hoặc `updateUser`.
- **DG-03**: `apps/web/src/pages/admin/AdminUsersPage.tsx` (dòng 113–114).
- **DG-04**: Không phải lỗi; phát sinh 1 request `GET /users` sau thao tác ghi tần suất thấp.
- **DG-05**: Chủ đích đồng bộ lại state theo thứ tự và dữ liệu server.
- **DG-06**: Tần suất tạo/sửa thành viên của Admin rất thấp, chi phí 1 request `GET /users` không đáng kể so với lợi ích đồng bộ thứ tự `createdAt desc`.
- **DG-07**: Đã xác minh `handleSubmit` chỉ chạy khi Admin submit form.
- **DG-08**: (1) Giữ nguyên `await fetchUsers()`; (2) Cập nhật state cục bộ từ response `POST`/`PUT`.
- **DG-09**: Phương án (1) — **KEEP**.
- **DG-10**: Đúng quy tắc không tối ưu số lượng request bằng mọi giá, đảm bảo đồng bộ DB và thứ tự hiển thị.
- **DG-11 / DG-12**: Nếu danh sách lên hàng nghìn user và có phân trang server, mới cần chuyển sang cập nhật cục bộ hoặc invalidate query.
- **DG-13 / DG-14 / DG-15**: Giữ nguyên hiện trạng tốt hơn.
- **Quyết định cuối cùng**: **KEEP**
- **File & đoạn thay đổi**: Không sửa.
- **Kiểm tra trước/sau**: Không đổi hành vi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B08 — `GET /users/:id`

- **DG-01**: Cung cấp endpoint REST chuẩn để lấy chi tiết 1 thành viên theo ID (chỉ `ADMIN`).
- **DG-02**: `user.route.ts:12` định nghĩa `router.get('/:id', ...adminOnly, asyncHandler(findUser))`, gọi `userService.getUserById(req.params.id)`.
- **DG-03**: `apps/api/src/modules/user/user.route.ts:12`; `apps/api/src/modules/user/user.controller.ts:16-19`; `apps/api/src/modules/user/user.service.ts:21-35`.
- **DG-04**: Hiện tại Frontend SPA tải toàn bộ danh sách qua `GET /users` nên chưa gọi `GET /users/:id`.
- **DG-05**: Thiết kế RESTful CRUD chuẩn cho resource `/api/users`.
- **DG-06**: Endpoint có thể được dùng bởi tool kiểm thử, API consumer ngoài SPA hoặc tính năng xem chi tiết trong tương lai.
- **DG-07**: Đã `git grep` toàn repo: chưa thấy caller trực tiếp trong `apps/web`, nhưng ràng buộc dự án nêu rõ không xóa endpoint chỉ vì Frontend không trực tiếp sử dụng.
- **DG-08**: (1) Giữ nguyên `GET /users/:id` và chuẩn hóa lỗi 404 bằng `HttpError` (USR-B09); (2) Xóa endpoint.
- **DG-09**: Phương án (1) — **KEEP**.
- **DG-10**: Tuân thủ ràng buộc không xóa endpoint chỉ vì Frontend chưa gọi, chi phí bảo trì gần như bằng 0.
- **DG-11 / DG-12**: Nếu xác nhận API contract chính thức loại bỏ endpoint này, có thể gỡ sau.
- **DG-13 / DG-14 / DG-15**: Giữ nguyên là an toàn nhất.
- **Quyết định cuối cùng**: **KEEP**
- **File & đoạn thay đổi**: Không xóa endpoint (chỉ chuẩn hóa `HttpError(404)` trong `getUserById` và bỏ `try/catch` ở `findUser` thuộc USR-B09).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B09 — Xử lý lỗi

- **DG-01**: Phân biệt rõ lỗi nghiệp vụ (400, 404, 409) với lỗi hệ thống (500), không làm lộ thông báo exception/Prisma thô ra client, và hiển thị đúng thông báo lỗi nghiệp vụ trên UI.
- **DG-02**: `user.controller.ts` tự bọc `try/catch` ở cả 5 hàm và trả cứng status 500/404/400 kèm `errorMessage(error)` thô, nuốt mất `HttpError` và cơ chế `errorHandler` chung. `user.service.ts` ném `new Error(...)` thay vì `HttpError`. `AdminUsersPage.tsx` nuốt `err` trong `handleSubmit` và `handleDelete`, chỉ hiện thông báo chung chung.
- **DG-03**: `apps/api/src/modules/user/user.controller.ts:7-50`; `apps/api/src/modules/user/user.service.ts:37,45`; `apps/web/src/pages/admin/AdminUsersPage.tsx:115-116,130-131`; `apps/api/src/common/error-handler.ts:11-73`.
- **DG-04**: Trùng email trả 400 kèm raw Prisma error thay vì 409; lỗi DB ở `findUser`/`storeUser` trả 404/400 thay vì 500; UI không hiển thị lý do cụ thể khi backend từ chối thao tác.
- **DG-05**: Controller dùng `try/catch` thủ công chồng lên `asyncHandler` + `errorHandler`.
- **DG-06**: `errorHandler` chung xử lý chuẩn `HttpError`, `PrismaClientKnownRequestError` (`P2002` -> 409, `P2021`/`P2022` -> 500), `PrismaClientValidationError` -> 400, và ẩn raw stack/message ở lỗi 500; `apiClient` gắn `friendlyMessage` từ response backend.
- **DG-07**: Đã đọc trực tiếp `apps/api/src/common/error-handler.ts` và `apps/web/src/api/client.ts:68-80`.
- **DG-08**: (1) Bỏ `try/catch` ở `user.controller.ts`, dùng `HttpError` ở `user.service.ts`, đọc `friendlyMessage` ở `AdminUsersPage.tsx`; (2) Map thủ công từng lỗi trong controller.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Tận dụng kiến trúc `asyncHandler` + `errorHandler` sẵn có của dự án, không trùng lặp logic.
- **DG-11 / DG-12**: Nếu `apiClient` đổi tên field `friendlyMessage`, cập nhật tương ứng ở `AdminUsersPage.tsx`.
- **DG-13 / DG-14 / DG-15**: Cần thiết cho bảo mật (không lộ lỗi DB) và UX (hiện đúng lỗi nghiệp vụ).
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.controller.ts` (bỏ toàn bộ `try/catch` và import `errorMessage`/`sendError`); `apps/api/src/modules/user/user.service.ts` (dùng `HttpError` cho 400/404/409); `apps/web/src/pages/admin/AdminUsersPage.tsx` (hiển thị `friendlyMessage` ở `fetchUsers`, `handleSubmit`, `handleDelete`, sửa chữ `"Nhân viên"` thành `"Thành viên"`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Chưa chạy kiểm thử HTTP live với DB trong sandbox.
- **Trạng thái**: **PARTIAL**

---

## USR-B10 — Tìm kiếm và phân trang

- **DG-01**: Hỗ trợ tìm kiếm theo tên, email, SĐT và phân trang ổn định trên trang `/admin/users`.
- **DG-02**: `AdminUsersPage.tsx:137-142` lọc `users` trên client theo `name`, `email`, `phone`, truyền vào `DataTable` (`pageSize = 6`).
- **DG-03**: `apps/web/src/pages/admin/AdminUsersPage.tsx:137-142,272-278`; `apps/web/src/components/admin/DataTable.tsx:28,31-43`.
- **DG-04**: Không có vấn đề hiệu năng với quy mô thành viên hiện tại của hệ thống quán cà phê.
- **DG-05**: Thiết kế client-side filtering/pagination phù hợp dữ liệu vừa và nhỏ.
- **DG-06**: Số lượng user trong hệ thống ở mức hàng chục đến vài trăm bản ghi; nếu chuyển xuống backend lúc này sẽ phải đổi API contract dùng chung (cả `AdminStocktakesPage.tsx` đang gọi `usersApi.getUsers()`).
- **DG-07**: Đã xác minh `AdminStocktakesPage.tsx:77` cũng gọi `usersApi.getUsers()` và kỳ vọng nhận toàn bộ `User[]`.
- **DG-08**: (1) Giữ phân trang & tìm kiếm ở Frontend; (2) Chuyển xuống Backend.
- **DG-09**: Phương án (1) — **KEEP**.
- **DG-10**: Tuân thủ ràng buộc không chuyển phân trang xuống Backend khi chưa chứng minh cần thiết và không phá vỡ `AdminStocktakesPage.tsx`.
- **DG-11 / DG-12**: Nếu số lượng user tăng lên hàng nghìn, có thể bổ sung query params tùy chọn sau.
- **DG-13 / DG-14 / DG-15**: Giữ nguyên hiện trạng tốt hơn.
- **Quyết định cuối cùng**: **KEEP**
- **File & đoạn thay đổi**: Không sửa.
- **Kiểm tra trước/sau**: Không đổi hành vi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B11 — Response fallback

- **DG-01**: Đọc response API theo đúng hợp đồng thống nhất, loại bỏ fallback dư thừa/nguy hiểm.
- **DG-02**: `users.api.ts` (dòng 9, 15, 21, 32) dùng `response.data?.data?.user ?? response.data?.user ?? response.data`.
- **DG-03**: `apps/web/src/api/users.api.ts:6-33`; `apps/web/src/api/client.ts:14-35` (`unwrapApiField`, `unwrapApiList`); `apps/api/src/modules/auth/auth.controller.ts:59`.
- **DG-04**: Fallback cuối `?? response.data` sẽ trả về cả envelope `{ success, message, data }` như một `User` nếu `user` bị thiếu; đồng thời lặp lại logic mà `client.ts` đã có sẵn (`unwrapApiList`, `unwrapApiField`).
- **DG-05**: Viết fallback thủ công trước khi dùng helper chuẩn của `client.ts`.
- **DG-06**: `/api/users` luôn trả `{ success, message, data: { users | user } }` qua `sendSuccess`; `/api/auth/profile` trả `{ user }`. `unwrapApiList` và `unwrapApiField` xử lý đúng cả hai dạng này mà không rơi về raw envelope.
- **DG-07**: Đã đọc `apps/web/src/api/client.ts:14-35` và `apps/api/src/modules/auth/auth.controller.ts:59`.
- **DG-08**: (1) Thay bằng `unwrapApiList` / `unwrapApiField` từ `client.ts` và định nghĩa `UserMutationPayload` rõ ràng; (2) Giữ fallback cũ.
- **DG-09**: Phương án (1) — **REMOVE**.
- **DG-10**: Loại bỏ fallback dư thừa `?? response.data`, tái sử dụng helper chuẩn của dự án.
- **DG-11 / DG-12**: Nếu endpoint trả shape khác `users`/`user`, cần cập nhật lại contract ở cả API và client.
- **DG-13 / DG-14 / DG-15**: Nên loại bỏ để tránh lỗi âm thầm khi sai shape response.
- **Quyết định cuối cùng**: **REMOVE**
- **File & đoạn thay đổi**: `apps/web/src/api/users.api.ts` (dùng `unwrapApiList` và `unwrapApiField`, loại bỏ `?? response.data?.users ?? []` và `?? response.data`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B12 — Tên chỉ chứa khoảng trắng

- **DG-01**: Không chấp nhận tên thành viên rỗng hoặc chỉ gồm khoảng trắng (`"   "`), và chuẩn hóa khoảng trắng đầu/cuối trước khi lưu.
- **DG-02**: `user.validator.ts:7,15` dùng `z.string().min(1)` (chấp nhận `"   "`). `AdminUsersPage.tsx:82` kiểm tra `!name` (chuỗi `"   "` là truthy).
- **DG-03**: `apps/api/src/modules/user/user.validator.ts:7,15`; `apps/web/src/pages/admin/AdminUsersPage.tsx:82`.
- **DG-04**: Có thể tạo hoặc sửa thành viên với tên chỉ gồm dấu cách.
- **DG-05**: Thiếu `.trim()` ở cả Zod schema và form handler trên UI.
- **DG-06**: Tên hợp lệ sau `.trim()` phải có ít nhất 1 ký tự và tối đa 100 ký tự.
- **DG-07**: Đã đối chiếu `auth.validation.ts:11` cũng dùng `z.string().trim()...max(100)`.
- **DG-08**: (1) Thêm `.trim().min(1).max(100)` ở `user.validator.ts` (kèm `.trim()` cho `email`, `password`) và `.trim()` ở `AdminUsersPage.tsx`; (2) Chỉ trim ở UI.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Đảm bảo cả API trực tiếp lẫn UI đều chặn tên chỉ có khoảng trắng.
- **DG-11 / DG-12**: Không có tác dụng phụ.
- **DG-13 / DG-14 / DG-15**: Cần sửa để đảm bảo dữ liệu hiển thị và tìm kiếm không bị rỗng.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.validator.ts` (thêm `.trim()` và `.max(100)` cho `name`, `.trim()` cho `email`/`password`); `apps/web/src/pages/admin/AdminUsersPage.tsx` (kiểm tra `!trimmedName || !trimmedEmail` và gửi dữ liệu đã trim).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B13 — Cập nhật mật khẩu qua PUT

- **DG-01**: Cho phép Admin đặt lại mật khẩu cho thành viên qua `PUT /users/:id` khi truyền `password` (tùy chọn), phải hash bằng bcrypt trước khi lưu.
- **DG-02**: `updateUserSchema` (`user.validator.ts:14`) có `password` optional; `userService.updateUser` (`user.service.ts:72-74`) hash `bcrypt.hash(data.password, 10)` khi có `password`. UI `AdminUsersPage.tsx:337` chỉ hiện ô mật khẩu khi tạo mới.
- **DG-03**: `apps/api/src/modules/user/user.validator.ts:14`; `apps/api/src/modules/user/user.service.ts:72-74`; `apps/web/src/pages/admin/AdminUsersPage.tsx:337`.
- **DG-04**: Chức năng hợp lệ; điểm yếu nhỏ trước khi sửa là `password` chưa `.trim()` nên chuỗi toàn khoảng trắng vẫn qua được `min(6)`.
- **DG-05**: Giữ trách nhiệm quản trị reset mật khẩu qua API.
- **DG-06**: Có thể có nhu cầu Admin đặt lại mật khẩu qua API khi hỗ trợ nhân viên/khách hàng.
- **DG-07**: Đã xác minh `user.service.ts` luôn hash mật khẩu mới bằng `bcrypt` và không trả về `password` trong `userPublicSelect`.
- **DG-08**: (1) Giữ cập nhật mật khẩu qua `PUT` và bổ sung `.trim().min(6).max(64)` ở `updateUserSchema`; (2) Xóa `password` khỏi `PUT`.
- **DG-09**: Phương án (1) — **KEEP** (kèm làm chặt validation).
- **DG-10**: Giữ trách nhiệm nghiệp vụ hợp lệ và an toàn.
- **DG-11 / DG-12**: Nếu sau này tách endpoint riêng `PATCH /users/:id/password`, có thể gỡ khỏi `PUT`.
- **DG-13 / DG-14 / DG-15**: Giữ nguyên là hợp lý.
- **Quyết định cuối cùng**: **KEEP**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.validator.ts` (thêm `.trim()` và `.max(64)` cho `password` trong `updateUserSchema`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B14 — Trạng thái lỗi và danh sách rỗng

- **DG-01**: Phân biệt rõ ràng giữa trạng thái tải thất bại (lỗi API/mạng) và trạng thái hệ thống chưa có thành viên nào; cho phép thử lại khi lỗi và xóa lỗi cũ khi tải lại.
- **DG-02**: `AdminUsersPage.tsx:38-48` không reset `error` về `null` khi bắt đầu `fetchUsers`. Dòng 258–279 render `{error && ...}` và sau đó vẫn xét `users.length === 0 ? <EmptyState ... /> : <DataTable ... />`, khiến khi lỗi tải danh sách (`users = []`), màn hình hiện **cả banner lỗi lẫn `"Chưa có thành viên"`**.
- **DG-03**: `apps/web/src/pages/admin/AdminUsersPage.tsx:38-48,258-279`.
- **DG-04**: Khi API lỗi, người dùng thấy thông báo mâu thuẫn ("Không thể tải danh sách" cùng lúc với "Chưa có thành viên"), và không có nút "Thử lại".
- **DG-05**: Viết hai khối JSX độc lập thay vì nhánh điều kiện loại trừ (`error` → `EmptyState` → `DataTable`).
- **DG-06**: Khi `error !== null`, không thể kết luận danh sách thực tế trong DB là rỗng.
- **DG-07**: Đã đọc `AdminUsersPage.tsx:258-279` và `DataTable.tsx:124-129` (đã xử lý riêng trạng thái tìm kiếm không có kết quả).
- **DG-08**: (1) Dùng chuỗi điều kiện `error ? <ErrorBox + Retry /> : users.length === 0 ? <EmptyState /> : <DataTable />` và `setError(null)` trong `fetchUsers`; (2) Giữ nguyên.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: Hiển thị đúng từng trạng thái, tránh hiểu nhầm mất dữ liệu.
- **DG-11 / DG-12**: Không có tác dụng phụ.
- **DG-13 / DG-14 / DG-15**: Cần sửa để UX chính xác.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/web/src/pages/admin/AdminUsersPage.tsx` (reset `setError(null)` ở `fetchUsers`, chuyển sang `error ? ... : users.length === 0 ? ... : <DataTable />` kèm nút `"Thử lại"`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Chưa kiểm tra trực quan trên trình duyệt trong sandbox.
- **Trạng thái**: **PARTIAL**

---

## USR-B15 — Response DELETE

- **DG-01**: Endpoint `DELETE /users/:id` chỉ cần xác nhận xóa thành công, không cần trả về toàn bộ thông tin cá nhân của tài khoản vừa bị xóa.
- **DG-02**: `user.service.ts:94-110` select toàn bộ 9 trường và `user.controller.ts:45-46` trả về `{ user }`. Trong khi `users.api.ts:25-27` khai báo `Promise<void>` và không đọc response body.
- **DG-03**: `apps/api/src/modules/user/user.controller.ts:43-50`; `apps/api/src/modules/user/user.service.ts:94-110`; `apps/web/src/api/users.api.ts:25-27`.
- **DG-04**: Trả về PII (`email`, `phone`, `name`) dư thừa khi xóa thành công.
- **DG-05**: Sao chép pattern `select` từ các hàm khác sang `deleteUser`.
- **DG-06**: Không có consumer nào sử dụng `data.user` từ response của `DELETE /api/users/:id`.
- **DG-07**: Đã kiểm chứng qua `git grep` toàn bộ `apps/` và `users.api.ts:25-27`.
- **DG-08**: (1) `deleteUser` chỉ `select: { id: true }`, controller trả `sendSuccess(res, 200, 'Delete user successfully.', null)`; (2) Giữ nguyên trả `{ user }`.
- **DG-09**: Phương án (1) — **REMOVE**.
- **DG-10**: Giảm dữ liệu dư thừa và tránh phát tán PII không cần thiết.
- **DG-11 / DG-12**: Nếu consumer mới cần `id`, có thể trả `{ id: deleted.id }`, nhưng hiện tại không có consumer nào cần.
- **DG-13 / DG-14 / DG-15**: Nên loại bỏ cho gọn và nhất quán với `Promise<void>`.
- **Quyết định cuối cùng**: **REMOVE**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.service.ts` (`deleteUser` dùng `select: { id: true }`); `apps/api/src/modules/user/user.controller.ts` (`removeUser` trả `data: null`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Không có.
- **Trạng thái**: **PASS**

---

## USR-B16 — Thứ tự danh sách

- **DG-01**: Danh sách thành viên phải có thứ tự xác định, ổn định khi phân trang và không bị nhảy vị trí sau khi cập nhật bản ghi.
- **DG-02**: `user.service.ts:7-18` gọi `prisma.user.findMany({ select: ... })` không có `orderBy`.
- **DG-03**: `apps/api/src/modules/user/user.service.ts:6-19`.
- **DG-04**: PostgreSQL có thể thay đổi thứ tự vật lý của bản ghi sau `UPDATE`, làm dòng bị nhảy trang trên `<DataTable pageSize={6} />`.
- **DG-05**: Thiếu `orderBy` trong query `findMany`.
- **DG-06**: Sắp xếp mặc định mới nhất trước (`createdAt: 'desc'`), tie-breaker theo `id: 'asc'` để đảm bảo tính tất định.
- **DG-07**: Đã xác minh `User` có `createdAt` và `id` trong `packages/database/prisma/schema/user.prisma:8,33`.
- **DG-08**: (1) Thêm `orderBy: [{ createdAt: 'desc' }, { id: 'asc' }]` vào `getUsers()`; (2) Sắp xếp trên Frontend.
- **DG-09**: Phương án (1) — **FIX**.
- **DG-10**: DB trả về thứ tự chuẩn ngay từ đầu, đơn giản và nhất quán cho mọi consumer (`AdminUsersPage`, `AdminStocktakesPage`).
- **DG-11 / DG-12**: Nếu sau này cần sort theo cột khác, có thể mở rộng tham số sort.
- **DG-13 / DG-14 / DG-15**: Cần thiết để phân trang ổn định.
- **Quyết định cuối cùng**: **FIX**
- **File & đoạn thay đổi**: `apps/api/src/modules/user/user.service.ts` (thêm `orderBy: [{ createdAt: 'desc' }, { id: 'asc' }]` trong `getUsers`).
- **Kiểm tra trước/sau**: `check-types` và `lint` đạt 0 lỗi.
- **Rủi ro còn tồn tại**: Chưa kiểm tra trực tiếp trên DB PostgreSQL trong sandbox.
- **Trạng thái**: **PARTIAL**
