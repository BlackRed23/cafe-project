'use strict';
// PER-01/02/03/04/05/06/10 acceptance: real business HTTP, Agent HTTP,
// LangGraph StateGraph, Backend demand-risk, and existing cafedb PostgreSQL.
// Opt-in; ONLY this run's UUID-prefixed fixtures may be changed through HTTP.
// No database reset, migration, direct SQL write, supplier dispatch, or payment.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per-' + randomUUID();
const reportDir = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception/' + runId;
const reportPath = reportDir + '/business-e2e.json';
const report = {
  runId, startedAt: new Date().toISOString(), mode: 'REAL_HTTP_LANGGRAPH_BACKEND_PRISMA_CAFEDB',
  verdict: 'NOT_RUN', preflight: {}, ownership: { prefix: runId, ingredientIds: [], supplierIds: [],
    stocktakeIds: [], purchaseRequestIds: [], purchaseOrderIds: [], leftForAudit: true },
  cases: [], requests: [], graphAudits: [], cleanup: [], blockers: [],
  limitations: ['Graph persists namespaced SystemSetting checkpoint and AgentLog audit',
    'Immutable business ledger and test-owned purchase records are retained for audit',
    'No supplier is contacted and no payment/dispatch API is invoked']
};
const sanitized = (key, value) => {
  if (/token|password|secret|authorization|credential|database_url|private_key/i.test(key)) return '[REDACTED]';
  return typeof value === 'bigint' ? value.toString() : value;
};
const json = value => JSON.stringify(value, sanitized, 2);
const save = () => {
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(reportPath, json(report), 'utf8');
};
const docker = (args, timeout = 20000) => execFileSync('docker', args, {
  cwd: process.cwd(), encoding: 'utf8', windowsHide: true,
  timeout, stdio: ['ignore', 'pipe', 'pipe']
}).trim();
const unusedPort = () => new Promise((resolve, reject) => {
  const sock = net.createServer();
  sock.once('error', reject);
  sock.listen(0, '127.0.0.1', () => {
    const p = sock.address().port;
    sock.close(() => resolve(p));
  });
});
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server
  ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const required = (condition, message) => {
  if (!condition) throw new Error(message);
};
let proxyName, proxyId, proxyOwned = false, db, agentServer, apiServer, apiBase;
let admin, staff, adminToken, staffToken, currentCase = null;
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const owned = report.ownership;

function ownedProxyInspect() {
  const inspected = JSON.parse(docker(['inspect', proxyName]))[0];
  return inspected && inspected.Id === proxyId &&
    inspected.Config.Labels?.['perception.owner'] === runId &&
    inspected.Name === '/' + proxyName;
}
function stopOwnProxy() {
  if (!proxyOwned) return;
  try {
    if (ownedProxyInspect()) {
      docker(['stop', '--time', '2', proxyName], 15000);
      report.preflight.proxyStopped = true;
    } else {
      report.blockers.push('PROXY_OWNERSHIP_CHANGED: refusing to stop');
    }
  } catch (error) {
    report.blockers.push('PROXY_CLEANUP_FAILED: ' + String(error.message).slice(0, 180));
  }
  proxyOwned = false;
}
async function setupProxy() {
  required(process.env.PER_CAFEDB_CONFIRMED === 'YES', 'BLOCKED_ENVIRONMENT: opt-in PER_CAFEDB_CONFIRMED=YES missing');
  const source = new URL(process.env.DATABASE_URL);
  required(source.pathname === '/cafedb', 'BLOCKED_ENVIRONMENT: DATABASE_URL is not /cafedb');
  required(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']) === 'true',
    'BLOCKED_ENVIRONMENT: cafe_postgres not running');
  const target = JSON.parse(docker(['inspect', 'cafe_postgres',
    '--format', '{{json .NetworkSettings.Networks}}']));
  const bridgeIp = target.bridge?.IPAddress;
  required(typeof bridgeIp === 'string' && /^\d+\.\d+\.\d+\.\d+$/.test(bridgeIp),
    'BLOCKED_ENVIRONMENT: no Docker bridge IP');
  docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
  const port = await unusedPort();
  const innerPort = 25000 + Math.floor(Math.random() * 20000);
  proxyName = 'per-owned-' + randomUUID().slice(0, 12);
  const proxySource = [
    'const net=require("node:net");',
    'net.createServer(c=>{const u=net.connect(5432,process.env.PG_TARGET);',
    'c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());',
    'c.pipe(u);u.pipe(c)}).listen(Number(process.env.PROXY_LISTEN_PORT),"0.0.0.0")'
  ].join('');
  proxyId = docker(['run', '--rm', '-d', '--name', proxyName,
    '--label', 'perception.owner=' + runId, '--network', 'bridge',
    '-p', '127.0.0.1:' + port + ':' + innerPort,
    '-e', 'PG_TARGET=' + bridgeIp, '-e', 'PROXY_LISTEN_PORT=' + innerPort,
    '--entrypoint', 'node', 'cafe-agent:local', '-e', proxySource], 30000);
  proxyOwned = true;
  required(ownedProxyInspect(), 'BLOCKED_ENVIRONMENT: cannot prove proxy ownership');
  source.hostname = '127.0.0.1';
  source.port = String(port);
  process.env.DATABASE_URL = source.toString();
  report.preflight.proxy = { name: proxyName, port, target: 'cafe_postgres:5432',
    bridgeVerified: true, owned: true };
}

async function preflight() {
  // All checks precede every fixture write. Read-only SQL is literal, never user-interpolated.
  const { PrismaClient } = require('@prisma/client');
  db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  let info;
  for (let i = 0; i < 12; i++) {
    try {
      [info] = await db.$queryRawUnsafe(
        'SELECT current_database() AS name, inet_server_addr()::text AS address');
      break;
    } catch (error) {
      if (i === 11) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  required(info?.name === 'cafedb', 'BLOCKED_ENVIRONMENT: wrong PostgreSQL database');
  // NAT/bridge routing can give a different inet_server_addr() representation.
  // Prove the EXACT same PostgreSQL cluster instead, comparing its immutable
  // pg_control system identifier over both independently established paths.
  const role = decodeURIComponent(new URL(process.env.DATABASE_URL).username);
  required(/^[A-Za-z0-9_-]{1,100}$/.test(role), 'BLOCKED_ENVIRONMENT: invalid DB role');
  const dockerCluster = docker(['exec', 'cafe_postgres', 'psql',
    '-U', role, '-d', 'cafedb', '-At', '-c',
    'SELECT system_identifier FROM pg_control_system()'], 12000).trim();
  const [proxyCluster] = await db.$queryRawUnsafe(
    'SELECT system_identifier::text AS id FROM pg_control_system()');
  required(/^\d{15,22}$/.test(dockerCluster) && proxyCluster?.id === dockerCluster,
    'BLOCKED_ENVIRONMENT: proxy PostgreSQL cluster ID differs from cafe_postgres');
  const triggers = await db.$queryRawUnsafe(
    "SELECT count(*)::integer AS total FROM pg_trigger WHERE tgname='InventoryTransaction_stocktake_cursor' AND NOT tgisinternal");
  required(triggers[0]?.total === 1, 'BLOCKED_ENVIRONMENT: stocktake movement trigger not deployed');
  const settings = await db.systemSetting.findUnique({ where: { key: 'ai.enabled' } });
  required(settings?.value?.trim().toLowerCase() !== 'false', 'BLOCKED_ENVIRONMENT: AI scans disabled');
  const namespace = await db.systemSetting.findUnique({ where: { key: checkpointKey } });
  required(namespace === null, 'BLOCKED_ENVIRONMENT: checkpoint namespace exists');
  const [existing, roles] = await Promise.all([
    db.ingredient.count({ where: { sku: { startsWith: runId } } }),
    Promise.all(['ADMIN', 'STAFF'].map(role => db.user.findFirst({
      where: { role, isActive: true }, select: { id: true, email: true, role: true }
    })))
  ]);
  required(existing === 0, 'BLOCKED_ENVIRONMENT: RUNID fixture collision');
  [admin, staff] = roles;
  required(admin?.id && staff?.id && admin.id !== staff.id,
    'BLOCKED_ENVIRONMENT: distinct active ADMIN and STAFF missing');
  const jwt = require('jsonwebtoken');
  required(typeof process.env.JWT_SECRET === 'string' && process.env.JWT_SECRET.length > 0,
    'BLOCKED_ENVIRONMENT: JWT_SECRET missing');
  adminToken = jwt.sign(admin, process.env.JWT_SECRET, { expiresIn: '40m' });
  staffToken = jwt.sign(staff, process.env.JWT_SECRET, { expiresIn: '40m' });
  report.preflight = { ...report.preflight, database: info.name,
    exactDockerPostgresClusterMatched: true,
    observedServerAddress: info.address,
    migrationTrigger: true, checkpointKey, namespaceAbsent: true,
    runPrefixUnused: true, adminActive: true, staffActive: true,
    readiness: 'PASS_BEFORE_BUSINESS_WRITES' };
}

async function startServers() {
  const express = require('express');
  const { handleRequest } = require('../src/server.ts');
  agentServer = http.createServer((req, res) => {
    if (req.url?.startsWith('/internal/agent/')) {
      const item = { origin: 'AGENT', method: req.method, path: req.url,
        actorHeaderMatchesAdmin: req.headers['x-agent-user-id'] === admin.id,
        startedAt: new Date().toISOString(), case: currentCase };
      res.on('finish', () => { item.status = res.statusCode; report.requests.push(item); });
    }
    handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const agentPort = await listen(agentServer);
  process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
  const app = express();
  app.use(express.json());
  app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
  app.use((req, res, next) => {
    if (req.originalUrl.includes('/demand-risk/')) {
      const item = { origin: 'BACKEND_RISK', method: req.method,
        path: req.originalUrl.replace(/actorId=[^&]+/, 'actorId=[REDACTED]'),
        startedAt: new Date().toISOString(), case: currentCase };
      res.on('finish', () => { item.status = res.statusCode; report.requests.push(item); });
    }
    next();
  });
  for (const [route, module, name] of [
    ['/api/agent', '../../api/src/modules/agent/agent.route', 'default'],
    ['/api/ingredients', '../../api/src/modules/ingredient/ingredient.route', 'ingredientRoutes'],
    ['/api/stocktakes', '../../api/src/modules/inventory/stocktake.route', 'stocktakeRoutes'],
    ['/api/suppliers', '../../api/src/modules/supplier/supplier.route', 'supplierRoutes'],
    ['/api/supplier-products', '../../api/src/modules/supplier/supplier.route', 'supplierProductRoutes'],
    ['/api/purchase-requests', '../../api/src/modules/purchase/purchase.route', 'default'],
    ['/api/purchase-orders', '../../api/src/modules/purchase/purchase.route', 'purchaseOrderRoutes']
  ]) app.use(route, require(module)[name]);
  app.use(require('../../api/src/common/error-handler').errorHandler);
  apiServer = http.createServer(app);
  apiBase = 'http://127.0.0.1:' + await listen(apiServer);
  process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
  process.env.API_INTERNAL_BASE_URL = apiBase;
  report.preflight.servers = { agentPort, apiPort: Number(new URL(apiBase).port),
    pid: process.pid, bothOwnedAndLoopback: true };
}

async function request(method, path, body, role = 'ADMIN', expected = 200) {
  // Strict allowlist: never target payment, dispatch, email, public provider, or unowned URL.
  required(/^\/api\/(agent\/(scan-inventory|demand-risk\/)|ingredients(?:\/|$)|stocktakes(?:\/|$)|suppliers(?:\/|$)|supplier-products(?:\/|$)|purchase-requests(?:\/|$)|purchase-orders(?:\/|$))/.test(path),
    'UNAUTHORIZED_TEST_ENDPOINT: ' + path);
  const receipt = path.match(/^\/api\/purchase-orders\/([A-Za-z0-9_-]+)\/receipts$/);
  if (receipt) {
    // No other writes to PO receipts; validate DB ownership and line provenance
    // before allowing the actual business API to post a partial receipt.
    required(method === 'POST' && owned.purchaseOrderIds.includes(receipt[1]),
      'UNAUTHORIZED_RECEIPT_TARGET');
    const order = await db.purchaseOrder.findUnique({ where: { id: receipt[1] },
      include: { items: true } });
    required(order && owned.purchaseRequestIds.includes(order.purchaseRequestId) &&
      owned.supplierIds.includes(order.supplierId) &&
      Array.isArray(body?.items) && body.items.every(item =>
        order.items.some(line => line.id === item.purchaseOrderItemId)),
    'UNAUTHORIZED_RECEIPT_LINE');
  }
  required(!/\/(dispatch|email|send|payments|refunds|execute)(?:\/|$)/i.test(path) &&
    (!/\/receipts(?:\/|$)/i.test(path) || receipt),
    'UNAUTHORIZED_BUSINESS_ACTION: ' + path);
  const response = await fetch(apiBase + path, {
    method, headers: { 'content-type': 'application/json',
      authorization: 'Bearer ' + (role === 'STAFF' ? staffToken : adminToken) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(45000)
  });
  const text = await response.text();
  let payload;
  try { payload = JSON.parse(text); } catch { payload = { message: 'NON_JSON_BODY' }; }
  report.requests.push({ origin: 'API', method, path, case: currentCase,
    role, status: response.status, at: new Date().toISOString(),
    requestId: body?.requestId || null });
  assert.equal(response.status, expected, path + ' HTTP ' + response.status +
    ' ' + json(payload).slice(0, 360));
  required(payload.success !== false, 'API_RESPONSE_NOT_SUCCESS: ' + path);
  return payload.data;
}
const ownedIngredient = async (id) => {
  required(owned.ingredientIds.includes(id), 'NOT_OWNED_INGREDIENT: ' + id);
  const record = await db.ingredient.findUnique({ where: { id }, select: { sku: true } });
  required(record?.sku.startsWith(runId), 'OWNERSHIP_PROOF_FAILED: ingredient ' + id);
};
async function ingredient(tag, threshold = 0) {
  const data = await request('POST', '/api/ingredients', {
    sku: runId + '-' + tag, name: runId + '-' + tag,
    baseUnit: 'g', costPerBaseUnit: 1, minThreshold: threshold,
    expiryClassification: 'PERISHABLE'
  }, 'ADMIN', 201);
  required(data.sku === runId + '-' + tag, 'CREATE_INGREDIENT_OWNERSHIP_UNVERIFIED');
  owned.ingredientIds.push(data.id);
  return data;
}
async function importLot(i, tag, amount, expiry) {
  await ownedIngredient(i.id);
  const imported = await request('POST', '/api/ingredients/' + i.id + '/import', {
    requestId: randomUUID(), quantity: amount, unit: 'g', unitCost: 1,
    batchCode: runId + '-' + tag, expirationDate: expiry
  });
  required(imported.batch?.batchCode === runId + '-' + tag, 'IMPORT_LOT_OWNERSHIP_UNVERIFIED');
  return imported.batch;
}
const afterDays = days => new Date(Date.now() + days * 86400000).toISOString();
async function snapshot(id) {
  await ownedIngredient(id);
  const [record, batches, txs, prCount, poCount] = await Promise.all([
    db.ingredient.findUniqueOrThrow({ where: { id },
      select: { id: true, quantity: true, reserved: true, minThreshold: true,
        rowVersion: true, movementCursor: true, isActive: true, deletedAt: true } }),
    db.ingredientBatch.findMany({ where: { ingredientId: id },
      select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true },
      orderBy: { id: 'asc' } }),
    db.inventoryTransaction.findMany({ where: { ingredientId: id },
      select: { id: true, type: true, quantity: true, movementSeq: true },
      orderBy: { id: 'asc' } }),
    db.purchaseRequestItem.count({ where: { ingredientId: id } }),
    db.purchaseOrderItem.count({ where: { ingredientId: id } })
  ]);
  return { record, batches, txs, prCount, poCount };
}
async function graphRead(id, options = {}) {
  await ownedIngredient(id);
  const before = await snapshot(id);
  const start = report.requests.length;
  let data;
  for (let attempt = 0; attempt < 35; attempt++) {
    data = await request('POST', '/api/agent/scan-inventory', {
      scope: 'INGREDIENT', ingredientIds: [id], triggerType: 'PER_E2E_' + runId
    });
    if (!data.activeScanSessionId) break;
    if (attempt === 34) throw new Error('GRAPH_BUSY_WITH_OTHER_SCAN');
    await new Promise(resolve => setTimeout(resolve, 175));
  }
  const after = await snapshot(id);
  assert.equal(json(after), json(before), 'GRAPH_MODIFIED_BUSINESS_STOCK_OR_PURCHASE');
  required(data.createdProposals?.length === 0 && data.createdPurchaseRequests?.length === 0,
    'GRAPH_CREATED_UNAUTHORIZED_PURCHASE');
  required(data.graph?.id && data.graph.source === 'LANGGRAPH_STATEGRAPH',
    'GRAPH_SOURCE_UNVERIFIED: ' + data.sessionStatus);
  const graph = data.graph;
  const log = await db.agentLog.findFirst({ where: {
    reference_type: 'AgentGraphReadOnly', reference_id: graph.id
  }, orderBy: { triggered_at: 'desc' } });
  required(log, 'GRAPH_POSTGRES_AUDIT_MISSING');
  const audit = JSON.parse(log.output);
  required(audit.graphId === graph.id && audit.checkpointDurable === true &&
    audit.readOnly === true && audit.approvalOrPurchaseAttempted === false,
    'GRAPH_AUDIT_INVALID_OR_NOT_DURABLE');
  const calls = report.requests.slice(start);
  required(calls.some(r => r.origin === 'AGENT' && r.path === '/internal/agent/scan-inventory' &&
      r.actorHeaderMatchesAdmin && r.status === 200), 'BACKEND_TO_AGENT_HTTP_NOT_PROVEN');
  const backendRiskReached = calls.some(r => r.origin === 'BACKEND_RISK' &&
    r.path.includes('/internal/demand-risk/') && r.status === 200);
  required(backendRiskReached || options.allowEarlyPolicyHold === true,
    'AGENT_TO_BACKEND_RISK_HTTP_NOT_PROVEN');
  required(graph.trace.some(e => e.node === 'perception_collection') &&
    (graph.trace.some(e => e.node === 'backend_demand_risk') ||
      options.allowEarlyPolicyHold === true),
    'PERCEPTION_OR_BACKEND_RISK_NOT_IN_GRAPH');
  const result = { graphId: graph.id, sessionStatus: data.sessionStatus, graphStatus: audit.status,
    graphTrace: graph.trace, perception: audit.perception ?? [],
    classifications: graph.classifications, resultSource: graph.source,
    checkpointDurable: graph.checkpointDurable, agentLogId: log.id, backendRiskReached,
    registeredBackendReads: audit.registeredBackendReads ?? 0,
    calls: calls.filter(r => r.origin === 'AGENT' || r.origin === 'BACKEND_RISK'),
    unchangedBusinessSnapshot: true };
  report.graphAudits.push({ case: currentCase, ingredientId: id, ...result });
  return result;
}
async function runCase(id, work) {
  currentCase = id;
  const row = { id, verdict: 'BLOCKED', startedAt: new Date().toISOString() };
  try {
    const outcome = await work();
    required(['PASS', 'PARTIAL', 'BLOCKED'].includes(outcome.verdict), 'INVALID_TEST_VERDICT');
    row.verdict = outcome.verdict;
    row.evidence = outcome.evidence;
    row.limitations = outcome.limitations ?? [];
  } catch (error) {
    row.verdict = 'BLOCKED';
    row.reason = String(error.stack || error).slice(0, 1100);
  } finally {
    row.finishedAt = new Date().toISOString();
    report.cases.push(row);
    console.log(id + ' ' + row.verdict + (row.reason ? ': ' + row.reason.slice(0, 160) : ''));
    save();
    currentCase = null;
  }
}
async function cleanup() {
  if (!apiBase) return;
  currentCase = 'OWNED_FIXTURE_CLEANUP';
  // Every target is revalidated by UUID-prefix and run manifest before mutation.
  for (const id of owned.stocktakeIds) {
    try {
      const state = await request('GET', '/api/stocktakes/' + id, undefined, 'ADMIN');
      if (state.session.status === 'PENDING_APPROVAL' ||
          state.session.status === 'NEEDS_INVESTIGATION') {
        await request('POST', '/api/stocktakes/' + id + '/reject', {
          requestId: randomUUID(), reason: runId + ' isolated test session closed without adjustment'
        });
        report.cleanup.push({ type: 'stocktake', id, action: 'REJECTED_OWNED_PENDING' });
      } else {
        report.cleanup.push({ type: 'stocktake', id, action: 'RETAINED_' + state.session.status });
      }
    } catch (error) { report.cleanup.push({ type: 'stocktake', id, action: 'FAILED', error: String(error.message).slice(0, 220) }); }
  }
  for (const id of owned.ingredientIds) {
    try {
      await ownedIngredient(id);
      await request('PATCH', '/api/ingredients/' + id, { isActive: false });
      report.cleanup.push({ type: 'ingredient', id, action: 'DEACTIVATED_OWNED_ONLY' });
    } catch (error) { report.cleanup.push({ type: 'ingredient', id, action: 'FAILED', error: String(error.message).slice(0, 220) }); }
  }
  for (const id of owned.supplierIds) {
    try {
      const supplier = await db.supplier.findUnique({ where: { id }, select: { name: true } });
      required(supplier?.name.startsWith(runId), 'SUPPLIER_OWNERSHIP_NOT_PROVEN');
      await request('PUT', '/api/suppliers/' + id, { status: 'INACTIVE' });
      report.cleanup.push({ type: 'supplier', id, action: 'DEACTIVATED_OWNED_ONLY' });
    } catch (error) { report.cleanup.push({ type: 'supplier', id, action: 'FAILED', error: String(error.message).slice(0, 220) }); }
  }
  currentCase = null;
}

async function main() {
  let writesStarted = false;
  try {
    await setupProxy();
    process.env.NODE_ENV = 'test';
    process.env.AGENT_GRAPH_READONLY = 'YES';
    process.env.AGENT_GRAPH_PG_READONLY = 'YES';
    process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
    process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = checkpointKey;
    process.env.AGENT_INTERNAL_TOKEN = randomBytes(64).toString('base64url');
    process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
    process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
    process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    await preflight();
    await startServers();
    report.verdict = 'RUNNING';
    save();
    const health = await fetch(apiBase + '/api/ingredients', {
      headers: { authorization: 'Bearer ' + adminToken }, signal: AbortSignal.timeout(10000) });
    required(health.status === 200, 'BLOCKED_ENVIRONMENT: authenticated API not ready');
    // Confirm all ownership/isolation conditions before the first business API write.
    required(report.preflight.readiness === 'PASS_BEFORE_BUSINESS_WRITES' &&
      report.preflight.servers?.bothOwnedAndLoopback && owned.ingredientIds.length === 0,
      'BLOCKED_ENVIRONMENT: isolation not proved');
    writesStarted = true;
    await runCase('PER-01', async () => {
      const i = await ingredient('per01', 5);
      await importLot(i, 'per01-lot', 3, afterDays(30));
      const graph = await graphRead(i.id);
      const p = graph.perception[0];
      required(p?.physicalQuantity === '3' && p.availableQuantity === '3' &&
        p.thresholdQuantity === '5' && p.belowThreshold === true &&
        graph.graphTrace.some(e => e.node === 'perception_collection' && e.status === 'LOT_AWARE_READ_VERIFIED') &&
        graph.graphStatus === 'SUCCEEDED' && graph.registeredBackendReads >= 2,
        'PER01_THRESHOLD_OR_PERCEPTION_MISMATCH');
      return { verdict: 'PASS', evidence: { ingredientId: i.id, available: p.availableQuantity,
        threshold: p.thresholdQuantity, graphId: graph.graphId, graphStatus: graph.graphStatus } };
    });
    await runCase('PER-02', async () => {
      const i = await ingredient('per02', 2);
      await importLot(i, 'per02-lot', 8, afterDays(30));
      const graph = await graphRead(i.id);
      const p = graph.perception[0];
      required(p?.demandWindowDays === 30 && p.observedConsumptionMovements === 0 &&
        p.forecastConfidence === 'LOW' && p.projectedDaysRemaining === null,
        'PER02_SPARSE_REAL_LEDGER_NOT_REPRESENTED');
      return { verdict: 'PARTIAL', evidence: { ingredientId: i.id, demandWindowDays: 30,
        observedConsumptions: 0, confidence: p.forecastConfidence, graphId: graph.graphId },
      limitations: ['Sparse real ledger fallback verified; no time-distributed historical CONSUME fixture for trend accuracy'] };
    });
    let lots;
    await runCase('PER-03', async () => {
      const i = await ingredient('per03', 7);
      const late = await importLot(i, 'per03-late', 5, afterDays(30));
      const early = await importLot(i, 'per03-early', 1, afterDays(14));
      const expired = await importLot(i, 'per03-expired', 3, afterDays(-3));
      const hold = await importLot(i, 'per03-hold', 2, afterDays(45));
      await request('POST', '/api/ingredients/' + i.id + '/batches/' + hold.id + '/quarantine', {
        requestId: randomUUID(), reason: runId + ' isolated lot quality hold'
      });
      lots = { i, late, early, expired, hold };
      const graph = await graphRead(i.id);
      const p = graph.perception[0];
      required(p?.physicalQuantity === '11' && p.eligibleQuantity === '6' &&
        p.availableQuantity === '6' && p.excludedQuantityByReason.expired === '3' &&
        p.excludedQuantityByReason.qualityHold === '2' && p.belowThreshold === true,
        'PER03_PHYSICAL_ELIGIBLE_LOT_MISMATCH');
      return { verdict: 'PARTIAL', evidence: { ingredientId: i.id, lotIds: [late.id, early.id, expired.id, hold.id],
        physical: p.physicalQuantity, eligible: p.eligibleQuantity,
        available: p.availableQuantity, reserved: p.reservedQuantity, graphId: graph.graphId },
        limitations: ['Real 11/6/0/6 g fixture does not reproduce required 10000/5000/1000/4000 ml positive-reservation case'] };
    });
    await runCase('PER-04', async () => {
      required(lots, 'BLOCKED_FIXTURE: PER03 owned lots unavailable');
      const graph = await graphRead(lots.i.id);
      const p = graph.perception[0];
      const by = id => p?.lotBreakdown.find(b => b.id === id);
      required(by(lots.expired.id)?.eligible === false && by(lots.hold.id)?.eligible === false &&
        by(lots.early.id)?.eligible === true && by(lots.late.id)?.eligible === true &&
        p.warnings.includes('QUALITY_HOLD') && p.warnings.includes('EXPIRED_STOCK_PRESENT') &&
        p.lotBreakdown.findIndex(b => b.id === lots.early.id) <
          p.lotBreakdown.findIndex(b => b.id === lots.late.id), 'PER04_LOT_FEFO_OR_HOLD_MISMATCH');
      const fullGraph = graph.graphStatus === 'SUCCEEDED' &&
        graph.backendRiskReached && graph.registeredBackendReads >= 2;
      return { verdict: fullGraph ? 'PASS' : 'PARTIAL',
        evidence: { ingredientId: lots.i.id, lotBreakdown: p.lotBreakdown,
          warnings: p.warnings, graphId: graph.graphId, graphStatus: graph.graphStatus,
          registeredBackendReads: graph.registeredBackendReads },
        limitations: fullGraph ? [] :
          ['Per-lot Backend/Graph interpretation verified, but Graph policy HOLD occurred before registered ToolRegistry reads'] };
    });
    await runCase('PER-05', async () => {
      const i = await ingredient('per05', 4);
      await importLot(i, 'per05-lot', 12, afterDays(45));
      const supplier = (await request('POST', '/api/suppliers', {
        name: runId + '-per05-supplier'
      }, 'ADMIN', 201)).supplier;
      required(supplier?.name.startsWith(runId), 'SUPPLIER_NOT_OWNED');
      owned.supplierIds.push(supplier.id);
      await request('POST', '/api/supplier-products', {
        supplierId: supplier.id, productId: i.id, price: 1,
        minOrderQuantity: 1, leadTimeDays: 1
      }, 'ADMIN', 201);
      const pr = (await request('POST', '/api/purchase-requests', {
        supplierId: supplier.id, notes: runId + ' owned only no supplier contact',
        items: [{ ingredientId: i.id, quantity: 9, unitPrice: 1 }]
      }, 'ADMIN', 201)).purchaseRequest;
      required(pr?.id, 'PURCHASE_REQUEST_OWNERSHIP_UNVERIFIED');
      owned.purchaseRequestIds.push(pr.id);
      await request('PATCH', '/api/purchase-requests/' + pr.id + '/approve', {});
      const po = (await request('POST', '/api/purchase-orders', {
        requestId: randomUUID(), purchaseRequestId: pr.id, currency: 'VND'
      }, 'ADMIN', 201)).order;
      required(po?.id, 'PURCHASE_ORDER_OWNERSHIP_UNVERIFIED');
      owned.purchaseOrderIds.push(po.id);
      const confirmation = await request('POST', '/api/purchase-orders/' + po.id + '/confirm', {
        requestId: randomUUID(), reason: runId + ' test-only ADMIN attestation',
        evidenceReference: runId + '-not-supplier-confirmed',
        source: 'ADMIN_ATTESTATION'
      });
      required(confirmation.externalConfirmation === 'ADMIN_ATTESTATION_NOT_INDEPENDENTLY_VERIFIED',
        'PO_EXTERNAL_CONFIRMATION_MISLABELED');
      // Real, owned business API partial receipt: 3 of 9 purchase units.
      // No dispatch and no supplier network call. Inbound MUST remain 6 units.
      const receiptResult = await request('POST', '/api/purchase-orders/' + po.id + '/receipts', {
        requestId: randomUUID(), supplierInvoiceNo: runId + '-partial-only',
        note: runId + ' isolated accepted three units', items: [{
          purchaseOrderItemId: po.items[0].id, receivedQuantity: 3,
          batches: [{ batchCode: runId + '-per05-partial-batch',
            expirationDate: afterDays(60), quantity: 3 }]
        }]
      }, 'STAFF', 201);
      required(receiptResult && typeof receiptResult === 'object',
        'PO_PARTIAL_RECEIPT_INVALID_RESPONSE');
      const poAfterReceipt = await db.purchaseOrder.findUniqueOrThrow({
        where: { id: po.id }, include: { items: true }
      });
      required(poAfterReceipt.status === 'PARTIALLY_RECEIVED' &&
        poAfterReceipt.items[0].quantityReceived === 3 &&
        poAfterReceipt.items[0].quantityOrdered === 9,
        'PO_PARTIAL_RECEIPT_STATUS_OR_QUANTITY_WRONG');
      const risk = await request('GET', '/api/agent/demand-risk/' + i.id);
      required(risk.inboundOutstandingBase === 6 && risk.codes.includes('INBOUND_NOT_PHYSICAL'),
        'PER05_INBOUND_BACKEND_RISK_MISMATCH');
      const physical = await snapshot(i.id);
      required(Number(physical.record.quantity) === 15, 'PER05_RECEIPT_PHYSICAL_NOT_APPLIED');
      const graph = await graphRead(i.id, { allowEarlyPolicyHold: true });
      required(graph.graphStatus === 'HELD_POLICY' &&
        (graph.graphTrace.some(e => e.node === 'backend_demand_risk') ||
          graph.graphTrace.some(e => e.node === 'inventory_analysis' &&
            e.status === 'ANALYSIS_REJECTED')),
        'PER05_GRAPH_FAILED_TO_HOLD_INBOUND');
      return { verdict: 'PARTIAL', evidence: { ingredientId: i.id, supplierId: supplier.id,
        purchaseRequestId: pr.id, purchaseOrderId: po.id,
        inboundBase: risk.inboundOutstandingBase, physicallyReceivedBase: 3, physicalBase: 15,
        poStatus: poAfterReceipt.status,
        graphId: graph.graphId, graphStatus: graph.graphStatus,
        backendRiskReached: graph.backendRiskReached },
        limitations: ['PO manually attested by test ADMIN; no supplier delivery verified',
          ...(!graph.backendRiskReached ?
            ['Graph held at inventory_analysis before Backend risk and ToolRegistry; full trace unavailable'] : [])] };
    });
    await runCase('PER-06', async () => {
      const i = await ingredient('per06', 8);
      const lot = await importLot(i, 'per06-lot', 12, afterDays(40));
      const opened = await request('POST', '/api/stocktakes', {
        requestId: randomUUID(), ingredientIds: [i.id],
        assignedCounterId: staff.id, note: runId + ' pending counted evidence'
      }, 'STAFF', 201);
      required(opened?.session?.id && opened.session.status === 'DRAFT',
        'STOCKTAKE_OWNERSHIP_UNVERIFIED');
      owned.stocktakeIds.push(opened.session.id);
      const current = await request('GET', '/api/stocktakes/' + opened.session.id, undefined, 'STAFF');
      await request('POST', '/api/stocktakes/' + opened.session.id + '/entries', {
        requestId: randomUUID(), batchId: lot.id,
        expectedCursor: current.current[0].cursor, expectedRevision: 0, actualQty: 11,
        reason: runId + ' fixture counted 11 instead of 12', reasonCategory: 'COUNTED'
      }, 'STAFF');
      const submitted = await request('POST', '/api/stocktakes/' + opened.session.id + '/submit',
        { requestId: randomUUID() }, 'STAFF');
      required(submitted.session.status === 'PENDING_APPROVAL', 'STOCKTAKE_PENDING_STATUS_UNVERIFIED');
      const risk = await request('GET', '/api/agent/demand-risk/' + i.id);
      required(risk.pendingStockCountItems > 0 && risk.codes.includes('STOCKTAKE_UNCERTAIN'),
        'PER06_BACKEND_PENDING_STOCKTAKE_NOT_SEEN');
      const graph = await graphRead(i.id, { allowEarlyPolicyHold: true });
      required(graph.graphStatus === 'HELD_POLICY' &&
        graph.graphTrace.some(e => e.node === 'inventory_analysis' && e.status === 'ANALYSIS_REJECTED'),
        'PER06_GRAPH_DID_NOT_HOLD_PENDING_COUNT');
      return { verdict: 'PARTIAL', evidence: { ingredientId: i.id,
        stocktakeId: opened.session.id, status: submitted.session.status,
        pendingEntries: risk.pendingStockCountItems, graphId: graph.graphId,
        graphStatus: graph.graphStatus, backendRiskReached: graph.backendRiskReached },
        limitations: graph.backendRiskReached ? [] :
          ['Graph correctly held at inventory_analysis before Backend risk and ToolRegistry; full trace unavailable'] };
    });
    await runCase('PER-10', async () => {
      required(lots, 'BLOCKED_FIXTURE: PER03 owned lots unavailable');
      await ownedIngredient(lots.i.id);
      const recalled = await request('POST', '/api/ingredients/' + lots.i.id +
        '/batches/' + lots.hold.id + '/recall', {
        requestId: randomUUID(), reason: runId + ' owned recall with no physical stock loss'
      });
      required(recalled.batch?.qualityStatus === 'RECALLED',
        'PER10_RECALL_NOT_PERSISTED');
      const wasteBefore = await db.inventoryTransaction.count({ where: {
        ingredientId: lots.i.id, type: 'WASTE'
      } });
      const graph = await graphRead(lots.i.id);
      const wasteAfter = await db.inventoryTransaction.count({ where: {
        ingredientId: lots.i.id, type: 'WASTE'
      } });
      const p = graph.perception[0];
      required(p?.physicalQuantity === '11' && p.eligibleQuantity === '6' &&
        p.availableQuantity === '6' && p.reservedQuantity === '0' &&
        p.lotBreakdown.length === 4 && wasteBefore === 0 && wasteAfter === 0 &&
        p.lotBreakdown.some(b => b.id === lots.hold.id &&
          b.qualityStatus === 'RECALLED' && b.eligible === false),
        'PER10_SOURCE_BREAKDOWN_OR_WASTE_MISMATCH');
      return { verdict: 'PARTIAL', evidence: { ingredientId: lots.i.id, physical: p.physicalQuantity,
        eligible: p.eligibleQuantity, reserved: p.reservedQuantity,
        available: p.availableQuantity, graphId: graph.graphId, recalledLotId: lots.hold.id,
        wasteLedgerBefore: wasteBefore, wasteLedgerAfter: wasteAfter },
        limitations: ['Zero-reservation business fixture only; real positive reserved allocation not exercised',
          'WASTE=0 after real RECALL is verified; positive-reservation consumption is not exercised'] };
    });
    const counted = report.cases.filter(x => x.verdict === 'PASS').length;
    report.verdict = counted === 7 ? 'PASS' :
      report.cases.some(x => x.verdict === 'BLOCKED') ? 'PARTIAL_BLOCKED' : 'PARTIAL';
  } catch (error) {
    report.verdict = writesStarted ? 'PARTIAL_BLOCKED' : 'BLOCKED_ENVIRONMENT';
    report.blockers.push(String(error.stack || error).slice(0, 1500));
    process.exitCode = 2;
  } finally {
    try { await cleanup(); } catch (error) {
      report.blockers.push('CLEANUP_EXCEPTION: ' + String(error.message).slice(0, 300));
    }
    try { await close(apiServer); await close(agentServer); }
    catch (error) { report.blockers.push('OWNED_SERVER_CLOSE_FAILED: ' + String(error.message).slice(0, 160)); }
    if (db) await db.$disconnect();
    stopOwnProxy();
    report.finishedAt = new Date().toISOString();
    report.summary = {
      pass: report.cases.filter(x => x.verdict === 'PASS').length,
      partial: report.cases.filter(x => x.verdict === 'PARTIAL').length,
      blocked: report.cases.filter(x => x.verdict === 'BLOCKED').length,
      cleanupFailures: report.cleanup.filter(x => x.action === 'FAILED').length,
      cases: report.cases.length,
      beforeBusinessWritesPreflightPassed: report.preflight.readiness === 'PASS_BEFORE_BUSINESS_WRITES'
    };
    if (report.summary.cleanupFailures) {
      report.verdict = 'PARTIAL_CLEANUP';
      process.exitCode = 1;
    }
    save();
    console.log(json({ runId, reportPath, verdict: report.verdict, summary: report.summary,
      cases: report.cases.map(x => ({ id: x.id, verdict: x.verdict, reason: x.reason?.slice(0, 170) })),
      blockers: report.blockers }));
  }
}
main().catch(error => { console.error(String(error.stack || error)); process.exitCode = 2; });
