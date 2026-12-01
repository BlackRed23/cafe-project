'use strict';
/**
 * D4 independent genuine JWT HTTPâ†’AgentWorkflowâ†’StateGraphâ†’PG acceptance.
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

const DATABASE = 'milk_uat_20261121_004522';
const EXPECTED_OID = '58067';
const OUT_DIR = 'D:/KLTN/cafe-project-artifacts/reports/agent/final-acceptance/run-20261121-120918-part-iv-safe-analysis-v2/raw';
const runId = 'milk-partiv-' + randomUUID();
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
        runId, startedAt: new Date().toISOString(), scope: 'PART-IV-MILK-AUTHENTICATED-WORKFLOW',
        database: DATABASE, evidenceClass: 'D4_REAL_POSTGRES_HTTP_GRAPH_ACT_OBS_ANM_WHERE_REACHED',
        injectionBoundary: 'OID-gated ACT test hook inside real Backend READ service before UnifiedToolRegistry validation',
        schemaBootstrap: 'SCHEMA_ONLY_FROM_SHARED_CAFEDB_READONLY_NEW_ISOLATED_DATABASE',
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
        process.env.AGENT_GRAPH_STOCKTAKE_SCENARIOS = 'YES';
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
                baseUnit: 'ml', costPerBaseUnit: 1, minThreshold,
                expiryClassification: 'PERISHABLE'
            }), 201);
            if (quantity > 0) ok(await call('POST', '/api/ingredients/' + item.id + '/import', {
                requestId: randomUUID(), quantity, unit: 'ml', unitCost: 1,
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
        await caseRun('MILK-PART-IV', 'Actual JWT -> AgentWorkflow -> LangGraph with pending stocktake', async () => {
            setFault(null);
            const item = await createSyntheticIngredient('milk-confirmed-12l', 12000, 15000);
            const before = await prisma.ingredient.findUniqueOrThrow({where:{id:item.id},
                select:{quantity:true,reserved:true,rowVersion:true,movementCursor:true}});
            assert.equal(String(before.quantity),'12000');
            const countBefore = {
                pr: await prisma.purchaseRequest.count(),
                po: await prisma.purchaseOrder.count(),
                approvals: await prisma.agentPurchaseProposal.count(),
                agentLog: await prisma.agentLog.count()
            };
            const opening = ok(await call('POST','/api/stocktakes',{
                requestId:randomUUID(),ingredientIds:[item.id],assignedCounterId:staff.id,
                note:'Part IV confirmed 12 L and pending -3 L stocktake'
            }),201);
            const entry = opening.entries?.[0];
            assert.ok(opening.session?.id && entry?.batchId);
            const counted = ok(await call('POST','/api/stocktakes/'+opening.session.id+'/entries',{
                requestId:randomUUID(), batchId:entry.batchId,
                expectedCursor:opening.current[0].cursor,
                expectedRevision:entry.revision, actualQty:9000,
                reason:'Part IV 9 L what-if, not official', reasonCategory:'COUNTED'
            },'STAFF'));
            const submitted=ok(await call('POST','/api/stocktakes/'+opening.session.id+'/submit',
                {requestId:randomUUID()},'STAFF'));
            assert.ok(['PENDING_APPROVAL','NEEDS_INVESTIGATION'].includes(submitted.session.status));
            const response=await scan(item.id);
            assert.equal(response.status,200);
            const graphId=graphIdFor(response.data);
            const {run,state}=await checkpoint(graphId);
            const after=await prisma.ingredient.findUniqueOrThrow({where:{id:item.id},
                select:{quantity:true,reserved:true,rowVersion:true,movementCursor:true}});
            assert.deepEqual(after,before,'Pending -3 L must NEVER mutate official inventory');
            const stocktake=await prisma.stockCount.findUniqueOrThrow({where:{id:opening.session.id}});
            assert.equal(stocktake.approvedAt,null);
            const countAfter={
                pr:await prisma.purchaseRequest.count(),po:await prisma.purchaseOrder.count(),
                approvals:await prisma.agentPurchaseProposal.count(),
                agentLog:await prisma.agentLog.count()
            };
            assert.equal(countAfter.pr,countBefore.pr);
            assert.equal(countAfter.po,countBefore.po);
            assert.equal(countAfter.approvals,countBefore.approvals);
            assert.ok(countAfter.agentLog>=countBefore.agentLog);
            assert.equal(String(after.quantity),'12000');
            assert.equal(run.status,'HELD_POLICY');
            assert.ok(run.trace.length,'Actual graph had no trace');
            const toolEvents=run.trace.filter(e=>e.node==='stocktake_scenario_tool_registry');
            const traceNodes=[...new Set(run.trace.map(e=>e.node))];
            const scenarioEvents = run.trace.filter(e => e.node === 'stocktake_scenario_analysis' &&
                e.status === 'SCENARIO_ANALYSIS_VERIFIED');
            assert.equal(scenarioEvents.length, 1, 'Actual Graph must calculate the read-only scenario');
            const scenario = scenarioEvents[0].scenarioAnalysis;
            assert.ok(scenario && scenario.businessExecution === 'HELD_POLICY');
            assert.equal(scenario.originalHoldReason, 'STOCKTAKE_UNCERTAIN');
            assert.equal(scenario.targetBasis, 'INGREDIENT_MIN_THRESHOLD_NOT_FORECAST');
            assert.equal(scenario.confirmed.stockBase, '12000');
            assert.equal(scenario.confirmed.shortageBase, '3000');
            assert.equal(scenario.hypothetical.stockBase, '9000');
            assert.equal(scenario.hypothetical.shortageBase, '6000');
            assert.equal(scenario.targetBase, '15000');
            assert.equal(scenario.sourceVersion.rowVersion, before.rowVersion);
            assert.equal(scenario.sourceVersion.movementCursor, String(before.movementCursor));
            assert.equal(scenario.stocktakeId, opening.session.id);
            assert.equal(scenario.planningStatus, 'NOT_EXECUTED');
            assert.deepEqual(scenario.verifiedReadTools,
                ['getIngredientAvailability', 'getIngredientBatches']);
            assert.equal(run.trace.filter(e => e.node === 'stocktake_scenario_tool_registry' &&
                e.status === 'BACKEND_READ_VALIDATED').length, 2);
            assert.ok(!run.trace.some(e => ['planner','backend_execution','human_approval'].includes(e.node)));
            assert.ok(!run.executionId, 'No business plan/execution may be invented');
            const independentEntries = await prisma.stocktakeEntry.findMany({
                where: { stockCountId: opening.session.id, ingredientId: item.id },
                select: { observedQty: true, varianceQty: true, revision: true, observedCursor: true }
            });
            assert.equal(independentEntries.length, 1);
            assert.equal(independentEntries[0].observedQty.toString(), '9000');
            assert.equal(independentEntries[0].varianceQty.toString(), '-3000');
            const persistedAudit = await prisma.agentLog.findFirstOrThrow({
                where: { reference_id: graphId }, orderBy: { triggered_at: 'desc' }
            });
            assert.deepEqual(JSON.parse(persistedAudit.output).trace, run.trace);
            const evidence={
                graphId,executionId:run.executionId??null,
                status:run.status,traceNodes,toolEvents,
                registeredToolNames:toolEvents.map(x=>x.tool).filter(Boolean),
                stop:run.trace.find(e=>e.code==='STOCKTAKE_UNCERTAIN'||
                    e.status==='BACKEND_READ_FAILED'||e.status==='POLICY_HOLD')??null,
                stocktakeId:stocktake.id,stocktakeStatus:stocktake.status,
                officialQtyBeforeMl:String(before.quantity),officialQtyAfterMl:String(after.quantity),
                hypotheticalQtyMl:'9000',confirmedPreliminaryShortageMl:'3000',
                hypotheticalPreliminaryShortageMl:'6000',
                // Business arithmetic is an external expectation: do not label it a Graph calculation.
                calculationsEmittedByGraph:true, scenarioAnalysis:scenario, independentEntries:independentEntries.map(e=>({ observedQty:e.observedQty.toString(),varianceQty:e.varianceQty.toString(),revision:e.revision,observedCursor:String(e.observedCursor) })),
                sourceBefore:{rowVersion:before.rowVersion,movementCursor:String(before.movementCursor)},
                sourceAfter:{rowVersion:after.rowVersion,movementCursor:String(after.movementCursor)},
                countsBefore:countBefore,countsAfter:countAfter,
                checkpointDurable:Boolean(state.graphRuns?.[graphId]),
                actor:admin.id, backendStatus:response.data?.sessionStatus,
                graphTrace:run.trace
            };
            fs.writeFileSync(path.join(OUT_DIR,'milk-runtime-evidence.json'),JSON.stringify(evidence,null,2));
            return {verdict:'PARTIAL', graphId,status:run.status, stoppedAt:evidence.stop,
                toolNames:evidence.registeredToolNames,traceNodes,
                stockBefore:evidence.officialQtyBeforeMl,stockAfter:evidence.officialQtyAfterMl,
                sourceBefore:evidence.sourceBefore,sourceAfter:evidence.sourceAfter,
                stocktakeStatus:stocktake.status,checkpointDurable:evidence.checkpointDurable,
                noUnauthorizedPRPO:true,calculationReachedGraph:true,
                blocker:'FULL_PLN_AND_PURCHASING_WRITE_NOT_EXECUTED_SAFE_HOLD' 
            };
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

