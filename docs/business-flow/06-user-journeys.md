# 06 — Hành trình nghiệp vụ xuyên suốt (User Journeys)

Tổng hợp 5 hành trình nghiệp vụ xuyên suốt quan trọng nhất, được xây dựng hoàn toàn từ các Flow ID đã triển khai trong mã nguồn.

## Hành trình 1: Khách đặt món và thanh toán trực tuyến qua VNPay

- **Mục tiêu:** Khách hàng tự chọn món, đặt đơn, thanh toán qua cổng VNPay và theo dõi đơn cho đến khi hoàn tất.
- **Actor:** Khách chưa đăng nhập → `CUSTOMER` → `VNPay` → `STAFF`/`ADMIN` → Hệ thống.
- **Điều kiện ban đầu:** Thực đơn có sản phẩm khả dụng; khách có tài khoản hoặc đăng ký mới.
- **Trình tự Flow ID:** `BF-001` / `BF-002` → `BF-008` → `BF-009` → `BF-010` → `BF-081` → `BF-015` → `BF-016` → `BF-011` → `BF-012`.
- **Kết quả:** Đơn bán được tạo, hàng được giữ và trừ khi chuẩn bị, tiền được xác nhận qua IPN, khách theo dõi thấy đơn hoàn tất.
- **Ngoại lệ:** Giao dịch quá hạn chưa trả (`BF-019`); đơn bị hủy kèm đánh dấu hoàn tiền nếu đã thu (`BF-013`, `BF-083`, `BF-018`); cần đối soát lại với cổng (`BF-017`).

```mermaid
flowchart LR
    A["BF-001/002 Đăng ký / Đăng nhập"] --> B["BF-008 Duyệt thực đơn"]
    B --> C["BF-009 Giỏ hàng"]
    C --> D["BF-010 Đặt đơn"]
    D --> E["BF-081 Giữ hàng"]
    D --> F["BF-015 Tạo URL VNPay"]
    F --> G["BF-016 VNPay IPN"]
    G --> H["BF-012 Xử lý & hoàn tất đơn"]
    G -. "Lỗi / Quá hạn" .-> I["BF-019 / BF-017 / BF-018"]
```

## Hành trình 2: Nhân sự lập đơn tại quán và xử lý ngoại lệ

- **Mục tiêu:** Phục vụ khách trực tiếp tại quầy, thu tiền mặt, xử lý gián đoạn mạng không trùng đơn và xử lý ngoại lệ hủy/làm lại.
- **Actor:** `STAFF`, `ADMIN`, Hệ thống.
- **Điều kiện ban đầu:** Nhân sự đã đăng nhập khu vực `/admin/*`.
- **Trình tự Flow ID:** `BF-079` → `BF-080` (nếu gián đoạn) → `BF-081` → `BF-014` → `BF-012` → `BF-013` (nếu hủy/làm lại/sửa sai) → `BF-083` (nếu hủy đơn đã thu).
- **Kết quả:** Đơn tại quán được ghi nhận duy nhất, tiền thu được xác nhận, tồn kho cập nhật đúng thực tế hoặc giải phóng khi hủy.
- **Ngoại lệ:** Mất phản hồi khi gửi đơn phải tra lại mã trước khi gửi tiếp (`BF-080`); hủy/làm lại sau khi đã tiêu hao phải lập yêu cầu và được `ADMIN` duyệt (`BF-013`).

```mermaid
flowchart LR
    A["BF-079 Lập đơn tại quán"] --> B{"Mất phản hồi?"}
    B -- "Có" --> C["BF-080 Tra lại mã yêu cầu"]
    B -- "Không" --> D["BF-081 Giữ hàng"]
    C --> D
    D --> E["BF-014 Thu tiền tại quán"]
    E --> F["BF-012 Chuẩn bị & hoàn tất"]
    F -. "Ngoại lệ" .-> G["BF-013 Duyệt hủy / làm lại"]
    G -. "Đã thu tiền" .-> H["BF-083 Đánh dấu cần hoàn"]
```

## Hành trình 3: Mua hàng từ yêu cầu nội bộ (PR) đến nhận hàng và đóng phiếu

- **Mục tiêu:** Bổ sung nguyên liệu/hàng hóa có kiểm soát từ bước tìm nguồn, duyệt nhu cầu, gửi đơn mua, nhận hàng, đối chiếu hóa đơn đến đóng PR.
- **Actor:** `ADMIN` (chủ đạo), `STAFF` (nhận hàng theo quyền), Hệ thống (`BF-065`).
- **Điều kiện ban đầu:** Nhà cung cấp và nguồn cung đã được thiết lập (`BF-042`, `BF-043`); hộp thư gửi thư sẵn sàng nếu gửi email (`BF-059`).
- **Trình tự Flow ID:** `BF-045` → `BF-046` → `BF-047` (nếu gộp) → `BF-048` → `BF-049` → `BF-050` → `BF-052` → `BF-054` → `BF-057` → `BF-058`.
- **Kết quả:** Hàng nhập kho đúng thực nhận, hóa đơn được đối chiếu tách biệt khỏi thanh toán, PR được ghi trả tiền và đóng.
- **Ngoại lệ:** Giao thiếu/vượt (`BF-055`, `PARTIAL`); trả hàng nhà cung cấp (`BF-056`); hủy PO (`BF-053`); điều phối thử không gửi thật (`BF-051`).

```mermaid
flowchart LR
    A["BF-045 Lập PR"] --> B["BF-046 Tìm nguồn"]
    B --> C["BF-047 Gộp PR (tùy chọn)"]
    C --> D["BF-048 Duyệt PR"]
    D --> E["BF-049 Lập PO"]
    E --> F["BF-050 Gửi PO qua SMTP"]
    F --> G["BF-052 Ghi phản hồi NCC"]
    G --> H["BF-054 Nhận hàng"]
    H --> I["BF-057 Đối chiếu hóa đơn"]
    I --> J["BF-058 Ghi trả & đóng PR"]
    H -. "Sai lệch / Trả hàng" .-> K["BF-055 / BF-056"]
```

## Hành trình 4: Kiểm soát chất lượng và đối soát tồn kho

- **Mục tiêu:** Duy trì số liệu kho chính xác và an toàn thực phẩm qua theo dõi lô, xử lý sự cố, kiểm kê và cách ly/thu hồi lô lỗi.
- **Actor:** `STAFF`, `ADMIN`, Hệ thống.
- **Điều kiện ban đầu:** Nguyên liệu và lô hàng đã tồn tại (`BF-028`, `BF-030` hoặc `BF-054`).
- **Trình tự Flow ID:** `BF-029` → (`BF-032` / `BF-033` / `BF-034` / `BF-035` / `BF-036` / `BF-039`) → `BF-037` / `BF-038` → `BF-065`.
- **Kết quả:** Sổ kho khớp thực tế, lô nghi ngờ bị cách ly/thu hồi kèm lịch sử truy xuất, biến động sau commit kích hoạt đánh giá lại tồn.
- **Ngoại lệ:** Không cho phép xóa vật lý lô nguyên liệu (`BF-037`); không cho tạo mới phiên kiểm kê qua đường cũ (`BF-039`).

## Hành trình 5: Agent phát hiện rủi ro tồn kho và lập đề xuất mua có người duyệt

- **Mục tiêu:** Tự động giám sát tồn kho, phân tích nguy cơ thiếu hàng và đề xuất phương án mua để `ADMIN` xem xét trước khi tạo PR chờ duyệt.
- **Actor:** Hệ thống / Worker (`apps/agent`), `ADMIN`.
- **Điều kiện ban đầu:** Cấu hình vận hành và dịch vụ Agent được bật (`BF-060`); ngưỡng tồn đã đặt (`BF-031`).
- **Trình tự Flow ID:** `BF-064` / `BF-065` / `BF-063` → `BF-067` → `BF-071` → `BF-073` (tùy cấu hình, `PARTIAL`) → `BF-074` / `BF-075` → `BF-076` (`PARTIAL`) → `BF-077`.
- **Kết quả:** Phát hiện sớm thiếu hụt, lưu đề xuất có phiên bản, `ADMIN` xem xét quyết định trước khi sinh PR chờ duyệt.
- **Ngoại lệ:** Thử lại phân tích lỗi (`BF-068`); thử lại/loại mục lỗi trong phiên đề xuất mua (`BF-072`); phục hồi cảnh báo còn chờ (`BF-066`, `PARTIAL`); kiểm chứng lần chạy (`BF-078`, `PARTIAL`).

> [!IMPORTANT]
> Hành trình 5 chứa nhiều nghiệp vụ `PARTIAL` (`BF-066`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-078`). Chưa xác minh vận hành thực tế khi chạy nền hoặc kết nối nhiều lần gián đoạn.
