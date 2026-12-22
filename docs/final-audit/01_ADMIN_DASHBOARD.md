# Audit Log — `/admin/dashboard`

---

## STEP 01 — Complete Source Mapping

### Step ID and Timestamp
- Step: STEP 01
- Timestamp: 2026-12-17T04:40:00+07:00

### Objective
Identify every file, function, component, endpoint, query, and dependency related to `/admin/dashboard`, map end-to-end data flows, and classify every file.

### Git Baseline
- Commit: `08ec271`
- Working tree: clean (`git status --short` empty)
- Regression manifest: `115` suites, `1000` expected tests (`npm run test:manifest:check` exited 0)

### Files and Symbols Inspected
**Backend (`apps/api/src/modules/dashboard/`, 12 files):**
1. `dashboard.route.ts` (45 lines) — Express router mounted at `/api/dashboard` in `apps/api/src/index.ts:81`.
2. `dashboard.controller.ts` (164 lines) — HTTP handlers (`getStaffSummary`, legacy `getSummary`/`getRevenue`/`getProfit`/`getProductMargins`/`getIngredientUsage`/`getLowStock`/`getRecentActivity`, and `getAnalyticsOverview`/`getAnalyticsFinance`/`getAnalyticsProducts`/`getAnalyticsInventory`/`getAnalyticsTrends`/`getAnalyticsInsights`).
3. `dashboard.validator.ts` (167 lines) — Zod query validation (`parseDashboardAnalyticsQuery`, `parseLegacyDaysQuery`) and VN timezone helpers (`vnDayStartUtc`, `startOfTodayVnUtc`, `enumerateVnDays`, `formatVnBusinessDay`).
4. `dashboard.service.ts` (731 lines) — Service orchestration for staff summary, legacy endpoints, and 6 analytics endpoints.
5. `dashboard.repository.ts` (448 lines) — Prisma queries (`findOrdersInRange`, `findAllCompletedOrdersForLegacySummary`, `countOrdersByStatus`, `findRecentOrders`, `findCatalogProducts`, `findIngredientsWithBatches`, `findInventoryTransactionsInRange`, `countPurchaseRequestsByStatus`, `countSuppliers`, `findAiMetrics`, `findRecentActivities`).
6. `dashboard.types.ts` (503 lines) — Backend response & domain types.
7. `analytics/financial.analytics.ts` (532 lines) — Financial KPI, order eligibility, daily financial series, revenue composition, period comparisons.
8. `analytics/product.analytics.ts` (322 lines) — Product ranking, ABC classification, catalog summary.
9. `analytics/inventory.analytics.ts` (465 lines) — Packaged stock, ingredient batches, prepared product brewability, inventory summary.
10. `analytics/trend.analytics.ts` (375 lines) — Daily trends with moving averages, ingredient consumption trends, forecasts.
11. `analytics/data-quality.analytics.ts` (235 lines) — Anomaly detection (`detectDashboardAnomalies`).
12. `analytics/business-insight.analytics.ts` (263 lines) — Rule-based insights (`buildBusinessInsights`).

**Frontend (`apps/web/src/`, 15 files):**
1. `pages/admin/AdminDashboardPage.tsx` (219 lines) — Page entry, `StaffOperationalDashboard` + ADMIN tab shell.
2. `api/dashboard.api.ts` (205 lines) — `dashboardApi` client methods.
3. `features/dashboard/hooks/useDashboardAnalytics.ts` (579 lines) — `useStaffDashboard`, `useDashboardAnalytics`, in-memory cache (`analyticsCache`).
4. `features/dashboard/dashboard.types.ts` (509 lines) — Frontend types mirroring backend responses.
5. `features/dashboard/dashboard.css` (300 lines) — Dark Espresso dashboard styles.
6. `features/dashboard/tabs/OverviewTab.tsx` (149 lines) — Overview tab UI.
7. `features/dashboard/tabs/BusinessAnalyticsTab.tsx` (773 lines) — Business Analytics tab UI.
8. `features/dashboard/tabs/InventoryAnalyticsTab.tsx` (818 lines) — Inventory Analytics tab UI.
9. `features/dashboard/components/DashboardHeader.tsx` (41 lines)
10. `features/dashboard/components/DashboardFilters.tsx` (117 lines)
11. `features/dashboard/components/DashboardKpiCards.tsx` (118 lines)
12. `features/dashboard/components/RevenueTrendChart.tsx` (563 lines)
13. `features/dashboard/components/ProductAbcChart.tsx` (173 lines)
14. `features/dashboard/components/InventoryRiskPanel.tsx` (109 lines)
15. `features/dashboard/components/BusinessInsights.tsx` (161 lines)

### Actual Data Flow
- **STAFF**: `AdminDashboardPage` (`isStaff`) → `StaffOperationalDashboard` → `useStaffDashboard` → `dashboardApi.getStaffStats` → `GET /api/dashboard/staff-summary` (`authenticate`, `requireRole(['ADMIN', 'STAFF'])`) → `dashboardController.getStaffSummary` → `dashboardService.getStaffSummary` → `dashboardRepository` (`countOrdersByStatus`, `findCatalogProducts`, `countPurchaseRequestsByStatus`) → Prisma.
- **ADMIN**: `AdminDashboardPage` → `useDashboardAnalytics(activeTab, filters, !isStaff, userScope)` → `dashboardApi.getAnalytics{Overview,Finance,Products,Inventory,Trends,Insights}` → `GET /api/dashboard/analytics/{overview,finance,products,inventory,trends,insights}` (`authenticate`, `requireRole(['ADMIN'])`) → `dashboardController` → `dashboardValidator.parseDashboardAnalyticsQuery` → `dashboardService` → `dashboardRepository` + `analytics/*` → Prisma.

### Confirmed Findings (Initial Mapping)
1. **Unused legacy API client methods & endpoints (MEDIUM)**: `dashboardApi.getStats`, `getProfit`, `getProductMargins`, `getIngredientUsage` in `apps/web/src/api/dashboard.api.ts:91-137` have **0 callers** in `apps/web/src/`.
2. **Unused payload fields in `getAnalyticsOverview` (MEDIUM)**: `recentOrders` (plus `findRecentOrders(6)` DB query), `financialBreakdown`, `revenueComposition`, and `kpis.{cogs,aov,soldQuantity}` are computed and returned by `dashboard.service.ts:608,667-727`, while `OverviewTab.tsx` only reads `kpis.{recognizedRevenue,grossProfit,grossMarginPercent,completedOrders,totalOrders}`, `dailyTrend`, `topProducts`, `operationsSnapshot`, and `highlightedInsights`.

### File Cleanup Classification (Initial Baseline)
All 27 files classified pending deep per-step audit:
- `KEEP` (pending per-step verification): All 27 files currently active or mounted; legacy endpoints/methods to be evaluated in STEP 08 & STEP 10.
- `PROTECTED` external references: `apps/api/src/index.ts:81`, `apps/web/src/routes/AppRoutes.tsx:140-141`, `apps/web/src/routes/AdminOnlyRoute.tsx:32`, `apps/web/src/components/admin/Sidebar.tsx:33,125`.

### Verification
- `npm run test:manifest:check` → PASS (`Working tree: 115 suites, 1000 expected tests`).

### Status
PASS


---

## STEP 02 — Authorization and Role Separation

### Step ID and Timestamp
- Step: STEP 02
- Timestamp: 2026-12-17T04:46:00+07:00

### Objective
Audit ADMIN and STAFF Dashboard behavior, backend authorization independence, cache role isolation, and `StaffOperationalDashboard` (`pendingReceivePRsCount` + `/admin/purchase-requests`).

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/dashboard.route.ts:21-43` (`adminOnly`, `canView`)
- `apps/api/src/modules/dashboard/dashboard.service.ts:45-84` (`getStaffSummary`)
- `apps/api/src/modules/dashboard/dashboard.repository.ts:301-320` (`countPurchaseRequestsByStatus`)
- `apps/api/src/modules/purchase/purchase.route.ts:30,56,84,90,110,156,161`
- `apps/api/src/modules/purchase/purchase-order.service.ts:519-527` (`purchaseOrderService.list`)
- `apps/web/src/pages/admin/AdminDashboardPage.tsx:45-150` (`StaffOperationalDashboard`, `AdminDashboardPage`)
- `apps/web/src/pages/admin/AdminPurchaseRequestsPage.tsx:37-50,118-134`
- `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:73-80` (`clearOtherScopesFromCache`)
- `apps/web/src/routes/AdminOnlyRoute.tsx:12-36`

### Actual Business Rules & Authorization
- Backend `dashboard.route.ts`: `/staff-summary` requires `['ADMIN', 'STAFF']` (`canView`); all `/analytics/*` and legacy endpoints require `['ADMIN']` (`adminOnly`).
- Purchasing routes (`purchase.route.ts`): `GET /api/purchase-requests` (`requests` tab) is `adminOnly`, while `GET /api/purchase-requests/orders` (`?tab=orders`), `/:id/receipt-context`, `/:id/receipts`, and `/:id/discrepancies` are `canView` (`['ADMIN', 'STAFF']`).
- `purchaseOrderService.list(STAFF)` returns operational-only POs in `['CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'COMPLETED']` without supplier/price/invoice data.
- `AdminDashboardPage` scopes `analyticsCache` by `userScope = "${user.id}:${user.role}"` and calls `clearOtherScopesFromCache(userScope)`.

### Confirmed Findings
1. **HIGH — STAFF Dashboard card navigated to an ADMIN-only endpoint & queried legacy `PurchaseRequest.SENT`**:
   - Root cause: `StaffOperationalDashboard` (`AdminDashboardPage.tsx:72-82`) showed `"PR chờ nhận hàng"` with `path: "/admin/purchase-requests"`, which defaults to `tab === 'requests'` (`AdminPurchaseRequestsPage.tsx:39`) and calls `GET /api/purchase-requests` (`adminOnly`, 403 for STAFF). Meanwhile `dashboard.service.ts:81` counted `prCounts.SENT` instead of POs awaiting receipt (`CONFIRMED`, `PARTIALLY_RECEIVED`) that STAFF can actually view and receive on `/admin/purchase-requests?tab=orders`.

### Implementation
- **Selected approach**: Option B (simplify/fix in place, zero new files).
- Added `countPurchaseOrdersAwaitingReceipt()` in `apps/api/src/modules/dashboard/dashboard.repository.ts` counting `PurchaseOrder` in `['CONFIRMED', 'PARTIALLY_RECEIVED']`.
- Updated `dashboardService.getStaffSummary()` in `apps/api/src/modules/dashboard/dashboard.service.ts` to use `countPurchaseOrdersAwaitingReceipt()`.
- Updated `StaffOperationalDashboard` in `apps/web/src/pages/admin/AdminDashboardPage.tsx` to display `"Đơn mua chờ nhận hàng"` and navigate to `"/admin/purchase-requests?tab=orders"`.

### Verification
- Static check of `dashboard.route.ts` and `AdminDashboardPage.tsx` confirms STAFF never calls `/analytics/*` or `GET /api/purchase-requests`.

### Status
PASS


---

## STEP 03 — Dashboard Filters and Navigation

### Step ID and Timestamp
- Step: STEP 03
- Timestamp: 2026-12-17T04:50:00+07:00

### Objective
Audit Overview / Business Analytics / Inventory Analytics tabs, presets (`today`, `7d`, `14d`, `30d`, `90d`), custom ranges, VN business timezone (`Asia/Ho_Chi_Minh`), previous-period comparisons, refresh behavior, and race-condition guards.

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/dashboard.validator.ts:6-167` (`parseDashboardAnalyticsQuery`, `vnDayStartUtc`, `startOfTodayVnUtc`, `enumerateVnDays`)
- `apps/web/src/features/dashboard/components/DashboardFilters.tsx:1-117`
- `apps/web/src/features/dashboard/components/DashboardHeader.tsx:1-41`
- `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:42-49,176-309`
- `apps/web/src/pages/admin/AdminDashboardPage.tsx:24-43,135-219`

### Actual Business Rules
- Backend `parseDashboardAnalyticsQuery` is authoritative for `[startUtc, endUtc)` and equivalent `[previousStartUtc, previousEndUtc)` in `Asia/Ho_Chi_Minh` (`+07:00`).
- `today` = 1 day, `7d` = 7 days, `14d` = 14 days, `30d` = 30 days, `90d` = 90 days; custom max 365 days (`from <= to`).
- `useDashboardAnalytics` uses per-section `AbortController`, `reqIdRef`, and `filterKey` clearing so rapid filter changes never display stale responses.

### Confirmed Findings
1. **MEDIUM — Preset + custom date conflict in `dashboard.validator.ts:94`**:
   - Root cause: `if (rawPeriod === 'custom' || (from && to))` allowed a request with `period=7d&from=...&to=...` to silently override `period=7d` as `custom`, and ignored partial `from`/`to` when `rawPeriod` was a preset.
2. **LOW — Duplicated VN date formatter in `AdminDashboardPage.tsx:24-43`**:
   - Root cause: `getTodayVnInputDate` and `getPastVnInputDate` duplicated `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" })` already present in `useDashboardAnalytics.ts:42`.

### Implementation
- **Selected approach**: Option B & C (fix validator in place; reuse `getVnBusinessDate` from `useDashboardAnalytics.ts`).
- `apps/api/src/modules/dashboard/dashboard.validator.ts:94-98`: explicitly throw `400` if `rawPeriod && rawPeriod !== 'custom' && (from || to)`, and only enter custom mode for `rawPeriod === 'custom' || (!rawPeriod && (from || to))`.
- `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:42`: exported `getVnBusinessDate(date = new Date())`.
- `apps/web/src/pages/admin/AdminDashboardPage.tsx`: removed `getTodayVnInputDate` and `getPastVnInputDate` (-21 lines) and reused `getVnBusinessDate`.

### Verification
- Inspected `buildAnalyticsParams` (`dashboard.api.ts:75-87`): only sends `from`/`to` when `period === "custom"`.

### Status
PASS


---

## STEP 04 — Financial KPI Correctness

### Step ID and Timestamp
- Step: STEP 04
- Timestamp: 2026-12-17T04:53:00+07:00

### Objective
Audit recognized revenue, shipping separation, adjustments, historical COGS, gross profit, gross margin, order counts, and period comparisons.

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:25-532` (`isOrderEligibleForRevenue`, `isSaleOrderItem`, `hasConfirmedCostSnapshot`, `computeOrderItemRevenue`, `compareMetric`, `computeFinancialPeriodSummary`, `buildDailyFinancialSeries`, `buildFinanceAnalytics`)

### Actual Business Rules
- Eligible orders: `status === 'COMPLETED'`, `paymentStatus !== 'REFUNDED'`, and no `TransactionStatus.REFUNDED` payment.
- Recognized product revenue: sum of `computeOrderItemRevenue(item)` (`price * quantity + sum(toppings)`) for `attemptType === 'SALE'`, `replacedAt === null`, `consumptionStatus !== 'VOIDED'`. Shipping fee (`shippingFee`) is tracked separately.
- Historical COGS: uses `item.totalCost` only when `consumptionStatus === 'COMMITTED' && committedAt !== null`; includes `REMAKE` items' committed cost without duplicating sales revenue; never falls back to current `product.costPrice`. Missing snapshots are flagged in `costQualityAlerts`.
- Gross profit = `recognizedRevenue - cogs`.
- Gross margin = `grossProfit / recognizedRevenue * 100` when `recognizedRevenue > 0`, otherwise `null` (`NO_TRANSACTIONS`).
- Current and previous periods both use `computeFinancialPeriodSummary`.

### Confirmed Findings
- Core financial formulas and accounting rules in `financial.analytics.ts` are accurate and consistent. (Unused response fields in `getAnalyticsOverview` and `FinanceAnalyticsResponse` are tracked for full-chain cleanup in STEP 08 & STEP 10 after inspecting `BusinessAnalyticsTab.tsx`).

### Status
PASS


---

## STEP 05 — Revenue Trends and Product Analytics

### Step ID and Timestamp
- Step: STEP 05
- Timestamp: 2026-12-17T04:58:00+07:00

### Objective
Audit revenue & gross profit trend charts, product ranking, ABC Pareto analysis, revenue composition, and Business Analytics tab.

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/analytics/product.analytics.ts:20-322` (`buildProductAnalytics`, `classifyProductType`)
- `apps/api/src/modules/dashboard/analytics/trend.analytics.ts:29-375` (`computeDailyTrendsWithMovingAverages`, `readReadOnlyDemandForecasts`, `buildTrendAnalytics`)
- `apps/web/src/features/dashboard/components/ProductAbcChart.tsx:1-173`
- `apps/web/src/features/dashboard/components/RevenueTrendChart.tsx:26-400` (`RevenueTrendChart`, `DailyFinanceGroupedBarChart`, `RevenueCompositionDonut`, `ActualVsForecastChart`)
- `apps/web/src/features/dashboard/tabs/BusinessAnalyticsTab.tsx:1-160`

### Actual Business Rules
- `product.analytics.ts` & `trend.analytics.ts` both reuse `isOrderEligibleForRevenue`, `isSaleOrderItem`, `computeOrderItemRevenue`, and `hasConfirmedCostSnapshot` from `financial.analytics.ts`.
- Product classification: `requiresRecipe === false` → `PACKAGED`; `true` → `PREPARED`; `null` → `UNCLASSIFIED`.
- ABC Pareto: sorted descending by `recognizedRevenue` (tie-breaker `soldQty`), cumulative share `< 80%` → `A`, `< 95%` → `B`, remainder → `C`.
- All 4 exported chart components in `RevenueTrendChart.tsx` have active consumers.

### Confirmed Findings
1. **LOW — Empty-transaction periods rendered flat 0-line SVG charts**:
   - Root cause: `buildDailyFinancialSeries` and `computeDailyTrendsWithMovingAverages` always emit `period.days` buckets (with `hasTransactions: false`), so `data.length === 0` in `RevenueTrendChart` (`RevenueTrendChart.tsx:32`) and `display.length === 0` in `DailyFinanceGroupedBarChart` (`RevenueTrendChart.tsx:254`) never triggered the empty-state message when a period had zero transactions.

### Implementation
- **Selected approach**: Option B (fix empty-state check in place).
- Updated `RevenueTrendChart.tsx:32` and `RevenueTrendChart.tsx:254` to check `data.every((d) => !d.hasTransactions)` / `display.every((d) => !d.hasTransactions)`.

### Status
PASS


---

## STEP 06 — Inventory and Service Availability

### Step ID and Timestamp
- Step: STEP 06
- Timestamp: 2026-12-17T05:02:00+07:00

### Objective
Audit packaged stock, prepared brewability, ingredient stock/batches, authoritative definitions (`packagedStockBalance`, `assessLotEvidence`), and the displayed `3/26` ratio.

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:27-465` (`computeDaysOfCover`, `buildInventoryAnalytics`)
- `packages/database/src/inventory-alert.ts:17-25` (`packagedStockBalance`)
- `apps/api/src/modules/agent/ingredient-demand-risk.ts:192-230` (`assessLotEvidence`)
- `apps/web/src/features/dashboard/components/InventoryRiskPanel.tsx:10-109`
- `apps/api/src/modules/dashboard/dashboard.service.ts:713-723`

### Actual Business Rules
- Packaged products (`requiresRecipe === false`) reuse `packagedStockBalance(inv, snapshotAt)` for FEFO eligibility, expiration, and reservation checks.
- Prepared products (`requiresRecipe === true`) compute `maxServings = floor(available / reqPerServing)` across mandatory active recipe ingredients using `assessLotEvidence`.
- Ingredients reuse `assessLotEvidence(ing.batches, snapshotAt)` and `inventoryExpiryCutoff(snapshotAt)`.

### Confirmed Findings
1. **MEDIUM — Inactive products/ingredients included in `inventory.analytics.ts` risk summaries**:
   - Root cause: `summary.packaged`, `summary.prepared`, and `summary.ingredients` in `inventory.analytics.ts:432-460` counted inactive items in `lowStock`, `outOfStock`, `unavailable`, `nearExpiry`, whereas `getStaffSummary`, `getSummary`, `getLowStock`, and `business-insight.analytics.ts` all exclude inactive items.
2. **MEDIUM — `3/26` (`activeProducts / totalProducts`) placed inside `"Khả năng pha chế"` card**:
   - Root cause: `InventoryRiskPanel.tsx:34` rendered `activeProducts/totalProducts` (catalog-wide selling ratio across all packaged+prepared products) inside the `"Khả năng pha chế"` card, making it look like only 3 of 26 drinks were brewable.

### Implementation
- **Selected approach**: Option B (fix in place, zero new files).
- `inventory.analytics.ts`: filtered `activePackaged`, `activePrepared`, `activeIngredients` for `summary` risk counts while keeping `total` and `active` counts accurate.
- `dashboard.types.ts` (backend + frontend) & `dashboard.service.ts`: added `preparedReady` and `preparedActive` to `operationsSnapshot`.
- `InventoryRiskPanel.tsx`: `"Khả năng pha chế"` now shows `"Món sẵn sàng pha"` (`preparedReady/preparedActive`), and moved `"Sản phẩm đang bán trong danh mục: activeProducts/totalProducts"` to the panel subtitle.

### Status
PASS


---

## STEP 07 — Business Insights and Anomaly Detection

### Step ID and Timestamp
- Step: STEP 07
- Timestamp: 2026-12-17T05:05:00+07:00

### Objective
Audit `BusinessInsights`, anomaly detection, warning severity, evidence presentation, and remove insights that merely repeat existing KPIs.

### Files and Symbols Inspected
- `apps/api/src/modules/dashboard/analytics/business-insight.analytics.ts:13-263` (`buildBusinessInsights`)
- `apps/api/src/modules/dashboard/analytics/data-quality.analytics.ts:11-235` (`detectDashboardAnomalies`)
- `apps/web/src/features/dashboard/components/BusinessInsights.tsx:33-161`

### Actual Business Rules
- All insights & anomalies are deterministic rule-based checks with explicit `formulaOrCondition`, `dataSource`, `threshold`, and `limitation` (no LLM/AI claims).

### Confirmed Findings
1. **LOW — Non-actionable insights repeating KPIs/limitations**:
   - `insight-shipping-separation` (`business-insight.analytics.ts:49-68`) always emitted `INFO` repeating `recognizedRevenue` / `shippingRevenue` already in KPIs and `metadata.dataQuality.limitations`.
   - `insight-period-revenue-comparison` (`business-insight.analytics.ts:153-175`) emitted `INFO` for normal period growth, duplicating the comparison badge on KPI cards.

### Implementation
- **Selected approach**: Option D (remove unnecessary insight generation in `business-insight.analytics.ts`).
- Removed `insight-shipping-separation`.
- Restricted `insight-period-revenue-comparison` to actionable contraction (`growthPercent <= -25`, `WARNING`).

### Status
PASS


---

## STEP 08 — API, Database, and Performance Optimization

### Step ID and Timestamp
- Step: STEP 08
- Timestamp: 2026-12-17T05:10:00+07:00

### Objective
Eliminate duplicate DB queries, unused API response fields, and unnecessary joins across Dashboard endpoints.

### Confirmed Findings
1. **MEDIUM — Unused `recentOrders`, `financialBreakdown`, `revenueComposition`, `pendingPurchaseRequests`, `kpis.{cogs,aov,soldQuantity}` in `getAnalyticsOverview`**:
   - Root cause: `dashboard.service.ts:591-727` queried `findRecentOrders(6)` and `countPurchaseRequestsByStatus()` and serialized unused sections that have 0 consumers in `OverviewTab.tsx` or anywhere in `apps/web/src/`.
2. **MEDIUM — Over-fetching in `getStaffSummary()` and `getLowStock()`**:
   - Root cause: Both called `findCatalogProducts()`, joining `Category`, `Recipe`, and `RecipeIngredient` for all products when only active packaged products (`requiresRecipe = false`) with `inventory` + `batches` were needed.

### Implementation
- **Selected approach**: Option D & B (remove unused queries/fields; add scoped `findPackagedProductsForStock()` in `dashboard.repository.ts`).
- `dashboard.repository.ts`: removed `findRecentOrders` (-35 lines); added `findPackagedProductsForStock()`.
- `dashboard.service.ts`: `getAnalyticsOverview` reduced from 7 to 5 parallel Prisma queries and payload trimmed to consumed fields; `getStaffSummary` and `getLowStock` switched to `findPackagedProductsForStock()`.
- `dashboard.types.ts` (backend + frontend): removed unused `OverviewAnalyticsResponse` fields.

### Status
PASS


---

## STEP 09 — Cache and Request Lifecycle

### Step ID and Timestamp
- Step: STEP 09
- Timestamp: 2026-12-17T05:13:00+07:00

### Objective
Audit `useDashboardAnalytics.ts` cache keys, role/user isolation, refresh invalidation, tab switching, and abort/race-condition guards.

### Confirmed Findings & Implementation
- `analyticsCache` (in-memory only, 60s TTL, max 60 entries) keys by `${user.id}:${user.role}|${section}|${periodPart}` (+ `productType` for `products`), and clears other scopes via `clearOtherScopesFromCache`.
- Added `analyticsCache.clear()` inside `refreshCurrentTab` (`useDashboardAnalytics.ts:536`) so manual refresh invalidates cached data across all tabs, not just the active tab.

### Status
PASS

---

## STEP 10 — Mandatory Clean Code and File Removal

### Step ID and Timestamp
- Step: STEP 10
- Timestamp: 2026-12-17T05:14:00+07:00

### Objective
Verify every Dashboard file, export, method, type, and query has an active consumer and remove verified dead code.

### Confirmed Findings & Implementation
- **Removed dead frontend API methods & types** (`apps/web/src/api/dashboard.api.ts`): `getStats`, `getProfit`, `getProductMargins`, `getIngredientUsage`, `DailyProfitPoint`, `ProductMarginStat`, `IngredientUsageStat`, `DashboardSummary` (0 callers in `apps/web/src/`). Replaced with minimal `StaffSummaryPayload`.
- **File Necessity Gate**: All 27 existing Dashboard files (12 backend, 15 frontend) have verified active runtime consumers and unique responsibilities; `0` new source files created.

### Status
PASS


---

## STEP 11 — UI and UX Cleanup

### Step ID and Timestamp
- Step: STEP 11
- Timestamp: 2026-12-17T05:16:00+07:00

### Objective
Ensure consistent Vietnamese terminology, accurate KPI/card labels, clean empty chart states, and preserve the Dark Espresso design system.

### Confirmed Findings & Implementation
- `apps/web/src/features/dashboard/components/DashboardHeader.tsx:24`: updated STAFF subtitle from `"phiếu nhập chờ nhận"` to `"đơn mua chờ nhận"` to match the fixed PO-awaiting-receipt card.
- `apps/web/src/features/dashboard/components/InventoryRiskPanel.tsx:33-34,58`: clarified `"Món sẵn sàng pha"` (`preparedReady/preparedActive`) vs catalog `"Sản phẩm đang bán trong danh mục: activeProducts/totalProducts"`.
- `apps/web/src/features/dashboard/components/RevenueTrendChart.tsx:32,254`: empty-transaction periods now show the empty-state message instead of flat zero-line charts.

### Status
PASS


---

## STEP 12 — Verification and Regression Safety

### Step ID and Timestamp
- Step: STEP 12
- Timestamp: 2026-12-17T05:20:00+07:00

### Verification Commands & Actual Outputs
- `npx tsc -p apps/api/tsconfig.json --noEmit` → exit 0 (0 errors)
- `npx tsc -p apps/web/tsconfig.app.json --noEmit` → exit 0 (0 errors)
- `npm run lint -w apps/api` → exit 0 (0 errors, 66 pre-existing `turbo/no-undeclared-env-vars` warnings)
- `npm run lint -w apps/web` → exit 0 (0 errors, 0 warnings)
- `npm run test:manifest:check` → exit 0 (`Working tree: 115 suites, 1000 expected tests`)
- `git diff --check` → exit 0
- `npm run verify` → exit 1 (`turbo 2.9.14` I/O error reading `C:\Users\ACERDUY\AppData\Roaming\turborepo\auth.json` in sandbox)

### Zero-New-Files Gate
- `NEW_SOURCE_FILES`: `0` (only `docs/final-audit/00_AUDIT_PROGRESS.md` and `docs/final-audit/01_ADMIN_DASHBOARD.md` created)
- `NEW_DEPENDENCIES`: `0`
- `NEW_API_ENDPOINTS`: `0`
- `NEW_TEST_FILES`: `0`
- `NEW_MIGRATIONS`: `0`
- `UNAUTHORIZED_SCOPE_CHANGES`: `0`

### Remaining Blockers
- `turbo` (`npm run verify`) requires access to `C:\Users\ACERDUY\AppData\Roaming\turborepo\auth.json` outside the sandbox.
- Full runtime regression (`npm run test`) and live `/admin/dashboard` UI acceptance were not executed in this sandbox session.

### Status
PARTIAL


---

# FINAL DASHBOARD REVIEW & CORRECTION (TASK 01 – TASK 11)

## TASK 01 — Kiểm tra phân quyền ADMIN và STAFF
- **Vấn đề ban đầu**: Xác minh thay đổi chuyển thẻ STAFF từ PR sang PO chờ nhận hàng và đường dẫn `/admin/purchase-requests?tab=orders`.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/purchase/purchase.route.ts:30,56,84,90`, `apps/api/src/modules/purchase/purchase-order.service.ts:519-527`, `apps/api/src/modules/dashboard/dashboard.route.ts:26-43`, `apps/api/src/modules/dashboard/dashboard.service.ts:45-81`, `apps/web/src/pages/admin/AdminDashboardPage.tsx:52-63`.
- **Nguyên nhân gốc**: Không có lỗi; `STAFF` có quyền `canView` đối với `purchaseOrderRoutes` (`/`, `/:id/receipt-context`, `/:id/receipts`, `/:id/discrepancies`) và `purchaseOrderService.list(STAFF)` chỉ trả `{ id, code, status, createdAt }`.
- **Phương án được chọn**: A (Giữ implementation hiện tại).
- **Trạng thái**: PASS

## TASK 02 — Kiểm tra tính chính xác tài chính
- **Vấn đề ban đầu**: Xác minh điều kiện đơn hàng, giá vốn lịch sử, `CONSUME`/`WASTE`/`ORDER`, và margin khi doanh thu = 0.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/analytics/financial.analytics.ts:25-315`.
- **Nguyên nhân gốc**: Không có lỗi; `computeFinancialPeriodSummary` chỉ lọc `WASTE` cho `wasteCost`, tính `cogs` từ `OrderItem.totalCost` (`COMMITTED`), tính `REMAKE` vào COGS mà không lặp doanh thu, và trả `grossMarginPercent = null` khi `recognizedRevenue === 0`.
- **Phương án được chọn**: A (Giữ implementation hiện tại).
- **Trạng thái**: PASS

## TASK 03 — Sửa chỉ số khả năng pha chế
- **Vấn đề ban đầu**: Chỉ số `"Món sẵn sàng pha"` chỉ đếm `READY` mà bỏ qua `LOW_CAPACITY` (vẫn pha được 1–10 ly).
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:348-352`, `apps/api/src/modules/dashboard/dashboard.service.ts:682-685`, `apps/web/src/features/dashboard/components/InventoryRiskPanel.tsx:34`.
- **Nguyên nhân gốc**: `dashboard.service.ts` gán `preparedReady: inventory.summary.prepared.ready` thay vì `ready + lowCapacity`.
- **Phương án được chọn**: B/C (Tái sử dụng kết quả backend, cộng `ready + lowCapacity` trong `dashboard.service.ts` và đổi nhãn thành `"Món có thể pha"` trong `InventoryRiskPanel.tsx`).
- **File đã sửa**: `apps/api/src/modules/dashboard/dashboard.service.ts`, `apps/web/src/features/dashboard/components/InventoryRiskPanel.tsx`.
- **Trạng thái**: PASS

## TASK 04 — Sửa phạm vi cảnh báo tồn kho
- **Vấn đề ban đầu**: `nearExpiry`, `expiredLotsPresent`, `integrityWarnings` dùng bộ lọc `isActive`, làm sót rủi ro tồn kho vật lý trên mặt hàng ngừng bán.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts:436-462`.
- **Nguyên nhân gốc**: Áp dụng cùng bộ lọc `isActive` cho cả cảnh báo phục vụ kinh doanh (`lowStock`, `outOfStock`, `prepared.*`) và cảnh báo quản lý tồn kho vật lý (`nearExpiry`, `expiredLotsPresent`, `integrityWarnings`).
- **Phương án được chọn**: C (Phân tách `active*` cho cảnh báo phục vụ/nhập hàng và toàn bộ `packagedItems`/`ingredientItems` cho rủi ro vật lý).
- **File đã sửa**: `apps/api/src/modules/dashboard/analytics/inventory.analytics.ts`.
- **Trạng thái**: PASS

## TASK 05 — Kiểm tra biểu đồ bị giới hạn 14 ngày
- **Vấn đề ban đầu**: `DailyFinanceGroupedBarChart` cắt `data.slice(-14)` dù người dùng chọn kỳ 30 hoặc 90 ngày.
- **Bằng chứng mã nguồn**: `apps/web/src/features/dashboard/components/RevenueTrendChart.tsx:253`, `apps/web/src/features/dashboard/tabs/BusinessAnalyticsTab.tsx:221-224`.
- **Nguyên nhân gốc**: Giới hạn cố định 14 phần tử cuối thay vì nhóm dữ liệu theo độ dài kỳ báo cáo.
- **Phương án được chọn**: C (Khi `data.length > 14`, tự động nhóm `ceil(data.length / 14)` ngày/cột, cộng dồn `recognizedRevenue`, `cogs`, `grossProfit` để bảo toàn 100% số liệu kỳ chọn).
- **File đã sửa**: `apps/web/src/features/dashboard/components/RevenueTrendChart.tsx`.
- **Trạng thái**: PASS

## TASK 06 — Kiểm tra Overview API sau khi tinh gọn
- **Vấn đề ban đầu**: Xác minh các trường đã xóa khỏi `OverviewAnalyticsResponse` không gây thiếu dữ liệu hay fallback `0`.
- **Bằng chứng mã nguồn**: `apps/web/src/features/dashboard/tabs/OverviewTab.tsx:44-147`, `apps/api/src/modules/dashboard/dashboard.types.ts:456-479`.
- **Nguyên nhân gốc**: Không có lỗi; mọi trường `OverviewTab` sử dụng đều có mặt và khớp kiểu dữ liệu.
- **Phương án được chọn**: A (Giữ implementation hiện tại).
- **Trạng thái**: PASS

## TASK 07 — Kiểm tra cảnh báo doanh thu giảm
- **Vấn đề ban đầu**: Cảnh báo `SHARP_REVENUE_DROP` (`<= -25%`) có thể báo sai khi chọn kỳ `today` (chưa hết ngày) hoặc kỳ trước có quá ít đơn.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/analytics/data-quality.analytics.ts:146-163`, `apps/api/src/modules/dashboard/analytics/business-insight.analytics.ts:130-154`.
- **Nguyên nhân gốc**: Thiếu điều kiện tối thiểu về độ dài kỳ (`days >= 3`) và số đơn kỳ trước (`completedOrders.previous >= 3`).
- **Phương án được chọn**: C (Bổ sung điều kiện `period.days >= 3 && (comparison.completedOrders.previous ?? 0) >= 3`).
- **File đã sửa**: `apps/api/src/modules/dashboard/analytics/data-quality.analytics.ts`, `apps/api/src/modules/dashboard/analytics/business-insight.analytics.ts`.
- **Trạng thái**: PASS

## TASK 08 — Kiểm tra bộ lọc và múi giờ
- **Vấn đề ban đầu**: Xác minh presets, custom range, và `Asia/Ho_Chi_Minh`.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/dashboard.validator.ts:70-171`, `apps/web/src/api/dashboard.api.ts:28-40`.
- **Phương án được chọn**: A (Đã sửa xung đột `period` + `from/to` và dùng chung `getVnBusinessDate`).
- **Trạng thái**: PASS

## TASK 09 — Kiểm tra truy vấn sản phẩm đóng gói
- **Vấn đề ban đầu**: Xác minh `findPackagedProductsForStock()` và `packagedStockBalance`.
- **Bằng chứng mã nguồn**: `apps/api/src/modules/dashboard/dashboard.repository.ts:152-177`, `packages/database/src/inventory-alert.ts:17-25`.
- **Phương án được chọn**: A (Truy vấn đúng các trường tồn vật lý, giữ chỗ, lô, ngưỡng tối thiểu và trạng thái `isActive = true`, không join dư `Category`/`Recipe`).
- **Trạng thái**: PASS

## TASK 10 — Kiểm tra cache và vòng đời request
- **Vấn đề ban đầu**: Xác minh `analyticsCache`, `AbortController`, `reqIdRef`, `filterKey`, và refresh.
- **Bằng chứng mã nguồn**: `apps/web/src/features/dashboard/hooks/useDashboardAnalytics.ts:31-108,176-310,535-556`.
- **Phương án được chọn**: A (Đã cách ly theo `user.id:user.role`, hủy request cũ khi đổi bộ lọc nhanh, và xóa cache khi bấm Làm mới).
- **Trạng thái**: PASS

## TASK 11 — Rà soát code dư thừa lần cuối
- **Vấn đề ban đầu**: Kiểm tra toàn bộ 27 file Dashboard sau các chỉnh sửa.
- **Bằng chứng mã nguồn**: `tsc --noEmit` (api + web), `eslint` (api + web), `npm run test:manifest:check`, `git diff --check`.
- **Trạng thái**: PARTIAL (do `npm run verify` qua `turbo` bị sandbox chặn đọc `AppData\Roaming\turborepo\auth.json` và chưa chạy full runtime `npm run test` / UI thực tế).
