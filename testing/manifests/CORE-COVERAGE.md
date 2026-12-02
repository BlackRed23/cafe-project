# Core Regression coverage matrix

Core: 450 cases / 49 complete suites; Smoke: 80 / 8; Full: 952 / 108. No case/assertion changed. Counts overlap across domains; counts below include all cases in associated Core suites, not a count of individual assertions.

| Critical coverage | Associated Core cases / suites | Critical assertions | Representative suite names (.test.cjs) |
| --- | ---: | --- | --- |
| Authentication / authorization | 203 / 19 | Current account and role, forged identity, denied access before dispatch | auth-security-rc1, auth-registration, principal-guards, internal-auth |
| Product / Recipe | 91 / 9 | Input validation, published recipe/version, frozen order recipe, source guards | product-validation, mock-phase3, mock-workflows, recipe-admin |
| Inventory / FEFO | 121 / 9 | Expiry boundary, usable lots, reservations, conservation and consume once | inventory-core, inventory-consistency, lot-expiry, mock-workflows |
| Order / Payment | 96 / 10 | Submission and after-commit boundary, settlement/refund, replay and financial rollback | order-submission, order-after-commit, mock-http, mock-phase3 |
| Purchasing | 172 / 15 | Supplier eligibility, pack units, receipt validation, proposal and approval boundary | purchase-receipt-validation, purchase-proposal, purchasing-pur01-pur12, purchasing-f2-reorder-eligibility |
| Agentic Workflow | 314 / 31 | Registry permissions, validated outputs, stale evidence, READ dispatch, bounded recovery | p1-tool-registry, p15-integration, dynamic-agent-executor, act-01-act-10-read-execution |
| ADMIN approval | 203 / 19 | Approval role/hash/expiry, revocation/downgrade, staff denied, replay cannot regain privileges | security-auth-approval, principal-guards, mock-phase3, mock-http |
| Idempotency / recovery | 99 / 11 | Replay survives restart; one mutation, rollback, checkpoint integrity, retry limits | mock-recovery, postgres-agent-checkpoint, order-after-commit, kt02-production-retry |

## Execution scope

Registered tests are offline unit/contract/browser tests. Historical mock workflow implementations remain test fixtures under the application directories. Payment/receipt/Agent fixture scenarios establish those offline contracts; they do not establish live production database, payment-provider or deployment acceptance. No cafedb/live scripts execute.

## Module selections

| Module | Cases | Suites |
| --- | ---: | ---: |
| auth | 209 | 20 |
| catalog | 123 | 15 |
| inventory | 166 | 18 |
| sales | 106 | 12 |
| purchasing | 209 | 21 |
| agent | 715 | 73 |
| recovery | 99 | 11 |
| ui | 98 | 17 |

Module union: all 952 cases; module sets overlap. Full is their deduplicated union. PR uses Core plus affected module union. Case IDs, exact paths, line numbers and test hashes are in regression.json.
