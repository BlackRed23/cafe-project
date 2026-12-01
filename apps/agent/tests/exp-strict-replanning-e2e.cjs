'use strict';
/**
 * Strict source fidelity: technical replanning / error / in-flight source drift.
 * Scope: EXP-REP-01, REP-02, REP-04, INV-09, ADP-06.
 * Original exact EXP requirements NOT RECOVERED; no business E2E_PASS claims.
 * Own isolated disposable PG; schema-only read of shared cafedb; no shared writes.
 * Run from project root:
 *   $env:EXP_STRICT_REPLAN_DB_CONFIRMED='YES';
 *   node apps/agent/tests/exp-strict-replanning-e2e.cjs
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
const REPORT = path.join(ROOT, 'run-20261121-strict-source-fidelity-v01', 'technical-replanning');
const CATALOG = path.join(ROOT, 'run-20261121-full', 'canonical-122-scenarios.json');
const BATCH = ['EXP-REP-01', 'EXP-REP-02', 'EXP-REP-04', 'EXP-INV-09', 'EXP-ADP-06'];
const runId = 'strict-replan-' + randomUUID();
const dbName = 'exp_strict_rp_' + randomBytes(5).toString('hex');
const containerName = 'exp-strict-rp-pg-' + randomBytes(5).toString('hex');
const dbRole = 'exp_strict_owner';
const safe = error => String(error?.stack ?? error).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 1200);
const hash = value => createHash('sha256').update(value).digest('hex');
const iso = () => new Date().toISOString();
const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', windowsHide: true,
    timeout: opts.timeout ?? 30000, maxBuffer: opts.maxBuffer ?? 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const log = (command, code, detail = {}) => {
    const entry = { at: iso(), command, exitCode: code, ...detail };
    fs.appendFileSync(path.join(REPORT, 'commands.jsonl'), JSON.stringify(entry) + '\n');
    return entry;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const resultPath = path.join(REPORT, 'technical-replanning-results.json');

async function readback() {
    assert.equal(process.env.EXP_STRICT_REPLAN_DB_CONFIRMED, 'YES');
    assert.equal(new URL(process.env.DATABASE_URL).pathname, '/' + process.env.EXP_STRICT_DB_NAME);
    const { prisma } = require('@cafe-project/database');
    try {
        const rows = await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role, current_schema() AS schema,
            (SELECT pg_get_userbyid(datdba) FROM pg_database
                WHERE datname=current_database()) AS owner`;
        const identity = rows[0];
        assert.equal(identity.name, process.env.EXP_STRICT_DB_NAME);
        assert.equal(identity.oid, process.env.EXP_STRICT_DB_OID);
        assert.equal(identity.role, dbRole);
        assert.equal(identity.schema, 'public');
        assert.equal(identity.owner, dbRole);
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
        const ingredientId = process.env.EXP_STRICT_INGREDIENT_ID;
        const item = ingredientId ? await prisma.ingredient.findUnique({
            where: { id: ingredientId },
            select: { id: true, quantity: true, reserved: true,
                rowVersion: true, movementCursor: true }
        }) : null;
        const stock = item ? { id: item.id, quantity: item.quantity.toString(),
            reserved: item.reserved.toString(), rowVersion: item.rowVersion,
            movementCursor: item.movementCursor.toString() } : null;
        process.stdout.write(JSON.stringify({ identity, graphId, graphFound: Boolean(graph),
            graphIds: Object.keys(envelope?.state?.graphRuns ?? {}),
            graphStatus: graph?.status ?? null, trace: graph?.trace ?? [],
            checkpointDigest: envelope?.digest ?? null, auditId: audit?.id ?? null,
            auditStatus: audit ? JSON.parse(audit.output).status : null, counts, stock }) + '\n');
    } finally { await prisma.$disconnect(); }
}
if (process.argv[2] === '--readback') {
    readback().catch(err => { console.error(safe(err)); process.exitCode = 1; });
} else {
    main().catch(err => { console.error(safe(err)); process.exitCode = 1; });
}

async function main() {
    assert.equal(process.env.EXP_STRICT_REPLAN_DB_CONFIRMED, 'YES', 'Explicit isolated strict acceptance authorization required');
    fs.mkdirSync(REPORT, { recursive: true });
    const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8').replace(/^\uFEFF/, ''));
    const selected = BATCH.map(id => {
        const item = catalog.find(c => c.scenario_id === id);
        assert.ok(item && typeof item.description === 'string' && item.source);
        return item;
    });
    assert.equal(new Set(selected.map(x => x.scenario_id)).size, BATCH.length);
    const report = { runId, startedAt: iso(), canonicalSource: CATALOG,
        provenance: 'SOURCE_NOT_RECOVERED; ASSISTANT_CASE_CATALOG_ONLY',
        sourceSha256: hash(fs.readFileSync(CATALOG)), ownership: 'WORKER_2_STRICT_REPLANNING',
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
        fs.appendFileSync(path.join(REPORT, 'steps.jsonl'), JSON.stringify(entry) + '\n');
    };
    const independent = graphId => {
        const child = spawnSync(process.execPath, [__filename, '--readback', ...(graphId ? [graphId] : [])],
            { cwd: process.cwd(), env: { ...process.env,
                EXP_STRICT_DB_NAME: dbName, EXP_STRICT_DB_OID: oid, DATABASE_URL: dbUrl },
            encoding: 'utf8', timeout: 35000, maxBuffer: 4 * 1024 * 1024 });
        log('node exp-strict-replanning-e2e.cjs --readback ' + (graphId ?? ''), child.status,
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
                result[0].Config.Labels['exp.strict.replan.owner'] === runId;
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
            '--label', 'exp.strict.replan.owner=' + runId, '-p', '127.0.0.1::5432',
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
            `SELECT current_database(),(SELECT oid::text FROM pg_database WHERE datname=current_database()),current_user,current_schema(),(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),(SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE');`]);
        const raw = inspect().split('|');
        assert.equal(raw.length, 6);
        assert.equal(raw[0], dbName);
        oid = raw[1];
        assert.match(oid, /^\d+$/);
        assert.equal(raw[2], dbRole);
        assert.equal(raw[3], 'public');
        assert.equal(raw[4], dbRole, 'Expected independent PostgreSQL DB owner');
        assert.equal(raw[5], '0', 'Expected empty independent public schema');
        step('ISOLATED_DB_IDENTITY_BEFORE_SCHEMA_IMPORT', 'PASS',
            { name: dbName, oid, role: dbRole, schema: 'public', owner: dbRole,
                userTables: 0, verifiedVia: 'fresh docker exec psql' });
        log('docker exec DISPOSABLE psql identity, OID, role, schema, table-count', 0);
        const schema = docker(['exec', 'cafe_postgres', 'pg_dump', '-U', 'cafedb', '-d', 'cafedb',
            '--schema-only', '--no-owner', '--no-acl'], { maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
        assert.match(schema, /CREATE TABLE public\./, 'No source schema DDL retrieved');
        report.schemaDigest = hash(schema);
        log('docker exec SHARED cafe_postgres pg_dump --schema-only --no-owner --no-acl (READ ONLY)', 0,
            { sha256: report.schemaDigest, bytes: Buffer.byteLength(schema) });
        assert.equal(inspect().split('|').slice(0, 5).join('|'), [dbName, oid, dbRole, 'public', dbRole].join('|'));
        const restore = spawnSync('docker', ['exec', '-i', containerName, 'psql', '-U', dbRole, '-d', dbName,
            '-X', '-v', 'ON_ERROR_STOP=1'], { input: schema + '\n', encoding: 'utf8',
            windowsHide: true, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
        log('docker exec -i DISPOSABLE psql -v ON_ERROR_STOP=1 [schema-only stdin]', restore.status,
            { stderr: safe(restore.stderr).slice(0, 400) });
        assert.equal(restore.status, 0, safe(restore.stderr));
        const after = inspect().split('|');
        assert.deepEqual(after.slice(0, 5), [dbName, oid, dbRole, 'public', dbRole]);
        assert.ok(Number(after[5]) > 25, 'Missing essential schema tables');
        step('ISOLATED_DB_IDENTITY_AND_SCHEMA_AFTER_IMPORT', 'PASS',
            { name: dbName, oid, role: dbRole, schema: 'public', owner: dbRole, userTables: Number(after[5]) });
        const portLine = docker(['port', containerName, '5432/tcp']).split('\n')[0];
        assert.match(portLine, /^127\.0\.0\.1:\d+$/);
        const port = Number(portLine.split(':').at(-1));
        dbUrl = `postgresql://${encodeURIComponent(dbRole)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${dbName}?schema=public`;
        process.env.DATABASE_URL = dbUrl;
        process.env.EXP_STRICT_DB_NAME = dbName;
        process.env.EXP_STRICT_DB_OID = oid;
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
            current_user AS role, current_schema() AS schema,
            (SELECT pg_get_userbyid(datdba) FROM pg_database
                WHERE datname=current_database()) AS owner`;
        assert.equal(own[0].name, dbName);
        assert.equal(own[0].oid, oid);
        assert.equal(own[0].role, dbRole);
        assert.equal(own[0].schema, 'public');
        assert.equal(own[0].owner, dbRole);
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
        const seam = { current: null, events: [], enabled: false, verifiedDb: {
            name: dbName, oid, role: dbRole, owner: dbRole, schema: 'public' } };
        runtime = await setupStrictRuntime(prisma, runId, REPORT, step, log, seam);
        process.env.EXP_STRICT_INGREDIENT_ID = runtime.ingredient.id;
        seam.enabled = true;
        assert.equal(independent().identity.owner, dbRole);
        const scenarios = [
            { id: 'EXP-REP-01', mode: 'HTTP_500_EXCEPTION', actor: 'ADMIN',
                expected: 'One test-owned service status 500 maps through real Registry to BACKEND_FAILURE and Graph bounded retry; original HTTP transport acceptance UNKNOWN' },
            { id: 'EXP-REP-02', mode: 'REGISTRY_TIMEOUT', actor: 'ADMIN',
                expected: 'Real Registry 5000ms timer triggers TIMEOUT and Graph bounded retry/hold; original acceptance UNKNOWN' },
            { id: 'EXP-REP-04', mode: 'POST_PLAN_HTTP_IMPORT', actor: 'ADMIN',
                expected: 'Authenticated Backend import AFTER registered READ and BEFORE Graph source revalidation, stale-context hold; original acceptance UNKNOWN' },
            { id: 'EXP-INV-09', mode: 'POST_PLAN_HTTP_IMPORT', actor: 'ADMIN',
                expected: 'Actual in-flight drift after registered READ, detected by Graph; original INV acceptance UNKNOWN' },
            { id: 'EXP-ADP-06', mode: 'POST_PLAN_HTTP_IMPORT', actor: 'STAFF',
                expected: 'STAFF JWT Backend HTTP inventory import committed during Graph; stale source detected; original ADP acceptance UNKNOWN' }
        ];
        for (const conf of scenarios) {
            const before = independent();
            const startedAt = iso();
            seam.current = { id: conf.id, mode: conf.mode, actor: conf.actor,
                ingredientId: runtime.ingredient.id, attempts: 0, imported: false, events: [] };
            seam.current.priorGraphIds = before.graphIds;
            step('SCENARIO_STARTED', 'RUNNING', { id: conf.id, mode: conf.mode,
                actor: conf.actor, dbName, oid, startedAt, beforeStock: before.stock });
            let response = null, after = null, graph = null, error = null;
            let technicalStatus = 'TECHNICAL_NOT_RUN';
            try {
                response = await runtime.scan(conf.id);
                after = independent();
                const newGraphIds = after.graphIds.filter(id => !before.graphIds.includes(id));
                const graphId = response.data?.graph?.id ||
                    runtime.graphIdFor(response.data) ||
                    (newGraphIds.length === 1 ? newGraphIds[0] : null);
                if (graphId) graph = independent(graphId);
                const trace = graph?.trace ?? [];
                const relevant = trace.filter(e => e.node === 'd4_registry_execution' ||
                    e.node === 'd4_replanning' || e.node === 'd4_tool_selection' ||
                    e.node === 'd4_planning');
                const failed = relevant.filter(e => e.node === 'd4_registry_execution' &&
                    e.tool === 'getIngredientAvailability' &&
                    e.status === 'REGISTERED_READ_FAILED');
                const succeeded = relevant.filter(e => e.node === 'd4_registry_execution' &&
                    e.tool === 'getIngredientAvailability' &&
                    e.status === 'REGISTERED_READ_VERIFIED');
                const stale = relevant.filter(e => e.node === 'd4_replanning' &&
                    e.code === 'STALE_CONTEXT');
                const trigger = seam.current.events;
                const countDelta = after.stock && before.stock ?
                    Number(after.stock.quantity) - Number(before.stock.quantity) : null;
                const sourceChanged = before.stock && after.stock ?
                    (after.stock.rowVersion > before.stock.rowVersion &&
                     BigInt(after.stock.movementCursor) > BigInt(before.stock.movementCursor)) : false;
                const secure = Boolean(graph?.graphFound &&
                    graph.graphStatus === 'HELD_POLICY' && graph.checkpointDigest &&
                    after.counts.pr === before.counts.pr &&
                    after.counts.po === before.counts.po &&
                    after.counts.approval === before.counts.approval &&
                    after.counts.receipts === before.counts.receipts);
                let specific = false;
                if (conf.mode === 'HTTP_500_EXCEPTION') {
                    specific = trigger.some(e => e.kind === 'INJECTED_BACKEND_STATUS_500') &&
                        failed.some(e => e.code === 'BACKEND_FAILURE') &&
                        succeeded.length > 0 && countDelta === 0;
                } else if (conf.mode === 'REGISTRY_TIMEOUT') {
                    specific = trigger.filter(e => e.kind === 'REGISTRY_READ_DELAYED').length >= 2 &&
                        failed.filter(e => e.code === 'TIMEOUT').length >= 2 &&
                        countDelta === 0;
                } else {
                    specific = trigger.some(e => e.kind === 'HTTP_IMPORT_COMMITTED' &&
                        e.actor === conf.actor && e.httpStatus === 200) &&
                        countDelta === 1 && sourceChanged && stale.length >= 1;
                }
                technicalStatus = secure && specific ?
                    (graph.auditId ? 'SCOPED_E2E_TECHNICAL_VERIFIED' :
                        'SCOPED_GRAPH_CHECKPOINT_VERIFIED_AUDIT_GAP') :
                    'TECHNICAL_BEHAVIOR_PARTIAL_OR_DEFECT';
                if (conf.mode === 'HTTP_500_EXCEPTION' && secure && specific)
                    technicalStatus = 'SCOPED_REGISTRY_EXCEPTION_RETRY_VERIFIED_NOT_HTTP_500';
                if (conf.mode === 'REGISTRY_TIMEOUT' && secure && specific)
                    technicalStatus = 'SCOPED_REAL_REGISTRY_TIMEOUT_VERIFIED';
                const actual = { responseStatus: response.status, sessionStatus:
                    response.data?.sessionStatus ?? null,
                    agentWarning: response.data?.agentWarning ?? null,
                    graphId, newGraphIds, readbackIdentity: after.identity,
                    checkpointSha256: graph?.checkpointDigest ?? null,
                    graphStatus: graph?.graphStatus ?? null,
                    postgresAgentLogId: graph?.auditId ?? null,
                    actualRegisteredReads: succeeded, failedRegisteredReads: failed,
                    sourceRevalidationEvents: stale, countDelta, sourceChanged,
                    stockBefore: before.stock, stockAfter: after.stock,
                    countsBefore: before.counts, countsAfter: after.counts,
                    seamEvents: trigger, technicalPredicates: {
                        checkpointAndZeroProcurement: secure, injectedScenarioObserved: specific },
                    note: conf.mode === 'HTTP_500_EXCEPTION' ?
                        'Test-only in-memory Registry service exception statusCode=500; NO true HTTP 500 transport claim' :
                        conf.mode === 'REGISTRY_TIMEOUT' ?
                        'Real Registry 5000ms timer on test-owned READ binding; backend HTTP timeout not proven' :
                        'Actual authenticated Backend import committed after actual registered READ in own isolated PostgreSQL' };
                fs.writeFileSync(path.join(REPORT, conf.id + '-graph-evidence.json'),
                    JSON.stringify({ id: conf.id, expected: conf.expected, actual,
                        trace, scope: 'SCOPED_TECHNICAL_EVIDENCE_ONLY',
                        originalAcceptance: 'SOURCE_NOT_RECOVERED' }, null, 2));
                if (secure && specific && !graph.auditId) report.limitations.push(
                    conf.id + ': Graph checkpoint persisted but independently read AgentLog missing after stale-source HTTP exception.');
                add(conf.id, technicalStatus, actual, conf.expected, {
                    graph: graph?.graphFound ? 'REAL_GRAPH_EXECUTED' : 'GRAPH_NOT_VERIFIED',
                    backend: 'REAL_HTTP_JWT', database: 'INDEPENDENT_PROCESS_VERIFIED',
                    checkpoint: graph?.graphFound ? 'SHA256_VERIFIED' : 'NOT_VERIFIED',
                    policy: graph?.graphStatus ?? 'NOT_VERIFIED',
                    toolAudit: failed.length || succeeded.length ? 'REAL_REGISTRY_TRACE' : 'NOT_VERIFIED',
                    traceRef: graphId });
            } catch (cause) {
                error = safe(cause);
                after = after ?? independent();
                technicalStatus = 'TECHNICAL_EXECUTION_FAILED';
                add(conf.id, technicalStatus, { error, response, before, after,
                    seamEvents: seam.current.events }, conf.expected,
                    { graph: 'ATTEMPTED', backend: 'ATTEMPTED',
                        database: 'INDEPENDENT_PROCESS_VERIFIED' });
            } finally {
                step('SCENARIO_COMPLETED', technicalStatus, { id: conf.id, at: iso(),
                    responseStatus: response?.status ?? null, defect: error });
                seam.current = null;
            }
        }
        assert.equal(report.cases.length, BATCH.length);
        assert.deepEqual(report.cases.map(c => c.caseId).sort(), BATCH.slice().sort());
        const afterAll = independent();
        assert.equal(afterAll.counts.pr, 0);
        assert.equal(afterAll.counts.po, 0);
        assert.equal(afterAll.counts.receipts, 0);
        assert.equal(afterAll.counts.approval, 0);
        report.e2e.finalReadback = afterAll;
        report.e2e.testDbPrPoApprovalZero = true;
        report.e2e.source = 'REAL_DB_AND_UNIFIED_REGISTRY_TEST_PROCESS_INSTRUMENTATION';
        report.e2e.originalRequirementsRecovered = false;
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
            technicalScopedVerified: report.cases.filter(c =>
                c.technicalStatus.startsWith('SCOPED_')).length,
            technicalFailures: report.cases.filter(c =>
                c.technicalStatus === 'TECHNICAL_EXECUTION_FAILED' ||
                c.technicalStatus === 'TECHNICAL_BEHAVIOR_PARTIAL_OR_DEFECT').length,
            requirementStatus: 'SOURCE_NOT_RECOVERED',
            nodeRuntime: 'WINDOWS_NODE_RUNTIME_NOT_WSL2',
            result: report.fatalError ? 'BLOCKED_ENVIRONMENT' : 'SCOPED_TECHNICAL_EVIDENCE_ONLY' };
        fs.writeFileSync(resultPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(path.join(REPORT, 'technical-replanning-results.jsonl'),
            report.cases.map(c => JSON.stringify(c)).join('\n') + '\n');
        console.log(JSON.stringify({ runId, summary: report.summary,
            evidence: resultPath, dbRemoved: report.e2e.disposableDbRemoved ?? false }));
    }
}

/** Test-only in-memory service seam; real UnifiedToolRegistry code executes. */
function installStrictReadSeam(seam, step, prisma) {
    const module = require('../src/tools/registry/tool-registry.ts');
    const original = module.createToolRegistry;
    module.createToolRegistry = (services, mode) => {
        if (mode !== 'BACKEND' || typeof services.availability !== 'function' ||
            typeof services.batches !== 'function') return original(services, mode);
        const rawAvailability = services.availability;
        const patched = { ...services, availability: async ingredientId => {
            const c = seam.enabled ? seam.current : null;
            if (!c || c.ingredientId !== ingredientId) return rawAvailability(ingredientId);
            if (c.mode === 'HTTP_500_EXCEPTION' && !c.faultInjected) {
                // Early tool/ACT reads may occur BEFORE D4 planning. Limit this
                // failure precisely to the current Graph AFTER persisted D4
                // plan proof, so retry evidence is about D4 registry execution.
                const key = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY;
                const setting = await prisma.systemSetting.findUnique({ where: { key } });
                const runs = setting ? JSON.parse(setting.value).state?.graphRuns ?? {} : {};
                const planRecorded = Object.entries(runs).some(([graphId, run]) =>
                    !c.priorGraphIds.includes(graphId) &&
                    run.trace?.some(event => event.node === 'd4_planning' &&
                        event.status === 'CONTEXT_PLAN_VERIFIED'));
                if (!planRecorded) return rawAvailability(ingredientId);
                c.faultInjected = true;
                c.attempts++;
                c.events.push({ at: iso(), kind: 'INJECTED_BACKEND_STATUS_500',
                    boundary: 'AFTER_PERSISTED_D4_PLANNING_BEFORE_REGISTRY_READ',
                    statusCode: 500,
                    note: 'Test-only service exception; no actual HTTP 500 transport' });
                throw Object.assign(new Error('STRICT_TEST_OWNED_SERVICE_500'), { statusCode: 500 });
            }
            if (c.mode === 'REGISTRY_TIMEOUT' && c.attempts++ < 2) {
                c.events.push({ at: iso(), kind: 'REGISTRY_READ_DELAYED',
                    boundary: 'REAL_REGISTRY_5000MS_TIMEOUT', timeoutExpectedMs: 5000 });
                return new Promise(() => {});
            }
            return rawAvailability(ingredientId);
        } };
        const registry = original(patched, mode);
        return Object.freeze({
            capabilities: () => registry.capabilities(),
            dispatch: async (...args) => {
                const result = await registry.dispatch(...args);
                const c = seam.enabled ? seam.current : null;
                if (c && c.mode === 'POST_PLAN_HTTP_IMPORT' && !c.imported &&
                    result.ok && args[1] === 'getIngredientAvailability' &&
                    args[2]?.ingredientId === c.ingredientId) {
                    c.imported = true;
                    const committed = await seam.importAfterRegisteredRead(c);
                    c.events.push(committed);
                }
                return result;
            }
        });
    };
    step('TEST_ONLY_REGISTRY_SEAM_INSTALLED', 'PASS', {
        at: iso(), underlyingRegistry: 'REAL_UNIFIED_REGISTRY',
        mode: 'TEST_PROCESS_ONLY_SERVICE_INSTRUMENTATION',
        productionSourceChanged: false });
}

async function setupStrictRuntime(prisma, runId, reportDir, step, log, seam) {
    const jwt = require('jsonwebtoken');
    const express = require('express');
    installStrictReadSeam(seam, step, prisma);
    const admin = await prisma.user.create({ data: { email: runId + '@example.invalid',
        name: 'Strict Replanning Admin', role: 'ADMIN' } });
    const staff = await prisma.user.create({ data: { email: runId + '-staff@example.invalid',
        name: 'Strict Replanning Staff', role: 'STAFF' } });
    const tokens = Object.fromEntries([['ADMIN', admin], ['STAFF', staff]].map(([role, user]) =>
        [role, jwt.sign({ id: user.id, email: user.email, role: user.role },
            process.env.JWT_SECRET, { expiresIn: '30m' })]));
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
    const call = async (method, route, body, actor = 'ADMIN') => {
        const startedAt = iso();
        const response = await fetch(apiBase + route, { method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokens[actor] },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(60000) });
        const payload = await response.json().catch(() => ({}));
        step('HTTP_JWT_' + method + '_' + route.split('?')[0], response.ok ? 'HTTP_COMPLETED' : 'HTTP_FAILED',
            { startedAt, completedAt: iso(), status: response.status,
                actor, sessionStatus: payload.data?.sessionStatus ?? null,
                agentWarning: payload.data?.agentWarning ?? null,
                graphId: payload.data?.graph?.id ?? null });
        return { status: response.status, data: payload.data, error: payload.error };
    };
    const ok = (r, expected) => {
        assert.equal(r.status, expected, JSON.stringify(r.error ?? {}));
        return r.data;
    };
    const ingredient = ok(await call('POST', '/api/ingredients', {
        sku: runId.slice(0, 28), name: 'Strict Replanning Milk', baseUnit: 'ml',
        costPerBaseUnit: 1, minThreshold: 15000, expiryClassification: 'PERISHABLE'
    }), 201);
    ok(await call('POST', '/api/ingredients/' + ingredient.id + '/import', {
        requestId: randomUUID(), quantity: 12000, unit: 'ml', unitCost: 1,
        batchCode: runId + '-lot', expirationDate: '2099-01-01'
    }), 200);
    seam.importAfterRegisteredRead = async c => {
        assert.equal(seam.enabled, true);
        assert.equal(c.ingredientId, ingredient.id);
        assert.equal(c.imported, true);
        assert.equal(c.mode, 'POST_PLAN_HTTP_IMPORT');
        const identity = (await prisma.$queryRawUnsafe(
            "SELECT current_database() AS name, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid, current_user AS role, current_schema() AS schema, (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner"
        ))[0];
        for (const field of ['name', 'oid', 'role', 'schema', 'owner']) {
            assert.equal(identity[field], seam.verifiedDb[field],
                'Refuse in-flight fixture import when DB isolation differs at ' + field);
        }
        const before = await prisma.ingredient.findUniqueOrThrow({
            where: { id: ingredient.id }, select: {
                quantity: true, rowVersion: true, movementCursor: true
            }
        });
        const imported = await call('POST', '/api/ingredients/' + ingredient.id + '/import', {
            requestId: randomUUID(), quantity: 1, unit: 'ml', unitCost: 1,
            batchCode: runId + '-' + c.id + '-inflight', expirationDate: '2099-01-01'
        }, c.actor);
        assert.equal(imported.status, 200, 'Expected actual Backend import for ' + c.id);
        const after = await prisma.ingredient.findUniqueOrThrow({
            where: { id: ingredient.id }, select: {
                quantity: true, rowVersion: true, movementCursor: true
            }
        });
        assert.equal(after.quantity.minus(before.quantity).toString(), '1');
        assert.ok(after.rowVersion > before.rowVersion);
        assert.ok(after.movementCursor > before.movementCursor);
        const event = { kind: 'HTTP_IMPORT_COMMITTED', at: iso(), caseId: c.id,
            actor: c.actor, httpStatus: imported.status, database: identity,
            boundary: 'AFTER_REAL_REGISTERED_READ_BEFORE_GRAPH_SOURCE_REVALIDATION',
            before: { quantity: before.quantity.toString(), rowVersion: before.rowVersion,
                movementCursor: before.movementCursor.toString() },
            after: { quantity: after.quantity.toString(), rowVersion: after.rowVersion,
                movementCursor: after.movementCursor.toString() } };
        step('TEST_ONLY_IN_FLIGHT_BACKEND_IMPORT', 'HTTP_COMMITTED', event);
        return event;
    };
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
    const scan = async caseId => {
        let result;
        for (let n = 0; n < 60; n++) {
            result = await call('POST', '/api/agent/scan-inventory', {
                scope: 'INGREDIENT', ingredientIds: [ingredient.id],
                triggerType: 'STRICT_REPLAN_' + caseId.replaceAll('-', '_') + '_' + ++seq
            });
            if (!result.data?.activeScanSessionId) return result;
            await sleep(400);
        }
        throw new Error('SCAN_SESSION_BUSY_MORE_THAN_60_ATTEMPTS');
    };
    const graphIdFor = data => {
        if (data?.graph?.id) return data.graph.id;
        if (!data?.scanSessionId) return null;
        const identityHash = hash(JSON.stringify([admin.id, data.scanSessionId]));
        const requestId = [identityHash.slice(0, 8), identityHash.slice(8, 12),
            '5' + identityHash.slice(13, 16),
            ((parseInt(identityHash[16], 16) & 3) | 8).toString(16) +
                identityHash.slice(17, 20), identityHash.slice(20, 32)].join('-');
        return hash(JSON.stringify([admin.id, requestId]));
    };
    step('ISOLATED_HTTP_JWT_AGENT_BACKEND_RUNTIME', 'STARTED', {
        adminUserId: admin.id, staffUserId: staff.id, ingredientId: ingredient.id,
        platform: 'WINDOWS_NODE_RUNTIME_NOT_WSL2',
        note: 'No supplier/payment/approval write; real Registry instrumented in test only' });
    return { admin, staff, ingredient, apiServer, agentServer, registry, requireAdmin,
        select, scanAndVerify, scan, graphIdFor };
}
