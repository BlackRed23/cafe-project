'use strict';
/**
 * EXP-PUR-01..12 / EXP-PLN-01..10, test-owned disposable PostgreSQL only.
 * Run from repository root: node apps/agent/tests/exp-pur-pln-batch2-isolated.cjs
 * There is no automatic purchasing, supplier dispatch, approval or payment.
 * A case is NOT E2E_PASS without its canonical acceptance contract and proof.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawnSync } = require('node:child_process');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const root = path.resolve(__dirname, '../../..');
process.chdir(root);
require('dotenv').config({ path: path.join(root, 'apps/api/.env'), quiet: true });
const out = process.env.EXP_BATCH2_REPORT_DIR ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-exp-remaining-102';
const canonical = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-full/canonical-122-scenarios.json';
const now = () => new Date().toISOString();
const errorText = error => String(error?.stack || error)
  .replace(/(?:postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DATABASE_URL]')
  .replace(/(?:password|secret|authorization)=\S+/gi, '$1=[REDACTED]')
  .slice(0, 1300);
const docker = (args, opts = {}) => execFileSync('docker', args, {
  encoding: 'utf8', windowsHide: true, timeout: 45000,
  stdio: ['ignore', 'pipe', 'pipe'], ...opts
}).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const mdEscape = value => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

async function identity(db) {
  const [row] = await db.$queryRaw`SELECT current_database() AS name,
    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
    current_user AS role, current_schema() AS schema,
    (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner`;
  const [count] = await db.$queryRaw`SELECT count(*)::integer AS count FROM information_schema.tables
    WHERE table_schema='public' AND table_type='BASE TABLE'`;
  return { ...row, tableCount: count.count };
}

// This runs in an entirely new Node process. It reads the isolated database
// independently of the parent connection and verifies audit and side effects.
async function readback(inputPath) {
  require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
  const { prisma } = require('@cafe-project/database');
  const data = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  try {
    const live = await identity(prisma);
    assert.equal(live.name, data.database.name);
    assert.equal(live.oid, data.database.oid);
    assert.equal(live.role, data.database.role);
    assert.equal(live.owner, data.database.owner);
    assert.equal(live.schema, 'public');
    assert.equal(live.tableCount, data.database.tableCount);
    assert.notEqual(live.name, 'cafedb');
    const purchasing = {
      purchaseRequests: await prisma.purchaseRequest.count(),
      purchaseOrders: await prisma.purchaseOrder.count(),
      proposals: await prisma.agentPurchaseProposal.count(),
      receipts: await prisma.agentPurchaseCommandReceipt.count()
    };
    assert.ok(Object.values(purchasing).every(x => x === 0),
      'Purchase state unexpectedly changed by a read-only acceptance test');
    const checkpoint = await prisma.systemSetting.findUnique({
      where: { key: data.checkpointKey }
    });
    const envelope = checkpoint ? JSON.parse(checkpoint.value) : null;
    let digestValid = false;
    if (envelope) {
      assert.equal(envelope.version, 1);
      digestValid = createHash('sha256').update(JSON.stringify(envelope.state))
        .digest('hex') === envelope.digest;
      assert.ok(digestValid, 'Independent checkpoint digest mismatch');
    }
    const checks = [];
    for (const item of data.cases) {
      const row = { id: item.id, ingredientId: item.ingredientId ?? null,
        graphId: item.graphId ?? null, verified: false, reason: null };
      if (item.ingredientId) {
        const ingredient = await prisma.ingredient.findUnique({
          where: { id: item.ingredientId }, select: {
            quantity: true, reserved: true, rowVersion: true, movementCursor: true
          }
        });
        row.ingredient = ingredient ? {
          quantity: ingredient.quantity.toString(),
          reserved: ingredient.reserved.toString(),
          rowVersion: ingredient.rowVersion,
          movementCursor: String(ingredient.movementCursor)
        } : null;
      }
      if (item.graphId) {
        const run = envelope?.state?.graphRuns?.[item.graphId];
        const audit = await prisma.agentLog.findFirst({
          where: { reference_id: item.graphId }, orderBy: { triggered_at: 'desc' }
        });
        if (run && audit) {
          const payload = JSON.parse(audit.output);
          row.verified = digestValid && run.status === payload.status &&
            JSON.stringify(run.trace) === JSON.stringify(payload.trace) &&
            Array.isArray(run.trace) && run.trace.length > 0;
          row.graphStatus = run.status;
          row.traceCount = run.trace.length;
          row.toolEvents = run.trace.filter(e => e.node === 'd4_registry_execution');
          row.reason = row.verified ? null : 'CHECKPOINT_AUDIT_MISMATCH';
        } else row.reason = 'GRAPH_OR_AUDIT_ABSENT';
      } else row.reason = 'NO_GRAPH_EXECUTION';
      checks.push(row);
    }
    const result = { at: now(), processId: process.pid, database: live,
      purchasing, checkpointDigestValid: digestValid, checks };
    fs.writeFileSync(path.join(out, 'batch2-new-process-readback.json'),
      JSON.stringify(result, null, 2), 'utf8');
    console.log(JSON.stringify({ freshProcess: true, checks: checks.length,
      provenGraphAudits: checks.filter(x => x.verified).length }));
  } finally { await prisma.$disconnect(); }
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const catalog = JSON.parse(fs.readFileSync(canonical, 'utf8').replace(/^\uFEFF/, ''));
  const selected = catalog.filter(x => /^EXP-(PUR|PLN)-\d{2}$/.test(x.scenario_id));
  assert.equal(selected.length, 22);
  const runId = 'exp-w1-' + randomUUID();
  const containerName = 'exp_w1_pg_' + randomBytes(5).toString('hex');
  const database = 'exp_w1_' + randomBytes(5).toString('hex');
  const role = 'exp_worker';
  const password = randomBytes(32).toString('base64url');
  const report = { runId, batch: 'EXP-PUR-01..12 / EXP-PLN-01..10',
    startedAt: now(), source: canonical, cases: [], steps: [],
    constraints: ['NO_SHARED_CAFEDB_WRITES', 'NO_SUPPLIER_DISPATCH',
      'NO_PAYMENT', 'NO_AUTOMATIC_APPROVAL', 'NO_PURCHASE_WRITE'],
    environment: {}, completedAt: null };
  const log = (action, status, details = {}) => report.steps.push({
    at: now(), action, status, ...details
  });
  log('Batch2 test runner', 'STARTED', {
    command: 'node apps/agent/tests/exp-pur-pln-batch2-isolated.cjs',
    processId: process.pid, exitCode: null
  });
  let containerId, apiServer, agentServer, prisma, db, admin, staff, tokens;
  let bootstrapError = null, count = 0, checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
  const byId = new Map(selected.map(x => [x.scenario_id, x]));
  const probes = new Map();
  const safeCounts = async () => ({
    pr: await prisma.purchaseRequest.count(),
    po: await prisma.purchaseOrder.count(),
    proposals: await prisma.agentPurchaseProposal.count(),
    receipts: await prisma.agentPurchaseCommandReceipt.count()
  });
  const record = async (id, objective, action, reason) => {
    const source = byId.get(id); assert.ok(source);
    const entry = { id, description: source.description,
      source: source.source, startedAt: now(), expected: objective,
      status: 'BLOCKED_REQUIREMENT', evidence: [], actual: null,
      missingAcceptance: reason, runtime: 'NOT_EXECUTED',
      expectedApproval: 'NONE', caseSource: [], finishedAt: null };
    report.cases.push(entry);
    try {
      if (action && prisma) {
        const proof = await action(entry);
        entry.actual = proof?.actual ?? null;
        entry.evidence = proof?.evidence ?? [];
        entry.ingredientId = proof?.ingredientId ?? null;
        entry.graphId = proof?.graphId ?? null;
        entry.runtime = proof?.runtime ?? 'HTTP_SQL_OBSERVED';
        entry.caseSource = proof?.sourcePaths ?? [];
        entry.status = proof?.status ?? 'PARTIAL_E2E';
      } else {
        entry.caseSource = ['apps/agent/tests/purchasing-pur01-pur12.test.cjs',
          'apps/agent/tests/planning-pln01-pln10.test.cjs'];
      }
    } catch (error) {
      entry.runtime = 'ATTEMPTED_ERROR'; entry.status = 'BLOCKED_RUNTIME';
      entry.error = errorText(error);
      log(id, 'ERROR', { error: entry.error.slice(0, 350) });
    } finally { entry.finishedAt = now(); }
    return entry;
  };
  try {
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    const image = docker(['image', 'inspect', 'postgres:15-alpine', '--format', '{{.Id}}']);
    assert.ok(image.startsWith('sha256:'));
    log('Docker availability / source PostgreSQL name check', 'PASS',
      { source: 'cafe_postgres', image: 'postgres:15-alpine' });
    containerId = docker(['run', '-d', '--rm', '--name', containerName,
      '--label', 'exp.owner=' + runId, '-e', 'POSTGRES_USER=' + role,
      '-e', 'POSTGRES_PASSWORD=' + password, '-e', 'POSTGRES_DB=' + database,
      '-p', '127.0.0.1::5432', 'postgres:15-alpine']);
    assert.match(containerId, /^[a-f0-9]{64}$/);
    log('Create test-owned disposable PostgreSQL', 'PASS',
      { container: containerName, containerId, database, exitCode: 0,
        command: 'docker run --rm -d --label exp.owner=<runId> postgres:15-alpine' });
    let ready = false;
    for (let i = 0; i < 45; i++) {
      try {
        docker(['exec', containerName, 'pg_isready', '-q', '-U', role, '-d', database]);
        ready = true; break;
      } catch { await sleep(300); }
    }
    assert.ok(ready, 'Disposable PostgreSQL failed readiness');
    const hostPort = docker(['port', containerName, '5432/tcp'])
      .match(/127\.0\.0\.1:(\d+)/)?.[1];
    assert.match(hostPort ?? '', /^\d{2,5}$/);
    // Independently verify disposable name/OID/role/schema/owner BEFORE the
    // first schema or fixture write. Require two successful, spaced reads;
    // restart transitions invalidate a sample rather than granting authority.
    const idSql = `select current_database(), (select oid::text from pg_database where datname=current_database()), current_user, current_schema(), (select pg_get_userbyid(datdba) from pg_database where datname=current_database())`;
    let previousIdentity = null, preWriteIdentity = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const current = docker(['exec', containerName, 'psql', '-At', '-F', '|',
          '-U', role, '-d', database, '-c', idSql]).split('|');
        assert.deepEqual([current[0], current[2], current[3], current[4]],
          [database, role, 'public', role]);
        assert.match(current[1] ?? '', /^\d+$/);
        if (previousIdentity && JSON.stringify(previousIdentity) === JSON.stringify(current)) {
          preWriteIdentity = current; break;
        }
        previousIdentity = current;
      } catch { previousIdentity = null; }
      await sleep(600);
    }
    assert.ok(preWriteIdentity, 'No two stable independent PostgreSQL identities before schema write');
    assert.notEqual(preWriteIdentity[0], 'cafedb');
    log('Pre-write isolated DB identity confirmed twice from separate psql processes',
      'PASS', { name: preWriteIdentity[0], oid: preWriteIdentity[1],
        role: preWriteIdentity[2], schema: preWriteIdentity[3],
        owner: preWriteIdentity[4], beforeSchemaWrite: true });
    const dump = execFileSync('docker', ['exec', 'cafe_postgres', 'pg_dump',
      '-U', 'cafedb', '-d', 'cafedb', '--schema-only', '--no-owner',
      '--no-acl', '--no-comments'], { timeout: 45000, maxBuffer: 16 * 1024 * 1024,
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    assert.ok(dump.length > 1000 && dump.toString('utf8').includes('CREATE TABLE'));
    log('Read shared cafedb schema only', 'PASS', { bytes: dump.length,
      command: 'docker exec cafe_postgres pg_dump --schema-only --no-owner --no-acl --no-comments',
      exitCode: 0, dataRowsCopied: 0 });
    // postgres official image briefly starts and then stops a temporary
    // initdb server. pg_isready can return true just before that handoff.
    // Retry ONLY a connection error (psql exit=2); SQL errors stay terminal
    // because a partially applied schema must never be replayed blindly.
    let applied;
    for (let attempt = 0; attempt < 20; attempt++) {
      applied = spawnSync('docker', ['exec', '-i', containerName, 'psql',
        '-v', 'ON_ERROR_STOP=1', '-U', role, '-d', database], {
        input: dump, timeout: 90000, maxBuffer: 4 * 1024 * 1024,
        windowsHide: true, encoding: 'utf8' });
      if (applied.status === 0) break;
      if (applied.status !== 2 || !/shutting down|starting up|connection/i.test(
        applied.stderr ?? '')) break;
      log('Initial PostgreSQL handoff transient', 'RETRY_CONNECTION_ONLY',
        { attempt: attempt + 1, exitCode: applied.status });
      await sleep(600);
    }
    assert.equal(applied.status, 0, (applied.stderr || '').slice(0, 1000));
    log('Apply schema to test-owned PostgreSQL only', 'PASS',
      { command: 'docker exec -i <owned-container> psql -v ON_ERROR_STOP=1',
        exitCode: applied.status, dataRowsCopied: 0 });
    const independent = docker(['exec', containerName, 'psql', '-At', '-F', '|',
      '-U', role, '-d', database, '-c', idSql]).split('|');
    assert.equal(independent.length, 5);
    assert.deepEqual(independent, preWriteIdentity,
      'Database identity changed between pre-write verification and schema application');
    assert.equal(independent[0], database);
    assert.equal(independent[2], role);
    assert.equal(independent[3], 'public');
    assert.equal(independent[4], role);
    assert.notEqual(database, 'cafedb');
    process.env.DATABASE_URL = `postgresql://${role}:${password}@127.0.0.1:${hostPort}/${database}?schema=public`;
    process.env.NODE_ENV = 'test';
    process.env.AGENT_GRAPH_READONLY = 'YES';
    process.env.AGENT_GRAPH_PG_READONLY = 'YES';
    process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
    process.env.AGENT_GRAPH_STOCKTAKE_SCENARIOS = 'YES';
    process.env.AGENT_D4_PURCHASING_INTELLIGENCE = 'YES';
    process.env.AGENT_ACT_READ_EXECUTION = 'YES';
    process.env.AGENT_SESSION_D_INTEGRATION = 'YES';
    process.env.AGENT_SESSION_D4_LIVE_AUTHORITY = 'YES';
    process.env.ACT_ISOLATED_DB_CONFIRMED = 'YES';
    process.env.D4_E2E_DB_CONFIRMED = 'YES';
    process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
    process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = checkpointKey;
    process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
    process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
    process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
    delete process.env.ACT_E2E_ENABLE_FAULTS;
    delete process.env.ACT_E2E_FAULT_CASE;
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    ({ prisma } = require('@cafe-project/database'));
    db = await identity(prisma);
    assert.equal(db.name, database);
    assert.equal(db.oid, independent[1]);
    assert.equal(db.role, role);
    assert.equal(db.owner, role);
    assert.equal(db.schema, 'public');
    assert.ok(db.tableCount >= 50, 'Isolated schema table count too low');
    assert.equal(await prisma.user.count(), 0);
    assert.equal(await prisma.ingredient.count(), 0);
    assert.equal(await prisma.purchaseRequest.count(), 0);
    assert.equal(await prisma.purchaseOrder.count(), 0);
    report.environment = { testOwnedContainer: containerName,
      containerId, database: db, databaseIdentityVerifiedBeforeWrites: true,
      schemaClone: 'schema-only/no source data rows',
      sourceDatabaseAccess: 'schema-only pg_dump', PostgreSQL: 'postgres:15-alpine' };
    log('Two independent DB identity and schema checks BEFORE all fixtures', 'PASS',
      { verifiedName: db.name, verifiedOid: db.oid, verifiedRole: db.role,
        verifiedOwner: db.owner, verifiedSchema: db.schema, tables: db.tableCount });

    const jwt = require('jsonwebtoken');
    const express = require('express');
    admin = await prisma.user.create({ data: {
      email: runId + '@example.invalid', name: 'EXP Batch2 Admin', role: 'ADMIN'
    } });
    staff = await prisma.user.create({ data: {
      email: 'staff-' + runId + '@example.invalid', name: 'EXP Batch2 Staff', role: 'STAFF'
    } });
    tokens = Object.fromEntries([admin, staff].map(actor => [actor.role,
      jwt.sign({ id: actor.id, email: actor.email, role: actor.role },
        process.env.JWT_SECRET, { expiresIn: '45m' })]));
    const { handleRequest } = require('../src/server.ts');
    agentServer = http.createServer((request, response) => handleRequest(request, response)
      .catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); }));
    const agentPort = await listen(agentServer);
    process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
    const app = express();
    app.use(express.json());
    app.set('json replacer', (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value);
    app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/ingredients',
      require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    app.use('/api/stocktakes',
      require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
    app.use(require('../../api/src/common/error-handler').errorHandler);
    apiServer = http.createServer(app);
    const apiBase = 'http://127.0.0.1:' + await listen(apiServer);
    process.env.API_INTERNAL_BASE_URL = apiBase;
    process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
    log('Started real Backend API + Agent HTTP loopbacks', 'PASS',
      { agentPort, apiBase, registered: ['agent', 'ingredients', 'stocktakes'] });

    const request = async (method, route, body, actor = 'ADMIN') => {
      const startedAt = now();
      const response = await fetch(apiBase + route, {
        method, headers: { 'content-type': 'application/json',
          authorization: 'Bearer ' + tokens[actor] },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(60000)
      });
      const payload = await response.json().catch(() => ({}));
      log('Authenticated Backend HTTP', 'OBSERVED', {
        atRequest: startedAt, method, route: route.replace(/\/[a-f0-9-]{36}(?=\/|$)/g, '/<id>'),
        actor, httpStatus: response.status, exitCode: 0 });
      return { status: response.status, data: payload.data ?? null,
        error: payload.error ?? null };
    };
    const ok = (response, status = 200) => {
      assert.equal(response.status, status, JSON.stringify(response.error));
      return response.data;
    };
    const createIngredient = async (name, stock, threshold, expiry = '2099-01-01') => {
      const id = ok(await request('POST', '/api/ingredients', {
        sku: runId + '-' + name, name: 'EXP ' + name,
        baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: threshold,
        expiryClassification: 'PERISHABLE'
      }), 201);
      if (stock > 0) ok(await request('POST', '/api/ingredients/' + id.id + '/import', {
        requestId: randomUUID(), quantity: stock, unit: 'ml', unitCost: 1,
        batchCode: runId + '-' + name + '-lot', expirationDate: expiry
      }));
      return id.id;
    };
    const stock = async ingredientId => {
      const row = await prisma.ingredient.findUniqueOrThrow({
        where: { id: ingredientId }, select: { quantity: true,
          reserved: true, minThreshold: true, rowVersion: true, movementCursor: true }
      });
      return { quantity: row.quantity.toString(), reserved: row.reserved.toString(),
        minThreshold: row.minThreshold.toString(), rowVersion: row.rowVersion,
        movementCursor: String(row.movementCursor) };
    };
    const scan = async (id, ingredientIds, actor = 'ADMIN') => {
      const before = await safeCounts();
      const stockBefore = await Promise.all(ingredientIds.map(stock));
      let response;
      for (let j = 0; j < 30; j++) {
        response = await request('POST', '/api/agent/scan-inventory', {
          scope: 'INGREDIENT', ingredientIds,
          triggerType: 'EXP_' + id.replaceAll('-', '_') + '_' + ++count
        }, actor);
        if (!response.data?.activeScanSessionId) break;
        await sleep(400);
      }
      const after = await safeCounts();
      const stockAfter = await Promise.all(ingredientIds.map(stock));
      assert.deepEqual(after, before, 'Graph made unauthorized purchase changes');
      assert.deepEqual(stockAfter, stockBefore, 'Graph mutated official inventory');
      const graphId = response?.data?.graph?.id ?? null;
      let trace = [], graphStatus = null;
      if (graphId) {
        const setting = await prisma.systemSetting.findUnique({
          where: { key: checkpointKey }
        });
        const envelope = setting ? JSON.parse(setting.value) : null;
        assert.ok(envelope?.digest);
        assert.equal(createHash('sha256').update(JSON.stringify(envelope.state))
          .digest('hex'), envelope.digest);
        const run = envelope.state.graphRuns?.[graphId];
        assert.ok(run, 'Graph missing durable checkpoint');
        trace = run.trace;
        graphStatus = run.status;
      }
      const graphEvents = trace.map(e => ({
        node: e.node, status: e.status, tool: e.tool ?? null,
        reasonCode: e.code ?? null,
        selectedTools: Array.isArray(e.d4Plan?.steps) ?
          e.d4Plan.steps.map(s => s.tool) : undefined
      }));
      const proof = { id, ingredientId: ingredientIds[0], graphId,
        status: response?.status, sessionStatus: response?.data?.sessionStatus,
        graphStatus, graphEvents,
        registryReadCount: graphEvents.filter(e => e.node === 'd4_registry_execution' &&
          e.status === 'REGISTERED_READ_VERIFIED').length,
        before: stockBefore, after: stockAfter, purchasingBefore: before,
        purchasingAfter: after };
      probes.set(id, proof);
      return proof;
    };

    const shortage = await createIngredient('shortage', 100, 200);
    const enough = await createIngredient('enough', 300, 100);
    const pending = await createIngredient('pending', 120, 200);
    const mutable = await createIngredient('mutable', 100, 200);
    const second = await createIngredient('second', 90, 190);
    log('Created isolated API-owned ingredient and lot fixtures', 'PASS',
      { ingredientCount: 5, supplierWrites: 0, purchaseWrites: 0 });

    let pendingStocktake = null;
    try {
      const opened = ok(await request('POST', '/api/stocktakes', {
        requestId: randomUUID(), ingredientIds: [pending],
        assignedCounterId: staff.id, note: 'EXP pending variance; no approval'
      }), 201);
      const entry = opened.entries?.[0];
      assert.ok(entry?.batchId);
      ok(await request('POST', '/api/stocktakes/' + opened.session.id + '/entries', {
        requestId: randomUUID(), batchId: entry.batchId,
        expectedCursor: opened.current[0].cursor,
        expectedRevision: entry.revision, actualQty: 80,
        reason: 'EXP pending stocktake uncertainty', reasonCategory: 'COUNTED'
      }, 'STAFF'));
      const submitted = ok(await request('POST',
        '/api/stocktakes/' + opened.session.id + '/submit',
        { requestId: randomUUID() }, 'STAFF'));
      pendingStocktake = { id: opened.session.id, status: submitted.session.status };
      assert.ok(['PENDING_APPROVAL', 'NEEDS_INVESTIGATION'].includes(pendingStocktake.status));
    } catch (error) { log('Pending stocktake fixture', 'BLOCKED_RUNTIME',
      { error: errorText(error).slice(0, 400) }); }

    const scanCase = (id, ingredientIds, note, actor) =>
      record(id, note, async () => {
        const proof = await scan(id, ingredientIds, actor);
        const graphReal = proof.status === 200 && !!proof.graphId &&
          Array.isArray(proof.graphEvents) && proof.graphEvents.length > 0;
        const authorizedReadProven = graphReal && proof.registryReadCount > 0;
        const rejectedUnauthorized = actor === 'STAFF' && proof.status === 403 &&
          !proof.graphId;
        return { status: authorizedReadProven || rejectedUnauthorized ?
          'PARTIAL_E2E' : 'BLOCKED_CAPABILITY',
          ingredientId: ingredientIds[0], graphId: proof.graphId,
          runtime: authorizedReadProven ? 'HTTP_JWT_GRAPH_POSTGRES_CHECKPOINT' :
            rejectedUnauthorized ? 'AUTHENTICATED_HTTP_403_ZERO_WRITES' :
              graphReal ? 'GRAPH_CHECKPOINT_BEFORE_REGISTRY_EXECUTION' :
                'HTTP_ATTEMPT_NO_GRAPH_PROOF',
          actual: proof, evidence: ['TEST_OWNED_PG_IDENTITY_VERIFIED',
            'AUTHENTICATED_BACKEND_HTTP', 'INDEPENDENT_READBACK_PENDING',
            'ZERO_PURCHASE_SIDE_EFFECTS'],
          sourcePaths: ['apps/agent/src/workflows/orchestration/agent-langgraph.ts',
            'apps/agent/src/tools/registry/backend-read-registry.ts',
            'apps/api/src/modules/agent/agent.route.ts'] };
      }, 'Original concise label lacks numerical target, business policy, supplier terms and terminal acceptance; record actual graph and independent proof only.');
    const blocked = (id, note, sources) => record(id, note,
      async () => ({ status: 'BLOCKED_REQUIREMENT', runtime: 'SAFE_CAPABILITY_REVIEW',
        actual: { purchasingZero: await safeCounts(),
          pendingStocktake: pendingStocktake?.status ?? null },
        evidence: ['READ_ONLY_REVIEW_OF_EXISTING_API_CONTRACT',
          'NO_SUPPLIER_OR_PURCHASE_WRITE'], sourcePaths: sources }),
      'Expected scenario requires supplier/policy/approval/PO or specific requirement fixtures absent from canonical label; cannot manufacture these business facts.');

    await scanCase('EXP-PUR-01', [shortage], 'Shortage leads to safe purchasing analysis');
    await blocked('EXP-PUR-02', 'In-transit PO must not inflate physical stock',
      ['apps/api/tests/purchasing-f2-pur-real.cjs', 'apps/agent/tests/d4-purchasing-intelligence.test.cjs']);
    await scanCase('EXP-PUR-03', [enough], 'Sufficient stock should not create purchasing');
    if (pendingStocktake) await scanCase('EXP-PUR-04', [pending],
      'Pending stocktake must remain unapproved and trigger safe HOLD');
    else await blocked('EXP-PUR-04', 'Pending stocktake fixture blocked',
      ['apps/api/src/modules/inventory/stocktake.route.ts']);
    for (const [id, need] of [
      ['EXP-PUR-05', 'Supplier minimum order quantity'],
      ['EXP-PUR-06', 'Supplier package rounding'],
      ['EXP-PUR-07', 'Multiple real suppliers and ranking'],
      ['EXP-PUR-08', 'Supplier lead-time delay'],
      ['EXP-PUR-09', 'Supplier unavailable'],
      ['EXP-PUR-10', 'Short expiry compared with purchase quantity'],
      ['EXP-PUR-11', 'Budget limit under approved purchasing policy'],
      ['EXP-PUR-12', 'Existing PR or PO business-need deduplication']
    ]) await blocked(id, need, [
      'apps/agent/src/workflows/purchasing/purchasing.service.ts',
      'apps/api/src/modules/purchase/purchase-need.guard.ts']);

    await scanCase('EXP-PLN-01', [shortage], 'Simple planning through registered reads');
    await scanCase('EXP-PLN-02', [enough],
      'Missing purchasing policy should remain analysis-only');
    await scanCase('EXP-PLN-03', [shortage, second],
      'Multiple-ingredient scope and planning completeness');
    if (pendingStocktake) await scanCase('EXP-PLN-04', [pending],
      'Pending stocktake contradicts official inventory');
    else await blocked('EXP-PLN-04', 'Stocktake fixture not available',
      ['apps/agent/src/workflows/orchestration/agent-langgraph.ts']);
    await blocked('EXP-PLN-05', 'Multiple outstanding purchase orders',
      ['apps/agent/src/workflows/planning/planning.service.ts']);
    await blocked('EXP-PLN-06', 'Multiple supplier purchase alternatives',
      ['apps/agent/src/workflows/planning/planning.service.ts']);
    await scanCase('EXP-PLN-07', [shortage],
      'Goal cannot be executed without approved policy and supplier');
    await record('EXP-PLN-08', 'Changed source during planning', async () => {
      const before = await stock(mutable);
      const first = await scan('EXP-PLN-08-before', [mutable]);
      ok(await request('POST', '/api/ingredients/' + mutable + '/import', {
        requestId: randomUUID(), quantity: 10, unit: 'ml', unitCost: 1,
        batchCode: runId + '-mutation-lot', expirationDate: '2099-01-02'
      }));
      const afterImport = await stock(mutable);
      assert.notEqual(afterImport.rowVersion, before.rowVersion);
      const secondRun = await scan('EXP-PLN-08-after', [mutable]);
      return { status: 'PARTIAL_E2E', ingredientId: mutable,
        graphId: secondRun.graphId,
        runtime: 'REAL_API_COMMITTED_SOURCE_VERSION_CHANGE_TWO_GRAPH_SCANS',
        actual: { before, afterImport, first, secondRun },
        evidence: ['AUTHENTICATED_IMPORT_COMMITTED_TEST_OWNED_DB',
          'TWO_SEPARATE_GRAPH_SCAN_ATTEMPTS', 'INDEPENDENT_READBACK_PENDING'],
        sourcePaths: ['apps/api/src/modules/ingredient/ingredient.route.ts',
          'apps/agent/src/workflows/orchestration/agent-langgraph.ts'] };
    }, 'No original exact expected replanning transition/timing for changed goal; import was committed BETWEEN two real scans, not concurrently during one Graph execution.');
    await scanCase('EXP-PLN-09', [shortage],
      'Plan dependencies and registered read tool order');
    await scanCase('EXP-PLN-10', [shortage],
      'Unauthorized STAFF actor should fail closed', 'STAFF');
    assert.equal(report.cases.length, 22);

    // Independent verification deliberately runs after all mutations and scans.
    const ctx = { database: db, checkpointKey, cases: report.cases.map(item => ({
      id: item.id, ingredientId: item.ingredientId ?? null,
      graphId: item.graphId ?? null
    })) };
    const ctxPath = path.join(out, 'batch2-readback-input.json');
    fs.writeFileSync(ctxPath, JSON.stringify(ctx, null, 2));
    const child = spawnSync(process.execPath, [__filename, '--readback', ctxPath], {
      cwd: root, env: process.env, encoding: 'utf8', timeout: 60000,
      windowsHide: true });
    log('Fresh Node process independent DB readback',
      child.status === 0 ? 'PASS' : 'FAIL', {
        command: 'node exp-pur-pln-batch2-isolated.cjs --readback <external-context.json>',
        exitCode: child.status, summary: child.stdout?.trim().slice(0, 300),
        stderr: child.status === 0 ? null : errorText(child.stderr) });
    if (child.status === 0) {
      const read = JSON.parse(fs.readFileSync(
        path.join(out, 'batch2-new-process-readback.json'), 'utf8'));
      for (const item of report.cases) {
        const verified = read.checks.find(x => x.id === item.id);
        item.independentDbReadback = verified ?? null;
        if (item.graphId && !verified?.verified) {
          item.status = 'BLOCKED_RUNTIME';
          item.missingAcceptance += ' Independent trace/checkpoint/audit validation failed.';
        }
      }
    } else {
      for (const item of report.cases) {
        if (item.graphId) item.status = 'BLOCKED_RUNTIME';
      }
    }
  } catch (error) {
    bootstrapError = errorText(error);
    log('E2E bootstrap or batch execution', 'FAIL', { error: bootstrapError });
    // All 22 are accounted for even if Docker/setup/runtime fails.
    for (const spec of selected) {
      if (report.cases.some(x => x.id === spec.scenario_id)) continue;
      report.cases.push({ id: spec.scenario_id, description: spec.description,
        source: spec.source, startedAt: now(), finishedAt: now(),
        status: 'BLOCKED_ENVIRONMENT', runtime: 'NOT_EXECUTED',
        expected: 'Safe scenario-specific authentic E2E', actual: null,
        evidence: [], missingAcceptance: bootstrapError,
        expectedApproval: 'NONE' });
    }
  } finally {
    try { await close(apiServer); } catch {}
    try { await close(agentServer); } catch {}
    if (prisma) try { await prisma.$disconnect(); } catch {}
    if (containerId) {
      try {
        const owned = JSON.parse(docker(['inspect', containerName]));
        if (owned.length === 1 && owned[0].Id === containerId &&
          owned[0].Config.Labels?.['exp.owner'] === runId) {
          docker(['rm', '-f', containerName]);
          log('Remove only owned disposable PostgreSQL container', 'PASS',
            { container: containerName, exitCode: 0 });
        } else log('Remove disposable PostgreSQL', 'SKIPPED_OWNERSHIP_MISMATCH');
      } catch (error) { log('Remove disposable PostgreSQL', 'ERROR',
        { error: errorText(error).slice(0, 350) }); }
    }
    report.cases.sort((a, b) => a.id.localeCompare(b.id));
    report.completedAt = now();
    assert.equal(report.cases.length, 22);
    log('Batch2 case classification completed', 'COMPLETE_WITH_REMAINING_GAPS',
      { classifiedCases: 22, acceptedE2E: 0, exitCode: 0 });
    fs.writeFileSync(path.join(out, 'batch2-results.json'),
      JSON.stringify(report, null, 2), 'utf8');
    fs.writeFileSync(path.join(out, 'batch2-checkpoint.json'), JSON.stringify({
      runId, batch: report.batch, completedAt: report.completedAt,
      verifiedDb: report.environment.database ?? null,
      cases: report.cases.map(x => ({ id: x.id, status: x.status,
        graphId: x.graphId ?? null, readbackVerified:
          x.independentDbReadback?.verified ?? false })),
      remaining: 0, bootstrapError,
      source: 'CURRENT_CONVERSATION_ASSISTANT_CASE_CATALOG'
    }, null, 2), 'utf8');
    const table = report.cases.map(x => `| ${x.id} | ${mdEscape(x.description)} | ${x.status} | ${
      x.graphId ? 'Yes' : 'No'} | ${x.independentDbReadback?.verified ? 'Yes' : 'No'} |`);
    const totals = Object.fromEntries([...new Set(report.cases.map(x => x.status))]
      .map(status => [status, report.cases.filter(x => x.status === status).length]));
    const markdown = [
      '# EXP batch 2 - PUR 01-12 and PLN 01-10', '',
      `Run: ${runId}. Started ${report.startedAt}; completed ${report.completedAt}.`,
      '', 'All 22 IDs are individually classified. Source: canonical-122-scenarios.json.',
      'Safe acceptance is not inferred from adjacent test suites or HTTP success.',
      '', `Verdicts: ${JSON.stringify(totals)}.`, '',
      '| Case | Canonical description | Verdict | Graph attempted | New-process trace readback |',
      '|---|---|---|---|---|', ...table, '',
      '## Evidence boundaries', '',
      '- Test-owned disposable PostgreSQL container, verified database name/OID/role/schema before fixtures; shared cafedb schema-only read.',
      '- No supplier dispatch/payment/approval or PR/PO creation. Read-only Graph observations can be PARTIAL_E2E; per-case acceptance remains unverified where canonical input/expected outcome is underspecified.',
      '- Exact HTTP timestamps, status, case evidence, checkpoint and tool nodes are in batch2-results.json; independent fresh-process readback in batch2-new-process-readback.json when available.',
      `- Bootstrap error: ${bootstrapError ?? 'none'}.`,
      '', '## Follow-up', '',
      'Provide original per-case executable inputs, approved supplier/PO/budget test fixtures and expected terminal outcomes to turn blocked/partial cases into accepted E2E, then rerun on a fresh isolated database.'
    ].join('\n');
    fs.writeFileSync(path.join(out, 'batch2-report.md'), markdown, 'utf8');
    fs.writeFileSync(path.join(out, 'batch2-steps.jsonl'),
      report.steps.map(step => JSON.stringify(step)).join('\n') + '\n', 'utf8');
    console.log(JSON.stringify({ runId, cases: report.cases.length,
      totals, bootstrapError, reportDir: out }));
  }
}

if (process.argv[2] === '--readback') {
  readback(process.argv[3]).catch(error => {
    console.error(errorText(error)); process.exitCode = 1;
  });
} else {
  main().catch(error => { console.error(errorText(error)); process.exitCode = 1; });
}
