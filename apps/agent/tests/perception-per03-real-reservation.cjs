'use strict';
/**
 * Opt-in PER03 genuine business scenario:
 * 10000 ml physical = two 5000 ml receipt lots, 5000 eligible (one
 * quarantined), 1000 legitimately RESERVED via CASH UNPAID order/recipe,
 * 4000 available. Check Backend HTTP, real LangGraph HELD policy (not a
 * purchase), immutable PG movement ledger, and API-only ownership cleanup.
 * No existing production/test code edited and no SQL business writes.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per03-' + randomUUID();
const ingredientSku = 'PER03-ING-' + runId.slice(-10).toUpperCase();
const productSku = 'PER03-PRD-' + runId.slice(-10).toUpperCase();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception';
const reportFile = reportRoot + '/' + runId + '-real-reservation.json';
const output = { runId, checkpointKey, ingredientSku, productSku,
    startedAt: new Date().toISOString(), status: 'NOT_RUN', api: [],
    actors: {}, fixture: {}, stage: {}, checks: {}, snapshots: {},
    backendRisk: null, graph: null, audit: null, cleanup: {}, proxy: {} };
const save = () => {
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(output, (_k, v) =>
        typeof v === 'bigint' ? v.toString() : v, 2));
};
const docker = (args, timeout = 20000) =>
    execFileSync('docker', args, { encoding: 'utf8', timeout, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => !server ? Promise.resolve() : new Promise(resolve => {
    server.close(() => resolve()); server.closeAllConnections?.();
});
async function freePort() {
    const s = net.createServer(), port = await listen(s); await close(s); return port;
}
async function ready(port) {
    for (let i = 0; i < 35; i++) {
        try {
            await new Promise((resolve, reject) => {
                const socket = net.connect(port, '127.0.0.1');
                socket.once('connect', () => { socket.end(); resolve(); });
                socket.once('error', reject);
                socket.setTimeout(600, () => socket.destroy(Error('PG_PROXY_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 180)); }
    }
    return false;
}
function runtime() {
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    return require('@cafe-project/database');
}
async function state(db, ingredientId) {
    const [ing, movements] = await Promise.all([
        db.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
            select: { id: true, sku: true, isActive: true, deletedAt: true,
                baseUnit: true, quantity: true, reserved: true,
                minThreshold: true, rowVersion: true, movementCursor: true,
                batches: { select: { id: true, batchCode: true, quantityRemaining: true,
                    qualityStatus: true, expirationDate: true } } } }),
        db.inventoryTransaction.findMany({ where: { ingredientId },
            select: { id: true, type: true, quantity: true, batchId: true,
                orderItemId: true, referenceType: true, referenceId: true,
                createdAt: true, performedBy: true }, orderBy: { createdAt: 'asc' } })
    ]);
    return {
        ingredient: {
            id: ing.id, sku: ing.sku, active: ing.isActive,
            deletedAt: ing.deletedAt?.toISOString() ?? null,
            unit: ing.baseUnit, physical: ing.quantity.toString(),
            reserved: ing.reserved.toString(), minThreshold: ing.minThreshold.toString(),
            rowVersion: ing.rowVersion, movementCursor: ing.movementCursor.toString(),
            batches: ing.batches.map(b => ({
                id: b.id, code: b.batchCode, quantity: b.quantityRemaining.toString(),
                status: b.qualityStatus, expirationDate: b.expirationDate?.toISOString() ?? null
            })).sort((a, b) => a.id.localeCompare(b.id))
        },
        movements: movements.map(t => ({
            id: t.id, type: t.type, quantity: t.quantity.toString(),
            batchId: t.batchId, orderItemId: t.orderItemId,
            referenceType: t.referenceType, referenceId: t.referenceId,
            createdAt: t.createdAt.toISOString(), performedBy: t.performedBy
        }))
    };
}
async function main() {
    let db, verifiedDb = false, proxyStarted = false, agentServer, apiServer;
    let base, token, actorId, ingredientId, productId, orderId, categoryId;
    let ingredientCreated = false, productCreated = false, orderCancelled = false;
    const proxyName = 'cafe-per03-pg-owned-' + randomUUID().slice(0, 8);
    const batchIds = [];
    let api;
    try {
        if (process.env.PER03_REAL_RESERVATION_CONFIRMED !== 'YES')
            throw Error('BLOCKED_ENVIRONMENT: opt-in PER03_REAL_RESERVATION_CONFIRMED=YES required');
        const url = new URL(process.env.DATABASE_URL ?? '');
        if (url.pathname !== '/cafedb') throw Error('BLOCKED_ENVIRONMENT: only cafedb allowed');
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
            'true', 'BLOCKED_ENVIRONMENT: no running cafe_postgres');
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const nets = JSON.parse(docker(['inspect', 'cafe_postgres',
            '--format', '{{json .NetworkSettings.Networks}}']));
        const address = nets.bridge?.IPAddress;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address ?? ''))
            throw Error('BLOCKED_ENVIRONMENT: cannot locate PostgreSQL bridge');
        const port = await freePort(), innerPort = 25000 + Math.floor(Math.random() * 20000);
        output.proxy.pg = { name: proxyName, hostPort: port, innerPort, removed: false };
        const tcp = [
            'const net=require("node:net");',
            'net.createServer(c=>{const r=net.connect(5432,process.env.PER03_PG_IP);',
            'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
            'c.pipe(r);r.pipe(c);}).listen(Number(process.env.PER03_INNER_PORT),"0.0.0.0");'
        ].join('');
        docker(['run', '--rm', '-d', '--name', proxyName,
            '--label', 'perception.owner=' + runId,
            '--network', 'bridge', '-p', '127.0.0.1:' + port + ':' + innerPort,
            '-e', 'PER03_PG_IP=' + address, '-e', 'PER03_INNER_PORT=' + innerPort,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', tcp], 30000);
        proxyStarted = true;
        if (!await ready(port)) throw Error('BLOCKED_ENVIRONMENT: isolated PG proxy not reachable');
        url.hostname = '127.0.0.1'; url.port = String(port);
        process.env.DATABASE_URL = url.toString();
        process.env.NODE_ENV = 'test';
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_GRAPH_AI18_REVIEW = 'NO';
        process.env.AGENT_GRAPH_AI18_JOINT_READ = 'NO';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = checkpointKey;
        process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        db = runtime().prisma;
        let dbName;
        for (let attempt = 0; attempt < 12; attempt++) {
            try {
                dbName = (await db.$queryRaw`SELECT current_database() AS name`)[0].name;
                break;
            } catch (e) {
                if (attempt === 11) throw Error('BLOCKED_ENVIRONMENT: PG proxy SQL unavailable ' +
                    String(e?.code ?? e.message).slice(0, 180));
                await new Promise(resolve => setTimeout(resolve, 250));
            }
        }
        assert.equal(dbName, 'cafedb');
        const role = decodeURIComponent(url.username);
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(role)) throw Error('BLOCKED_ENVIRONMENT: invalid DB role');
        const hostCluster = docker(['exec', 'cafe_postgres', 'psql', '-U', role,
            '-d', 'cafedb', '-At', '-c', 'SELECT system_identifier FROM pg_control_system()'], 12000);
        const [proxied] = await db.$queryRawUnsafe(
            'SELECT system_identifier::text AS id FROM pg_control_system()');
        if (!/^\d{15,22}$/.test(hostCluster) || proxied?.id !== hostCluster)
            throw Error('BLOCKED_ENVIRONMENT: PG cluster identity mismatch');
        verifiedDb = true;
        assert.equal(await db.systemSetting.findUnique({ where: { key: checkpointKey } }), null);
        assert.equal(await db.ingredient.findUnique({ where: { sku: ingredientSku } }), null);
        assert.equal(await db.product.findFirst({ where: { sku: productSku } }), null);
        const { agentRepository } = require('../src/repositories/agent.repository.ts');
        if (['false', '0', 'no', 'off'].includes(String(await agentRepository.getSettingValue('ai.enabled')).toLowerCase()))
            throw Error('BLOCKED_ENVIRONMENT: ai.enabled=false');
        const actor = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true },
            select: { id: true, email: true, role: true, isActive: true } });
        const category = await db.category.findFirst({ select: { id: true } });
        if (!actor || !category) throw Error('BLOCKED_ENVIRONMENT: ADMIN or category missing');
        actorId = actor.id; categoryId = category.id;
        output.actors.verifiedActiveAdmin = true;
        output.actors.existingCategoryOnlyRead = true;
        const express = require('express'), jwtLib = require('jsonwebtoken');
        const { handleRequest } = require('../src/server.ts');
        agentServer = http.createServer((req, res) =>
            handleRequest(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500);
                res.end();
            }));
        process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + await listen(agentServer);
        const app = express();
        app.use(express.json());
        app.set('json replacer', (_k, value) => typeof value === 'bigint' ? value.toString() : value);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use('/api/ingredients',
            require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use('/api/products', require('../../api/src/modules/product/product.route').default);
        app.use('/api/products',
            require('../../api/src/modules/recipe/recipe.route').productRecipeRoutes);
        app.use('/api/orders', require('../../api/src/modules/order/order.route').default);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        base = 'http://127.0.0.1:' + await listen(apiServer);
        process.env.AGENT_BACKEND_READ_BASE_URL = base;
        token = jwtLib.sign(actor, process.env.JWT_SECRET, { expiresIn: '20m' });
        api = async (method, path, body, timeout = 45000) => {
            const start = new Date().toISOString();
            const response = await fetch(base + path, {
                method, headers: { authorization: 'Bearer ' + token,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(timeout)
            });
            const payload = await response.json();
            output.api.push({ method, path, status: response.status,
                startedAt: start, completedAt: new Date().toISOString() });
            save();
            return { status: response.status, data: payload?.data, payload };
        };
        const ing = await api('POST', '/api/ingredients', {
            sku: ingredientSku, name: 'PER03 exact lot reservation ' + runId,
            baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: 4500,
            expiryClassification: 'PERISHABLE', isActive: true
        });
        assert.equal(ing.status, 201, JSON.stringify(ing.payload).slice(0, 650));
        ingredientId = ing.data?.id;
        assert.ok(ingredientId);
        ingredientCreated = true;
        output.fixture.ingredientId = ingredientId;
        output.snapshots.before = await state(db, ingredientId);
        assert.equal(output.snapshots.before.ingredient.physical, '0');
        for (let index = 0; index < 2; index++) {
            const r = await api('POST', '/api/ingredients/' + ingredientId + '/import', {
                requestId: randomUUID(), quantity: 5000, unit: 'ml', unitCost: 1,
                expirationDate: new Date(Date.now() + (180 + index * 40) * 86400000).toISOString(),
                batchCode: 'PER03-' + index + '-' + runId.slice(-8),
                note: 'PER03 owned 5000ml lot #' + index
            });
            assert.equal(r.status, 200, JSON.stringify(r.payload).slice(0, 650));
            assert.equal(r.data?.replayed, false);
            assert.ok(r.data?.batch?.id);
            batchIds.push(r.data.batch.id);
        }
        output.fixture.importedBatches = batchIds;
        output.snapshots.imported = await state(db, ingredientId);
        assert.equal(output.snapshots.imported.ingredient.physical, '10000');
        assert.equal(output.snapshots.imported.ingredient.batches.length, 2);
        const quarantine = await api('POST',
            '/api/ingredients/' + ingredientId + '/batches/' + batchIds[1] + '/quarantine',
            { requestId: randomUUID(), reason: 'PER03 owned 5000ml quality hold' });
        assert.equal(quarantine.status, 200, JSON.stringify(quarantine.payload).slice(0, 750));
        output.snapshots.quarantined = await state(db, ingredientId);
        const good = output.snapshots.quarantined.ingredient.batches.find(b => b.id === batchIds[0]);
        const bad = output.snapshots.quarantined.ingredient.batches.find(b => b.id === batchIds[1]);
        assert.equal(good.status, 'AVAILABLE');
        assert.equal(good.quantity, '5000');
        assert.equal(bad.status, 'QUARANTINED');
        assert.equal(bad.quantity, '5000');
        const product = await api('POST', '/api/products', {
            sku: productSku, name: 'PER03 isolated sale item ' + runId,
            price: 10000, categoryId, isActive: false, requiresRecipe: true
        });
        assert.equal(product.status, 201, JSON.stringify(product.payload).slice(0, 750));
        productId = product.data?.product?.id;
        assert.ok(productId);
        productCreated = true;
        output.fixture.productId = productId;
        const recipe = await api('POST', '/api/products/' + productId + '/recipes', {
            ingredients: [{ ingredientId, quantity: 1000, unit: 'ml' }],
            yieldQuantity: 1, activate: true
        });
        assert.equal(recipe.status, 201, JSON.stringify(recipe.payload).slice(0, 750));
        output.fixture.recipeId = recipe.data?.id;
        const productCurrent = await api('GET', '/api/products/' + productId);
        assert.equal(productCurrent.status, 200);
        const activated = await api('PUT', '/api/products/' + productId, {
            expectedUpdatedAt: productCurrent.data.product.updatedAt, isActive: true
        });
        assert.equal(activated.status, 200, JSON.stringify(activated.payload).slice(0, 750));
        const order = await api('POST', '/api/orders', {
            requestId: 'PER03-' + runId,
            items: [{ productId, quantity: 1, toppings: [] }],
            paymentMethod: 'CASH',
            note: 'Unpaid reservation for PER03 exact eligible amount'
        });
        assert.equal(order.status, 201, JSON.stringify(order.payload).slice(0, 850));
        orderId = order.data?.order?.id;
        assert.ok(orderId);
        output.fixture.orderId = orderId;
        output.snapshots.reserved = await state(db, ingredientId);
        const ingState = output.snapshots.reserved.ingredient;
        assert.equal(ingState.physical, '10000');
        assert.equal(ingState.reserved, '1000');
        const eligible = ingState.batches.filter(b => b.status === 'AVAILABLE' &&
            b.expirationDate && Date.parse(b.expirationDate) > Date.now())
            .reduce((sum, b) => sum + Number(b.quantity), 0);
        assert.equal(eligible, 5000);
        assert.equal(eligible - Number(ingState.reserved), 4000);
        const reservations = output.snapshots.reserved.movements.filter(x =>
            x.type === 'RESERVE' && x.referenceType === 'Order' && x.referenceId === orderId);
        assert.equal(reservations.length, 1);
        assert.equal(reservations[0].quantity, '1000');
        assert.equal(reservations[0].performedBy, actorId);
        output.stage.contract = {
            physical: ingState.physical, eligible: String(eligible),
            reserved: ingState.reserved, available: String(eligible - Number(ingState.reserved)),
            excludedQualityHold: bad.quantity, rowVersion: ingState.rowVersion,
            movementCursor: ingState.movementCursor, reserveMovementId: reservations[0].id
        };
        const risk = await api('GET', '/api/agent/demand-risk/' + ingredientId);
        assert.equal(risk.status, 200, JSON.stringify(risk.payload).slice(0, 850));
        assert.equal(risk.data.availableBase, 4000);
        assert.equal(risk.data.reservedBase, 1000);
        assert.equal(risk.data.rowVersion, ingState.rowVersion);
        assert.equal(String(risk.data.movementCursor), ingState.movementCursor);
        assert.ok(risk.data.codes.includes('NON_AVAILABLE_LOT_PRESENT'));
        assert.equal(risk.data.writesPerformed, false);
        assert.equal(risk.data.purchasingDecision, 'HOLD_FOR_AUTHORIZED_REVIEW');
        output.backendRisk = { httpStatus: risk.status, at: new Date().toISOString(),
            rowVersion: risk.data.rowVersion, movementCursor: risk.data.movementCursor,
            availableBase: risk.data.availableBase, reservedBase: risk.data.reservedBase,
            codes: risk.data.codes, purchasingDecision: risk.data.purchasingDecision,
            writesPerformed: risk.data.writesPerformed };
        let scan;
        for (let attempt = 0; attempt < 5; attempt++) {
            const r = await api('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [ingredientId],
                triggerType: 'PER03_EXACT_REAL_' + runId + '_' + attempt
            });
            assert.equal(r.status, 200);
            if (r.data?.sessionStatus) { scan = r; break; }
            await new Promise(resolve => setTimeout(resolve, 550));
        }
        if (!scan) throw Error('BLOCKED_ENVIRONMENT: own explicit Agent scan unavailable');
        assert.equal(scan.data.sessionStatus, 'GRAPH_READONLY_HELD');
        assert.deepEqual(scan.data.createdPurchaseRequests, []);
        assert.deepEqual(scan.data.createdProposals, []);
        assert.equal(scan.data.graph?.source, 'LANGGRAPH_STATEGRAPH');
        assert.equal(scan.data.graph?.checkpointDurable, true);
        const trace = scan.data.graph.trace;
        assert.ok(trace.some(e => e.node === 'perception_collection' &&
            e.status === 'LOT_AWARE_READ_VERIFIED'));
        assert.ok(trace.some(e => e.node === 'backend_demand_risk' &&
            e.status === 'POLICY_HOLD'));
        assert.equal(trace.some(e => ['planner', 'tool_registry', 'backend_execution'].includes(e.node)), false);
        const pgCheckpoint = await db.systemSetting.findUniqueOrThrow({
            where: { key: checkpointKey }, select: { value: true } });
        const envelope = JSON.parse(pgCheckpoint.value);
        const checkpointRun = envelope.state.graphRuns[scan.data.graph.id];
        assert.equal(checkpointRun.status, 'HELD_POLICY');
        assert.deepEqual(checkpointRun.trace, trace);
        assert.deepEqual(envelope.state.approvals, {});
        const independent = await db.agentLog.findFirst({ where: {
            reference_type: 'AgentGraphReadOnly', reference_id: scan.data.graph.id
        }, orderBy: { triggered_at: 'desc' } });
        assert.ok(independent);
        const audit = JSON.parse(independent.output);
        assert.deepEqual(audit.trace, trace);
        const perception = audit.perception?.find(x => x.ingredientId === ingredientId);
        assert.ok(perception, 'Perception context persisted in independent AgentLog');
        assert.equal(perception.physicalQuantity, '10000');
        assert.equal(perception.eligibleQuantity, '5000');
        assert.equal(perception.reservedQuantity, '1000');
        assert.equal(perception.availableQuantity, '4000');
        assert.equal(perception.excludedQuantityByReason.qualityHold, '5000');
        output.graph = { graphId: scan.data.graph.id, sessionStatus: scan.data.sessionStatus,
            checkpointDurable: true, trace, classifications: scan.data.graph.classifications };
        output.audit = { id: independent.id, action: independent.action,
            triggeredAt: independent.triggered_at.toISOString(),
            checkpointDigest: envelope.digest, perception, reason: audit.reason ?? null };
        output.snapshots.afterScan = await state(db, ingredientId);
        assert.deepEqual(output.snapshots.afterScan, output.snapshots.reserved,
            'Read-only Graph must not modify owned reservation/lot/ledger');
        output.checks.ownPrItems = await db.purchaseRequestItem.count({ where: { ingredientId } });
        output.checks.ownPoItems = await db.purchaseOrderItem.count({ where: { ingredientId } });
        assert.equal(output.checks.ownPrItems, 0);
        assert.equal(output.checks.ownPoItems, 0);
        output.status = 'PER03_BACKEND_PASS_REAL_10000_5000_1000_4000';
    } catch (error) {
        output.status = String(error?.message ?? error).startsWith('BLOCKED_ENVIRONMENT') ?
            'BLOCKED_ENVIRONMENT' : 'FAILED';
        output.error = String(error?.message ?? error)
            .replace(/(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1650);
        process.exitCode = 1;
    } finally {
        if (api && db) {
            try {
                // Order must be cancelled FIRST, never paid or prepared.
                if (orderId) {
                    const existing = await db.order.findUniqueOrThrow({ where: { id: orderId },
                        select: { id: true, status: true, paymentStatus: true } });
                    if (existing.paymentStatus === 'PAID')
                        throw Error('OWNERSHIP_UNSAFE: PAID order, refuse automatic cancellation');
                    if (existing.status !== 'CANCELLED') {
                        const cancelled = await api('PATCH',
                            '/api/orders/' + orderId + '/status', { status: 'CANCELLED' });
                        assert.equal(cancelled.status, 200);
                        orderCancelled = true;
                    }
                    output.cleanup.ownedOrderCancelled = orderCancelled || existing.status === 'CANCELLED';
                }
                if (ingredientCreated && ingredientId) {
                    const owned = await db.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
                        select: { id: true, sku: true, quantity: true,
                            reserved: true, isActive: true } });
                    assert.equal(owned.sku, ingredientSku, 'OWNERSHIP_CHANGED: no fixture cleanup');
                    assert.equal(owned.reserved.toString(), '0', 'Own order reservation must release first');
                }
                if (productCreated && productId) {
                    const p = await db.product.findUniqueOrThrow({ where: { id: productId },
                        select: { sku: true, isActive: true } });
                    assert.equal(p.sku, productSku);
                    const disabled = await api('PATCH',
                        '/api/products/' + productId + '/schedule-delete');
                    assert.equal(disabled.status, 200);
                    output.cleanup.ownedProductDeactivatedByAPI = true;
                }
                if (ingredientCreated && ingredientId) {
                    const row = await db.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
                        select: { sku: true, quantity: true, reserved: true, isActive: true } });
                    assert.equal(row.sku, ingredientSku);
                    assert.equal(row.reserved.toString(), '0');
                    if (row.quantity.greaterThan(0)) {
                        const waste = await api('POST', '/api/ingredients/' + ingredientId + '/waste', {
                            quantity: Number(row.quantity), unit: 'ml',
                            wasteReason: 'DAMAGED',
                            note: 'PER03 run-owned lot compensation ' + runId
                        });
                        assert.equal(waste.status, 200, JSON.stringify(waste.payload).slice(0, 800));
                        output.cleanup.stockCompensatedByAPI = true;
                    }
                    const updated = await api('PATCH',
                        '/api/ingredients/' + ingredientId, { isActive: false });
                    assert.equal(updated.status, 200);
                    output.cleanup.ownedIngredientDeactivatedByAPI = true;
                    output.snapshots.afterCleanup = await state(db, ingredientId);
                    assert.equal(output.snapshots.afterCleanup.ingredient.physical, '0');
                    assert.equal(output.snapshots.afterCleanup.ingredient.reserved, '0');
                    assert.equal(output.snapshots.afterCleanup.ingredient.active, false);
                    output.cleanup.immutableMovementsRetained =
                        output.snapshots.afterCleanup.movements.map(e => e.type);
                }
            } catch (error) {
                output.cleanup.businessError = String(error?.message ?? error).slice(0, 850);
                process.exitCode = 1;
                if (output.status.startsWith('PER03_BACKEND_PASS')) output.status = 'FAILED_CLEANUP';
            }
        }
        await close(apiServer); await close(agentServer);
        if (db && verifiedDb) {
            try {
                await db.systemSetting.deleteMany({ where: { key: checkpointKey } });
                output.cleanup.ownCheckpointRemoved =
                    !(await db.systemSetting.findUnique({ where: { key: checkpointKey } }));
            } catch (error) {
                output.cleanup.checkpointError = String(error.message).slice(0, 350);
                process.exitCode = 1;
                if (output.status.startsWith('PER03_BACKEND_PASS')) output.status = 'FAILED_CLEANUP';
            }
        }
        if (db) try { await db.$disconnect(); } catch {}
        if (proxyStarted) {
            try {
                docker(['stop', '--time', '2', proxyName], 15000);
                output.proxy.pg.removed = true;
            } catch (error) {
                output.proxy.pg.cleanupError = String(error?.message ?? error).slice(0, 220);
                process.exitCode = 1;
                if (output.status.startsWith('PER03_BACKEND_PASS')) output.status = 'FAILED_CLEANUP';
            }
        }
        output.completedAt = new Date().toISOString(); save();
        console.log(JSON.stringify({ runId, status: output.status, reportFile,
            ingredientId, productId, orderId, contract: output.stage.contract,
            GraphStatus: output.graph?.sessionStatus, cleanup: output.cleanup, error: output.error }));
    }
}
main().catch(error => { console.error('PER03_FATAL', String(error?.message ?? error));
    process.exitCode = 1; });
