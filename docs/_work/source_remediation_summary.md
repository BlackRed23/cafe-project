# Source Remediation Summary — FIX-1

- **Trạng thái tổng thể**: **ĐANG THỰC HIỆN — DỪNG TẠI CỔNG PHÊ DUYỆT THIẾT KẾ `ISS-002`.**
- Không đánh dấu hoàn thành toàn bộ SOURCE REMEDIATION vì `ISS-002` chưa được phê duyệt/implement và `ISS-018` chưa thực thi.

## Bảng tổng hợp kết quả

| Issue | Nguyên nhân | Phương án | Có cần sửa không | File:Line | FIX/KEEP/DEFER | Kết quả kiểm chứng |
|---|---|---|---|---|---|---|
| `ISS-001` (`BF-006`) | `changeUserPassword` so `input.currentPassword === input.newPassword` chưa `trim`, nhưng hash `trimmedNew` | Đổi `input.newPassword` → `trimmedNew` | Có | `apps/api/src/modules/auth/auth.service.ts:135` | `FIX` | `PASS` (4/4 inline runtime + 26/26 auth tests); API `tsc` `BLOCKED` (chưa build workspace `dist/`, 0 lỗi logic trong `auth.service.ts`) |
| `ISS-003` (`BF-062`) | UI lọc `"CONFIRMED"` (`displayStatus`) thay vì enum DB `PROCESSING` | Đổi `"CONFIRMED"` → `"PROCESSING"` ở 2 file UI | Có | `NotificationPanel.tsx:86`, `AdminNotificationsPage.tsx:122` | `FIX` | `PASS_STATIC` + `agent-pr-notification.test.cjs` `7/7 PASS`; Web `tsc` 0 lỗi ở 2 file sửa (1 lỗi pre-existing ở `AdminInventoryDetailPage.tsx:234`) |
| `NEW-01` (`BF-018`) | Guard `CASH`/thiếu mã provider lặp lại trong `try/catch` của service | Giữ nguyên vì `beginDispatch:99-101` đã chặn HTTP 409 trong `$transaction` trước `try` và chỉ có 1 caller | Không | `payment-refund.service.ts:29-31`, `payment-refund.repository.ts:99-101` | `KEEP` | `PASS_STATIC` (không có đường thực thi production nào sai HTTP status) |
| `ISS-002` (`BF-040`/`BF-041`) | `simulateSaleService.run` luôn tạo `randomUUID()` mới, không nhận `requestId` | Đề xuất 3 phương án (khuyến nghị Phương án 1: tận dụng `InventoryTransaction.idempotencyKey @unique` + `pg_advisory_xact_lock(hashtextextended(...))` + `[sim-hash:...]`) | Có (chờ duyệt thiết kế) | `simulate-sale.validator.ts`, `simulate-sale.service.ts`, `simulate-sale.repository.ts` | `DEFER` (`WAITING_APPROVAL`) | `NOT_RUN` (chỉ phân tích thiết kế, chưa sửa mã nguồn) |
| `ISS-018` (`BF-070`) | Lệch tên lịch sử (`create-purchase-request`) so với hành vi V1 proposal HTTP `202` | Đã chốt Phương án A (giữ V1, đồng bộ tài liệu + thông báo fallback) | Theo Phương án A (chờ sau `ISS-002`) | `agent.controller.ts:58-59`, `docs/business-flow/flows/BF-070-*.md` | `DEFER` (`PENDING`) | `NOT_RUN` (chưa thực hiện trong lượt dừng tại `ISS-002`) |
| `NEW-02` (`BF-016`) | Đã `RESOLVED_DOC` | Giữ nguyên theo quyết định phê duyệt | Không | — | `KEEP` | — |

## Thống kê thay đổi tệp trong FIX-1

- **File mã nguồn đã sửa (3)**:
  - `apps/api/src/modules/auth/auth.service.ts` (`ISS-001`, `+1/-1`)
  - `apps/web/src/components/admin/NotificationPanel.tsx` (`ISS-003`, `+1/-1`)
  - `apps/web/src/pages/admin/AdminNotificationsPage.tsx` (`ISS-003`, `+1/-1`)
- **File tài liệu tạo mới (7)**:
  - `docs/_work/remediation/ISS-001.md`
  - `docs/_work/remediation/ISS-003.md`
  - `docs/_work/remediation/NEW-01.md`
  - `docs/_work/remediation/ISS-002.md`
  - `docs/_work/remediation/ISS-018.md`
  - `docs/_work/source_remediation_log.md`
  - `docs/_work/source_remediation_summary.md`
- **File tài liệu cập nhật (1)**:
  - `docs/_work/checkpoint.md`
- **File xóa**: `0`.
- **File ngoài phạm vi**: Không chỉnh sửa bất kỳ file nào ngoài Scope Lock; giữ nguyên các thay đổi chưa commit sẵn có của người dùng (lưu ý `AdminInventoryDetailPage.tsx:234` có lỗi TS2345 pre-existing ngoài phạm vi FIX-1).
