# Bộ tài liệu nghiệp vụ hệ thống quán cà phê

Đây là bộ tài liệu nghiệp vụ chính thức của dự án **cafe-project**, tổng hợp từ mã nguồn thực tế (`apps/web`, `apps/api`, `apps/agent`, `packages/database`) và hồ sơ truy vết tĩnh.

> [!NOTE]
> Toàn bộ kết quả trong bộ tài liệu phản ánh **kiểm chứng tĩnh trên mã nguồn**. Hệ thống chưa chạy kiểm thử runtime trong phạm vi tài liệu hóa này (`NOT_RUN`), và chưa có hồ sơ Independent Review (Phase 5) trong repository. Xem chi tiết tại [08-limitations.md](08-limitations.md).

## Mục đích

- Cung cấp góc nhìn nghiệp vụ thống nhất để **bảo trì, phát triển, kiểm thử và trình bày** hệ thống.
- Liên kết trực tiếp mỗi nghiệp vụ (Flow ID) với tác nhân, quy tắc, trạng thái và bằng chứng mã nguồn.
- Phân tách rõ nội dung đã xác minh tĩnh (`VERIFIED_STATIC`), nội dung còn thiếu bằng chứng (`PARTIAL`), và các điểm chưa xác minh runtime (`NOT_RUN`).

## Hướng dẫn tra cứu

| Tệp tài liệu | Nội dung chính | Khi nào nên đọc |
|---|---|---|
| [01-system-overview.md](01-system-overview.md) | Phạm vi, mục tiêu, nhóm chức năng, kiến trúc thành phần và ranh giới hệ thống | Mới tiếp cận dự án hoặc cần cái nhìn tổng thể |
| [02-actors-and-permissions.md](02-actors-and-permissions.md) | Các tác nhân thực tế, trách nhiệm, quyền hạn, giới hạn và ma trận quyền theo nghiệp vụ | Kiểm tra phân quyền hoặc thiết kế tính năng theo vai trò |
| [03-flow-catalog.md](03-flow-catalog.md) | Danh mục đầy đủ **83 Flow ID** (5 nhóm), trạng thái xác minh và liên kết tới từng tài liệu chi tiết | Tra cứu nhanh một nghiệp vụ cụ thể |
| [04-business-rules.md](04-business-rules.md) | Các quy tắc nghiệp vụ đã xác minh tĩnh, ngoại lệ, phạm vi và bằng chứng | Kiểm thử logic, đối chiếu quy định vận hành |
| [05-state-lifecycle.md](05-state-lifecycle.md) | Vòng đời và chuyển trạng thái thực thể chính (chỉ dùng trạng thái có trong mã nguồn) | Hiểu luồng dữ liệu, ràng buộc chuyển bước |
| [06-user-journeys.md](06-user-journeys.md) | 5 hành trình nghiệp vụ xuyên suốt kèm sơ đồ Mermaid | Trình bày hệ thống hoặc thiết kế kiểm thử tích hợp |
| [07-glossary.md](07-glossary.md) | Giải thích thuật ngữ nghiệp vụ và kỹ thuật | Tra cứu từ viết tắt và khái niệm dùng chung |
| [08-limitations.md](08-limitations.md) | Giới hạn hệ thống, 9 mục `PARTIAL`, điểm chưa xác minh runtime, phụ thuộc ngoài và trạng thái Review | Đánh giá rủi ro trước khi triển khai hoặc bảo trì |

## Truy cập nhanh theo nhóm nghiệp vụ

- **CORE (27 nghiệp vụ):** Bán hàng, thanh toán, quản lý kho cơ bản, mua hàng và đề xuất mua. Xem [03-flow-catalog.md#core](03-flow-catalog.md#core).
- **SUPPORTING (14 nghiệp vụ):** Tài khoản cá nhân, báo cáo, thông báo, mô phỏng bán hàng và hỗ trợ phân tích. Xem [03-flow-catalog.md#supporting](03-flow-catalog.md#supporting).
- **ADMINISTRATIVE (13 nghiệp vụ):** Quản trị thành viên, danh mục, sản phẩm, công thức, nguyên liệu, nhà cung cấp và cấu hình. Xem [03-flow-catalog.md#administrative](03-flow-catalog.md#administrative).
- **AUTOMATED (11 nghiệp vụ):** Callback thanh toán, tác vụ nền theo lịch, quét/đánh giá tồn tự động, giữ hàng và ngắt phiên. Xem [03-flow-catalog.md#automated](03-flow-catalog.md#automated).
- **RECOVERY (18 nghiệp vụ):** Khôi phục mật khẩu, đối soát, hoàn tiền, xử lý ngoại lệ đơn/kho/đơn mua và thử lại tiến trình agent. Xem [03-flow-catalog.md#recovery](03-flow-catalog.md#recovery).

Hai nghiệp vụ dùng chung tệp tài liệu để tránh trùng lặp mô tả:

- `BF-080` (Tìm lại đơn chưa rõ kết quả) nằm tại mục riêng trong [BF-079-lap-don-tai-quan.md](flows/BF-079-lap-don-tai-quan.md#bf-080).
- `BF-083` (Xử lý khoản thu khi đơn bị hủy) nằm tại mục riêng trong [BF-012-xu-ly-don.md](flows/BF-012-xu-ly-don.md#bf-083).

## Phân biệt tài liệu chính thức và tài liệu làm việc

| Loại | Vị trí | Mục đích |
|---|---|---|
| **Tài liệu chính thức** | `docs/business-flow/` (9 tệp tổng hợp + 81 tệp chi tiết trong `flows/`) | Đọc, tra cứu, trình bày, phát triển và kiểm thử nghiệp vụ |
| **Tài liệu làm việc (trung gian)** | `docs/_work/` (`phase1_inventory.md`, `phase2_flow_catalog.md`, `phase3_preflight.md`, `phase3_traceability.md`, `phase6_final_acceptance.md`, `checkpoint.md`) | Lưu vết kiểm kê, quyết định phân loại, truy vết và nghiệm thu |
| **Hồ sơ kiểm toán khác** | `docs/final-audit/` | Hồ sơ kiểm toán theo từng màn hình quản trị có sẵn trong repo |

## Thống kê tổng quan bộ tài liệu

- **Tổng số Flow ID:** 83
- **Tổng số tệp nghiệp vụ chi tiết (`flows/`):** 81
- **Tổng số tệp tài liệu chính thức tổng hợp:** 9 (gồm `00-index.md` đến `08-limitations.md`)
- **Trạng thái xác minh tĩnh:** 74 `VERIFIED_STATIC`, 9 `PARTIAL`
- **Phân bố mức độ ảnh hưởng:** 56 `CRITICAL`, 24 `IMPORTANT`, 3 `MINOR`
- **Trạng thái Phase 4 & Independent Review (Phase 5):** Chưa có hồ sơ riêng trong repository (`NOT_RUN`).
