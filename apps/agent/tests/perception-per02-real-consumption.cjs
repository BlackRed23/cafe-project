'use strict';
/**
 * PER-02: actual ADMIN JWT public API → legal InternalUsage CONSUME ledger →
 * Backend RepeatableRead demand-risk → existing AgentWorkflow/StateGraph →
 * ToolRegistry + durable run-scoped PostgreSQL checkpoint + AgentLog.
 * All business changes use run-owned ingredient through authenticated APIs;
 * no raw SQL writes. Immutable IMPORT/CONSUME/WASTE ledgers are retained.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per02-' + randomUUID();
const sku = 'PER02-' + runId.slice(-12).toUpperCase();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception';
const reportFile = reportRoot + '/' + runId + '-real-consumption.json';
const output = { runId, sku, checkpointKey, at: new Date().toISOString(),
    status: 'NOT_RUN', scope: 'OWNED_API_HTTP_PG_REAL_CONSUMPTION',
    api: [], checkpoints: {}, counts: {}, consumption: [], risk: null,
    graph: null, audit: null, snapshots: {}, cleanup: {}, proxy: {} };
const save = () => {
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(output, (_k, v) =>
        typeof v === 'bigint' ? v.toString() : v, 2));
};
const docker = (args, timeout = 20000) => execFileSync('docker', args,
    { encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => !server ? Promise.resolve() : new Promise(resolve => {
    server.close(() => resolve());
    server.closeAllConnections?.();
});
const openPort = async () => {
    const s = net.createServer(); const port = await listen(s); await close(s); return port;
};
async function ready(port) {
    for (let n = 0; n < 35; n++) {
        try {
            await new Promise((resolve, reject) => {
                const s = net.connect(port, '127.0.0.1');
                s.once('connect', () => { s.end(); resolve(); });
                s.once('error', reject);
                s.setTimeout(600, () => s.destroy(Error('PG_PROXY_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 180)); }
    }
    return false;
}
const runtime = () => {
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    return require('@cafe-project/database');
};
const own = row => row && row.sku === sku && row.id;
async function snapshot(db, id) {
    const [ingredient, ledger] = await Promise.all([
        db.ingredient.findUniqueOrThrow({ where: { id },
            select: { id: true, sku: true, isActive: true, deletedAt: true,
                baseUnit: true, quantity: true, reserved: true,
                rowVersion: true, movementCursor: true,
                batches: { select: { id: true, qualityStatus: true,
                    expirationDate: true, quantityRemaining: true } } } }),
        db.inventoryTransaction.findMany({ where: { ingredientId: id },
            select: { id: true, type: true, quantity: true, batchId: true,
                referenceType: true, referenceId: true, performedBy: true,
                createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    ]);
    return {
        ingredient: { id: ingredient.id, sku: ingredient.sku,
            active: ingredient.isActive, deletedAt: ingredient.deletedAt?.toISOString() ?? null,
            baseUnit: ingredient.baseUnit, quantity: ingredient.quantity.toString(),
            reserved: ingredient.reserved.toString(), rowVersion: ingredient.rowVersion,
            movementCursor: ingredient.movementCursor.toString(),
            batches: ingredient.batches.map(b => ({
                id: b.id, quantity: b.quantityRemaining.toString(),
                quality: b.qualityStatus, expiry: b.expirationDate?.toISOString() ?? null
            })).sort((a, b) => a.id.localeCompare(b.id)) },
        ledger: ledger.map(t => ({ id: t.id, type: t.type, qty: t.quantity.toString(),
            batchId: t.batchId, ref: t.referenceType, refId: t.referenceId,
            actor: t.performedBy, createdAt: t.createdAt.toISOString() }))
    };
}
async function main() {
    let db, dbVerified = false, proxyStarted = false, agentServer, apiServer, base, jwt, id, actorId, created = false;
    const proxyName = 'cafe-per02-pg-owned-' + randomUUID().slice(0, 8);
    try {
        if (process.env.PER02_REAL_CONSUMPTION_CONFIRMED !== 'YES')
            throw Error('BLOCKED_ENVIRONMENT: explicit PER02_REAL_CONSUMPTION_CONFIRMED=YES required');
        const url = new URL(process.env.DATABASE_URL ?? '');
        if (url.pathname !== '/cafedb')
            throw Error('BLOCKED_ENVIRONMENT: only existing cafedb allowed');
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
            'true', 'BLOCKED_ENVIRONMENT: PostgreSQL container unavailable');
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const networks = JSON.parse(docker(['inspect', 'cafe_postgres',
            '--format', '{{json .NetworkSettings.Networks}}']));
        const pgIp = networks.bridge?.IPAddress;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pgIp ?? ''))
            throw Error('BLOCKED_ENVIRONMENT: no Docker bridge');
        const port = await openPort();
        const innerPort = 25000 + Math.floor(Math.random() * 20000);
        output.proxy.pg = { name: proxyName, hostPort: port, innerPort, removed: false };
        const tcp = [
            'const net=require("node:net");',
            'net.createServer(c=>{const r=net.connect(5432,process.env.PER02_PG_IP);',
            'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
            'c.pipe(r);r.pipe(c);}).listen(Number(process.env.PER02_INNER_PORT),"0.0.0.0");'
        ].join('');
        docker(['run', '--rm', '-d', '--name', proxyName, '--network', 'bridge',
            '--label', 'perception.owner=' + runId,
            '-p', '127.0.0.1:' + port + ':' + innerPort,
            '-e', 'PER02_PG_IP=' + pgIp,
            '-e', 'PER02_INNER_PORT=' + innerPort, '--entrypoint', 'node',
            'cafe-agent:local', '-e', tcp], 30000);
        proxyStarted = true;
        if (!await ready(port)) throw Error('BLOCKED_ENVIRONMENT: owned PG proxy not ready');
        url.hostname = '127.0.0.1'; url.port = String(port);
        process.env.DATABASE_URL = url.toString();
        process.env.NODE_ENV = 'test';
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_GRAPH_AI18_REVIEW = 'NO';
        process.env.AGENT_GRAPH_AI18_JOINT_READ = 'NO';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = checkpointKey;
        process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        db = runtime().prisma;
        let verifiedIdentity;
        for (let attempt = 0; attempt < 12; attempt++) {
            try {
                verifiedIdentity = (await db.$queryRaw`SELECT current_database() AS name`)[0].name;
                break;
            } catch (error) {
                if (attempt === 11) {
                    throw Error('BLOCKED_ENVIRONMENT: owned PostgreSQL TCP proxy does not support real query: ' +
                        String(error?.code ?? error?.message ?? error).slice(0, 200));
                }
                await new Promise(resolve => setTimeout(resolve, 250));
            }
        }
        assert.equal(verifiedIdentity, 'cafedb');
        const dbRole = decodeURIComponent(url.username);
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(dbRole))
            throw Error('BLOCKED_ENVIRONMENT: invalid configured PostgreSQL user');
        const hostCluster = docker(['exec', 'cafe_postgres', 'psql',
            '-U', dbRole, '-d', 'cafedb', '-At', '-c',
            'SELECT system_identifier FROM pg_control_system()'], 12000);
        const [proxiedCluster] = await db.$queryRawUnsafe(
            'SELECT system_identifier::text AS id FROM pg_control_system()');
        if (!/^\d{15,22}$/.test(hostCluster) || proxiedCluster?.id !== hostCluster)
            throw Error('BLOCKED_ENVIRONMENT: PostgreSQL proxy cluster identity mismatch');
        output.checkpoints.postgresClusterIdentityMatched = true;
        dbVerified = true;
        assert.equal(await db.systemSetting.findUnique({ where: { key: checkpointKey } }), null);
        assert.equal(await db.ingredient.findUnique({ where: { sku } }), null);
        const { agentRepository } = require('../src/repositories/agent.repository.ts');
        if (['false', '0', 'no', 'off'].includes(String(await agentRepository.getSettingValue('ai.enabled')).toLowerCase()))
            throw Error('BLOCKED_ENVIRONMENT: ai.enabled=false');
        const actor = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true },
            select: { id: true, email: true, role: true, isActive: true } });
        if (!actor) throw Error('BLOCKED_ENVIRONMENT: no ACTIVE_ADMIN');
        actorId = actor.id;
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
        app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use('/api/ingredients',
            require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        base = 'http://127.0.0.1:' + await listen(apiServer);
        process.env.AGENT_BACKEND_READ_BASE_URL = base;
        jwt = jwtLib.sign(actor, process.env.JWT_SECRET, { expiresIn: '20m' });
        const api = async (method, path, body) => {
            const startedAt = new Date().toISOString();
            const response = await fetch(base + path, { method, headers: {
                authorization: 'Bearer ' + jwt,
                ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(45000) });
            const payload = await response.json();
            const recorded = { method, path, httpStatus: response.status,
                startedAt, completedAt: new Date().toISOString() };
            output.api.push(recorded);
            save();
            return { status: response.status, payload, recorded };
        };
        const createdResponse = await api('POST', '/api/ingredients', {
            sku, name: 'PER02 isolated consumption ' + runId,
            baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: 10,
            expiryClassification: 'PERISHABLE', isActive: true
        });
        assert.equal(createdResponse.status, 201, JSON.stringify(createdResponse.payload).slice(0, 700));
        id = createdResponse.payload?.data?.id;
        assert.ok(id);
        created = true;
        output.snapshots.created = await snapshot(db, id);
        assert.equal(output.snapshots.created.ingredient.quantity, '0');
        const importId = randomUUID();
        const imported = await api('POST', '/api/ingredients/' + id + '/import', {
            requestId: importId, quantity: 100, unit: 'ml', unitCost: 1,
            expirationDate: new Date(Date.now() + 180 * 86400000).toISOString(),
            batchCode: 'PER02-' + runId.slice(-9), note: 'PER02 run-owned physical receipt'
        });
        assert.equal(imported.status, 200, JSON.stringify(imported.payload).slice(0, 700));
        assert.equal(imported.payload.data.replayed, false);
        output.snapshots.imported = await snapshot(db, id);
        assert.equal(output.snapshots.imported.ingredient.quantity, '100');
        const usage = [{ quantity: 10, purpose: 'PER02 valid usage A' },
            { quantity: 20, purpose: 'PER02 valid usage B' },
            { quantity: 5, purpose: 'PER02 valid usage C' }];
        const usageIds = new Set();
        for (const item of usage) {
            const requestId = randomUUID();
            usageIds.add(requestId);
            const r = await api('POST', '/api/ingredients/' + id + '/internal-use', {
                requestId, quantity: item.quantity, unit: 'ml',
                purpose: item.purpose, recipient: 'PER02 run-owned inventory test'
            });
            assert.equal(r.status, 200, JSON.stringify(r.payload).slice(0, 750));
            assert.equal(r.payload?.data?.replayed, false);
            output.consumption.push({ requestId, quantity: item.quantity,
                httpStatus: r.status, transactionIds: r.payload.data.transactionIds,
                completedAt: r.recorded.completedAt });
        }
        output.snapshots.afterUsage = await snapshot(db, id);
        assert.equal(output.snapshots.afterUsage.ingredient.quantity, '65');
        assert.equal(output.snapshots.afterUsage.ingredient.reserved, '0');
        const consumption = output.snapshots.afterUsage.ledger.filter(t =>
            t.type === 'CONSUME' && t.ref === 'InternalUsage' &&
            usageIds.has(t.refId));
        assert.equal(consumption.length, 3, 'Three real immutable CONSUME movements required');
        assert.equal(consumption.reduce((sum, x) => sum + Number(x.qty), 0), -35);
        assert.ok(consumption.every(t => t.actor === actorId && t.batchId));
        output.counts.beforeScan = {
            ownPrItems: await db.purchaseRequestItem.count({ where: { ingredientId: id } }),
            ownPoItems: await db.purchaseOrderItem.count({ where: { ingredientId: id } }),
            ownMoves: output.snapshots.afterUsage.ledger.length,
            allPr: await db.purchaseRequest.count(), allPo: await db.purchaseOrder.count()
        };
        assert.equal(output.counts.beforeScan.ownPrItems, 0);
        assert.equal(output.counts.beforeScan.ownPoItems, 0);
        // True JWT Backend risk before Graph. Same-day observations are
        // explicitly LOW-confidence, never invented historical daily demand.
        const risk = await api('GET', '/api/agent/demand-risk/' + id);
        assert.equal(risk.status, 200, JSON.stringify(risk.payload).slice(0, 800));
        const evidence = risk.payload?.data;
        assert.equal(evidence.ingredientId, id);
        assert.equal(evidence.demand?.evidenceWindowDays, 30);
        assert.equal(evidence.demand?.observedMovements, 3);
        assert.equal(evidence.demand?.confidence, 'LOW');
        assert.ok(evidence.demand.dailyRate > 0);
        assert.equal(evidence.demand.trend, 'UNKNOWN');
        assert.ok(evidence.codes.includes('SPARSE_HISTORY_FALLBACK'));
        assert.equal(evidence.writesPerformed, false);
        assert.equal(evidence.purchasingDecision, 'HOLD_FOR_AUTHORIZED_REVIEW');
        assert.equal(evidence.availableBase, 65);
        output.risk = { checkedAt: risk.recorded.completedAt,
            httpStatus: risk.status, ingredientId: evidence.ingredientId,
            rowVersion: evidence.rowVersion, movementCursor: evidence.movementCursor,
            asOf: evidence.asOf, availableBase: evidence.availableBase,
            demand: evidence.demand, stockoutEstimateDays: evidence.stockoutEstimateDays,
            leadTimeEstimateDays: evidence.leadTimeEstimateDays,
            codes: evidence.codes, purchasingDecision: evidence.purchasingDecision,
            writesPerformed: evidence.writesPerformed };
        // The import's asynchronous own-ingredient scan, if any, must not be
        // mistaken for this explicit acceptance scan.
        let accepted;
        for (let attempt = 0; attempt < 4; attempt++) {
            const r = await api('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [id],
                triggerType: 'PER02_E2E_EXPLICIT_' + runId + '_' + attempt
            });
            assert.equal(r.status, 200);
            if (r.payload?.data?.sessionStatus) { accepted = r; break; }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        if (!accepted) throw Error('BLOCKED_ENVIRONMENT: agent scan busy; could not establish own trace');
        const graph = accepted.payload.data.graph;
        assert.equal(accepted.payload.data.sessionStatus, 'GRAPH_READONLY_VERIFIED');
        assert.ok(graph?.checkpointDurable);
        assert.equal(graph?.source, 'LANGGRAPH_STATEGRAPH');
        assert.deepEqual(accepted.payload.data.createdPurchaseRequests, []);
        assert.deepEqual(accepted.payload.data.createdProposals, []);
        for (const node of ['data_collector', 'perception_collection', 'inventory_analysis',
            'backend_demand_risk', 'tool_registry', 'evaluation', 'audit'])
            assert.ok(graph.trace.some(e => e.node === node), 'Missing Graph node ' + node);
        assert.equal(graph.trace.filter(e => e.node === 'tool_registry' &&
            e.status === 'BACKEND_READ_VALIDATED').length, 2);
        const checkpoint = await db.systemSetting.findUniqueOrThrow({
            where: { key: checkpointKey }, select: { value: true } });
        const envelope = JSON.parse(checkpoint.value);
        const stored = envelope.state.graphRuns[graph.id];
        assert.equal(stored.status, 'SUCCEEDED');
        assert.deepEqual(stored.trace, graph.trace);
        assert.deepEqual(envelope.state.approvals, {});
        const independent = await db.agentLog.findFirst({ where: {
            reference_type: 'AgentGraphReadOnly', reference_id: graph.id
        }, orderBy: { triggered_at: 'desc' } });
        assert.ok(independent);
        const audit = JSON.parse(independent.output);
        assert.deepEqual(audit.trace, graph.trace);
        assert.equal(audit.perception?.[0]?.observedConsumptionMovements, 3);
        assert.equal(audit.perception?.[0]?.forecastConfidence, 'LOW');
        assert.equal(audit.perception?.[0]?.demandWindowDays, 30);
        assert.equal(audit.perception?.[0]?.availableQuantity, '65');
        output.graph = { graphId: graph.id, status: accepted.payload.data.sessionStatus,
            scanSessionId: accepted.payload.data.scanSessionId,
            source: graph.source, checkpointDurable: graph.checkpointDurable,
            trace: graph.trace, classifications: graph.classifications };
        output.audit = { logId: independent.id, action: independent.action,
            triggeredAt: independent.triggered_at.toISOString(),
            graphId: audit.graphId, perception: audit.perception,
            backendReads: audit.registeredBackendReads,
            checkpointDigest: envelope.digest, storedStatus: stored.status };
        output.snapshots.afterScan = await snapshot(db, id);
        assert.deepEqual(output.snapshots.afterScan, output.snapshots.afterUsage,
            'Agent must not mutate consumption business stock');
        assert.equal(await db.purchaseRequestItem.count({ where: { ingredientId: id } }), 0);
        assert.equal(await db.purchaseOrderItem.count({ where: { ingredientId: id } }), 0);
        output.status = 'PER02_BACKEND_PASS_REAL_CONSUMPTION';
    } catch (e) {
        output.status = String(e?.message ?? e).startsWith('BLOCKED_ENVIRONMENT') ?
            'BLOCKED_ENVIRONMENT' : 'FAILED';
        output.error = String(e?.message ?? e)
            .replace(/(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1700);
        process.exitCode = 1;
    } finally {
        if (created && id && base && jwt && db) {
            const req = async (method, path, body) => {
                const r = await fetch(base + path, {
                    method,
                    headers: { authorization: 'Bearer ' + jwt,
                        ...(body ? { 'content-type': 'application/json' } : {}) },
                    ...(body ? { body: JSON.stringify(body) } : {}),
                    signal: AbortSignal.timeout(30000)
                });
                const payload = await r.json();
                output.api.push({ method, path, httpStatus: r.status,
                    cleanup: true, at: new Date().toISOString() });
                return { status: r.status, payload };
            };
            try {
                const row = await db.ingredient.findUniqueOrThrow({ where: { id },
                    select: { id: true, sku: true, quantity: true,
                        reserved: true, isActive: true } });
                assert.ok(own(row), 'OWNERSHIP_CHANGED: refuse to mutate another ingredient');
                assert.equal(row.reserved.toString(), '0');
                assert.equal(await db.purchaseRequestItem.count({ where: { ingredientId: id } }), 0);
                assert.equal(await db.purchaseOrderItem.count({ where: { ingredientId: id } }), 0);
                if (row.quantity.greaterThan(0)) {
                    const waste = await req('POST', '/api/ingredients/' + id + '/waste', {
                        quantity: Number(row.quantity), unit: 'ml',
                        wasteReason: 'DAMAGED', note: 'PER02 run-owned compensation ' + runId
                    });
                    assert.equal(waste.status, 200);
                    output.cleanup.wasteCompensatedByAPI = true;
                }
                const deleted = await req('DELETE', '/api/ingredients/' + id);
                assert.equal(deleted.status, 200);
                output.cleanup.softDeletedByAPI = true;
                output.snapshots.afterCleanup = await snapshot(db, id);
                assert.equal(output.snapshots.afterCleanup.ingredient.active, false);
                assert.equal(output.snapshots.afterCleanup.ingredient.quantity, '0');
                output.cleanup.immutableLedgerRetained =
                    output.snapshots.afterCleanup.ledger.map(e => e.type);
            } catch (error) {
                output.cleanup.businessError = String(error?.message ?? error).slice(0, 900);
                process.exitCode = 1;
                if (output.status === 'PER02_BACKEND_PASS_REAL_CONSUMPTION')
                    output.status = 'FAILED_CLEANUP';
            }
        }
        await close(apiServer); await close(agentServer);
        if (db && dbVerified) {
            try {
                await db.systemSetting.deleteMany({ where: { key: checkpointKey } });
                output.cleanup.ownCheckpointRemoved = !(await db.systemSetting.findUnique({
                    where: { key: checkpointKey } }));
            } catch (e) {
                output.cleanup.checkpointError = String(e.message).slice(0, 500);
                process.exitCode = 1;
            }
        }
        if (db) { try { await db.$disconnect(); } catch {} }
        if (proxyStarted) {
            try { docker(['stop', '--time', '2', proxyName], 15000);
                output.proxy.pg.removed = true;
            } catch (e) {
                output.proxy.pg.cleanupError = String(e.message).slice(0, 250);
                process.exitCode = 1;
            }
        }
        output.completedAt = new Date().toISOString();
        save();
        console.log(JSON.stringify({ runId, reportFile, status: output.status,
            ingredientId: id, observedMovements: output.risk?.demand?.observedMovements,
            graphStatus: output.graph?.status, cleanup: output.cleanup,
            error: output.error }));
    }
}
main().catch(e => { console.error('PER02_FATAL', String(e?.message ?? e));
    process.exitCode = 1; });
