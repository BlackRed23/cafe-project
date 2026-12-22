# 03 — Danh mục nghiệp vụ (Flow Catalog)

Tổng cộng **83 Flow ID** được trình bày trong **81 tệp nghiệp vụ chi tiết** tại `docs/business-flow/flows/`.

- **Trạng thái xác minh tĩnh:** 74 `VERIFIED_STATIC`, 9 `PARTIAL`.
- **Mức độ quan trọng:** 56 `CRITICAL`, 24 `IMPORTANT`, 3 `MINOR`.
- **Thay đổi phân loại đã áp dụng sau rà soát Phase 3.0:** `BF-033` và `BF-039` chuyển từ `RECOVERY` sang `CORE` (giữ `CRITICAL`).
- **Nghiệp vụ dùng chung tệp:** `BF-080` đặt mục riêng trong `BF-079`; `BF-083` đặt mục riêng trong `BF-012`.
- **Lưu ý runtime:** Trạng thái `VERIFIED_STATIC` chỉ xác nhận điểm vào và logic trong mã nguồn, chưa phải kiểm chứng chạy thật (`NOT_RUN`). Đối chiếu cuối Phase 4.2/5.1/6.1: `BF-018` bảo lưu phát hiện `NEW-01` (`FIX` P0, chưa sửa source); `BF-070` thực tế chỉ lưu đề xuất V1 (HTTP `202`), chưa tạo PR trực tiếp (`ISS-018`).

## Tổng hợp theo nhóm

| Nhóm | Số Flow ID | VERIFIED_STATIC | PARTIAL | Liên kết nhanh |
|---|---:|---:|---:|---|
| CORE | 27 | 24 | 3 | [Xem nhóm CORE](#core) |
| SUPPORTING | 14 | 13 | 1 | [Xem nhóm SUPPORTING](#supporting) |
| ADMINISTRATIVE | 13 | 13 | 0 | [Xem nhóm ADMINISTRATIVE](#administrative) |
| AUTOMATED | 11 | 9 | 2 | [Xem nhóm AUTOMATED](#automated) |
| RECOVERY | 18 | 15 | 3 | [Xem nhóm RECOVERY](#recovery) |

## CORE

Nghiệp vụ cốt lõi tạo giá trị chính của quán: bán hàng, thu tiền, kho cơ bản, mua hàng và đề xuất mua.

| Flow ID | Tên nghiệp vụ | Mức độ | Actor | Kênh kích hoạt | Xác minh | Tài liệu chi tiết |
|---|---|---|---|---|---|---|
| BF-008 | Duyệt thực đơn | IMPORTANT | Khách | UI W02, W07, W08 | VERIFIED_STATIC | [Chi tiết](flows/BF-008-duyet-thuc-don.md) |
| BF-009 | Chuẩn bị giỏ hàng | IMPORTANT | Khách | UI W08, W09 | VERIFIED_STATIC | [Chi tiết](flows/BF-009-chuan-bi-gio-hang.md) |
| BF-010 | Đặt đơn bán | CRITICAL | Người đăng nhập | UI W10 | VERIFIED_STATIC | [Chi tiết](flows/BF-010-dat-don-ban.md) |
| BF-011 | Theo dõi đơn của mình | IMPORTANT | Người đăng nhập | UI W12 | VERIFIED_STATIC | [Chi tiết](flows/BF-011-theo-doi-don.md) |
| BF-012 | Xử lý đơn tại quán | CRITICAL | STAFF, ADMIN | UI W31, W32 | VERIFIED_STATIC | [Chi tiết](flows/BF-012-xu-ly-don.md) |
| BF-014 | Ghi nhận thanh toán tại quán | CRITICAL | STAFF, ADMIN | UI W32 | VERIFIED_STATIC | [Chi tiết](flows/BF-014-ghi-nhan-thanh-toan.md) |
| BF-015 | Thanh toán trực tuyến | CRITICAL | Người đăng nhập | UI W10, W11, W12 | VERIFIED_STATIC | [Chi tiết](flows/BF-015-thanh-toan-truc-tuyen.md) |
| BF-029 | Tra cứu tồn và biến động | IMPORTANT | STAFF, ADMIN | UI W22, W23, W25, W27, W28, W29 | VERIFIED_STATIC | [Chi tiết](flows/BF-029-tra-cuu-ton-va-bien-dong.md) |
| BF-030 | Nhập kho trực tiếp | CRITICAL | STAFF, ADMIN | UI W22, W27, W29 | VERIFIED_STATIC | [Chi tiết](flows/BF-030-nhap-kho-truc-tiep.md) |
| BF-032 | Xuất dùng nội bộ | CRITICAL | ADMIN | UI W23 | VERIFIED_STATIC | [Chi tiết](flows/BF-032-xuat-dung-noi-bo.md) |
| BF-033 | Ghi nhận hao hụt | CRITICAL | STAFF, ADMIN | UI W22 | VERIFIED_STATIC | [Chi tiết](flows/BF-033-ghi-nhan-hao-hut.md) |
| BF-039 | Xử lý phiên kiểm kê đã có | CRITICAL | STAFF, ADMIN | UI W24, W27 | VERIFIED_STATIC | [Chi tiết](flows/BF-039-xu-ly-phien-kiem-ke-da-co.md) |
| BF-045 | Lập và quản lý yêu cầu mua | CRITICAL | ADMIN | UI W27, W29, W34, W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-045-lap-va-quan-ly-yeu-cau-mua.md) |
| BF-046 | Tìm nguồn cho nhu cầu mua | IMPORTANT | ADMIN | UI W34, W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-046-tim-nguon-cho-nhu-cau-mua.md) |
| BF-047 | Gộp nhu cầu mua | CRITICAL | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-047-gop-nhu-cau-mua.md) |
| BF-048 | Xét duyệt yêu cầu mua | CRITICAL | ADMIN | UI W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-048-xet-duyet-yeu-cau-mua.md) |
| BF-049 | Lập đơn mua cho nhà cung cấp | CRITICAL | ADMIN | UI W34, W35, W36 | VERIFIED_STATIC | [Chi tiết](flows/BF-049-lap-don-mua-cho-nha-cung-cap.md) |
| BF-050 | Soạn và gửi đơn mua | CRITICAL | ADMIN | UI W35 | PARTIAL | [Chi tiết](flows/BF-050-soan-va-gui-don-mua.md) |
| BF-052 | Ghi nhận phản hồi đơn mua | CRITICAL | ADMIN | UI W34, W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-052-ghi-nhan-phan-hoi-don-mua.md) |
| BF-054 | Nhận hàng mua | CRITICAL | STAFF, ADMIN | UI W34, W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-054-nhan-hang-mua.md) |
| BF-057 | Đối chiếu hóa đơn mua | CRITICAL | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-057-doi-chieu-hoa-don-mua.md) |
| BF-058 | Ghi thanh toán và đóng yêu cầu mua | CRITICAL | ADMIN | UI W35 | VERIFIED_STATIC | [Chi tiết](flows/BF-058-ghi-thanh-toan-va-dong-yeu-cau-mua.md) |
| BF-070 | Chuyển khuyến nghị thành yêu cầu mua *(thực tế lưu đề xuất V1 — `ISS-018`)* | CRITICAL | ADMIN | API-only E030 | VERIFIED_STATIC | [Chi tiết](flows/BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md) |
| BF-071 | Lập phương án mua bằng agent | IMPORTANT | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-071-lap-phuong-an-mua-bang-agent.md) |
| BF-074 | Kiểm soát phiên bản đề xuất mua | CRITICAL | ADMIN | API-only E034 | PARTIAL | [Chi tiết](flows/BF-074-kiem-soat-phien-ban-de-xuat-mua.md) |
| BF-075 | Xem xét phương án mua theo từng bước | CRITICAL | ADMIN | UI W37 | PARTIAL | [Chi tiết](flows/BF-075-xem-xet-phuong-an-mua-theo-tung-buoc.md) |
| BF-079 | Lập đơn tại quán | CRITICAL | STAFF, ADMIN | UI W31 | VERIFIED_STATIC | [Chi tiết](flows/BF-079-lap-don-tai-quan.md) |

## SUPPORTING

Nghiệp vụ hỗ trợ tài khoản cá nhân, báo cáo, thông báo, mô phỏng bán hàng và công cụ phân tích.

| Flow ID | Tên nghiệp vụ | Mức độ | Actor | Kênh kích hoạt | Xác minh | Tài liệu chi tiết |
|---|---|---|---|---|---|---|
| BF-001 | Đăng ký tài khoản | CRITICAL | Khách | UI W04 | VERIFIED_STATIC | [Chi tiết](flows/BF-001-dang-ky-tai-khoan.md) |
| BF-002 | Đăng nhập và nhận diện phiên | CRITICAL | Khách | UI W03, W04 | VERIFIED_STATIC | [Chi tiết](flows/BF-002-dang-nhap-va-nhan-dien-phien.md) |
| BF-003 | Đăng xuất | CRITICAL | Người đăng nhập | UI • đăng xuất | VERIFIED_STATIC | [Chi tiết](flows/BF-003-dang-xuat.md) |
| BF-005 | Sửa hồ sơ | MINOR | Người đăng nhập | UI W14 | VERIFIED_STATIC | [Chi tiết](flows/BF-005-sua-ho-so.md) |
| BF-006 | Đổi mật khẩu | CRITICAL | Người đăng nhập | UI W13, W41 | VERIFIED_STATIC | [Chi tiết](flows/BF-006-doi-mat-khau.md) |
| BF-040 | Mô phỏng bán hàng | IMPORTANT | ADMIN | UI W33 | VERIFIED_STATIC | [Chi tiết](flows/BF-040-mo-phong-ban-hang.md) |
| BF-051 | Ghi nhận điều phối thử | IMPORTANT | ADMIN | API-only E142 | VERIFIED_STATIC | [Chi tiết](flows/BF-051-ghi-nhan-dieu-phoi-thu.md) |
| BF-061 | Xem tình hình kinh doanh | IMPORTANT | STAFF, ADMIN | UI W17 | VERIFIED_STATIC | [Chi tiết](flows/BF-061-xem-tinh-hinh-kinh-doanh.md) |
| BF-062 | Theo dõi thông báo | MINOR | STAFF, ADMIN | UI W43 | VERIFIED_STATIC | [Chi tiết](flows/BF-062-theo-doi-thong-bao.md) |
| BF-063 | Quét kho theo yêu cầu | IMPORTANT | ADMIN | UI W22 | VERIFIED_STATIC | [Chi tiết](flows/BF-063-quet-kho-theo-yeu-cau.md) |
| BF-067 | Phân tích nguy cơ thiếu hàng | IMPORTANT | ADMIN | UI W27 | VERIFIED_STATIC | [Chi tiết](flows/BF-067-phan-tich-nguy-co-thieu-hang.md) |
| BF-069 | Xin gợi ý nhập bổ sung | IMPORTANT | ADMIN | API-only E028 | VERIFIED_STATIC | [Chi tiết](flows/BF-069-xin-goi-y-nhap-bo-sung.md) |
| BF-077 | Tra cứu hoạt động agent | IMPORTANT | ADMIN | UI W37, W38, W39 | VERIFIED_STATIC | [Chi tiết](flows/BF-077-tra-cuu-hoat-dong-agent.md) |
| BF-078 | Kiểm chứng lần chạy agent | IMPORTANT | ADMIN | API-only E207 | PARTIAL | [Chi tiết](flows/BF-078-kiem-chung-lan-chay-agent.md) |

## ADMINISTRATIVE

Nghiệp vụ quản trị danh mục, sản phẩm, công thức, nguyên liệu, nhà cung cấp và cấu hình hệ thống.

| Flow ID | Tên nghiệp vụ | Mức độ | Actor | Kênh kích hoạt | Xác minh | Tài liệu chi tiết |
|---|---|---|---|---|---|---|
| BF-007 | Quản lý thành viên | CRITICAL | ADMIN | UI W40 | VERIFIED_STATIC | [Chi tiết](flows/BF-007-quan-ly-thanh-vien.md) |
| BF-020 | Quản lý danh mục | IMPORTANT | ADMIN | UI W26 | VERIFIED_STATIC | [Chi tiết](flows/BF-020-quan-ly-danh-muc.md) |
| BF-021 | Quản lý hàng bán | CRITICAL | ADMIN | UI W18, W20, W21 | VERIFIED_STATIC | [Chi tiết](flows/BF-021-quan-ly-hang-ban.md) |
| BF-022 | Ngừng kinh doanh sản phẩm | CRITICAL | ADMIN | UI W18 | VERIFIED_STATIC | [Chi tiết](flows/BF-022-ngung-kinh-doanh-san-pham.md) |
| BF-026 | Thiết lập công thức pha chế | CRITICAL | ADMIN | UI W18, W19, W21 | VERIFIED_STATIC | [Chi tiết](flows/BF-026-thiet-lap-cong-thuc-pha-che.md) |
| BF-027 | Quản lý topping | IMPORTANT | ADMIN | API-only E056 | VERIFIED_STATIC | [Chi tiết](flows/BF-027-quan-ly-topping.md) |
| BF-028 | Quản lý nguyên liệu | CRITICAL | ADMIN | UI W22, W23 | VERIFIED_STATIC | [Chi tiết](flows/BF-028-quan-ly-nguyen-lieu.md) |
| BF-031 | Đặt ngưỡng tồn | CRITICAL | ADMIN | UI W27, W29 | VERIFIED_STATIC | [Chi tiết](flows/BF-031-dat-nguong-ton.md) |
| BF-042 | Quản lý nhà cung cấp | IMPORTANT | ADMIN | UI W30 | VERIFIED_STATIC | [Chi tiết](flows/BF-042-quan-ly-nha-cung-cap.md) |
| BF-043 | Quản lý nguồn cung sản phẩm | IMPORTANT | ADMIN | UI W30 | VERIFIED_STATIC | [Chi tiết](flows/BF-043-quan-ly-nguon-cung-san-pham.md) |
| BF-044 | Thiết lập yêu cầu hạn dùng | IMPORTANT | ADMIN | API-only E116 | VERIFIED_STATIC | [Chi tiết](flows/BF-044-thiet-lap-yeu-cau-han-dung.md) |
| BF-059 | Quản lý hộp thư đặt hàng | CRITICAL | ADMIN | UI W42 | VERIFIED_STATIC | [Chi tiết](flows/BF-059-quan-ly-hop-thu-dat-hang.md) |
| BF-060 | Cấu hình vận hành | CRITICAL | ADMIN | UI W42 | VERIFIED_STATIC | [Chi tiết](flows/BF-060-cau-hinh-van-hanh.md) |

## AUTOMATED

Nghiệp vụ chạy tự động theo sự kiện, callback cổng thanh toán hoặc lịch nền.

| Flow ID | Tên nghiệp vụ | Mức độ | Actor | Kênh kích hoạt | Xác minh | Tài liệu chi tiết |
|---|---|---|---|---|---|---|
| BF-016 | Tiếp nhận kết quả thanh toán | CRITICAL | VNPay | Callback VNPay | VERIFIED_STATIC | [Chi tiết](flows/BF-016-tiep-nhan-ket-qua-thanh-toan.md) |
| BF-019 | Hết hạn thanh toán và hủy đơn quá hạn | CRITICAL | Hệ thống | Nền • lịch API hoặc khởi động | VERIFIED_STATIC | [Chi tiết](flows/BF-019-het-han-thanh-toan-va-huy-don-qua-han.md) |
| BF-024 | Dọn sản phẩm đến hạn | IMPORTANT | Hệ thống | Nền • lịch API hoặc khởi động | VERIFIED_STATIC | [Chi tiết](flows/BF-024-don-san-pham-den-han.md) |
| BF-025 | Dọn ảnh sản phẩm | MINOR | Hệ thống | Nền • mỗi 5 phút | VERIFIED_STATIC | [Chi tiết](flows/BF-025-don-anh-san-pham.md) |
| BF-064 | Giám sát tồn định kỳ | IMPORTANT | Hệ thống | Nền • lịch, CLI hoặc API khởi động | VERIFIED_STATIC | [Chi tiết](flows/BF-064-giam-sat-ton-dinh-ky.md) |
| BF-065 | Đánh giá lại tồn sau biến động | IMPORTANT | Hệ thống | Tự động • sự kiện kho | VERIFIED_STATIC | [Chi tiết](flows/BF-065-danh-gia-lai-ton-sau-bien-dong.md) |
| BF-073 | Tạo yêu cầu chờ duyệt từ phân tích | CRITICAL | Hệ thống | Tự động • gọi API nội bộ | PARTIAL | [Chi tiết](flows/BF-073-tao-yeu-cau-cho-duyet-tu-phan-tich.md) |
| BF-076 | Tiếp tục phiên mua đang chờ | CRITICAL | Hệ thống | Nền • khi mở API và mỗi 10 giây | PARTIAL | [Chi tiết](flows/BF-076-tiep-tuc-phien-mua-dang-cho.md) |
| BF-081 | Giữ và giải phóng hàng cho đơn | CRITICAL | Hệ thống | Tự động • tạo hoặc đổi trạng thái đơn | VERIFIED_STATIC | [Chi tiết](flows/BF-081-giu-va-giai-phong-hang-cho-don.md) |
| BF-082 | Ngắt phiên không còn hợp lệ | CRITICAL | Hệ thống | Tự động • xác minh phiên | VERIFIED_STATIC | [Chi tiết](flows/BF-082-ngat-phien-khong-con-hop-le.md) |
| BF-083 | Xử lý khoản thu khi đơn bị hủy | CRITICAL | Hệ thống | Tự động • hủy đơn | VERIFIED_STATIC | [BF-083 (Dùng chung tệp BF-012)](flows/BF-012-xu-ly-don.md#bf-083) |

## RECOVERY

Nghiệp vụ khôi phục, đối soát, bù trừ, xử lý ngoại lệ và thử lại sau lỗi.

| Flow ID | Tên nghiệp vụ | Mức độ | Actor | Kênh kích hoạt | Xác minh | Tài liệu chi tiết |
|---|---|---|---|---|---|---|
| BF-004 | Khôi phục mật khẩu | CRITICAL | Khách | UI W05, W06 | VERIFIED_STATIC | [Chi tiết](flows/BF-004-khoi-phuc-mat-khau.md) |
| BF-013 | Xử lý đơn cần hủy, làm lại hoặc sửa sai | CRITICAL | STAFF, ADMIN | UI W32 | VERIFIED_STATIC | [Chi tiết](flows/BF-013-xu-ly-don-can-huy-lam-lai-hoac-sua-sai.md) |
| BF-017 | Đối soát giao dịch bán | CRITICAL | ADMIN | API-only E105 | VERIFIED_STATIC | [Chi tiết](flows/BF-017-doi-soat-giao-dich-ban.md) |
| BF-018 | Xử lý hoàn tiền | CRITICAL | ADMIN | UI W32 + API-only cho sổ hoàn | PARTIAL | [Chi tiết](flows/BF-018-xu-ly-hoan-tien.md) |
| BF-023 | Khôi phục sản phẩm chờ xóa | CRITICAL | ADMIN | UI W18 | VERIFIED_STATIC | [Chi tiết](flows/BF-023-khoi-phuc-san-pham-cho-xoa.md) |
| BF-034 | Xử lý sự cố nguyên liệu | CRITICAL | STAFF, ADMIN | UI W23 | VERIFIED_STATIC | [Chi tiết](flows/BF-034-xu-ly-su-co-nguyen-lieu.md) |
| BF-035 | Đối chiếu và sửa sổ nguyên liệu | CRITICAL | STAFF, ADMIN | UI W23 | VERIFIED_STATIC | [Chi tiết](flows/BF-035-doi-chieu-va-sua-so-nguyen-lieu.md) |
| BF-036 | Điều chỉnh và đối chiếu tồn hàng | CRITICAL | ADMIN | UI W27, W29 | VERIFIED_STATIC | [Chi tiết](flows/BF-036-dieu-chinh-va-doi-chieu-ton-hang.md) |
| BF-037 | Truy xuất, cách ly hoặc thu hồi lô | CRITICAL | ADMIN | UI W25 | VERIFIED_STATIC | [Chi tiết](flows/BF-037-truy-xuat-cach-ly-hoac-thu-hoi-lo.md) |
| BF-038 | Nhận lại nguyên liệu đã xuất | CRITICAL | ADMIN | UI W25 | VERIFIED_STATIC | [Chi tiết](flows/BF-038-nhan-lai-nguyen-lieu-da-xuat.md) |
| BF-041 | Hoàn tác mô phỏng | CRITICAL | ADMIN | UI W33 | VERIFIED_STATIC | [Chi tiết](flows/BF-041-hoan-tac-mo-phong.md) |
| BF-053 | Xử lý hủy đơn mua | CRITICAL | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-053-xu-ly-huy-don-mua.md) |
| BF-055 | Xử lý giao hàng sai lệch | CRITICAL | STAFF, ADMIN | UI W34 | PARTIAL | [Chi tiết](flows/BF-055-xu-ly-giao-hang-sai-lech.md) |
| BF-056 | Trả hàng nhà cung cấp | CRITICAL | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-056-tra-hang-nha-cung-cap.md) |
| BF-066 | Khôi phục cảnh báo tồn | IMPORTANT | Hệ thống | Nền • khởi động và định kỳ | PARTIAL | [Chi tiết](flows/BF-066-khoi-phuc-canh-bao-ton.md) |
| BF-068 | Thử lại phân tích kho | IMPORTANT | ADMIN | UI W27 | VERIFIED_STATIC | [Chi tiết](flows/BF-068-thu-lai-phan-tich-kho.md) |
| BF-072 | Khôi phục phiên đề xuất mua | CRITICAL | ADMIN | UI W34 | VERIFIED_STATIC | [Chi tiết](flows/BF-072-khoi-phuc-phien-de-xuat-mua.md) |
| BF-080 | Tìm lại đơn chưa rõ kết quả | CRITICAL | STAFF, ADMIN | UI W31 | VERIFIED_STATIC | [BF-080 (Dùng chung tệp BF-079)](flows/BF-079-lap-don-tai-quan.md#bf-080) |
