'use strict';
/**
 * ACT final independent fault/restart acceptance, opt-in isolated PostgreSQL.
 * Run: $env:ACT_ISOLATED_DB_CONFIRMED='YES'; node apps/agent/tests/act-final-isolated-e2e.cjs
 *
 * All injected faults live in THIS process, at the real READ adapter boundary.
 * Schema validation remains inside the production UnifiedToolRegistry.
 * No production Graph, Registry, workflow, purchasing or approval file is edited.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const DATABASE = 'act_acceptance_8a4e1ba1';
const EXPECTED_OID = '46615';
const OUT_DIR = 'D:/KLTN/cafe-project-artifacts/reports/agent/execution';
const runId = 'act-final-worker2-' + randomUUID();
const outputPath = path.join(OUT_DIR, runId + '.json');
const compactError = error => String(error?.stack || error).replace(
    /(?:postgresql?:\/\/)[^\s]+/gi, '[REDACTED_DATABASE_URL]').slice(0, 1600);
const docker = args => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true,
    timeout: 35000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const freePort = async () => {
    const server = net.createServer();
    const port = await listen(server);
    await new Promise(resolve => server.close(resolve));
    return port;
};
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const loadTypescript = () => require('ts-node').register({
    project: 'apps/api/tsconfig.json', transpileOnly: true
});
const sqlIdentity = async db => {
    const rows = await db.$queryRaw`SELECT current_database() AS name,
        (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid`;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, DATABASE, 'Refuse writes outside ACT isolated DB');
    assert.equal(rows[0].oid, EXPECTED_OID, 'Refuse writes if ACT DB OID changed');
    assert.notEqual(rows[0].name, 'cafedb');
    return rows[0];
};
// A real NEW Node process proves checkpoint recovery is independent of memory.
async function childReplay() {
    assert.equal(process.env.ACT_ISOLATED_DB_CONFIRMED, 'YES');
    const current = new URL(process.env.DATABASE_URL);
    assert.equal(current.pathname, '/' + DATABASE);
    loadTypescript();
    const { prisma } = require('@cafe-project/database');
    try {
        const identity = await sqlIdentity(prisma);
        const original = await prisma.systemSetting.findUniqueOrThrow({
            where: { key: process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY }
        });
        const initial = JSON.parse(original.value).state.graphRuns?.[process.env.ACT_REPLAY_GRAPH];
        assert.ok(initial, 'Fresh child cannot read original PostgreSQL graph checkpoint');
        assert.equal(initial.executionId, process.env.ACT_REPLAY_EXECUTION);
        const originalLog = await prisma.agentLog.findFirstOrThrow({
            where: { reference_id: process.env.ACT_REPLAY_GRAPH },
            orderBy: { triggered_at: 'asc' }
        });
        const originalAudit = JSON.parse(originalLog.output);
        assert.equal(originalAudit.graphId, process.env.ACT_REPLAY_GRAPH);
        assert.deepEqual(originalAudit.trace, initial.trace);
        const originalProjection = await prisma.agentExecution.findUniqueOrThrow({
            where: { idempotencyKey: 'act:' + process.env.ACT_REPLAY_GRAPH }
        });
        const originalCalls = await prisma.agentToolCall.findMany({
            where: { executionId: originalProjection.id }, orderBy: { stepNo: 'asc' }
        });
        assert.ok(originalCalls.length >= 2, 'Missing independent PostgreSQL ACT attempt projections');
        const recovery = process.env.ACT_REPLAY_CASE === 'HELD_RECOVERY';
        assert.equal(initial.status, recovery ? 'HELD_POLICY' : 'SUCCEEDED');
        assert.equal(originalProjection.status, recovery ? 'FAILED' : 'SUCCEEDED');
        const { runLiveReadOnlyGraph } = require('../src/workflows/orchestration/read-only-graph.ts');
        const actual = await runLiveReadOnlyGraph({
            scope: 'INGREDIENT', ingredientIds: [process.env.ACT_REPLAY_INGREDIENT]
        }, process.env.ACT_REPLAY_ACTOR, process.env.ACT_REPLAY_SESSION);
        assert.equal(actual.graphId, process.env.ACT_REPLAY_GRAPH, 'Restart changed graph identity');
        assert.equal(actual.executionId, process.env.ACT_REPLAY_EXECUTION, 'Restart changed execution identity');
        assert.equal(actual.status, 'SUCCEEDED', 'Restart replay lost terminal outcome');
        const storedAfter = await prisma.systemSetting.findUniqueOrThrow({
            where: { key: process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY }
        });
        const finalRun = JSON.parse(storedAfter.value).state.graphRuns?.[actual.graphId];
        assert.ok(finalRun, 'New child cannot reread Graph checkpoint after replay');
        assert.equal(finalRun.status, 'SUCCEEDED');
        assert.deepEqual(actual.trace, finalRun.trace);
        const projectedAfter = await prisma.agentExecution.findUniqueOrThrow({
            where: { idempotencyKey: 'act:' + actual.graphId }
        });
        assert.equal(projectedAfter.id, originalProjection.id, 'Replay duplicated AgentExecution');
        assert.equal(projectedAfter.status, 'SUCCEEDED');
        const callsAfter = await prisma.agentToolCall.findMany({
            where: { executionId: originalProjection.id }, orderBy: { stepNo: 'asc' }
        });
        assert.deepEqual(callsAfter.slice(0, originalCalls.length).map(call => call.id),
            originalCalls.map(call => call.id), 'Prior AgentToolCall rows must stay append-only');
        if (recovery) {
            assert.ok(callsAfter.length > originalCalls.length,
                'Recovery must append ACT attempts in a new cycle');
            assert.ok(callsAfter.slice(originalCalls.length).every(call => call.stepNo >= 100));
            assert.ok(finalRun.trace.length > initial.trace.length, 'Recovered Graph needs new trace events');
            assert.deepEqual(finalRun.trace.slice(0, initial.trace.length), initial.trace,
                'Recovered trace must retain original durable failure events');
        } else {
            assert.equal(callsAfter.length, originalCalls.length,
                'Terminal replay must not dispatch additional tool attempts');
            assert.deepEqual(finalRun.trace, initial.trace,
                'Terminal replay must not change original Graph checkpoint');
        }
        const preservedLog = await prisma.agentLog.findUniqueOrThrow({
            where: { id: originalLog.id }
        });
        assert.deepEqual(JSON.parse(preservedLog.output).trace, originalAudit.trace,
            'Original AgentLog audit mutated during process replay');
        console.log(JSON.stringify({
            phase: recovery ? 'HELD_RECOVERY' : 'RESTART_REPLAY', dbIdentity: identity, graphId: actual.graphId,
            executionId: actual.executionId, status: actual.status,
            registeredBackendReads: actual.registeredBackendReads,
            traceStatuses: actual.trace.map(event => event.status),
            correlation: { postgresAgentLogId: originalLog.id, postgresAgentExecutionId: originalProjection.id,
                originalAgentToolCallIds: originalCalls.map(c => c.id),
                finalAgentToolCallIds: callsAfter.map(c => c.id),
                originalTraceLength: initial.trace.length,
                finalTraceLength: finalRun.trace.length,
                originalActAttempts: initial.trace.filter(e => e.node === 'act_executor').length,
                finalActAttempts: finalRun.trace.filter(e => e.node === 'act_executor').length,
                statusRecheckedByNewProcess: true, originalLogPreserved: true }
        }));
    } finally { await prisma.$disconnect(); }
}
if (process.argv.includes('--resume-child')) {
    childReplay().catch(error => { console.error(compactError(error)); process.exitCode = 1; });
} else {
    main().catch(error => {
        console.error(compactError(error));
        process.exitCode = 1;
    });
}

async function main() {
    // Every mutation is AFTER both environment and live DB/OID verification.
    assert.equal(process.env.ACT_ISOLATED_DB_CONFIRMED, 'YES', 'Explicit opt-in required');
    const sourceUrl = new URL(process.env.DATABASE_URL);
    assert.equal(sourceUrl.pathname, '/cafedb', 'Unexpected configuration source');
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    const networks = JSON.parse(docker(['inspect', 'cafe_postgres',
        '--format', '{{json .NetworkSettings.Networks}}']));
    const pgHost = networks.bridge?.IPAddress;
    assert.match(pgHost ?? '', /^\d{1,3}(?:\.\d{1,3}){3}$/);
    docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);

    const report = {
        runId, startedAt: new Date().toISOString(), scope: 'ACT-01..ACT-10',
        database: DATABASE, evidenceClass: 'ISOLATED_REAL_POSTGRES_HTTP_GRAPH_REGISTRY_FAULT_INJECTION',
        injectionBoundary: 'OID-gated ACT test hook inside real Backend READ service before UnifiedToolRegistry validation',
        checks: [], cases: [], http: [], limitations: []
    };
    let apiServer, agentServer, prisma, proxyId, proxyOwned = false;
    const proxyName = 'act-final-worker2-' + randomUUID().slice(0, 10);
    function ownsProxy() {
        if (!proxyOwned) return false;
        try {
            const value = JSON.parse(docker(['inspect', proxyName]));
            return value.length === 1 && value[0].Id === proxyId &&
                value[0].Config.Labels?.['act.owner'] === runId;
        } catch { return false; }
    }
    async function caseRun(id, title, action) {
        const start = Date.now();
        try {
            const proof = await action();
            report.cases.push({ id, title, verdict: 'PASS', elapsedMs: Date.now() - start, proof });
        } catch (error) {
            report.cases.push({ id, title, verdict: 'FAIL', elapsedMs: Date.now() - start,
                error: compactError(error) });
            process.exitCode = 1;
        }
    }
    try {
        const proxyPort = await freePort();
        const proxySource = [
            'const net=require("node:net");',
            'net.createServer(c=>{const u=net.connect(5432,process.env.PG_TARGET);',
            'c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());',
            'c.pipe(u);u.pipe(c)}).listen(27393,"0.0.0.0")'
        ].join('');
        proxyId = docker(['run', '--rm', '-d', '--name', proxyName, '--label',
            'act.owner=' + runId, '--network', 'bridge',
            '-p', '127.0.0.1:' + proxyPort + ':27393', '-e', 'PG_TARGET=' + pgHost,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', proxySource]);
        proxyOwned = true;
        assert.ok(ownsProxy());
        sourceUrl.hostname = '127.0.0.1';
        sourceUrl.port = String(proxyPort);
        sourceUrl.pathname = '/' + DATABASE;
        process.env.DATABASE_URL = sourceUrl.toString();
        process.env.NODE_ENV = 'test';
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_ACT_READ_EXECUTION = 'YES';
        // Two independent 5000ms Registry deadlines plus Graph/PG checkpoint
        // require more than the default 5000ms Backend -> Agent timeout.
        // Scoped to this isolated acceptance process BEFORE agent.client imports.
        process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = 'agent.workflow.checkpoint.v1.' + runId;
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        loadTypescript();
        ({ prisma } = require('@cafe-project/database'));
        let identity;
        for (let n = 0; n < 20; n++) {
            try { identity = await sqlIdentity(prisma); break; }
            catch (error) { if (n === 19) throw error; await sleep(250); }
        }
        report.dbIdentity = identity;
        report.checks.push('Live database name and independent PostgreSQL OID verified BEFORE fixtures');

        const jwt = require('jsonwebtoken');
        const express = require('express');
        const admin = await prisma.user.create({ data: {
            email: runId + '@example.invalid', name: 'ACT Final Admin', role: 'ADMIN'
        } });
        const staff = await prisma.user.create({ data: {
            email: 'staff-' + runId + '@example.invalid', name: 'ACT Final Staff', role: 'STAFF'
        } });
        const token = id => jwt.sign({ id: id.id, email: id.email, role: id.role },
            process.env.JWT_SECRET, { expiresIn: '30m' });
        const adminToken = token(admin), staffToken = token(staff);
        require('../fixtures/act-read-harness.ts').installActReadHarness();
        const { handleRequest } = require('../src/server.ts');
        agentServer = http.createServer((req, res) =>
            handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
        const agentPort = await listen(agentServer);
        process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
        const app = express();
        app.use(express.json());
        app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
        let staleImportCalls = 0;
        let expectedStock;
        app.post('/act-stale', async (req, res) => {
            if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
                process.env.ACT_E2E_FAULT_CASE !== 'STALE_VERSION' ||
                req.body?.ingredientId !== ingredient.id || staleImportCalls) {
                return res.status(403).json({ status: 'FORBIDDEN' });
            }
            try {
                // Commit a real owned lot/version through normal ADMIN Backend API.
                const imported = await call('POST', '/api/ingredients/' + ingredient.id + '/import', {
                    requestId: randomUUID(), quantity: 1, unit: 'g', unitCost: 1,
                    batchCode: runId + '-stale', expirationDate: '2099-01-01'
                });
                assert.equal(imported.status, 200, 'Authorized stale import failed');
                staleImportCalls++;
                expectedStock = await stock();
                return res.status(200).json({ status: 'AUTHORIZED_IMPORT_COMMITTED' });
            } catch (error) {
                return res.status(500).json({ status: 'IMPORT_FAILED' });
            }
        });
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use('/api/ingredients',
            require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        const apiBase = 'http://127.0.0.1:' + await listen(apiServer);
        process.env.API_INTERNAL_BASE_URL = apiBase;
        process.env.ACT_E2E_STALE_HOOK_URL = apiBase + '/act-stale';
        const call = async (method, route, body, actor = 'ADMIN') => {
            const response = await fetch(apiBase + route, {
                method, headers: { 'content-type': 'application/json',
                    ...(actor === 'NONE' ? {} : { authorization:
                        'Bearer ' + (actor === 'ADMIN' ? adminToken : staffToken) }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(60000)
            });
            const payload = await response.json().catch(() => ({}));
            report.http.push({ method, route, actor, status: response.status,
                sessionStatus: payload.data?.sessionStatus ?? null,
                graphId: payload.data?.graph?.id ?? null,
                responseFields: Object.keys(payload.data ?? {}).slice(0, 20),
                at: new Date().toISOString() });
            return { status: response.status, data: payload.data ?? null,
                error: payload.error ?? null };
        };
        const ok = (result, status = 200) => {
            assert.equal(result.status, status, JSON.stringify(result.error));
            return result.data;
        };
        const ingredient = ok(await call('POST', '/api/ingredients', {
            sku: runId, name: runId, baseUnit: 'g', costPerBaseUnit: 1,
            minThreshold: 10, expiryClassification: 'PERISHABLE'
        }), 201);
        ok(await call('POST', '/api/ingredients/' + ingredient.id + '/import', {
            requestId: randomUUID(), quantity: 20, unit: 'g', unitCost: 1,
            batchCode: runId + '-lot', expirationDate: '2099-01-01'
        }));
        // Only test-owned ingredient on verified isolated OID can trigger faults.
        process.env.ACT_E2E_ENABLE_FAULTS = 'YES';
        process.env.ACT_E2E_FAULT_INGREDIENT_ID = ingredient.id;
        const setFault = faultName => {
            if (faultName) process.env.ACT_E2E_FAULT_CASE = faultName;
            else delete process.env.ACT_E2E_FAULT_CASE;
        };
        const actEvents = run => run.trace.filter(event => event.node === 'act_executor');
        const countStarted = (run, stepId) => actEvents(run)
            .filter(event => event.stepId === stepId && event.status === 'ACT_STARTED').length;
        const stock = () => prisma.ingredient.findUniqueOrThrow({
            where: { id: ingredient.id }, select: {
                quantity: true, reserved: true, rowVersion: true, movementCursor: true
            }
        });
        const stockBefore = await stock();
        expectedStock = stockBefore;
        const purchasesBefore = await prisma.purchaseRequest.count();
        const ordersBefore = await prisma.purchaseOrder.count();
        let seq = 0;
        const scan = async () => {
            const trigger = 'ACT_FINAL_WORKER2_' + ++seq;
            let result;
            for (let n = 0; n < 60; n++) {
                result = await call('POST', '/api/agent/scan-inventory', {
                    scope: 'INGREDIENT', ingredientIds: [ingredient.id], triggerType: trigger
                });
                if (!result.data?.activeScanSessionId) return result;
                await sleep(400);
            }
            throw new Error('SCAN_SESSION_BUSY');
        };
        const graphIdFor = data => {
            if (data?.graph?.id) return data.graph.id;
            assert.ok(data?.scanSessionId, 'No Graph and no scanSessionId in HTTP response');
            // The live read-only bridge derives this stable UUIDv5-shaped request
            // identity from the authenticated actor and Backend scan session.
            const identityHash = createHash('sha256')
                .update(JSON.stringify([admin.id, data.scanSessionId])).digest('hex');
            const requestId = [
                identityHash.slice(0, 8), identityHash.slice(8, 12),
                '5' + identityHash.slice(13, 16),
                ((parseInt(identityHash[16], 16) & 3) | 8).toString(16) + identityHash.slice(17, 20),
                identityHash.slice(20, 32)
            ].join('-');
            return createHash('sha256').update(JSON.stringify([admin.id, requestId])).digest('hex');
        };
        const checkpoint = async graphId => {
            const row = await prisma.systemSetting.findUniqueOrThrow({
                where: { key: process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY }
            });
            const state = JSON.parse(row.value).state;
            const run = state.graphRuns?.[graphId];
            assert.ok(run, 'Graph checkpoint missing');
            return { run, state };
        };
        const projection = async graphId => {
            const execution = await prisma.agentExecution.findUniqueOrThrow({
                where: { idempotencyKey: 'act:' + graphId }
            });
            const calls = await prisma.agentToolCall.findMany({
                where: { executionId: execution.id }, orderBy: { stepNo: 'asc' }
            });
            return { execution, calls };
        };
        let success;
        await caseRun('ACT-01/02/10', 'HTTP valid ordered reads, durable checkpoint and audit', async () => {
            setFault(null);
            const result = ok(await scan());
            assert.equal(result.sessionStatus, 'GRAPH_READONLY_VERIFIED',
                'Graph response absent/held: ' + JSON.stringify({
                    sessionStatus: result.sessionStatus,
                    graphReturned: Boolean(result.graph)
                }));
            assert.equal(result.graph?.source, 'LANGGRAPH_STATEGRAPH');
            assert.equal(result.graph?.checkpointDurable, true);
            const graphId = result.graph.id;
            const { run, state } = await checkpoint(graphId);
            const reads = run.trace.filter(e => e.node === 'tool_registry' &&
                e.status === 'BACKEND_READ_VALIDATED');
            assert.deepEqual(reads.map(e => e.tool),
                ['getIngredientAvailability', 'getIngredientBatches']);
            assert.equal(run.status, 'SUCCEEDED');
            assert.deepEqual(run.trace, result.graph.trace);
            assert.ok(run.executionId && state.executions[run.executionId]);
            assert.deepEqual(actEvents(run).map(e => e.status), [
                'ACT_STARTED', 'ACT_SUCCEEDED', 'ACT_STARTED', 'ACT_SUCCEEDED'
            ]);
            assert.ok(run.trace.some(e => e.node === 'act_dependency' &&
                e.status === 'PREREQUISITE_CONSUMED'));
            const projected = await projection(graphId);
            assert.equal(projected.execution.status, 'SUCCEEDED');
            assert.deepEqual(projected.calls.map(c => c.status), ['SUCCEEDED', 'SUCCEEDED']);
            const audit = await prisma.agentLog.findFirstOrThrow({
                where: { reference_id: graphId }, orderBy: { triggered_at: 'desc' }
            });
            const auditBody = JSON.parse(audit.output);
            assert.deepEqual(auditBody.trace, run.trace);
            assert.equal(auditBody.registeredBackendReads, 2);
            success = { graphId, executionId: run.executionId,
                scanSessionId: auditBody.scanSessionId, validatedReads: reads.length,
                runTrace: run.trace.map(e => ({ node: e.node, status: e.status })),
                agentLogId: audit.id, pgAgentExecutionId: projected.execution.id,
                pgToolCallIds: projected.calls.map(c => c.id) };
            assert.ok(success.scanSessionId);
            return success;
        });
        await caseRun('ACT-06', 'Cross-process terminal replay preserves graph and tool-call identity', async () => {
            assert.ok(success, 'Successful HTTP graph required');
            const projectedBefore = await projection(success.graphId);
            await close(agentServer);
            agentServer = null;
            try {
                const env = { ...process.env,
                    ACT_REPLAY_INGREDIENT: ingredient.id, ACT_REPLAY_ACTOR: admin.id,
                    ACT_REPLAY_SESSION: success.scanSessionId, ACT_REPLAY_GRAPH: success.graphId,
                    ACT_REPLAY_EXECUTION: success.executionId };
                const child = await new Promise((resolve, reject) => {
                    const childProcess = spawn(process.execPath, [__filename, '--resume-child'], {
                        cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
                    });
                    let stdout = '', stderr = '';
                    childProcess.stdout.on('data', data => { stdout += data.toString().slice(0, 20000); });
                    childProcess.stderr.on('data', data => { stderr += data.toString().slice(0, 20000); });
                    childProcess.on('error', reject);
                    childProcess.on('close', code => resolve({ code, stdout, stderr }));
                });
                assert.equal(child.code, 0, child.stderr.slice(0, 700));
                const replay = JSON.parse(child.stdout.trim().split('\n').at(-1));
                assert.equal(replay.graphId, success.graphId);
                assert.equal(replay.executionId, success.executionId);
                assert.equal(replay.status, 'SUCCEEDED');
                assert.equal(replay.registeredBackendReads, 2);
                const after = await checkpoint(success.graphId);
                assert.equal(after.run.executionId, success.executionId);
                const projectedAfter = await projection(success.graphId);
                assert.equal(projectedAfter.execution.id, projectedBefore.execution.id);
                assert.deepEqual(projectedAfter.calls.map(c => c.id),
                    projectedBefore.calls.map(c => c.id));
                return { ...replay, agentServerStoppedBeforeReplay: true,
                    existingToolCallIdsReused: true };
            } finally {
                // The remaining HTTP fault scenarios use a newly bound Agent listener.
                agentServer = http.createServer((req, res) =>
                    handleRequest(req, res).catch(() => {
                        if (!res.headersSent) res.writeHead(500);
                        res.end();
                    }));
                // The existing Backend client captures AGENT_BASE_URL at import.
                // Rebind the SAME port after process-restart verification.
                await new Promise((resolve, reject) => {
                    agentServer.once('error', reject);
                    agentServer.listen(agentPort, '127.0.0.1', resolve);
                });
                process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
            }
        });
        await caseRun('ACT-04', 'Transient 503 once, real Registry bounded recovery', async () => {
            setFault('TRANSIENT');
            const result = ok(await scan());
            setFault(null);
            assert.equal(result.sessionStatus, 'GRAPH_READONLY_VERIFIED');
            const graphId = graphIdFor(result);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'SUCCEEDED');
            assert.equal(countStarted(run, 'act-1'), 2);
            assert.ok(actEvents(run).some(e => e.status === 'ACT_RETRY_SCHEDULED' &&
                e.code === 'BACKEND_FAILURE'));
            const projected = await projection(graphId);
            assert.deepEqual(projected.calls.map(c => c.status), ['FAILED', 'SUCCEEDED', 'SUCCEEDED']);
            return { startedAttempts: countStarted(run, 'act-1'), graphId,
                pgProjection: projected.calls.map(c => ({ stepNo: c.stepNo, status: c.status })),
                trace: run.trace.map(e => ({ node: e.node, status: e.status, code: e.code })) };
        });
        await caseRun('ACT-03', 'Real Registry 5s timeout twice, fail closed', async () => {
            setFault('TIMEOUT');
            const result = await scan();
            setFault(null);
            assert.equal(result.status, 200);
            assert.equal(result.data?.sessionStatus, 'GRAPH_READONLY_HELD');
            const graphId = graphIdFor(result.data);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'HELD_POLICY');
            assert.equal(countStarted(run, 'act-1'), 2);
            assert.equal(countStarted(run, 'act-2'), 0);
            assert.ok(run.trace.some(e => e.code === 'TIMEOUT'));
            const projected = await projection(graphId);
            assert.equal(projected.execution.status, 'FAILED');
            assert.deepEqual(projected.calls.map(c => c.status), ['FAILED', 'FAILED']);
            return { startedAttempts: countStarted(run, 'act-1'), graphId,
                trace: run.trace.map(e => ({ node: e.node, status: e.status, code: e.code })) };
        });
        await caseRun('ACT-05', 'Malformed Backend projection rejected by real Registry schema', async () => {
            setFault('INVALID_OUTPUT');
            const result = ok(await scan());
            setFault(null);
            assert.equal(result.sessionStatus, 'GRAPH_READONLY_HELD');
            const graphId = graphIdFor(result);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'HELD_POLICY');
            assert.equal(countStarted(run, 'act-1'), 1);
            assert.ok(run.trace.some(e => e.code === 'INVALID_OUTPUT'));
            const projected = await projection(graphId);
            assert.equal(projected.calls.length, 1);
            return { startedAttempts: countStarted(run, 'act-1'), graphId,
                trace: run.trace.map(e => ({ node: e.node, status: e.status, code: e.code })) };
        });
        await caseRun('ACT-07', 'Stale Registry row version rejects graph', async () => {
            setFault('STALE_VERSION');
            const result = ok(await scan());
            setFault(null);
            assert.equal(result.sessionStatus, 'GRAPH_READONLY_HELD');
            const graphId = graphIdFor(result);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'HELD_POLICY');
            assert.ok(run.trace.some(e => e.code === 'STALE_CONTEXT'));
            assert.equal(countStarted(run, 'act-1'), 0);
            assert.equal(staleImportCalls, 1, 'Hook must commit exactly one authorized import');
            return { graphId, authorizedImports: staleImportCalls,
                trace: run.trace.map(e => ({ node: e.node, status: e.status, code: e.code })) };
        });
        await caseRun('ACT-09', 'Dependent batch read 404; downstream execution held', async () => {
            setFault('SECOND_STEP_NOT_FOUND');
            const result = ok(await scan());
            setFault(null);
            assert.equal(result.sessionStatus, 'GRAPH_READONLY_HELD');
            const graphId = graphIdFor(result);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'HELD_POLICY');
            assert.equal(countStarted(run, 'act-1'), 1);
            assert.equal(countStarted(run, 'act-2'), 1);
            assert.ok(run.trace.some(e => e.code === 'NOT_FOUND'));
            assert.equal(run.trace.some(e => e.node === 'backend_execution'), false);
            assert.equal(run.trace.filter(e => e.node === 'tool_registry' &&
                e.status === 'BACKEND_READ_VALIDATED').length, 1);
            const firstProjection = await projection(graphId);
            assert.equal(firstProjection.execution.status, 'FAILED');
            assert.deepEqual(firstProjection.calls.map(c => c.status), ['SUCCEEDED', 'FAILED']);
            assert.ok(run.executionId && result.scanSessionId);
            const childEnv = {
                ...process.env, ACT_REPLAY_CASE: 'HELD_RECOVERY',
                ACT_REPLAY_INGREDIENT: ingredient.id, ACT_REPLAY_ACTOR: admin.id,
                ACT_REPLAY_SESSION: result.scanSessionId, ACT_REPLAY_GRAPH: graphId,
                ACT_REPLAY_EXECUTION: run.executionId
            };
            delete childEnv.ACT_E2E_FAULT_CASE;
            const child = await new Promise((resolve, reject) => {
                const freshNode = spawn(process.execPath, [__filename, '--resume-child'], {
                    cwd: process.cwd(), env: childEnv, windowsHide: true,
                    stdio: ['ignore', 'pipe', 'pipe']
                });
                let stdout = '', stderr = '';
                freshNode.stdout.on('data', chunk => { stdout += chunk.toString().slice(0, 20000); });
                freshNode.stderr.on('data', chunk => { stderr += chunk.toString().slice(0, 20000); });
                freshNode.on('error', reject);
                freshNode.on('close', code => resolve({ code, stdout, stderr }));
            });
            assert.equal(child.code, 0, child.stderr.slice(0, 1000));
            const replay = JSON.parse(child.stdout.trim().split('\n').at(-1));
            assert.equal(replay.phase, 'HELD_RECOVERY');
            assert.equal(replay.graphId, graphId);
            const final = await checkpoint(graphId);
            assert.equal(final.run.status, 'SUCCEEDED');
            const afterProjection = await projection(graphId);
            assert.equal(afterProjection.execution.id, firstProjection.execution.id);
            assert.equal(afterProjection.execution.status, 'SUCCEEDED');
            assert.ok(afterProjection.calls.length > firstProjection.calls.length);
            assert.deepEqual(afterProjection.calls.slice(0, firstProjection.calls.length).map(c => c.id),
                firstProjection.calls.map(c => c.id));
            return { graphId, originalHold: { status: run.status,
                firstCycleToolCalls: firstProjection.calls.map(c => ({
                    id: c.id, status: c.status, stepNo: c.stepNo
                })) }, newProcessRecovery: replay,
                trace: run.trace.map(e => ({ node: e.node, status: e.status, code: e.code })) };
        });
        await caseRun('ACT-08', 'HTTP anonymous and STAFF denied before Graph dispatch', async () => {
            setFault(null);
            const before = await prisma.agentExecution.count({
                where: { idempotencyKey: { startsWith: 'act:' } }
            });
            const denied = await call('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [ingredient.id], triggerType: 'ACT_DENIED'
            }, 'NONE');
            const staffDenied = await call('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [ingredient.id], triggerType: 'ACT_DENIED'
            }, 'STAFF');
            assert.equal(denied.status, 401);
            assert.equal(staffDenied.status, 403);
            const after = await prisma.agentExecution.count({
                where: { idempotencyKey: { startsWith: 'act:' } }
            });
            assert.equal(after, before);
            return { anonymous: denied.status, staff: staffDenied.status,
                newGraphExecutions: after - before };
        });
        await caseRun('ACT-WRITE-BOUNDARY', 'Only explicitly authorized isolated stale fixture changes stock', async () => {
            setFault(null);
            const stockAfter = await stock();
            assert.deepEqual(stockAfter, expectedStock);
            assert.equal(await prisma.purchaseRequest.count(), purchasesBefore);
            assert.equal(await prisma.purchaseOrder.count(), ordersBefore);
            if (staleImportCalls) {
                assert.equal(staleImportCalls, 1);
                assert.equal(Number(stockAfter.quantity) - Number(stockBefore.quantity), 1);
                assert.ok(stockAfter.rowVersion > stockBefore.rowVersion);
                assert.notEqual(String(stockAfter.movementCursor), String(stockBefore.movementCursor));
            }
            return { stockBefore: {
                quantity: String(stockBefore.quantity), reserved: String(stockBefore.reserved),
                rowVersion: stockBefore.rowVersion, movementCursor: String(stockBefore.movementCursor)
            }, stockAfter: {
                quantity: String(stockAfter.quantity), reserved: String(stockAfter.reserved),
                rowVersion: stockAfter.rowVersion, movementCursor: String(stockAfter.movementCursor)
            }, authorizedIsolatedImports: staleImportCalls,
                unexpectedInventoryWrites: false, purchaseRequestDelta: 0, purchaseOrderDelta: 0 };
        });
    } catch (error) {
        report.fatalError = compactError(error);
        process.exitCode = 1;
    } finally {
        try { await close(apiServer); await close(agentServer);
            if (prisma) await prisma.$disconnect(); }
        catch (error) { report.closeError = compactError(error); process.exitCode = 1; }
        if (ownsProxy()) {
            try { docker(['stop', '--time', '2', proxyName]); report.proxyRemoved = true; }
            catch (error) { report.proxyCleanupError = compactError(error); process.exitCode = 1; }
        } else if (proxyOwned) {
            report.limitations.push('Proxy ownership mismatch; cleanup refused');
        }
        report.completedAt = new Date().toISOString();
        report.result = report.fatalError || report.cases.some(c => c.verdict === 'FAIL') ?
            'FAIL' : 'PASS';
        fs.mkdirSync(OUT_DIR, { recursive: true });
        fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
        console.log(JSON.stringify({
            runId, result: report.result, path: outputPath, database: report.dbIdentity,
            cases: report.cases.map(c => ({ id: c.id, verdict: c.verdict })),
            fatalError: report.fatalError, proxyRemoved: report.proxyRemoved
        }));
    }
}
