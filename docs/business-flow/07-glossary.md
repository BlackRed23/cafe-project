# 07 — Bảng thuật ngữ (Glossary)

Giải thích ngắn gọn các thuật ngữ nghiệp vụ và kỹ thuật xuất hiện trong bộ tài liệu.

| Thuật ngữ | Giải thích dễ hiểu |
|---|---|
| **Actor** | Vai trò người dùng hoặc hệ thống tham gia thực hiện một nghiệp vụ (ví dụ: Khách, `STAFF`, `ADMIN`, `VNPay`, Worker). |
| **Agent (`apps/agent`)** | Dịch vụ phân tích và hỗ trợ mua hàng chạy tách biệt với API chính; quét tồn, phân tích thiếu hàng và lập đề xuất mua. |
| **API-only** | Nghiệp vụ đã có đường dẫn HTTP ở máy chủ nhưng chưa xác nhận được nút/thao tác gọi tương ứng trên giao diện web. |
| **BF-XXX (Flow ID)** | Mã định danh duy nhất cho từng nghiệp vụ trong hệ thống (`BF-001` đến `BF-083`). |
| **CORE / SUPPORTING / ADMINISTRATIVE / AUTOMATED / RECOVERY** | 5 nhóm phân loại nghiệp vụ: Cốt lõi, Hỗ trợ, Quản trị, Tự động và Khôi phục/Ngoại lệ. |
| **CRITICAL / IMPORTANT / MINOR** | Mức độ ảnh hưởng nếu nghiệp vụ gặp sự cố (liên quan tiền/quyền/dữ liệu, vận hành, hoặc cục bộ). |
| **FIX_CANDIDATE** | Điểm nghi vấn phát hiện khi đọc mã nguồn cần đánh giá và sửa ở đợt bảo trì riêng; chưa sửa trong phạm vi tài liệu hóa. |
| **IPN (Instant Payment Notification)** | Thông báo tự động từ cổng thanh toán VNPay gửi về máy chủ API để xác nhận kết quả giao dịch. |
| **JWT** | Mã thông báo đăng nhập (token) trình duyệt lưu để gửi kèm yêu cầu xác thực tới API. |
| **Lot / Lô nguyên liệu** | Nhóm nguyên liệu nhập cùng đợt, có hạn sử dụng, số lượng và trạng thái chất lượng riêng để truy xuất/cách ly/thu hồi. |
| **NOT_RUN** | Chưa thực hiện kiểm thử chạy thật (runtime) trong phạm vi tài liệu này. |
| **PARTIAL** | Nghiệp vụ đã xác minh được một phần mã nguồn nhưng còn nhánh điều kiện, chính sách hoặc điểm gọi chưa đủ bằng chứng tĩnh. |
| **PO (Purchase Order)** | Đơn mua hàng gửi cho nhà cung cấp sau khi yêu cầu mua được duyệt. |
| **PR (Purchase Request)** | Yêu cầu mua hàng nội bộ để đề nghị bổ sung nguyên liệu hoặc hàng hóa. |
| **Purge** | Thao tác xóa hẳn bản ghi sản phẩm đã hết thời gian chờ xóa (khác với hẹn xóa/khôi phục). |
| **RESERVE / CONSUME / RELEASE** | Ba bước giữ hàng cho đơn bán: giữ khi tạo đơn, trừ thực tế khi chuẩn bị, và giải phóng nếu đơn hủy hợp lệ. |
| **SMTP** | Giao thức gửi thư điện tử dùng để gửi đơn mua (PO) qua hộp thư đặt hàng đã cấu hình. |
| **VERIFIED_STATIC** | Đã xác minh điểm vào, luồng xử lý chính và bằng chứng trực tiếp trong mã nguồn tĩnh (không phải xác minh runtime). |
| **Worker / Cron** | Tác vụ chạy nền theo lịch định kỳ hoặc khi khởi động dịch vụ (dọn dữ liệu, hết hạn thanh toán, quét kho). |
