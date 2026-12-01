# Integrated regression tests

Tests and fixtures live under `apps/api`, `apps/agent`, and `apps/web`. Shared selection manifest and reporter live under `testing`. The external testing workspace is retained as historical source and execution evidence.

`npm run test:smoke` selects 80 cases; `npm run test:core` selects 450; `npm test` and `npm run test:full` select 952 across 108 suites. `npm run test:security` selects auth suites. `npm run test:module` selects modules from `REGRESSION_MODULES`. PR selection runs Core plus affected modules. Whole suites retain hooks, assertions, and fixture data.

`testing/manifests/regression.json` records suite SHA256 and runtime case identities. The runner verifies the full registered inventory and every suite byte before execution. Unknown tiers/modules, missing tests, changed bytes, skipped/todo/cancelled cases, and count drift fail closed. Restart suites run exclusively. Test processes receive an unreachable PostgreSQL URL and cannot use production database credentials.

Set `CAFE_TEST_REPORT_DIR` to an external directory for JSONL evidence. Default: `../../cafe-project-artifacts/testing/reports/tier-runs` relative to repo. CI uses runner temporary storage and uploads logs. Production Docker context excludes tests, fixtures, and shared testing material; API and Agent runtime stages receive dependencies from a separate production-only install.

CI routing: branch push Smoke; PR Core plus affected modules; main push Core plus security scan; weekly/manual/release/production push Full. Build, typecheck, lint, security, image publication and deployment gates remain in `.github/workflows/ci.yml`.
