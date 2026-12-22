# Source Remediation Log — FIX-1

- **Ngày thực hiện**: `2026-12-20`
- **Workspace**: `D:/KLTN/source/cafe-project`
- **Phạm vi**: `ISS-001` → `ISS-003` → `NEW-01` → thiết kế `ISS-002` (dừng tại cổng phê duyệt). Chưa thực hiện `ISS-018` (giữ Phương án A đã chốt, chờ sau `ISS-002`). `NEW-02`: `KEEP`.

## Nhật ký theo trình tự thời gian

| Thời điểm | Issue | Hoạt động | File:Line | Kết quả | Minh chứng |
|---|---|---|---|---|---|
| `2026-12-20T19:29:44+07:00` | `ALL` | Kiểm tra baseline | `git status --short`, `docs/_work/source_remediation_plan.md`, `docs/_work/checkpoint.md` | Hoàn tất | Repo có thay đổi staged/unstaged sẵn từ trước; không ghi đè |
| `2026-12-20T19:29:44+07:00` | `ISS-001` | Đọc mã nguồn | `auth.service.ts:1-262`, `auth.validation.ts:1-43`, `auth.controller.ts:60-77` | Phát hiện | `register`/`login`/`reset` đều `.trim()`, `changeUserPassword:135` so `input.currentPassword === input.newPassword` chưa `trim` |
| `2026-12-20T19:30+07:00` | `ISS-001` | Sửa mã nguồn | `apps/api/src/modules/auth/auth.service.ts:135` | `FIX` | Đổi `input.newPassword` → `trimmedNew` (diff `+1/-1`) |
| `2026-12-20T19:30+07:00` | `ISS-003` | Đọc mã nguồn | `NotificationPanel.tsx:86`, `AdminNotificationsPage.tsx:122`, `order.prisma:1-7`, `order.service.ts:94`, `orders.api.ts:10-16` | Phát hiện | Enum DB là `PROCESSING`, `displayStatus` mới là `CONFIRMED`; cả 2 UI lọc sai `"CONFIRMED"` |
| `2026-12-20T19:30+07:00` | `ISS-003` | Sửa mã nguồn | `NotificationPanel.tsx:86`, `AdminNotificationsPage.tsx:122` | `FIX` | Đổi `"CONFIRMED"` → `"PROCESSING"` tại cả 2 file (diff `+2/-2`) |
| `2026-12-20T19:31+07:00` | `NEW-01` | Đọc mã nguồn & caller | `payment-refund.service.ts:25-43`, `payment-refund.repository.ts:79-118`, `payment.controller.ts:91` | `KEEP` | Caller duy nhất là `payment.controller.ts:91`; `beginDispatch:99-101` đã chặn HTTP 409 trong `$transaction` trước `try` |
| `2026-12-20T19:32+07:00` | `ISS-002` | Phân tích thiết kế | `simulate-sale.validator.ts`, `simulate-sale.service.ts`, `simulate-sale.repository.ts`, `inventory.prisma:118` | `WAITING_APPROVAL` | Phát hiện `InventoryTransaction.idempotencyKey @unique` đã có sẵn; so sánh 3 phương án tại `remediation/ISS-002.md` |
| `2026-12-20T19:35:09+07:00` | `ISS-001` | Kiểm chứng test suites | `node --test apps/api/tests/auth-security-rc1.test.cjs apps/api/tests/auth-registration.test.cjs` | `PASS` | Exit code `0`, `26/26 pass` |
| `2026-12-20T19:35+07:00` | `ISS-001` | Kiểm chứng unit runtime | Inline `node` test `changeUserPassword` (4 cases) | `PASS` | Exit code `0`, `ISS-001_RUNTIME_CHECK: PASS (4/4 cases)` |
| `2026-12-20T19:35+07:00` | `ISS-003` | Kiểm chứng unit test | `node --test apps/web/tests/agent-pr-notification.test.cjs` | `PASS` | Exit code `0`, `7/7 pass` |
| `2026-12-20T19:38:00+07:00` | `ISS-001` | Typecheck API | `node node_modules/typescript/bin/tsc --noEmit -p apps/api/tsconfig.json` | `BLOCKED` | Exit code `1`: thiếu declaration workspace (`@cafe-project/database`, `@cafe-project/types`, `@cafe-project/agent/workflows`); **0 lỗi logic trong `auth.service.ts`** |
| `2026-12-20T19:38:53+07:00` | `ISS-003` | Typecheck Web | `node apps/web/node_modules/typescript/bin/tsc -b --pretty false apps/web/tsconfig.json` | `PARTIAL` | Exit code `1`: 1 lỗi pre-existing ngoài phạm vi tại `AdminInventoryDetailPage.tsx:234` (thiếu `requestId`); **0 lỗi trong 2 file đã sửa** |
