# 08 — Giới hạn, điểm PARTIAL và trạng thái kiểm chứng

Tài liệu tập hợp trung thực toàn bộ giới hạn đã biết để tránh hiểu nhầm rằng hệ thống đã được kiểm thử toàn diện hoặc không có lỗi.

## 1. Phạm vi xác minh hiện tại

- Toàn bộ bộ tài liệu được xây dựng từ **phân tích tĩnh trên mã nguồn** (`VERIFIED_STATIC`: 74, `PARTIAL`: 9).
- **Runtime verification: `NOT_RUN`.** Chưa chạy kiểm thử đầu-cuối (E2E), chưa xác minh dữ liệu thật trong PostgreSQL, chưa xác minh tích hợp live với VNPay, SMTP, Cloudinary, Google OAuth hay worker Agent.
- **Không tuyên bố hệ thống không có lỗi.** Các nhận định chỉ đúng trong phạm vi tệp và dòng mã đã truy vết.

## 2. Trạng thái Phase 4 và Independent Review (Phase 5)

| Hồ sơ | Trạng thái trong repository | Ghi chú |
|---|---|---|
| Phase 1 (`phase1_inventory.md`) | Có sẵn | Kiểm kê tĩnh 18 module API, `apps/agent`, route web và 219 đăng ký Express (+ `/health`). |
| Phase 2 (`phase2_flow_catalog.md`) | Có sẵn | Danh mục 83 Flow ID, phân nhóm và mức độ. |
| Phase 3 (`phase3_preflight.md`, `phase3_traceability.md`, 81 tệp `flows/`) | Có sẵn | Rà soát preflight (áp dụng 2 RECLASSIFY, 2 MERGE, 55 KEEP) và truy vết 83/83 ID. |
| Phase 4.1 (`phase4_business_rules.md`, `phase4_issue_register.md`) | **Đã hoàn thành** | 61 quy tắc nghiệp vụ (13 nhóm) và 38 vấn đề chuẩn hóa (`ISS-001`–`ISS-038`). |
| Phase 4.2 (`phase4_validation.md`, `phase4_fix_candidates.md`) | **Đã hoàn thành** | Đối chiếu 41 mục (`ISS-001`–`ISS-038` + `NEW-01`–`NEW-03`): `FIX` 6, `KEEP` 4, `DEFER` 31. Chưa sửa mã nguồn. |
| Independent Review (Phase 5/5.1: `phase5_review.md`, `phase5_discrepancies.md`) | **Đã hoàn thành phạm vi chọn (tĩnh)** | Kiểm kê cấu trúc 83/83 Flow ID và 1.197 trích dẫn; đối chiếu source trực tiếp 23/83 (CRITICAL 15/56, IMPORTANT 5/24, MINOR 3/3; PARTIAL 9/9). 26 assertion: `VERIFIED` 13, `PARTIAL` 8, `INCORRECT` 1, `MISSING` 2, `NOT_REVERIFIED` 2, `BLOCKED` 0. Chín discrepancy là số phát hiện riêng. Còn 60 Flow ID chưa review trực tiếp; runtime `NOT_RUN`. |

## 3. Chín nghiệp vụ `PARTIAL` (bảo lưu từ Phase 2 & Phase 3)

| Flow ID | Tên nghiệp vụ | Mã mở | Nội dung chưa xác minh đủ |
|---|---|---|---|
| BF-018 | Xử lý hoàn tiền | U01, U07, U08 | Chưa biết chính sách, hạn mức và quyền gọi cổng hoàn thực tế; ghi xác nhận không chứng minh tiền đã chuyển. |
| BF-050 | Soạn và gửi đơn mua | U02, U08 | Chưa biết cờ SMTP/tài khoản thực tế; SMTP tiếp nhận chưa chứng minh người nhận đã nhận; router `email.route.ts` chưa rõ caller khác. |
| BF-055 | Xử lý giao hàng sai lệch | U03, U07, U08 | Đề nghị sửa đổi giao vượt lưu `PENDING_POLICY`; chưa thấy điểm phê duyệt cuối và quyền nhận vượt. |
| BF-066 | Khôi phục cảnh báo tồn | U04, U08 | Chưa biết cờ cấu hình thực tế và cảnh báo đang chờ; chưa xác nhận phục hồi chạy thật. |
| BF-073 | Tạo yêu cầu chờ duyệt từ phân tích | U04, U08 | Chưa xác nhận cờ cho phép, dữ liệu đầu vào và phạm vi kích hoạt ở runtime. |
| BF-074 | Kiểm soát phiên bản đề xuất mua | U05, U07, U08 | Chưa ghép đủ toàn bộ caller cho các lệnh sửa, duyệt và thực thi. |
| BF-075 | Xem xét phương án mua theo từng bước | U05, U08 | Chưa chứng minh mọi mode đánh giá rủi ro và kết quả thực thi cuối sau gián đoạn. |
| BF-076 | Tiếp tục phiên mua đang chờ | U05, U08 | Chưa xác minh hành vi qua nhiều lần gián đoạn hoặc khi dịch vụ Agent không phản hồi. |
| BF-078 | Kiểm chứng lần chạy agent | U06, U07, U08 | Có API và client nhưng chưa thấy thao tác UI gọi; chế độ khả dụng phụ thuộc cấu hình. |

## 4. Quyết định `FIX / KEEP / DEFER` (Phase 4.2, chưa sửa mã nguồn)

Toàn bộ **41 mục** (`ISS-001`–`ISS-038` + `NEW-01`–`NEW-03`) đã có quyết định tại `docs/_work/phase4_validation.md`:

- **`FIX` (6 mục — chưa áp dụng vào mã nguồn; chỉ `NEW-02` và tài liệu `ISS-018` đã đồng bộ trong Phase 6.1):**
  1. **`NEW-01` (P0, `BF-018`):** `executePaymentRefund()` ném `HttpError(409)` bên trong `try/catch` transport làm chuyển refund sang `UNKNOWN` và trả `502`.
  2. **`ISS-001` (P0, `BF-006`):** API so sánh mật khẩu cũ/mới trước khi `trim()`, nhưng băm sau `trim()`.
  3. **`ISS-002` (P0, `BF-040`/`BF-041`):** `run()` sinh `randomUUID()` mới mỗi lần gọi, nguy cơ trừ kho lặp nếu mất phản hồi rồi gửi lại.
  4. **`ISS-003` (P1, `BF-062`):** Hai danh sách thông báo lọc `CONFIRMED` trên trường `status` trong khi API trả `PROCESSING`.
  5. **`ISS-018` (P1, `BF-070`):** Đã ghi rõ tài liệu luồng chỉ lưu đề xuất V1 (HTTP `202`), chưa tạo PR trực tiếp / `CONVERTED_TO_PR`.
  6. **`NEW-02` (P2, `BF-016`/`BR-PAY-03`):** **Đã sửa tài liệu** từ `GET /api/payments/vnpay-ipn` sang `GET /api/payments/webhook/vnpay-ipn`.
- **`KEEP` (4 mục):** `ISS-019`, `ISS-021`, `ISS-024`, `ISS-028` (giới hạn thiết kế chấp nhận được trong phạm vi hiện tại).
- **`DEFER` (31 mục):** `ISS-004`–`ISS-017`, `ISS-020`, `ISS-022`, `ISS-023`, `ISS-025`–`ISS-027`, `ISS-029`–`ISS-038` (chờ chốt nghiệp vụ hoặc runtime) và **`NEW-03`** (29 tệp CRITICAL dùng khung 8 mục rút gọn — bảo lưu `DEFER`, không kéo dài tài liệu nhân tạo).

**Không tuyên bố `production-ready`** chỉ dựa trên bộ tài liệu và kiểm chứng tĩnh. Runtime: **`NOT_RUN`**.

## 5. Các nhóm điểm mở chưa kết luận lỗi

- **U01–U08:** Các giới hạn chung về chính sách hoàn tiền (U01), SMTP thực tế (U02), nhận vượt (U03), cờ tự động Agent (U04), vòng đời phiên mua Agent (U05), UI kiểm chứng Agent (U06), các endpoint `API-only` chưa thấy UI gọi (U07), và giới hạn runtime/cấu hình/tích hợp ngoài (U08).
- **BR-Q01–BR-Q07:** Các câu hỏi quy tắc bán hàng, phí tại quán, chống trùng checkout khách, điều kiện hoàn tất/thu tiền, hủy đơn kèm IPN muộn, chọn topping trên UI và giỏ hàng khi chặn ghi. Xem [04-business-rules.md](04-business-rules.md).
- **BF-070:** Tên nghiệp vụ gợi ý tạo PR, nhưng bằng chứng tĩnh đã truy vết dừng ở lưu đề xuất phiên bản 1 (`V1`), chưa xác minh bước tạo PR hay chuyển `CONVERTED_TO_PR`.
- **BF-003 / BF-006 / BF-007 / BF-082 (JWT):** Chưa xác minh thu hồi JWT phía máy chủ khi đăng xuất, đổi mật khẩu hoặc khóa/đổi quyền tài khoản.
- **BF-046 / BF-054 (Lệch quyền UI/API):** Một số điều kiện vai trò giữa UI và API chưa đồng nhất tuyệt đối, cần kiểm chứng chính sách khi bảo trì.
- **BF-049 / BF-050 / BF-052 / BF-054 (PO gom nhiều PR):** Đầu PO chỉ trỏ một PR chính; cần kiểm chứng hành vi trạng thái và phân bổ lượng đối với các PR nguồn phụ.

## 6. Phụ thuộc cấu hình và tích hợp bên ngoài

- **PostgreSQL + Prisma:** Yêu cầu schema/migration khớp phiên bản mã nguồn.
- **VNPay:** Phụ thuộc cấu hình khóa ký và endpoint IPN truy cập được từ bên ngoài.
- **SMTP / Gmail App Password:** Phụ thuộc cấu hình hộp thư đặt hàng (`BF-059`) và cờ cho phép gửi.
- **Cloudinary:** Phụ thuộc khóa API cho tải và dọn ảnh sản phẩm (`BF-021`, `BF-025`).
- **Google OAuth:** Phụ thuộc cấu hình đăng nhập Google (`BF-002`).
- **Dịch vụ Agent (`apps/agent`):** Tiến trình HTTP và worker riêng; cần chạy cùng khóa xác thực nội bộ để các luồng `BF-063`–`BF-078` hoạt động.
