'use strict';
// Opt-in actual Prisma/PostgreSQL rollback acceptance on existing cafedb.
// The test creates its own temporary TCP proxy and leaves no database fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const Module = require('node:module');
const ts = require('typescript');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
const docker = (args, timeout = 20000) => execFileSync('docker', args, {
    encoding: 'utf8', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
}).trim();
const runId = 'agent-pg-rollback-' + randomUUID();
const checkpointKey = 'agent.workflow.checkpoint.v1.' + runId;
const proxyName = 'cafe-agent-checkpoint-owned-' + randomUUID().slice(0, 9);
const output = {
    runId, at: new Date().toISOString(), database: 'cafedb', evidence: 'REAL_PRISMA_PG_ROLLBACK',
    productionEnabled: false, status: 'NOT_RUN', checks: [],
    limitations: [
        'Checkpoint and graph execution verified inside a rolled-back serializable transaction',
        'Durability across committed PostgreSQL transactions/process crashes is unit-tested only',
        'No Backend PurchaseProposal approval, PR/PO execution, SMTP or payment tested',
        'AgentLog audit and native LangGraph thread snapshot restoration not verified'
    ],
    sources: [
        'apps/agent/src/repositories/postgres-agent.repository.ts',
        'apps/agent/src/workflows/orchestration/agent-workflow.ts',
        'apps/agent/src/workflows/orchestration/agent-langgraph.ts'
    ],
    measurements: {}, proxy: { name: proxyName, owned: true, removed: false }
};
const reportDirectory = 'D:/KLTN/cafe-project-artifacts/reports/agent';
const report = () => {
    fs.mkdirSync(reportDirectory, { recursive: true });
    fs.writeFileSync(reportDirectory + '/' + runId + '.json', JSON.stringify(output, null, 2));
};
const unusedPort = () => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        server.close(() => resolve(port));
    });
});
const ready = async port => {
    for (let attempt = 0; attempt < 35; ++attempt) {
        try {
            await new Promise((resolve, reject) => {
                const socket = net.connect(port, '127.0.0.1');
                socket.once('connect', () => { socket.end(); resolve(); });
                socket.once('error', reject);
                socket.setTimeout(500, () => socket.destroy(Error('PROXY_TIMEOUT')));
            });
            return true;
        } catch { await new Promise(resolve => setTimeout(resolve, 200)); }
    }
    return false;
};
const ROLLBACK = new Error('EXPECTED_TEST_ROLLBACK');
async function main() {
    assert.equal(process.env.AGENT_CAFEDB_ROLLBACK_CHECK, 'YES');
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.pathname, '/cafedb', 'Only existing cafedb permitted');
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    const networks = JSON.parse(docker(['inspect', 'cafe_postgres', '--format',
        '{{json .NetworkSettings.Networks}}']));
    const address = networks.bridge?.IPAddress;
    assert.match(address ?? '', /^\d{1,3}(?:\.\d{1,3}){3}$/);
    const port = await unusedPort();
    output.proxy.hostPort = port;
    const server = [
        'const net=require("node:net");',
        'net.createServer(c=>{const r=net.connect(5432,process.env.PROXY_DB_IP);',
        'c.on("error",()=>r.destroy());r.on("error",()=>c.destroy());',
        'c.pipe(r);r.pipe(c);}).listen(15432,"0.0.0.0");'
    ].join('');
    let started = false, prisma;
    try {
        docker(['run', '--rm', '-d', '--name', proxyName, '--network', 'bridge',
            '-p', '127.0.0.1:' + port + ':15432', '-e', 'PROXY_DB_IP=' + address,
            '--entrypoint', 'node', 'cafe-agent:local', '-e', server], 25000);
        started = true;
        assert.equal(await ready(port), true, 'Owned proxy not reachable');
        url.hostname = '127.0.0.1';
        url.port = String(port);
        process.env.DATABASE_URL = url.toString();
        const previous = Module._extensions['.ts'];
        Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText, file);
        let PostgresAgentRepository, AgentWorkflow;
        try {
            ({ PostgresAgentRepository } = require('../src/repositories/postgres-agent.repository.ts'));
            ({ AgentWorkflow } = require('../src/workflows/orchestration/agent-workflow.ts'));
            ({ prisma } = require('@cafe-project/database'));
        } finally {
            if (previous) Module._extensions['.ts'] = previous;
            else delete Module._extensions['.ts'];
        }
        const name = await prisma.$queryRaw`SELECT current_database() AS name`;
        assert.equal(name[0].name, 'cafedb');
        output.measurements.databaseIdentity = name[0].name;
        output.checks.push('Real Prisma connection verified actual cafedb');
        assert.equal(await prisma.systemSetting.findUnique({ where: { key: checkpointKey } }), null);
        output.measurements.checkpointBefore = 0;
        let reachedRollback = false;
        try {
            await prisma.$transaction(async tx => {
                const store = new PostgresAgentRepository({ $transaction: async work => work(tx) }, checkpointKey);
                await store.atomic(s => {
                    s.sequence++;
                    s.graphRuns[runId] = {
                        requestId: randomUUID(), actorId: 'test-principal', inputHash: 'test-input',
                        status: 'AWAITING_APPROVAL', trace: [{ node: 'human_approval', edge: 'audit',
                            status: 'AWAITING_HUMAN_APPROVAL', at: new Date().toISOString() }],
                        startedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
                    };
                });
                const restarted = new PostgresAgentRepository({ $transaction: async work => work(tx) }, checkpointKey);
                assert.equal((await restarted.atomic(s => s.graphRuns[runId])).status, 'AWAITING_APPROVAL');
                const row = await tx.systemSetting.findUniqueOrThrow({ where: { key: checkpointKey } });
                const envelope = JSON.parse(row.value);
                assert.equal(envelope.version, 1);
                assert.match(envelope.digest, /^[0-9a-f]{64}$/);
                assert.deepEqual(await restarted.atomic(s => s.permissions), {});
                output.measurements.checkpointInsideTransaction = 1;
                output.measurements.checkpointEnvelopeVersion = envelope.version;
                output.measurements.envelopeHashVerified = /^[0-9a-f]{64}$/.test(envelope.digest);
                output.checks.push('Real Prisma INSERT/SELECT FOR UPDATE/UPDATE/readback');
                output.checks.push('Exact graph identity and node trace; zero seeded permissions');
                // Run the real StateGraph with actual Prisma inventory reads.
                // The business adapter has no write capability and the graph's
                // strict allowlist denies all purchase/approval tools.
                const admin = await tx.user.findFirst({
                    where: { role: 'ADMIN', isActive: true }, select: { id: true }
                });
                const ingredient = await tx.ingredient.findFirst({
                    where: { isActive: true, deletedAt: null },
                    select: { id: true, quantity: true, reserved: true, rowVersion: true, minThreshold: true }
                });
                assert.ok(admin && ingredient, 'A real ADMIN and active ingredient are needed');
                const beforePR = await tx.purchaseRequest.count(), beforePO = await tx.purchaseOrder.count();
                let readInvocations = 0, purchaseAttempts = 0;
                const readPort = {
                    authorize: async (actor, permission) => {
                        const user = await tx.user.findUnique({
                            where: { id: actor }, select: { isActive: true, role: true }
                        });
                        if (!user?.isActive || user.role !== 'ADMIN' ||
                            !['agent.run', 'inventory.read'].includes(permission)) throw new Error('FORBIDDEN');
                        return user;
                    },
                    inventory: async actor => {
                        await readPort.authorize(actor, 'inventory.read');
                        readInvocations++;
                        const row = await tx.ingredient.findUniqueOrThrow({
                            where: { id: ingredient.id }, select: {
                                id: true, quantity: true, reserved: true, rowVersion: true
                            }
                        });
                        return [{ id: row.id, ingredientId: row.id,
                            remaining: row.quantity.toString(), reserved: row.reserved.toString(),
                            version: String(row.rowVersion + 1) }];
                    },
                    recommendInventory: async actor => {
                        await readPort.authorize(actor, 'inventory.read');
                        const row = await tx.ingredient.findUniqueOrThrow({
                            where: { id: ingredient.id }, select: {
                                id: true, quantity: true, reserved: true, minThreshold: true, rowVersion: true
                            }
                        });
                        const { Prisma } = require('@cafe-project/database');
                        const available = new Prisma.Decimal(row.quantity).minus(row.reserved);
                        const min = new Prisma.Decimal(row.minThreshold);
                        return [{ ingredientId: row.id, baseUnit: 'g', available: available.toString(),
                            minStock: min.toString(), targetStock: min.toString(),
                            recommendedBaseQuantity: Prisma.Decimal.max(0, min.minus(available)).toString(),
                            sourceVersion: String(row.rowVersion + 1) }];
                    },
                    sourceVersions: async () => ({}),
                    atomic: async () => { throw new Error('BUSINESS_ATOMIC_NOT_ALLOWED'); },
                    createPurchase: async () => { purchaseAttempts++; throw Error('PURCHASE_DISABLED'); },
                    purchaseReceipt: async () => { purchaseAttempts++; throw Error('PURCHASE_DISABLED'); }
                };
                await store.atomic(s => { s.permissions[admin.id] = ['agent.run', 'inventory.read']; });
                const workflow = () => new AgentWorkflow(
                    new PostgresAgentRepository({ $transaction: async work => work(tx) }, checkpointKey),
                    readPort, { plan: async () => [
                        { tool: 'inventory.read', input: null },
                        { tool: 'inventory.recommend', input: null }
                    ] }, ['inventory.read', 'inventory.recommend'], () => new Date(), true
                );
                const request = { requestId: randomUUID(), actorId: admin.id,
                    prompt: 'rollback-only live inventory checkpoint verification',
                    mode: 'PLAN', budget: 2 };
                const actual = await workflow().runLangGraph(request);
                assert.equal(actual.status, 'SUCCEEDED', JSON.stringify(actual.trace));
                assert.equal(actual.execution.outcome.verified, true);
                const saved = await store.atomic(s => s.graphRuns[actual.graphId]);
                assert.equal(saved.status, 'SUCCEEDED');
                assert.equal(saved.executionId, actual.execution.id);
                const beforeReplayReads = readInvocations;
                const replayed = await workflow().runLangGraph(request);
                assert.equal(replayed.execution.id, actual.execution.id);
                assert.equal(readInvocations, beforeReplayReads);
                assert.equal(purchaseAttempts, 0);
                assert.equal(await tx.purchaseRequest.count(), beforePR);
                assert.equal(await tx.purchaseOrder.count(), beforePO);
                output.measurements.graphStatus = actual.status;
                output.measurements.graphNodePath = actual.trace.map(event => event.node);
                output.measurements.graphExecutionIdReusedOnReplay = replayed.execution.id === actual.execution.id;
                output.measurements.realInventoryReadInvocations = readInvocations;
                output.measurements.purchaseToolCalls = purchaseAttempts;
                output.measurements.purchaseRequestDelta = 0;
                output.measurements.purchaseOrderDelta = 0;
                output.checks.push('Real AgentWorkflow/StateGraph + actual Prisma ingredient reads: SUCCEEDED');
                output.checks.push('Restart replay reused execution ID; zero PR/PO or purchase tool calls');
                reachedRollback = true;
                throw ROLLBACK;
            }, { isolationLevel: 'Serializable', timeout: 90000 });
        } catch (error) {
            if (error !== ROLLBACK) throw error;
        }
        assert.equal(reachedRollback, true);
        assert.equal(await prisma.systemSetting.findUnique({ where: { key: checkpointKey } }), null,
            'Rollback MUST remove every test-owned row');
        output.measurements.checkpointAfterRollback = 0;
        output.checks.push('Outer transaction rollback confirmed: zero leftover checkpoint rows');
        output.status = 'PASS_ROLLBACK_ONLY';
    } finally {
        if (prisma) await prisma.$disconnect().catch(() => {});
        if (started) {
            try {
                docker(['stop', '--time', '2', proxyName], 12000);
                output.proxy.removed = true;
            } catch (error) { output.proxy.cleanupError = String(error.message).slice(0, 200); }
        }
    }
}
main().catch(error => {
    output.status = 'FAILED';
    output.error = String(error?.code || error?.message || error).replace(
        /(postgresql?:\/\/)[^\s]+/gi, '[REDACTED_URL]').slice(0, 500);
    process.exitCode = 1;
}).finally(() => {
    report();
    console.log(JSON.stringify({ runId, status: output.status, proxyRemoved: output.proxy.removed,
        checks: output.checks, error: output.error }));
});
