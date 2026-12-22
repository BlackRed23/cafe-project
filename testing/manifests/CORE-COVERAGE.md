# Core Regression & Test Plan Matrix

Active Manifest: **25 suites / 241 automated test cases** (`Full = Core = 25 suites`; `Smoke = 13 suites / 145 cases`).
Surplus historical/ticket-level suites (98 files) are preserved outside active CI execution under `testing/archive/`.

## 1. Five-Layer Testing Coverage (>= 4 Layers Required)

| Testing Layer | Suites | Representative Suites (`.test.cjs`) | Key Acceptance, Negative & Boundary Coverage |
| --- | ---: | --- | --- |
| **1. Unit** | 6 | `product-validation`, `ingredient-policy`, `lot-expiry`, `shipment-state-machine`, `review-policy`, `agent-demand-risk` | Boundary values (ratings `1..5`, expiry timestamps, `0`/negative quantities), state-machine transitions, invalid/outlier demand rejection |
| **2. Integration** | 4 | `inventory-core`, `inventory-consistency`, `order-after-commit`, `purchase-proposal` | FEFO batch allocation, reservation conservation, transactional commit/rollback boundaries, supplier proposal rules |
| **3. API** | 9 | `auth-registration`, `ingredient-patch`, `order-submission`, `vietqr-sepay-webhook`, `shipment-admin`, `shipment-courier-customer`, `shipment-cod-settlement`, `review-customer-public`, `review-admin-moderation` | HTTP status/payload contracts, RBAC (`ADMIN`/`STAFF`/`CUSTOMER`), 400/401/403/404/409 negative paths, verified-purchase & moderation audit logs |
| **4. UI / E2E Component** | 3 | `auth-ui`, `recipe-admin`, `purchasing-workspace` | Form validation, Vietnamese user feedback, role-restricted UI controls, duplicate-submit & draft-retention guards |
| **5. Non-Functional (Security, Idempotency, Concurrency, Recovery)** | 3 (+ cross-suite) | `auth-security-rc1`, `security-round2`, `security-auth-approval` (+ `vietqr-sepay-webhook`, `shipment-cod-settlement`, `order-submission`) | JWT/role revocation, forged actor rejection, `timingSafeEqual` webhook auth, replay idempotency (`requestId`, `providerTxnId`), 5-minute VietQR expiry & late-webhook guard |

## 2. Core Module Line Coverage (>= 70% Gate)

Command: `npm run test:coverage` (enforces `--check-coverage --lines=70` via `c8`, outputs `coverage/coverage-summary.json` and `coverage/lcov.info`).

- **Aggregate Core Line Coverage**: **92.79%** (Branches: **84.31%**, Functions: **80.26%**)
  - `auth` (`auth.middleware.ts`): **94.93%**
  - `order` (`order.validator.ts`): **100.00%**
  - `payment` (`payment.route.ts`, `payment.controller.ts`): **68.18% – 100.00%**
  - `review` (`review-policy.ts`, `review.route.ts`, `review.controller.ts`, `review.service.ts`, `review.validator.ts`): **95.46%**
  - `shipment` (`shipment-state-machine.ts`, `shipment.route.ts`, `shipment.controller.ts`, `shipment.validator.ts`): **96.84%**

## 3. CI Module Mapping (All 8 Domains Active)

| Module | Suites | Verification Commands |
| --- | ---: | --- |
| `auth` | 5 | `npm run test:security` |
| `catalog` | 7 | `REGRESSION_MODULES=catalog npm run test:module` |
| `inventory` | 5 | `REGRESSION_MODULES=inventory npm run test:module` |
| `sales` | 9 | `REGRESSION_MODULES=sales npm run test:module` |
| `purchasing` | 2 | `REGRESSION_MODULES=purchasing npm run test:module` |
| `agent` | 2 | `REGRESSION_MODULES=agent npm run test:module` |
| `recovery` | 2 | `REGRESSION_MODULES=recovery npm run test:module` |
| `ui` | 3 | `npm run test:mock` |
