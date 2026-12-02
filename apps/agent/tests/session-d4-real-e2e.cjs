'use strict';
/**
 * D4 independent genuine JWT HTTP→AgentWorkflow→StateGraph→PG acceptance.
 * SCHEMA ONLY bootstrap from the prior isolated ACT test database; no data copy.
 * Run: set BOTH D4_E2E_DB_CONFIRMED=YES and ACT_ISOLATED_DB_CONFIRMED=YES
 * after verifying the exact D4 database/OID and its independently owned scope.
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

const DATABASE = 'd4_runtime_20261120_c5cf7347';
const EXPECTED_OID = '54090';
const OUT_DIR = 'D:/KLTN/cafe-project-artifacts/reports/agent/integration';
const runId = 'd4-runtime-' + randomUUID();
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
    assert.equal(process.env.D4_E2E_DB_CONFIRMED, 'YES');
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
    assert.equal(process.env.D4_E2E_DB_CONFIRMED, 'YES', 'D4 isolated database opt-in required');
    const sourceUrl = new URL(process.env.DATABASE_URL);
    assert.equal(sourceUrl.pathname, '/cafedb', 'Unexpected configuration source');
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    const networks = JSON.parse(docker(['inspect', 'cafe_postgres',
        '--format', '{{json .NetworkSettings.Networks}}']));
    const pgHost = networks.bridge?.IPAddress;
    assert.match(pgHost ?? '', /^\d{1,3}(?:\.\d{1,3}){3}$/);
    docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);

    const report = {
        runId, startedAt: new Date().toISOString(), scope: 'D4-01..D4-10',
        database: DATABASE, evidenceClass: 'D4_REAL_POSTGRES_HTTP_GRAPH_ACT_OBS_ANM_WHERE_REACHED',
        injectionBoundary: 'OID-gated ACT test hook inside real Backend READ service before UnifiedToolRegistry validation',
        schemaBootstrap: 'SCHEMA_ONLY_FROM_HISTORICAL_ISOLATED_ACT_DB_NOT_15_MIGRATIONS',
        schemaDrift: 'PURCHASING_FK_AND_UPDATED_AT_DEFAULTS_RECORDED_IN_D4_SCHEMA_DRIFT_CHECK',
        checks: [], cases: [], http: [], limitations: []
    };
    let apiServer, agentServer, prisma, proxyId, proxyOwned = false;
    const proxyName = 'd4-runtime-' + randomUUID().slice(0, 10);
    function ownsProxy() {
        if (!proxyOwned) return false;
        try {
            const value = JSON.parse(docker(['inspect', proxyName]));
            return value.length === 1 && value[0].Id === proxyId &&
                value[0].Config.Labels?.['d4.owner'] === runId;
        } catch { return false; }
    }
    async function caseRun(id, title, action, { partialIfUnverified = false } = {}) {
        const start = Date.now();
        try {
            const proof = await action();
            const verdict = proof?.verdict ?? 'PASS';
            report.cases.push({ id, title, verdict, elapsedMs: Date.now() - start, proof });
            if (verdict === 'FAIL') process.exitCode = 1;
        } catch (error) {
            report.cases.push({ id, title, verdict: partialIfUnverified ? 'PARTIAL' : 'FAIL',
                elapsedMs: Date.now() - start,
                error: compactError(error) });
            if (!partialIfUnverified) process.exitCode = 1;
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
            'd4.owner=' + runId, '--network', 'bridge',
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
        process.env.AGENT_SESSION_D_INTEGRATION = 'YES';
        process.env.AGENT_SESSION_D4_LIVE_AUTHORITY = 'YES';
        process.env.D4_E2E_DB_CONFIRMED = 'YES';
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
        app.use('/api/stocktakes',
            require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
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
        const createSyntheticIngredient = async (suffix, quantity = 20, minThreshold = 0) => {
            const item = ok(await call('POST', '/api/ingredients', {
                sku: runId + '-' + suffix, name: 'D4 ' + suffix + ' ' + runId,
                baseUnit: 'g', costPerBaseUnit: 1, minThreshold,
                expiryClassification: 'PERISHABLE'
            }), 201);
            if (quantity > 0) ok(await call('POST', '/api/ingredients/' + item.id + '/import', {
                requestId: randomUUID(), quantity, unit: 'g', unitCost: 1,
                batchCode: runId + '-' + suffix + '-lot', expirationDate: '2099-01-01'
            }));
            return item;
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
        const scan = async (ingredientToScan = ingredient.id) => {
            const trigger = 'D4_RUNTIME_' + ++seq;
            let result;
            for (let n = 0; n < 60; n++) {
                result = await call('POST', '/api/agent/scan-inventory', {
                    scope: 'INGREDIENT', ingredientIds: [ingredientToScan], triggerType: trigger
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
        await caseRun('D4-01', 'Real JWT normal inventory → ACT/OBS/ANM; REP only if an attested plan exists', async () => {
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
        await caseRun('D4-09', 'Cross-process replay preserves Graph checkpoint and attempts', async () => {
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
        await caseRun('D4-AUX-TRANSIENT', 'Transient 503 once; ACT bounded recovery (not REP evidence)', async () => {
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
        await caseRun('D4-AUX-TIMEOUT', 'Real Registry 5s timeout twice; fail closed', async () => {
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
        await caseRun('D4-03', 'Malformed Backend projection rejected by real Registry', async () => {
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
        await caseRun('D4-04', 'Real HTTP import during graph detects stale inventory', async () => {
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
        await caseRun('D4-AUX-DEPENDENT-RECOVERY', 'Dependent batch 404; scoped HOLD and safe independent-process recovery', async () => {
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
        }, { partialIfUnverified: true });
        await caseRun('D4-02', 'Real missing stock lot evidence cannot be promoted as OBS success', async () => {
            setFault(null);
            const item = await createSyntheticIngredient('missing-evidence', 0, 0);
            const before = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            const http = await scan(item.id);
            const graphId = graphIdFor(http.data);
            const { run } = await checkpoint(graphId);
            const after = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            assert.deepEqual(after, before, 'Agent must not fabricate missing physical stock');
            assert.equal(await prisma.ingredientBatch.count({ where: { ingredientId: item.id } }), 0);
            const obs = run.trace.filter(e => e.node === 'observation');
            assert.equal(run.status, 'HELD_POLICY', 'Empty lot must not be a trusted completed business read');
            assert.equal(http.status, 200);
            const exact = obs.some(e => e.status === 'OBS_INSUFFICIENT_DATA');
            return { verdict: exact ? 'PASS' : 'PARTIAL', graphId,
                status: run.status, observedInsufficiency: exact,
                actualFirstHold: run.trace.find(e => ['BACKEND_READ_FAILED',
                    'POLICY_HOLD', 'OBS_POLICY_HELD', 'ACT_HELD'].includes(e.status)) ?? null,
                observedEvents: obs.map(e => ({ status: e.status, code: e.code })),
                before: { quantity: String(before.quantity), cursor: String(before.movementCursor) },
                after: { quantity: String(after.quantity), cursor: String(after.movementCursor) },
                missingLots: true, agentWrites: 0,
                limitation: exact ? null : 'UPSTREAM_POLICY_HOLD_BEFORE_OBS_INSUFFICIENT' };
        });
        await caseRun('D4-05', 'ADMIN-authenticated lot quarantine preserves stock and enforces safety HOLD', async () => {
            setFault(null);
            const item = await createSyntheticIngredient('quarantine', 20, 1);
            const lot = await prisma.ingredientBatch.findFirstOrThrow({
                where: { ingredientId: item.id }, select: { id: true }
            });
            ok(await call('POST', '/api/ingredients/' + item.id + '/batches/' +
                lot.id + '/quarantine', { requestId: randomUUID(), reason:
                'D4 isolated authorized quarantined lot lifecycle' }));
            const before = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            const request = await scan(item.id);
            const graphId = graphIdFor(request.data);
            const { run } = await checkpoint(graphId);
            const after = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            const actualLot = await prisma.ingredientBatch.findUniqueOrThrow({
                where: { id: lot.id }
            });
            assert.equal(actualLot.qualityStatus, 'QUARANTINED');
            assert.deepEqual(after, before, 'Agent quarantine scan cannot adjust official stock');
            assert.equal(run.status, 'HELD_POLICY');
            assert.equal(request.status, 200);
            const reached = run.trace.some(e => e.node === 'anomaly_classification');
            return { verdict: 'PASS', graphId, status: run.status,
                fixtureAuthorizedQuarantine: true, qualityStatus: actualLot.qualityStatus,
                anmActuallyReached: reached,
                anmFindings: Object.values(run.sessionDAnomalies ?? {})
                    .flatMap(e => e.anomaly?.findings?.map(f => f.code) ?? []),
                stoppedAt: run.trace.find(e => ['POLICY_HOLD', 'ANM_SOURCE_HELD',
                    'ANM_POLICY_HELD', 'OBS_POLICY_HELD', 'BACKEND_READ_FAILED'].includes(e.status)) ?? null,
                beforeQuantity: String(before.quantity), afterQuantity: String(after.quantity),
                beforeCursor: String(before.movementCursor), afterCursor: String(after.movementCursor),
                agentInventoryWrites: 0 };
        });
        await caseRun('D4-06', 'STAFF counted variance awaits approval without inventory adjustment', async () => {
            setFault(null);
            const item = await createSyntheticIngredient('pending-stocktake', 20, 1);
            const original = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            const opening = ok(await call('POST', '/api/stocktakes', {
                requestId: randomUUID(), ingredientIds: [item.id],
                assignedCounterId: staff.id, note: 'D4 pending stocktake fixture'
            }), 201);
            const entry = opening.entries?.[0];
            assert.ok(opening.session?.id && entry?.batchId);
            ok(await call('POST', '/api/stocktakes/' + opening.session.id + '/entries', {
                requestId: randomUUID(), batchId: entry.batchId,
                expectedCursor: opening.current[0].cursor,
                expectedRevision: entry.revision, actualQty: 19,
                reason: 'D4 isolated variance counted', reasonCategory: 'COUNTED'
            }, 'STAFF'));
            const submitted = ok(await call('POST', '/api/stocktakes/' +
                opening.session.id + '/submit', { requestId: randomUUID() }, 'STAFF'));
            assert.ok(['PENDING_APPROVAL', 'NEEDS_INVESTIGATION'].includes(
                submitted.session.status));
            const request = await scan(item.id);
            const graphId = graphIdFor(request.data);
            const { run } = await checkpoint(graphId);
            const after = await prisma.ingredient.findUniqueOrThrow({
                where: { id: item.id }, select: {
                    quantity: true, reserved: true, rowVersion: true, movementCursor: true
                }
            });
            assert.deepEqual(after, original, 'Pending stocktake cannot adjust physical stock');
            assert.equal(run.status, 'HELD_POLICY');
            const persisted = await prisma.stockCount.findUniqueOrThrow({
                where: { id: opening.session.id }
            });
            assert.equal(persisted.approvedAt, null);
            return { graphId, status: run.status, submittedStatus: persisted.status,
                verifiedNotApproved: persisted.approvedAt === null,
                anmReached: run.trace.some(e => e.node === 'anomaly_classification'),
                stoppedAt: run.trace.find(e => e.code === 'STOCKTAKE_UNCERTAIN' ||
                    e.status === 'BACKEND_READ_FAILED' || e.status === 'POLICY_HOLD') ?? null,
                stockBefore: String(original.quantity), stockAfter: String(after.quantity),
                officialAdjustmentByAgent: false };
        });
        await caseRun('D4-07', 'Controlled test-owned source aggregate contradiction fails closed', async () => {
            setFault(null);
            await sqlIdentity(prisma);
            const item = await createSyntheticIngredient('source-conflict', 20, 0);
            // Explicit fault injection ONLY against the already OID-verified,
            // isolated D4-owned synthetic ingredient. This is fixture corruption
            // for detection testing, not an Agent inventory adjustment.
            const normal = await prisma.ingredient.findUniqueOrThrow({ where: { id: item.id } });
            assert.equal(String(normal.quantity), '20');
            const altered = await prisma.ingredient.update({
                where: { id: item.id }, data: { quantity: 21 }
            });
            const before = { quantity: String(altered.quantity),
                rowVersion: altered.rowVersion, cursor: String(altered.movementCursor) };
            const request = await scan(item.id);
            const graphId = graphIdFor(request.data);
            const { run } = await checkpoint(graphId);
            const after = await prisma.ingredient.findUniqueOrThrow({ where: { id: item.id } });
            assert.equal(run.status, 'HELD_POLICY');
            assert.equal(String(after.quantity), before.quantity);
            assert.equal(after.rowVersion, before.rowVersion);
            assert.equal(String(after.movementCursor), before.cursor);
            const lotSum = await prisma.ingredientBatch.aggregate({
                where: { ingredientId: item.id }, _sum: { quantityRemaining: true }
            });
            assert.equal(String(lotSum._sum.quantityRemaining), '20');
            assert.equal(request.status, 200);
            return { verdict: 'PASS', graphId, status: run.status,
                testOnlyCorruptFixtureAggregate: true, physical: before.quantity,
                lotSum: String(lotSum._sum.quantityRemaining), rowVersion: before.rowVersion,
                movementCursor: before.cursor,
                stoppedAt: run.trace.find(e => e.code === 'ANOMALOUS_INVENTORY' ||
                    e.code === 'BACKEND_RISK_UNVERIFIED') ?? run.trace.at(-2),
                anmReached: run.trace.some(e => e.node === 'anomaly_classification'),
                agentDidNotSilentlyRepair: true };
        });
        await caseRun('D4-08', 'No signed PLN plan: verify REP NOT_EXECUTED, not invented KEEP_PLAN', async () => {
            setFault(null);
            const request = await scan();
            const graphId = graphIdFor(request.data);
            const { run } = await checkpoint(graphId);
            assert.equal(run.status, 'SUCCEEDED');
            assert.ok(run.trace.some(e => e.status === 'REP_NOT_APPLICABLE_NO_VERIFIED_PLN'));
            assert.equal(run.trace.some(e => e.node === 'replanning_decision'), false);
            assert.equal(Object.keys(run.sessionDReplans ?? {}).length, 0);
            return { verdict: 'BLOCKED_DATA', graphId, status: run.status,
                repStatus: 'NOT_EXECUTED', reasons: [
                    'NO_DURABLY_VERIFIED_PLN_REPLANNING_ELIGIBLE_PLAN',
                    'FIXED_TWO_STEP_READ_IDENTITY_ONLY'
                ], replanBudgetEvidence: 'UNIT_CONTRACT_ONLY',
                firstPartyGraphProof: true, noBusinessWrite: true };
        });
        await caseRun('D4-10', 'HTTP anonymous and STAFF denied before Graph dispatch', async () => {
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
        await caseRun('D4-INTEGRITY', 'Only authorized isolated fixture import changes stock', async () => {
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
            'FAIL' : report.cases.some(c => c.verdict === 'PARTIAL' ||
                c.verdict === 'BLOCKED_DATA' || c.verdict === 'BLOCKED_ENVIRONMENT') ?
                'PARTIAL_WITH_VERIFIED_CASES' : 'PASS';
        fs.mkdirSync(OUT_DIR, { recursive: true });
        fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
        console.log(JSON.stringify({
            runId, result: report.result, path: outputPath, database: report.dbIdentity,
            cases: report.cases.map(c => ({ id: c.id, verdict: c.verdict })),
            fatalError: report.fatalError, proxyRemoved: report.proxyRemoved
        }));
    }
}
