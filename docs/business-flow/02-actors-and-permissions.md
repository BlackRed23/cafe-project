# 02 — Tác nhân và phân quyền

## Nguồn xác minh quyền

- Vai trò lưu trong cơ sở dữ liệu (`packages/database/prisma/schema/user.prisma:1-18`): `CUSTOMER` (mặc định), `STAFF`, `ADMIN`.
- Kiểm tra phía API (`apps/api/src/modules/auth/auth.middleware.ts:39-79`): `verifyAuthToken()` gắn danh tính tài khoản hiện tại; `roleMiddleware()` / `requireRole()` kiểm tra vai trò được phép trên từng route.
- Kiểm tra phía giao diện (`apps/web/src/routes/ProtectedRoute.tsx`, `AdminRoute.tsx`, `AdminOnlyRoute.tsx`):
  - `ProtectedRoute`: yêu cầu đã đăng nhập.
  - `AdminRoute`: cho phép `ADMIN` hoặc `STAFF`.
  - `AdminOnlyRoute`: chỉ cho phép `ADMIN`.
- Quyền giao diện và quyền API được kiểm tra **độc lập**. Vai trò `STAFF` không mặc nhiên có quyền duyệt hoặc cấu hình.

## Danh sách tác nhân thực tế

| Tác nhân | Loại | Trách nhiệm chính | Giới hạn chính |
|---|---|---|---|
| **Khách chưa đăng nhập** | Ngữ cảnh truy cập | Duyệt thực đơn, xem chi tiết món/danh mục, chuẩn bị giỏ hàng cục bộ, đăng ký, đăng nhập, quên/đặt lại mật khẩu | Không đặt đơn, không thanh toán, không xem lịch sử đơn hoặc khu vực quản trị |
| **CUSTOMER (Người đăng nhập)** | Vai trò `UserRole` | Quản lý hồ sơ cá nhân, đổi mật khẩu, đặt đơn bán, thanh toán trực tuyến, theo dõi đơn của mình, đăng xuất | Chỉ xem/thao tác dữ liệu của chính mình; không vào `/admin/*` |
| **STAFF** | Vai trò `UserRole` | Vào khu vực quản trị vận hành: xem bảng điều khiển tóm tắt, tra cứu sản phẩm/công thức/nguyên liệu/tồn kho/lô, lập và xử lý đơn tại quán, xác nhận thanh toán tại quán, nhập kho trực tiếp nguyên liệu/ghi hao hụt, lập sự cố hoặc đề xuất điều chỉnh, đếm/nộp kiểm kê, nhận hàng mua theo quyền và xem thông báo | Không quản lý thành viên, nhà cung cấp, cấu hình hệ thống, hộp thư đặt hàng; không tự duyệt sự cố/điều chỉnh/kiểm kê/yêu cầu mua; không chạy Agent hay mô phỏng bán |
| **ADMIN** | Vai trò `UserRole` | Toàn quyền vận hành và quản trị: quản lý thành viên, danh mục, sản phẩm, công thức, topping, nguyên liệu, ngưỡng tồn, nhà cung cấp, nguồn cung, PR/PO, gửi email PO, duyệt ngoại lệ/hoàn tiền/đối soát, mô phỏng bán, cấu hình hệ thống, hộp thư đặt hàng và vận hành Agent | Các thao tác gửi email, hoàn tiền qua cổng, tự động tạo PR còn chịu cổng cấu hình/chính sách |
| **VNPay** | Hệ thống ngoài | Gửi thông báo kết quả thanh toán (IPN) tới `/api/payments/webhook/vnpay-ipn` | Phải vượt qua kiểm tra chữ ký, số tiền và chống lặp |
| **Hệ thống / Lịch API / Worker** | Tác nhân tự động | Hết hạn thanh toán, dọn sản phẩm/ảnh đến hạn, quét tồn định kỳ, đánh giá lại tồn sau biến động, khôi phục cảnh báo, giữ/nhả hàng cho đơn, đánh dấu tiền hoàn khi hủy, ngắt phiên mất hiệu lực, tiếp tục phiên mua đang chờ | Phụ thuộc cờ cấu hình và dịch vụ nội bộ đang chạy |

## Ma trận tác nhân và nhóm nghiệp vụ

| Miền nghiệp vụ | Flow ID tiêu biểu | Khách | CUSTOMER | STAFF | ADMIN | Hệ thống / Ngoài |
|---|---|:---:|:---:|:---:|:---:|:---:|
| Đăng ký, đăng nhập, quên mật khẩu | BF-001, BF-002, BF-004 | Có | — | — | — | — |
| Đăng xuất, sửa hồ sơ, đổi mật khẩu | BF-003, BF-005, BF-006 | — | Có | Có | Có | BF-082 (tự ngắt phiên) |
| Quản lý thành viên | BF-007 | — | — | — | Có | — |
| Thực đơn và giỏ hàng | BF-008, BF-009 | Có | Có | Có | Có | — |
| Đặt đơn và theo dõi đơn cá nhân | BF-010, BF-011, BF-015 | — | Có | Có | Có | BF-016 (VNPay IPN), BF-019 (hết hạn) |
| Lập/xử lý đơn tại quán và thu tại quầy | BF-079, BF-080, BF-012, BF-014 | — | — | Có | Có | BF-081 (giữ/nhả hàng), BF-083 (đánh dấu hoàn) |
| Ngoại lệ đơn (hủy, làm lại, sửa sai) | BF-013 | — | — | Đề xuất | Đề xuất & Duyệt | — |
| Đối soát và hoàn tiền | BF-017, BF-018 | — | — | — | Có | — |
| Quản trị danh mục, sản phẩm, công thức, topping, nguyên liệu, ngưỡng | BF-020–BF-023, BF-026–BF-028, BF-031 | — | — | Xem | Toàn quyền | BF-024, BF-025 (dọn nền) |
| Tra cứu tồn, nhập trực tiếp, hao hụt, kiểm kê | BF-029, BF-030, BF-033, BF-039 | — | — | Theo quyền | Có (duyệt kiểm kê) | BF-065 (đánh giá sau biến động) |
| Xuất nội bộ, điều chỉnh tồn hàng, cách ly/thu hồi/nhận lại lô | BF-032, BF-036, BF-037, BF-038 | — | — | — | Có | — |
| Sự cố nguyên liệu, đề xuất điều chỉnh sổ | BF-034, BF-035 | — | — | Lập / Xem | Duyệt / Đính chính | — |
| Mô phỏng bán hàng và hoàn tác | BF-040, BF-041 | — | — | — | Có | — |
| Nhà cung cấp, nguồn cung, hạn dùng | BF-042, BF-043, BF-044 | — | — | — | Có | — |
| Yêu cầu mua (PR), đơn mua (PO), gửi thư, đối chiếu hóa đơn, đóng PR | BF-045–BF-053, BF-056–BF-058 | — | — | — | Có | — |
| Nhận hàng mua và ghi sai lệch | BF-054, BF-055 | — | — | Theo quyền | Có | BF-065 (nhận PR phát sự kiện) |
| Hộp thư đặt hàng & cấu hình vận hành | BF-059, BF-060 | — | — | — | Có | — |
| Báo cáo và thông báo | BF-061, BF-062 | — | — | Tóm tắt / Xem | Đầy đủ | — |
| Agent quét, phân tích, đề xuất và kiểm chứng | BF-063, BF-067–BF-072, BF-074, BF-075, BF-077, BF-078 | — | — | — | Có | BF-064, BF-065, BF-066, BF-073, BF-076 |

## Các điểm lệch quyền cần lưu ý

Các điểm sau đã được ghi nhận trong truy vết tĩnh (chưa kết luận lỗi cho tới khi có kiểm chứng nghiệp vụ/runtime):

- **BF-046 (Tìm nguồn mua):** Giao diện có nhánh đề nghị cho `STAFF`, nhưng API giữ yêu cầu mua (`sourcing-holds`) giới hạn `ADMIN`.
- **BF-054 (Nhận hàng mua):** Giao diện và ngữ cảnh nhận giới hạn `STAFF` đối với hàng đóng gói, nhưng cần đối chiếu thêm ở đường ghi `POST/PATCH`.
- **BF-002 (Nhận diện vai trò):** `validUser()` chấp nhận thêm giá trị `USER`, trong khi `UserRole` trong Prisma và `verifySignedToken()` chỉ có `CUSTOMER`, `STAFF`, `ADMIN`.
- **BF-003 / BF-006 / BF-007 / BF-082 (Hiệu lực JWT):** Đăng xuất và ngắt phiên mới xác nhận dọn dữ liệu tại trình duyệt; chưa xác minh thu hồi JWT còn lưu nơi khác ở phía máy chủ.
