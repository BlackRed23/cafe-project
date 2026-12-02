// KT11: two real, overlapping SCHEDULED runScan invocations against existing cafedb.
// This test owns its proxy and additive legacy inventory fixture. No external calls.
// Opt-in: KT11_CAFEDB_CONFIRMED=YES node apps/agent/tests/technical-kt11-scheduler.cafedb.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), net = require('node:net');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
require('dotenv').config({ path: 'apps/agent/.env', quiet: true });

const serialize = data => JSON.stringify(data, (key, value) => {
  if (/^(secret|token|authorization|password|databaseUrl|credentials)$/i.test(key))
    return '[REDACTED]';
  if (typeof value === 'bigint') return value.toString();
  return value;
}, 2);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

if (process.env.KT11_TEST_CHILD === 'YES') {
  require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
  const { prisma } = require('@cafe-project/database');
  const { agentRepository } = require('../src/repositories/agent.repository');
  const { agentService } = require('../src/services/agent.service');
  const nativeFind = agentRepository.findInventories.bind(agentRepository);
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  let entered = false, running = false;
  // TEST-ONLY barrier. After both enter, the real DB-backed findInventories runs.
  agentRepository.findInventories = async (...args) => {
    entered = true;
    process.send?.({ type: 'ENTERED', pid: process.pid, at: new Date().toISOString() });
    await barrier;
    return nativeFind(...args);
  };
  process.on('message', message => {
    if (message?.type === 'RELEASE') return release();
    if (message?.type !== 'START' || running) return;
    running = true;
    (async () => {
      const startedAt = new Date().toISOString();
      try {
        const result = await agentService.runScan('SCHEDULED');
        process.send?.({ type: 'DONE', pid: process.pid, startedAt,
          finishedAt: new Date().toISOString(), entered,
          mode: result.mode, purchaseWritesBlocked: result.purchaseWritesBlocked,
          totalChecked: result.totalChecked, lowStockCount: result.lowStockProductIds?.length ?? 0 });
      } catch (error) {
        process.send?.({ type: 'ERROR', pid: process.pid,
          message: String(error?.message ?? error).slice(0, 300) });
      } finally {
        await prisma.$disconnect().catch(() => {});
        setTimeout(() => process.exit(0), 40);
      }
    })().catch(() => process.exitCode = 2);
  });
  process.send?.({ type: 'READY', pid: process.pid });
} else {
  main().catch(error => { console.error(error.stack ?? error); process.exitCode = 2; });
}

async function main() {
  assert.equal(process.env.KT11_CAFEDB_CONFIRMED, 'YES', 'Explicit KT11 opt-in required');
  const runId = 'kt11-' + randomUUID();
  const directory = 'D:/KLTN/cafe-project-artifacts/reports/security';
  fs.mkdirSync(directory, { recursive: true });
  const jsonFile = directory + '/KT11-' + runId + '.json';
  const mdFile = directory + '/KT11-' + runId + '.md';
  const out = { runId, case: 'KT11', startedAt: new Date().toISOString(),
    verdict: 'NOT_RUN', database: 'cafedb', invocations: [], postgres: {}, checks: {},
    safety: { readonlySchedulerMode: 'LOG_ONLY', noSMTP: true, noPayment: true,
      noPurchaseFromRunScan: true, noDestructiveSQL: true, noSharedProxyStopped: true },
    limitations: ['Real runScan method, but not a wall-clock node-cron tick',
      'Test-only barrier synchronizes two independent process invocations before real Prisma read'] };
  const docker = (args, timeout = 15000) => execFileSync('docker', args, {
    cwd: process.cwd(), encoding: 'utf8', timeout, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  const proxyName = 'cafe-kt11-owned-' + randomUUID().slice(0, 10);
  let proxyOwned = false, db = null, fixtureProductId = null;
  out.proxy = { name: proxyName, owned: true, removed: false };
  const stopProxy = () => {
    if (!proxyOwned) return;
    try {
      docker(['stop', '--time', '2', proxyName], 12000);
      proxyOwned = false;
      out.proxy.removed = true;
    } catch (error) {
      out.proxy.cleanupError = String(error.message).slice(0, 250);
    }
  };
  process.on('exit', stopProxy);
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  const saveEvidence = () => {
    fs.writeFileSync(jsonFile, serialize(out), 'utf8');
    const lines = [
      '# KT11 - Duplicate-scheduler read-only acceptance',
      '',
      'RunID: ' + runId,
      'Verdict: ' + out.verdict,
      'Existing database: cafedb, owned temporary TCP proxy only.',
      '',
      'Two independent Node processes invoked the real scheduled runScan method.',
      'Each reached a test-only barrier before the REAL DB-backed inventory read.',
      'Both were released together. Production code was not modified or mocked.',
      '',
      'Invocation count: ' + out.invocations.length,
      'Matching durable AgentLog count: ' + (out.checks.agentLogCount ?? 'unverified'),
      'Exactly one audit row: ' + (out.checks.exactlyOnce ?? 'unverified'),
      'New fixture purchase request item count: ' + (out.checks.purchaseItemsAfter ?? 'unverified'),
      'Owned proxy removed: ' + out.proxy.removed,
      '',
      'Finding: ' + (out.finding || out.blocker || 'Not verified'),
      '',
      'Limitations: node-cron timing, process restart recovery, autonomous graph purchasing,',
      'and cross-host scheduler coordination were not tested.',
      'Current runScan is LOG_ONLY, with purchase writes explicitly blocked.',
      'Two SCAN_INVENTORY logs, if observed, are not equivalent to two purchases.',
      '',
      'Raw evidence: ' + jsonFile
    ];
    fs.writeFileSync(mdFile, lines.join('\r\n'), 'utf8');
  };
  const children = [];
  function ownedChild(index) {
    const child = spawn(process.execPath, [__filename], {
      cwd: process.cwd(), windowsHide: true,
      env: { ...process.env, KT11_TEST_CHILD: 'YES' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    let stderr = '';
    child.stdout.on('data', () => {});
    child.stderr.on('data', part => { stderr = (stderr + String(part)).slice(-1800); });
    const phases = {};
    for (const name of ['READY', 'ENTERED', 'DONE']) {
      let resolve, reject;
      const promise = new Promise((a, b) => { resolve = a; reject = b; });
      promise.catch(() => {});
      phases[name] = { promise, resolve, reject };
    }
    child.on('message', message => {
      if (message?.type === 'ERROR') {
        Object.values(phases).forEach(phase => phase.reject(
          new Error('Child ' + index + ' service failure: ' + message.message)));
      } else if (phases[message?.type]) {
        phases[message.type].resolve(message);
      }
    });
    child.once('exit', (code, signal) => {
      Object.values(phases).forEach(phase => phase.reject(
        new Error('Child ' + index + ' exited ' + code + '/' + signal + ' ' + stderr)));
    });
    children.push(child);
    return { child, phases };
  }
  const bounded = async (promise, label, timeout = 18000) => Promise.race([
    promise, delay(timeout).then(() => { throw new Error(label + ' timeout'); })
  ]);
  const randomPort = () => new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
  try {
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
      'true', 'Existing cafe_postgres is not running; test will NOT start shared DB');
    const networks = JSON.parse(docker(['inspect', 'cafe_postgres',
      '--format', '{{json .NetworkSettings.Networks}}']));
    const databaseIp = networks.bridge?.IPAddress;
    assert.ok(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(databaseIp ?? ''),
      'Unable to discover DB bridge IP without altering shared PostgreSQL');
    const source = fs.readFileSync('apps/agent/src/services/agent.service.ts', 'utf8');
    const start = source.lastIndexOf('async runScan(');
    const end = source.indexOf('async createLog(', start);
    const body = start >= 0 && end > start ? source.slice(start, end) : '';
    assert.ok(body.includes("mode: 'LOG_ONLY'") &&
      body.includes('purchaseWritesBlocked: true') &&
      body.includes('agentRepository.createLog') &&
      !/submitPurchaseProposal|sendEmail|purchaseRequest\.create|purchaseOrder\.create/.test(body),
      'Safe LOG_ONLY source guard no longer holds; refusing live scan');
    out.safety.sourceGuardVerified = true;
    const localPort = await randomPort();
    const forward = [
      'const net=require("node:net");',
      'net.createServer(client=>{',
      'const remote=net.connect(5432,process.env.KT11_PG_IP);',
      'client.on("error",()=>remote.destroy());',
      'remote.on("error",()=>client.destroy());',
      'client.pipe(remote);remote.pipe(client);',
      '}).listen(15432,"0.0.0.0");'
    ].join('');
    docker(['run', '--rm', '-d', '--name', proxyName, '--network', 'bridge',
      '-p', '127.0.0.1:' + localPort + ':15432',
      '-e', 'KT11_PG_IP=' + databaseIp,
      '--entrypoint', 'node', 'cafe-agent:local', '-e', forward], 20000);
    proxyOwned = true;
    out.proxy.hostPort = localPort;
    const uri = new URL(process.env.DATABASE_URL);
    assert.equal(uri.pathname, '/cafedb', 'Only cafedb permitted');
    uri.hostname = '127.0.0.1';
    uri.port = String(localPort);
    process.env.DATABASE_URL = uri.toString();
    process.env.NODE_ENV = 'test';
    process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
    const { PrismaClient } = require('@prisma/client');
    db = new PrismaClient({ datasources: { db: { url: uri.toString() } } });
    let database;
    for (let index = 0; index < 30; index++) {
      try {
        database = (await db.$queryRawUnsafe(
          'SELECT current_database() AS name, pg_backend_pid() AS pid'))[0];
        break;
      } catch (error) {
        if (index === 29) throw error;
        await delay(150);
      }
    }
    assert.equal(database.name, 'cafedb');
    out.postgres.connectionVerified = true;
    out.postgres.sampleBackendPid = database.pid;
    const category = await db.category.findFirst({ select: { id: true } });
    assert.ok(category?.id, 'No category available to create isolated legacy product fixture');
    const product = await db.product.create({ data: {
      sku: 'KT11-' + runId, name: 'KT11 isolated fixture ' + runId,
      categoryId: category.id, price: 0, requiresRecipe: false, isActive: true
    }, select: { id: true } });
    fixtureProductId = product.id;
    await db.inventory.create({ data: {
      productId: product.id, quantity: 0, reservedStock: 0,
      minThreshold: 1, unit: 'piece'
    } });
    out.fixture = { productId: product.id, tag: runId, type: 'legacy Inventory, low-stock, no supplier' };
    const logQuery = { action: 'SCAN_INVENTORY', output: { contains: product.id } };
    assert.equal(await db.agentLog.count({ where: logQuery }), 0);
    out.checks.purchaseItemsBefore = await db.purchaseRequestItem.count({
      where: { productId: product.id }
    });
    const a = ownedChild(1), b = ownedChild(2);
    await bounded(Promise.all([a.phases.READY.promise, b.phases.READY.promise]), 'worker ready');
    a.child.send({ type: 'START' }); b.child.send({ type: 'START' });
    const entered = await bounded(Promise.all([
      a.phases.ENTERED.promise, b.phases.ENTERED.promise
    ]), 'concurrent scan entry');
    out.invocations = entered.map((item, index) => ({
      child: index + 1, pid: item.pid, enteredRealScanAt: item.at
    }));
    out.checks.independentProcesses = entered[0].pid !== entered[1].pid;
    out.checks.bothConcurrentAtBarrier = true;
    a.child.send({ type: 'RELEASE' }); b.child.send({ type: 'RELEASE' });
    const done = await bounded(Promise.all([
      a.phases.DONE.promise, b.phases.DONE.promise
    ]), 'scan completion', 30000);
    out.invocations = done.map((item, index) => ({
      ...out.invocations[index], startedAt: item.startedAt, finishedAt: item.finishedAt,
      mode: item.mode, purchaseWritesBlocked: item.purchaseWritesBlocked,
      totalChecked: item.totalChecked, lowStockCount: item.lowStockCount
    }));
    assert.ok(done.every(item => item.entered && item.mode === 'LOG_ONLY' &&
      item.purchaseWritesBlocked && item.totalChecked >= 1));
    const rows = await db.agentLog.findMany({ where: logQuery,
      select: { id: true, input: true, output: true, result: true },
      orderBy: { triggered_at: 'asc' } });
    const matching = rows.filter(row => {
      try {
        const input = JSON.parse(row.input ?? '{}'), output = JSON.parse(row.output ?? '{}');
        return input.triggerType === 'SCHEDULED' && input.mode === 'LOG_ONLY' &&
          output.purchaseWritesBlocked === true &&
          output.lowStockProductIds?.includes(product.id);
      } catch { return false; }
    });
    out.checks.agentLogCount = matching.length;
    out.checks.exactlyOnce = matching.length === 1;
    out.checks.agentLogIds = matching.map(item => item.id);
    out.checks.logResults = matching.map(item => item.result);
    out.checks.purchaseItemsAfter = await db.purchaseRequestItem.count({
      where: { productId: product.id }
    });
    out.checks.purchaseItemEffects = out.checks.purchaseItemsAfter - out.checks.purchaseItemsBefore;
    assert.ok(out.checks.independentProcesses);
    assert.equal(out.checks.purchaseItemEffects, 0);
    out.checks.completedScheduledInvocations = done.length;
    out.checks.allChildrenSucceeded = done.length === 2 && done.every(item =>
      item.entered && item.mode === 'LOG_ONLY' &&
      item.purchaseWritesBlocked === true && item.totalChecked >= 1);
    if (matching.length === 1 &&
      out.checks.allChildrenSucceeded && matching[0]?.result === 'SUCCESS') {
      out.verdict = 'BACKEND_PASS';
      out.finding = 'Two independent concurrent SCHEDULED runScan invocations completed successfully, but exactly ONE SCAN_INVENTORY AgentLog was persisted for the shared fixture. No PurchaseRequestItem effect. This proves scoped backend audit deduplication, not wall-clock cron or autonomous production purchasing exactly-once.';
    } else if (matching.length === 2) {
      out.verdict = 'PARTIAL';
      out.finding = 'Two overlapping real SCHEDULED scans produced TWO distinct durable SCAN_INVENTORY AgentLog rows for the same unique fixture, not exactly one. No PurchaseRequestItem was created. Scan audit exact-once/durable cron dedupe NOT satisfied; purchase execution is not covered by this LOG_ONLY path.';
    } else {
      out.verdict = 'PARTIAL';
      out.finding = 'Two overlapping real scans produced ' + matching.length +
        ' matching audit rows. Exactly-once cannot be established reliably; investigate shared scheduler and audit correlation.';
    }
    console.log('KT11 ' + out.verdict + ' durableScanLogs=' + matching.length +
      ' purchaseItemEffects=' + out.checks.purchaseItemEffects);
  } catch (error) {
    out.blocker = String(error.stack ?? error.message).slice(0, 1400);
    if (out.verdict === 'NOT_RUN' && out.invocations.length) out.verdict = 'PARTIAL';
    console.error('KT11 ' + out.verdict + ': ' + String(error.message).slice(0, 240));
    process.exitCode = 2;
  } finally {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
    if (db && fixtureProductId) {
      try {
        await db.product.update({ where: { id: fixtureProductId }, data: { isActive: false } });
        out.fixture.deactivated = true;
      } catch (error) {
        out.fixture.deactivationError = String(error.message).slice(0, 200);
      }
    }
    if (db) await db.$disconnect().catch(() => {});
    stopProxy();
    if (out.verdict === 'BACKEND_PASS' &&
      (out.fixture?.deactivated !== true || out.proxy.removed !== true)) {
      out.verdict = 'PARTIAL';
      out.finding = 'One durable log was verified, but fixture deactivation or owned-proxy cleanup was not confirmed.';
    }
    out.finishedAt = new Date().toISOString();
    saveEvidence();
    console.log(serialize({ runId, verdict: out.verdict, jsonFile, mdFile,
      agentLogCount: out.checks.agentLogCount, purchaseItemEffects: out.checks.purchaseItemEffects,
      proxyRemoved: out.proxy.removed, blocker: out.blocker }));
  }
}
