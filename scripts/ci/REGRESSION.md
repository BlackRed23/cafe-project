# Integrated regression tests

Local quality gate: run `npm run verify` to execute lint, typecheck, build and Full Regression in order. Enable the repository pre-push hook once per clone with `git config --local core.hooksPath .githooks`. It runs the same checks against a clean checked-out revision before push. No pre-commit checks are required. GitHub CI remains independent.

Tests and fixtures live under `apps/api`, `apps/agent`, and `apps/web`. Shared selection manifest and reporter live under `testing`. The external testing workspace is retained as historical source and execution evidence.

`npm run test:smoke` selects 80 cases; `npm run test:core` selects 450; `npm test` and `npm run test:full` select 952 across 108 suites. `npm run test:security` selects auth suites. `npm run test:module` selects modules from `REGRESSION_MODULES`. PR selection runs Core plus affected modules. Whole suites retain hooks, assertions, and fixture data.

`testing/manifests/regression.json` records suite SHA256 and runtime case identities. The runner verifies the full registered inventory and every suite byte before execution. Unknown tiers/modules, missing tests, changed bytes, skipped/todo/cancelled cases, and count drift fail closed. Restart suites run exclusively. Test processes receive an unreachable PostgreSQL URL and cannot use production database credentials.

Set `CAFE_TEST_REPORT_DIR` to an external directory for JSONL evidence. Default: `../../cafe-project-artifacts/testing/reports/tier-runs` relative to repo. CI uses runner temporary storage and uploads logs. Production Docker context excludes tests, fixtures, and shared testing material; API and Agent runtime stages receive dependencies from a separate production-only install.

CI routing: branch pushes run CI (feature branches Smoke; main and production Full); PRs targeting main or production run Core plus affected modules; weekly schedule, manual run, and release run Full. Only production pushes publish Docker images and can deploy to Azure after successful Full regression and all quality gates, with `CI_ENABLE_AZURE_DEPLOY=true`. Build, typecheck, lint, security, image publication and Azure deployment gates remain in `.github/workflows/ci.yml`.
