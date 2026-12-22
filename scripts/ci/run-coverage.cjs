'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const registry = require('./regression-manifest.cjs');

const root = path.resolve(__dirname, '../..');
const manifest = registry.load(root, path.join(root, 'testing/manifests/regression.json'));
const apiSuites = manifest.suites
  .filter((s) => s.file.startsWith('apps/api/tests/'))
  .map((s) => s.file);

const reportDir = path.join(root, 'coverage');
fs.mkdirSync(reportDir, { recursive: true });

const c8Bin = path.join(root, 'node_modules/c8/bin/c8.js');
const includes = [
  'apps/api/src/modules/auth/auth.middleware.ts',
  'apps/api/src/modules/auth/auth.validator.ts',
  'apps/api/src/modules/product/product.validator.ts',
  'apps/api/src/modules/ingredient/ingredient.validator.ts',
  'apps/api/src/modules/order/order.validator.ts',
  'apps/api/src/modules/payment/payment.route.ts',
  'apps/api/src/modules/payment/payment.controller.ts',
  'apps/api/src/modules/shipment/shipment-state-machine.ts',
  'apps/api/src/modules/shipment/shipment.route.ts',
  'apps/api/src/modules/shipment/shipment.controller.ts',
  'apps/api/src/modules/shipment/shipment.validator.ts',
  'apps/api/src/modules/review/review-policy.ts',
  'apps/api/src/modules/review/review.route.ts',
  'apps/api/src/modules/review/review.controller.ts',
  'apps/api/src/modules/review/review.service.ts',
  'apps/api/src/modules/review/review.validator.ts'
];

const args = [
  c8Bin,
  '--all=false',
  ...includes.flatMap((p) => ['--include', p]),
  '--reporter=text',
  '--reporter=json-summary',
  '--reporter=lcov',
  '--reports-dir=' + reportDir,
  '--check-coverage',
  '--lines=70',
  process.execPath,
  '--test',
  '--test-concurrency=4',
  ...apiSuites
];

const res = spawnSync(process.execPath, args, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    CAFE_PROJECT_ROOT: root,
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://ci_no_write:ci_no_write@127.0.0.1:1/ci_unreachable',
    AGENT_GRAPH_READONLY: 'YES'
  }
});

process.exit(res.status ?? 1);
