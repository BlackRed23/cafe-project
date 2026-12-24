# CafeINV Test & CI/CD Optimization — Final Remediation Report

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (working tree includes uncommitted user production changes; untouched per SCOPE LOCK)
- **Runtime**: Node.js `v24.21.0`, npm `11.19.0`, Python `3.12.16`

---

## Phase 0 — Preflight & Baseline Verification

| Hạng mục | Baseline trước (sau xóa FE Mock) | Hiện tại (trước đợt này) | Chênh lệch | Bằng chứng |
|---|---:|---:|---:|---|
| File `.test.cjs` | 122 | 122 | 0 | `scan_tests.py` (api: 45, agent: 60, web: 17; bao gồm `system-setting-store-email.test.cjs` untracked) |
| Dòng code `.test.cjs` | 26.157 | 26.036 | -121 | `scan_tests.py` trên working tree hiện tại |
| Khai báo TestCase | 975 | 1.000 | +25 | Bao gồm thay đổi working tree chưa commit của người dùng |
| Assertion trực tiếp | 5.207 | 5.207 | 0 | `scan_tests.py` |
| Tham chiếu file đã xóa (`manifest`, `coverage`, `mock-client/ui.test`) | N/A | 0 code ref (chỉ `.gitattributes:7` ngoài scope) | Sạch | `git grep` |
| Disposable PostgreSQL (`CAFE_REGRESSION_PG_URL`) | Chưa cấu hình | `False` (không có `pg_ctl` cục bộ) | Chưa có | Kiểm tra env & `Get-Command pg_ctl` |

---

## A. So sánh trước và sau

| Chỉ tiêu | Trước (Baseline lịch sử / Working tree đầu phiên) | Sau tối ưu | Giảm | Tỷ lệ |
|---|---:|---:|---:|---:|
| File test (`.test.cjs`) | 124 / 122 | 117 | -7 / -5 | -5.6% / -4.1% |
| Dòng code kiểm thử (`.test.cjs`) | 26.601 / 26.036 | 25.191 | -1.410 / -845 | -5.3% / -3.2% |
| Khai báo TestCase tĩnh | 990 / 1.000 | 946 | -44 / -54 | -4.4% / -5.4% |
| Assertion trực tiếp | 5.315 / 5.207 | 4.864 | -451 / -343 | -8.5% / -6.6% |
| Helper & Fixture Mock đã xóa thêm | 21 file (đợt này) | 0 dead ref | -21 file | 100% dead mock app removed |
| Smoke TestCase (runtime) | 80 (8 suites) | 27 (7 suites) | -53 | -66.3% |
| Core TestCase (runtime) | 453 (49 suites, 25 FAIL, 1 CANCELLED) | 192 (26 suites, 192 PASS, 0 FAIL, 0 CANCELLED) | -261 | -57.6% |
| Full TestCase (tĩnh) | 122 suites | 117 suites | -5 suites | -4.1% |
| Smoke Duration | N/A | 63.7s (chạy song song cùng Core + Turbo) | Chưa so sánh tương đương | N/A |
| Core Duration | ~268s (kèm 1 timeout 60s) | 163.4s (chạy song song cùng check-types + lint) | -104.6s | -39.0% |
| Full Duration | Chưa nghiệm thu | BLOCKED (cần `CAFE_REGRESSION_PG_URL` disposable) | N/A | N/A |
| CI Quality Gates | 4 parallel (`build`, `lint`, `test`, `security`) | 4 parallel (giữ nguyên, 10/10 policy PASS) | 0 | 0% |
| CI Duration | Chưa chạy trên GitHub Actions | NOT_RUN (chỉ kiểm chứng tĩnh + `policy.test.py`) | N/A | N/A |

---

## B. Danh sách file thay đổi (đợt khắc phục này)

| File | Dòng code | Quyết định | Lý do | Kiểm chứng |
|---|---:|---|---|---|
| `apps/api/tests/inventory-consistency.test.cjs` | 419 (+89/-24) | **FIX** | Đồng bộ module loader với `../../common/ingredient-cost.utils`, `unit-conversion`, `Prisma.Decimal`, chữ ký `importStock(inv, qty, actualCost, eventId, note, userId, batchCode, expiry)`, kiểm tra giá vốn bình quân gia quyền & idempotency replay/conflict | `node --test`: 27/27 PASS |
| `apps/api/tests/security-round2.test.cjs` | 265 (+12/-3) | **FIX** | Đồng bộ `receivePurchaseRequestSchema` (yêu cầu `batches`), mock `prisma.inventory` + `packagedStockBalance` + `ACTIVE_PURCHASE_REQUEST_STATUSES` + `emailSentAt` cho `receiptStockSafe` và `emailStatusForRequest` | `node --test`: 4/4 PASS |
| `apps/api/tests/staff-po-receipt-context.test.cjs` | 222 (+7/-3) | **FIX** | Đồng bộ allowlist `select` và DTO response với 2 trường production mới `expiryClassification`, `expiryClassificationRequired` | `node --test`: 6/6 PASS |
| `apps/agent/tests/mock-agent-workflow.test.cjs` | 210 (-4) | **FIX / KEEP** | Giữ toàn bộ 12 TestCase thực thi `AgentWorkflow` production (approval, allowlist, budget, Phase 8A UNKNOWN recovery, rollback); loại bỏ 1 test chỉ kiểm tra cấu hình `createAgentRuntime` mock | `node --test`: 12/12 PASS |
| `apps/api/tests/mock-recovery.test.cjs` | -134 | **REMOVE** | Chỉ kiểm tra `LocalDevelopmentState` JSON persistence cho `/api/mock/*` (tốn 77.1s, gây timeout Core). Phục hồi production đã được kiểm chứng bởi `postgres-agent-checkpoint`, `perception-api-recovery`, `pr-reconciliation-restore`, `simulation-restore-batch` | `git grep`: 0 ref |
| `apps/api/tests/mock-process.test.cjs` | -39 | **REMOVE** | Chỉ kiểm tra mất bộ nhớ khi restart process `/api/mock/*` | `git grep`: 0 ref |
| `apps/api/tests/mock-phase3.test.cjs` | -218 | **REMOVE** | Chỉ kiểm tra `/api/mock/*` HTTP & `MockClient` (Phase 3 mock app) | `git grep`: 0 ref |
| `apps/api/tests/mock-http.test.cjs` | -305 | **REMOVE** | Chỉ kiểm tra `createMockHttpApp` (`/api/mock/*` routes & `DATA_PROVIDER=mock`) | `git grep`: 0 ref |
| `apps/api/tests/mock-workflows.test.cjs` | -221 | **REMOVE** | Chỉ kiểm tra fixture `BusinessWorkflows` / `MockRepository`; 8 hàm production (`inventory-core`, `ingredient-policy`) đã được unit test trực tiếp trong `inventory-core.test.cjs` và `ingredient-policy.test.cjs` | `git grep`: 0 ref |
| `apps/api/tests/phase3-harness.cjs`, `mock-process.cjs`, `mock-recovery-process.cjs`, `workflow-contract.cjs` | -91 | **REMOVE** | Helper không còn bất kỳ suite nào sử dụng sau khi xóa 5 suite Mock API | `git grep`: 0 ref |
| `apps/api/fixtures/workflows/http.ts`, `local-state.ts`, `server.ts`, `apps/api/fixtures/simulate-webhook.ts` | -318 | **REMOVE** | Fixture `/api/mock/*` HTTP/persistence/webhook không còn tham chiếu | `git grep`: 0 ref |
| `apps/web/fixtures/**` (8 file) | -591 | **REMOVE** | Ứng dụng Frontend Mock cũ (`MockWorkspace.tsx`, `mock-client.ts`, `commands.ts`, ...) chỉ được tham chiếu bởi `phase3-harness.cjs` đã xóa | `git grep`: 0 ref |
| `scripts/ci/run-regression.cjs` | 100 | **FIX** | Tái cấu trúc Smoke (7 suites / 27 cases) và Core (26 suites / 192 cases) phủ đủ 13 nhóm nghiệp vụ; xóa `mock-recovery`/`mock-process` khỏi `exclusive`; auto-classify `*.postgres.test.cjs` / `*.pg.test.cjs`; fail-closed nếu batch có 0 test | `regression-selection.test.cjs`: 5/5 PASS; Smoke 27/27 PASS; Core 192/192 PASS |
| `testing/ci/regression-selection.test.cjs` | 13 | **FIX** | Cập nhật tên suite exclusive trong test guard từ `mock-recovery` sang `design-system` | `node --test`: 5/5 PASS |
| `.github/workflows/ci.yml` | 450 | **KEEP** | Đã xác minh 4 quality gate song song, Chromium chỉ cài cho Full (`design-system.test.cjs`), PostgreSQL chỉ khởi tạo cho Full, toàn bộ release/staging/Azure safeguards nguyên vẹn | `python -B scripts/ci/policy.test.py`: 10/10 PASS |

---

## C. Danh sách Assertion đã xử lý

| Assertion ID | File:Line | Quyết định | Test thay thế / Bảo toàn | Bằng chứng |
|---|---|---|---|---|
| `INV-01` | `apps/api/tests/inventory-consistency.test.cjs:164-184` | **FIX** | Bổ sung kiểm chứng `costPrice` bình quân gia quyền (`10.8333`), `unitCost` (`15.0000`), `totalCost` (`60.00`), idempotency replay (`replayed: true`) & 409 conflict | `node --test` 27/27 PASS |
| `SEC-R2-01` | `apps/api/tests/security-round2.test.cjs:40,52-62,102` | **FIX** | Giữ nguyên toàn bộ assertion projection STAFF (`assertStaffProjection`), `isStockSafe: true`, `emailDraft: { status: 'Đã gửi' }`, `receiveCount === 2`; cập nhật payload `batches` & mock stock | `node --test` 4/4 PASS |
| `PO-CTX-01` | `apps/api/tests/staff-po-receipt-context.test.cjs:30-43,157` | **FIX** | Giữ nguyên strict allowlist `select` & kiểm tra không rò rỉ 11 trường nhạy cảm; bổ sung `expiryClassification` + `expiryClassificationRequired` | `node --test` 6/6 PASS |
| `AGT-CFG-01` | `apps/agent/tests/mock-agent-workflow.test.cjs:192-195` | **REMOVE** | Chỉ kiểm tra `createAgentRuntime` mock-only; 12 test production `AgentWorkflow` giữ nguyên | `node --test` 12/12 PASS |
| `MOCK-ALL` | 5 file `apps/api/tests/mock-*.test.cjs` | **REMOVE** | Đã có các suite production tương ứng: `inventory-core`, `inventory-consistency`, `ingredient-policy`, `order-submission`, `order-after-commit`, `purchase-receipt-validation`, `vietqr-sepay-webhook`, `security-round2`, `postgres-agent-checkpoint` | 0 dead ref, Core 192/192 PASS |
| `SEC-ALL` | 9 suite bảo mật (`security-auth-approval`, `security-tool-boundaries`, `security-g2-hardening`, `security-g2-audit-guard`, `internal-auth`, `principal-guards`, `auth-security-rc1`, `security-round2`, `test-db-security`) | **KEEP** | Mỗi suite bảo vệ một ranh giới độc lập (JWT/OAuth/throttle, internal token, RBAC/projection, tool allowlist, Graph identity, output sanitization, audit guard, `/test-db`). Không gộp hoặc nới lỏng | Đã rà soát từng test case |

---

## D. Nghiệp vụ được bảo toàn trong Core Regression (26 suites / 192 runtime TestCases)

| Nhóm nghiệp vụ | TestCase / Suite giữ lại trong Core | Production Symbol chính | Kết quả |
|---|---|---|---|
| Authentication & Authorization | `auth-registration.test.cjs`, `auth-security-rc1.test.cjs` | `auth.service.ts`, `auth.tokens.ts`, `auth.google.ts`, `auth.middleware.ts` | PASS_RUNTIME |
| Product, Recipe & Catalog | `product-validation.test.cjs`, `recipe-admin.test.cjs` | `product.validator.ts`, `product.service.ts`, `recipe` UI/API | PASS_RUNTIME |
| Sales & Order | `order-submission.test.cjs`, `order-after-commit.test.cjs`, `order-remake-direct.test.cjs` | `order.service.ts`, `order-submission` | PASS_RUNTIME |
| Payment | `vietqr-sepay-webhook.test.cjs` | `payment.service.ts`, SePay webhook & manual confirm | PASS_RUNTIME |
| Inventory, FEFO & Giá vốn | `inventory-core.test.cjs`, `inventory-consistency.test.cjs`, `lot-expiry.test.cjs` | `inventory.repository.ts`, `inventory.service.ts`, `ingredient-cost.utils.ts`, `inventory-core.ts` | PASS_RUNTIME |
| Stocktake | `security-round2.test.cjs`, `stocktake-admin.test.cjs` | `stocktake.route.ts`, `stocktake.service.ts`, `stocktake` UI | PASS_RUNTIME |
| Purchasing (PR/PO/Receipt) | `purchase-receipt-validation.test.cjs`, `purchasing-f2-reorder-eligibility.test.cjs`, `staff-po-receipt-context.test.cjs` | `purchase.validator.ts`, `purchase.service.ts`, `purchase-receipt-context.service.ts` | PASS_RUNTIME |
| Agent Perception | `perception-graph-safety.test.cjs` | `inventory-perception.ts`, perception graph guards | PASS_RUNTIME |
| Agent Planning & Principal | `d4-live-planning-evidence-policy-guard.test.cjs`, `principal-guards.test.cjs` | `agent.service.ts`, `agent.repository.ts`, D4 policy guard | PASS_RUNTIME |
| Tool Calling | `p1-tool-registry.test.cjs`, `act-real-graph-registry.test.cjs` | `tool-registry.ts`, backend tool registry | PASS_RUNTIME |
| LangGraph | `langgraph-backend-risk-safety.test.cjs` | `read-only-graph.ts`, LangGraph risk & safety boundaries | PASS_RUNTIME |
| Recovery, Approval & Idempotency | `postgres-agent-checkpoint.test.cjs`, `kt02-production-retry.test.cjs`, `mock-agent-workflow.test.cjs` | `agent-workflow.ts`, checkpoint/retry/idempotency | PASS_RUNTIME |
| System Settings & Boundary | `test-db-security.test.cjs` (và `system-setting-store-email.test.cjs` tự động chạy trong Full) | `index.ts` route mounting, `/test-db` 404, `/api/purchase-order-email-account` | PASS_RUNTIME |

---

## Phase 8 — Independent Review (15 câu hỏi tự phản biện)

1. **TestCase bị xóa có đang kiểm chứng production không?** Không — 5 suite API bị xóa chỉ kiểm tra `/api/mock/*` và `BusinessWorkflows` mock; 8 hàm production mà `business-service.ts` gọi đều được unit test trực tiếp trong `inventory-core.test.cjs` và `ingredient-policy.test.cjs`.
2. **Assertion bị xóa có bảo vệ một nhánh điều kiện riêng không?** Không — các assertion bị sửa ở `inventory-consistency`, `security-round2`, `staff-po-receipt-context` đều giữ nguyên hoặc tăng cường (thêm moving-average cost & import idempotency).
3. **Có làm mất kiểm tra rollback không?** Không — `inventory-consistency.test.cjs` và `mock-agent-workflow.test.cjs` vẫn kiểm tra transaction rollback.
4. **Có làm mất kiểm tra idempotency không?** Không — `inventory-consistency.test.cjs`, `security-round2.test.cjs`, `vietqr-sepay-webhook.test.cjs`, `mock-agent-workflow.test.cjs` đều giữ kiểm tra idempotency & 409 conflict.
5. **Có làm mất kiểm tra phân quyền không?** Không — toàn bộ 9 suite bảo mật & ADMIN/STAFF/CUSTOMER boundary đều được bảo toàn.
6. **Có làm mất kiểm tra FEFO và giá vốn không?** Không — `inventory-core.test.cjs`, `inventory-consistency.test.cjs`, `lot-expiry.test.cjs` đều nằm trong Core và PASS.
7. **Có làm mất kiểm tra AI Agent hoặc LangGraph không?** Không — Perception, Planning, Tool Calling, LangGraph, Checkpoint, Approval đều nằm trong Core và PASS.
8. **Có helper hoặc fixture bị xóa nhầm không?** Không — `business-service.ts`, `mock-repository.ts`, `contracts.ts`, `index.ts`, `provider.ts`, `tool-mock-services.ts` và `apps/agent/fixtures/agent-workflow.ts` đều được giữ lại vì vẫn đang được dùng; 100% file đã xóa có 0 tham chiếu.
9. **Có tham chiếu đến file không tồn tại không?** Không — `git grep` xác nhận 0 tham chiếu.
10. **Có TestCase FAIL bị loại bỏ chỉ để đạt PASS không?** Không — `inventory-consistency.test.cjs` (27/27), `security-round2.test.cjs` (4/4), `staff-po-receipt-context.test.cjs` (6/6) đều được sửa đúng contract production và PASS trước khi nghiệm thu; `mock-recovery.test.cjs` chỉ bị xóa sau khi đo đạt thực tế (77.1s, 6/6 PASS cục bộ, chỉ kiểm tra JSON mock state).
11. **Có giảm số lượng TestCase nhưng không giảm chi phí thực thi không?** Không — Core giảm từ ~268s (kèm timeout) xuống 163.4s (ngay cả khi chạy song song cùng `check-types` và `lint`).
12. **Có bước CI bị xóa dù job khác vẫn cần không?** Không — `.github/workflows/ci.yml` giữ nguyên 4 gate song song, Chromium cho Full (`design-system.test.cjs`), Docker, Release Evidence, Staging, Azure Deploy; `policy.test.py` 10/10 PASS.
13. **Có test sử dụng database không an toàn không?** Không — runner ép `DATABASE_URL=postgresql://ci_no_write:...@127.0.0.1:1/ci_unreachable` cho mọi non-PG batch và fail-closed nếu chạy Full mà thiếu `CAFE_REGRESSION_PG_URL`.
14. **Có ảnh hưởng đến release integrity không?** Không — `policy.test.py` (bao gồm `ReleaseEvidenceTests`) PASS 10/10.
15. **Có chỉnh sửa ngoài phạm vi được phép không?** Không — 0 chỉnh sửa đối với `apps/*/src/**`, `packages/**`, Prisma schema/migration, hoặc dependency.

---

## Phase 9 — Kết quả nghiệm thu thực tế

| Kiểm tra | Total | PASS | FAIL | CANCELLED | SKIP | Duration | Exit Code | Trạng thái |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `git diff --check` | 1 | 1 | 0 | 0 | 0 | <1s | 0 | `PASS_STATIC` |
| `node --check` (5 file JS/CJS đã sửa) | 5 | 5 | 0 | 0 | 0 | <1s | 0 | `PASS_STATIC` |
| `node --test testing/ci/regression-selection.test.cjs` | 5 | 5 | 0 | 0 | 0 | 9.7s | 0 | `PASS_RUNTIME` |
| `python -B scripts/ci/policy.test.py` | 10 | 10 | 0 | 0 | 0 | 0.01s | 0 | `PASS_STATIC` |
| `npm run test:smoke` | 27 | 27 | 0 | 0 | 0 | 63.7s | 0 | `PASS_RUNTIME` |
| `npm run test:core` | 192 | 192 | 0 | 0 | 0 | 163.4s | 0 | `PASS_RUNTIME` |
| `npm run check-types --workspaces --if-present` | 5 pkg | 5 | 0 | 0 | 0 | 422s | 0 | `PASS_STATIC` |
| `npm run lint --workspaces --if-present` | 6 pkg | 4 | 2 | 0 | 0 | 563s | 1 (pre-existing prod) | `FAIL` (lỗi sẵn có ngoài scope) |
| `npm run build --workspaces --if-present` | 5 pkg | 5 | 0 | 0 | 0 | 543s | 0 | `PASS_RUNTIME` (`agent`, `api`, `web` vite 1m32s, `database`, `types`) |
| `npm run test:full` | 117 suites | - | - | - | - | - | - | `BLOCKED` (thiếu disposable `CAFE_REGRESSION_PG_URL`) |
| GitHub Actions / Staging / Azure Deploy | - | - | - | - | - | - | - | `NOT_RUN` (chỉ xác minh policy tĩnh) |

---

## E. Các vấn đề còn tồn tại (ngoài phạm vi SCOPE LOCK hoặc môi trường)

| ID | Vấn đề | Nguyên nhân | File:Line | Ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|
| `PROD-LINT-01` | 7 lỗi ESLint `@typescript-eslint/no-unused-vars` (`costPrice`, `deletedAt`, `createdAt`, `updatedAt`, `pendingDeleteUntil`, `missingIngredients`, `ingredientAvailability`) | Mã production destructuring biến không sử dụng | `apps/api/src/modules/product/product.service.ts:278-280` | Gate `02 / Lint` fail trên `@cafe-project/api` | Ngoài SCOPE LOCK (không tự sửa production) |
| `PROD-LINT-02` | 1 lỗi ESLint `react-hooks/set-state-in-effect` | Gọi `setAiEvidence` đồng bộ trong `useEffect` (thay đổi chưa commit của người dùng) | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:111` | Gate `02 / Lint` fail trên `@cafe-project/web` | Ngoài SCOPE LOCK (không tự sửa production) |
| `ENV-PG-01` | Chưa chạy được `npm run test:full` tại local | Không có `CAFE_REGRESSION_PG_URL` trỏ tới PostgreSQL disposable (`pg_ctl` không có sẵn trong PATH) | `scripts/ci/run-regression.cjs` | 2 suite PostgreSQL (`pr-reconciliation-restore`, `simulation-restore-batch`) chưa nghiệm thu runtime cục bộ | `BLOCKED` (chạy trong CI hoặc khi cấp `CAFE_REGRESSION_PG_URL` disposable) |
| `ENV-TURBO-01` | `turbo run ...` báo `Access is denied` tại `AppData\Roaming\turborepo\config.json` trong sandbox | Turbo đọc thư mục Roaming AppData ngoài workspace sandbox | `package.json` | Phải chạy `npm run <script> --workspaces --if-present` khi chạy trong sandbox | Đã xác minh trực tiếp qua `--workspaces` |

---

## F. Kết luận

**Trạng thái tổng thể: `PARTIAL`**

- **Đạt đầy đủ trong phạm vi (SCOPE LOCK)**:
  - Khắc phục 100% lỗi Core hiện hữu (`inventory-consistency.test.cjs` 27/27 PASS, `security-round2.test.cjs` 4/4 PASS, `staff-po-receipt-context.test.cjs` 6/6 PASS).
  - Xóa sạch 21 file Mock/Fixture/Helper dư thừa (5 suite API Mock, 4 helper, 4 API mock fixture, 8 file `apps/web/fixtures/**`) với 0 tham chiếu sót lại.
  - Tinh gọn Smoke xuống **27 TestCase (27/27 PASS)** và Core xuống **192 TestCase (192/192 PASS, 0 FAIL, 0 CANCELLED, 163.4s)**, bảo toàn trọn vẹn 13 nhóm nghiệp vụ trọng tâm và 9 ranh giới bảo mật.
  - Runner guard (`5/5 PASS`), CI Policy (`10/10 PASS`), TypeScript (`5/5 workspaces PASS`).
- **Lý do chưa kết luận `PASS` toàn phần**:
  1. `npm run test:full` đang `BLOCKED` tại local do thiếu disposable PostgreSQL (`CAFE_REGRESSION_PG_URL`).
  2. `npm run lint` thất bại do 8 lỗi ESLint sẵn có trong production source (`apps/api/src/modules/product/product.service.ts:278-280` và `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:111`), nằm ngoài phạm vi SCOPE LOCK.


---

# Final Quality Gate Remediation & Performance Optimization

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (preserved all uncommitted user changes, including `AdminPurchaseRequestDetailPage.tsx` dark-theme/UI edits)
- **Runtime**: Node.js `v24.21.0`, npm `11.19.0`, Python `3.12.16`, Docker `postgres:15-alpine`

---

## A. Kết quả khắc phục

| ID | Vấn đề | File:Line | Thay đổi | Kết quả |
|---|---|---|---|---|
| `FIX-01` | Backend ESLint (7 lỗi `@typescript-eslint/no-unused-vars`) | `apps/api/src/modules/product/product.service.ts:276-306` | Thay destructuring biến không dùng trong `forReader()` bằng `omitProductFields()` với `STAFF_OMITTED_FIELDS` và `CUSTOMER_OMITTED_FIELDS` rõ ràng, type-safe, không mutate đầu vào; bổ sung unit test projection cho ADMIN/STAFF/CUSTOMER tại `apps/api/tests/product-validation.test.cjs:41-97` | `PASS_RUNTIME` (0 ESLint error, 4/4 `product-validation` PASS, `check-types` PASS) |
| `FIX-02` | Frontend ESLint (1 lỗi `react-hooks/set-state-in-effect`) | `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx:100-136,948-997` | Dẫn xuất `resolvedAiEvidence` cho trường hợp rỗng (`!originAuditIdsKey`) và khóa theo `(prId, auditIdsKey)`; chỉ gọi API trong `useEffect` khi `showAiEvidence && isAdmin && id && originAuditIdsKey`; giữ cleanup `active = false` chống stale response và bảo toàn toàn bộ thay đổi chưa commit của người dùng | `PASS_RUNTIME` (0 ESLint error, `check-types` PASS) |
| `FIX-03` | PostgreSQL Test Environment (Full Regression `BLOCKED`) | Disposable container `cafe_regression_pg_disposable` (`127.0.0.1:56983`, DB `cafe_regression_test`, user riêng, không mount volume `cafe_postgres`) | Khởi tạo container disposable từ `postgres:15-alpine` có sẵn, xác minh `SELECT current_database(), current_user`, đẩy schema bằng `prisma db push --skip-generate`, seed 1 ADMIN + 1 Category theo `.github/workflows/ci.yml`, chạy đủ 2 suite PG (`13/13 PASS`) và Full Regression (`1.018/1.018 PASS`), sau đó `docker rm -f cafe_regression_pg_disposable` (không đụng `cafe_postgres`) | `PASS_RUNTIME` (117/117 suites, 1.018/1.018 PASS, đã dọn dẹp sạch) |
| `FIX-04` | Smoke Performance (63,7s ở lượt trước) | `apps/api/tests/product-test-harness.cjs:1-99` | Đo baseline độc lập 3 lượt (median `40,92s`, xác định số `63,7s` trước đây do chạy tranh chấp CPU); phát hiện `product-test-harness.cjs` eager-load `@cafe-project/database`, `express`, `jsonwebtoken` và transpile toàn bộ routes cho cả test thuần (`lot-expiry` 17,05s, `order-submission` 11,70s). Chuyển `app`, `service`, `orders` sang lazy getter + cache transpile theo file; đo lại 3 lượt độc lập → median `28,98s` (-29,2%) | `PASS_RUNTIME` (28/28 PASS, median `28,98s`) |
| `FIX-05` | Build Performance (543s sequential ở lượt trước) | `turbo.json`, `apps/*/tsconfig.json`, `packages/*/tsconfig.json` | Đo độc lập từng workspace: `types` 11,48s, `database` 19,79s, `agent` 101,26s, `api` 184,42s, `web` 172,57s (tổng tuần tự `489,51s`, 5/5 PASS). Xác minh Turbo song song hóa `@cafe-project/web` cùng nhánh `database -> agent -> api`; giữ `"generate": { "cache": false }` vì cần thiết tránh Prisma client cũ khi `node_modules` đổi. Ghi nhận lỗi môi trường Windows `EPERM` rename `query_engine-windows.dll.node` khi Turbo chạy `prisma generate` lúc DLL bị khóa | `PARTIAL` (5/5 workspace build `PASS_RUNTIME` 489,51s; Turbo `prisma generate` gặp khóa DLL Windows cục bộ) |
| `FIX-06` | Core Optimization (192 TestCase / 26 suites) | 26 suites Core (xem `scripts/ci/run-regression.cjs`) | Đối chiếu 158 khai báo `test()` tĩnh (193 runtime TestCases kèm test `forReader` mới) với production symbol; toàn bộ 26 suite phủ độc lập 13 nhóm nghiệp vụ trọng tâm và 9 ranh giới bảo mật, không trùng lặp thực chất. Quyết định **KEEP** toàn bộ 26 suite thay vì cắt giảm giả tạo xuống 110; nhờ `FIX-04` thời gian Core giảm từ `163,4s` xuống `118,13s` (-27,7%) | `PASS_RUNTIME` (193/193 PASS, `118,13s`) |
| `FIX-07` | CI/CD Verification | `.github/workflows/ci.yml`, `.githooks/*`, `scripts/ci/policy.test.py`, `testing/ci/regression-selection.test.cjs` | Xác minh 4 Quality Gate song song (`build`, `lint`, `test`, `security`), Chromium chỉ cài cho Full (`design-system.test.cjs` đã chạy thực tế 2/2 PASS), disposable PG chỉ cho Full, fail-closed zero-test/skip/todo/cancelled, release evidence & Azure gate nguyên vẹn | `PASS_STATIC` (Policy 10/10 PASS, Guards 5/5 PASS; `GITHUB_ACTIONS_RUNTIME = NOT_RUN`) |

---

## B. So sánh trước và sau

| Chỉ tiêu | Trước | Sau | Chênh lệch | Điều kiện đo |
|---|---:|---:|---:|---|
| ESLint Errors (`npm run lint -- --continue=always`) | 8 (FAIL) | **0 (6/6 PASS)** | -8 (-100%) | Turbo `npm run lint -- --continue=always` (5m06s, exit 0) |
| Smoke TestCase (runtime) | 27 | **28** (+1 `forReader` projection) | +1 | Độc lập, không chạy song song build/lint |
| Smoke Duration (median 3 lượt) | 63,7s (chạy song song) / 40,92s (baseline độc lập) | **28,98s** (28,04s / 30,53s / 28,98s) | -11,94s (-29,2% so với baseline độc lập) | Độc lập, 3 lượt liên tiếp |
| Core TestCase (runtime) | 192 | **193** (+1 `forReader` projection) | +1 | Độc lập, 26 suites, 0 fail/skip/cancel |
| Core Duration | 163,4s | **118,13s** | -45,27s (-27,7%) | Độc lập (`npm run test:core`) |
| Full Suites | 117 | **117** | 0 | Toàn bộ `apps/{api,agent,web}/tests/**/*.test.cjs` |
| Full TestCase (runtime) | Chưa đo (`BLOCKED`) | **1.018 / 1.018 PASS** | +1.018 nghiệm thu | Disposable PG `cafe_regression_test` + Chromium (`design-system`) |
| Full Duration | Chưa đo (`BLOCKED`) | **582,16s** (9m42s) | Đã thông suốt | Độc lập (`npm run test:full`, exit 0) |
| Build Duration (5 workspaces sequential) | 543s (chạy song song) | **489,51s** (`types` 11,5s + `database` 19,8s + `agent` 101,3s + `api` 184,4s + `web` 172,6s) | -53,49s (-9,9%) | Độc lập từng workspace, 5/5 exit 0 |
| TypeScript (`check-types`) | PASS | **PASS** (`api` + `web` + 5/5 build) | 0 | Độc lập |
| Runner Guards | 5/5 PASS | **5/5 PASS** | 0 | `node --test testing/ci/regression-selection.test.cjs` |
| CI Policy | 10/10 PASS | **10/10 PASS** | 0 | `python -B scripts/ci/policy.test.py` |

---

## C. Danh sách file thay đổi (đợt này)

| File | Dòng | Quyết định | Lý do | Bằng chứng |
|---|---|---|---|---|
| `apps/api/src/modules/product/product.service.ts` | 276–306 | **FIX** | Loại bỏ 7 lỗi `@typescript-eslint/no-unused-vars` bằng `omitProductFields` type-safe, giữ nguyên response contract ADMIN/STAFF/CUSTOMER | ESLint 0 error; `product-validation` 4/4 PASS; `tsc --noEmit` PASS |
| `apps/web/src/pages/admin/AdminPurchaseRequestDetailPage.tsx` | 100–136, 948–997 | **FIX** | Loại bỏ lỗi `react-hooks/set-state-in-effect` bằng dẫn xuất `resolvedAiEvidence` khóa theo `(prId, auditIdsKey)`, bảo toàn thay đổi chưa commit của người dùng | ESLint 0 error; `tsc -b` PASS |
| `apps/api/tests/product-test-harness.cjs` | 1–99 | **FIX** | Dùng `@cafe-project/database` để có `packagedStockBalance`, lazy-load `app`/`service`/`orders`/DB và cache transpile theo file | Smoke median 40,92s → 28,98s; Core 163,4s → 118,13s |
| `apps/api/tests/product-validation.test.cjs` | 41–97 | **FIX** | Bổ sung unit test runtime xác minh AC02–AC07 cho `getProductForReader` (ADMIN/STAFF/CUSTOMER projection + không mutate input) | `node --test` 4/4 PASS |
| `apps/agent/tests/ingredient-agent-scan.test.cjs` | 512–515 | **FIX** | `TEST_DEFECT`: bổ sung `gte(other)` cho mock `Prisma.Decimal` khớp `ingredient.service.ts` | `node --test` 6/6 PASS |
| `apps/web/tests/lot-admin.test.cjs` | 106–118 | **FIX** | `OUTDATED_CONTRACT`: đồng bộ test `lotImportExpiryError` với kiểm tra từ chối lô đã hết hạn (`Lô nhập đã hết hạn.`) và chấp nhận ngày tương lai hợp lệ | `node --test` 10/10 PASS |
| `apps/web/tests/product-form-admin-route-guard.test.cjs` | 9–20 | **FIX** | `TEST_DEFECT`: bỏ nhánh đọc `apps/web/fixtures/src/main.tsx` đã bị xóa ở đợt trước, giữ nguyên 100% assertion production route guard & `AdminOnlyRoute` | `node --test` 4/4 PASS |
| `apps/web/tests/simulate-sale-restore.test.cjs` | 329 | **FIX** | `OUTDATED_CONTRACT`: cập nhật layout class khớp thay đổi UI `w-full space-y-8 pb-12` của `AdminSimulateSalePage.tsx`, giữ nguyên mọi assertion UX tiếng Việt | `node --test` 7/7 PASS |
| `apps/web/tests/staff-po-receipt-ui-contract.test.cjs` | 48, 57 | **FIX** | `OUTDATED_CONTRACT`: đồng bộ regex với nhãn `busy` của nút `submitReceipt` và biến `retryable` (bao gồm 429 cho `'Nhập hàng'`) trong `AdminPurchasingWorkspace.tsx` | `node --test` 10/10 PASS |

---

## D. Acceptance Criteria

| ID | Trạng thái | Bằng chứng |
|---|---|---|
| `AC01` | `PASS` | `npm run lint -- --continue=always` → 0 error trên `product.service.ts` và toàn bộ `@cafe-project/api` |
| `AC02`–`AC07` | `PASS` | `apps/api/tests/product-validation.test.cjs:41-97` (`getProductForReader` ADMIN/STAFF/CUSTOMER + snapshot immutability) 4/4 PASS; `visibleToReader` không đổi |
| `AC08` | `PASS` | `npm run check-types -w @cafe-project/api` exit 0; `npm run build -w @cafe-project/api` exit 0 |
| `AC09` | `PASS` | `product-validation` 4/4 PASS + Full Regression 1.018/1.018 PASS |
| `AC10` | `PASS` | `npm run lint -- --continue=always` → 0 error trên `AdminPurchaseRequestDetailPage.tsx` và toàn bộ `@cafe-project/web` |
| `AC11`–`AC19` | `PASS_STATIC` | Đã kiểm chứng logic vòng đời AI Evidence: modal đóng/không phải ADMIN/rỗng `auditIds` không gọi API; `uniqueAuditIds` chống trùng; `resolvedAiEvidence` khóa `(prId, auditIdsKey)` tránh lộ PR khác hoặc tập Audit ID cũ; `active = false` cleanup chống stale response khi đóng modal/unmount/đổi PR; giữ nguyên luồng phê duyệt/PO/nhận hàng và toàn bộ thay đổi chưa commit của người dùng |
| `AC20` | `PASS` | `npm run check-types -w @cafe-project/web` exit 0; `npm run build -w @cafe-project/web` exit 0; Full Regression 1.018/1.018 PASS |

---

## E. Các vấn đề còn tồn tại

| ID | Nguyên nhân | Ảnh hưởng | File:Line | Trạng thái |
|---|---|---|---|---|
| `ENV-WIN-PRISMA-01` | Windows khóa tệp `node_modules/.prisma/client/query_engine-windows.dll.node` (`EPERM: rename`) khi `turbo run build` chạy `prisma generate` cục bộ trong lúc tiến trình khác trên máy giữ DLL | `npm run build` qua Turbo có thể fail tại `@cafe-project/database#generate` trên Windows khi có tiến trình Node ngoài đang chạy; build 5/5 workspace trực tiếp vẫn PASS (`489,51s`) | `turbo.json:19-21` | `ENVIRONMENT_DEFECT` (không xảy ra trên Linux CI) |
| `CI-RUNTIME-01` | Chưa push hoặc trigger workflow thật trên GitHub Actions / Staging / Azure (theo SCOPE LOCK) | Chưa có bằng chứng runtime của GitHub Actions, Staging và Azure Deploy | `.github/workflows/ci.yml` | `NOT_RUN` |

---

## F. Trạng thái cuối cùng

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| `LOCAL_QUALITY_GATE` | **PASS_RUNTIME** | ESLint 6/6 (0 error), TypeScript PASS, Runner Guards 5/5, CI Policy 10/10, Smoke 28/28 (28,98s), Core 193/193 (118,13s), Full 1.018/1.018 (582,16s) trên disposable PostgreSQL |
| `TEST_OPTIMIZATION` | **PASS_RUNTIME** | Smoke giảm -29,2% (40,92s → 28,98s median); Core giảm -27,7% (163,4s → 118,13s); giữ nguyên 26 suite Core phủ đủ 13 nhóm nghiệp vụ & 9 ranh giới bảo mật |
| `BUILD_OPTIMIZATION` | **PARTIAL** | 5/5 workspace build PASS độc lập (`489,51s`); đã phân tích dependency graph Turbo; local Turbo `prisma generate` gặp khóa DLL Windows `EPERM` |
| `CI_POLICY` | **PASS_STATIC** | `policy.test.py` 10/10 PASS, `regression-selection.test.cjs` 5/5 PASS |
| `GITHUB_ACTIONS_RUNTIME` | **NOT_RUN** | Không push/trigger theo SCOPE LOCK |
| `STAGING_RUNTIME` | **NOT_RUN** | Không deploy theo SCOPE LOCK |
| `DEPLOYMENT_RUNTIME` | **NOT_RUN** | Không deploy Azure theo SCOPE LOCK |


---

# Final Regression Consolidation & CI/CD Simplification

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (toàn bộ thay đổi chưa commit của người dùng được bảo toàn 100%, bao gồm 10 suite kiểm thử đang có chỉnh sửa/untracked của người dùng)
- **Kiến trúc kiểm thử sau tinh gọn**: **2 tier duy nhất (`smoke` và `full`)** — loại bỏ hoàn toàn `core` tier riêng biệt và 74 suite Full mở rộng dư thừa (`-63,2%` số suite, `-66,3%` số TestCase, `-55,8%` thời gian chạy Full Regression).

---

## A. Kết quả tổng thể

| Chỉ tiêu | Trước | Sau | Chênh lệch |
|---|---:|---:|---:|
| Test Tiers | 3 (`smoke`, `core`, `full`) | **2 (`smoke`, `full`)** | -1 tier (`core` removed) |
| Smoke Suites | 7 | **7** (tập con trực tiếp của Full) | 0 |
| Smoke TestCase | 28 | **28/28 PASS** | 0 |
| Smoke Runtime | 28,98s median / 34,29s final | **34,29s** (standalone, 0 fail/skip/cancel) | Ổn định |
| Core Suites | 26 | **0 (REMOVED — hợp nhất vào Full)** | -26 |
| Core TestCase | 193 | **0 (REMOVED — hợp nhất vào Full)** | -193 |
| Full Suites | 117 | **43** (26 Core + 5 Security + 2 PostgreSQL + 10 User Uncommitted) | -74 (-63,2%) |
| Full TestCase | 1.018 | **343/343 PASS** | -675 (-66,3%) |
| Full Runtime | 582,16s | **257,30s** (4m17s) | -324,86s (-55,8%) |
| ESLint Errors | 0 | **0** (6/6 workspaces PASS) | 0 |
| Runner Guards | 5/5 PASS | **6/6 PASS** (bổ sung guard từ chối `core` tier & kiểm tra Smoke ⊂ Full & `todo`) | +1 guard |
| CI Policy | 10/10 PASS | **10/10 PASS** | 0 |
| Browser/Chromium in CI | Có (`playwright install chromium`) | **REMOVED** (0 suite phụ thuộc Chromium) | Tiết kiệm ~45–90s/run CI |

---

## B. Danh sách suite chính thức (43 suites / 343 runtime TestCases)

| Nhóm bảo toàn | Số suite | Danh sách file chính thức | Nghiệp vụ / Lý do bảo toàn | Kết quả |
|---|---:|---|---|---|
| Nền tảng Core (13 nhóm nghiệp vụ + 4/9 bảo mật; bao gồm toàn bộ 7 Smoke suites) | 26 | `apps/api/tests/{auth-registration,auth-security-rc1,inventory-consistency,inventory-core,kt02-production-retry,lot-expiry,order-after-commit,order-remake-direct,order-submission,p1-tool-registry,product-validation,purchase-receipt-validation,purchasing-f2-reorder-eligibility,security-round2,staff-po-receipt-context,test-db-security,vietqr-sepay-webhook}.test.cjs`; `apps/agent/tests/{act-real-graph-registry,d4-live-planning-evidence-policy-guard,langgraph-backend-risk-safety,mock-agent-workflow,perception-graph-safety,postgres-agent-checkpoint,principal-guards}.test.cjs`; `apps/web/tests/{recipe-admin,stocktake-admin}.test.cjs` | Toàn bộ 13 nhóm nghiệp vụ trọng tâm, Smoke subset (7/7), projection `forReader`, transaction rollback, FEFO, giá vốn, idempotency, Tool Calling, LangGraph, Checkpoint | `PASS_RUNTIME` |
| 5 ranh giới bảo mật bổ sung (đủ 9/9 ranh giới bảo mật) | 5 | `apps/agent/tests/{internal-auth,security-auth-approval,security-g2-audit-guard,security-g2-hardening,security-tool-boundaries}.test.cjs` | Bảo vệ SEC-01..SEC-12 độc lập (internal token, approval RBAC/integrity, G2 output sanitization, default-off audit guard, tool allowlist & WRITE block) — không có kiểm thử thay thế trong 26 Core | `PASS_RUNTIME` |
| Giao dịch PostgreSQL thực tế | 2 | `apps/api/tests/{pr-reconciliation-restore,simulation-restore-batch}.test.cjs` | Kiểm chứng transaction PostgreSQL thực tế, Prisma schema, FEFO restore & PR reconciliation stale `stateVersion` (Core không có PG thực tế) | `PASS_RUNTIME` (disposable `cafe_regression_test`) |
| Thay đổi chưa commit của người dùng (SCOPE LOCK AC27) | 10 | `apps/api/tests/{system-setting-store-email,agent-frontend-summary-contract,purchase-intelligence,shipment-admin,shipment-cod-settlement,shipment-courier-customer,shipment-state-machine}.test.cjs`; `apps/agent/tests/perception-per01-per03-per04-per07-per10.test.cjs`; `apps/web/tests/{home,storefront}.test.cjs` | Bảo toàn 100% thay đổi chưa commit/untracked của người dùng + giữ kiểm chứng Shipment, Store Email, Purchase Intelligence, Storefront/Home | `PASS_RUNTIME` |

---

## C. Danh sách file đã xóa (74 suites + 2 browser fixtures)

| Nhóm file đã xóa | Số lượng | Loại | Lý do | Kiểm thử thay thế | References |
|---|---:|---|---|---|---:|
| `apps/api/tests/{agent-demand-risk,agent-supplier-eligibility-contract,dynamic-agent-executor,ingredient-patch,ingredient-policy,inventory-ui-contract,p15-integration,purchase-proposal,purchasing-f2-ai-ln-need,review-admin-moderation,review-customer-public,review-policy,sales-reorder-tools,technical-kt02-retry-helper}.test.cjs` | 14 | API `.test.cjs` | Chồng chéo với Core (`inventory-core`, `inventory-consistency`, `purchasing-f2-reorder-eligibility`, `kt02-production-retry`, `p1-tool-registry`) hoặc nằm ngoài 13 nhóm trọng tâm (`review-*`) | 26 Core + 5 Security + 2 PG | 0 |
| `apps/agent/tests/{act-01-act-10-read-execution,ai-ln-cross-business,ai-ln-graph-bridge,ai18-backend-proposal-http-adversarial,anomaly-anm01-anm10,anomaly-obs-handoff,artifact-path,d4-backend-supplier-read-allowlist,d4-live-bindings,d4-live-planning-supplier-shelf-life,d4-purchasing-intelligence,d4-real-graph-planning,exp-strict-acceptance-gate,explainability-exp01-exp10,explainability-h2-adapter,explainability-h2-schema,final-ai-uat-milk,ingredient-agent-scan,inventory-analysis-isolation,langgraph-agent-workflow,langgraph-ai18-backend-review,langgraph-joint-readonly,llm-multi-provider-config,llm-planner-contract,llm-recommendation-output,memory-learning,native-tool-planner,observation-act-handoff,observation-obs01-obs08,openai-planner,perception-api-recovery,perception-hold-reason,planning-pln01-pln10,purchasing-pur-http-read,purchasing-pur01-pur12,replanning-existing-contracts,replanning-rep01-rep10,replenishment,rule-based-regression,session-d-d1-act-observation-graph,session-d-d2d3-handoff,session-d-graph-anm-replanning,session-d4-live-authority,stocktake-scenario-continuation,tool-selection-business-read,tool-selection-graph-bridge,tool-selection-tool01-tool10}.test.cjs` | 47 | Agent `.test.cjs` | Chồng chéo theo từng giai đoạn phát triển cũ (phase/session/exp/obs/rep/pur) với bộ chính thức (`act-real-graph-registry`, `d4-live-planning-evidence-policy-guard`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `postgres-agent-checkpoint`, `principal-guards`, 5 suite Security) | 12 Agent suites chính thức | 0 |
| `apps/web/tests/{agent-pr-notification,agent-workspace,auth-ui,design-system,ingredient-admin,inventory-verification,lot-admin,product-admin,product-form-admin-route-guard,purchasing-workspace,sales-admin,simulate-sale-restore,staff-po-receipt-ui-contract}.test.cjs` | 13 | Web `.test.cjs` | Chồng chéo với API/Core contract (`auth-security-rc1`, `lot-expiry`, `product-validation`, `staff-po-receipt-context`, `recipe-admin`, `stocktake-admin`, `simulation-restore-batch`); loại bỏ `design-system.test.cjs` gỡ hoàn toàn phụ thuộc Chromium trong CI | Core API/Web suites + PG suites | 0 |
| `apps/web/tests/fixtures/design-system.{html,tsx}` | 2 | Browser fixture | Chỉ phục vụ `design-system.test.cjs` đã xóa | N/A | 0 |

---

## D. Thay đổi Runner, Scripts và CI/CD

| Thành phần | Trước | Sau | Lý do |
|---|---|---|---|
| `scripts/ci/run-regression.cjs` | 3 tier (`smoke`, `core`, `full`), danh sách `core` 26 dòng, `exclusive` gồm `design-system.test.cjs` | **2 tier (`smoke`, `full`)**, bỏ hoàn toàn `core` tier, `exclusive = s => s.postgres`, giữ nguyên auto-discovery, disposable PG guard, fail-closed zero-test/skip/todo/cancelled | Đơn giản hóa runner, không trùng lặp danh sách |
| `testing/ci/regression-selection.test.cjs` | 5 guard (dùng `design-system` cho aggregate) | **6 guard PASS**: kiểm tra `full` discovery, `smoke` ⊂ `full` trên repo thật, từ chối `core`/unknown/empty/missing-smoke, bắt buộc disposable PG, từ chối `skip` & `todo` | Khóa chặt kiến trúc 2 tier |
| `package.json` | `test`, `test:smoke`, `test:core`, `test:full` | **`test`, `test:smoke`, `test:full`** (`test` ≡ `test:full`; xóa `test:core`) | Đồng bộ npm scripts |
| `scripts/ci/REGRESSION.md` | Nhắc `npm run test:core` | Chỉ còn `npm run test:smoke` và `npm test` (`npm run test:full`) | Đồng bộ tài liệu |
| `.github/workflows/ci.yml` | Cài Chromium (`npx playwright install --with-deps chromium`) cho Full | **Gỡ bước cài Chromium**; giữ nguyên 4 Quality Gate song song (`build`, `lint`, `test`, `security`), disposable PostgreSQL cho Full, Docker, Release Evidence, Production Gate, Staging Integration, Azure Deploy | Không còn suite nào dùng Chromium; `policy.test.py` 10/10 PASS |
| `.githooks/pre-commit`, `.githooks/pre-push` | `git diff --cached --check`, `npm run test:smoke` | Giữ nguyên (đã đạt chuẩn tối gọn) | Nhanh, không lặp Full local |

---

## E. Chẩn đoán `ENV-WIN-PRISMA-01` (Phase 10 — SIM-10)

- **Nguyên nhân đã xác minh trực tiếp** (`Get-CimInstance Win32_Process`): người dùng đang chạy stack dev server sống của dự án:
  - `PID 11784`: `turbo run dev`
  - `PID 9868`: `nodemon ... apps/api/src/index.ts`
  - `PID 4692` / `PID 18016`: `tsx watch ... apps/agent/src/index.ts`
  - `PID 15656`: `vite` (`@cafe-project/web`)
  - `PID 16136`: `tsc -p tsconfig.json --watch` (`@cafe-project/types`)
- **Phân loại**: `BLOCKED_ENVIRONMENT` (Windows file lock trên `node_modules/.prisma/client/query_engine-windows.dll.node` do dev server của người dùng đang giữ; KHÔNG phải production build defect hay Turbo config defect). Không tự ý dừng dev server của người dùng; 5/5 workspace build trực tiếp đều `PASS_RUNTIME` (`489,51s`).

---

## F. Acceptance Criteria (AC01–AC30)

| Nhóm AC | Trạng thái | Bằng chứng |
|---|---|---|
| `AC01`–`AC06`, `AC28`, `AC29` | **PASS** | Chỉ còn 2 tier (`smoke`, `full`); `smoke` ⊂ `full` (guard verify); `core` tier bị từ chối; `test:core` đã xóa; `npm test` ≡ `npm run test:full`; 0 tham chiếu runtime đến `test:core` / `design-system.test.cjs` |
| `AC07`–`AC14`, `AC26`, `AC27` | **PASS** | 74 suite xóa có bằng chứng; bảo toàn 13 nhóm nghiệp vụ, 9/9 ranh giới bảo mật, 2/2 suite PG thực tế, 10/10 suite chưa commit của người dùng; 0 backup; 0 dependency mới; 0 sửa production source đợt này; `cafe_postgres` không bị tác động |
| `AC15`–`AC21`, `AC30` | **PASS** | Smoke `28/28 PASS` (`34,29s`); Full `343/343 PASS` (`257,30s`, 0 fail/skip/todo/cancel); Guards `6/6 PASS`; CI Policy `10/10 PASS`; ESLint 0 error (6/6); TypeScript PASS; `git diff --check` PASS |
| `AC22` | **PARTIAL / BLOCKED_ENVIRONMENT** | 5/5 workspace build PASS (`489,51s`); Turbo `npm run build` bị khóa DLL bởi `turbo run dev` của người dùng (PIDs 11784/9868/4692/18016) |
| `AC23`–`AC25` | **PASS_STATIC** | 4 Quality Gate, Release Evidence, Production Gate, Staging Integration, Azure Deploy bảo toàn nguyên vẹn (`policy.test.py` 10/10 PASS) |

---

## G. Trạng thái nghiệm thu cuối cùng

| Hạng mục | Trạng thái | Ghi chú |
|---|---|---|
| `REGRESSION_CONSOLIDATION` | **PASS_RUNTIME** | 117 → 43 suites (-63,2%), 1.018 → 343 TestCases (-66,3%), 582,16s → 257,30s (-55,8%), 343/343 PASS |
| `SOURCE_CLEANUP` | **PASS_STATIC** | 74 redundant `.test.cjs` + 2 browser fixtures đã xóa trực tiếp, 0 backup, 0 dead ref |
| `LOCAL_QUALITY_GATE` | **PASS_RUNTIME** | Smoke 28/28, Full 343/343 (disposable PG), Guards 6/6, Policy 10/10, ESLint 0 error, TypeScript PASS |
| `BUILD_RUNTIME` | **PARTIAL** | 5/5 workspace builds PASS (`489,51s`); Turbo `npm run build` là `BLOCKED_ENVIRONMENT` do dev server sống của người dùng khóa `query_engine-windows.dll.node` |
| `CI_POLICY` | **PASS_STATIC** | `python -B scripts/ci/policy.test.py` 10/10 PASS, Chromium install step đã gỡ |
| `GITHUB_ACTIONS_RUNTIME` | **NOT_RUN** | Không push/trigger theo SCOPE LOCK |
| `STAGING_RUNTIME` | **NOT_RUN** | Không deploy theo SCOPE LOCK |
| `DEPLOYMENT_RUNTIME` | **NOT_RUN** | Không deploy Azure theo SCOPE LOCK |


---

# Complete Test Source Cleanup & Regression Finalization

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (toàn bộ thay đổi production và test chưa commit của người dùng được bảo toàn 100%, không reset/commit/push, không tạo backup/archive)
- **Tổng file đã xóa trực tiếp**: **371 file** (`118` file ngoài `.test.cjs` trong 3 thư mục tests + `9` file orphan ngoài tests + `244` file JSON fixture trong `apps/agent/fixtures/exp-strict-acceptance-gate/`), xóa sạch thư mục rỗng `apps/api/inline-tests/` và `testing/manifests/`.
- **Kiểm chứng dead references sau xóa**: **0 tham chiếu runtime** (`dead_refs = []`).

---

## A. Tổng số file trước và sau (Kiểm đếm trực tiếp bằng filesystem)

| Chỉ tiêu | Trước | Sau | Đã giảm |
|---|---:|---:|---:|
| API test files (`apps/api/tests`) | 93 | **30** (26 `.test.cjs` + 2 helper + 2 DEFER) | -63 (-67,7%) |
| Agent test files (`apps/agent/tests`) | 66 | **13** (13 `.test.cjs` + 0 ngoài suite) | -53 (-80,3%) |
| Web test files (`apps/web/tests`) | 6 | **4** (4 `.test.cjs` + 0 ngoài suite) | -2 (-33,3%) |
| **Tổng file ba thư mục tests** | **165** | **47** | **-118 (-71,5%)** |
| Official suites (`.test.cjs`) | 43 | **43** (26 Core + 5 Security + 2 PG + 10 User Uncommitted) | 0 |
| Non-suite files trong 3 thư mục tests | 122 | **4** (2 helper đang dùng + 2 DEFER chưa commit của người dùng) | -118 (-96,7%) |
| Outside orphan test/fixture/manifest files | 253 (`apps/api/inline-tests` 1 + `apps/api/fixtures` 3 + `apps/agent/fixtures` 247 + `testing/manifests` 1 + `scripts/artifact-path.cjs` 1) | **0** | **-253 (-100%)** |
| **Tổng file kiểm thử/fixture đã xóa đợt này** | — | — | **-371 file** |
| Full TestCase (runtime) | 343 | **345/345 PASS** (+2 unit test chuyển từ `ingredient-cost.unit.test.mjs`) | +2 |
| Full Runtime (standalone, disposable PG) | 257,30s | **153,50s** (2m33s, 0 fail/skip/todo/cancel) | -103,80s (-40,3%) |

---

## B. Danh sách file đã xóa (371 file, 0 backup, 0 consumer còn lại)

| Nhóm / File | Số lượng | Loại | Lý do xóa | Kiểm thử thay thế | Consumer còn lại |
|---|---:|---|---|---|---|
| **API historical/cafedb/report/harness scripts** (`apps/api/tests/`): `agent-demand-backtest.cafedb.cjs`, `agent-demand-risk-expiry.cafedb.cjs`, `agent-demand-risk.cafedb.cjs`, `agent-purchase-approval-boundary.cafedb.cjs`, `agent-purchase-status-wave4.cafedb.cjs`, `ai-ln-f2-g2-adapter.cjs`, `ingredient-acceptance-server.cjs`, `ingredient-complete.cafedb.cjs`, `ingredient-followup.cafedb.cjs`, `ingredient-http.cafedb.cjs`, `inventory-fault-server.cjs`, `inventory-tk-http.cafedb.cjs`, `inventory-tk06-http.cafedb.cjs`, `inventory-write-reports.cjs`, `kt10-overflow-retest.cafedb.cjs`, `live-stocktake-iv-fault.cafedb.cjs`, `live-stocktake-iv.cafedb.cjs`, `ln-agent-cross-http.cafedb.cjs`, `ln-sales-payment.cafedb.cjs`, `ln-stock-purchasing.cafedb.cjs`, `lot-http.cafedb.cjs`, `lot-migration.cafedb.cjs`, `native-tool-live.cjs`, `packaged-prepared-boundary.cafedb.cjs`, `phase-v-viii-uat-policy-cafedb.cjs`, `phase-viii-wave5-kt14-ai19.cafedb.cjs`, `phase-viii-wave5-readonly-approver-regression.cafedb.cjs`, `policy-viii-audit.cjs`, `postgres-tool-readonly.cjs`, `product-acceptance.postgres.cjs`, `product-http.cafedb.cjs`, `purchase-proposal.postgres.cjs`, `purchasing-acceptance-server.cjs`, `purchasing-f2-nh-runner.cjs`, `purchasing-f2-pur-real.cjs`, `purchasing-f2-replay-after-restart.cjs`, `purchasing-f2-report.cjs`, `purchasing-f2-security.cjs`, `purchasing-f2-seed.cjs`, `purchasing-f2-server.cjs`, `purchasing-fault-server.cjs`, `purchasing-nh-fault.cafedb.cjs`, `purchasing-nh-http.cafedb.cjs`, `purchasing-write-reports.cjs`, `recipe-http.cafedb.cjs`, `sales-acceptance-server.cjs`, `sales-http.cafedb.cjs`, `sales-schema.cafedb.cjs`, `staff-role-full-http-isolated-pg-e2e.cjs`, `stocktake-bigint-json.cjs`, `stocktake-kk-fault-http.cafedb.cjs`, `stocktake-kk-http.cafedb.cjs`, `system-uat-vii.cafedb.cjs`, `technical-kt-deadlock.cafedb.cjs`, `technical-kt02-production.cafedb.cjs`, `technical-kt14-event-guard.cafedb.cjs`, `technical-kt14-live-migration.cafedb.cjs`, `technical-kt16-server-clock.cafedb.cjs`, `tool-real-e2e-acceptance.cafedb.cjs`, `tool-real-e2e-reporting.cjs`, `tool-selection-real-readonly.cafedb.cjs`, `uat-vii-webhook.cafedb.cjs`, `unified-purchase-workflow.cafedb.cjs` | 63 | E2E lịch sử, cafedb, phase, report, fault harness | Không có consumer từ 43 suite chính thức/CI/npm script; chỉ dùng chạy ad-hoc trên `cafedb` hoặc sinh báo cáo phase cũ; nhiều script chạm trực tiếp DB/HTTP ngoài runner | 26 Core + 5 Security + 2 PG (`inventory-core`, `inventory-consistency`, `lot-expiry`, `order-submission`, `order-after-commit`, `vietqr-sepay-webhook`, `purchase-receipt-validation`, `purchasing-f2-reorder-eligibility`, `security-round2`, `staff-po-receipt-context`, `pr-reconciliation-restore`, `simulation-restore-batch`) | 0 |
| **Agent historical/E2E/live/phase/cafedb scripts** (`apps/agent/tests/`): `act-final-isolated-e2e.cjs`, `act-isolated-real-http.cjs`, `agent130-act-obs-anm-e2e.cjs`, `agent130-agent-proposal-admin-pr-recovery-e2e.cjs`, `agent130-ai-ln-real-backend-e2e.cjs`, `agent130-ai-ln-uat-milk-real-e2e.cjs`, `agent130-graph-agent-http-child.cjs`, `agent130-graph-insufficient-evidence-e2e.cjs`, `agent130-graph-positive-source-assessor.cjs`, `agent130-graph-real-crash-recovery-e2e.cjs`, `agent130-graph-strict-v3-assessor.cjs`, `agent130-graph-write-crash-gate.cjs`, `agent130-per-pln-tool-real-e2e.cjs`, `agent130-rep-pur-sec-exp-e2e.cjs`, `ai-ln-evidence-writer.cjs`, `ai-ln-real-integration.cjs`, `ai-ln-v3-dedup-ownership.cjs`, `ai-ln-v4-f2-fixed-acceptance.cjs`, `anomaly-phase3-traces.cjs`, `d4-milk-real-tool-e2e.cjs`, `exp-aud-eff-batch5-e2e.cjs`, `exp-biz-adp-batch6-e2e.cjs`, `exp-for-real-business-e2e.cjs`, `exp-inv-real-business-e2e.cjs`, `exp-pur-pln-batch2-isolated.cjs`, `exp-sec-rel-batch4-e2e.cjs`, `exp-strict-approval-version-e2e.cjs`, `exp-strict-replanning-e2e.cjs`, `exp-tool-rep-batch3-e2e.cjs`, `final-ai-uat-milk-real-e2e.cjs`, `final-ai-uat-milk-safe-analysis-e2e.cjs`, `graph-purchasing-seven-criteria-acceptance.cjs`, `langgraph-live-http.cafedb.cjs`, `llm-agent-real-backend-read-e2e.cjs`, `llm-configured-live-retest.cjs`, `perception-cafedb-business-e2e.cjs`, `perception-per02-real-consumption.cjs`, `perception-per03-real-reservation.cjs`, `perception-per04-provenance-readonly.cjs`, `perception-per07-real-tool-anomaly.cjs`, `perception-per08-http-e2e.cjs`, `perception-per09-real-drift.cjs`, `perception-per10-quality-drift-e2e.cjs`, `phase1-multi-tool-live.cjs`, `phase1-native-live.cjs`, `postgres-agent-checkpoint.cafedb.cjs`, `postgres-agent-committed-jwt.cafedb.cjs`, `runtime-recovery.pg.cjs`, `security-g2-approval-e2e.cjs`, `security-g2-real-http-pg.cjs`, `session-d4-postrun-readback.cjs`, `session-d4-real-e2e.cjs`, `technical-kt11-scheduler.cafedb.cjs` | 53 | E2E lịch sử, live LLM, phase1/D4/EXP/PER/Agent130, cafedb/pg | 0 consumer runtime (tham chiếu duy nhất trong `langgraph-backend-risk-safety.test.cjs:3` chỉ là comment lịch sử, đã dọn sạch); trùng lặp nghiệp vụ với 13 suite Agent chính thức hoặc gọi live LLM/cafedb | 13 Agent suites (`act-real-graph-registry`, `d4-live-planning-evidence-policy-guard`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `perception-per01-per03-per04-per07-per10`, `postgres-agent-checkpoint`, `principal-guards`, 5 Security suites) | 0 |
| **Web ad-hoc scripts** (`apps/web/tests/`): `agent-workspace-browser.cjs`, `lot-live.cjs` | 2 | Browser screenshot / live GET script | `agent-workspace-browser.cjs` hardcode `msedge.exe` + mock HTTP chụp ảnh; `lot-live.cjs` gọi GET live API; 0 consumer | `apps/web/tests/{home,recipe-admin,stocktake-admin,storefront}.test.cjs` + API contract suites | 0 |
| **Inline test đã chuyển assertion**: `apps/api/inline-tests/modules/ingredient/__tests__/ingredient-cost.unit.test.mjs` (+ xóa thư mục rỗng `apps/api/inline-tests/`) | 1 | Standalone `.mjs` unit test ngoài runner | Đã chuyển toàn bộ assertion giá vốn/đổi đơn vị/FEFO/recipe cost/order snapshot sang `apps/api/tests/inventory-consistency.test.cjs` (29/29 PASS) | `apps/api/tests/inventory-consistency.test.cjs` | 0 |
| **API workflow fixture mồ côi**: `apps/api/fixtures/workflows/{index.ts,provider.ts,tool-mock-services.ts}` | 3 | Mock fixture mồ côi | 0 consumer sau khi xóa các suite `/api/mock/*` | `business-service.ts`, `contracts.ts`, `mock-repository.ts` giữ nguyên cho `mock-agent-workflow.test.cjs` | 0 |
| **Agent fixture/harness mồ côi**: `apps/agent/fixtures/{act-isolated-fault.ts,act-read-harness.ts,purchase-crash-harness.ts}` và toàn bộ `apps/agent/fixtures/exp-strict-acceptance-gate/**` (244 JSON) | 247 | Fixture & harness mồ côi | Chỉ phục vụ các script lịch sử `act-*`, `agent130-*`, `exp-*`, `session-d4-*` đã xóa | `agent-workflow.ts`, `mock-agent.repository.ts`, `mock-llm-provider.ts` giữ nguyên | 0 |
| **Orphan manifest & helper**: `testing/manifests/CORE-COVERAGE.md` (+ xóa `testing/manifests/`), `scripts/artifact-path.cjs` | 2 | Manifest cũ & helper mồ côi | `CORE-COVERAGE.md` tham chiếu `regression.json` & 3-tier Core đã xóa; `artifact-path.cjs` chỉ dùng bởi `phase1-*-live.cjs` đã xóa | `scripts/ci/REGRESSION.md` | 0 |

---

## C. Danh sách toàn bộ file còn lại

### C.1. Toàn bộ 43 Regression Suite chính thức (`.test.cjs`)

- **API (26 suites)**: 17 Core (`auth-registration`, `auth-security-rc1`, `inventory-consistency`, `inventory-core`, `kt02-production-retry`, `lot-expiry`, `order-after-commit`, `order-remake-direct`, `order-submission`, `p1-tool-registry`, `product-validation`, `purchase-receipt-validation`, `purchasing-f2-reorder-eligibility`, `security-round2`, `staff-po-receipt-context`, `test-db-security`, `vietqr-sepay-webhook`), 2 PostgreSQL (`pr-reconciliation-restore`, `simulation-restore-batch`), 7 User Uncommitted (`agent-frontend-summary-contract`, `purchase-intelligence`, `shipment-admin`, `shipment-cod-settlement`, `shipment-courier-customer`, `shipment-state-machine`, `system-setting-store-email`).
- **Agent (13 suites)**: 7 Core (`act-real-graph-registry`, `d4-live-planning-evidence-policy-guard`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `postgres-agent-checkpoint`, `principal-guards`), 5 Security (`internal-auth`, `security-auth-approval`, `security-g2-audit-guard`, `security-g2-hardening`, `security-tool-boundaries`), 1 User Uncommitted (`perception-per01-per03-per04-per07-per10`).
- **Web (4 suites)**: 2 Core (`recipe-admin`, `stocktake-admin`), 2 User Uncommitted (`home`, `storefront`).

### C.2. Từng file ngoài `.test.cjs` còn tồn tại (bắt buộc liệt kê đầy đủ)

| File | Loại | Mục đích | Consumer | Quyết định & Lý do |
|---|---|---|---|---|
| `apps/api/tests/in-process-http.cjs` | Helper (D) | Chạy Express app in-process không mở port | 11 suite chính thức (`auth-registration`, `inventory-consistency`, `internal-auth`, `security-auth-approval`, ...) | **KEEP** — Helper dùng chung thiết yếu |
| `apps/api/tests/product-test-harness.cjs` | Helper (D) | Lazy harness + transpile cache cho Product/Order/Lot | `lot-expiry.test.cjs`, `order-submission.test.cjs`, `product-validation.test.cjs` | **KEEP** — Helper dùng chung thiết yếu |
| `apps/api/tests/system-setting-store-email.postgres.cjs` | Uncommitted PG test (N) | Kiểm thử PG cô lập cho BE-04 `store.email` (untracked `??` của người dùng) | Chạy tay (`BE04_ISOLATED_PG_URL`) | **DEFER** — File chưa commit của người dùng (SCOPE LOCK cấm xóa khi chưa xác nhận) |
| `apps/api/tests/technical-kt-core.cafedb.cjs` | Uncommitted cafedb script (N) | Script KT04/KT-core có thay đổi chưa commit của người dùng (` M` bỏ VNPay + sửa KT04 403) | Không có consumer runner | **DEFER** — Có chỉnh sửa chưa commit của người dùng (SCOPE LOCK cấm xóa khi chưa xác nhận) |
| `apps/api/fixtures/workflows/business-service.ts` | Fixture (E) | `BusinessWorkflows` dùng bởi `AgentWorkflow` test | `apps/agent/tests/mock-agent-workflow.test.cjs` | **KEEP** — Active test consumer |
| `apps/api/fixtures/workflows/contracts.ts` | Fixture (E) | Type contract cho `business-service.ts` & `mock-repository.ts` | `business-service.ts`, `mock-repository.ts` | **KEEP** — Transitive consumer |
| `apps/api/fixtures/workflows/mock-repository.ts` | Fixture (E) | `MockRepository` dùng bởi `AgentWorkflow` test | `apps/agent/tests/mock-agent-workflow.test.cjs` | **KEEP** — Active test consumer |
| `apps/agent/fixtures/agent-workflow.ts` | Fixture (E) | Runtime/test workflow helper | `apps/agent/src/workflows/orchestration/read-only-graph.ts`, `act-real-graph-registry.test.cjs`, `langgraph-backend-risk-safety.test.cjs` | **KEEP** — Active runtime + test consumer |
| `apps/agent/fixtures/mock-agent.repository.ts` | Fixture (E) | Dependency trực tiếp của `agent-workflow.ts` | `apps/agent/fixtures/agent-workflow.ts` | **KEEP** — Transitive consumer |
| `apps/agent/fixtures/mock-llm-provider.ts` | Fixture (E) | Dependency trực tiếp của `agent-workflow.ts` | `apps/agent/fixtures/agent-workflow.ts` | **KEEP** — Transitive consumer |
| `testing/ci/case-reporter.cjs` | CI Utility | JSONL test reporter cho runner | `scripts/ci/run-regression.cjs` | **KEEP** — Active CI utility |
| `testing/ci/regression-selection.test.cjs` | CI Guard | 6 guard kiểm chứng 2-tier runner & fail-closed | Chạy kiểm chứng CI/local | **KEEP** — Active runner guard |
| `scripts/ci/{run-regression.cjs,local-quality.cjs,REGRESSION.md,policy.test.py,release-evidence.py,staging-integration.sh}` | CI Utilities | Runner 2 tier, policy test, release evidence, staging check | `package.json`, `.github/workflows/ci.yml`, `.githooks/*` | **KEEP** — Core CI/CD infrastructure |
| `deploy/deploy-azure.test.sh` | CI Guard | Kiểm chứng script deploy Azure | `.github/workflows/ci.yml` | **KEEP** — Active CI job |

---

## D. Các Assertion được chuyển (TRANSFER)

| File cũ | File mới | Assertion | Nghiệp vụ |
|---|---|---|---|
| `apps/api/inline-tests/modules/ingredient/__tests__/ingredient-cost.unit.test.mjs` | `apps/api/tests/inventory-consistency.test.cjs:421-513` | `normalizeUnitString`, `getUnitConversionFactor`, `convertToBaseQuantity` (kg/l/lít/mg + reject g→ml HTTP 400); `calculateMovingAverageCost` (0, âm, nhiều đợt nhập); `sortBatchesForFifo` (có HSD trước null); `allocateFifoBatches` (phân bổ 2 lô + reject thiếu lô HTTP 400); `calculateRecipeCost` (loại `isOptional`, chia `yieldQuantity`, cảnh báo `<30%` margin); `calculateOrderItemCostSnapshot` (có recipe + topping và fallback `costPrice`) | Đổi đơn vị nguyên liệu, giá vốn bình quân gia quyền, FEFO/FIFO, giá vốn công thức & đơn hàng (`29/29 PASS`) |

---

## E. Cấu trúc thư mục sau khi dọn dẹp (Filesystem thực tế)

```text
apps/api/tests/ (30 files)
  agent-frontend-summary-contract.test.cjs
  auth-registration.test.cjs
  auth-security-rc1.test.cjs
  in-process-http.cjs
  inventory-consistency.test.cjs
  inventory-core.test.cjs
  kt02-production-retry.test.cjs
  lot-expiry.test.cjs
  order-after-commit.test.cjs
  order-remake-direct.test.cjs
  order-submission.test.cjs
  p1-tool-registry.test.cjs
  pr-reconciliation-restore.test.cjs
  product-test-harness.cjs
  product-validation.test.cjs
  purchase-intelligence.test.cjs
  purchase-receipt-validation.test.cjs
  purchasing-f2-reorder-eligibility.test.cjs
  security-round2.test.cjs
  shipment-admin.test.cjs
  shipment-cod-settlement.test.cjs
  shipment-courier-customer.test.cjs
  shipment-state-machine.test.cjs
  simulation-restore-batch.test.cjs
  staff-po-receipt-context.test.cjs
  system-setting-store-email.postgres.cjs
  system-setting-store-email.test.cjs
  technical-kt-core.cafedb.cjs
  test-db-security.test.cjs
  vietqr-sepay-webhook.test.cjs

apps/agent/tests/ (13 files)
  act-real-graph-registry.test.cjs
  d4-live-planning-evidence-policy-guard.test.cjs
  internal-auth.test.cjs
  langgraph-backend-risk-safety.test.cjs
  mock-agent-workflow.test.cjs
  perception-graph-safety.test.cjs
  perception-per01-per03-per04-per07-per10.test.cjs
  postgres-agent-checkpoint.test.cjs
  principal-guards.test.cjs
  security-auth-approval.test.cjs
  security-g2-audit-guard.test.cjs
  security-g2-hardening.test.cjs
  security-tool-boundaries.test.cjs

apps/web/tests/ (4 files)
  home.test.cjs
  recipe-admin.test.cjs
  stocktake-admin.test.cjs
  storefront.test.cjs

apps/api/fixtures/ (3 files)
  workflows/business-service.ts
  workflows/contracts.ts
  workflows/mock-repository.ts

apps/agent/fixtures/ (3 files)
  agent-workflow.ts
  mock-agent.repository.ts
  mock-llm-provider.ts

testing/ (2 files)
  ci/case-reporter.cjs
  ci/regression-selection.test.cjs

scripts/ci/ (7 files)
  REGRESSION.md
  __pycache__/reuse-check.cpython-312.pyc
  local-quality.cjs
  policy.test.py
  release-evidence.py
  run-regression.cjs
  staging-integration.sh
```

### Trả lời bắt buộc Phase 11 (10 câu hỏi nghiệm thu)

1. **Tổng file thực tế trong 3 thư mục tests**: **47 file** (giảm từ 165 → 47, `-118` file).
2. **Tổng file `.test.cjs`**: **43 file** (API: 26, Agent: 13, Web: 4).
3. **Tổng file ngoài `.test.cjs` trong 3 thư mục tests**: **4 file** (API: 4, Agent: 0, Web: 0).
4. **Mục đích từng file ngoài `.test.cjs`**: `in-process-http.cjs` (helper HTTP in-process), `product-test-harness.cjs` (helper harness/transpile cache), `system-setting-store-email.postgres.cjs` (DEFER — untracked user PG test), `technical-kt-core.cafedb.cjs` (DEFER — modified user cafedb script).
5. **Consumer**: `in-process-http.cjs` ← 11 suite chính thức; `product-test-harness.cjs` ← 3 suite chính thức (`lot-expiry`, `order-submission`, `product-validation`); 2 file DEFER ← người dùng (chưa commit).
6. **Còn script E2E lịch sử không?**: **Không** (đã xóa 100% — trừ 1 file `technical-kt-core.cafedb.cjs` bị khóa bởi DEFER do thay đổi chưa commit của người dùng).
7. **Còn script phase cũ không?**: **Không** (đã xóa toàn bộ `phase1-*`, `phase-v-*`, `phase-viii-*`, `agent130-*`, `exp-*`, `ai-ln-*`, `session-d4-*`, `perception-per*` non-suite).
8. **Còn Mock hoặc Fixture mồ côi không?**: **Không** (đã xóa 3 API workflow mock mồ côi, 3 Agent harness mồ côi, 244 JSON `exp-strict-acceptance-gate`, `CORE-COVERAGE.md`, `artifact-path.cjs`; 6 fixture còn lại đều có consumer runtime/test đã xác minh).
9. **Còn script cafedb không cần thiết không?**: **Chỉ còn 1 file DEFER** (`technical-kt-core.cafedb.cjs`) do chứa thay đổi chưa commit của người dùng; toàn bộ các file `.cafedb.cjs` khác đã bị xóa trực tiếp.
10. **Còn file DEFER không và vì sao?**: **Có 2 file** (`apps/api/tests/system-setting-store-email.postgres.cjs` `[??]` và `apps/api/tests/technical-kt-core.cafedb.cjs` `[ M]`) — bị chặn xóa bởi SCOPE LOCK AC33 (không tự ý xóa thay đổi chưa commit của người dùng khi chưa được xác nhận).

---

## F. Kết quả nghiệm thu (AC01–AC35 & Trạng thái tách biệt)

| Kiểm tra Runtime / Static | Suites / Scope | PASS | FAIL | SKIP / TODO / CANCEL | Duration | Exit Code | Trạng thái |
|---|---|---:|---:|---:|---:|---:|---|
| `git diff --check` | Working tree | 1 | 0 | 0 | <1s | 0 | `PASS_STATIC` |
| `node --check scripts/ci/run-regression.cjs` | Runner syntax | 1 | 0 | 0 | <1s | 0 | `PASS_STATIC` |
| `node --test testing/ci/regression-selection.test.cjs` | 6 runner guards | 6 | 0 | 0 | 16,2s | 0 | `PASS_RUNTIME` |
| `python -B scripts/ci/policy.test.py` | 10 CI policies | 10 | 0 | 0 | 0,06s | 0 | `PASS_STATIC` |
| `npm run check-types --workspaces --if-present` | 5 workspaces | 5 | 0 | 0 | 680s (parallel) | 0 | `PASS_STATIC` |
| `npm run lint --workspaces --if-present` | 6 workspaces | 6 (0 error) | 0 | 0 | 679s (parallel) | 0 | `PASS_STATIC` |
| `npm run build --workspaces --if-present` | 5 workspaces (`agent`, `api`, `web` vite 16,6s, `database`, `types`) | 5 | 0 | 0 | 323s | 0 | `PASS_RUNTIME` |
| `npm run test:smoke` | 7 suites | 28 | 0 | 0 | 46,55s | 0 | `PASS_RUNTIME` |
| `npm run test:full` (disposable PG `cafe_cleanup_pg_disposable`, `127.0.0.1:56984`, `cafe_cleanup_test`) | 43 suites | **345** | **0** | **0** | **153,50s** | **0** | **`PASS_RUNTIME`** |

| Nhóm AC | Trạng thái | Bằng chứng |
|---|---|---|
| `AC01`–`AC13`, `AC30`, `AC33`–`AC35` | **PASS** (2 file DEFER có blocker rõ ràng) | Kiểm kê đủ 165 + 313 file; xóa trực tiếp 371 file dư thừa (118 trong 3 thư mục tests + 253 ngoài tests); 0 dead ref; 0 backup/archive; 0 mất thay đổi chưa commit (2 file DEFER được giữ nguyên và giải trình); `git diff --check` PASS |
| `AC14`–`AC20` | **PASS** | Chuyển toàn bộ unit test `ingredient-cost.unit.test.mjs` vào `inventory-consistency.test.cjs`; giữ 9/9 ranh giới bảo mật, 2/2 PG suite, 22 nhóm nghiệp vụ; 0 sửa production; `cafe_postgres` không bị tác động |
| `AC21`–`AC28`, `AC31`, `AC32` | **PASS** | Chỉ còn 2 tier (`smoke`, `full`), `smoke` ⊂ `full`, Smoke 28/28 PASS, Full 345/345 PASS (`153,50s`), Guards 6/6 PASS, Policy 10/10 PASS, ESLint 0 error (6/6), TypeScript PASS (5/5), 4 Quality Gate & Release Integrity bảo toàn |
| `AC29` | **PASS_RUNTIME (workspaces) / PARTIAL (Turbo DLL lock)** | 5/5 workspace build PASS (`323s`, exit 0); `ENV-WIN-PRISMA-01` (Windows DLL lock khi chạy Turbo `prisma generate` cùng dev server) được giữ nguyên phân loại `BLOCKED_ENVIRONMENT` |

| Hạng mục tách biệt | Trạng thái | Ghi chú |
|---|---|---|
| `TEST_SOURCE_CLEANUP` | **PASS_RUNTIME** | 165 → 47 file trong 3 thư mục tests (-71,5%); 122 → 4 non-suite (2 helper + 2 DEFER user uncommitted); 0 dead ref |
| `REGRESSION_CONSOLIDATION` | **PASS_RUNTIME** | 43 official suites, 345/345 PASS (`153,50s`), Smoke 28/28 PASS, 2 tier duy nhất |
| `ORPHAN_FILE_CLEANUP` | **PASS_STATIC** | 253 file orphan ngoài tests đã xóa sạch (`inline-tests`, `exp-strict-acceptance-gate`, 6 fixture mồ côi, `CORE-COVERAGE.md`, `artifact-path.cjs`) |
| `LOCAL_QUALITY_GATE` | **PASS_RUNTIME** | Smoke 28/28, Full 345/345 (disposable PG), Guards 6/6, Policy 10/10, ESLint 0 error, TypeScript 5/5 PASS |
| `BUILD_RUNTIME` | **PASS_RUNTIME (workspaces)** | 5/5 workspace builds PASS (`323s`); Turbo `prisma generate` trên Windows vẫn phụ thuộc `ENV-WIN-PRISMA-01` nếu dev server đang chạy |
| `CI_POLICY` | **PASS_STATIC** | `policy.test.py` 10/10 PASS, `regression-selection.test.cjs` 6/6 PASS |
| `GITHUB_ACTIONS_RUNTIME` | **NOT_RUN** | Không push/trigger theo SCOPE LOCK |
| `STAGING_RUNTIME` | **NOT_RUN** | Không deploy theo SCOPE LOCK |
| `DEPLOYMENT_RUNTIME` | **NOT_RUN** | Không deploy Azure theo SCOPE LOCK |


---

# Final Dependency Cleanup & Regression Hardening

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (toàn bộ production source và thay đổi chưa commit ngoài phạm vi được bảo toàn 100%, không commit/push/deploy, không tạo backup/archive)
- **Kết quả chính**:
  - Xử lý dứt điểm **2/2 file DEFER** (`0` file DEFER còn lại).
  - Gỡ bỏ **3 devDependency kiểm thử dư thừa** (`@playwright/test`, `playwright`, `c8`; `-36` gói khỏi `package-lock.json`, `lock_hits: []`).
  - Hợp nhất **3 suite chồng chéo ngoài Core** (`security-g2-audit-guard`, `perception-per01-per03-per04-per07-per10`, `home`) và đưa `system-setting-store-email.postgres.test.cjs` vào Regression Runner chính thức.
  - Cứng hóa toàn diện `scripts/ci/run-regression.cjs` (`FIX-01`..`FIX-04`), `scripts/ci/local-quality.cjs`, và DB identity guard bên trong cả 3 suite PostgreSQL.

---

## A. Bảng so sánh trước và sau

| Chỉ tiêu | Trước | Sau |
|---|---:|---:|
| Tổng file ba thư mục tests | 47 | **43** (`apps/api/tests`: 29, `apps/agent/tests`: 11, `apps/web/tests`: 3) |
| Official Suite | 43 | **41** (27 API + 11 Agent + 3 Web; gồm 3 suite PostgreSQL chính thức) |
| Full TestCase | 345 | **352** (352/352 PASS, +7 BE-04 PG, +1 KT04/KT07/KT14 RBAC/input/approval, -1 regex-only UI test) |
| Smoke TestCase | 28 | **28** (28/28 PASS, `28,00s`) |
| Non-suite files | 4 | **2** (`in-process-http.cjs`, `product-test-harness.cjs`) |
| DEFER files | 2 | **0** |
| Active fixtures | 6 | **6** (toàn bộ đã xác minh consumer đang hoạt động) |
| Full Runtime | 153,50s | **294,47s** (chạy song song cùng `lint` + `check-types`, gồm 3 suite PG thực tế trên disposable container) |
| Playwright direct dependency | Có (`@playwright/test`, `playwright`) | **Không** (đã gỡ cùng `c8`; 0 lockfile hits) |
| ESLint errors | 0 | **0** (6/6 workspaces PASS) |

---

## B. Xử lý 2 file DEFER (Phase 1 & Phase 2)

### B.1. Phase 1 — `apps/api/tests/system-setting-store-email.postgres.cjs` → `apps/api/tests/system-setting-store-email.postgres.test.cjs`

- Chuyển toàn bộ 6 kịch bản PostgreSQL thực tế (AC05, AC06, AC07a advisory lock contention, AC07b 5-round concurrent activation vs manual update, AC08 rollback + giải phóng lock, AC09 thiếu bảng `PurchaseOrderEmailAccount`) sang suite chính thức `apps/api/tests/system-setting-store-email.postgres.test.cjs` (tự động nhận diện `postgres: true` & `exclusive: true` trong `run-regression.cjs`).
- Sử dụng `CAFE_REGRESSION_PG_URL` (không hardcode cổng `55444` hay DB `be04_isolated_test`, không `skip`, không tự bootstrap schema trên `public`).
- Xác minh DB identity (`SELECT current_database()`, từ chối `cafedb` và host không phải loopback).
- AC09 mô phỏng thiếu bảng trong schema cô lập riêng `be04_ac09_<uuid>` (chỉ tạo `SystemSetting`, chạy tiến trình con với `?schema=...`, `DROP SCHEMA ... CASCADE` trong `finally`) — không bao giờ phá schema `public` dùng chung.
- Sau khi `system-setting-store-email.postgres.test.cjs` PASS 7/7 (`18,92s`), đã xóa trực tiếp file `apps/api/tests/system-setting-store-email.postgres.cjs` cũ.

### B.2. Phase 2 — Ma trận đối chiếu `apps/api/tests/technical-kt-core.cafedb.cjs`

| KT ID | Hành vi | Assertion chính | Suite thay thế | Quyết định |
|---|---|---|---|---|
| `KT01` | Mất kết nối PG giữa giao dịch, rollback & reconcile | Không commit dở dang, retry cùng `requestId` chỉ ghi 1 bút toán | `inventory-consistency.test.cjs`, `kt02-production-retry.test.cjs` | COVERED |
| `KT03` | Hai writer đồng thời trên cùng lô | Row lock chống lost update, tổng tồn khớp | `inventory-consistency.test.cjs`, `simulation-restore-batch.test.cjs` | COVERED |
| `KT04` | Replay cùng `requestId`, đổi body 409, STAFF import 403 (diff chưa commit) | Replay `replayed: true`, đổi body 409, STAFF 403 trên `/ingredients/:id/import` | `inventory-consistency.test.cjs:515-630` | **TRANSFER** (RBAC `/ingredients/:id/import`) + COVERED |
| `KT05` | Kill process precommit / mất ack postcommit | Rollback precommit, replay postcommit an toàn | `inventory-consistency.test.cjs`, `postgres-agent-checkpoint.test.cjs`, `mock-agent-workflow.test.cjs` | COVERED |
| `KT06` | Webhook giả mạo bị từ chối (diff bỏ VNPay) | Sai chữ ký/số tiền/replay không đổi trạng thái thanh toán | `vietqr-sepay-webhook.test.cjs` | COVERED |
| `KT07` | Phân quyền ingredient, input lỗi 400, duyệt adjustment & replay (diff chưa commit) | STAFF 403 `/import`, `/internal-use`, `/adjustments/:id/approve`; 400 cho quantity ≤ 0 / empty purpose / measuredQuantity < 0; STAFF tạo draft 201 `PENDING`; ADMIN duyệt 200 `COMPLETED` + replay `replayed: true` | `inventory-consistency.test.cjs:515-630` | **TRANSFER** |
| `KT08` | ADMIN được giao kiểm kê không tự duyệt | Self-approval 403 | `security-auth-approval.test.cjs`, `security-round2.test.cjs` | COVERED |
| `KT09` | Số lượng âm/0/NaN/Infinity/đơn vị sai | Từ chối 400 trước khi ghi | `inventory-consistency.test.cjs`, `purchase-receipt-validation.test.cjs` | COVERED |
| `KT10` | Bảo toàn thập phân 3 chữ số & chặn tràn số | Chính xác decimal, reject overflow | `inventory-core.test.cjs`, `purchase-receipt-validation.test.cjs` | COVERED |
| `KT12` | Stale cursor trả 409 | Không ghi đè cursor mới hơn | `inventory-consistency.test.cjs`, `pr-reconciliation-restore.test.cjs` | COVERED |
| `KT13` | `DISPATCH_UNKNOWN` replay & chặn gửi lại 409 | Không gửi trùng, giữ 1 attempt | `mock-agent-workflow.test.cjs`, `internal-auth.test.cjs` | COVERED |
| `KT14` | Chặn STAFF tạo correction bút toán (403) | STAFF 403 `/ingredients/:id/transactions/:txId/corrections` | `inventory-consistency.test.cjs:515-630` | **TRANSFER** (HTTP RBAC) |
| `KT15` | Replay nhiều lần cùng `requestId` | 1 bút toán duy nhất | `inventory-consistency.test.cjs`, `simulation-restore-batch.test.cjs` | COVERED |
| `KT16` | Bỏ qua client clock giả mạo | Thứ tự do DB quyết định | `inventory-consistency.test.cjs` | COVERED |

- **Lưu ý phân quyền**: `apps/api/src/modules/ingredient/ingredient.route.ts` (dòng 40, 50, 86, 146–147) được giữ nguyên `READ_ONLY`. Test chuyển giao xác minh đúng chính sách hiện hành của production; yêu cầu mở quyền nhập kho/xuất nội bộ cho STAFF là vấn đề nghiệp vụ riêng chưa được xác nhận.
- Sau khi `inventory-consistency.test.cjs` PASS 30/30, đã xóa trực tiếp `apps/api/tests/technical-kt-core.cafedb.cjs`.

---

## C. Tinh gọn 17 suite ngoài Core, Fixture, Dependency & Runner Hardening

### C.1. File đã xóa (5 file + 1 thư mục cache)

- `apps/api/tests/system-setting-store-email.postgres.cjs` (thay bằng `system-setting-store-email.postgres.test.cjs`)
- `apps/api/tests/technical-kt-core.cafedb.cjs` (đã chuyển assertion KT04/KT07/KT14 sang `inventory-consistency.test.cjs`)
- `apps/agent/tests/security-g2-audit-guard.test.cjs` (gộp nguyên vẹn 2 test SEC-11 vào `security-g2-hardening.test.cjs`)
- `apps/agent/tests/perception-per01-per03-per04-per07-per10.test.cjs` (gộp nguyên vẹn 7 test `analyzeInventoryPerception` vào `perception-graph-safety.test.cjs`)
- `apps/web/tests/home.test.cjs` (gộp 6 test hành vi `HomePage` vào `storefront.test.cjs`; bỏ 1 test chỉ regex chuỗi mã nguồn)
- `scripts/ci/__pycache__/` (Python bytecode cache không được Git theo dõi)

### C.2. File đã chỉnh sửa / tạo mới

- `apps/api/tests/system-setting-store-email.postgres.test.cjs` (tạo mới: BE-04 PG AC05–AC09 với disposable guard + isolated schema cho AC09)
- `apps/api/tests/inventory-consistency.test.cjs:515-630` (bổ sung test chuyển giao KT04/KT07/KT14)
- `apps/api/tests/pr-reconciliation-restore.test.cjs:7-13,37-38` (bỏ fallback đọc `apps/api/.env`, thêm guard `CAFE_REGRESSION_PG_URL` + loopback + `SELECT current_database() !== 'cafedb'`)
- `apps/api/tests/simulation-restore-batch.test.cjs:5-11,28-29` (thêm guard `CAFE_REGRESSION_PG_URL` + loopback + `SELECT current_database() !== 'cafedb'`)
- `apps/agent/tests/security-g2-hardening.test.cjs:161-202` (hợp nhất SEC-11 default-off audit guard)
- `apps/agent/tests/perception-graph-safety.test.cjs:188-281` (hợp nhất PER-01/03/04/07/09/10 unit contract)
- `apps/web/tests/storefront.test.cjs:84-187` (hợp nhất 6 test hành vi `HomePage`)
- `scripts/ci/run-regression.cjs` (`FIX-01`: bắt buộc đủ Smoke suite cho cả `smoke` và `full`; `FIX-02`: kiểm tra protocol/loopback/chặn `cafedb`/`production`/`prod` không log credential; `FIX-03`: dọn file `.tmp` theo batch trong `finally`; `FIX-04`: fail-closed missing reporter, invalid JSONL, child process error, skip/todo/cancelled/zero-test)
- `testing/ci/regression-selection.test.cjs` (7/7 guard PASS: thêm guard missing smoke trên `full`, guard chặn `cafedb`/non-loopback/malformed không rò rỉ secret, guard dọn file `.tmp`)
- `scripts/ci/local-quality.cjs` (báo lỗi rõ trước khi chạy Full nếu thiếu `CAFE_REGRESSION_PG_URL`, không chạy Full hai lần)
- `apps/api/package.json:6` (gỡ cờ lỗi thời `--ignore-pattern inline-tests`)
- `package.json`, `package-lock.json` (gỡ `@playwright/test`, `playwright`, `c8` bằng `npm uninstall`, loại 36 gói dư thừa)

### C.3. Consumer được bảo toàn (100% file ngoài `.test.cjs` còn lại)

- `apps/api/tests/in-process-http.cjs` ← 11 suite chính thức (`auth-registration`, `inventory-consistency`, `internal-auth`, `security-auth-approval`, ...)
- `apps/api/tests/product-test-harness.cjs` ← `lot-expiry.test.cjs`, `order-submission.test.cjs`, `product-validation.test.cjs`
- `apps/api/fixtures/workflows/{business-service.ts,contracts.ts,mock-repository.ts}` ← `apps/agent/tests/mock-agent-workflow.test.cjs`
- `apps/agent/fixtures/{agent-workflow.ts,mock-agent.repository.ts,mock-llm-provider.ts}` ← `act-real-graph-registry`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `security-tool-boundaries`
- `testing/ci/case-reporter.cjs` ← `scripts/ci/run-regression.cjs`
- `scripts/ci/{run-regression.cjs,local-quality.cjs,REGRESSION.md,policy.test.py,release-evidence.py,staging-integration.sh}` ← `package.json`, `.github/workflows/ci.yml`, `.githooks/*`
- `.gitignore`, `.dockerignore`: giữ nguyên các ignore pattern phòng ngừa hợp lệ (`playwright-report/`, `coverage/`, ...); `.gitattributes` giữ nguyên trạng thái đã bỏ 3 dòng lỗi thời.

---

## D. Kết quả nghiệm thu cuối cùng & Phân loại trạng thái

| Kiểm tra | Phạm vi | Kết quả | Duration | Trạng thái |
|---|---|---|---:|---|
| `git diff --check` | Working tree | 0 lỗi whitespace/conflict | 12s | `PASS_STATIC` |
| `node --check scripts/ci/run-regression.cjs` & `local-quality.cjs` | Syntax | Exit 0 | <1s | `PASS_STATIC` |
| `node --test testing/ci/regression-selection.test.cjs` | 7 runner guards | **7/7 PASS** | 25,2s | `PASS_RUNTIME` |
| `python -B scripts/ci/policy.test.py` | 10 CI policies | **10/10 PASS** | 0,06s | `PASS_STATIC` |
| `npm run check-types --workspaces --if-present` | 5 workspaces | **5/5 PASS** | 337s (parallel) | `PASS_STATIC` |
| `npm run lint --workspaces --if-present` | 6 workspaces | **6/6 PASS (0 errors)** | 390s (parallel) | `PASS_STATIC` |
| `npm run build` (Turbo root build) | `@cafe-project/database#generate` | `EPERM` rename `query_engine-windows.dll.node` do dev server sống của người dùng đang giữ DLL (PIDs sống xác minh tại thời điểm chạy: `11784` `turbo run dev`, `9868`/`2384` `nodemon`/`node src/index.ts`, `4692`/`22704` `tsx watch src/index.ts`, `15656` `vite`, `16136` `tsc --watch`). Không tự ý dừng dev server. | 100,8s | `BLOCKED` (`BLOCKED_ENVIRONMENT`) |
| `npm run test:smoke` | 7 suites | **28/28 PASS** (0 fail/skip/todo/cancel) | 28,00s | `PASS_RUNTIME` |
| `npm run test:full` (disposable PG `cafe_final_pg_disposable` `127.0.0.1:56985/cafe_final_regression_test`, đã `docker rm -f` sau chạy; `cafe_postgres` không bị chạm) | 41 suites (gồm 3 PG suites) | **352/352 PASS** (0 fail/skip/todo/cancel) | 294,47s (parallel) | `PASS_RUNTIME` |
| GitHub Actions / Staging / Azure Deploy | Remote CI/CD | Chưa thực thi (không push/deploy theo SCOPE LOCK) | — | `NOT_RUN` |

### Vấn đề còn tồn tại

- `ENV-WIN-PRISMA-01` (`BLOCKED_ENVIRONMENT`, `turbo.json:19-21`): `npm run build` tại root qua Turbo bị khóa tệp `node_modules/.prisma/client/query_engine-windows.dll.node` bởi stack `turbo run dev` sống của người dùng (PIDs `11784`, `2384`, `22704`). Cần người dùng xác nhận dừng dev server rồi chạy lại `npm run build` để nghiệm thu Turbo build cục bộ.
- `CI-RUNTIME-01` (`NOT_RUN`, `.github/workflows/ci.yml`): GitHub Actions, Staging và Azure Deployment chưa chạy thực tế.


---

# Final Regression Optimization & CI/CD Sign-Off

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Git HEAD**: `7767874` (Node.js `v24.21.0`, npm `11.19.0`)
- **Kết luận tổng quan**: Bộ kiểm thử đã ổn định ở mức **41 Official Regression Suites / 352 TestCases** (Smoke: **28 TestCases**). Toàn bộ 41 suite đã được rà soát từng nhóm nghiệp vụ và ranh giới bảo mật; không xóa ép xuống 193–220 TestCases vì 15 suite ngoài 26 Core bảo vệ các module độc lập không có test thay thế (Shipment state machine/admin/COD/courier, Purchase Intelligence, Agent Frontend Summary contract, BE-04 Store Email unit + PG, Storefront/Home, 4 ranh giới Security bổ sung, và 2 suite PostgreSQL restore/reconciliation).

---

## A. Tổng hợp trước và sau

| Chỉ tiêu | Ban đầu | Trước phase cuối | Sau phase cuối |
|---|---:|---:|---:|
| Official Suite | 117 | 41 | **41** (27 API + 11 Agent + 3 Web) |
| Full TestCase | 1018 | 352 | **352** (352/352 PASS) |
| Smoke TestCase | 27 | 28 | **28** (28/28 PASS, 7 suites ⊂ Full) |
| File trong ba thư mục tests | 165 | 43 | **43** (`api`: 29, `agent`: 11, `web`: 3) |
| Active Fixture | 253+ | 6 | **6** (0 orphan) |
| Active Helper | 6+ | 2 | **2** (`in-process-http.cjs`, `product-test-harness.cjs`) |
| DEFER File | 2 | 0 | **0** |
| Full Runtime | 582,16s | 294,47s | **113,49s** median (3 lượt standalone trên disposable PG) |
| Smoke Runtime | 63,7s | 28,00s | **15,14s** median (3 lượt standalone) |
| ESLint errors | 8 | 0 | **0** (6/6 workspaces PASS) |

- **Điều kiện benchmark**: Đo tuần tự bằng Node.js `v24.21.0`, `--test-concurrency=4`, trên disposable PostgreSQL `postgres:15-alpine` (`cafe_bench_pg_disposable`, `127.0.0.1:56986`), không chạy song song build/lint/check-types. Lưu ý: dev server stack của người dùng (`turbo run dev`) đang chạy trên máy trong suốt quá trình đo; không tự ý dừng dev server.

---

## B. Phân loại & Kiểm kê TestCase (FINAL-01)

- **26 Core Suites (193+ TestCases)**: Giữ nguyên 100% làm nền tảng (`auth-registration`, `auth-security-rc1`, `inventory-consistency`, `inventory-core`, `kt02-production-retry`, `lot-expiry`, `order-after-commit`, `order-remake-direct`, `order-submission`, `p1-tool-registry`, `product-validation`, `purchase-receipt-validation`, `purchasing-f2-reorder-eligibility`, `security-round2`, `staff-po-receipt-context`, `test-db-security`, `vietqr-sepay-webhook`, `act-real-graph-registry`, `d4-live-planning-evidence-policy-guard`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `postgres-agent-checkpoint`, `principal-guards`, `recipe-admin`, `stocktake-admin`).
- **4 Security Suites ngoài Core**: `internal-auth`, `security-auth-approval`, `security-g2-hardening` (đã gộp `security-g2-audit-guard`), `security-tool-boundaries` — mỗi suite bảo vệ ranh giới SEC-01..SEC-12 độc lập (**KEEP**).
- **3 PostgreSQL Integration Suites**: `pr-reconciliation-restore`, `simulation-restore-batch`, `system-setting-store-email.postgres` — kiểm chứng transaction, FEFO restore, advisory lock và concurrency thực tế trên PostgreSQL (**KEEP**).
- **8 Suite nghiệp vụ ngoài Core**: `agent-frontend-summary-contract`, `purchase-intelligence`, `shipment-admin`, `shipment-cod-settlement`, `shipment-courier-customer`, `shipment-state-machine`, `system-setting-store-email`, `storefront` (đã gộp `home`) — mỗi suite bảo vệ module production riêng chưa có trong 26 Core (**KEEP**).
- **TestCase đã loại bỏ ở phase trước đó**: Đã hợp nhất xong ở đợt trước (`security-g2-audit-guard`, `perception-per01-per03-per04-per07-per10`, `home`, `technical-kt-core.cafedb`, `system-setting-store-email.postgres.cjs`); không phát hiện thêm TestCase `REDUNDANT`/`OBSOLETE` mới trong 41 suite hiện tại.

### Ma trận bảo vệ nghiệp vụ (Phase 2)

| Nghiệp vụ | Suite bảo vệ | Production symbol | Trạng thái |
|---|---|---|---|
| Tài khoản & phân quyền | `auth-registration`, `auth-security-rc1`, `product-validation`, `internal-auth`, `security-auth-approval` | `auth.service.ts`, `auth.middleware.ts`, `product.service.ts` | `PASS_RUNTIME` |
| Sản phẩm & nguyên liệu | `product-validation`, `recipe-admin`, `lot-expiry`, `inventory-consistency` | `product.validator.ts`, `unit-conversion.ts`, `ingredient-cost.utils.ts` | `PASS_RUNTIME` |
| Bán hàng & thanh toán | `order-submission`, `order-after-commit`, `order-remake-direct`, `vietqr-sepay-webhook`, `shipment-*` | `order.service.ts`, `payment.service.ts`, `shipment-state-machine.ts` | `PASS_RUNTIME` |
| Tồn kho & kiểm kê | `inventory-core`, `inventory-consistency`, `stocktake-admin`, `security-round2`, `simulation-restore-batch` | `inventory.repository.ts`, `ingredient.route.ts`, `stocktake.service.ts` | `PASS_RUNTIME` |
| Mua hàng | `purchase-receipt-validation`, `purchasing-f2-reorder-eligibility`, `purchase-intelligence`, `staff-po-receipt-context`, `pr-reconciliation-restore` | `purchase.service.ts`, `purchase.validator.ts`, `automatic-purchase-draft.service.ts` | `PASS_RUNTIME` |
| AI Agent & LangGraph | `act-real-graph-registry`, `d4-live-planning-evidence-policy-guard`, `langgraph-backend-risk-safety`, `mock-agent-workflow`, `perception-graph-safety`, `postgres-agent-checkpoint`, `principal-guards`, `security-tool-boundaries`, `agent-frontend-summary-contract` | `agent-workflow.ts`, `read-only-graph.ts`, `tool-registry.ts`, `inventory-perception.ts` | `PASS_RUNTIME` |
| Cài đặt & Email | `system-setting-store-email`, `system-setting-store-email.postgres` | `system-setting.service.ts`, `email-account.repository.ts` | `PASS_RUNTIME` |

---

## C & D. Fixture, Helper và File còn lại (FINAL-02 & Phase 11)

- **Dependency Graph Fixture**:
  - `apps/agent/tests/{act-real-graph-registry,langgraph-backend-risk-safety,mock-agent-workflow,perception-graph-safety,security-tool-boundaries}.test.cjs` → `apps/agent/fixtures/agent-workflow.ts` → `mock-agent.repository.ts`, `mock-llm-provider.ts`.
  - `apps/agent/tests/mock-agent-workflow.test.cjs` → `apps/api/fixtures/workflows/{business-service.ts,mock-repository.ts}` → `contracts.ts`.
- **File ngoài `.test.cjs` còn lại**:
  - `apps/api/tests/in-process-http.cjs` (Helper — 11 suite dùng)
  - `apps/api/tests/product-test-harness.cjs` (Helper — 3 suite dùng, đã tối ưu lazy getter + transpile cache)
  - 6 Active Fixtures nêu trên (**KEEP** — toàn bộ có test consumer xác thực).
  - `testing/ci/case-reporter.cjs` (CI JSONL reporter — `scripts/ci/run-regression.cjs` dùng)
  - `scripts/ci/{local-quality.cjs,policy.test.py,REGRESSION.md,release-evidence.py,run-regression.cjs,staging-integration.sh}` (Core CI/CD scripts).
- **Tổng số file thực tế**: `apps/api/tests` = **29**, `apps/agent/tests` = **11**, `apps/web/tests` = **3**, `apps/api/fixtures` = **3**, `apps/agent/fixtures` = **3**, `testing` = **2**, `scripts/ci` = **6** (`0` file mồ côi, `0` DEFER).

---

## E. Performance Report (FINAL-04)

| Tier | Run 1 | Run 2 | Run 3 | Median | Min | Max | Suites / Cases |
|---|---:|---:|---:|---:|---:|---:|---|
| **Smoke** | 42,88s | 13,58s | 15,14s | **15,14s** | 13,58s | 42,88s | 7 / 28 (0 fail) |
| **Full** | 113,49s | 111,53s | 128,16s | **113,49s** | 111,53s | 128,16s | 41 / 352 (0 fail) |

- **Top Bottleneck Suites (Full Run 1)**:
  1. `simulation-restore-batch.test.cjs`: **14,66s** (12 PG test cases + 30-day restore benchmark)
  2. `system-setting-store-email.postgres.test.cjs`: **6,92s** (AC09 isolated schema child process + concurrency)
  3. `internal-auth.test.cjs`: **6,37s** (Express + ts-node transpile + E2E auth pipeline)
  4. `inventory-consistency.test.cjs`: **5,97s** (30 test cases + Express route harness)
  5. `pr-reconciliation-restore.test.cjs`: **5,58s** (real PostgreSQL PR reconciliation)
  - Các mốc `Smoke` (15,14s median ≤ 30s) và `Full` (113,49s median < 120–150s) đều đạt mục tiêu hiệu năng mà không cần nới timeout hay tăng concurrency mạo hiểm.

---

## F. Database Safety (FINAL-03)

- `scripts/ci/run-regression.cjs` từ chối mọi non-PG batch ghi DB (`DATABASE_URL=postgresql://ci_no_write:...@127.0.0.1:1/ci_unreachable`), bắt buộc `CAFE_REGRESSION_PG_URL` hợp lệ (loopback + khác `cafedb`/`production`/`prod`) trước khi chạy 3 suite PG tuần tự.
- **7/7 Runner Guards (`testing/ci/regression-selection.test.cjs`) PASS**: kiểm chứng missing URL, URL sai định dạng, remote hostname, `cafedb`, missing smoke suite trên cả `smoke` & `full`, dọn file `.tmp`, và fail-closed `skip`/`todo`.
- Cả 3 suite PG (`pr-reconciliation-restore`, `simulation-restore-batch`, `system-setting-store-email.postgres`) đều xác minh `SELECT current_database()` tại runtime khác `cafedb` trước khi ghi.
- Disposable container `cafe_bench_pg_disposable` đã được `docker rm -f` sạch sẽ sau benchmark; `cafe_postgres` không bị tác động.

---

## G & H. Quality Gate & CI/CD Status (FINAL-05, FINAL-06, FINAL-07)

| Hạng mục | Trạng thái | Kết quả chi tiết |
|---|---|---|
| `CI_STATIC` | **PASS_STATIC** | `policy.test.py` **10/10 PASS**; `.github/workflows/ci.yml` giữ 4 Quality Gates song song (`build`, `lint`, `test`, `security`), chỉ 2 tier (`smoke`, `full`), release evidence & Azure gate nguyên vẹn |
| `LOCAL_QUALITY_GATE` | **PASS_RUNTIME** | Runner Guards **7/7 PASS**, TypeScript **5/5 PASS**, ESLint **6/6 PASS (0 errors)**, Smoke **28/28 PASS** (median **15,14s**), Full **352/352 PASS** (median **113,49s**), `git diff --check` **PASS**, secret scan **0 hits** |
| `ROOT_BUILD_RUNTIME` | **BLOCKED_ENVIRONMENT** | `npm run build` tại root lỗi `EPERM` tại `@cafe-project/database#generate` (`query_engine-windows.dll.node`) do dev server của người dùng (`turbo run dev`, PIDs `11784`/`2384`/`22704`) đang giữ DLL. Chưa dừng dev server vì chờ Approval Gate. |
| `GITHUB_ACTIONS_RUNTIME` | **NOT_RUN** | Chưa commit/push/trigger workflow theo SCOPE LOCK (chờ phê duyệt người dùng). |
| `STAGING_RUNTIME` | **NOT_RUN** | Chưa deploy theo SCOPE LOCK. |
| `AZURE_DEPLOYMENT_RUNTIME` | **NOT_RUN** | Chưa deploy theo SCOPE LOCK. |

---

## I. Acceptance (AC01–AC45)

- **PASS_RUNTIME**: `AC01`–`AC10`, `AC12`–`AC16`, `AC18`–`AC33`, `AC35`.
- **PASS_STATIC**: `AC11`, `AC17`, `AC36`–`AC43`.
- **BLOCKED_ENVIRONMENT**: `AC34` (`ENV-WIN-PRISMA-01` — cần xác nhận dừng dev server để chạy root `npm run build`).
- **NOT_RUN / BLOCKED_APPROVAL**: `AC44`, `AC45` (GitHub Actions / Staging / Azure chưa chạy; chưa commit/push).

---

## J. Remaining Work & Approval Gates

1. **`ENV-WIN-PRISMA-01`** (`turbo.json:19-21`, `ROOT_BUILD_RUNTIME = BLOCKED_ENVIRONMENT`): Cần người dùng xác nhận tạm dừng dev stack (`turbo run dev`, PIDs `11784`/`2384`/`22704`) để giải phóng Prisma DLL và nghiệm thu `npm run build` tại root.
2. **`CI-RUNTIME-01`** (`.github/workflows/ci.yml`, `GITHUB_ACTIONS_RUNTIME = NOT_RUN`): Sau khi nghiệm thu root build, đề xuất commit các file test/CI trong phạm vi (`apps/api/tests/**`, `apps/agent/tests/**`, `apps/web/tests/**`, `apps/api/package.json`, `package.json`, `package-lock.json`, `scripts/ci/**`, `testing/ci/**`, `docs/_work/test_ci_optimization_final.md`) tách biệt khỏi 80 file production change có sẵn của người dùng, với commit message đề xuất `chore(ci): finalize regression test suite and runner hardening`.


---

# Final Build & CI/CD Acceptance

- **Workspace**: `D:\KLTN\source\cafe-project`
- **Branch hiện tại**: `dateduy` (`origin`: `https://github.com/BlackRed23/cafe-project.git`)
- **Bộ Regression chốt**: **41 official suites**, **352 Full TestCases**, **28 Smoke TestCases**, **2 active helpers**, **6 active fixtures**, **0 DEFER**, **0 orphan files**.

---

## A. TASK 01 — Root Build & Dev Stack Restart

- **Tiến trình dev stack đã dừng (chỉ thuộc `D:\KLTN\source\cafe-project`)**: `11784` (`turbo run dev`), `15656` (`vite.js`), `9868` (`nodemon`), `4692` (`tsx watch`), `16136` (`tsc --watch`), `22368` (`tsx` child). Không dừng `cafe_postgres` (Up 10 hours) hay tiến trình dự án khác; không xóa `node_modules` hay Prisma DLL.
- **Root Build (`npm run build` / `turbo run build`)**:
  - **Exit Code**: `0` (**`PASS_RUNTIME`**)
  - **Turbo Tasks**: `6 successful, 6 total` (`1 cached`: `@cafe-project/types:build`, `5 executed`: `@cafe-project/database:generate` — Prisma Client v6.19.3 generated in 3.65s, `@cafe-project/database:build`, `@cafe-project/agent:build`, `@cafe-project/web:build` Vite 25.40s, `@cafe-project/api:build`)
  - **Tổng thời gian**: `3m32.203s`
- **Khởi động lại Dev Stack (`npm run dev`)**:
  - `@cafe-project/types:dev` (`tsc --watch`): 0 errors.
  - `@cafe-project/agent:dev`: `http://127.0.0.1:5055/health` → `200`.
  - `@cafe-project/web:dev`: `http://localhost:5174/` → `200` (port 5173 đang được tiến trình khác dùng nên Vite tự bind 5174).
  - `@cafe-project/api:dev`: `http://127.0.0.1:5000/health` → `200` (đã xác minh).
  - `cafe_postgres`: `Up 10 hours` (không bị tác động).

---

## B. TASK 02 & TASK 03 — Final Git Diff Review & Commit Dependency Matrix

| Nhóm thay đổi | Số lượng | Chi tiết chính |
|---|---:|---|
| Test changes | 21 | 19 `M` (`*.test.cjs` + `product-test-harness.cjs`), 2 `??` (`system-setting-store-email.test.cjs`, `system-setting-store-email.postgres.test.cjs`) |
| Test deletions | 221 | Toàn bộ script lịch sử/cafedb/ad-hoc/inline-tests và các suite trùng lặp đã hợp nhất |
| Fixture deletions | 262 | `apps/agent/fixtures/exp-strict-acceptance-gate/**`, `apps/web/fixtures/**`, `apps/api/fixtures/workflows/{http,local-state,server,index,provider,tool-mock-services}` |
| CI/CD changes | 15 | `run-regression.cjs`, `local-quality.cjs`, `policy.test.py`, `REGRESSION.md`, `regression-selection.test.cjs`, `.github/workflows/ci.yml`, `.githooks/{pre-commit,pre-push}`, `docker-compose.yml`, xóa `regression-manifest.cjs`, `run-coverage.cjs`, `artifact-path.cjs`, `testing/manifests/*` |
| Dependency changes | 3 | `package.json`, `package-lock.json` (gỡ `@playwright/test`, `playwright`, `c8`), `apps/api/package.json` (gỡ `--ignore-pattern inline-tests`) |
| Git config changes | 1 | `.gitattributes` (bỏ 3 dòng lỗi thời) |
| Documentation changes | 4 | `docs/_work/{test_ci_optimization_final,normalize-ice-ing-a-checkpoint,remove-vnpay-checkpoint}.md`, `docs/system-settings-adversarial-review.md` |
| Production changes có sẵn | 80 | `apps/{api,agent,web}/src/**`, `packages/**` (chưa commit của người dùng; giữ nguyên 100%) |
| Other | 1 | `D apps/api/scripts/e2e-payment-live.ts` |

### Ma trận phụ thuộc Commit (Test/CI → Uncommitted Production)

| Test/CI file | Production dependency chưa commit | Đã commit chưa | Có thể commit riêng không |
|---|---|---|---|
| `system-setting-store-email{.postgres,}.test.cjs` | `system-setting.service.ts` (`STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT`), `system-setting.repository.ts`, `email-account.repository.ts`, `system.prisma` | Chưa | **Không** (CI sẽ fail nếu thiếu production code) |
| `staff-po-receipt-context.test.cjs` | `expiryClassification`, `expiryClassificationRequired` trong `purchase` service/schema | Chưa | **Không** |
| `security-round2.test.cjs` | `receivePurchaseRequestSchema` (`batches`), `emailSentAt`, `ACTIVE_PURCHASE_REQUEST_STATUSES` | Chưa | **Không** |
| `inventory-consistency.test.cjs` | `ingredient-cost.utils.ts`, `unit-conversion.ts`, `ingredient.route.ts`, `ingredient.validator.ts` | Chưa | **Không** |
| `shipment-*.test.cjs`, `vietqr-sepay-webhook.test.cjs` | `shipment-state-machine.ts`, `payment-refund.service.ts`, `payment.service.ts`, `payment.route.ts` (loại bỏ VNPay) | Chưa | **Không** |
| `agent-frontend-summary-contract.test.cjs`, `purchase-intelligence.test.cjs` | `agent-frontend-summary.route.ts`, `purchase-intelligence.service.ts`, `purchase.prisma` | Chưa | **Không** |
| `product-validation.test.cjs` | `product.service.ts` (`forReader`) | Chưa | **Không** |
| `scripts/ci/**`, `testing/ci/**`, `.github/workflows/ci.yml`, `package*.json` | Không phụ thuộc symbol mới; runner tự động phát hiện 41 suite | N/A | **Không nên tách** nếu CI chạy Full trên 41 suite |

- **Thứ tự commit đề xuất trên branch `dateduy`**:
  1. **Commit 1 (Production & Schema)**: 80 file production (`apps/{api,agent,web}/src/**`, `packages/**`, `docker-compose.yml`, `apps/api/scripts/e2e-payment-live.ts`, `docs/_work/{normalize-ice-ing-a-checkpoint,remove-vnpay-checkpoint}.md`, `docs/system-settings-adversarial-review.md`).
  2. **Commit 2 (Test, Fixture, Dependency & CI Hardening)**: Toàn bộ thay đổi/xóa trong `apps/{api,agent,web}/tests/**`, `apps/{api,agent,web}/fixtures/**`, `apps/api/inline-tests/**`, `scripts/**`, `testing/**`, `.github/**`, `.githooks/**`, `.gitattributes`, `package.json`, `package-lock.json`, `apps/api/package.json`, `docs/_work/test_ci_optimization_final.md` — message: `chore(ci): finalize regression test suite and runner hardening`.

---

## C. TASK 04 & TASK 05 — CI/CD Pre-Flight & Approval Gate

- **Pre-Flight Check**:
  - 4 Quality Gates song song (`build`, `lint`, `test`, `security`) nguyên vẹn; `policy.test.py` **10/10 PASS**; `regression-selection.test.cjs` **7/7 PASS**.
  - `test` job: chạy `smoke` khi push branch thường (`dateduy`), `full` (với disposable PostgreSQL `initdb`/`pg_ctl` tại cổng `56983`) khi `pull_request` vào `main`/`production`, `push` vào `main`, `schedule`, `release`, `workflow_dispatch`.
  - Docker publish, Release Evidence, Production Release Gate, Staging Integration và Azure Deploy chỉ kích hoạt trên `main` / `production` — push lên branch `dateduy` **không** kích hoạt publish/staging/Azure deploy.
- **Trạng thái cuối cùng**:
  - `REGRESSION_OPTIMIZATION`: **PASS_RUNTIME** (41 suites, 352 Full, 28 Smoke)
  - `LOCAL_QUALITY_GATE`: **PASS_RUNTIME** (Runner Guards 7/7, Policy 10/10, TypeScript 5/5, ESLint 6/6, Smoke median 15.14s, Full median 113.49s)
  - `ROOT_BUILD_RUNTIME`: **PASS_RUNTIME** (`npm run build` 6/6 Turbo tasks PASS, 3m32.2s, exit 0)
  - `GIT_DIFF_REVIEW`: **PASS_STATIC** (`git diff --check` PASS, 0 secrets)
  - `COMMIT_READINESS`: **BLOCKED_APPROVAL** (chờ người dùng xác nhận commit 2 bước trên `dateduy` và push)
  - `GITHUB_ACTIONS_RUNTIME`: **NOT_RUN**
  - `STAGING_RUNTIME`: **NOT_RUN**
  - `AZURE_DEPLOYMENT_RUNTIME`: **NOT_RUN**


---

# Commit Readiness & GitHub Actions Preparation

## TASK 01 — Branch & Working Tree Verification

- **Branch hiện tại**: `dateduy`
- **Upstream**: `origin/dateduy` (`https://github.com/BlackRed23/cafe-project.git`)
- **Ahead / Behind**: `+77 -0` (77 commit cục bộ chưa push trên `origin/dateduy`)
- **Git HEAD**: `7767874` (`7767874f7817375d09530e3abcc7dca010191989`)
- **Staged changes**: `0`
- **Unstaged / Untracked**: **608** entries (`M=103`, `D=496`, `??=9`)
- **Sensitive / generated files trong `git status`**: `0` (`SENSITIVE_OR_GEN: []`)

---

## TASK 02 — Production Change Classification (82 entries: 79 tracked + 3 untracked)

| Nhóm | Số file | Files | Nội dung thay đổi | Dependency | Test liên quan |
|---|---:|---|---|---|---|
| **Database schema & migration** | 5 | `M packages/database/prisma/schema/{order,purchase,system}.prisma`; `?? packages/database/prisma/schema/migrations/20261223133000_purchase_request_item_agent_origin/migration.sql`; `?? packages/database/prisma/schema/migrations/20261224145000_remove_vnpay_payment_method/migration.sql` | Thêm `sourceAuditId`, `actionGraphId`, FK tới `AgentLog`; loại bỏ `VNPAY` khỏi enum `PaymentMethod` | Gốc schema cho API, Agent, Web và Prisma Client | `purchase-intelligence`, `agent-frontend-summary-contract`, `shipment-*`, `vietqr-sepay-webhook` |
| **Payment — VNPay Removal** | 18 | `D apps/api/src/modules/payment/{vnpay.gateway,payment-gateway.config,payment-provider,payment-reconciliation.service}.ts`; `M apps/api/src/modules/payment/{payment-refund.repository,payment-refund.service,payment.controller,payment.repository,payment.route,payment.service,payment.validator}.ts`; `D apps/api/scripts/e2e-payment-live.ts`; `M apps/web/src/{api/payments.api.ts,pages/PaymentResultPage.tsx,pages/MyOrdersPage.tsx,types/order.types.ts,utils/payment.ts}`; `M docker-compose.yml` | Gỡ toàn bộ VNPay gateway/routes/config/UI và biến môi trường `VNPAY_*` | Phụ thuộc `order.prisma` + migration `remove_vnpay_payment_method` | `vietqr-sepay-webhook`, `shipment-*`, `order-after-commit` |
| **Order & Shipment** | 7 | `M apps/api/src/modules/order/{order.repository,order.service,order.validator}.ts`; `M apps/api/src/modules/shipment/shipment-state-machine.ts`; `M apps/web/src/features/sales/SalesCreateOrder.tsx`; `M apps/web/src/features/shipment/CustomerOrderTracking.tsx`; `M apps/web/src/pages/admin/AdminShipmentsPage.tsx` | Bỏ `PaymentMethod.VNPAY`, chỉnh xử lý đơn hàng và UI shipment | Phụ thuộc `order.prisma` + Payment | `order-submission`, `order-after-commit`, `shipment-state-machine`, `shipment-admin`, `shipment-cod-settlement`, `shipment-courier-customer` |
| **Purchasing & AI Agent Lineage** | 18 | `M apps/agent/src/{jobs/inventory-scan.job.ts,services/agent.service.ts,workflows/perception/inventory-perception.ts,workflows/purchasing/graph-purchasing.ts}`; `M apps/api/src/modules/agent/{agent-frontend-summary.route.ts,agent.route.ts,graph-purchasing-admin.ts}`; `M apps/api/src/modules/purchase/{automatic-purchase-draft.service.ts,purchase-intelligence.service.ts,purchase.repository.ts,purchase.service.ts}`; `M apps/web/src/{api/agentWorkspace.api.ts,features/agent/AgentLogDetailModal.tsx,features/agent/agentWorkspace.presentation.ts,pages/admin/AdminAgentLogsPage.tsx,pages/admin/AdminPurchaseRequestDetailPage.tsx,pages/admin/AdminPurchaseRequestsPage.tsx,types/purchaseRequest.types.ts}` | `INVALID_BASE_UNIT`, lịch quét, đề xuất D4, truy vết `sourceAuditId`/`actionGraphId` & AI Evidence modal | Phụ thuộc `purchase.prisma`, `system.prisma`, migration `purchase_request_item_agent_origin` | `agent-frontend-summary-contract`, `purchase-intelligence`, `pr-reconciliation-restore`, `perception-graph-safety`, `security-round2`, `staff-po-receipt-context` |
| **Inventory & Ingredient** | 5 | `M apps/api/src/modules/ingredient/{ingredient.route.ts,ingredient.service.ts,ingredient.validator.ts}`; `M apps/web/src/pages/admin/{AdminIngredientsPage.tsx,AdminSimulateSalePage.tsx}` | Siết chặt validation `baseUnit` (`g`/`ml`/`piece`) và UI kho/mô phỏng bán hàng | Độc lập trên contract `ingredient` | `inventory-consistency`, `simulation-restore-batch`, `p1-tool-registry` |
| **Product & Storefront UI** | 4 | `M apps/api/src/modules/product/product.service.ts`; `M apps/web/src/pages/admin/{AdminProductsPage.tsx,AdminCategoriesPage.tsx}`; `M apps/web/src/layouts/CustomerLayout.tsx` | Refactor `omitProductFields` (ESLint 0 lỗi, giữ nguyên projection ADMIN/STAFF/CUSTOMER), UI admin & link mobile `/my-orders` | Độc lập trên contract `product`/layout | `product-validation`, `storefront` |
| **System Settings & Email** | 4 | `M apps/api/src/modules/system-setting/system-setting.service.ts`; `M apps/web/src/{api/systemSettings.api.ts,features/email-account/PurchaseOrderEmailAccountPanel.tsx,pages/admin/AdminSystemSettingsPage.tsx}` | Allowlist key nghiêm ngặt, validation, `withEmailActivationLock` cho `store.email` | Phụ thuộc `system-setting.repository.ts`, `email-account.repository.ts` | `system-setting-store-email`, `system-setting-store-email.postgres` |
| **Dashboard Analytics & UI** | 20 | `M apps/api/src/modules/dashboard/{analytics/business-insight.analytics.ts,analytics/trend.analytics.ts,dashboard.service.ts,dashboard.types.ts}`; `M apps/web/src/{api/dashboard.api.ts,pages/admin/AdminDashboardPage.tsx}`; `D apps/web/src/features/dashboard/{components/ProductAbcChart.tsx,dashboard.css}`; `?? apps/web/src/features/dashboard/dashboard.styles.ts`; `M apps/web/src/features/dashboard/{dashboard.types.ts,hooks/useDashboardAnalytics.ts,components/BusinessInsights.tsx,components/DashboardFilters.tsx,components/DashboardHeader.tsx,components/DashboardKpiCards.tsx,components/InventoryRiskPanel.tsx,components/RevenueTrendChart.tsx,tabs/BusinessAnalyticsTab.tsx,tabs/InventoryAnalyticsTab.tsx,tabs/OverviewTab.tsx}` | Tái cấu trúc analytics & styles Dashboard (bỏ `ProductAbcChart.tsx`, `dashboard.css`, thêm `dashboard.styles.ts`) | Đồng bộ backend DTO với frontend dashboard | `check-types`, `lint`, `build` |
| **Infrastructure** | 1 | `M apps/api/src/modules/cron/cron.service.ts` | Cập nhật tác vụ cron định kỳ | Độc lập | `test-db-security` |

- **Tổng cộng**: `5 + 18 + 7 + 18 + 5 + 4 + 4 + 20 + 1 = 82` entries (`79` tracked + `3` untracked).

---

## TASK 03 — Commit Integrity Evaluation (A vs B vs C)

| Phương án | Đánh giá tính toàn vẹn | Kết luận |
|---|---|---|
| **A. Hai commit (Production rồi Test/CI)** | **FAIL ở Commit 1**: Các test cũ ở `HEAD` (`payment-http*.cafedb.cjs`, `inline-tests/payment.unit.test.mjs`, `shipment-state-machine.test.cjs` cũ, `security-round2.test.cjs` cũ, `staff-po-receipt-context.test.cjs` cũ, `inventory-consistency.test.cjs` cũ) còn import các module VNPay đã xóa (`vnpay.gateway.ts`, `payment-provider.ts`) và assert contract cũ. | Loại bỏ |
| **B. Commit theo từng nhóm nghiệp vụ** | **Rủi ro cao**: Nhiều file (`purchase.service.ts`, `order.service.ts`, `AdminPurchaseRequestDetailPage.tsx`, `security-round2.test.cjs`, `package-lock.json`) giao thoa nhiều miền nghiệp vụ, dễ gây lỗi trung gian nếu tách hunk. | Loại bỏ |
| **C. Một commit tích hợp duy nhất** | **PASS_STATIC (ít rủi ro nhất / 0 trạng thái trung gian lỗi)**: Toàn bộ production symbol, Prisma schema & migrations, xóa VNPay, 41 official suites (352/352 PASS), xóa fixture mồ côi, `package.json`/`package-lock.json`, và cứng hóa CI runner vào cùng một commit nguyên tử đúng trạng thái đã nghiệm thu local. | **ĐỀ XUẤT** |

- **Commit message đề xuất**: `chore(release): sync backend/web updates, finalize regression suite and CI hardening` (hoặc dùng `chore(ci): finalize regression test suite and runner hardening` kèm body ghi rõ các thay đổi production/schema đi kèm).

---

## TASK 04 — Exact Staging Plan (605 files include / 3 local docs exclude)

> Không dùng `git add .` hoặc `git add -A`.

- **Bao gồm (605 entries)**:
  - **82 Production, Schema, Migration & Infra**: 79 tracked + 3 untracked (`apps/web/src/features/dashboard/dashboard.styles.ts`, `packages/database/prisma/schema/migrations/20261223133000_purchase_request_item_agent_origin/migration.sql`, `packages/database/prisma/schema/migrations/20261224145000_remove_vnpay_payment_method/migration.sql`).
  - **504 Test & Fixture**: 19 `M` tests, 2 `??` tests (`apps/api/tests/system-setting-store-email.test.cjs`, `apps/api/tests/system-setting-store-email.postgres.test.cjs`), 221 `D` tests/inline-tests, 262 `D` fixtures.
  - **18 CI/CD, Dependency & Git Config**: 8 `M` CI/hooks, 6 `D` obsolete manifests/scripts, 3 `M` (`package.json`, `package-lock.json`, `apps/api/package.json`), 1 `M` `.gitattributes`.
  - **1 Optimization Report**: `docs/_work/test_ci_optimization_final.md`.
- **Loại trừ khỏi commit (3 untracked local docs + gitignored artifacts)**:
  - `docs/_work/normalize-ice-ing-a-checkpoint.md` (`[CANCELLED / NOT_APPLIED]` local DB checkpoint)
  - `docs/_work/remove-vnpay-checkpoint.md` (local session checkpoint)
  - `docs/system-settings-adversarial-review.md` (local static review note)
  - Toàn bộ `.env*`, `.task-artifacts/`, dumps, logs, caches (đã gitignored, `0` entry trong `git status`).

---

## TASK 05 — CI Event Verification (`.github/workflows/ci.yml`)

| Trigger / Event | Build | Lint | Test Tier | Security | Docker | Release / Staging / Azure |
|---|---|---|---|---|---|---|
| `push` → `dateduy` | Run | Run | **`smoke`** | Run | Build (`push: false`) | Skip |
| `workflow_dispatch` → `dateduy` (**Đề xuất**) | Run | Run | **`full`** (disposable PG `127.0.0.1:56983`) | Run | Build (`push: false`) | Skip |
| Draft `pull_request` (`dateduy` → `main`) | Run | Run | **`full`** (disposable PG `127.0.0.1:56983`) | Run | Build (`push: false`) | Skip |
| `push` → `main` | Run | Run | `full` | Run | Build + Publish | `main-release-evidence` |
| `push` → `production` | Skip | Skip | Skip | Skip | Skip | Promote → Staging → Azure (nếu bật) |

- **Phương thức nghiệm thu Full Regression đề xuất**: Push `dateduy` (lưu ý: `origin/dateduy` đang thiếu **77** commit cục bộ + 1 commit mới = **+78** commit) rồi chạy **`workflow_dispatch` trên branch `dateduy`** (không chạm `main`, `production`, Staging, hay Azure).

---

## TASK 06 — Trạng thái Commit Readiness & Approval Gate

- `LOCAL_QUALITY_GATE`: **PASS_RUNTIME**
- `ROOT_BUILD_RUNTIME`: **PASS_RUNTIME**
- `COMMIT_INTEGRITY`: **PASS_STATIC** (Phương án C hợp lệ; Phương án A fail Commit 1)
- `COMMIT_READINESS`: **BLOCKED_APPROVAL** (chờ người dùng phê duyệt tại Approval Gate)
- `GITHUB_ACTIONS_RUNTIME`: **NOT_RUN**
- `STAGING_RUNTIME`: **NOT_RUN**
- `AZURE_DEPLOYMENT_RUNTIME`: **NOT_RUN**
