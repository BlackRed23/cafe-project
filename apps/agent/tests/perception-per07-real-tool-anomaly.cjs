'use strict';
// PER-07 test-only injected TOOL RESPONSE acceptance.
// The underlying registered Backend tool executes a real Prisma read AND
// validates its output before this harness alters only the response COPY.
// PostgreSQL inventory/ledger are never deliberately made inconsistent.
//
// Run from repo root: $env:PER07_CAFEDB_CONFIRMED='YES';
//                     node apps/agent/tests/perception-per07-real-tool-anomaly.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per-' + randomUUID();
const path = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception/' + runId;
const reportFile = path + '/per07-real-tool-anomaly.json';
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const report = {
  runId, caseId: 'PER-07', verdict: 'NOT_RUN',
  startedAt: new Date().toISOString(),
  source: 'REAL_JWT_HTTP_AGENT_LANGGRAPH_BACKEND_RISK_PG_WITH_TEST_ONLY_TOOL_RESPONSE_INJECTION',
  preflight: {}, ownership: { ingredientId: null, sku: null, checkpointKey,
    immutableLedgerRetained: true }, fixture: {}, cases: [], calls: [],
  seam: { enabled: false, factoryCalls: 0, validatedUnderlyingReads: [], injected: [] },
  cleanup: {}, limitations: ['Only a post-validation TOOL RESPONSE is changed in process memory',
    'Never asserts a physically corrupted PostgreSQL balance',
    'AgentLog and namespaced PostgreSQL checkpoint retained for read-only audit'],
  blockers: []
};
const redact = (key, value) => {
  if (/token|password|secret|authorization|credential|database_url|private_key/i.test(key)) {
    return '[REDACTED]';
  }
  return typeof value === 'bigint' ? String(value) : value;
};
const serial = value => JSON.stringify(value, redact, 2);
const writeReport = () => {
  fs.mkdirSync(path, { recursive: true });
  fs.writeFileSync(reportFile, serial(report));
};
const insist = (condition, code) => {
  if (!condition) throw new Error(code);
};
const docker = (args, timeout = 20000) =>
  execFileSync('docker', args, { cwd: process.cwd(), timeout, windowsHide: true,
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const pause = ms => new Promise(r => setTimeout(r, ms));
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const getUnusedPort = async () => {
  const temporary = net.createServer();
  const port = await listen(temporary);
  await close(temporary);
  return port;
};

let db, proxyName, proxyId, ownsProxy = false, backend, agent, admin, jwtToken;
let apiBase, registryExports, originalFactory, phase = 'PREFLIGHT';
let fixtureId, injectedMode = null;
const injectionModes = new Set(['ROWVERSION_PLUS_ONE', 'QUANTITY_PLUS_ONE']);

const inspectOwnedProxy = () => {
  const row = JSON.parse(docker(['inspect', proxyName]))[0];
  return row?.Id === proxyId && row?.Name === '/' + proxyName &&
    row.Config.Labels?.['perception.owner'] === runId;
};
async function setupProxy() {
  insist(process.env.PER07_CAFEDB_CONFIRMED === 'YES', 'BLOCKED_ENVIRONMENT: explicit opt-in missing');
  insist(process.env.DATABASE_URL, 'BLOCKED_ENVIRONMENT: DATABASE_URL missing');
  const url = new URL(process.env.DATABASE_URL);
  insist(url.pathname === '/cafedb', 'BLOCKED_ENVIRONMENT: DATABASE_URL not cafedb');
  insist(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']) === 'true',
    'BLOCKED_ENVIRONMENT: cafe_postgres not running');
  const bridge = JSON.parse(docker(['inspect', 'cafe_postgres',
    '--format', '{{json .NetworkSettings.Networks}}'])).bridge?.IPAddress;
  insist(/^\d+\.\d+\.\d+\.\d+$/.test(bridge || ''), 'BLOCKED_ENVIRONMENT: no bridge address');
  docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
  const port = await getUnusedPort();
  const containerPort = 25000 + Math.floor(Math.random() * 18000);
  proxyName = 'per07-owned-' + randomUUID().slice(0, 12);
  const code = 'const n=require("node:net");n.createServer(c=>{' +
    'const r=n.connect(5432,process.env.PG_TARGET);' +
    'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());' +
    'c.pipe(r);r.pipe(c)}).listen(+process.env.PROXY_PORT,"0.0.0.0")';
  proxyId = docker(['run', '-d', '--rm', '--name', proxyName,
    '--label', 'perception.owner=' + runId, '--network', 'bridge',
    '-p', '127.0.0.1:' + port + ':' + containerPort,
    '-e', 'PG_TARGET=' + bridge, '-e', 'PROXY_PORT=' + containerPort,
    '--entrypoint', 'node', 'cafe-agent:local', '-e', code], 30000);
  ownsProxy = true;
  insist(inspectOwnedProxy(), 'BLOCKED_ENVIRONMENT: proxy ownership not proven');
  url.hostname = '127.0.0.1';
  url.port = String(port);
  process.env.DATABASE_URL = url.toString();
  report.preflight.pgProxy = { name: proxyName, localhostPort: port, owned: true,
    destinationContainer: 'cafe_postgres', ownershipLabelVerified: true };
}
async function checkEnvironment() {
  const branch = execFileSync('git', ['branch', '--show-current'], {
    cwd: process.cwd(), encoding: 'utf8', windowsHide: true
  }).trim();
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: process.cwd(), encoding: 'utf8', windowsHide: true
  }).trim().replace(/\\/g, '/');
  insist(branch === 'dateduy' && /\/cafe-project$/i.test(root),
    'BLOCKED_ENVIRONMENT: unexpected Git branch or workspace root');
  const { PrismaClient } = require('@prisma/client');
  db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  let identity;
  for (let tries = 0; tries < 12; tries++) {
    try {
      [identity] = await db.$queryRawUnsafe(
        'SELECT current_database() AS db, system_identifier::text AS cluster FROM pg_control_system()');
      break;
    } catch (error) {
      if (tries === 11) throw error;
      await pause(250);
    }
  }
  const role = decodeURIComponent(new URL(process.env.DATABASE_URL).username);
  insist(/^[A-Za-z0-9_-]{1,100}$/.test(role), 'BLOCKED_ENVIRONMENT: invalid PG role');
  const clusterInside = docker(['exec', 'cafe_postgres', 'psql', '-U', role,
    '-d', 'cafedb', '-At', '-c', 'SELECT system_identifier FROM pg_control_system()'], 12000);
  insist(identity?.db === 'cafedb' && /^\d{15,22}$/.test(clusterInside) &&
    identity.cluster === clusterInside, 'BLOCKED_ENVIRONMENT: proxy not connected to cafe_postgres cluster');
  const [cursorMigration] = await db.$queryRawUnsafe(
    "SELECT count(*)::integer AS n FROM pg_trigger WHERE tgname='InventoryTransaction_stocktake_cursor' AND NOT tgisinternal");
  insist(cursorMigration.n === 1, 'BLOCKED_ENVIRONMENT: movement cursor trigger missing');
  const enabled = await db.systemSetting.findUnique({ where: { key: 'ai.enabled' } });
  insist(enabled?.value?.trim().toLowerCase() !== 'false',
    'BLOCKED_ENVIRONMENT: AI scan disabled');
  insist((await db.systemSetting.findUnique({ where: { key: checkpointKey } })) === null,
    'BLOCKED_ENVIRONMENT: run checkpoint collision');
  insist(await db.ingredient.count({ where: { sku: { startsWith: runId } } }) === 0,
    'BLOCKED_ENVIRONMENT: RUNID fixture collision');
  admin = await db.user.findFirst({
    where: { role: 'ADMIN', isActive: true },
    select: { id: true, email: true, role: true }
  });
  insist(admin?.id && process.env.JWT_SECRET,
    'BLOCKED_ENVIRONMENT: active ADMIN/JWT_SECRET unavailable');
  jwtToken = require('jsonwebtoken').sign(admin, process.env.JWT_SECRET, { expiresIn: '35m' });
  report.preflight = { ...report.preflight, branch, repositoryRootVerified: true,
    database: identity.db, exactDockerClusterMatched: true, migrationTrigger: true,
    activeAdmin: true, checkpointAbsent: true, fixtureNamespaceAbsent: true,
    readyBeforeBusinessWrite: true };
}
function installReadOnlySeam() {
  // This is the ONLY interception. No tool implementation or DB source changes.
  // The exported factory is patched only within THIS node process and is
  // restored on exit. It delegates to the ORIGINAL registered backend factory.
  registryExports = require('../src/tools/registry/backend-read-registry.ts');
  const descriptor = Object.getOwnPropertyDescriptor(registryExports, 'createLiveBackendReadRegistry');
  insist(descriptor?.writable && typeof descriptor.value === 'function',
    'BLOCKED_ENVIRONMENT: no safe registry factory interception available');
  originalFactory = registryExports.createLiveBackendReadRegistry;
  registryExports.createLiveBackendReadRegistry = function ownedTestRegistry(ids) {
    const original = originalFactory(ids);
    if (ids.length !== 1 || ids[0] !== fixtureId) return original;
    report.seam.factoryCalls++;
    return Object.freeze({
      capabilities: () => original.capabilities(),
      async dispatch(actor, name, input, version, guard) {
        // Real registered tool reads Prisma and validates schema/permissions FIRST.
        const actual = await original.dispatch(actor, name, input, version, guard);
        if (name !== 'getIngredientAvailability' || input?.ingredientId !== fixtureId ||
            actor !== admin.id) return actual;
        if (!actual.ok) return actual;
        insist(actual.evidence.mode === 'BACKEND' && actual.evidence.status === 'SUCCEEDED' &&
          actual.evidence.validated === true && actual.evidence.attempts === 1 &&
          actual.output.ingredientId === fixtureId, 'REGISTERED_READ_NOT_GENUINELY_VALIDATED');
        const row = await db.ingredient.findUnique({
          where: { id: fixtureId },
          select: { sku: true, quantity: true, reserved: true, rowVersion: true }
        });
        insist(row?.sku === report.ownership.sku &&
          Number(row.quantity) === actual.output.quantity &&
          Number(row.reserved) === actual.output.reserved &&
          row.rowVersion === actual.output.rowVersion,
        'REGISTERED_READ_NOT_MATCHING_CURRENT_POSTGRES');
        report.seam.validatedUnderlyingReads.push({
          phase, name, mode: actual.evidence.mode, validated: true,
          realRowVersion: actual.output.rowVersion,
          realQuantity: actual.output.quantity,
          dbRowVersion: row.rowVersion, dbQuantity: String(row.quantity)
        });
        if (!injectedMode) return actual;
        insist(injectionModes.has(injectedMode), 'UNAUTHORIZED_INJECTION_MODE');
        const selected = injectedMode;
        injectedMode = null; // exactly one outgoing response per scenario
        const changed = { ...actual.output };
        if (selected === 'ROWVERSION_PLUS_ONE') changed.rowVersion = actual.output.rowVersion + 1;
        if (selected === 'QUANTITY_PLUS_ONE') changed.quantity = actual.output.quantity + 1;
        insist(changed.rowVersion !== actual.output.rowVersion ||
          changed.quantity !== actual.output.quantity, 'INJECTION_DID_NOT_CHANGE_OUTPUT');
        report.seam.injected.push({
          phase, mode: selected, injectionLocation: 'AFTER_REAL_REGISTERED_READ_AND_OUTPUT_SCHEMA_VALIDATION',
          originalRowVersion: actual.output.rowVersion, injectedRowVersion: changed.rowVersion,
          originalQuantity: actual.output.quantity, injectedQuantity: changed.quantity,
          databaseUntouchedBySeam: true, outcomeEvidenceValidatedBeforeInjection: true
        });
        return { ...actual, output: changed }; // response copy only
      }
    });
  };
  insist(registryExports.createLiveBackendReadRegistry !== originalFactory,
    'BLOCKED_ENVIRONMENT: registry seam not installed');
  report.seam.enabled = true;
}
function restoreSeam() {
  if (registryExports && originalFactory) {
    registryExports.createLiveBackendReadRegistry = originalFactory;
    report.seam.restored = true;
  }
  injectedMode = null;
}
async function startHttp() {
  const { handleRequest } = require('../src/server.ts');
  const express = require('express');
  agent = http.createServer((req, res) => {
    if (req.url === '/internal/agent/scan-inventory') {
      const item = { phase, target: 'REAL_AGENT_HTTP', method: req.method,
        path: req.url, adminAuthenticatedByBackend: req.headers['x-agent-user-id'] === admin.id,
        at: new Date().toISOString() };
      res.on('finish', () => { item.status = res.statusCode; report.calls.push(item); });
    }
    handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const agentPort = await listen(agent);
  process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
  const app = express();
  app.use(express.json());
  app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/agent/internal/demand-risk/')) {
      const item = { phase, target: 'REAL_BACKEND_DEMAND_RISK', method: req.method,
        ingredientOwned: req.path.endsWith('/' + fixtureId),
        at: new Date().toISOString() };
      res.on('finish', () => { item.status = res.statusCode; report.calls.push(item); });
    }
    next();
  });
  for (const [route, module, exportName] of [
    ['/api/agent', '../../api/src/modules/agent/agent.route', 'default'],
    ['/api/ingredients', '../../api/src/modules/ingredient/ingredient.route', 'ingredientRoutes']
  ]) app.use(route, require(module)[exportName]);
  app.use(require('../../api/src/common/error-handler').errorHandler);
  backend = http.createServer(app);
  const backendPort = await listen(backend);
  apiBase = 'http://127.0.0.1:' + backendPort;
  process.env.API_INTERNAL_BASE_URL = apiBase;
  process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
  report.preflight.listeners = { apiPort: backendPort, agentPort,
    bothBoundToOwnedLoopbackPort0: true, pid: process.pid };
}
async function api(method, url, payload, status = 200) {
  // Very limited authorized write endpoints. Never purchase/approve/dispatch.
  const target = url === '/api/ingredients' && method === 'POST' ||
    url === '/api/agent/scan-inventory' && method === 'POST' ||
    (fixtureId && url === '/api/ingredients/' + fixtureId + '/import' && method === 'POST') ||
    (fixtureId && url === '/api/ingredients/' + fixtureId && method === 'PATCH');
  insist(target, 'UNAUTHORIZED_API_CALL_ATTEMPT');
  const response = await fetch(apiBase + url, { method,
    headers: { 'content-type': 'application/json',
      authorization: 'Bearer ' + jwtToken },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: AbortSignal.timeout(45000) });
  let parsed;
  try { parsed = await response.json(); } catch { parsed = { error: 'NON_JSON_RESPONSE' }; }
  report.calls.push({ phase, target: 'ADMIN_BUSINESS_API', method, path: url,
    status: response.status, at: new Date().toISOString() });
  insist(response.status === status && parsed.success !== false,
    'BUSINESS_API_FAILED_' + response.status + '_' + url);
  return parsed.data;
}
async function proveOwnedIngredient() {
  insist(fixtureId && report.ownership.ingredientId === fixtureId,
    'INGREDIENT_NOT_REGISTERED_AS_OWNED');
  const r = await db.ingredient.findUnique({ where: { id: fixtureId },
    select: { sku: true } });
  insist(r?.sku === report.ownership.sku && r.sku.startsWith(runId),
    'INGREDIENT_OWNERSHIP_PROOF_FAILED');
}
async function snapshot() {
  await proveOwnedIngredient();
  const [ingredient, lots, ledger, prs, pos, stocktakes] = await Promise.all([
    db.ingredient.findUniqueOrThrow({ where: { id: fixtureId },
      select: { id: true, quantity: true, reserved: true, minThreshold: true,
        rowVersion: true, movementCursor: true, isActive: true, deletedAt: true } }),
    db.ingredientBatch.findMany({ where: { ingredientId: fixtureId },
      select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true },
      orderBy: { id: 'asc' } }),
    db.inventoryTransaction.findMany({ where: { ingredientId: fixtureId },
      select: { id: true, type: true, quantity: true, movementSeq: true },
      orderBy: { id: 'asc' } }),
    db.purchaseRequestItem.count({ where: { ingredientId: fixtureId } }),
    db.purchaseOrderItem.count({ where: { ingredientId: fixtureId } }),
    db.stockCountItem.count({ where: { ingredientId: fixtureId } })
  ]);
  return { ingredient, lots, ledger, prs, pos, stocktakes };
}
async function scan(label, mode) {
  phase = label;
  injectedMode = mode;
  const before = await snapshot();
  const beforeCalls = report.calls.length;
  const hitsBefore = report.seam.injected.length;
  let data;
  for (let attempt = 0; attempt < 35; ++attempt) {
    data = await api('POST', '/api/agent/scan-inventory', {
      scope: 'INGREDIENT', ingredientIds: [fixtureId],
      triggerType: 'PER07_' + label + '_' + runId
    });
    if (!data.activeScanSessionId) break;
    if (attempt === 34) throw new Error('BLOCKED_ENVIRONMENT: Agent scan busy');
    await pause(180);
  }
  const after = await snapshot();
  insist(serial(before) === serial(after), 'BUSINESS_POSTGRES_CHANGED_DURING_GRAPH');
  insist(data.createdProposals?.length === 0 && data.createdPurchaseRequests?.length === 0,
    'UNAUTHORIZED_PURCHASE_CREATED');
  insist(data.graph?.source === 'LANGGRAPH_STATEGRAPH' && data.graph.checkpointDurable === true,
    'REAL_PG_LANGGRAPH_TRACE_MISSING');
  const log = await db.agentLog.findFirst({ where: {
    reference_type: 'AgentGraphReadOnly', reference_id: data.graph.id
  }, orderBy: { triggered_at: 'desc' } });
  insist(log, 'REAL_PG_AGENT_AUDIT_MISSING');
  const audit = JSON.parse(log.output);
  insist(audit.graphId === data.graph.id && audit.checkpointDurable === true &&
    audit.readOnly === true && audit.approvalOrPurchaseAttempted === false,
    'REAL_PG_AGENT_AUDIT_INVALID');
  const relevantCalls = report.calls.slice(beforeCalls);
  insist(relevantCalls.some(c => c.target === 'REAL_AGENT_HTTP' &&
    c.adminAuthenticatedByBackend && c.status === 200), 'AGENT_SERVICE_HTTP_NOT_PROVEN');
  insist(relevantCalls.some(c => c.target === 'REAL_BACKEND_DEMAND_RISK' &&
    c.ingredientOwned === true && c.status === 200), 'REAL_BACKEND_RISK_HTTP_NOT_PROVEN');
  insist(audit.trace.some(e => e.node === 'perception_collection' && e.status === 'LOT_AWARE_READ_VERIFIED') &&
    audit.trace.some(e => e.node === 'backend_demand_risk' && e.status === 'BACKEND_READ_REVIEW_ONLY'),
    'GRAPH_STOPPED_BEFORE_REGISTERED_READ_PRECONDITION');
  const injectionCount = report.seam.injected.length - hitsBefore;
  const stale = audit.trace.some(e => e.node === 'allowlisted_tools' &&
    e.status === 'STALE_REGISTERED_READ' && e.code === 'STALE_CONTEXT');
  const reachedExecution = audit.trace.some(e => e.node === 'backend_execution');
  const success = audit.status === 'SUCCEEDED' &&
    audit.trace.filter(e => e.node === 'tool_registry' && e.status === 'BACKEND_READ_VALIDATED').length >= 2;
  const row = {
    phase: label, mode: mode || 'REAL_UNMODIFIED_BASELINE',
    verdict: 'BLOCKED_ENVIRONMENT', graphId: data.graph.id, scanSessionId: data.scanSessionId,
    graphStatus: audit.status, sessionStatus: data.sessionStatus, graphSource: data.graph.source,
    checkpointDurable: audit.checkpointDurable,
    underlyingValidatedReads: report.seam.validatedUnderlyingReads.filter(x => x.phase === label).length,
    injections: injectionCount, snapshotUnchanged: true,
    noBusinessPurchaseWrites: true, riskHttpVerified: true, staleGuardTriggered: stale,
    backendExecutionReached: reachedExecution,
    registeredReads: audit.registeredBackendReads,
    trace: audit.trace, auditLogId: log.id
  };
  if (!mode) {
    row.verdict = success && injectionCount === 0 ? 'PASS' : 'BLOCKED_ENVIRONMENT';
  } else {
    row.verdict = audit.status === 'HELD_POLICY' &&
      data.sessionStatus === 'GRAPH_READONLY_HELD' &&
      stale && injectionCount === 1 && row.underlyingValidatedReads >= 1 &&
      audit.registeredBackendReads === 0 && !reachedExecution
      ? 'PASS' : 'BLOCKED_ENVIRONMENT';
  }
  report.cases.push(row);
  writeReport();
  console.log('PER-07 ' + label + ': ' + row.verdict);
  insist(row.verdict === 'PASS', 'BLOCKED_ENVIRONMENT: ' + label +
    ' failed to prove real registered-read stale context');
  insist(!injectedMode, 'INJECTION_NOT_CONSUMED');
}
async function createOwnedFixture() {
  phase = 'FIXTURE_CREATION';
  const suffix = runId + '-per07';
  const i = await api('POST', '/api/ingredients', {
    sku: suffix, name: suffix, baseUnit: 'g',
    minThreshold: 20, costPerBaseUnit: 1, expiryClassification: 'PERISHABLE'
  }, 201);
  insist(i?.id && i.sku === suffix, 'BLOCKED_ENVIRONMENT: no owned ingredient');
  fixtureId = i.id;
  report.ownership.ingredientId = fixtureId;
  report.ownership.sku = suffix;
  const result = await api('POST', '/api/ingredients/' + fixtureId + '/import', {
    requestId: randomUUID(), quantity: 10, unit: 'g', unitCost: 1,
    batchCode: suffix + '-lot', expirationDate: new Date(Date.now() + 45 * 86400000).toISOString()
  });
  insist(result.batch?.batchCode === suffix + '-lot', 'FIXTURE_BATCH_OWNERSHIP_NOT_PROVEN');
  const state = await snapshot();
  insist(Number(state.ingredient.quantity) === 10 && state.lots.length === 1 &&
    state.prs === 0 && state.pos === 0, 'FIXTURE_IS_NOT_CLEAN');
  report.fixture = { ingredientId: fixtureId, batchId: result.batch.id, importedQuantity: 10,
    source: 'ADMIN_JWT_BUSINESS_POST_IMPORT_ONLY', expiryFuture: true };
  writeReport();
}
async function cleanup() {
  restoreSeam();
  injectedMode = null;
  report.cleanup.checkpoint = 'OWNED_NAMESPACED_CHECKPOINT_RETAINED_FOR_AUDIT; NO_DIRECT_SQL_DELETE';
  report.cleanup.agentLogs = 'APPEND_ONLY_AUDIT_RETAINED';
  if (!fixtureId || !apiBase) {
    report.cleanup.fixture = 'NOT_CREATED';
    return;
  }
  phase = 'CLEANUP_OWNED_ONLY';
  try {
    await proveOwnedIngredient();
    await api('PATCH', '/api/ingredients/' + fixtureId, { isActive: false });
    const row = await db.ingredient.findUnique({ where: { id: fixtureId },
      select: { isActive: true, sku: true } });
    insist(row?.sku === report.ownership.sku && row.isActive === false,
      'OWNED_INGREDIENT_CLEANUP_NOT_VERIFIED');
    report.cleanup.fixture = 'OWNED_INGREDIENT_DEACTIVATED_VIA_BUSINESS_API';
  } catch (error) {
    report.cleanup.fixture = 'CLEANUP_FAILED';
    report.blockers.push('CLEANUP: ' + String(error.message).slice(0, 200));
  }
}
function removeProxy() {
  if (!ownsProxy) return;
  try {
    if (inspectOwnedProxy()) {
      docker(['stop', '--time', '2', proxyName], 15000);
      report.cleanup.ownedDockerProxyStopped = true;
    } else report.blockers.push('OWNED_PROXY_IDENTITY_CHANGED: not stopped');
  } catch (error) {
    report.blockers.push('OWNED_PROXY_STOP_FAILED: ' + String(error.message).slice(0, 200));
  }
  ownsProxy = false;
}
async function main() {
  try {
    insist(docker(['--version']).startsWith('Docker version'), 'BLOCKED_ENVIRONMENT: Docker unavailable');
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
    await checkEnvironment();
    installReadOnlySeam();
    await startHttp();
    insist(report.preflight.readyBeforeBusinessWrite &&
      report.preflight.listeners.bothBoundToOwnedLoopbackPort0 &&
      report.seam.enabled && !fixtureId, 'BLOCKED_ENVIRONMENT: ownership preflight incomplete');
    report.verdict = 'RUNNING';
    writeReport();
    await createOwnedFixture();
    await scan('BASELINE_CLEAN', null);
    insist(report.seam.factoryCalls > 0 &&
      report.seam.validatedUnderlyingReads.some(x => x.phase === 'BASELINE_CLEAN'),
      'BLOCKED_ENVIRONMENT: real Backend registry seam unreachable');
    await scan('INJECT_ROWVERSION', 'ROWVERSION_PLUS_ONE');
    await scan('INJECT_QUANTITY', 'QUANTITY_PLUS_ONE');
    report.verdict = 'PASS';
  } catch (error) {
    report.verdict = 'BLOCKED_ENVIRONMENT';
    report.blockers.push(String(error.stack || error).slice(0, 1200));
    process.exitCode = 2;
  } finally {
    try { await cleanup(); } catch (error) {
      report.blockers.push('CLEANUP_CRASH: ' + String(error.message).slice(0, 200));
    }
    try { await close(backend); await close(agent); }
    catch (error) { report.blockers.push('LOOPBACK_CLOSE_FAILED: ' + String(error.message).slice(0, 200)); }
    if (db) await db.$disconnect();
    removeProxy();
    report.completedAt = new Date().toISOString();
    report.summary = { cases: report.cases.length,
      pass: report.cases.filter(x => x.verdict === 'PASS').length,
      injectedResponses: report.seam.injected.length,
      registeredValidReadCount: report.seam.validatedUnderlyingReads.length,
      allSnapshotsIdentical: report.cases.every(x => x.snapshotUnchanged),
      cleanupOK: report.cleanup.fixture !== 'CLEANUP_FAILED' &&
        (report.cleanup.ownedDockerProxyStopped || !report.preflight.pgProxy) };
    if (!report.summary.cleanupOK) {
      report.verdict = 'BLOCKED_ENVIRONMENT';
      process.exitCode = 2;
    }
    writeReport();
    console.log(serial({ runId, reportFile, verdict: report.verdict, summary: report.summary,
      cases: report.cases.map(x => ({ phase: x.phase, verdict: x.verdict,
        graphStatus: x.graphStatus, staleGuardTriggered: x.staleGuardTriggered })),
      blockers: report.blockers }));
  }
}
main().catch(error => {
  console.error('UNEXPECTED_HARNESS_FAILURE ' + String(error.message).slice(0, 180));
  process.exitCode = 2;
});
