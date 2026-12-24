'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) {
    throw Error(`${command} ${args.join(' ')} failed (${result.status ?? result.error?.message})`);
  }
  return result.stdout;
}

function npm(...args) {
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { shell: process.platform === 'win32' });
}

try {
  const mode = process.argv[2];
  if (mode !== 'verify') throw Error('Expected verify');
  if (!process.env.CAFE_REGRESSION_PG_URL) {
    throw Error('Disposable CAFE_REGRESSION_PG_URL is required before running Full Regression (must not target cafedb).');
  }
  npm('run', 'lint', '--', '--continue=always');
  npm('run', 'check-types');
  npm('run', 'build');
  run(process.execPath, ['scripts/ci/run-regression.cjs', 'full'], {
    env: { ...process.env, CAFE_TEST_REPORT_DIR: path.join(root, '.task-artifacts', 'local-quality') }
  });
  console.log('[quality] PASS');
} catch (error) {
  console.error('[quality] BLOCKED:', error.message);
  process.exitCode = 1;
}
