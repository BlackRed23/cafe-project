'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const runner = path.resolve(__dirname, '../../scripts/ci/run-regression.cjs');
const REQUIRED_SMOKE = [
  'apps/api/tests/auth-security-rc1.test.cjs',
  'apps/api/tests/lot-expiry.test.cjs',
  'apps/api/tests/order-submission.test.cjs',
  'apps/api/tests/product-validation.test.cjs',
  'apps/api/tests/purchase-receipt-validation.test.cjs',
  'apps/api/tests/security-round2.test.cjs',
  'apps/agent/tests/principal-guards.test.cjs'
];

function fixture(t, { withSmoke = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cafe-runner-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const app of ['api', 'agent', 'web']) {
    fs.mkdirSync(path.join(root, 'apps', app, 'tests'), { recursive: true });
  }
  if (withSmoke) {
    for (const rel of REQUIRED_SMOKE) {
      fs.writeFileSync(path.join(root, rel), "require('node:test')('smoke-stub',()=>{});\n");
    }
  }
  const env = { ...process.env, CAFE_TEST_SOURCE_ROOT: root, CAFE_TEST_REPORT_DIR: root };
  delete env.NODE_TEST_CONTEXT;
  delete env.CAFE_REGRESSION_PG_URL;
  return {
    root,
    add: (name, code) => fs.writeFileSync(path.join(root, 'apps/api/tests', name + '.test.cjs'), code),
    run: (args, extraEnv = {}) => spawnSync(process.execPath, [runner, ...args], { env: { ...env, ...extraEnv }, encoding: 'utf8' })
  };
}

test('full discovers new tests without registry and smoke is a subset of full', t => {
  const f = fixture(t);
  f.add('new', "require('node:test')('new-case',()=>{});\n");
  const r = f.run(['full', '--list']);
  assert.equal(r.status, 0, r.stderr);
  const listed = JSON.parse(r.stdout.split('\n')[1]);
  assert.ok(listed.includes('apps/api/tests/new.test.cjs'));

  const realSmoke = spawnSync(process.execPath, [runner, 'smoke', '--list'], { encoding: 'utf8' });
  const realFull = spawnSync(process.execPath, [runner, 'full', '--list'], { encoding: 'utf8' });
  assert.equal(realSmoke.status, 0, realSmoke.stderr);
  assert.equal(realFull.status, 0, realFull.stderr);
  const smokeList = JSON.parse(realSmoke.stdout.split('\n')[1]);
  const fullSet = new Set(JSON.parse(realFull.stdout.split('\n')[1]));
  assert.ok(smokeList.length > 0);
  for (const s of smokeList) assert.ok(fullSet.has(s), 'Smoke suite missing from full: ' + s);
});

test('missing smoke suite fails closed on BOTH smoke and full tiers', t => {
  const f = fixture(t, { withSmoke: false });
  f.add('only-extra', "require('node:test')('case',()=>{});\n");
  assert.notEqual(f.run(['smoke', '--list']).status, 0);
  assert.notEqual(f.run(['full', '--list']).status, 0);
  assert.match(f.run(['full', '--list']).stderr, /Missing required smoke suite/);
});

test('empty, removed core, and unknown selections fail closed', t => {
  const f = fixture(t, { withSmoke: false });
  assert.notEqual(f.run(['full', '--list']).status, 0);
  assert.notEqual(f.run(['core', '--list']).status, 0);
  assert.notEqual(f.run(['unknown']).status, 0);
  assert.notEqual(f.run(['smoke', '--list']).status, 0);
});

test('postgres guard rejects missing, non-loopback, malformed, and business cafedb URLs without leaking credentials', t => {
  const f = fixture(t);
  f.add('pr-reconciliation-restore', '');
  assert.match(f.run(['full']).stderr, /Disposable CAFE_REGRESSION_PG_URL required/);

  const badUrls = [
    ['postgresql://u:SUPER_SECRET_1@127.0.0.1:5432/cafedb', /Refusing non-disposable/],
    ['postgresql://u:SUPER_SECRET_2@db.prod.internal:5432/testdb', /Refusing non-loopback/],
    ['not-a-valid-url-SUPER_SECRET_3', /Invalid CAFE_REGRESSION_PG_URL/]
  ];
  for (const [url, pattern] of badUrls) {
    const res = f.run(['full'], { CAFE_REGRESSION_PG_URL: url });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, pattern);
    assert.equal(res.stderr.includes('SUPER_SECRET_'), false, 'Must not log credentials');
  }
});

for (const mode of ['pass', 'skip', 'todo']) {
  test('aggregate enforces mode=' + mode + ' and cleans temporary batch files', t => {
    const f = fixture(t);
    const opt = mode === 'skip' ? '{skip:true}' : mode === 'todo' ? '{todo:true}' : '{}';
    f.add('normal', `require('node:test')('case',${opt},()=>{})`);
    f.add('extra', "require('node:test')('case2',()=>{})");
    const r = f.run(['full']);
    assert.equal(r.status, mode === 'pass' ? 0 : 1, r.stderr + r.stdout);
    const leftoverTmp = fs.readdirSync(f.root).filter(n => n.endsWith('.tmp'));
    assert.deepEqual(leftoverTmp, [], 'Intermediate batch reporter files must be cleaned up');
  });
}
