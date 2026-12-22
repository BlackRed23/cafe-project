# Phase R0 — Workspace Reconciliation & Checkpoint Recovery

Ngày thực hiện: `2026-12-20`.
**Runtime:** `NOT_RUN`.
**Ràng buộc:** Không sửa source, DB, cấu hình, dependency; không xóa hoặc ghi đè tài liệu hợp lệ; không chạy lại Phase 1–6.

## 1. Xác minh workspace

- **Thư mục làm việc tuyệt đối:** `D:/KLTN/source/cafe-project`
- **Đường dẫn `docs/business-flow/`:** `D:/KLTN/source/cafe-project/docs/business-flow/` (tồn tại, 9 tệp tổng hợp + 81 tệp chi tiết trong `flows/` = 90 tệp)
- **Đường dẫn `docs/_work/`:** `D:/KLTN/source/cafe-project/docs/_work/` (tồn tại, 11 tệp trước Phase R0)
- **Trạng thái Git:** Cây làm việc có thay đổi sẵn (staged/unstaged) trong `apps/`, `packages/`, `docs/final-audit/`; `docs/_work/` và `docs/business-flow/` là thư mục untracked.
- **Kết luận workspace:** Đúng workspace chính thức `D:/KLTN/source/cafe-project`, **không** dùng nhầm workspace hoặc bản sao dự án. Toàn bộ đầu ra hiện có nằm tại đây.

## 2. Kiểm kê đầu ra (`docs/_work/` và `docs/business-flow/`)

| Artifact | Expected | Actual | Status | Evidence | Required action |
|---|---|---|---|---|---|
| `docs/_work/phase1_inventory.md` | Có mặt, đầy đủ kiểm kê nguồn | 78.315 B, 1.654 dòng, `2026-12-19 23:34:49` | `PRESENT_VALID` | H1 `# Phase 1 • Bản đồ hệ thống quán cà phê`; khớp đối chiếu Phase 5 (18 module API, 44 web route, cron) | Giữ nguyên, không chạy lại |
| `docs/_work/phase2_flow_catalog.md` | Có mặt, 83 Flow ID | 93.488 B, 533 dòng, `2026-12-20 00:07:04` | `PRESENT_VALID` | H1 `# Phase 2 • Danh mục nghiệp vụ`; 83 ID `BF-001`–`BF-083` không khuyết | Giữ nguyên, không chạy lại |
| `docs/_work/phase3_preflight.md` | Có mặt, quyết định gộp/đổi nhóm và U01–U08 | 35.960 B, 120 dòng, `2026-12-19 23:57:16` | `PRESENT_VALID` | H1 `# Phase 3.0 • Rà soát trước khi truy vết`; ghi rõ `BF-033`/`BF-039`, `BF-080`→`BF-079`, `BF-083`→`BF-012`, 9 `PARTIAL` | Giữ nguyên, không chạy lại |
| `docs/_work/phase3_traceability.md` | Có mặt, bảng truy vết 83 ID | 64.203 B, 446 dòng, `2026-12-20 18:50:50` | `PRESENT_VALID` | H1 `# Phase 3 · Bảng truy vết nghiệp vụ`; ghi chú lịch sử dòng lặp 3 cột `BF-083` tại Phase 3.4 lượt 3 (đã đính chính trong `phase3_consolidation.md:38`) | Giữ nguyên |
| `docs/_work/phase3_consolidation.md` | Có mặt, hợp nhất truy vết | 17.357 B, 138 dòng, `2026-12-20 18:50:50` | `PRESENT_VALID` | H1 `# Phase 3.6 • Hợp nhất truy vết nghiệp vụ`; nêu `1.195` tham chiếu (do loại 2 tệp `.sql`, xem §4) | Giữ nguyên; ghi chú chênh lệch 2 `.sql` nếu sửa ở đợt sau |
| `docs/_work/phase4_business_rules.md` | Có mặt, 61 quy tắc nghiệp vụ | 39.387 B, 183 dòng, `2026-12-20 18:49:44` | `CONFLICT` | 61 dòng `BR-*-*` duy nhất; tuy nhiên dòng **76** (`BR-PAY-03`) ghi sai URI `GET /api/payments/vnpay-ipn`, thực tế là `GET /api/payments/webhook/vnpay-ipn` (`apps/api/src/modules/payment/payment.route.ts:30`) | Sửa đúng URI tại `BR-PAY-03` (dòng 76) |
| `docs/_work/phase4_issue_register.md` | Có mặt, `ISS-001`–`ISS-038` | 24.663 B, 110 dòng, `2026-12-20 18:50:20` | `PRESENT_VALID` | 38 ID duy nhất (`ISS-001`..`ISS-038`, 45 dòng bảng do có bảng tóm tắt/nhóm); chưa cập nhật khuyến nghị nâng mức `ISS-001`/`ISS-031` và chưa có `NEW-01`–`NEW-03` | Giữ nguyên; tích hợp `NEW-01`–`NEW-03` khi làm Phase 4.2 |
| `docs/_work/phase4_validation.md` | Có mặt (đầu ra Phase 4.2) | Không tồn tại | `MISSING` | Không có trong `docs/_work/`; `checkpoint.md` ghi `"Dừng sau Phase 4.1, chờ chỉ đạo Phase 4.2"` | Chạy tối thiểu **Phase 4.2** (chỉ lập validation & quyết định `FIX/KEEP/DEFER`) |
| `docs/_work/phase4_fix_candidates.md` | Có mặt (đầu ra Phase 4.2) | Không tồn tại | `MISSING` | Không có trong `docs/_work/`; `phase5_review.md` và `phase5_discrepancies.md` cũng xác nhận thiếu Phase 4.2 | Chạy tối thiểu **Phase 4.2** (kết hợp `ISS-001`, `ISS-003`, `NEW-01`, `NEW-02`, `NEW-03`) |
| `docs/_work/phase5_review.md` | Có mặt, báo cáo kiểm chứng độc lập | 11.624 B, 64 dòng, `2026-12-20 18:51:35` | `PRESENT_INCOMPLETE` | Có sai lệch nội bộ: §1 ghi `16` Flow ID dù liệt kê 20; tổng trạng thái §1 là `21` (`11+6+1+3`) trong khi bảng §3 có `20` dòng (`9 VERIFIED + 7 PARTIAL + 3 MISSING + 1 INCORRECT`); §1 ghi `2` vấn đề mới dù `phase5_discrepancies.md` có `3` (`NEW-01`–`NEW-03`); ghi sai dòng `85` thay vì `76` cho `BR-PAY-03`; nêu Mermaid mẫu chung không khớp thực tế (0 tệp có chuỗi `T[Trigger] --> C{Điều kiện} --> P[Xử lý]`) | Chuẩn hóa lại bảng tổng hợp §1 cho khớp §3 và bằng chứng thực tế; **không** chạy lại review từ đầu |
| `docs/_work/phase5_discrepancies.md` | Có mặt, đối chiếu sai lệch Phase 5 | 4.957 B, 37 dòng, `2026-12-20 18:51:35` | `PRESENT_VALID` | Đủ `NEW-01`, `NEW-02`, `NEW-03` và xác nhận trực tiếp từ mã nguồn (`payment-refund.service.ts:28-42`, `payment.route.ts:30`) | Giữ nguyên |
| `docs/_work/phase6_final_acceptance.md` | Có mặt, phản ánh trạng thái cuối | 3.949 B, 53 dòng, `2026-12-20 18:52:19` | `CONFLICT` | Vẫn ghi Phase 4 và Phase 5 là `MISSING_INPUT` / `NOT_RUN`, trái ngược thực tế đã có `phase4_business_rules.md`, `phase4_issue_register.md`, `phase5_review.md`, `phase5_discrepancies.md` trên đĩa | Cập nhật lại trạng thái Phase 4.1/4.2/5 sau khi xong Phase 4.2 |
| `docs/_work/checkpoint.md` | Có mặt, đồng bộ phase mới nhất | 18.546 B, 49 dòng, `2026-12-20 18:52:20` | `CONFLICT` | Tiêu đề H1 vẫn ghi `# Checkpoint • Phase 3.2, lượt 5`; cuối tệp nối thêm theo thứ tự ngược thời gian (Phase 6 → Phase 4.1 → Phase 3.6); thiếu mục Phase 5 | Đã cập nhật tiêu đề và bổ sung mục Phase R0 |
| `docs/business-flow/*.md` (9 tệp tổng hợp) | 9 tệp `00-index.md` đến `08-limitations.md` | 9/9 có mặt (`3.201 B` – `15.725 B`, 26–138 dòng) | `PRESENT_VALID` | Đủ 9 tệp, không rỗng; `07-glossary.md` (26 dòng, 0 H2, dạng bảng/mục từ) | Giữ nguyên |
| `docs/business-flow/flows/*.md` (81 tệp nghiệp vụ) | 81 tệp phủ 83 ID (`BF-080` ∈ `BF-079`, `BF-083` ∈ `BF-012`) | 81/81 có mặt; 83/83 ID; `1.197/1.197` trích dẫn `apps\|packages:line` hợp lệ (0 lỗi, 0 vượt biên) | `PRESENT_INCOMPLETE` | 52 tệp đầy đủ + **29 tệp CRITICAL rút gọn** (46–47 dòng, 9 mục `## 0`–`## 8` thay vì hợp đồng 16 mục `## 0`–`## 16`); 2 tệp dùng chung `BF-079`/`BF-012` có neo `#bf-080`/`#bf-083` hợp lệ | Giữ nguyên 52 tệp đủ; chỉ `DEFER` hoặc bổ sung 29 tệp CRITICAL nếu yêu cầu nghiệm thu 16 mục |

## 3. Đối chiếu số liệu đã báo cáo

| Chỉ số báo cáo | Thực tế xác minh | Khớp? | Ghi chú |
|---|---:|---|---|
| 83 Flow ID | **83** (`BF-001`–`BF-083`, không khuyết, không trùng) | KHỚP | 81 tệp + 2 anchor `#bf-080`, `#bf-083` |
| 81 tệp nghiệp vụ | **81** | KHỚP | Trong `docs/business-flow/flows/` |
| 90 tài liệu chính thức | **90** (9 tổng hợp + 81 nghiệp vụ) | KHỚP | Toàn bộ đều tồn tại và có nội dung |
| 74 `VERIFIED_STATIC` | **72** header tệp + **2** ID gộp (`BF-080`, `BF-083`) = **74** | KHỚP | 2 tệp `BF-079`, `BF-012` chứa 4 ID đều `VERIFIED_STATIC` |
| 9 `PARTIAL` | **9** | KHỚP | `BF-018`, `BF-050`, `BF-055`, `BF-066`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-078` |
| 61 quy tắc nghiệp vụ | **61** ID `BR-*-*` duy nhất | KHỚP | Trong `phase4_business_rules.md` (1 lỗi URI tại `BR-PAY-03`) |
| 38 vấn đề `ISS-001`–`ISS-038` | **38** ID duy nhất (`ISS-001`–`ISS-038`) | KHỚP | Trong `phase4_issue_register.md` |
| Review sâu 20 flow (Phase 5) | Danh sách §1 có 20 ID, ô số liệu ghi `16`, bảng §3 có **20 dòng trộn phạm vi** | KHÔNG KHỚP | Cần chỉnh sửa số liệu trong `phase5_review.md` |
| `NEW-01`, `NEW-02`, `NEW-03` | Có đủ 3 mục trong `phase5_discrepancies.md`; `NEW-01` & `NEW-02` xác nhận trực tiếp từ mã nguồn | KHỚP | `phase5_review.md` §1 chỉ đếm `2` vấn đề mới |

**Bằng chứng trực tiếp mã nguồn đã kiểm chứng lại trong Phase R0:**
- `NEW-01` (`BF-018`): `apps/api/src/modules/payment/payment-refund.service.ts:28-42` — `throw new HttpError(409, ...)` nằm **bên trong** khối `try`, bị `catch` gọi `markTransportUnknown()` và ném `502 REFUND_OUTCOME_UNKNOWN`.
- `NEW-02` (`BR-PAY-03`): `apps/api/src/modules/payment/payment.route.ts:30` — route thực tế là `router.get('/webhook/vnpay-ipn', asyncHandler(vnpayIpnHandler))` (mounted `/api/payments` → `GET /api/payments/webhook/vnpay-ipn`).

## 4. Giải thích 5 sai lệch chính (Bước 5)

1. **Vì sao Phase 4.1 hoàn thành nhưng không thấy tệp Phase 4.2?**
   - Chỉ có `phase4_business_rules.md` (`18:49:44`) và `phase4_issue_register.md` (`18:50:20`) được tạo.
   - `phase4_validation.md` và `phase4_fix_candidates.md` **chưa từng được ghi** trong `docs/_work/`. `checkpoint.md` dòng 46 cũng ghi rõ: *"Dừng sau Phase 4.1, chờ chỉ đạo Phase 4.2."*

2. **Vì sao Phase 6 đã xong tài liệu nhưng checkpoint chỉ hiển thị Phase 3.2, lượt 5?**
   - Các phiên sau Phase 3.2 lượt 5 chỉ **nối thêm** gạch đầu dòng vào cuối `checkpoint.md` mà không cập nhật dòng H1 (`# Checkpoint • Phase 3.2, lượt 5`).
   - Ngoài ra, Phase 4.1 (`18:49:44`–`18:50:20`), Phase 3.6 (`18:50:50`), Phase 5 (`18:51:35`) và Phase 6 (`18:52:19`) đều được ghi trong khoảng thời gian rất ngắn (**2 phút 35 giây**), dẫn đến ghi nối ngược thứ tự trong `checkpoint.md` (Phase 6 → Phase 4.1 → Phase 3.6) và Phase 6 vẫn tưởng Phase 4/5 là `MISSING_INPUT`.

3. **Vì sao Phase 5 báo cáo 20 flow nhưng tổng trạng thái là 21?**
   - Lỗi cộng/đồng bộ nội bộ trong `phase5_review.md` §1: `VERIFIED (11) + PARTIAL (6) + INCORRECT (1) + MISSING (3) + BLOCKED (0) = 21`, và ô số lượng Flow ID đối chiếu sâu ghi `16` dù ghi chú bên cạnh liệt kê 20 ID.
   - Thực tế bảng §3 chỉ có **20 dòng**: `9 VERIFIED + 7 PARTIAL + 3 MISSING + 1 INCORRECT = 20`, và trộn nhiều phạm vi (`ALL (83 ID)`, `29 CRITICAL`, `Phase 4.2`, gộp 3 ID `BF-010/079/080`, tách 2 dòng cho `BF-016`).

4. **Vì sao số tham chiếu là 1.195 ở Phase 3.6 và 1.197 ở Phase 5?**
   - Đã kiểm chứng trực tiếp bằng regex:
     - Regex chỉ tính phần mở rộng mã nguồn/schema/config (`.ts`, `.tsx`, `.js`, `.cjs`, `.mjs`, `.prisma`, `.json`, `.css`): **1.195**.
     - Regex tính mọi `apps|packages/...:line` (bao gồm `.sql`): **1.197**.
   - **Đúng 2 tham chiếu chênh lệch** nằm trong `docs/business-flow/flows/BF-001-dang-ky-tai-khoan.md`:
     - `packages/database/prisma/schema/migrations/20260718025427_init_schema_and_unique_keys/migration.sql:243`
     - `packages/database/prisma/schema/migrations/20260718025427_init_schema_and_unique_keys/migration.sql:294`

5. **29 tài liệu CRITICAL thiếu những nội dung nào?**
   - Số lượng xác minh thực tế: **29 tệp CRITICAL** dài 46–47 dòng (`BF-004`, `BF-007`, `BF-013`, `BF-016`–`019`, `BF-021`–`023`, `BF-026`, `BF-028`, `BF-031`, `BF-034`–`038`, `BF-041`, `BF-053`, `BF-055`, `BF-056`, `BF-059`, `BF-060`, `BF-072`, `BF-073`, `BF-076`, `BF-081`, `BF-082`).
   - Thay vì cấu trúc đầy đủ **17 H2 (`## 0` đến `## 16`)** như `BF-010-dat-don-ban.md`, 29 tệp này dùng cấu trúc rút gọn **9 H2 (`## 0` đến `## 8`)** nên bị gộp/thiếu các mục tách riêng: *Điều kiện thực hiện*, *Luồng chính / thay thế / ngoại lệ* (tách bạch), *Quy tắc nghiệp vụ và validation*, *Concurrency / retry / idempotency*, *Kết quả nghiệp vụ*, và *Quan hệ với nghiệp vụ khác*. (Lưu ý: không có tệp nào dùng chuỗi Mermaid giả `T[Trigger] --> C{Điều kiện} --> P[Xử lý]`.)

## 5. Phương án khôi phục tối thiểu

Không cần chạy lại Phase 1, Phase 2, Phase 3.0–3.6 hoặc viết lại 52 tệp flow đầy đủ. Phạm vi tối thiểu đề xuất:

1. **Sửa nhỏ tài liệu có mâu thuẫn (`CONFLICT` / `PRESENT_INCOMPLETE`):**
   - Sửa `BR-PAY-03` dòng 76 trong `docs/_work/phase4_business_rules.md` (`GET /api/payments/webhook/vnpay-ipn`).
   - Chuẩn hóa lại số liệu §1 của `docs/_work/phase5_review.md` (`20` dòng bảng §3, `9 VERIFIED / 7 PARTIAL / 3 MISSING / 1 INCORRECT`, `3` vấn đề mới, dòng `76` thay vì `85`, bỏ nhận xét Mermaid mẫu chung).
2. **Tạo 2 tệp thực sự bị thiếu (`MISSING`):**
   - Chạy **Phase 4.2** để tạo `docs/_work/phase4_validation.md` và `docs/_work/phase4_fix_candidates.md` (tổng hợp trực tiếp từ `phase4_business_rules.md`, `phase4_issue_register.md`, `phase5_discrepancies.md` gồm `NEW-01`, `NEW-02`, `NEW-03`).
3. **Đồng bộ báo cáo cuối:**
   - Cập nhật `docs/_work/phase6_final_acceptance.md` phản ánh đúng trạng thái Phase 4.1, Phase 4.2 và Phase 5.
4. **Tùy chọn (DEFER nếu không bắt buộc cho khóa luận):**
   - Mở rộng 29 tệp CRITICAL rút gọn từ 9 H2 lên đủ 16 mục (`## 0`–`## 16`).

**Trạng thái Runtime:** `NOT_RUN`.
