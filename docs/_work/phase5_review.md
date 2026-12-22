# Phase 5 / 5.1 — Independent Review

- **Vai trò & tính độc lập**: Phiên kiểm chứng độc lập (tiếp nối Phase 5 trong Phase 5.1). Trong Phase 5.1, toàn bộ kiểm chứng mã nguồn trực tiếp (`payment-refund.service.ts`, `payment.route.ts`, `payment.service.ts`, `auth.service.ts`, `cron.service.ts`, `purchase-proposal.service.ts`, `graph-purchasing-admin.ts`, `simulate-sale.service.ts`) và rà soát cấu trúc 29 tài liệu CRITICAL được thực hiện **trước** khi đọc `docs/_work/phase4_validation.md` và `docs/_work/phase4_fix_candidates.md`.
- **Runtime**: **`NOT_RUN`**. Mọi kết quả chỉ là kiểm chứng tĩnh (`VERIFIED` = khớp mã nguồn tĩnh, không đồng nghĩa runtime `PASS`).
- **Nguyên tắc**: Không đồng nhất kiểm tra đường dẫn `file:line` với kiểm chứng nội dung nghiệp vụ. Không áp đặt số dòng tối thiểu cho tài liệu.
- **Ràng buộc**: Không sửa source, không sửa tài liệu nghiệp vụ gốc (`docs/business-flow/`), không đổi DB/cấu hình/dependency.

---

## 1. Báo cáo tổng hợp (tách riêng các đơn vị đo)

| Nhóm chỉ số | Giá trị | Chi tiết / Ghi chú |
|---|---:|---|
| **A. Số Flow ID được review (cấu trúc & trích dẫn)** | **83 / 83** | 81 tệp trong `docs/business-flow/flows/` (`BF-080` ∈ `BF-079`, `BF-083` ∈ `BF-012`); 0 thiếu, 0 trùng; 1.197 trích dẫn `file:line` hợp lệ (tái sử dụng kết quả Phase 5). **Không tính là đã kiểm chứng nghiệp vụ sâu.** |
| **B. Số Flow ID được kiểm chứng trực tiếp mã nguồn trọng yếu** | **23 / 83** | **15 / 56 `CRITICAL`** (`BF-006`, `BF-010`, `BF-016`, `BF-018`, `BF-019`, `BF-039`, `BF-050`, `BF-055`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-079`, `BF-080`, `BF-083`), **5 / 24 `IMPORTANT`** (`BF-024`, `BF-040`, `BF-064`, `BF-066`, `BF-078`), **3 / 3 `MINOR`** (`BF-005`, `BF-025`, `BF-062`). Bao phủ **9 / 9 `PARTIAL`**. *(Phase 5 cũ chỉ có 18 Flow ID có dòng bằng chứng trong §3; Phase 5.1 bổ sung 5: `BF-024`, `BF-040`, `BF-064`, `BF-074`, `BF-075`.)* |
| **C. Số khẳng định kiểm chứng (mục trong bảng §4)** | **26** | `VERIFIED`: **13** · `PARTIAL`: **8** · `INCORRECT`: **1** · `MISSING`: **2** · `BLOCKED`: **0** · `NOT_REVERIFIED`: **2** *(gồm nhóm 60 Flow ID còn thiếu & `ISS-018`/`BF-070`)* |
| **D. Số phát hiện sai lệch** | **9** | **3** `NEW` (`NEW-01`, `NEW-02`, `NEW-03`) + **6** sai lệch nội bộ tài liệu kiểm chứng (lỗi đếm 16/20/21 của Phase 5 cũ, dòng sai của `NEW-02`, mô tả Mermaid của `NEW-03`, trạng thái thiếu Phase 4.2 cũ, số đếm P2 header của `phase4_validation.md`, thiếu mô tả nhánh IPN ở `BF-016`). Chi tiết tại [phase5_discrepancies.md](phase5_discrepancies.md). |
| **E. Số Flow ID còn thiếu kiểm chứng sâu mã nguồn** | **60 / 83** | **41 `CRITICAL`**, **19 `IMPORTANT`**, **0 `MINOR`**, **0 `PARTIAL`**. Danh sách đầy đủ tại §5. |

---

## 2. Làm rõ sai lệch `16` vs `20` vs `21` ở báo cáo Phase 5 cũ

Báo cáo Phase 5 trước đó tự mâu thuẫn ở **3 chỗ** cùng lúc:
1. **Con số `16` vs danh sách `20`**: Cột số lượng ghi **`16`**, nhưng ghi chú cùng dòng lại liệt kê **20** Flow ID (`BF-005, BF-006, BF-010, BF-016, BF-018, BF-019, BF-024, BF-025, BF-039, BF-050, BF-055, BF-062, BF-064, BF-066, BF-073, BF-076, BF-078, BF-079, BF-080, BF-083`).
2. **Danh sách `20` vs bảng §3 thực tế (`18` Flow ID)**: Hai Flow ID trong danh sách 20 là **`BF-024`** và **`BF-064`** **không có dòng riêng** trong bảng §3 cũ. Chỉ có **18** Flow ID thực sự có dòng bằng chứng trong §3 cũ.
3. **Tổng trạng thái `21` vs số dòng bảng §3 thực tế (`20` dòng)**:
   - Bảng tổng hợp cũ cộng `VERIFIED (11) + PARTIAL (6) + INCORRECT (1) + MISSING (3) = 21`.
   - Đếm lại trực tiếp bảng §3 cũ chỉ có **20 dòng** với kết quả thực tế: **`VERIFIED` 9**, **`PARTIAL` 7**, **`INCORRECT` 1**, **`MISSING` 3**.
   - Bảng §3 cũ trộn 3 đơn vị khác nhau: 17 dòng cho 18 Flow ID (vì `BF-010/079/080` gộp 1 dòng, `BF-016` tách 2 dòng), 1 dòng cho `ALL (83 ID)`, 1 dòng cho cụm `29 CRITICAL`, và 1 dòng cho tệp quy trình `Phase 4.2`.
   - Do đó, con số `21` là **lỗi cộng đếm** khi trộn Flow ID gộp/tách với dòng tổng hợp. Phase 5.1 đã tách bạch rõ ở §1 (`83` cấu trúc / `23` đối chiếu source / `26` mục khẳng định / `60` còn thiếu).

---

## 3. Kiểm tra 29 tài liệu `CRITICAL` báo thiếu section (không áp đặt số dòng tối thiểu)

Kiểm tra toàn bộ 81 tệp trong `docs/business-flow/flows/` đối chiếu hợp đồng **16 mục `CRITICAL`** (`## 0` + `## 1`–`## 16` theo mẫu `BF-010`, `BF-012`, `BF-014`, `BF-045`, `BF-050`, `BF-074` và quy định tại `phase3_preflight.md`):
- Tổng `CRITICAL` trong catalog: **56**.
  - Đạt cấu trúc đầy đủ (`## 0` + `## 1`–`## 16`): **27** (25 tệp độc lập + `BF-080` gộp trong `BF-079`, `BF-083` gộp trong `BF-012`).
  - Rút gọn xuống **9 heading `##`** (`## 0`–`## 8`): **29 tệp** (gồm đúng 29 ID đã nêu).

### Ma trận các section bị thiếu/gộp trong 29 tài liệu `CRITICAL`

| Cụm (số tệp) | Danh sách Flow ID | Heading thực có (`## 0`–`## 8`) | Section bắt buộc theo hợp đồng 16 mục bị thiếu hoặc gộp không tách bạch |
|---|---|---|---|
| **Nhóm A — Khôi phục / ngoại lệ (15)** | `BF-004`, `BF-013`, `BF-017`, `BF-018`, `BF-023`, `BF-034`, `BF-035`, `BF-036`, `BF-037`, `BF-038`, `BF-041`, `BF-053`, `BF-055`, `BF-056`, `BF-072` | `0. Giải thích...`, `1. Actor, trigger và quyền`, `2. Trạng thái bất thường và điều kiện`, `3. Chuỗi xử lý`, `4. Dữ liệu, trạng thái và quan hệ`, `5. Transaction, xử lý trùng và thất bại`, `6. Giới hạn xác minh`, `7. Bằng chứng mã nguồn`, `8. Sơ đồ` | Thiếu section riêng cho: **Mục đích nghiệp vụ (§1)**, **Luồng thay thế (§6)**, **Luồng ngoại lệ (§7)**, **Quy tắc nghiệp vụ và validation (§8)**, **Kết quả nghiệp vụ (§13)**. Bị gộp chung: `Actor/Trigger/Quyền` (§2+§4), `Dữ liệu/Trạng thái/Quan hệ` (§9+§10+§14), `Transaction/Concurrency/Retry/Thất bại` (§11+§12). |
| **Nhóm B — Quản trị (8)** | `BF-007`, `BF-021`, `BF-022`, `BF-026`, `BF-028`, `BF-031`, `BF-059`, `BF-060` | `0. Giải thích...`, `1. Mục đích, actor và trigger`, `2. Điều kiện thực hiện`, `3. Các bước xử lý`, `4. Quy tắc và phân quyền`, `5. Dữ liệu và kết quả`, `6. Ngoại lệ quan trọng`, `7. Bằng chứng mã nguồn`, `8. Sơ đồ luồng` | Thiếu section: **Luồng thay thế (§6)**, **Trạng thái trước và sau (§10)**, **Transaction và rollback (§11)**, **Concurrency, retry và idempotency (§12)**, **Quan hệ với nghiệp vụ khác (§14)**. Bị gộp: `Mục đích/Actor/Trigger`, `Quy tắc/Phân quyền`, `Dữ liệu/Kết quả`. |
| **Nhóm C — Tự động hóa (5)** | `BF-016`, `BF-019`, `BF-076`, `BF-081`, `BF-082` | `0. Giải thích...`, `1. Actor, trigger và quyền`, `2. Điều kiện kích hoạt, bỏ qua và dừng`, `3. Chuỗi xử lý`, `4. Quy tắc và trạng thái`, `5. Dữ liệu và tác động`, `6. Ngoại lệ, retry và giới hạn`, `7. Bằng chứng mã nguồn`, `8. Sơ đồ` | Thiếu section: **Mục đích nghiệp vụ (§1)**, **Luồng thay thế (§6)**, **Transaction và rollback (§11)**, **Kết quả nghiệp vụ riêng (§13)**, **Quan hệ với nghiệp vụ khác (§14)**. Bị gộp: `Quy tắc/Trạng thái`, `Ngoại lệ/Retry/Giới hạn`. |
| **Nhóm D — `BF-073` (1)** | `BF-073` | Giống Nhóm C nhưng `## 4. Quy tắc và quyết định` | Thiếu section riêng cho: **Mục đích nghiệp vụ (§1)**, **Luồng thay thế (§6)**, **Trạng thái trước và sau (§10)**, **Transaction và rollback (§11)**, **Kết quả nghiệp vụ (§13)**, **Quan hệ với nghiệp vụ khác (§14)**. |

**Hiệu chỉnh nhận định sơ đồ Mermaid ở Phase 5 cũ**:
- Phase 5 cũ ghi cả 29 tệp dùng cùng một chuỗi `T[Trigger] --> C{Điều kiện} --> P[Xử lý]`.
- Thực tế kiểm tra bằng script: có **9 mẫu Mermaid đơn giản hóa khác nhau** trên 29 tệp. Cụm `T[Trigger] --> C{Điều kiện} --> P[Xử lý]` chỉ xuất hiện trong **5 tệp** (`BF-016`, `BF-019`, `BF-082`, biến thể ở `BF-076`, `BF-081`); riêng `BF-073` có sơ đồ theo luồng phân tích → proof → PR chờ duyệt. Dù vậy, phần lớn vẫn là sơ đồ khái quát mức cao, chưa thể hiện nhánh lỗi chi tiết như mẫu 16 mục.

---

## 4. Bảng khẳng định kiểm chứng (Phase 5 + 5.1)

| # | Flow ID / Hạng mục | Khẳng định kiểm chứng | Bằng chứng | Kết quả | Mức độ |
|---:|---|---|---|---|---|
| 1 | ALL (83 ID) | Độ bao phủ 18 API module, 44 web route, 23 `app.use()` + `/health`, 83 ID không khuyết/trùng, 1.197 `file:line` hợp lệ | `apps/api/src/index.ts:61-83`; `apps/web/src/routes/AppRoutes.tsx`; kiểm kê Phase 5 | `VERIFIED` *(cấu trúc)* | IMPORTANT |
| 2 | 29 tệp `CRITICAL` (`NEW-03`) | Đủ cấu trúc 16 section theo hợp đồng `phase3_preflight.md` | Script quét heading §3 (thiếu/gộp nhiều mục bắt buộc, xem §3) | `MISSING` | IMPORTANT |
| 3 | `BF-005` | Sửa hồ sơ cá nhân (`MINOR`) | `apps/api/src/modules/auth/auth.service.ts:106-110` | `VERIFIED` | MINOR |
| 4 | `BF-006` (`ISS-001`) | Đổi mật khẩu: so sánh `input.currentPassword === input.newPassword` chưa `trim`, băm `trimmedNew` | `apps/api/src/modules/auth/auth.service.ts:126-140` (đã đọc lại trực tiếp ở 5.1) | `VERIFIED` *(xác nhận lỗi tĩnh)* | CRITICAL |
| 5 | `BF-010`, `BF-079`, `BF-080` (`ISS-004`, `ISS-005`) | `requestId` advisory lock chỉ chạy khi có `input.requestId`; `detectShippingZone('')` trả `'PROVINCE'` (50.000đ dưới 500.000đ) | `apps/api/src/modules/order/order.repository.ts:596-615`; `apps/api/src/modules/order/shipping.service.ts:30-44` | `VERIFIED` *(hành vi code)* | CRITICAL |
| 6 | `BF-016` | IPN VNPay kiểm chữ ký, số tiền, idempotency; nhánh `DUPLICATE_PAYMENT_OTHER_ATTEMPT` trả `02`, `PAID_AFTER_CANCEL` và `FAILED` trả `00` | `apps/api/src/modules/payment/payment.service.ts:350-439` (đã đọc lại trực tiếp ở 5.1) | `PARTIAL` *(tài liệu `BF-016` thiếu ghi chi tiết mã trả về của nhánh `FAILED`, `PAID_AFTER_CANCEL`, `DUPLICATE_PAYMENT_OTHER_ATTEMPT`)* | CRITICAL |
| 7 | `BF-016` (`BR-PAY-03` / `NEW-02`) | URI webhook IPN trong `docs/_work/phase4_business_rules.md:76` | Tại thời điểm review, route `apps/api/src/modules/payment/payment.route.ts:30` là `GET /api/payments/webhook/vnpay-ipn` nhưng tài liệu dòng **76** ghi `GET /api/payments/vnpay-ipn`; **đã sửa tài liệu ở Phase 6.1**, giữ nhãn assertion lịch sử `INCORRECT`. | `INCORRECT` | CRITICAL |
| 8 | `BF-018` (`NEW-01`) | `executePaymentRefund()` ném `HttpError(409)` cho `CASH` hoặc thiếu `providerTxnId`/`merchantRef` **bên trong** `try`, bị `catch` gọi `markTransportUnknown` và trả `502 REFUND_OUTCOME_UNKNOWN` | `apps/api/src/modules/payment/payment-refund.service.ts:25-43` (đã đọc lại trực tiếp ở 5.1) | `MISSING` *(tài liệu `BF-018` thiếu hành vi lỗi này)* | CRITICAL |
| 9 | `BF-018` (`U01`, `U07`, `U08`) | Giới hạn `PARTIAL`: phụ thuộc chính sách hoàn tiền và quyền gọi cổng thực tế | `apps/api/src/modules/payment/payment-refund.service.ts:25-73` | `PARTIAL` | CRITICAL |
| 10 | `BF-019` | Cron hết hạn thanh toán online & tự hủy đơn quá hạn | `apps/api/src/modules/cron/cron.service.ts:59-84` (đã đọc lại trực tiếp ở 5.1) | `VERIFIED` | CRITICAL |
| 11 | `BF-024` *(bổ sung 5.1)* | Cron dọn sản phẩm chờ xóa (`ENABLE_PRODUCT_PURGE_CRON !== 'false'`, mặc định `0 0 * * *`, tách `purgedCount`/`blockedCount`/`failedCount`) | `apps/api/src/modules/cron/cron.service.ts:22-57,86-94` | `VERIFIED` | IMPORTANT |
| 12 | `BF-025` | Dọn ảnh sản phẩm thừa mỗi 5 phút (`*/5 * * * *`, `{ noOverlap: true }`) | `apps/api/src/modules/cron/cron.service.ts:112` (đã đọc lại trực tiếp ở 5.1) | `VERIFIED` | MINOR |
| 13 | `BF-039` | Phiên kiểm kê cũ & `POST /api/stocktakes` trả HTTP 410 | `apps/api/src/modules/inventory/stocktake.route.ts:24-26` | `VERIFIED` | CRITICAL |
| 14 | `BF-040` (`ISS-002`) *(bổ sung 5.1)* | `simulateSaleService.run()` sinh `const scenarioId = randomUUID()` mới mỗi lần gọi, không nhận `requestId`/idempotency key | `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:43-64` | `VERIFIED` *(xác nhận thiếu idempotency tĩnh)* | IMPORTANT |
| 15 | `BF-050` (`U02`, `U08`) | Soạn & gửi PO qua SMTP (`SUBMISSION_RESERVED` → `DISPATCH_UNKNOWN`); PR bị chặn 409 | `apps/api/src/modules/purchase/purchase-order.service.ts:607-687`; `apps/api/src/modules/email/email.controller.ts:5-14` | `PARTIAL` | CRITICAL |
| 16 | `BF-055` (`U03`, `U07`, `U08`) | Ghi sai lệch & đề nghị sửa đổi giao vượt lưu `PENDING_POLICY`, trả `BLOCKED_POLICY` | `apps/api/src/modules/purchase/purchase-order.service.ts:1157-1185` | `PARTIAL` | CRITICAL |
| 17 | `BF-062` (`ISS-003`) | Chuông thông báo & trang W43 lọc `CONFIRMED` thay vì `PROCESSING` | `docs/business-flow/flows/BF-062-theo-doi-thong-bao.md` | `VERIFIED` *(sai lệch đã mô tả trung thực)* | MINOR |
| 18 | `BF-064` *(bổ sung 5.1)* | Cron quét kho do `apps/agent` đảm nhận; API chỉ giữ `runInventoryScan()` khi `RUN_CRON_ON_START === 'true'` | `apps/api/src/modules/cron/cron.service.ts:10-20,108-119` | `VERIFIED` | IMPORTANT |
| 19 | `BF-066` (`U04`, `U08`) | Khôi phục cảnh báo tồn nền đọc `agent.inventory-alert.v1.*`, ngưỡng kẹt `RUNNING` 300.000ms | `apps/agent/src/services/restricted-analysis.ts:502-543` | `PARTIAL` | IMPORTANT |
| 20 | `BF-073` (`U04`, `U08`) | Tự tạo PR chờ duyệt qua cổng `AGENT_AUTO_PENDING_PR === 'YES'` | `apps/api/src/modules/agent/agent.route.ts:99-115` | `PARTIAL` | CRITICAL |
| 21 | `BF-074` (`U05`, `U07`, `U08`) *(bổ sung 5.1)* | `execute()` kiểm `idempotencyKey`, `requestHash`, 403 `APPROVAL_REQUIRED`, advisory lock, tạo PR theo khóa `agentProposalId_agentProposalVersion` | `apps/api/src/modules/agent/purchase-proposal.service.ts:284-345` | `PARTIAL` | CRITICAL |
| 22 | `BF-075` (`U05`, `U08`) *(bổ sung 5.1)* | `POST /graph-purchasing/:graphId/:decision` gọi `approve`/`reject` kèm `enqueue` continuation trong cùng transaction | `apps/api/src/modules/agent/graph-purchasing-admin.ts:246-267` | `PARTIAL` | CRITICAL |
| 23 | `BF-076` (`U05`, `U08`) | `setInterval(..., 10000)` đọc tối đa 8 bản ghi `SystemSetting` để tiếp tục phiên đồ thị | `apps/api/src/modules/agent/graph-purchasing-admin.ts:273-308` | `PARTIAL` | CRITICAL |
| 24 | `BF-078` (`U06`, `U07`, `U08`) | Nhánh `MODE_UNAVAILABLE` khi thiếu cờ môi trường; caller UI chưa xác minh | `apps/agent/src/server.ts:136-158` | `PARTIAL` | IMPORTANT |
| 25 | `BF-083` (`ISS-007`) | Hủy trực tiếp gắn `REFUND_REQUIRED` cho `PAID` và `EXPIRED` cho `INITIATED`/`PENDING` | `apps/api/src/modules/order/order.repository.ts:1099-1127` | `VERIFIED` | CRITICAL |
| 26 | **Phase 4.2** | Sự tồn tại và kết luận `FIX/KEEP/DEFER` (`phase4_validation.md`, `phase4_fix_candidates.md`) | Đã có trên đĩa (`2026-12-20`); đã đối chiếu ở [phase5_discrepancies.md](phase5_discrepancies.md) §5 | `VERIFIED` *(cập nhật từ `MISSING` cũ)* | IMPORTANT |

*(Lưu ý đối chiếu: mục #4–#25 là **23 Flow ID** riêng biệt — `BF-016` có 2 khẳng định #6/#7, `BF-018` có 2 khẳng định #8/#9, `BF-010/079/080` chung dòng #5; cộng #1, #2, #26 = **26 mục khẳng định**.)*

---

## 5. Danh sách 60 Flow ID còn thiếu kiểm chứng sâu mã nguồn

Toàn bộ **`MINOR` (3/3)** và **`PARTIAL` (9/9)** đã được kiểm chứng trực tiếp mã nguồn trọng yếu. Còn lại **60 Flow ID** mới dừng ở kiểm tra cấu trúc & đường dẫn `file:line`:
- **41 `CRITICAL` chưa kiểm chứng sâu**: `BF-001`, `BF-002`, `BF-003`, `BF-004`, `BF-007`, `BF-012`, `BF-013`, `BF-014`, `BF-015`, `BF-017`, `BF-021`, `BF-022`, `BF-023`, `BF-026`, `BF-028`, `BF-030`, `BF-031`, `BF-032`, `BF-033`, `BF-034`, `BF-035`, `BF-036`, `BF-037`, `BF-038`, `BF-041`, `BF-045`, `BF-047`, `BF-048`, `BF-049`, `BF-052`, `BF-053`, `BF-054`, `BF-056`, `BF-057`, `BF-058`, `BF-059`, `BF-060`, `BF-070`, `BF-072`, `BF-081`, `BF-082`.
- **19 `IMPORTANT` chưa kiểm chứng sâu**: `BF-008`, `BF-009`, `BF-011`, `BF-020`, `BF-027`, `BF-029`, `BF-042`, `BF-043`, `BF-044`, `BF-046`, `BF-051`, `BF-061`, `BF-063`, `BF-065`, `BF-067`, `BF-068`, `BF-069`, `BF-071`, `BF-077`.

---

## 6. Kết luận độc lập & giới hạn

- Không phát hiện trường hợp tài liệu tự nhận runtime `PASS`; toàn bộ đều giữ `Runtime: NOT_RUN` và phân biệt `VERIFIED_STATIC` với `PARTIAL`.
- Cả **9 / 9 luồng `PARTIAL`** (`BF-018`, `BF-050`, `BF-055`, `BF-066`, `BF-073`, `BF-074`, `BF-075`, `BF-076`, `BF-078`) đều có lý do kỹ thuật/môi trường/caller có thật trong mã nguồn.
- **Ba phát hiện chắc chắn cần sửa code ngay (tĩnh)**: `NEW-01` (`BF-018`, 409→502), `ISS-001` (`BF-006`, `trim` trước khi so sánh), `ISS-002` (`BF-040`, thiếu `requestId` chống trừ kho kép). Kèm `ISS-003` (`BF-062`, `CONFIRMED` vs `PROCESSING`) và `NEW-02` (sửa URI tại `phase4_business_rules.md:76`).
- **Hạn chế phạm vi**: Chưa kiểm chứng sâu mã nguồn của 60 Flow ID ở §5 (ưu tiên `BF-070`/`ISS-018`, `BF-013`, `BF-017`, `BF-004`, `BF-007` nếu tiếp tục đợt sau) và chưa chạy kiểm thử runtime.
