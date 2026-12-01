'use strict';
/**
 * Opt-in PER-09: actual ADMIN JWT POST scan → existing AgentWorkflow/LangGraph.
 * Gate the test process's Prisma ingredient.findMany immediately before
 * perception_collection's read, AFTER the Graph data_collector snapshot.
 * Commit a real POST /api/ingredients/:id/import on this run's own ingredient,
 * verify its PostgreSQL version/cursor + ledger BEFORE releasing the read.
 *
 * Never change production source, worker fixtures, supplier/payment/approval,
 * or another ingredient. Cleanup the run-owned ingredient via business HTTP
 * POST /:id/waste and DELETE /:id; business ledgers stay immutable. Only the
 * run-owned checkpoint SystemSetting key is removed directly via Prisma.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per09-' + randomUUID();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const sku = 'PER09-' + runId.slice(-12).toUpperCase();
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception';
const reportFile = reportRoot + '/' + runId + '-real-drift.json';
const output = {
    runId, checkpointKey, sku, startedAt: new Date().toISOString(), status: 'NOT_RUN',
    evidenceType: 'REAL_ADMIN_JWT_API_TO_AGENT_LANGGRAPH_AND_COMMITTED_BUSINESS_IMPORT',
    ownership: { runOwnedIngredient: true, preexistingIngredientMutation: false,
        noWorker1FixtureTouch: true, directBusinessSQLWrites: false },
    api: [], gate: { status: 'NOT_ARMED', lookupEvents: [] },
    before: null, committed: null, finalGraph: null, afterCleanup: null,
    audit: {}, counts: {}, cleanup: {}, proxy: {}
};
function save() {
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(output, (_key, value) =>
        typeof value === 'bigint' ? value.toString() : value, 2));
}
function timed(value) { return { ...value, at: new Date().toISOString() }; }
function docker(args, timeout = 20000) {
    return execFileSync('docker', args, { encoding: 'utf8', timeout,
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function listen(server) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
}
function close(server) {
    if (!server) return Promise.resolve();
    return new Promise(resolve => {
        server.close(() => resolve());
        server.closeAllConnections?.();
    });
}
async function freePort() {
    const server = net.createServer();
    const port = await listen(server);
    await close(server);
    return port;
}
async function ready(port) {
    for (let i = 0; i < 35; i++) {
        try {
            await new Promise((resolve, reject) => {
                const socket = net.connect(port, '127.0.0.1');
                socket.once('connect', () => { socket.end(); resolve(); });
                socket.once('error', reject);
                socket.setTimeout(600, () => socket.destroy(new Error('PROXY_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 180)); }
    }
    return false;
}
const bounded = (promise, ms, name) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() =>
        reject(new Error('BLOCKED_ENVIRONMENT: ' + name + ' timeout')), ms);
    Promise.resolve(promise).then(value => {
        clearTimeout(timeout); resolve(value);
    }, error => {
        clearTimeout(timeout); reject(error);
    });
});
function loadRuntime() {
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    return require('@cafe-project/database');
}
async function stock(db, id) {
    const [row, ledger] = await Promise.all([
        db.ingredient.findUniqueOrThrow({
            where: { id },
            select: { id: true, sku: true, isActive: true, deletedAt: true,
                quantity: true, reserved: true, rowVersion: true,
                movementCursor: true, minThreshold: true,
                batches: { select: { id: true, quantityRemaining: true,
                    qualityStatus: true, expirationDate: true } } }
        }),
        db.inventoryTransaction.findMany({ where: { ingredientId: id },
            select: { id: true, type: true, quantity: true,
                idempotencyKey: true, createdAt: true, batchId: true,
                performedBy: true }, orderBy: { createdAt: 'asc' } })
    ]);
    return {
        ingredient: { id: row.id, sku: row.sku, isActive: row.isActive,
            deletedAt: row.deletedAt?.toISOString() ?? null,
            quantity: row.quantity.toString(), reserved: row.reserved.toString(),
            minThreshold: row.minThreshold.toString(), rowVersion: row.rowVersion,
            movementCursor: row.movementCursor.toString(),
            batches: row.batches.map(b => ({
                id: b.id, qty: b.quantityRemaining.toString(), quality: b.qualityStatus,
                expiry: b.expirationDate?.toISOString() ?? null
            })).sort((a, b) => a.id.localeCompare(b.id)) },
        ledger: ledger.map(tx => ({
            id: tx.id, type: tx.type, quantity: tx.quantity.toString(),
            idempotencyKey: tx.idempotencyKey,
            createdAt: tx.createdAt.toISOString(), batchId: tx.batchId,
            performedBy: tx.performedBy
        }))
    };
}
const owns = row => row?.sku === sku && row.id && row.sku.startsWith('PER09-');

async function main() {
    let db, pgProxyStarted = false, agentServer, apiServer;
    let base, jwt, ingredientId, adminId, scanTask, releaseGate;
    let originalFindMany, findManyPatched = false;
    let created = false, imported = false;
    const proxyName = 'cafe-per09-pg-owned-' + randomUUID().slice(0, 8);
    const importRequestId = randomUUID();
    try {
        if (process.env.PER09_REAL_DRIFT_CONFIRMED !== 'YES') {
            throw new Error('BLOCKED_ENVIRONMENT: PER09_REAL_DRIFT_CONFIRMED=YES missing');
        }
        const uri = new URL(process.env.DATABASE_URL ?? '');
        if (uri.pathname !== '/cafedb')
            throw new Error('BLOCKED_ENVIRONMENT: only cafedb allowed');
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
            'true', 'BLOCKED_ENVIRONMENT: cafe_postgres unavailable');
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const nets = JSON.parse(docker(['inspect', 'cafe_postgres',
            '--format', '{{json .NetworkSettings.Networks}}']));
        const pgIp = nets.bridge?.IPAddress;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pgIp ?? ''))
            throw new Error('BLOCKED_ENVIRONMENT: bridge address unavailable');
        const pgPort = await freePort();
        output.proxy.pg = { name: proxyName, port: pgPort, removed: false };
        const tcp = [
            'const net=require("node:net");',
            'net.createServer(c=>{const r=net.connect(5432,process.env.PER09_PG_IP);',
            'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
            'c.pipe(r);r.pipe(c);}).listen(15432,"0.0.0.0");'
        ].join('');
        docker(['run', '--rm', '-d', '--name', proxyName, '--network', 'bridge',
            '-p', '127.0.0.1:' + pgPort + ':15432', '-e', 'PER09_PG_IP=' + pgIp,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', tcp], 30000);
        pgProxyStarted = true;
        if (!await ready(pgPort)) throw new Error('BLOCKED_ENVIRONMENT: PG proxy not ready');
        uri.hostname = '127.0.0.1'; uri.port = String(pgPort);
        process.env.DATABASE_URL = uri.toString();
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
        const { prisma } = loadRuntime();
        db = prisma;
        const database = (await db.$queryRaw`SELECT current_database() AS name`)[0].name;
        assert.equal(database, 'cafedb');
        assert.equal(await db.systemSetting.findUnique({ where: { key: checkpointKey } }), null,
            'run-owned checkpoint key must not already exist');
        assert.equal(await db.ingredient.findUnique({ where: { sku } }), null,
            'run-owned SKU must not already exist');
        const { agentRepository } = require('../src/repositories/agent.repository.ts');
        const setting = await agentRepository.getSettingValue('ai.enabled');
        if (['false', '0', 'no', 'off'].includes(String(setting).toLowerCase()))
            throw new Error('BLOCKED_ENVIRONMENT: ai.enabled=false');
        const actor = await db.user.findFirst({ where: { role: 'ADMIN', isActive: true },
            select: { id: true, email: true, role: true, isActive: true } });
        if (!actor) throw new Error('BLOCKED_ENVIRONMENT: active ADMIN not found');
        adminId = actor.id;
        // Test-only interception safety: Prisma model member is really patchable.
        originalFindMany = db.ingredient.findMany;
        if (typeof originalFindMany !== 'function' ||
            Object.getOwnPropertyDescriptor(db.ingredient, 'findMany')?.writable !== true) {
            throw new Error('BLOCKED_ENVIRONMENT: source read seam is not interceptable');
        }
        const express = require('express');
        const jwtlib = require('jsonwebtoken');
        const { handleRequest } = require('../src/server.ts');
        agentServer = http.createServer((req, res) =>
            handleRequest(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500);
                res.end();
            }));
        process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + await listen(agentServer);
        const app = express();
        app.use(express.json());
        app.set('json replacer', (_key, v) => typeof v === 'bigint' ? v.toString() : v);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use('/api/ingredients', require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        base = 'http://127.0.0.1:' + await listen(apiServer);
        process.env.AGENT_BACKEND_READ_BASE_URL = base;
        jwt = jwtlib.sign(actor, process.env.JWT_SECRET, { expiresIn: '15m' });
        async function request(method, path, body, timeout = 35000) {
            const at = new Date().toISOString();
            const response = await fetch(base + path, {
                method,
                headers: { authorization: 'Bearer ' + jwt,
                    ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                signal: AbortSignal.timeout(timeout)
            });
            const payload = await response.json();
            const entry = { at, finishedAt: new Date().toISOString(),
                method, path: path.replace(/\?.*$/, ''), status: response.status };
            output.api.push(entry);
            save();
            return { status: response.status, payload, entry };
        }
        // CREATE ONLY THIS UUID-SCOPED OWNED FIXTURE THROUGH THE PUBLIC API.
        const create = await request('POST', '/api/ingredients', {
            sku, name: 'PER09 isolated real drift ' + runId,
            baseUnit: 'g', costPerBaseUnit: 1, minThreshold: 0,
            expiryClassification: 'NON_PERISHABLE', isActive: true
        });
        assert.equal(create.status, 201, JSON.stringify(create.payload).slice(0, 1200));
        ingredientId = create.payload?.data?.id;
        assert.ok(typeof ingredientId === 'string' && ingredientId.length > 0);
        created = true;
        const ownRow = await db.ingredient.findUniqueOrThrow({ where: { id: ingredientId } });
        assert.ok(owns(ownRow));
        output.ownership.ingredientId = ingredientId;
        output.ownership.createdAt = create.entry.finishedAt;
        output.before = await stock(db, ingredientId);
        assert.equal(output.before.ingredient.quantity, '0');
        assert.equal(output.before.ingredient.batches.length, 0);
        assert.equal(output.before.ledger.length, 0);
        // Check the import URI auth/shape in advance without issuing any write.
        // Our seam intercepts ONLY the precise Graph lookup on this owned ID.
        let enteredGate;
        const gateEntered = new Promise(resolve => { enteredGate = resolve; });
        const gate = new Promise(resolve => { releaseGate = resolve; });
        let matchingReads = 0;
        db.ingredient.findMany = async function (...args) {
            const q = args[0] ?? {};
            const exact = q.where?.id?.in?.length === 1 &&
                q.where.id.in[0] === ingredientId &&
                q.where.isActive === true && q.where.deletedAt === null &&
                q.include?.batches === true;
            if (!exact) return originalFindMany.apply(this, args);
            const n = ++matchingReads;
            const entry = { ordinal: n, enteredAt: new Date().toISOString(),
                stage: n === 1 ? 'LIVE_PREFLIGHT_BEFORE_EVIDENCE' :
                    n === 2 ? 'GRAPH_DATA_COLLECTOR_SNAPSHOT' :
                        n === 3 ? 'GRAPH_PERCEPTION_READ_GATE' : 'OTHER' };
            output.gate.lookupEvents.push(entry);
            if (n === 3) {
                output.gate.status = 'ENTERED_AFTER_DATA_COLLECTOR_SNAPSHOT';
                output.gate.gateEnteredAt = entry.enteredAt;
                save();
                enteredGate();
                await bounded(gate, 35000, 'PERCEPTION_READ_GATE');
                entry.releasedAt = new Date().toISOString();
            }
            const rows = await originalFindMany.apply(this, args);
            entry.completedAt = new Date().toISOString();
            entry.snapshot = rows.map(row => ({
                id: row.id, quantity: row.quantity.toString(),
                reserved: row.reserved.toString(), version: row.rowVersion,
                cursor: row.movementCursor.toString()
            }));
            save();
            return rows;
        };
        if (db.ingredient.findMany === originalFindMany)
            throw new Error('BLOCKED_ENVIRONMENT: model patch did not take effect');
        findManyPatched = true;
        output.gate.status = 'ARMED_ONLY_OWNED_INGREDIENT';
        const scanStart = new Date().toISOString();
        scanTask = request('POST', '/api/agent/scan-inventory', {
            scope: 'INGREDIENT', ingredientIds: [ingredientId],
            triggerType: 'PER09_GENUINE_STOCK_DRIFT_' + runId
        }, 60000);
        await bounded(gateEntered, 30000, 'GRAPH_PERCEPTION_GATE_NOT_ENTERED');
        assert.equal(matchingReads, 3,
            'must block third exact read, after preflight and Graph data_collector snapshot');
        assert.equal(output.gate.lookupEvents[1].stage, 'GRAPH_DATA_COLLECTOR_SNAPSHOT');
        assert.equal(output.gate.lookupEvents[1].snapshot[0].quantity, '0');
        const checkpointBefore = await db.systemSetting.findUniqueOrThrow({
            where: { key: checkpointKey }, select: { value: true }
        });
        const earlyGraph = JSON.parse(checkpointBefore.value);
        const graphBefore = Object.values(earlyGraph.state.graphRuns).find(run =>
            run.actorId === adminId && run.trace.some(e =>
                e.node === 'data_collector' && e.status === 'READ_VERIFIED'));
        assert.ok(graphBefore, 'read-verified data_collector event must be committed before import');
        output.gate.snapshotCheckpointReadAt = new Date().toISOString();
        output.gate.snapshotCheckpointTrace = graphBefore.trace;
        const ownPrior = await stock(db, ingredientId);
        assert.equal(ownPrior.ingredient.rowVersion, output.before.ingredient.rowVersion);
        assert.equal(ownPrior.ingredient.movementCursor, output.before.ingredient.movementCursor);
        // AUTHENTICATED OWN-FIXTURE IMPORT COMMITS WHILE PERCEPTION READ IS BLOCKED.
        const importApi = await request('POST',
            '/api/ingredients/' + encodeURIComponent(ingredientId) + '/import', {
                requestId: importRequestId, quantity: 1, unit: 'g', unitCost: 1,
                expirationDate: new Date(Date.now() + 180 * 86400000).toISOString(),
                batchCode: 'PER09-' + runId.slice(-9),
                note: 'PER09 owned import between Graph reads ' + runId
            }, 25000);
        assert.equal(importApi.status, 200, JSON.stringify(importApi.payload).slice(0, 1300));
        assert.equal(importApi.payload?.data?.replayed, false);
        imported = true;
        output.committed = await stock(db, ingredientId);
        output.committed.commitReadAt = new Date().toISOString();
        const inbound = output.committed.ledger.find(tx =>
            tx.idempotencyKey === 'ingredient-import:' + importRequestId);
        assert.ok(inbound && inbound.type === 'IMPORT' &&
            inbound.performedBy === adminId, 'actual persisted import ledger and actor required');
        assert.equal(output.committed.ingredient.quantity, '1');
        assert.equal(output.committed.ingredient.rowVersion,
            output.before.ingredient.rowVersion + 1);
        assert.ok(BigInt(output.committed.ingredient.movementCursor) >
            BigInt(output.before.ingredient.movementCursor),
            'movementCursor must increase after committed import');
        assert.ok(Date.parse(inbound.createdAt) <= Date.parse(output.committed.commitReadAt),
            'ledger timestamp must precede post-commit DB observation');
        assert.equal(output.gate.lookupEvents[2].releasedAt, undefined,
            'Graph perception read must still be blocked after DB commit');
        output.gate.importFinishedAt = importApi.entry.finishedAt;
        output.gate.importCommittedLedgerCreatedAt = inbound.createdAt;
        output.gate.dbCommitVerifiedAt = output.committed.commitReadAt;
        output.gate.status = 'DB_COMMITTED_BEFORE_GATE_RELEASE';
        save();
        releaseGate(); releaseGate = undefined;
        output.gate.releasedAt = new Date().toISOString();
        const scan = await bounded(scanTask, 35000, 'SCAN_DID_NOT_COMPLETE_AFTER_GATE');
        assert.equal(scan.status, 200);
        const result = scan.payload?.data;
        assert.equal(result?.sessionStatus, 'GRAPH_READONLY_HELD',
            'stale source must not be accepted as successful E2E');
        assert.deepEqual(result.createdPurchaseRequests, []);
        assert.deepEqual(result.createdProposals, []);
        assert.ok(Date.parse(output.gate.dbCommitVerifiedAt) <=
            Date.parse(output.gate.lookupEvents[2].releasedAt),
            'real DB commit must be verified BEFORE the read was released');
        assert.ok(output.gate.lookupEvents[2].snapshot[0].version >
            output.gate.lookupEvents[1].snapshot[0].version,
            'actual perception source version must be newer than snapshot');
        assert.ok(BigInt(output.gate.lookupEvents[2].snapshot[0].cursor) >
            BigInt(output.gate.lookupEvents[1].snapshot[0].cursor));
        const savedCheckpoint = await db.systemSetting.findUniqueOrThrow({
            where: { key: checkpointKey }, select: { value: true }
        });
        const envelope = JSON.parse(savedCheckpoint.value);
        assert.match(envelope.digest, /^[a-f0-9]{64}$/);
        const persistedRuns = Object.entries(envelope.state.graphRuns)
            .filter(([_id, run]) => run.actorId === adminId &&
                run.trace.some(e => e.node === 'perception_collection' &&
                    e.status === 'PERCEPTION_REJECTED' && e.code === 'STALE_CONTEXT'));
        assert.equal(persistedRuns.length, 1,
            'unique genuine LangGraph stale context must be persisted in owned checkpoint');
        const [persistedGraphId, persisted] = persistedRuns[0];
        assert.equal(persisted.status, 'HELD_POLICY');
        const trace = persisted.trace;
        assert.ok(trace.some(e => e.node === 'data_collector' &&
            e.status === 'READ_VERIFIED'));
        assert.ok(trace.some(e => e.node === 'perception_collection' &&
            e.status === 'PERCEPTION_REJECTED' && e.code === 'STALE_CONTEXT'));
        assert.equal(trace.some(e =>
            ['planner', 'tool_registry', 'backend_execution'].includes(e.node)), false);
        if (result.graph) {
            assert.equal(result.graph.source, 'LANGGRAPH_STATEGRAPH');
            assert.equal(result.graph.checkpointDurable, true);
            assert.equal(result.graph.id, persistedGraphId);
            assert.deepEqual(result.graph.trace, trace);
        }
        assert.deepEqual(envelope.state.approvals, {});
        const log = await db.agentLog.findFirst({
            where: { reference_type: 'AgentGraphReadOnly',
                reference_id: result.graph ? persistedGraphId : result.scanSessionId },
            orderBy: { triggered_at: 'desc' }
        });
        assert.ok(log);
        const audit = JSON.parse(log.output);
        assert.equal(log.action, 'AGENT_LANGGRAPH_READONLY_HELD');
        if (result.graph) assert.deepEqual(audit.trace, trace);
        else {
            // The final post-Graph before/after fingerprint blocks exposing
            // stale graph evidence via HTTP. The Graph trace is still persisted
            // in PostgreSQL, and an independent AgentLog records this HOLD.
            assert.equal(audit.status, 'HELD_POLICY');
            assert.equal(audit.reason, 'STALE_CONTEXT');
        }
        output.audit = {
            id: log.id, action: log.action, triggeredAt: log.triggered_at.toISOString(),
            referenceId: log.reference_id,
            traceSource: result.graph ? 'AGENT_LOG_AND_CHECKPOINT' :
                'POSTGRES_GRAPH_CHECKPOINT_AND_INDEPENDENT_HOLD_LOG',
            trace, auditOutput: audit,
            reason: audit.reason ?? null,
            checkpointDigest: envelope.digest,
            storedGraphStatus: persisted.status,
            noApprovals: true
        };
        output.finalGraph = {
            scanStartedAt: scanStart, scanCompletedAt: scan.entry.finishedAt,
            publicHttpStatus: scan.status, sessionStatus: result.sessionStatus,
            graphId: persistedGraphId, trace,
            source: 'LANGGRAPH_STATEGRAPH_PERSISTED_IN_POSTGRES',
            httpGraphExposed: Boolean(result.graph),
            checkpointDurable: true,
            createdPurchaseRequests: result.createdPurchaseRequests,
            createdProposals: result.createdProposals
        };
        output.counts.beforeCleanup = {
            ownIngredientTransactions: output.committed.ledger.length,
            globalPurchaseRequests: await db.purchaseRequest.count(),
            globalPurchaseOrders: await db.purchaseOrder.count(),
            ownPurchaseRequestItems: await db.purchaseRequestItem.count({
                where: { ingredientId } }),
            ownPurchaseOrderItems: await db.purchaseOrderItem.count({
                where: { ingredientId } })
        };
        assert.equal(output.counts.beforeCleanup.ownPurchaseRequestItems, 0);
        assert.equal(output.counts.beforeCleanup.ownPurchaseOrderItems, 0);
        output.status = 'PER09_BACKEND_PASS_REAL_DRIFT';
    } catch (error) {
        output.status = String(error?.message ?? error).startsWith('BLOCKED_ENVIRONMENT') ?
            'BLOCKED_ENVIRONMENT' : 'FAILED';
        output.error = String(error?.message ?? error)
            .replace(/(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1800);
        process.exitCode = 1;
    } finally {
        if (releaseGate) { releaseGate(); releaseGate = undefined; }
        if (scanTask) {
            // Ensure any held in-flight scan has finished before fixture cleanup.
            try { await bounded(scanTask, 12000, 'IN_FLIGHT_SCAN_CLEANUP'); }
            catch (error) {
                output.cleanup.pendingScan = String(error?.message ?? error).slice(0, 300);
                process.exitCode = 1;
            }
        }
        if (findManyPatched && db) {
            db.ingredient.findMany = originalFindMany;
            output.cleanup.testReadHookRestored = db.ingredient.findMany === originalFindMany;
        }
        if (created && ingredientId && db && base && jwt) {
            const req = async (method, path, body) => {
                const r = await fetch(base + path, {
                    method, headers: { authorization: 'Bearer ' + jwt,
                        ...(body ? { 'content-type': 'application/json' } : {}) },
                    ...(body ? { body: JSON.stringify(body) } : {}),
                    signal: AbortSignal.timeout(25000)
                });
                const data = await r.json();
                output.api.push(timed({ method, path, status: r.status, cleanup: true }));
                return { status: r.status, data };
            };
            try {
                const present = await db.ingredient.findUniqueOrThrow({
                    where: { id: ingredientId }, select: { id: true, sku: true,
                        quantity: true, reserved: true, isActive: true, deletedAt: true }
                });
                assert.ok(owns(present), 'OWNERSHIP_CHANGED: refuse cleanup other ingredient');
                if (present.quantity.greaterThan(0)) {
                    const ledgers = await db.inventoryTransaction.findMany({
                        where: { ingredientId },
                        select: { id: true, type: true, performedBy: true, idempotencyKey: true }
                    });
                    assert.equal(ledgers.length, 1,
                        'OWNERSHIP_CHANGED: unexpected ledger; do not adjust another writer');
                    assert.equal(ledgers[0].idempotencyKey,
                        'ingredient-import:' + importRequestId);
                    assert.equal(ledgers[0].performedBy, adminId);
                    const waste = await req('POST',
                        '/api/ingredients/' + encodeURIComponent(ingredientId) + '/waste', {
                            quantity: Number(present.quantity), unit: 'g', wasteReason: 'DAMAGED',
                            note: 'PER09 compensated owned fixture ' + runId
                        });
                    assert.equal(waste.status, 200,
                        'run-owned fixture must be compensated via business API');
                    output.cleanup.wasteCompensatedByAPI = true;
                }
                const deleted = await req('DELETE',
                    '/api/ingredients/' + encodeURIComponent(ingredientId));
                assert.equal(deleted.status, 200,
                    'run-owned fixture must be soft-deleted through business API');
                output.cleanup.softDeletedByAPI = true;
                output.afterCleanup = await stock(db, ingredientId);
                assert.equal(output.afterCleanup.ingredient.quantity, '0');
                assert.equal(output.afterCleanup.ingredient.isActive, false);
                assert.ok(output.afterCleanup.ingredient.deletedAt);
                assert.equal(output.afterCleanup.ledger.length, imported ? 2 : 0);
                output.cleanup.businessLedgersRetained = output.afterCleanup.ledger.length;
                output.counts.afterCleanup = {
                    ownPurchaseRequestItems: await db.purchaseRequestItem.count({
                        where: { ingredientId } }),
                    ownPurchaseOrderItems: await db.purchaseOrderItem.count({
                        where: { ingredientId } })
                };
                assert.equal(output.counts.afterCleanup.ownPurchaseRequestItems, 0);
                assert.equal(output.counts.afterCleanup.ownPurchaseOrderItems, 0);
            } catch (error) {
                output.cleanup.businessCleanupError =
                    String(error?.message ?? error).slice(0, 1000);
                process.exitCode = 1;
                if (output.status === 'PER09_BACKEND_PASS_REAL_DRIFT') output.status = 'FAILED_CLEANUP';
            }
        }
        await close(apiServer); await close(agentServer);
        if (db) {
            try {
                const ownsCheckpoint = await db.systemSetting.findUnique({
                    where: { key: checkpointKey }
                });
                if (ownsCheckpoint) await db.systemSetting.deleteMany({
                    where: { key: checkpointKey }
                });
                output.cleanup.ownedCheckpointRemoved =
                    !(await db.systemSetting.findUnique({ where: { key: checkpointKey } }));
            } catch (error) {
                output.cleanup.checkpointError = String(error?.message ?? error).slice(0, 500);
                process.exitCode = 1;
                if (output.status === 'PER09_BACKEND_PASS_REAL_DRIFT') output.status = 'FAILED_CLEANUP';
            }
            try { await db.$disconnect(); } catch {}
        }
        if (pgProxyStarted) {
            try {
                docker(['stop', '--time', '2', proxyName], 15000);
                output.proxy.pg.removed = true;
            } catch (error) {
                output.proxy.pg.cleanupError = String(error?.message ?? error).slice(0, 250);
                process.exitCode = 1;
                if (output.status === 'PER09_BACKEND_PASS_REAL_DRIFT') output.status = 'FAILED_CLEANUP';
            }
        }
        output.completedAt = new Date().toISOString();
        save();
        console.log(JSON.stringify({ runId, status: output.status, reportFile,
            ingredientId, proof: output.gate.status, cleanup: output.cleanup,
            error: output.error }));
    }
}
main().catch(error => {
    console.error('PER09_FATAL', String(error?.message ?? error).slice(0, 400));
    process.exitCode = 1;
});
