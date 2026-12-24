'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const source = path.resolve(__dirname, '../..');
const root = path.resolve(process.env.CAFE_TEST_SOURCE_ROOT || source);
const testAssets = path.join(source, 'testing');
const reporterPath = path.join(testAssets, 'ci/case-reporter.cjs');
const tier = process.argv[2] || 'full';

const smoke = new Set([
  'apps/api/tests/auth-security-rc1.test.cjs',
  'apps/api/tests/lot-expiry.test.cjs',
  'apps/api/tests/order-submission.test.cjs',
  'apps/api/tests/product-validation.test.cjs',
  'apps/api/tests/purchase-receipt-validation.test.cjs',
  'apps/api/tests/security-round2.test.cjs',
  'apps/agent/tests/principal-guards.test.cjs'
]);

const postgres = new Set([
  'apps/api/tests/pr-reconciliation-restore.test.cjs',
  'apps/api/tests/simulation-restore-batch.test.cjs'
]);

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const FORBIDDEN_DBS = new Set(['', 'cafedb', 'production', 'prod']);

function assertDisposablePgUrl(rawUrl) {
  if (!rawUrl) throw Error('Disposable CAFE_REGRESSION_PG_URL required');
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw Error('Invalid CAFE_REGRESSION_PG_URL format (credentials redacted)');
  }
  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw Error('CAFE_REGRESSION_PG_URL must use postgres/postgresql protocol');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw Error(`Refusing non-loopback PostgreSQL host for regression: ${parsed.hostname}`);
  }
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  if (FORBIDDEN_DBS.has(dbName)) {
    throw Error(`Refusing non-disposable PostgreSQL database for regression: ${dbName || '(empty)'}`);
  }
  return rawUrl;
}

if (!['smoke', 'full'].includes(tier)) throw Error('Unknown tier: ' + tier);

const files = ['api', 'agent', 'web'].flatMap(app => {
  const dir = path.join(root, 'apps', app, 'tests');
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.name.endsWith('.test.cjs'))
    .map(e => {
      if (!e.isFile()) throw Error('Invalid test file: ' + e.name);
      return path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/');
    });
}).sort();

// FIX-01: Enforce required smoke suites exist for BOTH smoke and full tiers.
for (const file of smoke) {
  if (!files.includes(file)) throw Error('Missing required smoke suite: ' + file);
}

const selected = files
  .filter(file => tier === 'full' || smoke.has(file))
  .map(file => ({ file, postgres: postgres.has(file) || /\.(postgres|pg)\.test\.cjs$/.test(file) }));

if (!selected.length) throw Error('Empty selection');
console.log(JSON.stringify({ tier, suites: selected.length }));
if (process.argv.includes('--list')) {
  console.log(JSON.stringify(selected.map(s => s.file)));
  process.exit(0);
}

// FIX-02: Validate disposable PostgreSQL URL before spawning any PG suite.
const needsPg = selected.some(s => s.postgres);
const disposablePgUrl = needsPg ? assertDisposablePgUrl(process.env.CAFE_REGRESSION_PG_URL) : null;

// FIX-04: Fail closed if reporter asset is missing.
if (!fs.existsSync(reporterPath)) throw Error('Missing required test reporter: ' + reporterPath);

const started = Date.now();
const reportDir = path.resolve(process.env.CAFE_TEST_REPORT_DIR || path.join(source, '../../cafe-project-artifacts/testing/reports/tier-runs'));
fs.mkdirSync(reportDir, { recursive: true });
const evidence = path.join(reportDir, `${tier}-${process.pid}.jsonl`);

// Isolate PostgreSQL suites from competing parallel batches.
const exclusive = s => s.postgres;
const batches = [selected.filter(s => !exclusive(s)), ...selected.filter(exclusive).map(s => [s])].filter(s => s.length);
const summary = {
  type: 'test:summary',
  success: true,
  counts: { tests: 0, failed: 0, passed: 0, cancelled: 0, skipped: 0, todo: 0, topLevel: 0, suites: 0 },
  duration_ms: 0
};
fs.writeFileSync(evidence, '');
let exitCode = 0;

for (const [i, batch] of batches.entries()) {
  const part = `${evidence}.${i}.tmp`;
  try {
    const run = spawnSync(process.execPath, [
      '--test',
      '--test-reporter=tap',
      '--test-reporter-destination=stdout',
      '--test-reporter=' + pathToFileURL(reporterPath).href,
      '--test-reporter-destination=' + part,
      '--test-concurrency=4',
      '--test-timeout=180000',
      ...batch.map(s => path.join(root, s.file))
    ], {
      cwd: source,
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        CAFE_PROJECT_ROOT: source,
        NODE_ENV: 'test',
        DATABASE_URL: batch[0].postgres && disposablePgUrl
          ? disposablePgUrl
          : 'postgresql://ci_no_write:ci_no_write@127.0.0.1:1/ci_unreachable',
        AGENT_GRAPH_READONLY: 'YES'
      }
    });

    if (run.error) {
      exitCode = 1;
      summary.success = false;
      continue;
    }

    const data = fs.existsSync(part) ? fs.readFileSync(part, 'utf8') : '';
    fs.appendFileSync(evidence, data);

    let events;
    try {
      events = data.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    } catch {
      exitCode = 1;
      summary.success = false;
      continue;
    }

    const result = events.filter(e => e.type === 'test:summary' && !e.file).at(-1);
    if (run.status !== 0 || !result?.success || !result?.counts?.tests) {
      exitCode = 1;
      summary.success = false;
    }
    if (result) {
      for (const key of Object.keys(summary.counts)) summary.counts[key] += result.counts[key] || 0;
      summary.duration_ms += result.duration_ms;
    }
  } finally {
    // FIX-03: Clean up intermediate batch reporter file after aggregating into main JSONL.
    fs.rmSync(part, { force: true });
  }
}

const incomplete = !summary || !summary.success || summary.counts.skipped > 0 || summary.counts.todo > 0 || summary.counts.cancelled > 0 || summary.counts.tests === 0;
exitCode = exitCode || (incomplete ? 1 : 0);
summary.success = exitCode === 0;
fs.appendFileSync(evidence, JSON.stringify(summary) + '\n');
console.log(JSON.stringify({ tier, elapsedSeconds: (Date.now() - started) / 1000, exitCode, evidence, summary }));
process.exit(exitCode);
