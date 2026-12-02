'use strict';
/**
 * PER-08 actual JWT HTTP → API → AgentWorkflow/StateGraph → test-owned HTTP
 * fault proxy → genuine Backend demand-risk/Prisma → existing cafedb.
 *
 * Opt-in ONLY: PER08_REAL_E2E_CONFIRMED=YES. Never mutates ingredient, lot,
 * transaction, PR, PO, stocktake, approval or supplier records. The real scan
 * appends AgentLog records; only a uniquely owned SystemSetting checkpoint key
 * is deleted. All listeners, fault policies and Docker proxy are test-owned.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const runId = 'per08-' + randomUUID();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/perception';
const reportFile = reportRoot + '/' + runId + '-http-e2e.json';
const report = {
    runId, checkpointKey, startedAt: new Date().toISOString(), status: 'NOT_RUN',
    scope: 'REAL_JWT_ACTUAL_LANGGRAPH_HTTP_PRISMA_CAFEDB',
    safeguards: {
        graphReadOnly: true, noFixtureMutation: true, runOwnedCheckpoint: true,
        AgentLogAppendOnly: true, noAgentLogDeletion: true, noPurchaseAuthorization: true
    },
    scenarios: [], networkEvents: [], checks: {}, baseline: null, after: null,
    backendEvidence: [], cleanup: {}, proxy: {}
};
const save = () => {
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(report, (_key, v) =>
        typeof v === 'bigint' ? v.toString() : v, 2));
};
const event = details => {
    report.networkEvents.push({ at: new Date().toISOString(), ...details });
};
const docker = (args, timeout = 20000) =>
    execFileSync('docker', args, {
        encoding: 'utf8', timeout, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => !server ? Promise.resolve() : new Promise(resolve => {
    server.close(() => resolve());
    server.closeAllConnections?.();
});
const unusedPort = async () => {
    const socket = net.createServer();
    const port = await listen(socket);
    await close(socket);
    return port;
};
const ready = async port => {
    for (let i = 0; i < 30; i++) {
        try {
            await new Promise((resolve, reject) => {
                const s = net.connect(port, '127.0.0.1');
                s.once('connect', () => { s.end(); resolve(); });
                s.once('error', reject);
                s.setTimeout(500, () => s.destroy(new Error('PROXY_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    return false;
};
const loadRuntime = () => {
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    const { prisma, Prisma } = require('@cafe-project/database');
    const { agentRepository } = require('../src/repositories/agent.repository.ts');
    return { prisma, Prisma, agentRepository };
};
const baseline = async (db, ingredientId) => {
    const [row, transactions, prs, pos, proposals, receipts, stocktakes] = await Promise.all([
        db.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
            select: { id: true, quantity: true, reserved: true,
                rowVersion: true, movementCursor: true, minThreshold: true,
                batches: { select: { id: true, quantityRemaining: true,
                    qualityStatus: true, expirationDate: true } } } }),
        db.inventoryTransaction.count({ where: { ingredientId } }),
        db.purchaseRequest.count(), db.purchaseOrder.count(),
        db.agentPurchaseProposal.count(), db.agentPurchaseCommandReceipt.count(),
        db.stockCount.count()
    ]);
    return { ingredient: {
        id: row.id, quantity: row.quantity.toString(), reserved: row.reserved.toString(),
        minThreshold: row.minThreshold.toString(), rowVersion: row.rowVersion,
        movementCursor: row.movementCursor.toString(),
        batches: row.batches.map(b => ({
            id: b.id, qty: b.quantityRemaining.toString(), quality: b.qualityStatus,
            expiry: b.expirationDate?.toISOString() ?? null
        })).sort((a, b) => a.id.localeCompare(b.id))
    }, transactions, prs, pos, proposals, receipts, stocktakes };
};
const heldCodes = new Set([
    'STOCKTAKE_UNCERTAIN', 'INBOUND_NOT_PHYSICAL', 'EXISTING_PURCHASE_REQUEST',
    'ANOMALOUS_STOCK_AGGREGATE', 'EXPIRED_STOCK_PRESENT', 'UNKNOWN_EXPIRY_LOT',
    'NON_AVAILABLE_LOT_PRESENT', 'NEAR_EXPIRY_FEFO', 'DEMAND_DORMANT_REVIEW'
]);

async function main() {
    let pgProxyStarted = false, db, apiServer, agentServer, faultServer;
    const pgProxyName = 'cafe-per08-pg-owned-' + randomUUID().slice(0, 9);
    let actorId, ingredientId, genuineBase;
    let mode = 'NORMAL', modeCalls = 0;
    const scenarioEvents = {};
    try {
        if (process.env.PER08_REAL_E2E_CONFIRMED !== 'YES') {
            throw new Error('BLOCKED_ENVIRONMENT: explicit PER08_REAL_E2E_CONFIRMED=YES required');
        }
        const uri = new URL(process.env.DATABASE_URL ?? '');
        if (uri.pathname !== '/cafedb') {
            throw new Error('BLOCKED_ENVIRONMENT: only existing cafedb permitted');
        }
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']),
            'true', 'BLOCKED_ENVIRONMENT: cafe_postgres is not running');
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const networks = JSON.parse(docker(['inspect', 'cafe_postgres',
            '--format', '{{json .NetworkSettings.Networks}}']));
        const pgIp = networks.bridge?.IPAddress;
        if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(pgIp ?? '')) {
            throw new Error('BLOCKED_ENVIRONMENT: cafe_postgres bridge unavailable');
        }
        const pgPort = await unusedPort();
        report.proxy.pg = { name: pgProxyName, hostPort: pgPort, owned: true, removed: false };
        const pgForwarder = [
            'const net=require("node:net");',
            'net.createServer(c=>{const r=net.connect(5432,process.env.PER08_PG_IP);',
            'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
            'c.pipe(r);r.pipe(c);}).listen(15432,"0.0.0.0");'
        ].join('');
        docker(['run', '--rm', '-d', '--name', pgProxyName, '--network', 'bridge',
            '-p', '127.0.0.1:' + pgPort + ':15432', '-e', 'PER08_PG_IP=' + pgIp,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', pgForwarder], 30000);
        pgProxyStarted = true;
        if (!await ready(pgPort)) throw new Error('BLOCKED_ENVIRONMENT: owned PG proxy unavailable');
        uri.hostname = '127.0.0.1';
        uri.port = String(pgPort);
        process.env.DATABASE_URL = uri.toString();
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
        const { prisma, Prisma, agentRepository } = loadRuntime();
        db = prisma;
        const dbIdentity = (await db.$queryRaw`SELECT current_database() AS name`)[0].name;
        assert.equal(dbIdentity, 'cafedb');
        assert.equal(await db.systemSetting.findUnique({ where: { key: checkpointKey } }), null,
            'Owned checkpoint key must not already exist');
        const aiEnabled = await agentRepository.getSettingValue('ai.enabled');
        if (['false', '0', 'no', 'off'].includes(String(aiEnabled).toLowerCase())) {
            throw new Error('BLOCKED_ENVIRONMENT: ai.enabled=false; no production settings changed');
        }
        const actor = await db.user.findFirst({
            where: { role: 'ADMIN', isActive: true },
            select: { id: true, email: true, role: true, isActive: true }
        });
        if (!actor) throw new Error('BLOCKED_ENVIRONMENT: active ADMIN not found');
        actorId = actor.id;
        const express = require('express'), jwt = require('jsonwebtoken');
        const { handleRequest } = require('../src/server.ts');
        agentServer = http.createServer((req, res) =>
            handleRequest(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(500);
                res.end();
            }));
        process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + await listen(agentServer);
        const app = express();
        app.use(express.json());
        app.set('json replacer', (_k, v) => typeof v === 'bigint' ? v.toString() : v);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        genuineBase = 'http://127.0.0.1:' + await listen(apiServer);
        const signedJwt = jwt.sign(actor, process.env.JWT_SECRET, { expiresIn: '15m' });
        const candidateRows = await db.ingredient.findMany({
            where: { isActive: true, deletedAt: null }, include: { batches: true },
            orderBy: { id: 'asc' }, take: 180
        });
        for (const row of candidateRows) {
            if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(row.id) ||
                !['g', 'ml', 'piece'].includes(row.baseUnit) || row.batches.length > 1000) continue;
            const zero = new Prisma.Decimal(0);
            const lotSum = row.batches.reduce((v, b) => v.plus(b.quantityRemaining), zero);
            const eligible = row.batches.filter(b => b.qualityStatus === 'AVAILABLE' &&
                (!b.expirationDate || b.expirationDate.getTime() > Date.now()))
                .reduce((v, b) => v.plus(b.quantityRemaining), zero);
            if (lotSum.comparedTo(row.quantity) !== 0 || row.quantity.lt(0) ||
                row.reserved.lt(0) || row.reserved.gt(eligible) ||
                row.batches.some(b => b.quantityRemaining.lt(0))) continue;
            const pending = await db.stockCount.findFirst({
                where: { kind: 'STOCKTAKE',
                    status: { in: ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_INVESTIGATION'] },
                    stocktakeEntries: { some: { ingredientId: row.id } } },
                select: { id: true }
            });
            if (pending) continue;
            const supply = await agentRepository.readIngredientSupplyState(row.id);
            if (!supply || supply.rowVersion !== row.rowVersion ||
                supply.inboundOutstanding > 0 ||
                new Prisma.Decimal(supply.available).comparedTo(eligible.minus(row.reserved)) !== 0) continue;
            const url = genuineBase + '/api/agent/internal/demand-risk/' +
                encodeURIComponent(row.id) + '?actorId=' + encodeURIComponent(actorId);
            const res = await fetch(url, {
                headers: { 'x-agent-internal-token': process.env.AGENT_INTERNAL_TOKEN },
                signal: AbortSignal.timeout(12000)
            });
            if (res.status !== 200) continue;
            const parsed = await res.json(), risk = parsed?.data;
            if (!risk || risk.writesPerformed !== false ||
                risk.purchasingDecision !== 'HOLD_FOR_AUTHORIZED_REVIEW' ||
                risk.rowVersion !== row.rowVersion ||
                String(risk.movementCursor) !== row.movementCursor.toString() ||
                risk.codes.some(code => heldCodes.has(code))) continue;
            ingredientId = row.id;
            report.backendEvidence.push({
                stage: 'PREFLIGHT_REAL_BACKEND_PRISMA', at: new Date().toISOString(),
                httpStatus: res.status, ingredientId: risk.ingredientId, asOf: risk.asOf,
                rowVersion: risk.rowVersion, movementCursor: risk.movementCursor,
                codes: risk.codes, writesPerformed: risk.writesPerformed,
                purchasingDecision: risk.purchasingDecision
            });
            break;
        }
        if (!ingredientId) {
            throw new Error('BLOCKED_ENVIRONMENT: no eligible non-held existing read-only ingredient');
        }
        report.checks.dbIdentity = dbIdentity;
        report.checks.actorActiveAdminVerified = true;
        report.checks.ingredientId = ingredientId;
        report.baseline = await baseline(db, ingredientId);
        const approvedPath = '/api/agent/internal/demand-risk/' + encodeURIComponent(ingredientId);
        faultServer = http.createServer(async (req, res) => {
            const requestUrl = new URL(req.url ?? '/', 'http://localhost');
            if (req.method !== 'GET' || requestUrl.pathname !== approvedPath ||
                requestUrl.searchParams.get('actorId') !== actorId) {
                res.writeHead(404); res.end(); return;
            }
            const faultIndex = ++modeCalls;
            const entry = { mode, requestNumber: faultIndex, method: req.method,
                path: requestUrl.pathname, at: new Date().toISOString() };
            (scenarioEvents[mode] ??= []).push(entry);
            if ((mode === 'FIRST_503' && faultIndex === 1) || mode === 'ALWAYS_503') {
                entry.result = 'INJECTED_503';
                event({ ...entry });
                res.writeHead(503, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ success: false, code: 'TEST_OWNED_HTTP_503' }));
                return;
            }
            if ((mode === 'FIRST_TIMEOUT' && faultIndex === 1) || mode === 'ALWAYS_TIMEOUT') {
                entry.result = 'INJECTED_TIMEOUT_DELAY_OVER_4500MS';
                event({ ...entry });
                const timer = setTimeout(() => {
                    if (!res.destroyed) {
                        res.writeHead(503, { 'content-type': 'application/json' });
                        res.end(JSON.stringify({ success: false }));
                    }
                }, 6500);
                res.on('close', () => {
                    entry.clientClosedAt = new Date().toISOString();
                    clearTimeout(timer);
                    event({ mode: entry.mode, requestNumber: entry.requestNumber,
                        result: 'CLIENT_CLOSED_TIMEOUT_CONNECTION',
                        at: entry.clientClosedAt });
                });
                return;
            }
            try {
                const upstream = await fetch(genuineBase + req.url, {
                    method: 'GET',
                    headers: { 'x-agent-internal-token': req.headers['x-agent-internal-token'] ?? '',
                        accept: 'application/json' },
                    redirect: 'error', signal: AbortSignal.timeout(15000)
                });
                const raw = await upstream.text();
                const upstreamBody = JSON.parse(raw);
                entry.result = 'FORWARDED_REAL_BACKEND';
                entry.status = upstream.status;
                if (upstream.status === 200 && upstreamBody?.data) {
                    const risk = upstreamBody.data;
                    report.backendEvidence.push({
                        stage: mode, at: new Date().toISOString(),
                        httpStatus: upstream.status, ingredientId: risk.ingredientId,
                        asOf: risk.asOf, rowVersion: risk.rowVersion,
                        movementCursor: risk.movementCursor, codes: risk.codes,
                        writesPerformed: risk.writesPerformed,
                        purchasingDecision: risk.purchasingDecision
                    });
                }
                event({ ...entry });
                res.writeHead(upstream.status, { 'content-type': 'application/json' });
                res.end(raw);
            } catch (error) {
                entry.result = 'PROXY_UPSTREAM_FAILED';
                entry.failureName = error?.name ?? 'unknown';
                event({ ...entry });
                if (!res.headersSent) res.writeHead(502);
                res.end();
            }
        });
        process.env.AGENT_BACKEND_READ_BASE_URL = 'http://127.0.0.1:' + await listen(faultServer);
        report.proxy.backendFaultProxy = {
            loopbackOnly: true, restrictedTo: approvedPath,
            genuineBackend: 'test-owned Express /api/agent/internal/demand-risk',
            port: new URL(process.env.AGENT_BACKEND_READ_BASE_URL).port
        };
        const scenario = async (name, faultMode, shouldSucceed) => {
            mode = faultMode; modeCalls = 0;
            const begin = new Date().toISOString();
            const scanBody = { scope: 'INGREDIENT', ingredientIds: [ingredientId],
                triggerType: 'PER08_REAL_E2E_' + name + '_' + runId };
            const response = await fetch(genuineBase + '/api/agent/scan-inventory', {
                method: 'POST',
                headers: { authorization: 'Bearer ' + signedJwt,
                    'content-type': 'application/json' },
                body: JSON.stringify(scanBody), signal: AbortSignal.timeout(60000)
            });
            const body = await response.json(), result = body?.data;
            const summary = {
                name, mode: faultMode, startedAt: begin, completedAt: new Date().toISOString(),
                httpStatus: response.status, scanSessionId: result?.scanSessionId ?? null,
                sessionStatus: result?.sessionStatus ?? null,
                graphId: result?.graph?.id ?? null,
                trace: result?.graph?.trace ?? null,
                classifications: result?.graph?.classifications ?? [],
                checkpointDurable: result?.graph?.checkpointDurable ?? false,
                createdPurchaseRequests: result?.createdPurchaseRequests ?? null,
                createdProposals: result?.createdProposals ?? null,
                proxyRequests: [...(scenarioEvents[faultMode] ?? [])]
            };
            report.scenarios.push(summary); save();
            assert.equal(response.status, 200, 'public API must return HTTP 200');
            assert.equal(result.sessionStatus,
                shouldSucceed ? 'GRAPH_READONLY_VERIFIED' : 'GRAPH_READONLY_HELD',
                'actual Graph status (not API fallback) must match scenario');
            assert.equal(result.graph?.checkpointDurable, true);
            assert.equal(result.graph?.source, 'LANGGRAPH_STATEGRAPH');
            assert.deepEqual(result.createdPurchaseRequests, []);
            assert.deepEqual(result.createdProposals, []);
            assert.ok(result.graph.trace.some(e => e.node === 'perception_collection' &&
                e.status === 'LOT_AWARE_READ_VERIFIED'));
            if (shouldSucceed) {
                assert.ok(result.graph.trace.some(e => e.node === 'backend_demand_risk' &&
                    e.status === 'BACKEND_READ_REVIEW_ONLY'));
                assert.equal(result.graph.trace.filter(e => e.node === 'tool_registry' &&
                    e.status === 'BACKEND_READ_VALIDATED').length, 2);
                assert.ok(result.graph.trace.some(e => e.node === 'evaluation' &&
                    e.status === 'OUTCOME_VERIFIED'));
            } else {
                assert.ok(result.graph.trace.some(e => e.node === 'backend_demand_risk' &&
                    e.status === 'BACKEND_READ_FAILED' && e.code === 'BACKEND_RISK_UNVERIFIED'));
                assert.equal(result.graph.trace.some(e => e.node === 'tool_registry' &&
                    e.status === 'BACKEND_READ_VALIDATED'), false);
            }
            const row = await db.systemSetting.findUniqueOrThrow({
                where: { key: checkpointKey }, select: { value: true }
            });
            const checkpoint = JSON.parse(row.value);
            assert.match(checkpoint.digest, /^[a-f0-9]{64}$/);
            const storedRun = checkpoint.state.graphRuns[result.graph.id];
            assert.equal(storedRun?.status, shouldSucceed ? 'SUCCEEDED' : 'HELD_POLICY');
            assert.deepEqual(storedRun.trace, result.graph.trace);
            const log = await db.agentLog.findFirst({
                where: { reference_type: 'AgentGraphReadOnly',
                    reference_id: result.graph.id }, orderBy: { triggered_at: 'desc' }
            });
            assert.ok(log, 'independent AgentLog audit exists');
            const audit = JSON.parse(log.output);
            assert.deepEqual(audit.trace, result.graph.trace);
            summary.audit = { id: log.id, action: log.action,
                triggeredAt: log.triggered_at.toISOString(), graphId: audit.graphId,
                reason: audit.reason ?? null, perception: audit.perception ?? [],
                trace: audit.trace, toolEvidence: audit.toolEvidence,
                evaluationEvidence: audit.evaluationEvidence };
            summary.checkpoint = {
                graphId: storedRun.graphId, status: storedRun.status,
                executionId: storedRun.executionId ?? null,
                traceCount: storedRun.trace.length,
                checkpointDigest: checkpoint.digest
            };
            save();
            return summary;
        };
        const injected503 = await scenario('503_ONCE', 'FIRST_503', true);
        assert.equal(injected503.proxyRequests.filter(x => x.result === 'INJECTED_503').length, 1);
        assert.equal(injected503.proxyRequests.filter(x => x.result === 'FORWARDED_REAL_BACKEND' &&
            x.status === 200).length, 1);
        const injectedTimeout = await scenario('TIMEOUT_ONCE', 'FIRST_TIMEOUT', true);
        assert.equal(injectedTimeout.proxyRequests.filter(x => x.result === 'INJECTED_TIMEOUT_DELAY_OVER_4500MS').length, 1);
        assert.equal(injectedTimeout.proxyRequests.filter(x => x.result === 'FORWARDED_REAL_BACKEND' &&
            x.status === 200).length, 1);
        const persistent = await scenario('503_PERSISTENT', 'ALWAYS_503', false);
        assert.equal(persistent.proxyRequests.filter(x => x.result === 'INJECTED_503').length, 2);
        const persistentTimeout = await scenario('TIMEOUT_PERSISTENT', 'ALWAYS_TIMEOUT', false);
        assert.equal(persistentTimeout.proxyRequests.filter(x => x.result === 'INJECTED_TIMEOUT_DELAY_OVER_4500MS').length, 2);
        const recovered = await scenario('RECOVERED_NORMAL', 'NORMAL', true);
        assert.equal(recovered.proxyRequests.filter(x => x.result === 'FORWARDED_REAL_BACKEND' &&
            x.status === 200).length, 1);
        report.after = await baseline(db, ingredientId);
        if (JSON.stringify(report.after) !== JSON.stringify(report.baseline)) {
            throw new Error('BLOCKED_ENVIRONMENT: business baseline drift; possible concurrent writer');
        }
        report.checks.businessBaselineIdentical = true;
        report.checks.verifiedRealBackendResponses = report.backendEvidence
            .filter(x => x.httpStatus === 200 && x.writesPerformed === false).length;
        assert.ok(report.checks.verifiedRealBackendResponses >= 4);
        report.checks.injected503Count = report.networkEvents.filter(x => x.result === 'INJECTED_503').length;
        report.checks.injectedTimeoutCount = report.networkEvents.filter(x => x.result === 'INJECTED_TIMEOUT_DELAY_OVER_4500MS').length;
        assert.equal(report.checks.injected503Count, 3);
        assert.equal(report.checks.injectedTimeoutCount, 3);
        report.status = 'PER08_BACKEND_PASS_REAL_JWT_PG';
    } catch (error) {
        report.status = String(error?.message ?? error).startsWith('BLOCKED_ENVIRONMENT')
            ? 'BLOCKED_ENVIRONMENT' : 'FAILED';
        report.error = String(error?.message ?? error)
            .replace(/(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1700);
        process.exitCode = 1;
    } finally {
        await close(faultServer); await close(apiServer); await close(agentServer);
        if (db) {
            try {
                const was = await db.systemSetting.findUnique({ where: { key: checkpointKey } });
                if (was) await db.systemSetting.deleteMany({ where: { key: checkpointKey } });
                report.cleanup.ownedCheckpointRemoved =
                    !(await db.systemSetting.findUnique({ where: { key: checkpointKey } }));
                if (actorId) {
                    report.cleanup.agentLogsRetained = await db.agentLog.count({
                        where: { reference_type: 'AgentGraphReadOnly',
                            reference_id: { in: report.scenarios.map(s => s.graphId).filter(Boolean) } }
                    });
                }
            } catch (error) {
                report.cleanup.checkpointError = String(error?.message ?? error).slice(0, 240);
                process.exitCode = 1;
            }
            try { await db.$disconnect(); } catch {}
        }
        if (pgProxyStarted) {
            try {
                docker(['stop', '--time', '2', pgProxyName], 15000);
                report.proxy.pg.removed = true;
            } catch (error) {
                report.proxy.pg.cleanupError = String(error?.message ?? error).slice(0, 240);
                process.exitCode = 1;
            }
        }
        report.completedAt = new Date().toISOString();
        save();
        console.log(JSON.stringify({
            runId, status: report.status, reportFile, checks: report.checks,
            cleanup: report.cleanup, proxyRemoved: report.proxy.pg?.removed ?? true,
            error: report.error
        }));
    }
}
main().catch(error => {
    console.error('PER08_E2E_FATAL', String(error?.message ?? error).slice(0, 400));
    process.exitCode = 1;
});
