# Dashboard Audit Progress

Target: `/admin/dashboard`
Baseline Commit: `08ec271` (clean working tree)
Test Baseline: `115` regression suites, `1000` expected tests (`npm run test:manifest:check`)
Started: 2026-12-17T04:35:57+07:00

| Step | Name | Status | Summary |
|---|---|---|---|
| STEP 01 | Complete Source Mapping | PASS | Mapped all 27 Dashboard files (12 backend, 15 frontend), routes, and test/manifest references. |
| STEP 02 | Authorization & Role Separation | PASS | Verified ADMIN vs STAFF separation; fixed STAFF card from `PurchaseRequest.SENT` (`/admin/purchase-requests` 403) to `PurchaseOrder` awaiting receipt (`/admin/purchase-requests?tab=orders`). |
| STEP 03 | Dashboard Filters & Navigation | PASS | Rejected conflicting preset+custom params in validator; deduplicated VN date formatter in `AdminDashboardPage`. |
| STEP 04 | Financial KPI Correctness | PASS | Verified `financial.analytics.ts`: authoritative `COMPLETED` non-refunded eligibility, historical `COMMITTED` COGS, `REMAKE` cost inclusion, `null` margin on zero revenue. |
| STEP 05 | Revenue Trends & Product Analytics | PASS | Verified chart/KPI consistency, ABC Pareto, VN grouping; fixed empty-transaction chart state in `RevenueTrendChart` & `DailyFinanceGroupedBarChart`. |
| STEP 06 | Inventory & Service Availability | PASS | Filtered `inventory.analytics.ts` risk summaries to active items; clarified `activeProducts/totalProducts` vs `preparedReady/preparedActive` in `InventoryRiskPanel`. |
| STEP 07 | Business Insights & Anomaly Detection | PASS | Removed non-actionable KPI-repeating insights (`insight-shipping-separation`, normal `INFO` period comparison) in `business-insight.analytics.ts`. |
| STEP 08 | API, Database & Performance Optimization | PASS | Removed `findRecentOrders` & `countPurchaseRequestsByStatus` from `getAnalyticsOverview` (7→5 queries), stripped unused Overview fields, added lightweight `findPackagedProductsForStock` for `getStaffSummary`/`getLowStock`. |
| STEP 09 | Cache & Request Lifecycle | PASS | Verified `analyticsCache` role/user scoping, abort/race guards, and added `analyticsCache.clear()` on manual refresh. |
| STEP 10 | Mandatory Clean Code & File Removal | PASS | Removed 4 unused legacy methods & 3 unused interfaces from `dashboard.api.ts`; verified all 27 Dashboard files have active consumers. |
| STEP 11 | UI & UX Cleanup | PASS | Updated `DashboardHeader.tsx` STAFF subtitle, `InventoryRiskPanel.tsx` brewability ratio, and `RevenueTrendChart.tsx` empty-transaction states; Dark Espresso theme preserved. |
| STEP 12 | Verification & Regression Safety | PARTIAL | `tsc --noEmit` (api + web: 0 errors), `eslint` (api + web: 0 errors), `test:manifest:check` (115 suites, 1000 tests), `git diff --check` passed. `npm run verify` (`turbo`) blocked by sandbox access to `AppData\Roaming\turborepo\auth.json`; full runtime regression & live UI acceptance not executed in sandbox. |

## Final Correction Pass (TASK 01–TASK 11)
- TASK 01 (ADMIN/STAFF): PASS
- TASK 02 (Financials): PASS
- TASK 03 (Brewability `READY + LOW_CAPACITY`): PASS
- TASK 04 (Physical vs Active inventory alerts): PASS
- TASK 05 (14d grouped bar chart -> full-period bucketing): PASS
- TASK 06 (Overview API): PASS
- TASK 07 (Revenue drop false-positive guard): PASS
- TASK 08 (Filters & VN timezone): PASS
- TASK 09 (Packaged stock query): PASS
- TASK 10 (Cache & request lifecycle): PASS
- TASK 11 (Final dead-code & gate check): PARTIAL (`tsc`, `eslint`, `test:manifest:check`, `git diff --check` PASS; `turbo` `npm run verify` & runtime `npm run test` / UI not run in sandbox).

---

# Admin Members Audit Progress

Target: `/admin/users`
Log: `docs/final-audit/02_ADMIN_MEMBERS.md`
Started: 2026-12-17T13:05:13+07:00

| ID | Vấn đề | Quyết định | Trạng thái | Tóm tắt |
|---|---|---|---|---|
| USR-B01 | Validation số điện thoại | FIX | PARTIAL | Thêm `phoneSchema` (`"" -> null`, `/^\+?[0-9]{10,15}$/`) ở `user.validator.ts` và validate client-side ở `AdminUsersPage.tsx`. |
| USR-B02 | Trùng lặp `isActive` và `is_active` | FIX | PASS | Chuẩn hóa `AdminUsersPage.tsx` chỉ đọc/gửi `isActive`. |
| USR-B03 | Role và giá trị mặc định | FIX | PASS | Đổi default `createUserSchema.role` từ `STAFF` → `CUSTOMER`, bỏ `"USER"` khỏi `AdminUsersPage.tsx`. |
| USR-B04 | Xóa tài khoản | FIX | PARTIAL | Chặn tự xóa, chặn xóa ADMIN cuối cùng, bắt `P2003` -> `HttpError(409)`. |
| USR-B05 | Thay đổi quyền và trạng thái | FIX | PARTIAL | Chặn tự hạ quyền/tự khóa và chặn hạ quyền/khóa ADMIN cuối cùng đang hoạt động. |
| USR-B06 | Cấu trúc `select` lặp lại | MERGE | PASS | Hợp nhất thành `userPublicSelect` trong `user.service.ts`. |
| USR-B07 | `GET` sau `POST`/`PUT` | KEEP | PASS | Giữ `await fetchUsers()` để đồng bộ DB và thứ tự hiển thị. |
| USR-B08 | `GET /users/:id` | KEEP | PASS | Giữ endpoint REST chuẩn theo ràng buộc không xóa chỉ vì UI chưa gọi. |
| USR-B09 | Xử lý lỗi | FIX | PARTIAL | Bỏ `try/catch` ở `user.controller.ts`, dùng `HttpError` ở `user.service.ts`, hiện `friendlyMessage` ở `AdminUsersPage.tsx`. |
| USR-B10 | Tìm kiếm và phân trang | KEEP | PASS | Giữ lọc và phân trang client-side (`DataTable pageSize={6}`). |
| USR-B11 | Response fallback | REMOVE | PASS | Thay fallback `?? response.data` bằng `unwrapApiList`/`unwrapApiField` trong `users.api.ts`. |
| USR-B12 | Tên chỉ chứa khoảng trắng | FIX | PASS | Thêm `.trim().min(1).max(100)` ở validator và trim ở `AdminUsersPage.tsx`. |
| USR-B13 | Cập nhật mật khẩu qua PUT | KEEP | PASS | Giữ trách nhiệm reset mật khẩu qua PUT, bổ sung `.trim().min(6).max(64)`. |
| USR-B14 | Trạng thái lỗi và danh sách rỗng | FIX | PARTIAL | Tách nhánh `error ? ... : users.length === 0 ? ... : <DataTable />`, reset `error` trước `fetchUsers`. |
| USR-B15 | Response DELETE | REMOVE | PASS | `deleteUser` chỉ `select: { id: true }`, controller trả `data: null`. |
| USR-B16 | Thứ tự danh sách | FIX | PARTIAL | Thêm `orderBy: [{ createdAt: 'desc' }, { id: 'asc' }]` trong `getUsers()`. |

Verification: `check-types` (api + web: 0 errors), `lint` (api + web: 0 errors), `node --test apps/api/tests/auth-registration.test.cjs apps/web/tests/auth-ui.test.cjs` (27/27 pass), `git diff --check` (0 errors). `npm run test:mock` blocked by sandbox `EPERM` writing to `D:\KLTN\cafe-project-artifacts\...`. Live DB/browser E2E not run in sandbox.
