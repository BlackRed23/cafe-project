# Phase 4.2 — Danh sách ứng viên sửa lỗi (`FIX` Candidates)

[Kết quả validation đầy đủ](phase4_validation.md) · [Sổ vấn đề](phase4_issue_register.md) · [Checkpoint](checkpoint.md)

- **Ngày lập**: `2026-12-20`
- **Nguyên tắc**: Chỉ đưa vào danh sách `FIX` những vấn đề đã có **bằng chứng tĩnh chắc chắn** (không phụ thuộc đoán chính sách hoặc kiểm thử runtime).
- **Trạng thái hiện tại**: **Chưa sửa mã nguồn, DB, cấu hình hay dependency.** Runtime: **`NOT_RUN`**.

---

## Tổng hợp 6 ứng viên `FIX`

| Thứ tự | Mã | Ưu tiên | Loại sửa | Flow ID | Tệp đích dự kiến | Tóm tắt lỗi & phương án chọn | Tiêu chí nghiệm thu |
|---:|---|---|---|---|---|---|---|
| 1 | **`NEW-01`** | **P0** | Mã nguồn (API) | `BF-018` (`BR-PAY-05`) | `apps/api/src/modules/payment/payment-refund.service.ts` | Kiểm tra `!providerTxnId \|\| !merchantRef \|\| method === CASH` ném `HttpError(409)` **bên trong** `try/catch` transport làm gọi `markTransportUnknown` và trả `502`. **Sửa**: chuyển kiểm tra 409 ra trước `try`. | Gọi `executePaymentRefund` cho payment `CASH` hoặc thiếu mã trả `409`, không đổi trạng thái refund thành `UNKNOWN`. |
| 2 | **`ISS-001`** | **P0** | Mã nguồn (API) | `BF-006` (`BR-AUTH-05`) | `apps/api/src/modules/auth/auth.service.ts` | So khác mật khẩu cũ với `input.newPassword` chưa `trim` (dòng 135) nhưng băm `trimmedNew` (dòng 139). **Sửa**: đổi sang `input.currentPassword === trimmedNew`. | Gửi mật khẩu mới chỉ khác khoảng trắng hai đầu trả HTTP `400`, DB không đổi. |
| 3 | **`ISS-002`** | **P0** | Mã nguồn (API) | `BF-040`, `BF-041` (`BR-EX-03`) | `apps/api/src/modules/simulate-sale/simulate-sale.validator.ts`, `simulate-sale.service.ts`, `simulate-sale.repository.ts` | Mỗi lần `run()` sinh `randomUUID()` mới nên mất phản hồi rồi gửi lại có thể trừ kho thật hai lần. **Sửa**: bổ sung `requestId` tùy chọn tương thích ngược (trả kết quả cũ nếu trùng payload, trả `409` nếu khác payload). | Hai lần `run` cùng `requestId` chỉ trừ tồn kho một lần; payload khác cùng `requestId` trả `409`. |
| 4 | **`ISS-003`** | **P1** | Mã nguồn (Web) | `BF-062` (`BR-NTF-02`) | `apps/web/src/components/admin/NotificationPanel.tsx`, `apps/web/src/pages/admin/AdminNotificationsPage.tsx` | Cả hai lọc `status === 'CONFIRMED'` trong khi enum DB/API là `PROCESSING`. **Sửa**: đổi `'CONFIRMED'` sang `'PROCESSING'`. | Đơn có `status = 'PROCESSING'` hiển thị ở cả chuông thông báo và trang W43. |
| 5 | **`ISS-018`** | **P1** | Tài liệu / thông điệp API | `BF-070` (`BR-AGT-04`) | `docs/business-flow/flows/BF-070-chuyen-khuyen-nghi-thanh-yeu-cau-mua.md`, (tùy chọn) `apps/agent/src/services/agent.service.ts` | Tên `BF-070` gợi ý tạo PR trực tiếp nhưng thực tế chỉ lưu `AgentPurchaseProposal` V1 (HTTP 202), chưa tạo PR và chưa đổi `AgentLog.result` sang `CONVERTED_TO_PR`. **Sửa**: giữ nguyên luồng duyệt an toàn, cập nhật tên/mô tả rõ ràng. | Tài liệu và thông điệp phản hồi nêu rõ chỉ lưu đề xuất V1, chưa tạo PR chính thức. |
| 6 | **`NEW-02`** | **P2** | Tài liệu | `BF-016` (`BR-PAY-03`) | `docs/_work/phase4_business_rules.md` | Vị trí sai lúc phát hiện là dòng 76 (không phải 85): `GET /api/payments/vnpay-ipn`; route thực tế tại `payment.route.ts:30` là `GET /api/payments/webhook/vnpay-ipn`. **Đã sửa tài liệu ở Phase 6.1**, giữ quyết định lịch sử `FIX`. | Đường dẫn hiện tại trong `phase4_business_rules.md` khớp `payment.route.ts:30`. |

---

## Thứ tự triển khai khuyến nghị (khi được phép sửa)

1. **Đợt 1 (Sửa nhanh P0/P1, rủi ro cực thấp)**: `NEW-01`, `ISS-001`, `ISS-003`.
2. **Đợt 2 (Tăng cường toàn vẹn dữ liệu P0)**: `ISS-002` (idempotency `requestId` cho mô phỏng bán hàng).
3. **Đợt 3 (Đồng bộ tài liệu/hợp đồng)**: `ISS-018`, `NEW-02`.

## Các mục chưa được phép sửa (chờ chốt nghiệp vụ hoặc runtime)

- **Chốt chính sách P0/P1 trước khi quyết định**: `ISS-004` (`BR-Q01`), `ISS-005` (`BR-Q02`), `ISS-006` (`BR-Q03`), `ISS-007` (`BR-Q04`), `ISS-008` (`BR-Q05`), `ISS-009`, `ISS-010`, `ISS-012`, `ISS-013`, `ISS-014`, `ISS-015`, `ISS-017`, `ISS-020`.
- **Chờ kiểm chứng runtime / môi trường P3**: `ISS-029`–`ISS-038`.
