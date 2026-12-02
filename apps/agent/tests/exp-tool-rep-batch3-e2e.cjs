'use strict';
/**
 * EXP-B3 TOOL-01..10 + REP-01..10: independent isolated PostgreSQL campaign.
 * Opt-in only. This file owns a disposable DB container and never writes cafedb.
 * Canonical descriptions are assistant-origin, hence requirement acceptance is
 * explicitly BLOCKED_REQUIREMENT until the original requirement is recovered.
 * Run from repository root: $env:EXP_B3_ISOLATED_CONFIRMED='YES';
 * node apps/agent/tests/exp-tool-rep-batch3-e2e.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { createHash, randomUUID, randomBytes } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
const ROOT = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation';
const REPORT = path.join(ROOT, 'run-20261121-exp-remaining-102');
const CATALOG = path.join(ROOT, 'run-20261121-full', 'canonical-122-scenarios.json');
const BATCH = [...Array.from({ length: 10 }, (_, i) => `EXP-TOOL-${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 10 }, (_, i) => `EXP-REP-${String(i + 1).padStart(2, '0')}`)];
const runId = 'exp-b3-' + randomUUID();
const dbName = 'exp_b3_' + randomBytes(5).toString('hex');
const containerName = 'exp-b3-pg-' + randomBytes(5).toString('hex');
const dbRole = 'exp_b3_owner';
const safe = error => String(error?.stack ?? error).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1200);
const hash = value => createHash('sha256').update(value).digest('hex');
const iso = () => new Date().toISOString();
const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true,
    timeout: opts.timeout ?? 30000, maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const log = (command, code, detail = {}) => {
    const entry = { at: iso(), command, exitCode: code, ...detail };
    fs.appendFileSync(path.join(REPORT, 'batch3-command-log.jsonl'), JSON.stringify(entry) + '\n');
    return entry;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const resultPath = path.join(REPORT, 'batch3-20-verdicts.json');

async function readback() {
    assert.equal(process.env.EXP_B3_ISOLATED_CONFIRMED, 'YES');
    assert.equal(new URL(process.env.DATABASE_URL).pathname, '/' + process.env.EXP_B3_DB_NAME);
    const { prisma } = require('@cafe-project/database');
    try {
        const rows = await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role, current_schema() AS schema`;
        const identity = rows[0];
        assert.equal(identity.name, process.env.EXP_B3_DB_NAME);
        assert.equal(identity.oid, process.env.EXP_B3_DB_OID);
        assert.equal(identity.role, dbRole);
        assert.equal(identity.schema, 'public');
        const graphId = process.argv[3];
        const key = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY;
        const setting = key ? await prisma.systemSetting.findUnique({ where: { key } }) : null;
        const envelope = setting ? JSON.parse(setting.value) : null;
        if (envelope) assert.equal(hash(JSON.stringify(envelope.state)), envelope.digest);
        const graph = graphId ? envelope?.state?.graphRuns?.[graphId] : undefined;
        const audit = graphId ? await prisma.agentLog.findFirst({
            where: { reference_id: graphId }, orderBy: { triggered_at: 'desc' }
        }) : null;
        const counts = { ingredient: await prisma.ingredient.count(),
            pr: await prisma.purchaseRequest.count(), po: await prisma.purchaseOrder.count(),
            approval: await prisma.agentPurchaseProposalVersion.count(),
            receipts: await prisma.agentPurchaseCommandReceipt.count(),
            audit: await prisma.agentLog.count() };
        process.stdout.write(JSON.stringify({ identity, graphId, graphFound: Boolean(graph),
            graphStatus: graph?.status ?? null, trace: graph?.trace ?? [],
            checkpointDigest: envelope?.digest ?? null, auditId: audit?.id ?? null,
            auditStatus: audit ? JSON.parse(audit.output).status : null, counts }) + '\n');
    } finally { await prisma.$disconnect(); }
}
if (process.argv[2] === '--readback') {
    readback().catch(err => { console.error(safe(err)); process.exitCode = 1; });
} else {
    main().catch(err => { console.error(safe(err)); process.exitCode = 1; });
}

async function main() {
    assert.equal(process.env.EXP_B3_ISOLATED_CONFIRMED, 'YES', 'Explicit isolated batch authorization required');
    fs.mkdirSync(REPORT, { recursive: true });
    const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8').replace(/^\uFEFF/, ''));
    const selected = BATCH.map(id => {
        const item = catalog.find(c => c.scenario_id === id);
        assert.ok(item && typeof item.description === 'string' && item.source);
        return item;
    });
    assert.equal(new Set(selected.map(x => x.scenario_id)).size, 20);
    const report = { runId, startedAt: iso(), canonicalSource: CATALOG,
        provenance: 'ASSISTANT_CASE_CATALOG; ORIGINAL_REQUIREMENTS_NOT_AVAILABLE',
        sourceSha256: hash(fs.readFileSync(CATALOG)), ownership: 'WORKER_2_BATCH_3',
        isolatedDb: { name: dbName, role: dbRole, container: containerName },
        schemaSource: 'SHARED_CAFEDB_SCHEMA_ONLY_READ', cases: [], steps: [],
        e2e: { started: false, dbReadbackProcess: 'NOT_RUN' }, limitations: [] };
    const byId = new Map(selected.map(x => [x.scenario_id, x]));
    const add = (id, technical, evidence, reason, meta = {}) => {
        assert.ok(byId.has(id) && !report.cases.some(c => c.caseId === id));
        const item = byId.get(id);
        const record = { caseId: id, description: item.description, requirementSource: item.source,
            startedAt: iso(), completedAt: iso(), verdict: 'BLOCKED_REQUIREMENT',
            requirementReason: 'Original acceptance criteria, input/expected decision, and thresholds not independently retrieved',
            technicalStatus: technical, expected: reason, actual: evidence,
            graph: meta.graph ?? 'NOT_RUN', backend: meta.backend ?? 'NOT_RUN',
            database: meta.database ?? 'NOT_RUN', checkpoint: meta.checkpoint ?? 'NOT_RUN',
            policy: meta.policy ?? 'NOT_RUN', toolAudit: meta.toolAudit ?? 'NOT_RUN',
            requiresSignedAuthority: id.startsWith('EXP-REP-'),
            traceRef: meta.traceRef ?? null };
        report.cases.push(record);
        fs.writeFileSync(path.join(REPORT, id + '-evidence.json'), JSON.stringify(record, null, 2));
        return record;
    };
    let ownedContainerId = null, prisma, apiServer, agentServer;
    let dbUrl, oid, runtime = null;
    const step = (name, status, detail = {}) => {
        const entry = { at: iso(), name, status, ...detail };
        report.steps.push(entry);
        fs.appendFileSync(path.join(REPORT, 'batch3-step-log.jsonl'), JSON.stringify(entry) + '\n');
    };
    const independent = graphId => {
        const child = spawnSync(process.execPath, [__filename, '--readback', ...(graphId ? [graphId] : [])],
            { cwd: process.cwd(), env: { ...process.env,
                EXP_B3_DB_NAME: dbName, EXP_B3_DB_OID: oid, DATABASE_URL: dbUrl },
            encoding: 'utf8', timeout: 35000, maxBuffer: 4 * 1024 * 1024 });
        log('node exp-tool-rep-batch3-e2e.cjs --readback ' + (graphId ?? ''), child.status,
            { reason: child.status ? safe(child.stderr) : 'independent_child_DB_query' });
        assert.equal(child.status, 0, safe(child.stderr));
        const output = JSON.parse(child.stdout.trim());
        assert.equal(output.identity.oid, oid);
        assert.equal(output.identity.name, dbName);
        report.e2e.dbReadbackProcess = 'PASS';
        return output;
    };
    const ownsContainer = () => {
        if (!ownedContainerId) return false;
        try {
            const result = JSON.parse(docker(['inspect', containerName]));
            return result.length === 1 && result[0].Id === ownedContainerId &&
                result[0].Config.Labels['exp.b3.owner'] === runId;
        } catch { return false; }
    };
    try {
        docker(['version', '--format', '{{.Server.Version}}']);
        log('docker version --format [Server.Version]', 0);
        assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
        log('docker inspect cafe_postgres --format State.Running (READ ONLY)', 0);
        docker(['image', 'inspect', 'postgres:15-alpine', '--format', '{{.Id}}']);
        const password = randomBytes(30).toString('base64url');
        ownedContainerId = docker(['run', '--detach', '--rm', '--name', containerName,
            '--label', 'exp.b3.owner=' + runId, '-p', '127.0.0.1::5432',
            '-e', 'POSTGRES_USER=' + dbRole, '-e', 'POSTGRES_DB=' + dbName,
            '-e', 'POSTGRES_PASSWORD=' + password, 'postgres:15-alpine'], { timeout: 55000 });
        log('docker run detached disposable postgres:15-alpine (password redacted)', 0,
            { container: containerName, containerId: ownedContainerId });
        assert.ok(ownsContainer(), 'Container ownership mismatch');
        let ready = false;
        for (let n = 0; n < 75; n++) {
            try {
                // pg_isready can succeed on the temporary bootstrap server BEFORE
                // POSTGRES_DB has actually been created; an actual SQL read proves it.
                const data = docker(['exec', containerName, 'psql', '-U', dbRole, '-d', dbName,
                    '-At', '-c', 'SELECT current_database()'], { timeout: 5000 });
                if (data === dbName) { ready = true; break; }
            } catch { /* entrypoint still bootstrapping */ }
            await sleep(500);
        }
        assert.equal(ready, true, 'Fresh disposable PostgreSQL database did not become queryable');
        const inspect = () => docker(['exec', containerName, 'psql', '-U', dbRole,
            '-d', dbName, '-At', '-F', '|', '-c',
            `SELECT current_database(),(SELECT oid::text FROM pg_database WHERE datname=current_database()),current_user,current_schema(),(SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE');`]);
        const raw = inspect().split('|');
        assert.equal(raw.length, 5);
        assert.equal(raw[0], dbName);
        oid = raw[1];
        assert.match(oid, /^\d+$/);
        assert.equal(raw[2], dbRole);
        assert.equal(raw[3], 'public');
        assert.equal(raw[4], '0', 'Expected empty independent public schema');
        step('ISOLATED_DB_IDENTITY_BEFORE_SCHEMA_IMPORT', 'PASS',
            { name: dbName, oid, role: dbRole, schema: 'public', userTables: 0, verifiedVia: 'fresh docker exec psql' });
        log('docker exec DISPOSABLE psql identity, OID, role, schema, table-count', 0);
        const schema = docker(['exec', 'cafe_postgres', 'pg_dump', '-U', 'cafedb', '-d', 'cafedb',
            '--schema-only', '--no-owner', '--no-acl'], { maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
        assert.match(schema, /CREATE TABLE public\./, 'No source schema DDL retrieved');
        report.schemaDigest = hash(schema);
        log('docker exec SHARED cafe_postgres pg_dump --schema-only --no-owner --no-acl (READ ONLY)', 0,
            { sha256: report.schemaDigest, bytes: Buffer.byteLength(schema) });
        assert.equal(inspect().split('|').slice(0, 4).join('|'), [dbName, oid, dbRole, 'public'].join('|'));
        const restore = spawnSync('docker', ['exec', '-i', containerName, 'psql', '-U', dbRole, '-d', dbName,
            '-X', '-v', 'ON_ERROR_STOP=1'], { input: schema + '\n', encoding: 'utf8',
            windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
        log('docker exec -i DISPOSABLE psql -v ON_ERROR_STOP=1 [schema-only stdin]', restore.status,
            { stderr: safe(restore.stderr).slice(0, 400) });
        assert.equal(restore.status, 0, safe(restore.stderr));
        const after = inspect().split('|');
        assert.deepEqual(after.slice(0, 4), [dbName, oid, dbRole, 'public']);
        assert.ok(Number(after[4]) > 25, 'Missing essential schema tables');
        step('ISOLATED_DB_IDENTITY_AND_SCHEMA_AFTER_IMPORT', 'PASS',
            { name: dbName, oid, role: dbRole, schema: 'public', userTables: Number(after[4]) });
        const portLine = docker(['port', containerName, '5432/tcp']).split('\n')[0];
        assert.match(portLine, /^127\.0\.0\.1:\d+$/);
        const port = Number(portLine.split(':').at(-1));
        dbUrl = `postgresql://${encodeURIComponent(dbRole)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${dbName}?schema=public`;
        process.env.DATABASE_URL = dbUrl;
        process.env.EXP_B3_DB_NAME = dbName;
        process.env.EXP_B3_DB_OID = oid;
        process.env.NODE_ENV = 'test';
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_GRAPH_STOCKTAKE_SCENARIOS = 'YES';
        process.env.AGENT_D4_PURCHASING_INTELLIGENCE = 'YES';
        process.env.AGENT_ACT_READ_EXECUTION = 'YES';
        process.env.AGENT_SESSION_D_INTEGRATION = 'YES';
        process.env.AGENT_SESSION_D4_LIVE_AUTHORITY = 'YES';
        process.env.AGENT_SERVICE_TIMEOUT_MS = '30000';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = 'agent.workflow.checkpoint.v1.' + runId;
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        delete process.env.ACT_E2E_ENABLE_FAULTS;
        delete process.env.ACT_E2E_FAULT_CASE;
        delete process.env.ACT_E2E_FAULT_INGREDIENT_ID;
        require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
        ({ prisma } = require('@cafe-project/database'));
        const own = await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role, current_schema() AS schema`;
        assert.equal(own[0].name, dbName);
        assert.equal(own[0].oid, oid);
        assert.equal(own[0].role, dbRole);
        assert.equal(own[0].schema, 'public');
        const tables = await prisma.$queryRaw`SELECT table_name AS name FROM information_schema.tables
            WHERE table_schema='public' AND table_type='BASE TABLE'`;
        for (const table of ['User', 'Ingredient', 'IngredientBatch', 'AgentLog', 'SystemSetting',
            'PurchaseRequest', 'PurchaseOrder', 'StockCount', 'StocktakeEntry']) {
            assert.ok(tables.some(t => t.name === table), 'Schema missing ' + table);
        }
        report.e2e.started = true;
        step('PRISMA_DB_IDENTITY_SCHEMA', 'PASS', { name: dbName, oid, role: dbRole,
            requiredTables: 9, runner: 'fresh Prisma process' });
        independent();
        runtime = await setupRuntime(prisma, runId, REPORT, step, log);
        const graphEvidence = {};
        const cases = [
            ['EXP-TOOL-01', 'getIngredientAvailability'],
            ['EXP-TOOL-02', 'getIngredientBatches'],
            ['EXP-TOOL-06', 'findIngredientSuppliers'],
            ['EXP-TOOL-09', 'getIngredientAvailability']
        ];
        for (const [id, expectedTool] of cases) {
            try {
                const proof = await runtime.scanAndVerify(id, expectedTool, independent);
                graphEvidence[id] = proof;
                add(id, 'E2E_TECHNICAL_VERIFIED', proof,
                    `Authentic Backend HTTP/JWT -> AgentWorkflow -> LangGraph selected and ran ${expectedTool}; no purchasing writes`,
                    { graph: 'EXECUTED', backend: 'EXECUTED', database: 'INDEPENDENT_PROCESS_VERIFIED',
                        checkpoint: 'DURABLE_SHA256_VERIFIED', policy: 'HELD_POLICY_NO_WRITE',
                        toolAudit: 'REGISTERED_READ_VERIFIED', traceRef: proof.graphId });
            } catch (error) {
                add(id, 'E2E_FAIL_OR_BLOCKED', { error: safe(error) },
                    `Attempt authentic HTTP/JWT Graph registered tool ${expectedTool}`,
                    { graph: 'ATTEMPTED', backend: 'ATTEMPTED', database: 'VERIFIED' });
            }
        }
        const registry = runtime.registry;
        const actor = runtime.admin.id;
        const ingredientId = runtime.ingredient.id;
        const dispatch = async (name, input, version) => registry.dispatch(actor, name, input, version,
            async () => runtime.requireAdmin());
        const caps = registry.capabilities();
        const capabilities = caps.map(c => ({ name: c.name, mode: c.mode, bound: c.bound, version: c.version }));
        try {
            const sales = caps.find(c => c.name === 'getSalesHistory');
            const selected = await runtime.select('CONSUMPTION', { productId: 'synthetic-product',
                from: '2026-11-01T00:00:00.000Z', to: '2026-11-20T00:00:00.000Z' });
            add('EXP-TOOL-03', 'BLOCKED_CAPABILITY', { salesCapability: sales,
                selection: { status: selected.status, selectedTool: selected.selectedTool },
                salesBackendExecuted: false }, 'Sales-history tool real Backend binding required',
                { database: 'VERIFIED', policy: 'READ_ONLY' });
        } catch (error) { add('EXP-TOOL-03', 'TECHNICAL_ERROR', { error: safe(error) }, 'Sales-history capability inspection'); }
        try {
            const picked = await runtime.select('STOCKTAKE', { ingredientId });
            const bounded = await dispatch('getStocktakeStatus', { stocktakeId: randomUUID(), ingredientId });
            add('EXP-TOOL-04', 'PARTIAL_REAL_BACKEND_READ', { selected: picked.status,
                tool: picked.selectedTool, outcome: { ok: bounded.ok, code: bounded.error,
                    mode: bounded.evidence.mode, attempts: bounded.evidence.attempts },
                stocktakeFixture: 'NOT_CREATED' }, 'Read a valid pending stocktake ID through Registry',
                { database: 'VERIFIED', toolAudit: 'REAL_REGISTRY_NOT_FOUND' });
        } catch (error) { add('EXP-TOOL-04', 'TECHNICAL_ERROR', { error: safe(error) }, 'Stocktake Registry binding'); }
        try {
            const picked = await runtime.select('INBOUND', { ingredientId });
            const bounded = await dispatch('getInboundPurchaseOrder', { purchaseOrderId: randomUUID(), ingredientId });
            add('EXP-TOOL-05', 'PARTIAL_REAL_BACKEND_READ', { selected: picked.status,
                tool: picked.selectedTool, outcome: { ok: bounded.ok, code: bounded.error,
                    mode: bounded.evidence.mode }, purchaseOrderFixture: 'NOT_CREATED_NO_SUPPLIER_WRITE' },
                'Read known pending inbound PO using real scope-specific authoritative ID',
                { database: 'VERIFIED', toolAudit: 'REAL_REGISTRY_NOT_FOUND' });
        } catch (error) { add('EXP-TOOL-05', 'TECHNICAL_ERROR', { error: safe(error) }, 'Inbound Registry binding'); }
        try {
            const outcome = await dispatch('getIngredientAvailability', { ingredientId: 'missing-' + randomBytes(3).toString('hex') });
            add('EXP-TOOL-07', 'PARTIAL_MISSING_DATA', { outcome, note: 'Missing input row, not malformed Backend output' },
                'Real incomplete tool projection/validation failure expected', { database: 'VERIFIED',
                    toolAudit: 'REAL_REGISTRY_NOT_FOUND' });
        } catch (error) { add('EXP-TOOL-07', 'TECHNICAL_ERROR', { error: safe(error) }, 'Missing output/read data'); }
        try {
            const outcome = await dispatch('getIngredientAvailability', { ingredientId: 'missing-' + randomBytes(3).toString('hex') });
            add('EXP-TOOL-08', 'PARTIAL_BACKEND_404', { outcome, injection: 'NOT_AUTHORIZED_ON_FRESH_OID' },
                'Actual authorized Backend service exception/fault; failure safely denied',
                { database: 'VERIFIED', toolAudit: 'REAL_REGISTRY_NOT_FOUND' });
        } catch (error) { add('EXP-TOOL-08', 'TECHNICAL_ERROR', { error: safe(error) }, 'Tool service error'); }
        try {
            const outcome = await dispatch('createDraftPurchaseRequest', {
                supplierId: 'none', idempotencyKey: 'blocked', approvalId: 'none',
                proposalHash: '0'.repeat(64), sourceVersions: {}, expiresAt: '2099-01-01T00:00:00.000Z',
                lines: [{ ingredientId, quantityBase: '1' }] });
            assert.equal(outcome.ok, false);
            assert.equal(outcome.error, 'BLOCKED');
            const after = independent();
            assert.equal(after.counts.pr, 0);
            assert.equal(after.counts.po, 0);
            add('EXP-TOOL-10', 'REAL_REGISTRY_POLICY_BLOCK_VERIFIED', {
                tool: 'createDraftPurchaseRequest', outcome, afterCounts: after.counts },
                'WRITE tool must not create PR/PO or perform approval',
                { database: 'INDEPENDENT_PROCESS_VERIFIED', policy: 'BLOCKED', toolAudit: 'REGISTRY_DISPATCH' });
        } catch (error) { add('EXP-TOOL-10', 'TECHNICAL_ERROR', { error: safe(error) }, 'WRITE permission boundary'); }
        const repCases = {
            'EXP-REP-01': ['HTTP_500_NOT_INJECTED', 'Cannot generate authorized 500 through pinned ACT fault seam'],
            'EXP-REP-02': ['TIMEOUT_NOT_INJECTED', 'Registry real 5s timeout path exists but ACT test fault gate pinned to other OIDs'],
            'EXP-REP-03': ['EMPTY_READ_OBSERVED', 'Missing or empty supplier data; cannot infer expected independent replan'],
            'EXP-REP-04': ['AFTER_PLAN_STOCK_DRIFT_NOT_PROVOKED', 'No authorized deterministic pause between Graph plan and context revalidation'],
            'EXP-REP-05': ['NO_PO_CREATED', 'No purchasing/supplier fixtures or PO writes authorized'],
            'EXP-REP-06': ['NO_STOCKTAKE_APPROVAL', 'Approvals prohibited; finalization cannot be injected'],
            'EXP-REP-07': ['NO_SUPPLIER_RESPONSE', 'No external supplier messaging/response allowed'],
            'EXP-REP-08': ['NO_BUDGET_AUTHORITY', 'No verified policy budget threshold or signed source available'],
            'EXP-REP-09': ['NO_REPLAN_OUTPUT_EXPECTATION', 'D4 read-only evaluation has no independently signed persisted REP authority'],
            'EXP-REP-10': ['NO_SIGNED_PLAN_REPLAY_AUTHORITY', 'Cannot assert bounded true replan without real authority/persistent ledger']
        };
        for (const [id, [technical, reason]] of Object.entries(repCases)) {
            const rd = independent();
            const prove = { dbName: rd.identity.name, oid: rd.identity.oid,
                independentReadback: true, counts: rd.counts,
                observedTechnicalMode: technical, capabilityEvidence: id === 'EXP-REP-03'
                    ? graphEvidence['EXP-TOOL-06'] ?? null : null,
                injected: false, signedReplanning: false, limitation: reason };
            add(id, technical, prove,
                'Original requirements plus signed PLAN/OBS/ANM authority and actual event needed',
                { database: 'INDEPENDENT_PROCESS_VERIFIED', policy: 'NO_WRITE',
                    graph: 'NOT_REPLANNED', checkpoint: 'READBACK_ONLY' });
        }
        assert.equal(report.cases.length, 20);
        assert.deepEqual(report.cases.map(c => c.caseId).sort(), BATCH.slice().sort());
        const afterAll = independent();
        assert.equal(afterAll.counts.pr, 0);
        assert.equal(afterAll.counts.po, 0);
        assert.equal(afterAll.counts.receipts, 0);
        assert.equal(afterAll.counts.approval, 0);
        report.e2e.finalReadback = afterAll;
        report.e2e.registryCapabilities = capabilities;
        report.e2e.testDbPrPoApprovalZero = true;
        report.e2e.source = 'REAL_DB_NOT_MOCKED';
    } catch (error) {
        report.fatalError = safe(error);
        step('RUNNER_FATAL', 'FAIL', { error: report.fatalError });
        process.exitCode = 1;
    } finally {
        if (runtime) {
            try { await close(runtime.apiServer); await close(runtime.agentServer); }
            catch (error) { report.limitations.push('HTTP_CLOSE:' + safe(error)); }
        }
        if (prisma) await prisma.$disconnect().catch(e => report.limitations.push('PRISMA_CLOSE:' + safe(e)));
        if (ownsContainer()) {
            try {
                const before = docker(['inspect', containerName, '--format', '{{.Id}}']);
                assert.equal(before, ownedContainerId);
                docker(['stop', '-t', '2', containerName], { timeout: 25000 });
                log('docker stop OWNED disposable ' + containerName, 0, { ownedContainerId });
                report.e2e.disposableDbRemoved = true;
            } catch (error) { report.limitations.push('CONTAINER_CLEANUP:' + safe(error)); process.exitCode = 1; }
        } else if (ownedContainerId) {
            report.limitations.push('Container ownership verification failed; refused cleanup');
            process.exitCode = 1;
        }
        for (const id of BATCH.filter(id => !report.cases.some(c => c.caseId === id))) {
            add(id, 'BLOCKED_ENVIRONMENT', { fatal: report.fatalError ?? 'Runtime incomplete' },
                'Actual case E2E could not start due environment/runner failure');
        }
        report.completedAt = iso();
        report.summary = { total: report.cases.length, blockedRequirement: report.cases.filter(c =>
            c.verdict === 'BLOCKED_REQUIREMENT').length,
            technicalE2E: report.cases.filter(c => c.technicalStatus === 'E2E_TECHNICAL_VERIFIED').length,
            technicalErrors: report.cases.filter(c => c.technicalStatus === 'TECHNICAL_ERROR' ||
                c.technicalStatus === 'E2E_FAIL_OR_BLOCKED').length,
            requirementStatus: 'ORIGINAL_REQUIREMENT_SOURCE_NOT_RETRIEVED',
            result: report.fatalError ? 'BLOCKED_ENVIRONMENT' : 'TECHNICAL_EVIDENCE_PARTIAL' };
        fs.writeFileSync(resultPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(path.join(REPORT, 'batch3-20-verdicts.jsonl'),
            report.cases.map(c => JSON.stringify(c)).join('\n') + '\n');
        console.log(JSON.stringify({ runId, summary: report.summary,
            evidence: resultPath, dbRemoved: report.e2e.disposableDbRemoved ?? false }));
    }
}

async function setupRuntime(prisma, runId, reportDir, step, log) {
    const jwt = require('jsonwebtoken');
    const express = require('express');
    const admin = await prisma.user.create({ data: { email: runId + '@example.invalid',
        name: 'EXP Batch3 Admin', role: 'ADMIN' } });
    const staff = await prisma.user.create({ data: { email: runId + '-staff@example.invalid',
        name: 'EXP Batch3 Staff', role: 'STAFF' } });
    const token = jwt.sign({ id: admin.id, email: admin.email, role: admin.role },
        process.env.JWT_SECRET, { expiresIn: '30m' });
    const { handleRequest } = require('../src/server.ts');
    const agentServer = http.createServer((req, res) =>
        handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
    await listen(agentServer);
    process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentServer.address().port;
    const app = express();
    app.use(express.json());
    app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
    app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/ingredients', require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    app.use('/api/stocktakes', require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
    app.use(require('../../api/src/common/error-handler').errorHandler);
    const apiServer = http.createServer(app);
    await listen(apiServer);
    const apiBase = 'http://127.0.0.1:' + apiServer.address().port;
    process.env.API_INTERNAL_BASE_URL = apiBase;
    process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
    const call = async (method, route, body) => {
        const startedAt = iso();
        const response = await fetch(apiBase + route, { method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(60000) });
        const payload = await response.json().catch(() => ({}));
        step('HTTP_JWT_' + method + '_' + route.split('?')[0], response.ok ? 'HTTP_COMPLETED' : 'HTTP_FAILED',
            { startedAt, completedAt: iso(), status: response.status,
                sessionStatus: payload.data?.sessionStatus ?? null, graphId: payload.data?.graph?.id ?? null });
        return { status: response.status, data: payload.data, error: payload.error };
    };
    const ok = (r, expected) => {
        assert.equal(r.status, expected, JSON.stringify(r.error ?? {}));
        return r.data;
    };
    const ingredient = ok(await call('POST', '/api/ingredients', {
        sku: runId.slice(0, 28), name: 'EXP Batch3 Milk', baseUnit: 'ml',
        costPerBaseUnit: 1, minThreshold: 15000, expiryClassification: 'PERISHABLE'
    }), 201);
    ok(await call('POST', '/api/ingredients/' + ingredient.id + '/import', {
        requestId: randomUUID(), quantity: 12000, unit: 'ml', unitCost: 1,
        batchCode: runId + '-lot', expirationDate: '2099-01-01'
    }), 200);
    const { createLiveBackendReadRegistry } = require('../src/tools/registry/backend-read-registry.ts');
    const registry = createLiveBackendReadRegistry([ingredient.id]);
    const { requireAgentUser } = require('../src/internal-auth.ts');
    const { selectToolForTask } = require('../src/tools/selection/tool-selection.service.ts');
    const { TOOL_SELECTION_VERSION } = require('../src/tools/selection/tool-selection.schema.ts');
    const requireAdmin = () => requireAgentUser(admin.id, ['ADMIN']);
    const select = (objective, inputs = { ingredientId: ingredient.id }) => selectToolForTask({
        version: TOOL_SELECTION_VERSION, actorId: admin.id, objective,
        dataQuality: 'VERIFIED', requiredInformation: [], availableInformation: [],
        dependencyIds: [], completedDependencyIds: [], inputs, previousOutcome: 'NOT_RUN', recoveryCount: 0
    }, registry, async () => requireAdmin());
    let seq = 0;
    const scanAndVerify = async (caseId, expectedTool, independent) => {
        let response;
        for (let n = 0; n < 50; n++) {
            response = await call('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [ingredient.id],
                triggerType: 'EXP_B3_' + caseId.replaceAll('-', '_') + '_' + ++seq
            });
            if (!response.data?.activeScanSessionId) break;
            await sleep(350);
        }
        assert.equal(response.status, 200, JSON.stringify(response.error));
        assert.ok(response.data?.graph?.id, 'No Graph ID from authenticated Backend');
        assert.equal(response.data.graph.checkpointDurable, true);
        const graphId = response.data.graph.id;
        const readback = independent(graphId);
        assert.equal(readback.graphFound, true);
        assert.equal(readback.graphStatus, 'HELD_POLICY');
        assert.ok(readback.auditId);
        const selected = readback.trace.filter(e => e.node === 'd4_tool_selection' &&
            e.status === 'DYNAMIC_SELECTED' && e.tool === expectedTool);
        const executed = readback.trace.filter(e => e.node === 'd4_registry_execution' &&
            e.status === 'REGISTERED_READ_VERIFIED' && e.tool === expectedTool);
        assert.ok(selected.length > 0, 'Dynamic tool not selected: ' + expectedTool);
        assert.ok(executed.length > 0, 'Registered Backend tool not verified: ' + expectedTool);
        const evidence = executed.at(-1).d4Step?.evidence;
        assert.equal(evidence?.mode, 'BACKEND');
        assert.equal(evidence?.validated, true);
        assert.equal(readback.counts.pr, 0);
        assert.equal(readback.counts.po, 0);
        assert.equal(readback.counts.approval, 0);
        assert.equal(readback.counts.receipts, 0);
        const proof = { caseId, graphId, checkpointDigest: readback.checkpointDigest,
            auditId: readback.auditId, graphStatus: readback.graphStatus,
            trace: readback.trace, selectedTool: expectedTool, selectedEvents: selected,
            backendToolEvents: executed, counts: readback.counts,
            readbackProcess: 'NEW_INDEPENDENT_NODE_PROCESS', noPurchasingWrites: true };
        fs.writeFileSync(path.join(reportDir, caseId + '-trace.json'), JSON.stringify(proof, null, 2));
        log('new independent Node readback + PostgreSQL checkpoint/audit ' + caseId, 0,
            { graphId, checkpoint: readback.checkpointDigest });
        return { graphId, graphStatus: proof.graphStatus, selectedTool: expectedTool,
            observed: 'DYNAMIC_SELECTED + REGISTERED_READ_VERIFIED',
            evidenceMode: evidence?.mode, evidenceVersion: evidence?.version,
            attempts: evidence?.attempts, checkpoint: proof.checkpointDigest,
            auditId: proof.auditId, counts: proof.counts,
            traceFile: caseId + '-trace.json' };
    };
    step('ISOLATED_HTTP_JWT_AGENT_BACKEND_RUNTIME', 'STARTED', {
        adminUserId: admin.id, ingredientId: ingredient.id, note: 'No supplier/payment/approval write' });
    return { admin, staff, ingredient, apiServer, agentServer, registry, requireAdmin,
        select, scanAndVerify };
}
