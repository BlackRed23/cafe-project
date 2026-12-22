# 01 — Tổng quan hệ thống

## Phạm vi hệ thống

Hệ thống **cafe-project** hỗ trợ vận hành quán cà phê trên một ứng dụng web dùng chung cho khách hàng và nhân sự quản trị, kết nối với máy chủ API trung tâm, cơ sở dữ liệu PostgreSQL và dịch vụ Agent hỗ trợ phân tích tồn kho/mua hàng.

## Mục tiêu nghiệp vụ

1. **Bán hàng đa kênh nội bộ:** Cho phép khách hàng duyệt thực đơn, chuẩn bị giỏ hàng, đặt đơn và theo dõi trạng thái; đồng thời cho phép nhân sự lập và xử lý đơn trực tiếp tại quán.
2. **Thu tiền và kiểm soát ngoại lệ thanh toán:** Hỗ trợ ghi nhận tiền mặt tại quán, thanh toán trực tuyến qua VNPay, tiếp nhận kết quả tự động (IPN), đối soát và quản lý hoàn tiền theo quy trình.
3. **Quản trị kho theo lô và định mức:** Theo dõi tồn kho hàng đóng gói và nguyên liệu pha chế theo lô, hạn dùng, công thức pha chế, xuất dùng nội bộ, hao hụt, sự cố và kiểm kê.
4. **Mua hàng có kiểm soát:** Quản lý nhà cung cấp, nguồn cung, lập/gộp/duyệt yêu cầu mua (PR), tạo và gửi đơn mua (PO), nhận hàng, ghi sai lệch, trả hàng nhà cung cấp và đối chiếu hóa đơn.
5. **Giám sát và hỗ trợ quyết định bằng Agent:** Quét tồn kho định kỳ hoặc theo sự kiện, phân tích nguy cơ thiếu hàng, gợi ý nhập bổ sung và hỗ trợ lập đề xuất mua có bước người duyệt.

## Các nhóm chức năng chính

| Nhóm chức năng | Mô tả nghiệp vụ | Module chính |
|---|---|---|
| Tài khoản và phân quyền | Đăng ký, đăng nhập (mật khẩu / Google), quên/đổi mật khẩu, hồ sơ cá nhân và quản lý thành viên | `auth`, `user` |
| Thực đơn và cấu hình hàng bán | Danh mục, sản phẩm, công thức pha chế theo phiên bản, topping | `category`, `product`, `recipe` |
| Bán hàng và thanh toán | Giỏ hàng, đặt đơn, xử lý đơn tại quán, ngoại lệ hủy/làm lại, tiền mặt, VNPay, IPN, đối soát và hoàn tiền | `order`, `payment`, `cron` |
| Kho và nguyên liệu | Nguyên liệu, lô hàng, nhập kho trực tiếp, ngưỡng tồn, xuất nội bộ, hao hụt, sự cố, đối chiếu/sửa sổ, cách ly/thu hồi lô và kiểm kê | `ingredient`, `inventory` |
| Mô phỏng bán hàng | Chạy mô phỏng tiêu hao kho và hoàn tác theo giao dịch/đợt | `simulate-sale` |
| Mua hàng và nhà cung cấp | Nhà cung cấp, nguồn cung, yêu cầu hạn dùng, PR, PO, gửi email PO, phản hồi, hủy, nhận hàng, sai lệch, trả hàng, hóa đơn và đóng PR | `supplier`, `purchase`, `email`, `email-account` |
| Giám sát và báo cáo | Bảng điều khiển chỉ số kinh doanh/kho, tổng hợp thông báo và thiết lập vận hành | `dashboard`, `system-setting` |
| Agent phân tích và đề xuất mua | Quét kho, đánh giá lại sau biến động, phục hồi cảnh báo, phân tích thiếu hàng, khuyến nghị và quy trình đề xuất mua có phiên bản | `agent`, `apps/agent` |

## Quan hệ giữa các thành phần

```mermaid
flowchart LR
    Customer["Khách hàng"] --> Web["Web App (React/Vite)"]
    Staff["STAFF / ADMIN"] --> Web
    Web --> API["API Server (Express)"]
    API --> DB[("PostgreSQL (Prisma)")]
    API --> Agent["Agent Service (apps/agent)"]
    Agent --> API
    API --> VNPay["Cổng VNPay"]
    VNPay -. "IPN Callback" .-> API
    API --> SMTP["Máy chủ SMTP (Gmail)"]
    API --> Cloud["Cloudinary (ảnh sản phẩm)"]
    Cron["Tác vụ nền (cron / worker)"] --> API
    Cron --> Agent
```

- **Web (`apps/web`):** Chạy chung giao diện khách (`/`, `/products`, `/cart`, `/checkout`, `/my-orders`, `/profile`) và khu vực quản trị (`/admin/*`).
- **API (`apps/api`):** Điểm kiểm soát nghiệp vụ, xác thực người dùng, kiểm tra vai trò, ghi dữ liệu qua Prisma và điều phối 18 module (`auth`, `agent`, `category`, `cron`, `dashboard`, `email`, `email-account`, `ingredient`, `inventory`, `order`, `payment`, `product`, `purchase`, `recipe`, `simulate-sale`, `supplier`, `system-setting`, `user`).
- **Database (`packages/database`):** Lưu trữ dữ liệu bằng PostgreSQL qua Prisma schema tách theo miền (`user`, `category`, `product`, `order`, `inventory`, `purchase`, `system`, `main`).
- **Agent (`apps/agent`):** Tiến trình HTTP và worker quét kho tách biệt; giao tiếp với API qua các route nội bộ có cơ chế xác thực dịch vụ.
- **Tích hợp bên ngoài:** Cổng thanh toán VNPay, SMTP (hộp thư đặt hàng Gmail), dịch vụ ảnh Cloudinary và xác thực Google.

## Ranh giới hệ thống

### Trong phạm vi

- 83 nghiệp vụ thuộc 5 nhóm (`CORE`, `SUPPORTING`, `ADMINISTRATIVE`, `AUTOMATED`, `RECOVERY`) được xác minh tĩnh trên mã nguồn.
- Các điểm vào giao diện (`apps/web/src/routes/AppRoutes.tsx`), 219 đăng ký route API Express (+ `GET /health`) và các worker/tác vụ nền đã khai báo.

### Ngoài phạm vi hoặc chưa xác minh vận hành

- Không khẳng định các dịch vụ ngoài (VNPay, SMTP, Cloudinary, Google OAuth) hoặc worker `apps/agent` đã được bật và hoạt động trên môi trường thực tế.
- Router `apps/api/src/modules/email/email.route.ts` chưa thấy gắn trực tiếp tại `apps/api/src/index.ts`; việc gửi đơn mua đi qua route của `purchase`.
- Một số thao tác đã có API nhưng chưa thấy nút gọi trên UI (`API-only`), xem chi tiết tại [03-flow-catalog.md](03-flow-catalog.md) và [08-limitations.md](08-limitations.md).
- Không có kiểm thử runtime trong phạm vi bộ tài liệu này.
