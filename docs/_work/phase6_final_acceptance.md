# Phase 6.1 • Báo cáo nghiệm thu cuối bộ tài liệu nghiệp vụ

Ngày cập nhật: `2026-12-20` (reconciliation sau Phase 4.2 và Phase 5.1).

## 1. Tổng hợp số liệu nghiệm thu

| Chỉ tiêu | Giá trị |
|---|---|
| Tổng số Flow ID | **83 / 83** (`BF-001` đến `BF-083`, không thiếu, không trùng) |
| Độ bao phủ | **100%** (tất cả 83 Flow ID có tài liệu chi tiết hoặc mục neo riêng) |
| Tổng số tệp nghiệp vụ chi tiết (`docs/business-flow/flows/`) | **81** (`BF-080` trong `BF-079#bf-080`, `BF-083` trong `BF-012#bf-083`) |
| Tổng số tệp tài liệu chính thức tổng hợp (`docs/business-flow/*.md`) | **9** (`00-index.md` đến `08-limitations.md`) |
| Tổng số tệp tài liệu chính thức toàn bộ | **90** (không tạo lại, chỉ chỉnh sửa cục bộ các mục xác nhận sai lệch/thiếu) |
| Phân nhóm sau rà soát Phase 3.0 | `CORE`: 27, `SUPPORTING`: 14, `ADMINISTRATIVE`: 13, `AUTOMATED`: 11, `RECOVERY`: 18 |
| Mức độ quan trọng | `CRITICAL`: 56, `IMPORTANT`: 24, `MINOR`: 3 |
| `VERIFIED_STATIC` | **74** (chỉ xác nhận logic/điểm vào tĩnh trong mã nguồn) |
| `PARTIAL` | **9** (`BF-018`, `BF-050`, `BF-055`, `BF-066`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-078`) |
| Kiểm thử runtime | **`NOT_RUN`** |
| Phase 4.1 (`phase4_business_rules.md`, `phase4_issue_register.md`) | **Hoàn thành** (61 quy tắc, 38 vấn đề chuẩn hóa `ISS-001`–`ISS-038`) |
| Phase 4.2 (`phase4_validation.md`, `phase4_fix_candidates.md`) | **Hoàn thành** (41 mục: **`FIX` 6**, **`KEEP` 4**, **`DEFER` 31**) |
| Independent Review (Phase 5/5.1: `phase5_review.md`, `phase5_discrepancies.md`) | **Hoàn thành phần đã chọn**: cấu trúc 83/83 Flow ID; kiểm chứng source trực tiếp 23/83 (CRITICAL 15/56, IMPORTANT 5/24, MINOR 3/3; PARTIAL 9/9); 60 ID chưa kiểm chứng trực tiếp. 26 assertion: VERIFIED 13, PARTIAL 8, INCORRECT 1, MISSING 2, NOT_REVERIFIED 2, BLOCKED 0. Chín discrepancy là tập phát hiện riêng. |

## 2. Kết quả đối chiếu tiêu chí nghiệm thu Phase 6.1

| Tiêu chí | Kết quả | Bằng chứng / Ghi chú |
|---|---|---|
| Đủ 83 Flow ID (0 thiếu, 0 trùng) | **ĐẠT (tĩnh)** | `docs/business-flow/03-flow-catalog.md`: đúng 83 ID `BF-001`–`BF-083`. |
| Đủ 81 tệp nghiệp vụ theo baseline | **ĐẠT (tĩnh)** | 81 tệp trong `docs/business-flow/flows/`; `BF-080` → `BF-079#bf-080`, `BF-083` → `BF-012#bf-083`. |
| Đủ 9 tài liệu tổng hợp | **ĐẠT (tĩnh)** | `00-index.md` đến `08-limitations.md`. |
| Không có liên kết nội bộ hỏng | **ĐẠT (tĩnh)** | Xác minh lại bằng script kiểm tra tự động sau chỉnh sửa Phase 6.1. |
| Không có tham chiếu mã nguồn không hợp lệ | **ĐẠT (tĩnh)** | Toàn bộ `path:line` đã cập nhật được kiểm chứng tồn tại và đúng biên dòng. |
| Không có khẳng định nghiệp vụ thiếu bằng chứng | **ĐẠT (tĩnh)** | `BR-Q01`–`BR-Q07` tách riêng khỏi quy tắc đã xác minh; `BF-070` ghi rõ chỉ lưu đề xuất V1. |
| Sai lệch tài liệu đã xác nhận ở Phase 6.1 | **Đã xử lý các mục nêu** | Đã sửa `BR-PAY-03` (`NEW-02`), bổ sung `RspCode` ở `BF-016`, `NEW-01` ở `BF-018`, làm rõ `BF-070` (`ISS-018`), bỏ dòng lặp `BF-083`. Mức đầy đủ của 29 tài liệu CRITICAL được đánh giá riêng tại [Phase 6.2](phase6_signoff.md). |
| Có quyết định `FIX/KEEP/DEFER` cho toàn bộ vấn đề | **ĐẠT** | 41/41 mục (`ISS-001`–`ISS-038` + `NEW-01`–`NEW-03`) trong `phase4_validation.md`: `FIX` 6, `KEEP` 4, `DEFER` 31. |
| Có kết quả Independent Review thực tế | **ĐẠT trong phạm vi đã chọn** | 23/83 Flow ID đối chiếu source; 26 assertion gồm `VERIFIED` 13, `PARTIAL` 8, `INCORRECT` 1, `MISSING` 2, `NOT_REVERIFIED` 2, `BLOCKED` 0. Các nhãn assertion là kết quả tại thời điểm review, không tự thay đổi khi tài liệu được sửa sau đó. |
| Phân biệt `VERIFIED_STATIC`, `PARTIAL` và runtime | **ĐẠT** | 74 `VERIFIED_STATIC`, 9 `PARTIAL`, Runtime `NOT_RUN`. |

## 3. Các sai lệch tài liệu đã sửa trong Phase 6.1

1. **`NEW-02` (`BR-PAY-03`):** Sửa `GET /api/payments/vnpay-ipn` → `GET /api/payments/webhook/vnpay-ipn` tại `docs/_work/phase4_business_rules.md` (khớp `apps/api/src/modules/payment/payment.route.ts:30`), đồng bộ vào `docs/business-flow/04-business-rules.md` và `BF-016`.
2. **`BF-016` (CRITICAL):** Bổ sung chi tiết thiếu từ Phase 5 (`DUPLICATE_PAYMENT_OTHER_ATTEMPT` trả `RspCode: '02'`, `PAID_AFTER_CANCEL` và `applyFailedWebhookTx` trả `RspCode: '00'`, kèm dòng dẫn `payment.service.ts:404-438`).
3. **`BF-018` (CRITICAL, `PARTIAL`):** Bổ sung phát hiện tĩnh `NEW-01` (`executePaymentRefund` ném `HttpError(409)` bên trong `try/catch` transport → `UNKNOWN` / `502 REFUND_OUTCOME_UNKNOWN`).
4. **`BF-070` (CRITICAL):** Ghi rõ phạm vi thực tế chỉ lưu `AgentPurchaseProposal` V1 (HTTP `202`), chưa tạo `PurchaseRequest` hay đặt `CONVERTED_TO_PR` (`ISS-018`).
5. **Traceability & `BF-083`:** Loại bỏ dòng tóm tắt lặp 3 cột của `BF-083` tại bảng Phase 3.4 lượt 3 trong `docs/_work/phase3_traceability.md`; bảo lưu lịch sử giải trình trong `phase3_consolidation.md`.

## 4. Quyết định `FIX / KEEP / DEFER` (41/41 mục, Phase 4.2)

- **`FIX` (6 mục):**
  - Đã đồng bộ tài liệu: `NEW-02` (`BR-PAY-03`), `ISS-018` (`BF-070`).
  - Chưa sửa mã nguồn: `NEW-01` (P0, `BF-018`), `ISS-001` (P0, `BF-006`), `ISS-002` (P0, `BF-040`/`BF-041`), `ISS-003` (P1, `BF-062`).
- **`KEEP` (4 mục):** `ISS-019`, `ISS-021`, `ISS-024`, `ISS-028`.
- **`DEFER` (31 mục):** `ISS-004`–`ISS-017`, `ISS-020`, `ISS-022`, `ISS-023`, `ISS-025`–`ISS-027`, `ISS-029`–`ISS-038`, và `NEW-03` (khung 8 mục rút gọn của 29 tệp CRITICAL — giữ nguyên, không kéo dài tài liệu nhân tạo).

## 5. Phạm vi thay đổi và tuyên bố giới hạn

- **Không tạo lại 90 tài liệu chính thức.** Chỉ cập nhật cục bộ các tệp: `phase4_business_rules.md`, `BF-016`, `BF-018`, `BF-070`, `03-flow-catalog.md`, `04-business-rules.md`, `08-limitations.md`, `phase3_traceability.md`, `phase3_consolidation.md`, `phase6_final_acceptance.md`, `checkpoint.md`.
- **Không chỉnh sửa:** mã nguồn (`apps/`, `packages/`), cơ sở dữ liệu, cấu hình, dependency.
- **Giới hạn:** Independent Review (Phase 5/5.1) kiểm chứng source trực tiếp 23/83 Flow ID; 60 Flow ID còn lại cần review độc lập; chưa chạy kiểm thử runtime/E2E (`NOT_RUN`).
- **Tuyên bố bắt buộc:** Bộ tài liệu và kiểm chứng tĩnh **không** chứng minh hệ thống không có lỗi và **không** đủ căn cứ để tuyên bố `production-ready`.
