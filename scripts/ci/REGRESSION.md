# Regression

Use `npm run test:smoke` or `npm test` (`npm run test:full`). Full discovers all `*.test.cjs` under `apps/api/tests`, `apps/agent/tests` and `apps/web/tests`. Smoke runs the fast subset of Full. Full requires `CAFE_REGRESSION_PG_URL` pointing to a disposable database with current schema, ADMIN and category. Never use business data. Skips, cancellations and todo fail the run.
