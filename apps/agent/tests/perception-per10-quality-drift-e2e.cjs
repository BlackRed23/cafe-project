'use strict';
/**
 * PER10 live acceptance: four true lot states, a genuine CASH/UNPAID
 * reservation, and a test-only held Prisma source read while an authorized
 * RECALL commits. No production source, ledger, payment or other fixture edits.
 *
 * Opt in explicitly (from repo root):
 *   $env:PER10_QUALITY_DRIFT_CONFIRMED='YES'
 *   node apps/agent/tests/perception-per10-quality-drift-e2e.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per10-' + randomUUID();
const ingredientSku = 'PER10-ING-' + runId.slice(-10).toUpperCase();
const productSku = 'PER10-PRD-' + runId.slice(-10).toUpperCase();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const reportDir = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception';
const reportFile = reportDir + '/' + runId + '-quality-drift-e2e.json';
const report = {
  runId, checkpointKey, startedAt: new Date().toISOString(), verdict: 'NOT_RUN',
  kind: 'REAL_ADMIN_JWT_API_PG_GRAPH_PER10_QUALITY_RESERVED_AND_STALE_RECALL',
  preflight: {}, fixture: { ingredientSku, productSku, ingredientId: null,
    productId: null, orderId: null, lots: {} },
  api: [], snapshots: {}, lifecycle: [], backendRisk: null,
  baseline: {}, drift: {}, gate: { status: 'NOT_ARMED', lookupEvents: [] },
  validations: {}, cleanup: {}, blockers: [],
  limitations: ['No payment or order completion used',
    'Only RUNID-owned inventory changed through actual authenticated business APIs',
    'Test-only Prisma read gate holds before perception read; never alters SQL results']
};
const json = x => JSON.stringify(x, (key, val) =>
  /^(password|secret|token|authorization|databaseUrl|jwt)$/i.test(key)
    ? '[REDACTED]' : typeof val === 'bigint' ? String(val) : val, 2);
const save = () => {
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(reportFile, json(report), 'utf8');
};
const need = (condition, message) => {
  if (!condition) throw new Error(message);
};
const docker = (args, timeout = 20000) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const command = (program, args) => execFileSync(program, args, {
  encoding: 'utf8', windowsHide: true, cwd: process.cwd(),
  stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => !server ? Promise.resolve() : new Promise(resolve => {
  server.close(resolve); server.closeAllConnections?.();
});
async function freePort() {
  const server = net.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}
async function tcpReady(port) {
  for (let attempt = 0; attempt < 35; attempt++) {
    try {
      await new Promise((resolve, reject) => {
        const s = net.connect(port, '127.0.0.1');
        s.once('connect', () => { s.end(); resolve(); });
        s.once('error', reject);
        s.setTimeout(600, () => s.destroy(Error('LOCAL_PROXY_TIMEOUT')));
      });
      return true;
    } catch { await sleep(175); }
  }
  return false;
}
const bound = async (promise, timeout, description) => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_r, reject) => {
      timer = setTimeout(() => reject(Error('BLOCKED_ENVIRONMENT: ' + description)), timeout);
    })]);
  } finally { clearTimeout(timer); }
};

let db, proxyName, proxyId, ownsProxy = false, apiServer, agentServer;
let apiBase, adminId, categoryId, jwtToken, ingredientId, productId, orderId;
let originalFindMany, readPatched = false, scanTask, releaseGate, currentStage = 'PREFLIGHT';
const importKeys = new Map();
const lots = report.fixture.lots;
let ownIngredient = false, ownProduct = false, cleanOrder = false;

function inspectOwnProxy() {
  const c = JSON.parse(docker(['inspect', proxyName]))[0];
  return c?.Id === proxyId && c?.Name === '/' + proxyName &&
    c?.Config.Labels?.['perception.owner'] === runId;
}
async function createProxy() {
  need(process.env.PER10_QUALITY_DRIFT_CONFIRMED === 'YES',
    'BLOCKED_ENVIRONMENT: PER10_QUALITY_DRIFT_CONFIRMED=YES missing');
  const root = command('git', ['rev-parse', '--show-toplevel']).replace(/\\/g, '/');
  const branch = command('git', ['branch', '--show-current']);
  need(branch === 'dateduy' && /\/cafe-project$/i.test(root),
    'BLOCKED_ENVIRONMENT: unexpected repository or branch');
  report.preflight.repository = { branch, rootVerified: true };
  const uri = new URL(process.env.DATABASE_URL ?? '');
  need(uri.pathname === '/cafedb', 'BLOCKED_ENVIRONMENT: only existing cafedb allowed');
  need(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']) === 'true',
    'BLOCKED_ENVIRONMENT: cafe_postgres stopped');
  docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
  const nets = JSON.parse(docker(['inspect', 'cafe_postgres',
    '--format', '{{json .NetworkSettings.Networks}}']));
  const ip = nets.bridge?.IPAddress;
  need(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip ?? ''),
    'BLOCKED_ENVIRONMENT: no Docker bridge target');
  const hostPort = await freePort(), containerPort = 25000 + Math.floor(Math.random() * 20000);
  proxyName = 'cafe-per10-owned-' + randomUUID().slice(0, 10);
  const tcp = [
    'const n=require("node:net");',
    'n.createServer(c=>{const r=n.connect(5432,process.env.PG_TARGET);',
    'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
    'c.pipe(r);r.pipe(c)}).listen(+process.env.PG_LISTEN,"0.0.0.0");'
  ].join('');
  proxyId = docker(['run', '--rm', '-d', '--name', proxyName,
    '--label', 'perception.owner=' + runId, '--network', 'bridge',
    '-p', '127.0.0.1:' + hostPort + ':' + containerPort,
    '-e', 'PG_TARGET=' + ip, '-e', 'PG_LISTEN=' + containerPort,
    '--entrypoint', 'node', 'cafe-agent:local', '-e', tcp], 30000);
  ownsProxy = true;
  need(inspectOwnProxy() && await tcpReady(hostPort),
    'BLOCKED_ENVIRONMENT: owned Docker bridge proxy not ready');
  uri.hostname = '127.0.0.1'; uri.port = String(hostPort);
  process.env.DATABASE_URL = uri.toString();
  report.preflight.proxy = { name: proxyName, hostPort, verifiedOwned: true,
    targetContainer: 'cafe_postgres', removed: false };
}

async function preflight() {
  require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
  db = require('@cafe-project/database').prisma;
  let identity;
  for (let i = 0; i < 12; ++i) {
    try {
      [identity] = await db.$queryRawUnsafe(
        'SELECT current_database() AS name, system_identifier::text AS cluster FROM pg_control_system()');
      break;
    } catch (error) {
      if (i === 11) throw error;
      await sleep(250);
    }
  }
  const role = decodeURIComponent(new URL(process.env.DATABASE_URL).username);
  need(/^[A-Za-z0-9_-]{1,100}$/.test(role), 'BLOCKED_ENVIRONMENT: unsafe PostgreSQL role');
  const directCluster = docker(['exec', 'cafe_postgres', 'psql',
    '-U', role, '-d', 'cafedb', '-At', '-c',
    'SELECT system_identifier FROM pg_control_system()'], 12000);
  need(identity?.name === 'cafedb' && /^\d{15,22}$/.test(directCluster) &&
    identity.cluster === directCluster, 'BLOCKED_ENVIRONMENT: wrong PostgreSQL cluster');
  const [cursorTrigger] = await db.$queryRawUnsafe(
    "SELECT count(*)::integer AS n FROM pg_trigger WHERE tgname='InventoryTransaction_stocktake_cursor' AND NOT tgisinternal");
  need(cursorTrigger?.n === 1, 'BLOCKED_ENVIRONMENT: migration trigger absent');
  const { agentRepository } = require('../src/repositories/agent.repository.ts');
  need(!['false','0','no','off'].includes(String(
    await agentRepository.getSettingValue('ai.enabled')).toLowerCase()),
  'BLOCKED_ENVIRONMENT: Agent disabled');
  need(await db.systemSetting.findUnique({ where: { key: checkpointKey } }) === null &&
    await db.ingredient.findUnique({ where: { sku: ingredientSku } }) === null &&
    await db.product.findFirst({ where: { sku: productSku } }) === null,
  'BLOCKED_ENVIRONMENT: run namespace collides');
  const actor = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true },
    select: { id: true, email: true, role: true, isActive: true } });
  const category = await db.category.findFirst({ select: { id: true } });
  need(actor?.id && category?.id && process.env.JWT_SECRET,
    'BLOCKED_ENVIRONMENT: active ADMIN/category/JWT unavailable');
  adminId = actor.id; categoryId = category.id;
  jwtToken = require('jsonwebtoken').sign(actor, process.env.JWT_SECRET, { expiresIn: '35m' });
  originalFindMany = db.ingredient.findMany;
  need(typeof originalFindMany === 'function' &&
    Object.getOwnPropertyDescriptor(db.ingredient, 'findMany')?.writable === true,
  'BLOCKED_ENVIRONMENT: no safe isolated Prisma read seam');
  report.preflight = { ...report.preflight, database: 'cafedb',
    exactDockerClusterMatched: true, migrationTriggerVerified: true,
    activeRealAdmin: true, categoryReadOnly: true, namespaceAvailable: true,
    testOnlyReadSeamVerified: true, businessWritesAllowed: true };
}

async function startHttp() {
  const express = require('express');
  const { handleRequest } = require('../src/server.ts');
  agentServer = http.createServer((req, res) =>
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }));
  process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + await listen(agentServer);
  const app = express();
  app.use(express.json());
  app.set('json replacer', (_k,v) => typeof v === 'bigint' ? String(v) : v);
  for (const [path, module, name] of [
    ['/api/agent', '../../api/src/modules/agent/agent.route', 'default'],
    ['/api/ingredients', '../../api/src/modules/ingredient/ingredient.route', 'ingredientRoutes'],
    ['/api/products', '../../api/src/modules/product/product.route', 'default'],
    ['/api/products', '../../api/src/modules/recipe/recipe.route', 'productRecipeRoutes'],
    ['/api/orders', '../../api/src/modules/order/order.route', 'default']
  ]) app.use(path, require(module)[name]);
  app.use(require('../../api/src/common/error-handler').errorHandler);
  apiServer = http.createServer(app);
  apiBase = 'http://127.0.0.1:' + await listen(apiServer);
  process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
  process.env.API_INTERNAL_BASE_URL = apiBase;
  report.preflight.listeners = { ownedLoopback: true,
    apiPort: Number(new URL(apiBase).port),
    agentPort: Number(new URL(process.env.AGENT_BASE_URL).port) };
}
async function api(method, path, payload, timeoutMs = 45000) {
  // Exactly these RUNID-authorized routes; never payment, dispatch or finish.
  const isIngredient = ingredientId && path === '/api/ingredients/' + ingredientId;
  const isProduct = productId && path === '/api/products/' + productId;
  const isOrder = orderId && path === '/api/orders/' + orderId + '/status';
  const transition = ingredientId && Object.values(lots).some(id =>
    path === '/api/ingredients/' + ingredientId + '/batches/' + id + '/quarantine' ||
    path === '/api/ingredients/' + ingredientId + '/batches/' + id + '/recall');
  const allowed = (method === 'POST' && (
    path === '/api/ingredients' || path === '/api/products' ||
    path === '/api/orders' || path === '/api/agent/scan-inventory' ||
    (ingredientId && path === '/api/ingredients/' + ingredientId + '/import') ||
    (productId && path === '/api/products/' + productId + '/recipes') ||
    transition ||
    (isIngredient && path.endsWith('/waste')))) ||
    method === 'GET' && (path === '/api/products/' + productId ||
      path === '/api/agent/demand-risk/' + ingredientId) ||
    method === 'PUT' && isProduct ||
    method === 'PATCH' && (isOrder || isIngredient ||
      (isProduct && path.endsWith('/schedule-delete')));
  // Explicit cleanup endpoints are separate to avoid accidentally widening
  // the request allowlist to payments, supplier, other ingredient or order IDs.
  const cleanupWaste = method === 'POST' && ingredientId &&
    path === '/api/ingredients/' + ingredientId + '/waste';
  const cleanupProduct = method === 'PATCH' && productId &&
    path === '/api/products/' + productId + '/schedule-delete';
  need(allowed || cleanupWaste || cleanupProduct, 'BLOCKED_ENVIRONMENT: API target not owned');
  if (path.includes('/status')) {
    need(method === 'PATCH' && payload?.status === 'CANCELLED',
      'BLOCKED_ENVIRONMENT: only cancellation allowed');
  }
  if (path.includes('/waste')) need(cleanupWaste, 'UNAUTHORIZED_WASTE');
  const begunAt = new Date().toISOString();
  const response = await fetch(apiBase + path, {
    method, headers: { authorization: 'Bearer ' + jwtToken,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  let body;
  try { body = await response.json(); } catch { body = {}; }
  report.api.push({ stage: currentStage, begunAt,
    completedAt: new Date().toISOString(), method, path, httpStatus: response.status });
  save();
  return { status: response.status, data: body?.data, payload: body,
    completedAt: new Date().toISOString() };
}
const checkHttp = (r, expected, action) =>
  need(r?.status === expected && r.payload?.success !== false,
    action + ' HTTP ' + (r?.status ?? 'none') + ': ' + json(r?.payload ?? {}).slice(0, 350));

async function snapshot() {
  need(ingredientId && report.fixture.ingredientId === ingredientId,
    'BLOCKED_ENVIRONMENT: ingredient ownership not established');
  const [row, ledger, lotEvents, ownPR, ownPO] = await Promise.all([
    db.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
      select: { id: true, sku: true, isActive: true, deletedAt: true, baseUnit: true,
        quantity: true, reserved: true, minThreshold: true, rowVersion: true, movementCursor: true,
        batches: { select: { id: true, batchCode: true, quantityRemaining: true,
          qualityStatus: true, expirationDate: true }, orderBy: { id: 'asc' } } } }),
    db.inventoryTransaction.findMany({ where: { ingredientId },
      select: { id: true, type: true, quantity: true, idempotencyKey: true,
        createdAt: true, performedBy: true, batchId: true,
        referenceType: true, referenceId: true }, orderBy: { createdAt: 'asc' } }),
    db.lotEvent.findMany({ where: { batch: { ingredientId } },
      select: { id: true, batchId: true, action: true, previousStatus: true,
        newStatus: true, requestId: true, actorId: true, createdAt: true },
      orderBy: { createdAt: 'asc' } }),
    db.purchaseRequestItem.count({ where: { ingredientId } }),
    db.purchaseOrderItem.count({ where: { ingredientId } })
  ]);
  need(row.sku === ingredientSku && row.baseUnit === 'ml',
    'BLOCKED_ENVIRONMENT: unexpected ingredient ownership or unit');
  return {
    ingredient: { id: row.id, sku: row.sku, isActive: row.isActive,
      quantity: row.quantity.toString(), reserved: row.reserved.toString(),
      rowVersion: row.rowVersion, movementCursor: row.movementCursor.toString(),
      batches: row.batches.map(b => ({ id: b.id, code: b.batchCode,
        quantity: b.quantityRemaining.toString(), status: b.qualityStatus,
        expiry: b.expirationDate?.toISOString() ?? null })) },
    ledger: ledger.map(e => ({ id: e.id, type: e.type, quantity: e.quantity.toString(),
      createdAt: e.createdAt.toISOString(), actorId: e.performedBy,
      batchId: e.batchId, key: e.idempotencyKey, referenceType: e.referenceType,
      referenceId: e.referenceId })),
    lotEvents: lotEvents.map(e => ({ id: e.id, batchId: e.batchId, action: e.action,
      from: e.previousStatus, to: e.newStatus, actorId: e.actorId,
      createdAt: e.createdAt.toISOString(), requestId: e.requestId })),
    ownPR, ownPO
  };
}
function inventoryMetrics(s) {
  const current = Date.now(), stock = s.ingredient;
  const eligible = stock.batches.reduce((n,b) =>
    n + (b.status === 'AVAILABLE' && (b.expiry === null ||
      Date.parse(b.expiry) > current) ? Number(b.quantity) : 0), 0);
  const excludedExpired = stock.batches.reduce((n,b) =>
    n + (b.status === 'AVAILABLE' && b.expiry !== null &&
      Date.parse(b.expiry) <= current ? Number(b.quantity) : 0), 0);
  const excludedQualityHold = stock.batches.reduce((n,b) =>
    n + (b.status !== 'AVAILABLE' ? Number(b.quantity) : 0), 0);
  return { physical: Number(stock.quantity), eligible,
    reserved: Number(stock.reserved), available: eligible - Number(stock.reserved),
    excludedExpired, excludedQualityHold };
}
function requireContract(s) {
  const m = inventoryMetrics(s);
  assert.deepEqual(m, { physical: 10000, eligible: 5000,
    reserved: 1000, available: 4000, excludedExpired: 1000, excludedQualityHold: 4000 });
  need(s.ingredient.batches.length === 4 && s.ownPR === 0 && s.ownPO === 0,
    'PER10: extraneous lot or own purchase record');
  need(s.ledger.filter(x => x.type === 'WASTE').length === 0,
    'PER10: unintended WASTE before cleanup');
  const by = id => s.ingredient.batches.find(x => x.id === id);
  need(by(lots.active)?.status === 'AVAILABLE' && by(lots.active).quantity === '5000' &&
    by(lots.quarantined)?.status === 'QUARANTINED' && by(lots.quarantined).quantity === '2000' &&
    by(lots.recalled)?.status === 'RECALLED' && by(lots.recalled).quantity === '2000' &&
    by(lots.expired)?.status === 'AVAILABLE' && by(lots.expired).quantity === '1000' &&
    Date.parse(by(lots.expired).expiry) < Date.now(), 'PER10: lot quality/expiry mismatch');
  return m;
}

async function createFixture() {
  currentStage = 'FIXTURE';
  const ing = await api('POST', '/api/ingredients', {
    sku: ingredientSku, name: 'PER10 isolated quality drift ' + runId,
    baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: 4500,
    expiryClassification: 'PERISHABLE', isActive: true
  });
  checkHttp(ing, 201, 'create owned ingredient');
  ingredientId = ing.data?.id;
  need(ingredientId && ing.data?.sku === ingredientSku,
    'BLOCKED_ENVIRONMENT: created ingredient not uniquely owned');
  report.fixture.ingredientId = ingredientId; ownIngredient = true;
  save();
  const dayMs = 86400000;
  for (const [name, qty, days] of [
    ['active', 5000, 180], ['quarantined', 2000, 200],
    ['recalled', 2000, 210], ['expired', 1000, -2]
  ]) {
    const requestId = randomUUID();
    importKeys.set(name, requestId);
    const result = await api('POST', '/api/ingredients/' + ingredientId + '/import', {
      requestId, quantity: qty, unit: 'ml', unitCost: 1,
      expirationDate: new Date(Date.now() + days * dayMs).toISOString(),
      batchCode: 'PER10-' + name.toUpperCase() + '-' + runId.slice(-8),
      note: 'RUNID-owned quality lifecycle ' + runId
    });
    checkHttp(result, 200, 'import ' + name);
    need(result.data?.batch?.id && result.data.batch.batchCode.includes(runId.slice(-8)),
      'BLOCKED_ENVIRONMENT: imported batch identity unverified');
    lots[name] = result.data.batch.id;
    save();
  }
  for (const name of ['quarantined', 'recalled']) {
    const response = await api('POST', '/api/ingredients/' + ingredientId +
      '/batches/' + lots[name] + '/quarantine', {
      requestId: randomUUID(), reason: runId + ' test-owned quality quarantine ' + name
    });
    checkHttp(response, 200, 'quarantine ' + name);
    need(response.data?.batch?.qualityStatus === 'QUARANTINED',
      'PER10: quarantine not persisted');
  }
  const recall = await api('POST', '/api/ingredients/' + ingredientId +
    '/batches/' + lots.recalled + '/recall', {
    requestId: randomUUID(), reason: runId + ' test-owned initial recall'
  });
  checkHttp(recall, 200, 'initial recall');
  need(recall.data?.batch?.qualityStatus === 'RECALLED',
    'PER10: recalled lot not persisted');
  const prod = await api('POST', '/api/products', {
    sku: productSku, name: 'PER10 isolated recipe reservation ' + runId,
    price: 10000, categoryId, isActive: false, requiresRecipe: true
  });
  checkHttp(prod, 201, 'create owned product');
  productId = prod.data?.product?.id;
  need(productId, 'BLOCKED_ENVIRONMENT: product id absent');
  ownProduct = true; report.fixture.productId = productId; save();
  const recipe = await api('POST', '/api/products/' + productId + '/recipes', {
    ingredients: [{ ingredientId, quantity: 1000, unit: 'ml' }],
    yieldQuantity: 1, activate: true
  });
  checkHttp(recipe, 201, 'create own recipe');
  report.fixture.recipeId = recipe.data?.id;
  const current = await api('GET', '/api/products/' + productId);
  checkHttp(current, 200, 'product metadata');
  const activate = await api('PUT', '/api/products/' + productId, {
    expectedUpdatedAt: current.data.product.updatedAt, isActive: true
  });
  checkHttp(activate, 200, 'activate own product');
  const order = await api('POST', '/api/orders', {
    requestId: 'PER10-' + runId, items: [{ productId, quantity: 1, toppings: [] }],
    paymentMethod: 'CASH', note: 'UNPAID test-only reservation ' + runId
  });
  checkHttp(order, 201, 'create CASH UNPAID order');
  orderId = order.data?.order?.id;
  need(orderId, 'BLOCKED_ENVIRONMENT: order id absent');
  report.fixture.orderId = orderId;
  const live = await db.order.findUniqueOrThrow({ where: { id: orderId },
    select: { id: true, status: true, paymentStatus: true, paymentMethod: true } });
  need(live.paymentStatus !== 'PAID' && live.status !== 'COMPLETED' &&
    String(live.paymentMethod) === 'CASH',
    'BLOCKED_ENVIRONMENT: order unexpectedly paid or completed');
  report.fixture.orderStatus = live.status;
  report.fixture.paymentStatus = live.paymentStatus;
  report.snapshots.reserved = await snapshot();
  report.validations.expectedMetrics = requireContract(report.snapshots.reserved);
  const reserves = report.snapshots.reserved.ledger.filter(x =>
    x.type === 'RESERVE' && x.referenceType === 'Order' && x.referenceId === orderId);
  need(reserves.length === 1 && reserves[0].quantity === '1000' &&
    reserves[0].actorId === adminId, 'PER10: no genuine order reservation ledger');
  report.validations.reserveMovement = { id: reserves[0].id,
    quantity: reserves[0].quantity, actorVerified: true };
  for (const type of ['QUARANTINE', 'RECALL']) {
    need(report.snapshots.reserved.lotEvents.some(x => x.action === type && x.actorId === adminId),
      'PER10: missing lot provenance ' + type);
  }
  report.lifecycle = report.snapshots.reserved.lotEvents;
  save();
}

async function baselineScan() {
  currentStage = 'BASELINE_GRAPH';
  const risk = await api('GET', '/api/agent/demand-risk/' + ingredientId);
  checkHttp(risk, 200, 'real Backend demand-risk');
  need(risk.data?.availableBase === 4000 && risk.data?.reservedBase === 1000 &&
    risk.data?.codes?.includes('NON_AVAILABLE_LOT_PRESENT') &&
    risk.data?.codes?.includes('EXPIRED_STOCK_PRESENT') &&
    risk.data?.purchasingDecision === 'HOLD_FOR_AUTHORIZED_REVIEW' &&
    risk.data?.writesPerformed === false,
  'PER10: Backend demand-risk validation failed');
  report.backendRisk = { httpStatus: 200, availableBase: risk.data.availableBase,
    reservedBase: risk.data.reservedBase, codes: risk.data.codes,
    rowVersion: risk.data.rowVersion, movementCursor: risk.data.movementCursor,
    purchasingDecision: risk.data.purchasingDecision, writesPerformed: false };
  let response;
  for (let i = 0; i < 25; i++) {
    const r = await api('POST', '/api/agent/scan-inventory', {
      scope: 'INGREDIENT', ingredientIds: [ingredientId],
      triggerType: 'PER10_QUALITY_HOLD_' + runId + '_' + i
    }, 60000);
    checkHttp(r, 200, 'initial Agent scan');
    if (!r.data?.activeScanSessionId) { response = r; break; }
    await sleep(190);
  }
  need(response, 'BLOCKED_ENVIRONMENT: own Agent scan busy');
  const data = response.data;
  need(data?.sessionStatus === 'GRAPH_READONLY_HELD' &&
    data.graph?.source === 'LANGGRAPH_STATEGRAPH' &&
    data.graph?.checkpointDurable === true &&
    data.createdPurchaseRequests?.length === 0 && data.createdProposals?.length === 0,
  'PER10: quality policy HOLD trace not real/clean');
  const trace = data.graph.trace;
  need(trace.some(x => x.node === 'perception_collection' &&
    x.status === 'LOT_AWARE_READ_VERIFIED') &&
    trace.some(x => x.node === 'backend_demand_risk' &&
      x.status === 'POLICY_HOLD') &&
    !trace.some(x => ['planner','tool_registry','backend_execution'].includes(x.node)),
  'PER10: quality HOLD node order invalid');
  const log = await db.agentLog.findFirst({ where: {
    reference_type: 'AgentGraphReadOnly', reference_id: data.graph.id
  }, orderBy: { triggered_at: 'desc' } });
  need(log, 'PER10: no independent AgentLog');
  const audit = JSON.parse(log.output);
  const p = audit.perception?.find(x => x.ingredientId === ingredientId);
  need(p?.dataQualityStatus === 'VERIFIED' &&
    p.physicalQuantity === '10000' && p.eligibleQuantity === '5000' &&
    p.reservedQuantity === '1000' && p.availableQuantity === '4000' &&
    p.excludedQuantityByReason?.expired === '1000' &&
    p.excludedQuantityByReason?.qualityHold === '4000' &&
    p.lotBreakdown.length === 4 &&
    p.warnings.includes('EXPIRED_STOCK_PRESENT') &&
    p.warnings.includes('QUALITY_HOLD') &&
    p.rowVersion === report.snapshots.reserved.ingredient.rowVersion &&
    p.movementCursor === report.snapshots.reserved.ingredient.movementCursor,
  'PER10: perceived four-lot and positive reserve incorrect');
  for (const [name,id] of Object.entries(lots)) {
    const lot = p.lotBreakdown.find(x => x.id === id);
    need(lot && lot.qualityStatus === (name === 'quarantined' ? 'QUARANTINED' :
      name === 'recalled' ? 'RECALLED' : 'AVAILABLE') &&
      lot.eligible === (name === 'active'),
    'PER10: bad eligibility/perception ' + name);
  }
  report.snapshots.afterBaseline = await snapshot();
  need(json(report.snapshots.afterBaseline) === json(report.snapshots.reserved),
    'PER10: baseline Graph changed persisted inventory');
  const checkpoint = await db.systemSetting.findUniqueOrThrow({
    where: { key: checkpointKey }, select: { value: true } });
  const pg = JSON.parse(checkpoint.value);
  need(pg.state.graphRuns[data.graph.id]?.status === 'HELD_POLICY' &&
    json(pg.state.graphRuns[data.graph.id].trace) === json(trace) &&
    Object.keys(pg.state.approvals ?? {}).length === 0,
  'PER10: no durable baseline Graph/approval isolation');
  report.baseline = { verdict: 'E2E_PASS', graphId: data.graph.id,
    sessionStatus: data.sessionStatus, trace, auditLogId: log.id,
    auditAction: log.action, checkpointDigest: pg.digest, perception: p,
    verifiedBeforeAfterInventoryIdentical: true,
    policyHoldExpected: true, noPurchaseOrApproval: true };
  save();
}

async function qualityDrift() {
  currentStage = 'QUALITY_DRIFT_GATE';
  const cleanBefore = await snapshot();
  need(json(cleanBefore) === json(report.snapshots.reserved),
    'PER10: own inventory drifted before test gate');
  let matchingReads = 0;
  let entered;
  const gateEntered = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { releaseGate = resolve; });
  db.ingredient.findMany = async function (...args) {
    const q = args[0] ?? {};
    const exact = q.where?.id?.in?.length === 1 &&
      q.where.id.in[0] === ingredientId &&
      q.where.isActive === true && q.where.deletedAt === null &&
      q.include?.batches === true;
    if (!exact) return originalFindMany.apply(this, args);
    const n = ++matchingReads;
    const e = { index: n, enteredAt: new Date().toISOString(),
      stage: n === 1 ? 'READONLY_PREFLIGHT' : n === 2 ?
        'DATA_COLLECTOR_SNAPSHOT' : n === 3 ? 'PERCEPTION_SOURCE_GATE' : 'UNEXPECTED_READ' };
    report.gate.lookupEvents.push(e);
    if (n === 3) {
      report.gate.enteredAt = e.enteredAt;
      report.gate.status = 'BLOCKED_BEFORE_PERCEPTION_AFTER_COLLECTOR';
      save();
      entered();
      await bound(gate, 35000, 'QUALITY_PERCEPTION_GATE_TIMEOUT');
      e.releasedAt = new Date().toISOString();
    }
    const rows = await originalFindMany.apply(this, args);
    e.readAt = new Date().toISOString();
    e.rows = rows.map(r => ({ id: r.id, rowVersion: r.rowVersion,
      movementCursor: r.movementCursor.toString(),
      quantity: r.quantity.toString(), reserved: r.reserved.toString(),
      lots: r.batches.map(b => ({ id: b.id, status: b.qualityStatus })) }));
    save();
    return rows;
  };
  readPatched = db.ingredient.findMany !== originalFindMany;
  need(readPatched, 'BLOCKED_ENVIRONMENT: test read seam not patched');
  report.gate.status = 'ARMED_ONLY_RUN_OWNED_ID';
  const scanAt = new Date().toISOString();
  scanTask = api('POST', '/api/agent/scan-inventory', {
    scope: 'INGREDIENT', ingredientIds: [ingredientId],
    triggerType: 'PER10_QUALITY_STALE_' + runId
  }, 70000);
  await bound(gateEntered, 30000, 'PERCEPTION_GATE_NOT_REACHED');
  need(matchingReads === 3 &&
    report.gate.lookupEvents[1]?.stage === 'DATA_COLLECTOR_SNAPSHOT',
  'BLOCKED_ENVIRONMENT: not held after real data_collector');
  const beforeGraph = await db.systemSetting.findUniqueOrThrow({
    where: { key: checkpointKey }, select: { value: true } });
  const early = JSON.parse(beforeGraph.value);
  const pending = Object.entries(early.state.graphRuns).filter(([,r]) =>
    r.actorId === adminId && r.trace.some(e =>
      e.node === 'data_collector' && e.status === 'READ_VERIFIED') &&
    !r.trace.some(e => e.node === 'perception_collection'));
  need(pending.length === 1, 'BLOCKED_ENVIRONMENT: no unique committed collector snapshot');
  need(report.gate.lookupEvents[1].rows[0]?.rowVersion === cleanBefore.ingredient.rowVersion,
  'PER10: data_collector rowVersion mismatch');
  report.gate.firstSnapshot = report.gate.lookupEvents[1].rows[0];
  report.gate.collectorCheckpointVerifiedAt = new Date().toISOString();
  const transition = await api('POST', '/api/ingredients/' + ingredientId +
    '/batches/' + lots.quarantined + '/recall', {
    requestId: randomUUID(), reason: runId + ' legitimate owned recall between Graph reads'
  }, 30000);
  checkHttp(transition, 200, 'between-reads authorized recall');
  need(transition.data?.batch?.qualityStatus === 'RECALLED',
  'PER10: actual recalled lot status not confirmed');
  const committed = await snapshot();
  report.snapshots.afterRecallCommitted = committed;
  const former = cleanBefore.ingredient, latter = committed.ingredient;
  need(latter.rowVersion === former.rowVersion + 1 &&
    latter.movementCursor === former.movementCursor &&
    latter.quantity === former.quantity &&
    latter.reserved === former.reserved &&
    json(committed.ledger) === json(cleanBefore.ledger) &&
    inventoryMetrics(committed).eligible === 5000 &&
    inventoryMetrics(committed).reserved === 1000 &&
    committed.lotEvents.length === cleanBefore.lotEvents.length + 1,
  'PER10: recall did not commit isolated quality-only version change');
  const newEvents = committed.lotEvents.filter(e =>
    !cleanBefore.lotEvents.some(old => old.id === e.id));
  need(newEvents.length === 1, 'PER10: expected one new quality provenance event');
  const newest = newEvents[0];
  need(newest?.batchId === lots.quarantined && newest.action === 'RECALL' &&
    newest.from === 'QUARANTINED' && newest.to === 'RECALLED' &&
    newest.actorId === adminId, 'PER10: wrong quality transition provenance');
  const committedAt = new Date().toISOString();
  need(Date.parse(newest.createdAt) <= Date.parse(committedAt) &&
    !report.gate.lookupEvents[2].releasedAt,
  'PER10: RECALL commit not observed before gate release');
  report.gate.provenanceEventId = newest.id;
  report.gate.provenanceCreatedAt = newest.createdAt;
  report.gate.dbCommitVerifiedAt = committedAt;
  report.gate.status = 'RECALL_COMMITTED_BEFORE_GATE_RELEASE';
  save();
  releaseGate();
  releaseGate = undefined;
  report.gate.releasedAt = new Date().toISOString();
  const result = await bound(scanTask, 35000, 'SCAN_NOT_COMPLETE_AFTER_RELEASE');
  scanTask = undefined;
  checkHttp(result, 200, 'post-recall Graph scan');
  need(result.data?.sessionStatus === 'GRAPH_READONLY_HELD' &&
    result.data?.createdPurchaseRequests?.length === 0 &&
    result.data?.createdProposals?.length === 0,
  'PER10: Graph failed to HOLD on stale quality source');
  const collector = report.gate.lookupEvents[1].rows[0];
  const perception = report.gate.lookupEvents[2].rows[0];
  need(perception.rowVersion === collector.rowVersion + 1 &&
    perception.movementCursor === collector.movementCursor &&
    perception.lots.some(x => x.id === lots.quarantined && x.status === 'RECALLED') &&
    Date.parse(report.gate.dbCommitVerifiedAt) <= Date.parse(report.gate.lookupEvents[2].releasedAt),
  'PER10: chronology/version of genuine Graph stale read not proved');
  const checkpoint = await db.systemSetting.findUniqueOrThrow({
    where: { key: checkpointKey }, select: { value: true } });
  const durable = JSON.parse(checkpoint.value);
  const staleRuns = Object.entries(durable.state.graphRuns).filter(([,r]) =>
    r.actorId === adminId &&
    r.trace.some(x => x.node === 'perception_collection' &&
      x.status === 'PERCEPTION_REJECTED' && x.code === 'STALE_CONTEXT'));
  need(staleRuns.length === 1, 'PER10: no unique persisted STALE_CONTEXT graph trace');
  const [graphId, graph] = staleRuns[0];
  need(graph.status === 'HELD_POLICY' &&
    graph.trace.some(x => x.node === 'data_collector' && x.status === 'READ_VERIFIED') &&
    !graph.trace.some(x => ['planner','tool_registry','backend_execution'].includes(x.node)) &&
    Object.keys(durable.state.approvals ?? {}).length === 0,
  'PER10: stale Graph continued into forbidden execution');
  if (result.data.graph) {
    need(result.data.graph.id === graphId &&
      json(result.data.graph.trace) === json(graph.trace) &&
      result.data.graph.checkpointDurable, 'PER10: API Graph and persisted trace disagree');
  }
  const log = await db.agentLog.findFirst({ where: {
    reference_type: 'AgentGraphReadOnly',
    reference_id: result.data.graph ? graphId : result.data.scanSessionId
  }, orderBy: { triggered_at: 'desc' } });
  need(log, 'PER10: independent held AgentLog missing');
  const audit = JSON.parse(log.output);
  need(audit.status === 'HELD_POLICY' &&
    (result.data.graph ? json(audit.trace) === json(graph.trace) :
      audit.reason === 'STALE_CONTEXT'),
  'PER10: AgentLog does not support Graph stale HOLD');
  report.snapshots.afterDriftGraph = await snapshot();
  need(json(report.snapshots.afterDriftGraph) === json(committed),
    'PER10: Graph changed stock after authorized recall');
  report.drift = { verdict: 'E2E_PASS', scanAt, graphId, scanSessionStatus: result.data.sessionStatus,
    checkpointDigest: durable.digest, trace: graph.trace,
    action: log.action, auditLogId: log.id, auditReason: audit.reason ?? null,
    httpGraphExposed: Boolean(result.data.graph), noPRorPO: true,
    persistedGraphStatus: graph.status, staleContextCorrectlyHeld: true,
    noStockOrLedgerChangesFromGraph: true,
    provenanceEventId: newest.id, rowVersionBefore: former.rowVersion,
    rowVersionAfter: latter.rowVersion, cursorUnchanged: true,
    physicalAndReservationImmutable: true };
  save();
}

async function cleanup() {
  if (releaseGate) { releaseGate(); releaseGate = undefined; }
  if (scanTask) {
    try { await bound(scanTask, 20000, 'PENDING_SCAN_ON_CLEANUP'); }
    catch (e) { report.cleanup.inflightScanError = String(e.message).slice(0, 230); }
    scanTask = undefined;
  }
  if (readPatched) {
    db.ingredient.findMany = originalFindMany;
    report.cleanup.readSeamRestored = db.ingredient.findMany === originalFindMany;
  }
  if (!apiBase || !db || !ownIngredient) return;
  currentStage = 'CLEANUP';
  try {
    // Order cancellation FIRST, because reservation must be released
    // before the irreversible run-owned waste/soft-deactivation.
    if (orderId) {
      const actual = await db.order.findUniqueOrThrow({ where: { id: orderId },
        select: { id: true, status: true, paymentStatus: true,
          items: { select: { productId: true } } } });
      need(actual.items.every(x => x.productId === productId) &&
        actual.paymentStatus !== 'PAID' && actual.status !== 'COMPLETED',
      'UNSAFE_CLEANUP: paid/completed/unowned order');
      if (actual.status !== 'CANCELLED') {
        const cancel = await api('PATCH', '/api/orders/' + orderId + '/status', {
          status: 'CANCELLED'
        });
        checkHttp(cancel, 200, 'cancel owned unpaid order');
      }
      cleanOrder = true;
      const afterCancel = await snapshot();
      need(afterCancel.ingredient.reserved === '0' &&
        afterCancel.ledger.some(x => x.type === 'RELEASE' &&
          x.referenceType === 'Order' && x.referenceId === orderId),
      'UNSAFE_CLEANUP: reservation not released');
      report.cleanup.orderCancelledFirst = true;
      report.cleanup.reservationReleased = true;
    }
    if (ownProduct && productId) {
      const row = await db.product.findUniqueOrThrow({ where: { id: productId },
        select: { sku: true } });
      need(row.sku === productSku, 'UNSAFE_CLEANUP: product ownership changed');
      const disabled = await api('PATCH', '/api/products/' + productId + '/schedule-delete');
      checkHttp(disabled, 200, 'deactivate own product');
      report.cleanup.productDeactivatedByAPI = true;
    }
    const beforeWaste = await snapshot();
    need(beforeWaste.ingredient.sku === ingredientSku &&
      beforeWaste.ingredient.reserved === '0' && beforeWaste.ownPR === 0 &&
      beforeWaste.ownPO === 0, 'UNSAFE_CLEANUP: owned inventory changed');
    const unauthorized = beforeWaste.ledger.filter(x =>
      x.type !== 'IMPORT' && x.type !== 'RESERVE' && x.type !== 'RELEASE');
    need(unauthorized.length === 0, 'UNSAFE_CLEANUP: unexpected ledger movement');
    need(beforeWaste.ledger.filter(x => x.type === 'IMPORT').length ===
      Object.keys(lots).length && beforeWaste.ledger.every(x =>
        x.actorId === adminId), 'UNSAFE_CLEANUP: provenance not own ADMIN');
    if (Number(beforeWaste.ingredient.quantity) > 0) {
      const waste = await api('POST', '/api/ingredients/' + ingredientId + '/waste', {
        quantity: Number(beforeWaste.ingredient.quantity),
        unit: 'ml', wasteReason: 'DAMAGED',
        note: 'RUNID-owned PER10 fixture compensation only ' + runId
      });
      checkHttp(waste, 200, 'waste owned inventory');
      report.cleanup.ownedStockCompensatedByAPI = true;
    }
    const inactive = await api('PATCH', '/api/ingredients/' + ingredientId, {
      isActive: false
    });
    checkHttp(inactive, 200, 'deactivate owned ingredient');
    const after = await snapshot();
    need(after.ingredient.quantity === '0' && after.ingredient.reserved === '0' &&
      after.ingredient.isActive === false,
    'UNSAFE_CLEANUP: stock not zero or ingredient still active');
    report.cleanup.ingredientDeactivatedByAPI = true;
    report.cleanup.immutableLedgerRetained = after.ledger.map(x => x.type);
    report.snapshots.afterCleanup = after;
  } catch (error) {
    report.cleanup.businessError = String(error?.message ?? error).slice(0, 480);
    report.verdict = 'PARTIAL_CLEANUP';
    process.exitCode = 2;
  }
}
function stopProxy() {
  if (!ownsProxy) return;
  try {
    if (inspectOwnProxy()) {
      docker(['stop', '--time', '2', proxyName], 15000);
      report.preflight.proxy.removed = true;
    } else report.blockers.push('PROXY_OWNERSHIP_CHANGED_REFUSING_STOP');
  } catch (error) {
    report.blockers.push('OWN_PROXY_STOP_FAILED: ' + String(error.message).slice(0, 250));
  }
  ownsProxy = false;
}

async function main() {
  try {
    await createProxy();
    process.env.NODE_ENV = 'test';
    process.env.AGENT_INTERNAL_TOKEN = randomBytes(40).toString('base64url');
    process.env.AGENT_GRAPH_READONLY = 'YES';
    process.env.AGENT_GRAPH_PG_READONLY = 'YES';
    process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
    process.env.AGENT_GRAPH_AI18_JOINT_READ = 'NO';
    process.env.AGENT_GRAPH_AI18_REVIEW = 'NO';
    process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = checkpointKey;
    process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
    process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
    process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
    await preflight();
    await startHttp();
    need(report.preflight.businessWritesAllowed &&
      report.preflight.listeners.ownedLoopback &&
      report.preflight.proxy.verifiedOwned &&
      !ingredientId && !productId && !orderId,
    'BLOCKED_ENVIRONMENT: ownership proof failed before writes');
    report.verdict = 'RUNNING'; save();
    await createFixture();
    await baselineScan();
    await qualityDrift();
    report.verdict = 'PASS';
  } catch (error) {
    report.verdict = ingredientId ? 'PARTIAL' : 'BLOCKED_ENVIRONMENT';
    report.blockers.push(String(error?.stack || error).slice(0, 1250));
    process.exitCode = 2;
  } finally {
    await cleanup();
    try { await close(apiServer); await close(agentServer); }
    catch (error) { report.blockers.push('OWN_SERVER_CLOSE_FAILED: ' + String(error.message).slice(0, 200)); }
    if (db) {
      try {
        const found = await db.systemSetting.findUnique({ where: { key: checkpointKey } });
        if (found) await db.systemSetting.deleteMany({ where: { key: checkpointKey } });
        report.cleanup.ownCheckpointRemoved = !(await db.systemSetting.findUnique({
          where: { key: checkpointKey } }));
      } catch (error) { report.cleanup.ownCheckpointError = String(error.message).slice(0, 250); }
      try { await db.$disconnect(); } catch {}
    }
    stopProxy();
    report.completedAt = new Date().toISOString();
    report.summary = { baseline: report.baseline.verdict ?? 'NOT_PROVEN',
      drift: report.drift.verdict ?? 'NOT_PROVEN',
      cleanOrder, cleanupSafe: Boolean(report.cleanup.ingredientDeactivatedByAPI &&
        report.cleanup.productDeactivatedByAPI && report.cleanup.reservationReleased &&
        report.preflight.proxy?.removed && report.cleanup.ownCheckpointRemoved),
      noDirectBusinessSQLWrites: true };
    if (report.verdict === 'PASS' && !report.summary.cleanupSafe) {
      report.verdict = 'PARTIAL_CLEANUP';
      process.exitCode = 2;
    }
    save();
    console.log(json({ runId, reportFile, verdict: report.verdict,
      summary: report.summary, blockers: report.blockers, cleanup: report.cleanup }));
  }
}
main().catch(error => {
  console.error('PER10_FATAL', String(error?.message ?? error).slice(0, 300));
  process.exitCode = 2;
});
