# Phase 5 / 5.1 — Đối chiếu sai lệch & khác biệt với Phase 4.2

Nhận định độc lập về mã nguồn và cấu trúc 29 tệp `CRITICAL` được hoàn tất **trước** khi đối chiếu [phase4_validation.md](phase4_validation.md) và [phase4_fix_candidates.md](phase4_fix_candidates.md). **Runtime: `NOT_RUN`.**

---

## 1. Sai lệch nội bộ trong báo cáo Phase 5 cũ (phát hiện & hiệu chỉnh ở Phase 5.1)

| Mã hiệu chỉnh | Nội dung ở Phase 5 cũ | Thực tế kiểm chứng ở Phase 5.1 | Tác động |
|---|---|---|---|
| `P5-ERR-01` | Ghi **`16`** Flow ID đối chiếu mã nguồn, liệt kê **`20`** ID, tổng trạng thái cộng thành **`21`** (`11+6+1+3`). | Bảng §3 cũ chỉ có **20 dòng** (9 `VERIFIED`, 7 `PARTIAL`, 1 `INCORRECT`, 3 `MISSING`) và **18** Flow ID riêng biệt (`BF-024`, `BF-064` thiếu dòng bằng chứng). Phase 5.1 bổ sung trực tiếp `BF-024`, `BF-040`, `BF-064`, `BF-074`, `BF-075` → **23 / 83** Flow ID kiểm chứng sâu. | Đã tách riêng 4 nhóm số liệu ở `phase5_review.md` §1. |
| `P5-ERR-02` | Ghi `NEW-02` nằm ở `docs/_work/phase4_business_rules.md:85` (Phase 4.2 `phase4_fix_candidates.md` cũng chép dòng `85`). | Vị trí thực tế trên đĩa hiện tại là **`docs/_work/phase4_business_rules.md:76`** (`BR-PAY-03`). | Cần sửa dòng `76` khi cập nhật `phase4_business_rules.md`. |
| `P5-ERR-03` | Ghi cả 29 tệp `CRITICAL` đều dùng cùng một chuỗi Mermaid `T[Trigger] --> C{Điều kiện} --> P[Xử lý]`. | Thực tế có **9 mẫu Mermaid đơn giản hóa khác nhau**; chuỗi trên chỉ có ở **5 tệp** (`BF-016`, `BF-019`, `BF-082`, biến thể ở `BF-076`, `BF-081`); riêng `BF-073` có sơ đồ theo luồng riêng. | Chính xác hóa bằng chứng `NEW-03`. |
| `P5-ERR-04` | Ghi `Phase 4.2` là `MISSING` (chưa có tệp quyết định `FIX/KEEP/DEFER`). | Hiện đã có `docs/_work/phase4_validation.md` và `docs/_work/phase4_fix_candidates.md` (`2026-12-20`). | Đã đối chiếu đầy đủ ở §5 bên dưới. |
| `P5-ERR-05` | `phase4_validation.md` dòng tiêu đề bảng ưu tiên ghi `P2 ... **9**` nhưng liệt kê **10** mã. | Đúng là **10** mã (`ISS-016`, `ISS-019`, `ISS-021`, `ISS-024`–`ISS-028`, `NEW-02`, `NEW-03`); ghi chú ngay bên dưới của chính tệp đã đính chính `P2: 10`. | Sai lệch biên tập nhỏ trong `phase4_validation.md`. |

---

## 2. Xác nhận `NEW-01`, `NEW-02`, `NEW-03`

| Mã | Flow ID | Mức độ | Kết luận kiểm chứng độc lập Phase 5.1 | Bằng chứng trực tiếp |
|---|---|---|---|---|
| **`NEW-01`** | `BF-018` | **CRITICAL (P0)** | **XÁC NHẬN 100%**. `executePaymentRefund()` ném `HttpError(409)` cho `CASH` hoặc thiếu `providerTxnId`/`merchantRef` **bên trong** khối `try`; khối `catch` bắt luôn lỗi này, gọi `markTransportUnknown(refund.id, error)` (làm biến dạng trạng thái refund thành `UNKNOWN`) và trả `502 REFUND_OUTCOME_UNKNOWN`. | `apps/api/src/modules/payment/payment-refund.service.ts:25-43` |
| **`NEW-02`** | `BF-016` (`BR-PAY-03`) | **CRITICAL (tài liệu)** | **XÁC NHẬN tại thời điểm review (đính chính số dòng)**. `phase4_business_rules.md:76` (không phải dòng `85`) từng ghi `GET /api/payments/vnpay-ipn`; route thực tế đăng ký là `GET /api/payments/webhook/vnpay-ipn`. Tài liệu hiện đã sửa ở Phase 6.1; quyết định lịch sử `FIX` giữ nguyên. | `apps/api/src/modules/payment/payment.route.ts:30`; `docs/_work/phase4_business_rules.md:76` |
| **`NEW-03`** | 29 tệp `CRITICAL` | **IMPORTANT (chất lượng tài liệu)** | **XÁC NHẬN thiếu section cấu trúc** (không dựa vào số dòng tối thiểu). Cả 29 tệp chỉ có 9 heading `## 0`–`## 8`, gộp/thiếu các section bắt buộc trong hợp đồng 16 mục (`phase3_preflight.md`). Ngoài ra `BF-016` thiếu ghi mã trả về nhánh `FAILED` (`00`), `PAID_AFTER_CANCEL` (`00`), `DUPLICATE_PAYMENT_OTHER_ATTEMPT` (`02`), và `BF-018` thiếu mô tả lỗi `NEW-01`. Đính chính mô tả Mermaid theo `P5-ERR-03`. | Ma trận đầy đủ ở `phase5_review.md` §3; `apps/api/src/modules/payment/payment.service.ts:390-439` |

---

## 3. Các vấn đề `ISS` đã kiểm chứng trực tiếp mã nguồn

| Mã | Flow ID | Kết quả kiểm chứng độc lập Phase 5.1 | Bằng chứng |
|---|---|---|---|
| **`ISS-001`** | `BF-006` | **Xác nhận lỗi logic tĩnh chắc chắn** (`input.currentPassword === input.newPassword` chưa `trim` trong khi băm `trimmedNew`). | `apps/api/src/modules/auth/auth.service.ts:126-140` |
| **`ISS-002`** | `BF-040`, `BF-041` | **Xác nhận thiếu idempotency tĩnh**: mỗi lần `simulateSaleService.run()` sinh `randomUUID()` mới, không nhận `requestId`. *(Mới kiểm chứng trực tiếp ở Phase 5.1.)* | `apps/api/src/modules/simulate-sale/simulate-sale.service.ts:43-64` |
| **`ISS-003`** | `BF-062` | **Xác nhận sai lệch trường tĩnh** (`CONFIRMED` vs `PROCESSING`) được tài liệu `BF-062` mô tả trung thực. | `docs/business-flow/flows/BF-062-theo-doi-thong-bao.md` |
| **`ISS-004`** | `BF-079`, `BF-010` | **Xác nhận hành vi**: `detectShippingZone('')` trả `'PROVINCE'` (50.000đ dưới 500.000đ). Chính sách phí tại quán (`BR-Q01`) vẫn mở. | `apps/api/src/modules/order/shipping.service.ts:30-44` |
| **`ISS-005`** | `BF-010`, `BF-079`, `BF-080` | **Xác nhận hành vi**: advisory lock `requestId` chỉ chạy khi có `input.requestId`. | `apps/api/src/modules/order/order.repository.ts:596-615` |
| **`ISS-007`** | `BF-013`, `BF-083`, `BF-016` | **Xác nhận nhánh hủy trực tiếp** đặt `REFUND_REQUIRED` / `EXPIRED`. Nhánh `order-operations.ts` chưa kiểm chứng lại trong 5.1. | `apps/api/src/modules/order/order.repository.ts:1099-1127` |
| **`ISS-031`–`ISS-036`** | 9 `PARTIAL` | **Xác nhận 9/9 lý do `PARTIAL`** (gồm cả `BF-074`, `BF-075` mới đọc ở Phase 5.1). Riêng `BF-018` (`ISS-031`) có thêm lỗi code thực tế `NEW-01`, không chỉ là cấu hình runtime. | `phase5_review.md` §4 |

---

## 4. Vấn đề chưa kiểm chứng độc lập trong Phase 5 / 5.1

- **`ISS-018`** (`BF-070`), **`ISS-006`** (`BF-012`), **`ISS-008`** (`BF-011`/`BF-015`), **`ISS-009`–`ISS-017`**, **`ISS-019`–`ISS-030`**, **`ISS-037`**, **`ISS-038`**: Chưa đọc lại mã nguồn trực tiếp trong phạm vi Phase 5 / 5.1 (nằm trong 60 Flow ID chưa kiểm chứng sâu tại `phase5_review.md` §5). Không nâng cấp độ tin cậy cho các mục này.

---

## 5. Đối chiếu nhận định độc lập Phase 5.1 với kết luận Phase 4.2 (`FIX / KEEP / DEFER`)

| Mã | Độc lập Phase 5.1 | Kết luận Phase 4.2 | Trạng thái đối chiếu |
|---|---|---|---|
| **`NEW-01`** (`BF-018`) | **FIX (P0 — lỗi code)** | **FIX (P0)** | **ĐỒNG THUẬN** |
| **`ISS-001`** (`BF-006`) | **FIX (P0 — lỗi tĩnh 100%)** | **FIX (P0)** | **ĐỒNG THUẬN** *(Phase 4.2 đã nâng từ `FIX_CANDIDATE` của 4.1)* |
| **`ISS-002`** (`BF-040`) | **FIX (P0 — thiếu `requestId`)** | **FIX (P0)** | **ĐỒNG THUẬN** |
| **`ISS-003`** (`BF-062`) | **FIX (P1 — sai lệch enum)** | **FIX (P1)** | **ĐỒNG THUẬN** |
| **`NEW-02`** (`BF-016`/`BR-PAY-03`) | **FIX (tài liệu, dòng `76`)** | **FIX (P2, ghi dòng `85`)** | **ĐỒNG THUẬN HƯỚNG XỬ LÝ, KHÁC SỐ DÒNG (`76` vs `85`)** |
| **`ISS-018`** (`BF-070`) | `CHƯA KIỂM CHỨNG ĐỘC LẬP` | **FIX (P1 — tài liệu/thông điệp)** | **KHÁC BIỆT ĐỘ PHỦ** (cần đọc lại `BF-070` nếu muốn xác nhận độc lập) |
| **`NEW-03`** (29 tệp `CRITICAL`) | **DEFER (đã chỉ rõ section thiếu)** | **DEFER (P2)** | **ĐỒNG THUẬN** *(đính chính mô tả Mermaid theo `P5-ERR-03`)* |
| **`ISS-004`, `ISS-005`, `ISS-007`** | **DEFER (chờ chốt `BR-Q`)** | **DEFER (P0)** | **ĐỒNG THUẬN** |
| **`ISS-031`–`ISS-036`** (9 `PARTIAL`) | **Giữ `PARTIAL` (`U01`–`U08`)** | **DEFER (P3)** | **ĐỒNG THUẬN** *(riêng `ISS-031`/`BF-018` đã tách lỗi code sang `NEW-01`)* |
| **`ISS-019`, `ISS-021`, `ISS-024`, `ISS-028`** | `CHƯA KIỂM CHỨNG ĐỘC LẬP` | **KEEP** | **KHÔNG ĐỦ CĂN CỨ ĐỂ PHẢN BIỆN** (chưa đọc lại mã nguồn) |
| **`ISS-006`, `ISS-008`–`ISS-017`, `ISS-020`, `ISS-022`, `ISS-023`, `ISS-025`–`ISS-027`, `ISS-029`, `ISS-030`, `ISS-037`, `ISS-038`** | `CHƯA KIỂM CHỨNG ĐỘC LẬP` | **DEFER** | **KHÔNG ĐỦ CĂN CỨ ĐỂ PHẢN BIỆN** (chưa đọc lại mã nguồn) |
