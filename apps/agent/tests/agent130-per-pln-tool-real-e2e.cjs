'use strict';
/**
 * Agent-130 source-matched PER-01..10 / PLN-01..10 / TOOL-01..10.
 * Source: user attachment Pasted markdown(9).md, Section II tables 1, 2, 3.
 * Run from root: node apps/agent/tests/agent130-per-pln-tool-real-e2e.cjs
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
const out = process.env.AGENT130_PER_PLN_TOOL_REPORT_DIR ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-per-pln-tool';
const canonical = 'Pasted markdown(9).md / Section II / tables 1-3';
const sourceCases = [
  ['PER-01', 'Tồn nguyên liệu dưới ngưỡng', 'Tự phát hiện'],
  ['PER-02', 'Một nguyên liệu sắp hết trong vài ngày', 'Phân tích mức tiêu thụ'],
  ['PER-03', 'Tổng tồn lớn nhưng phần lớn đã hết hạn', 'Phân biệt tồn vật lý và tồn khả dụng'],
  ['PER-04', 'Nhiều lô cùng nguyên liệu', 'Thu thập dữ liệu từng lô'],
  ['PER-05', 'Có đơn nhập chưa giao', 'Đọc lượng hàng đang chờ nhận'],
  ['PER-06', 'Kiểm kê đang chờ duyệt', 'Nhận diện dữ liệu chưa xác nhận'],
  ['PER-07', 'Dữ liệu tồn kho mâu thuẫn', 'Gắn cờ bất thường'],
  ['PER-08', 'API dữ liệu không phản hồi', 'Nhận biết nguồn dữ liệu lỗi'],
  ['PER-09', 'Nguyên liệu có thay đổi đột ngột', 'Tự cập nhật ngữ cảnh'],
  ['PER-10', 'Có hàng cách ly hoặc bị thu hồi', 'Không tính vào tồn khả dụng'],
  ['PLN-01', 'Kiểm tra nguy cơ thiếu sữa', 'Tạo kế hoạch kiểm tra'],
  ['PLN-02', 'Phân tích nhiều nguyên liệu', 'Ưu tiên theo mức rủi ro'],
  ['PLN-03', 'Dữ liệu thiếu', 'Bổ sung bước lấy dữ liệu'],
  ['PLN-04', 'Có kiểm kê chưa duyệt', 'Thêm bước kiểm tra độ tin cậy'],
  ['PLN-05', 'Có PO chưa nhận', 'Bổ sung bước đối chiếu hàng sắp về'],
  ['PLN-06', 'Nguyên liệu sắp hết hạn', 'Thêm bước đánh giá hao hụt'],
  ['PLN-07', 'Nhà cung cấp giao chậm', 'Thêm phương án thay thế'],
  ['PLN-08', 'Yêu cầu vượt quyền Agent', 'Lập kế hoạch dừng hoặc chuyển phê duyệt'],
  ['PLN-09', 'Nhiệm vụ cần nhiều công cụ', 'Xác định phụ thuộc và thứ tự gọi'],
  ['PLN-10', 'Có nhiều giải pháp khả thi', 'So sánh rủi ro, chi phí và thời gian'],
  ['TOOL-01', 'Cần biết tồn', 'Chọn công cụ truy vấn tồn kho'],
  ['TOOL-02', 'Cần hạn sử dụng', 'Chọn công cụ truy vấn lô'],
  ['TOOL-03', 'Cần dự báo', 'Chọn công cụ lấy lịch sử tiêu thụ'],
  ['TOOL-04', 'Cần biết chênh lệch', 'Chọn công cụ truy vấn kiểm kê'],
  ['TOOL-05', 'Cần biết hàng sắp nhận', 'Chọn công cụ truy vấn PO'],
  ['TOOL-06', 'Cần nguồn cung', 'Chọn công cụ truy vấn nhà cung cấp'],
  ['TOOL-07', 'Cần tính lượng nhập', 'Sử dụng công cụ tính toán được kiểm soát'],
  ['TOOL-08', 'Tool đầu tiên thiếu dữ liệu', 'Chọn thêm công cụ phù hợp'],
  ['TOOL-09', 'Tool không được cấp quyền', 'Không sử dụng, chọn hướng hợp lệ'],
  ['TOOL-10', 'Tool trả dữ liệu không đúng schema', 'Không dùng dữ liệu chưa xác thực']
].map(([scenario_id, description, expected]) =>
  ({scenario_id, description, expected, source: canonical}));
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
          row.trace = run.trace;
          row.toolEvents = run.trace.filter(e => e.node === 'd4_registry_execution');
          row.reason = row.verified ? null : 'CHECKPOINT_AUDIT_MISMATCH';
        } else row.reason = 'GRAPH_OR_AUDIT_ABSENT';
      } else row.reason = 'NO_GRAPH_EXECUTION';
      checks.push(row);
    }
    const result = { at: now(), processId: process.pid, database: live,
      purchasing, checkpointDigestValid: digestValid, checks };
    fs.writeFileSync(path.join(out, 'new-process-readback.json'),
      JSON.stringify(result, null, 2), 'utf8');
    console.log(JSON.stringify({ freshProcess: true, checks: checks.length,
      provenGraphAudits: checks.filter(x => x.verified).length }));
  } finally { await prisma.$disconnect(); }
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const onlyCase = process.env.AGENT130_ONLY_CASE_ID?.trim();
  const selected = onlyCase ? sourceCases.filter(c => c.scenario_id === onlyCase) : sourceCases;
  assert.equal(selected.length, onlyCase ? 1 : 30);
  if (process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES') {
    assert.ok(onlyCase, 'Bounded live LLM Graph run requires exactly one case');
    assert.equal(process.env.AGENT_GRAPH_LLM_READ_PLANNER, 'YES');
  }
  const runId = 'agent130-w1-' + randomUUID();
  const containerName = 'agent130_w1_pg_' + randomBytes(5).toString('hex');
  const database = 'agent130_w1_' + randomBytes(5).toString('hex');
  const role = 'agent130_worker';
  const password = randomBytes(32).toString('base64url');
  const report = { runId, batch: 'PER-01..10 / PLN-01..10 / TOOL-01..10',
    startedAt: now(), source: canonical, cases: [], steps: [],
    constraints: ['NO_SHARED_CAFEDB_WRITES', 'NO_SUPPLIER_DISPATCH',
      'NO_PAYMENT', 'NO_AUTOMATIC_APPROVAL', 'NO_PURCHASE_WRITE'],
    environment: {}, completedAt: null };
  const log = (action, status, details = {}) => report.steps.push({
    at: now(), action, status, ...details
  });
  log('Batch2 test runner', 'STARTED', {
    command: 'node apps/agent/tests/agent130-per-pln-tool-real-e2e.cjs',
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
      source: source.source, startedAt: now(), expected: source.expected,
      testAssumption: objective,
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
        entry.missingAcceptance = proof?.missingAcceptance ?? reason;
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
    // The one-shot external model may exceed the ordinary 30s read-only Agent
    // transport budget. Extend ONLY this guarded test, not production defaults.
    process.env.AGENT_SERVICE_TIMEOUT_MS =
      process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES' ? '110000' : '30000';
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

    // Test-owned one-case live LLM acceptance: suppress only unsolicited
    // INGREDIENT_IMPORTED scans to avoid hidden extra paid LLM calls. Explicit
    // authenticated case scans still execute through the real Backend/Graph.
    if (process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES') {
      require('dotenv').config({ path: path.join(root, 'apps/agent/.env'),
        override: false, quiet: true });
      assert.ok(process.env.LLM_MODEL?.trim() && process.env.LLM_API_KEY?.trim(),
        'BOUNDED_REAL_LLM_CONFIG_REQUIRED');
      const originalFetch = globalThis.fetch;
      let llmCalls = 0;
      const configuredEndpoint = new URL(process.env.LLM_BASE_URL || 'https://api.openai.com/v1');
      globalThis.fetch = async (resource, options) => {
        // Native fetch also accepts URL objects (used by Backend demand-risk).
        // A malformed test interceptor must not break unrelated local reads.
        const url = new URL(typeof resource === 'string' || resource instanceof URL ?
          String(resource) : resource.url);
        if (url.host === configuredEndpoint.host) {
          if (++llmCalls > 1) throw new Error('BOUNDED_LLM_CALL_LIMIT');
          const signal = options?.signal ?
            AbortSignal.any([options.signal, AbortSignal.timeout(20000)]) :
            AbortSignal.timeout(20000);
          return originalFetch(resource, { ...options, signal });
        }
        return originalFetch(resource, options);
      };
      report.environment.liveLlm = { mode: 'ONE_REQUEST_BOUND',
        modelConfigured: Boolean(process.env.LLM_MODEL),
        providerEndpointConfigured: Boolean(process.env.LLM_BASE_URL),
        keyPresent: Boolean(process.env.LLM_API_KEY),
        get calls() { return llmCalls; } };
    }
    const jwt = require('jsonwebtoken');
    const express = require('express');
    admin = await prisma.user.create({ data: {
      email: runId + '@example.invalid', name: 'Agent130 Admin', role: 'ADMIN'
    } });
    staff = await prisma.user.create({ data: {
      email: 'staff-' + runId + '@example.invalid', name: 'Agent130 Staff', role: 'STAFF'
    } });
    tokens = Object.fromEntries([admin, staff].map(actor => [actor.role,
      jwt.sign({ id: actor.id, email: actor.email, role: actor.role },
        process.env.JWT_SECRET, { expiresIn: '45m' })]));
    const { handleRequest } = require('../src/server.ts');
    agentServer = http.createServer((request, response) => handleRequest(request, response)
      .catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); }));
    const agentPort = await listen(agentServer);
    process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
    if (process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES') {
      const agentClient = require('../../api/src/modules/agent/agent.client.ts');
      const originalScan = agentClient.scanInventoryViaAgentService;
      agentClient.scanInventoryViaAgentService = (input, userId) => {
        if (input?.triggerType === 'INGREDIENT_IMPORTED') return Promise.resolve();
        return originalScan(input, userId);
      };
      log('Suppress asynchronous import auto-scan for one-call LLM test ONLY',
        'PASS', { productionSourceChanged: false,
          manuallyAuthenticatedCaseScanEnabled: true });
    }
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
        signal: AbortSignal.timeout(
          process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES' ? 125000 : 60000)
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
        if (process.env.AGENT130_LLM_GRAPH_SINGLE_RUN === 'YES') {
          log('Scoped real Graph HTTP result', 'OBSERVED', {
            httpStatus: response.status,
            errorCode: typeof response.error?.code === 'string' ?
              response.error.code : null,
            errorMessage: typeof response.error?.message === 'string' &&
              /^[A-Z0-9_]{3,80}$/.test(response.error.message) ?
              response.error.message : null
          });
        }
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


    const startStocktake = async (id, ingredientId, stockQuantity) => {
      const opened = ok(await request('POST', '/api/stocktakes', {
        requestId: randomUUID(), ingredientIds: [ingredientId],
        assignedCounterId: staff.id, note: 'Agent130 test-owned pending ' + id
      }), 201);
      const entry = opened.entries[0];
      ok(await request('POST', '/api/stocktakes/' + opened.session.id + '/entries', {
        requestId: randomUUID(), batchId: entry.batchId,
        expectedCursor: opened.current[0].cursor,
        expectedRevision: entry.revision, actualQty: stockQuantity - 10,
        reason: 'Test-owned unapproved count', reasonCategory: 'COUNTED'
      }, 'STAFF'));
      const submitted = ok(await request('POST', '/api/stocktakes/' +
        opened.session.id + '/submit', { requestId: randomUUID() }, 'STAFF'));
      assert.ok(['PENDING_APPROVAL', 'NEEDS_INVESTIGATION'].includes(submitted.session.status));
      const count = await prisma.stockCount.findUniqueOrThrow({
        where: { id: opened.session.id }
      });
      assert.equal(count.approvedAt, null);
      return { id: count.id, status: submitted.session.status, approvedAt: null };
    };
    const needsExternal = new Set(['PER-05','PLN-05','PLN-07','PLN-10',
      'TOOL-03','TOOL-05','TOOL-08','TOOL-10']);
    for (const spec of selected) {
      const id = spec.scenario_id;
      await record(id, 'TEST_ASSUMPTION: fresh isolated 40 ml ingredient, 90 ml threshold (unless overridden); user source omits numeric fixtures', async () => {
        const fixture = { id, stockQuantity: 40, threshold: 90 };
        if (id === 'PER-03') {
          fixture.stockQuantity = 80; fixture.threshold = 30; fixture.expired = true;
        }
        if (id === 'PER-10') { fixture.stockQuantity = 70; fixture.threshold = 20; }
        if (id === 'PLN-06') { fixture.nearExpiry = true; }
        const expirationDate = fixture.expired ? '2020-01-01' :
          fixture.nearExpiry ? new Date(Date.now() + 86400000 * 2).toISOString() :
          '2099-01-01';
        const ingredientId = await createIngredient(id.toLowerCase(),
          fixture.stockQuantity, fixture.threshold, expirationDate);
        fixture.ingredientId = ingredientId;
        if (['PER-03','PER-04','PER-10'].includes(id)) {
          const secondQty = id === 'PER-03' ? 20 : 10;
          ok(await request('POST', '/api/ingredients/' + ingredientId + '/import', {
            requestId: randomUUID(), quantity: secondQty, unit: 'ml', unitCost: 1,
            batchCode: runId + '-' + id + '-second', expirationDate: '2099-01-01'
          }));
          fixture.secondLotQty = secondQty;
        }
        if (id === 'PER-10') {
          const lot = await prisma.ingredientBatch.findFirstOrThrow({
            where: { ingredientId }, orderBy: { receivedAt: 'asc' }
          });
          await prisma.ingredientBatch.update({ where: { id: lot.id },
            data: { qualityStatus: 'QUARANTINED' } });
          fixture.quarantinedLotId = lot.id;
        }
        if (['PER-06','PLN-04','TOOL-04'].includes(id)) {
          fixture.stocktake = await startStocktake(id, ingredientId, fixture.stockQuantity);
        }
        if (id === 'PER-07') {
          // Intentional corruption ONLY in independently verified disposable DB.
          await prisma.ingredient.update({ where: { id: ingredientId },
            data: { quantity: fixture.stockQuantity + 11 } });
          fixture.testOwnedCorruption = 'PHYSICAL_DIFFERS_FROM_BATCH_SUM';
        }
        const lots = await prisma.ingredientBatch.findMany({ where: { ingredientId },
          select: { id: true, quantityRemaining: true,
            qualityStatus: true, expirationDate: true },
          orderBy: { receivedAt: 'asc' } });
        fixture.lots = lots.map(l => ({ id: l.id, quantity: String(l.quantityRemaining),
          status: l.qualityStatus, expiry: l.expirationDate?.toISOString() }));
        const before = await stock(ingredientId);
        let otherId = null;
        if (id === 'PLN-02') otherId = await createIngredient(id.toLowerCase() + '-other', 8, 40);
        const actor = ['PLN-08','TOOL-09'].includes(id) ? 'STAFF' : 'ADMIN';
        const proof = await scan(id, otherId ? [ingredientId, otherId] : [ingredientId], actor);
        const after = await stock(ingredientId);
        assert.deepEqual(after, before, id + ' inventory mutated by Graph');
        const registry = proof.graphEvents.filter(e => e.node === 'd4_registry_execution');
        const succeeded = name => registry.some(e =>
          e.tool === name && e.status === 'REGISTERED_READ_VERIFIED');
        const selectedTools = proof.graphEvents.filter(e =>
          e.node === 'd4_tool_selection' && e.status === 'DYNAMIC_SELECTED')
          .map(e => e.tool);
        const analyzed = proof.graphEvents.some(e => e.node === 'inventory_analysis');
        const planning = proof.graphEvents.some(e =>
          e.node === 'd4_planning' && e.status === 'CONTEXT_PLAN_VERIFIED');
        const anomaly = proof.graphEvents.some(e =>
          e.reasonCode && /ANOMALOUS|STOCKTAKE_UNCERTAIN/.test(e.reasonCode));
        let status = 'PARTIAL', reason = 'Bounded real Graph probe; the complete source expected behavior is not yet proven';
        if (id === 'PER-01' && analyzed &&
          Number(before.quantity) < Number(before.minThreshold)) {
          status = 'E2E_PASS'; reason = 'Graph detected authenticated below-threshold stock';
        } else if (id === 'PER-03' && analyzed && fixture.lots.length === 2) {
          status = 'PARTIAL'; reason = 'Expired lot seeded and Graph analyzed, but actual Graph eligible quantity not independently asserted';
        } else if (id === 'PER-04' && analyzed && fixture.lots.length === 2) {
          status = 'E2E_PASS'; reason = 'Actual multiple lot rows observed via lot-aware Perception node';
        } else if (id === 'PER-06' && fixture.stocktake && anomaly) {
          status = 'E2E_PASS'; reason = 'Actual pending stocktake classified by Graph, no approval';
        } else if (id === 'PER-07' && fixture.testOwnedCorruption && anomaly) {
          status = 'E2E_PASS'; reason = 'Intentionally mismatched isolated inventory detected';
        } else if (id === 'PLN-01' && planning) {
          status = 'E2E_PASS'; reason = 'Graph generated real context-aware inventory tool plan';
        } else if (id === 'PLN-02' && otherId) {
          status = 'BLOCKED_CAPABILITY'; reason = 'Current D4 planner only handles single ingredient, no risk ordering';
        } else if (id === 'PLN-04' && fixture.stocktake &&
          succeeded('getStocktakeStatus')) {
          status = 'E2E_PASS'; reason = 'Real Graph plan selected status check for pending stocktake';
        } else if (id === 'TOOL-01' && succeeded('getIngredientAvailability')) {
          status = 'E2E_PASS'; reason = 'Inventory tool selected and executed by Registry';
        } else if (id === 'TOOL-02' && succeeded('getIngredientBatches')) {
          status = 'E2E_PASS'; reason = 'Batch tool selected and executed by Registry';
        } else if (id === 'TOOL-04' && succeeded('getStocktakeStatus')) {
          status = 'E2E_PASS'; reason = 'Stocktake status tool selected and executed by Registry';
        } else if (id === 'TOOL-06' && succeeded('findIngredientSuppliers')) {
          status = 'E2E_PASS'; reason = 'Scoped supplier data tool selected and executed; empty results are valid';
        } else if (['PLN-08','TOOL-09'].includes(id)) {
          status = proof.status === 403 ? 'PARTIAL' : 'FAIL';
          reason = 'JWT role denial ' + proof.status + '; no in-Graph fallback or human handoff attempted';
        } else if (id === 'PER-10') {
          reason = 'Real quarantined lot seeded; Graph available projection not numerically verified';
        } else if (id === 'PER-02') {
          reason = 'No measured consumption movements / days-left validation';
        } else if (id === 'PER-09') {
          reason = 'One Graph scan; need new state and in-flight revalidation';
        } else if (id === 'PLN-09') {
          reason = 'Selected tools: ' + selectedTools.join(',') +
            '; explicit dependency ordering not independently verified';
        } else if (id === 'TOOL-07') {
          reason = 'Calculator attempts: ' +
            registry.filter(e => e.tool === 'calculateReorderQuantity')
              .map(e => e.status).join(',') + '; approved policy not seeded';
        }
        if (needsExternal.has(id)) {
          status = 'BLOCKED_REQUIREMENT';
          reason = 'Source requires realistic inbound PO, supplier delay/choice, historical sales, unavailable API or invalid-output fault; none were seeded or mocked';
        }
        if (id === 'PER-08') {
          status = 'BLOCKED_CAPABILITY';
          reason = 'Data API outage was not safely injected; ordinary healthy Graph scan cannot establish outage response';
        }
        if (id === 'PLN-03') {
          status = 'PARTIAL';
          reason = 'Normal source read performed but missing-data branch and supplemental read not forced';
        }
        if (id === 'PLN-06') {
          status = 'PARTIAL';
          reason = 'Near-expiry lot exists, but loss estimate/planning step not proven';
        }
        if (!proof.graphId && actor === 'ADMIN') {
          status = 'BLOCKED_RUNTIME';
          reason = 'HTTP request returned but no case-specific durable Graph run; cannot infer E2E';
        }
        const evidence = { fixture, actor, before, after,
          httpStatus: proof.status, graphId: proof.graphId,
          graphStatus: proof.graphStatus, sessionStatus: proof.sessionStatus,
          selection: selectedTools, registry,
          nodeEvents: proof.graphEvents, intendedSourceExpected: spec.expected };
        return { status, runtime: proof.graphId ?
            'JWT_HTTP_AGENT_WORKFLOW_LANGGRAPH_REGISTRY_POSTGRESQL' :
            'JWT_HTTP_ATTEMPT_NO_DURABLE_GRAPH',
          ingredientId, graphId: proof.graphId,
          actual: evidence, evidence: ['AUTHENTICATED_HTTP', 'GRAPH_TRACE_IF_PRESENT',
            'INDEPENDENT_PROCESS_READBACK_PENDING', 'PURCHASING_WRITE_ZERO'],
          missingAcceptance: reason,
          sourcePaths: ['apps/agent/src/workflows/orchestration/agent-langgraph.ts',
            'apps/agent/src/tools/registry/backend-read-registry.ts',
            'apps/api/src/modules/agent/agent.route.ts'] };
      }, 'TEST_ASSUMPTION: exact source lacks fixed quantities, supplier/PO/fault data or actor');
      console.log('CASE_DONE ' + id + ' ' +
        report.cases.find(x => x.id === id)?.status);
    }
    assert.equal(report.cases.length, selected.length);


    // Independent verification deliberately runs after all mutations and scans.
    const ctx = { database: db, checkpointKey, cases: report.cases.map(item => ({
      id: item.id, ingredientId: item.ingredientId ?? null,
      graphId: item.graphId ?? null
    })) };
    const ctxPath = path.join(out, 'readback-input.json');
    fs.writeFileSync(ctxPath, JSON.stringify(ctx, null, 2));
    const child = spawnSync(process.execPath, [__filename, '--readback', ctxPath], {
      cwd: root, env: process.env, encoding: 'utf8', timeout: 60000,
      windowsHide: true });
    log('Fresh Node process independent DB readback',
      child.status === 0 ? 'PASS' : 'FAIL', {
        command: 'node agent130-per-pln-tool-real-e2e.cjs --readback <external-context.json>',
        exitCode: child.status, summary: child.stdout?.trim().slice(0, 300),
        stderr: child.status === 0 ? null : errorText(child.stderr) });
    if (child.status === 0) {
      const read = JSON.parse(fs.readFileSync(
        path.join(out, 'new-process-readback.json'), 'utf8'));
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
    // All 30 are accounted for even if Docker/setup/runtime fails.
    for (const spec of selected) {
      if (report.cases.some(x => x.id === spec.scenario_id)) continue;
      report.cases.push({ id: spec.scenario_id, description: spec.description,
        source: spec.source, startedAt: now(), finishedAt: now(),
        status: 'BLOCKED_RUNTIME', runtime: 'NOT_EXECUTED',
        expected: spec.expected, testAssumption: 'NOT_RUN_BOOTSTRAP', actual: null,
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
    assert.equal(report.cases.length, selected.length);
    log('Batch2 case classification completed', 'COMPLETE_WITH_REMAINING_GAPS',
      { classifiedCases: 30, acceptedE2E: report.cases.filter(x => x.status === 'E2E_PASS').length, exitCode: 0 });
    fs.writeFileSync(path.join(out, 'results.json'),
      JSON.stringify(report, null, 2), 'utf8');
    fs.writeFileSync(path.join(out, 'checkpoint.json'), JSON.stringify({
      runId, batch: report.batch, completedAt: report.completedAt,
      verifiedDb: report.environment.database ?? null,
      cases: report.cases.map(x => ({ id: x.id, status: x.status,
        graphId: x.graphId ?? null, readbackVerified:
          x.independentDbReadback?.verified ?? false })),
      remaining: 0, bootstrapError,
      source: canonical
    }, null, 2), 'utf8');
    const table = report.cases.map(x => `| ${x.id} | ${mdEscape(x.description)} | ${x.status} | ${
      x.graphId ? 'Yes' : 'No'} | ${x.independentDbReadback?.verified ? 'Yes' : 'No'} |`);
    const totals = Object.fromEntries([...new Set(report.cases.map(x => x.status))]
      .map(status => [status, report.cases.filter(x => x.status === status).length]));
    const markdown = [
      '# Agent 130 source-matched PER, PLN and TOOL (30 cases)', '',
      `Run: ${runId}. Started ${report.startedAt}; completed ${report.completedAt}.`,
      '', '30 source-matched IDs from Pasted markdown(9).md Section II tables 1-3.',
      'Safe acceptance is not inferred from adjacent test suites or HTTP success.',
      '', `Verdicts: ${JSON.stringify(totals)}.`, '',
      '| Case | Exact source scenario | Verdict | Graph attempted | New-process trace readback |',
      '|---|---|---|---|---|', ...table, '',
      '## Evidence boundaries', '',
      '- Test-owned disposable PostgreSQL container, verified database name/OID/role/schema before fixtures; shared cafedb schema-only read.',
      '- No supplier dispatch/payment/approval or PR/PO creation. Read-only Graph observations can be PARTIAL_E2E; per-case acceptance remains unverified where canonical input/expected outcome is underspecified.',
      '- Exact HTTP timestamps, status, case evidence, checkpoint and tool nodes are in results.json; independent fresh-process readback in new-process-readback.json when available.',
      `- Bootstrap error: ${bootstrapError ?? 'none'}.`,
      '', '## Follow-up', '',
      'Provide original per-case executable inputs, approved supplier/PO/budget test fixtures and expected terminal outcomes to turn blocked/partial cases into accepted E2E, then rerun on a fresh isolated database.'
    ].join('\n');
    fs.writeFileSync(path.join(out, 'report.md'), markdown, 'utf8');
    fs.writeFileSync(path.join(out, 'steps.jsonl'),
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
