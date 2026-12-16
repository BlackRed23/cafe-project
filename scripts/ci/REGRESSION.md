# Integrated regression tests

Local quality gate: run `npm run verify` manually to execute lint, typecheck, build and Full Regression in order. GitHub CI remains independent.

Tests and fixtures live under `apps/api`, `apps/agent`, and `apps/web`. Shared selection manifest and reporter live under `testing`. The external testing workspace is retained as historical source and execution evidence.

`npm run test:smoke` and `npm run test:core` select their assigned suites. `npm test` and `npm run test:full` select all suites. `npm run test:security` selects auth suites. `npm run test:module` selects modules from `REGRESSION_MODULES`. PR selection runs Core plus affected modules. Whole suites retain hooks, assertions, and fixture data.

`testing/manifests/regression.json` records suite SHA-256 and case identities. Each tier checks every `*.test.cjs` under the API, Agent and Web test directories before selection. Skips, cancellations, todo and runtime count drift fail the run. For PostgreSQL suites set `CAFE_REGRESSION_PG_URL` to a disposable database with the current schema, an active ADMIN and a category. CI creates these locally for the job. Other suites receive an unreachable DATABASE_URL.

## Maintaining the registry

Use Node 24. Hash input is the exact file bytes. Save tests with LF as specified by .gitattributes. CRLF is rejected even during sync. Git checks read raw blobs without checkout filters. After a merge, review both the tests and registry, then check the merged tree before pushing.

1. Run `npm run test:manifest:check` and inspect all differences. Review assertion coverage, case identifiers, declarations, line numbers and runtime counts. Dynamic tests can produce more cases than declarations.
2. Run `npm run test:manifest:sync -- --dry-run`. For approved edits run `npm run test:manifest:sync -- --approve apps/api/tests/order-remake-direct.test.cjs` with the actual changed paths. Only named hashes change. Review other differences separately.
3. For additions, moves or deletions manually review inventory, tiers, modules, reason, PostgreSQL requirements, cases, declarations and runtime counts. The check reports SHA-256 for unregistered files. Confirm LF before copying a digest. Update the total to the sum of suite runtime counts. Sync refuses inventory drift.
4. Recheck, run the affected suites and review the diff. Include approved tests and registry edits together. Check staged content with `npm run test:manifest:check -- --index` and a committed snapshot with `npm run test:manifest:check -- --ref HEAD`.

## Hooks

Inspect `git config --get core.hooksPath` and existing hooks first. In a fresh checkout run `git config --local core.hooksPath .githooks` and on POSIX run `chmod +x .githooks/pre-commit .githooks/pre-push`. Integrate the two commands into any existing hook manager instead of replacing it. Pre-commit reads the index. Pre-push checks each distinct outgoing tip, including merge results, skipping deletions. Intermediate history is outside this check. Hooks require local installation, can be bypassed and do not prove human review. GitHub Actions independently checks checkout bytes before dependency installation in the regression job. CI never syncs.

Set `CAFE_TEST_REPORT_DIR` to an external directory for JSONL evidence. Default: `../../cafe-project-artifacts/testing/reports/tier-runs` relative to repo. CI uses runner temporary storage and uploads logs. Production Docker context excludes tests, fixtures, and shared testing material; API and Agent runtime stages receive dependencies from a separate production-only install.

Production pushes also require `staging-integration`: pull the exact published digests, verify source labels, run migrations on a disposable PostgreSQL database, start API/Agent/Web on an internal Docker network, and verify catalog, authentication and access control through real HTTP requests. The job removes its containers, network and database volume even on failure. It uses no Azure resources or production application secrets. Azure deploy requires this job to pass. External LLM/payment/email services and the public browser API URL are not exercised by this isolated smoke test.

CI routing: feature branch pushes run Smoke; Main pushes run Full; PRs targeting Main or Production run Core plus affected modules; weekly schedule, manual run, and release run Full. Main pushes and manual Main runs publish the three images only after successful original CI gates; the release evidence records Full regression, Git tree, run/attempt, build configuration and immutable digests. Production pushes skip duplicate CI/build and require the latest eligible successful Main run for the current Main SHA, identical Git tree, matching build configuration, and evidence no older than seven days. No evidence, expired evidence or mismatch blocks CD; run Full CI on Main first. Production Staging and Azure deploy consume exactly the promoted artifact; Azure still requires `CI_ENABLE_AZURE_DEPLOY=true`. GitHub branch protection must be configured separately to forbid direct pushes and protect the workflow. If retrying after an artifact-producing job failed, rerun all jobs to produce evidence for the new attempt.
