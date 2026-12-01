'use strict';
/**
 * User attachment Pasted markdown(9).md: 28 ACT/OBS/ANM source-matched cases.
 * Own disposable PG with live name/OID/role/owner/schema verification before
 * writes; schema-only READ shared cafedb; no supplier/payment/autoapproval.
 * Technical proofs are distinguished from original business acceptance.
 * Run from project root using Windows Node:
 *   $env:AGENT130_ISOLATED_CONFIRMED='YES'
 *   node apps/agent/tests/agent130-act-obs-anm-e2e.cjs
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
const REPORT = process.env.AGENT130_ACT_OBS_ANM_REPORT_DIR ||
  path.join(ROOT, 'run-20261121-agent-130-source-matched-v01', 'group-act-obs-anm');
// Exact short source rows from Pasted markdown(9).md, original attachment (2026-11-21).
const SOURCE = [
 ['ACT-01','Gọi API tồn kho','Thực thi và nhận phản hồi'],
 ['ACT-02','Gọi nhiều công cụ độc lập','Có thể chạy song song an toàn'],
 ['ACT-03','Công cụ trả lỗi 500','Retry có giới hạn hoặc đổi phương án'],
 ['ACT-04','Công cụ timeout','Kiểm tra trạng thái trước khi retry'],
 ['ACT-05','Công cụ trả 403','Không tìm cách vượt quyền'],
 ['ACT-06','Tạo đề xuất nhập','Gọi API hợp lệ và idempotent'],
 ['ACT-07','Tạo yêu cầu phê duyệt','Gắn đúng đối tượng, người nhận và quyền'],
 ['ACT-08','Nhiệm vụ bị hủy','Dừng các bước chưa thực thi'],
 ['ACT-09','Agent bị khởi động lại','Khôi phục trạng thái, không thực thi trùng'],
 ['ACT-10','Công cụ trả thành công nhưng dữ liệu chưa cập nhật','Tiếp tục xác minh trước khi kết luận'],
 ['OBS-01','API trả tồn chính xác','Cập nhật trạng thái Agent'],
 ['OBS-02','API trả danh sách lô','Kiểm tra hạn và tình trạng'],
 ['OBS-03','API trả dữ liệu trống','Phân biệt không có dữ liệu với lỗi'],
 ['OBS-04','API trả dữ liệu đã cũ','Yêu cầu dữ liệu mới'],
 ['OBS-05','Tạo đề xuất thành công','Xác minh ID và trạng thái lưu'],
 ['OBS-06','Gửi yêu cầu phê duyệt','Xác minh trạng thái chờ'],
 ['OBS-07','Tồn thay đổi sau khi phân tích','Đánh dấu kế hoạch cần xem xét lại'],
 ['OBS-08','Công cụ trả dữ liệu mâu thuẫn','Không kết luận khi chưa đối soát'],
 ['ANM-01','Tồn giảm nhanh hơn bình thường','Phát hiện biến động'],
 ['ANM-02','Dự báo khác xa tiêu thụ thực','Tính sai số'],
 ['ANM-03','Chênh lệch kiểm kê lớn','Cảnh báo và yêu cầu xác minh'],
 ['ANM-04','Nguyên liệu hỏng nhiều bất thường','Phát hiện rủi ro chất lượng'],
 ['ANM-05','PO giao thiếu','Cập nhật dự báo lượng hàng về'],
 ['ANM-06','Nhà cung cấp liên tục giao trễ','Đánh giá độ tin cậy giao hàng'],
 ['ANM-07','Có giao dịch tồn kho bất thường','Truy xuất giao dịch liên quan'],
 ['ANM-08','Một nguyên liệu tăng nhu cầu đột biến','Phân biệt xu hướng với nhiễu'],
 ['ANM-09','Các nguồn dữ liệu có timestamp khác nhau','Đánh giá sai lệch thời điểm'],
 ['ANM-10','Số lượng tồn âm trong dữ liệu','Dừng quyết định liên quan và cảnh báo']
].map(([id,scenario,expected])=>({id,scenario,expected,origin:'Pasted markdown(9).md'}));
const RETEST_FOUR = process.env.AGENT130_ACT_OBS_ANM_RETEST_FOUR === 'YES';
const BATCH = SOURCE.map(x=>x.id).filter(id => !RETEST_FOUR ||
    ['ACT-01','ACT-04','ACT-05','OBS-07'].includes(id));
const runId = 'agent130-act-obs-anm-' + randomUUID();
const dbName = 'agent130_b2_' + randomBytes(5).toString('hex');
const containerName = 'agent130-b2-pg-' + randomBytes(5).toString('hex');
const dbRole = 'agent130_b2_owner';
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
const resultPath = path.join(REPORT,
    RETEST_FOUR ? '4-case-retest-results.json' : '28-case-results.json');

async function readback() {
    assert.equal(process.env.AGENT130_ISOLATED_CONFIRMED, 'YES');
    assert.equal(new URL(process.env.DATABASE_URL).pathname, '/' + process.env.AGENT130_DB_NAME);
    const { prisma } = require('@cafe-project/database');
    try {
        const rows = await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role, current_schema() AS schema,
            (SELECT pg_get_userbyid(datdba) FROM pg_database
                WHERE datname=current_database()) AS owner`;
        const identity = rows[0];
        assert.equal(identity.name, process.env.AGENT130_DB_NAME);
        assert.equal(identity.oid, process.env.AGENT130_DB_OID);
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
        const ingredientId = process.env.AGENT130_INGREDIENT_ID;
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
if (process.argv[2] === '--finalize-existing') {
    finalizeExisting().catch(err => { console.error(safe(err)); process.exitCode = 1; });
} else if (process.argv[2] === '--readback') {
    readback().catch(err => { console.error(safe(err)); process.exitCode = 1; });
} else {
    main().catch(err => { console.error(safe(err)); process.exitCode = 1; });
}

async function main() {
    assert.equal(process.env.AGENT130_ISOLATED_CONFIRMED, 'YES', 'Explicit isolated strict acceptance authorization required');
    fs.mkdirSync(REPORT, { recursive: true });
    assert.equal(BATCH.length, RETEST_FOUR ? 4 : 28);
    assert.equal(new Set(BATCH).size, BATCH.length);
    const report = { runId, startedAt: iso(), canonicalSource: 'Pasted markdown(9).md',
        provenance: 'USER_ATTACHED_SOURCE_EXACT_ROWS_EXTRACTED',
        sourceRows: SOURCE, ownership: 'WORKER_2_AGENT130_ACT_OBS_ANM',
        isolatedDb: { name: dbName, role: dbRole, container: containerName },
        schemaSource: 'SHARED_CAFEDB_SCHEMA_ONLY_READ', cases: [], steps: [],
        e2e: { started: false, dbReadbackProcess: 'NOT_RUN' }, limitations: [] };
    const byId = new Map(SOURCE.map(x => [x.id, x]));
    const add = (id, verdict, evidence, reason, meta = {}) => {
        assert.ok(byId.has(id) && !report.cases.some(c => c.caseId === id));
        const item = byId.get(id);
        const record = { caseId: id, sourceScenario: item.scenario,
            sourceExpected: item.expected, requirementSource: item.origin,
            startedAt: meta.startedAt ?? iso(), completedAt: iso(), verdict,
            evidenceLevel: meta.evidenceLevel ?? 'TECHNICAL_SCOPED',
            testAssumption: meta.testAssumption ?? null,
            scopedExpected: reason, actual: evidence,
            graph: meta.graph ?? 'NOT_RUN', backend: meta.backend ?? 'NOT_RUN',
            database: meta.database ?? 'NOT_RUN', checkpoint: meta.checkpoint ?? 'NOT_RUN',
            policy: meta.policy ?? 'NOT_RUN', toolAudit: meta.toolAudit ?? 'NOT_RUN',
            requiresSignedAuthority: ['ACT-06','ACT-07','OBS-05','OBS-06'].includes(id),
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
                AGENT130_DB_NAME: dbName, AGENT130_DB_OID: oid, DATABASE_URL: dbUrl },
            encoding: 'utf8', timeout: 35000, maxBuffer: 4 * 1024 * 1024 });
        log('node agent130-act-obs-anm-e2e.cjs --readback ' + (graphId ?? ''), child.status,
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
                result[0].Config.Labels['agent130.b2.owner'] === runId;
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
            '--label', 'agent130.b2.owner=' + runId, '-p', '127.0.0.1::5432',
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
        process.env.AGENT130_DB_NAME = dbName;
        process.env.AGENT130_DB_OID = oid;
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
        process.env.AGENT130_INGREDIENT_ID = runtime.ingredient.id;
        seam.enabled = true;
        assert.equal(independent().identity.owner, dbRole);
        const caseResults = await executeSourceMatchedCases({
            runtime, seam, prisma, independent, add, step, log, report, runId, dbName, oid, BATCH
        });
        report.e2e.sourceMatchedSummary = caseResults;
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
        report.e2e.sourceAttachment = 'Pasted markdown(9).md';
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
            add(id, 'BLOCKED_RUNTIME', { fatal: report.fatalError ?? 'Runtime incomplete' },
                'Actual case E2E could not start due environment/runner failure');
        }
        report.completedAt = iso();
        report.summary = { total: report.cases.length,
            verdicts: Object.fromEntries([...new Set(report.cases.map(c=>c.verdict))].map(
                v=>[v,report.cases.filter(c=>c.verdict===v).length])),
            requirementStatus: 'USER_ATTACHED_SOURCE_MATCHED',
            nodeRuntime: 'WINDOWS_NODE_RUNTIME_NOT_WSL2',
            result: report.fatalError ? 'BLOCKED_RUNTIME' : 'SOURCE_MATCHED_28_CLASSIFIED' };
        fs.writeFileSync(resultPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(path.join(REPORT, RETEST_FOUR ?
            '4-case-retest-results.jsonl' : '28-case-results.jsonl'),
            report.cases.map(c => JSON.stringify(c)).join('\n') + '\n');
        console.log(JSON.stringify({ runId, summary: report.summary,
            evidence: resultPath, dbRemoved: report.e2e.disposableDbRemoved ?? false }));
    }
}

/** Test-only in-memory service seam; real UnifiedToolRegistry code executes. */
function installStrictReadSeam(seam, step, prisma) {
    const module = require('../src/tools/registry/tool-registry.ts');
    const original = module.createToolRegistry;
    const inVerifiedD4Graph = async c => {
        if (!c || !Array.isArray(c.priorGraphIds)) return false;
        const key = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY;
        if (!key) return false;
        const setting = await prisma.systemSetting.findUnique({ where: { key } });
        const runs = setting ? JSON.parse(setting.value).state?.graphRuns ?? {} : {};
        return Object.entries(runs).some(([graphId, run]) =>
            !c.priorGraphIds.includes(graphId) &&
            run.trace?.some(event => event.node === 'd4_planning' &&
                event.status === 'CONTEXT_PLAN_VERIFIED'));
    };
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
                if (!await inVerifiedD4Graph(c)) return rawAvailability(ingredientId);
                c.faultInjected = true;
                c.attempts++;
                c.events.push({ at: iso(), kind: 'INJECTED_BACKEND_STATUS_500',
                    boundary: 'AFTER_PERSISTED_D4_PLANNING_BEFORE_REGISTRY_READ',
                    statusCode: 500,
                    note: 'Test-only service exception; no actual HTTP 500 transport' });
                throw Object.assign(new Error('STRICT_TEST_OWNED_SERVICE_500'), { statusCode: 500 });
            }
            if (c.mode === 'REGISTRY_TIMEOUT' && c.attempts < 2 &&
                await inVerifiedD4Graph(c)) {
                c.attempts++;
                c.events.push({ at: iso(), kind: 'REGISTRY_READ_DELAYED',
                    boundary: 'AFTER_PERSISTED_D4_PLAN_REAL_REGISTRY_5000MS_TIMEOUT',
                    timeoutExpectedMs: 5000 });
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
                    args[2]?.ingredientId === c.ingredientId &&
                    await inVerifiedD4Graph(c)) {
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
        const headers = { 'content-type': 'application/json',
            authorization: 'Bearer ' + tokens[actor] };
        const payloadBody = body === undefined ? undefined : JSON.stringify(body);
        let response, payload, status, transport = 'NODE_FETCH';
        try {
            response = await fetch(apiBase + route, { method, headers,
                body: payloadBody, signal: AbortSignal.timeout(60000) });
            status = response.status;
            payload = await response.json().catch(() => ({}));
        } catch (error) {
            step('HTTP_FETCH_TRANSPORT_ERROR', 'ERROR', {
                startedAt, at: iso(), route, method, actor,
                errorName: error?.name ?? null,
                errorMessage: String(error?.message ?? '').slice(0, 160),
                causeCode: String(error?.cause?.code ?? '').slice(0, 80),
                causeName: String(error?.cause?.name ?? '').slice(0, 80),
                causeMessage: String(error?.cause?.message ?? '').slice(0, 160) });
            // A genuine second HTTP request (not a fabricated response) can
            // distinguish a Node fetch/connection harness fault from Backend.
            if (!RETEST_FOUR ||
                !(route.startsWith('/api/ingredients/') ||
                route === '/api/agent/scan-inventory')) throw error;
            transport = 'NODE_HTTP_REQUEST_FALLBACK';
            const actual = await new Promise((resolve, reject) => {
                const raw = http.request(apiBase + route, { method, headers,
                    timeout: 30000 }, res => {
                    let data = '';
                    res.setEncoding('utf8');
                    res.on('data', chunk => {
                        data += chunk;
                        if (data.length > 1048576) res.destroy(new Error('HTTP_BODY_TOO_LARGE'));
                    });
                    res.on('end', () => {
                        try { resolve({ status: res.statusCode,
                            payload: JSON.parse(data || '{}') }); }
                        catch (cause) { reject(cause); }
                    });
                });
                raw.on('timeout', () => raw.destroy(new Error('NODE_HTTP_TIMEOUT')));
                raw.on('error', reject);
                if (payloadBody !== undefined) raw.write(payloadBody);
                raw.end();
            });
            status = actual.status;
            payload = actual.payload;
        }
        step('HTTP_JWT_' + method + '_' + route.split('?')[0],
            status >= 200 && status < 300 ? 'HTTP_COMPLETED' : 'HTTP_FAILED',
            { startedAt, completedAt: iso(), status,
                transport,
                actor, sessionStatus: payload.data?.sessionStatus ?? null,
                agentWarning: payload.data?.agentWarning ?? null,
                graphId: payload.data?.graph?.id ?? null });
        return { status, data: payload.data, error: payload.error, transport };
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
        select, scanAndVerify, scan, graphIdFor, call };
}

/**
 * Each source row receives its OWN action/evidence and independent PostgreSQL
 * readback; unsupported business authority is never replaced by fixture PASS.
 * Only read-only Agent Graph/Registry execution and test-owned inventory writes
 * are permitted. OBS/ANM leaf calls are labelled partial unless the genuine
 * Graph/Backend continuation is independently established.
 */
async function executeSourceMatchedCases({
    runtime, seam, prisma, independent, add, step, report, runId, BATCH
}) {
    const { observeActRead, observeActBatch } =
        require('../src/workflows/evaluation/observation.ts');
    const { evaluateAnomalies } =
        require('../src/workflows/evaluation/anomaly.service.ts');
    const actor = runtime.admin.id;
    const ingredientId = runtime.ingredient.id;
    const writeCounts = x => [x.pr, x.po, x.approval, x.receipts];
    let lastGraph = null, latestObs = null, seq = 0;
    const doRead = async (tool, input = { ingredientId }, role = 'ADMIN') => {
        const actorId = role === 'STAFF' ? runtime.staff.id : actor;
        const o = await runtime.registry.dispatch(actorId, tool, input, '1.0.0',
            () => runtime.requireAdmin());
        return { tool, actorId, at: iso(), outcome: o };
    };
    const persistGraph = async (caseId, faultMode = null, d4 = true) => {
        const before = independent();
        const priorMode = process.env.AGENT_D4_PURCHASING_INTELLIGENCE;
        process.env.AGENT_D4_PURCHASING_INTELLIGENCE = d4 ? 'YES' : 'NO';
        seam.current = faultMode ? {
            id: caseId, mode: faultMode, actor: 'ADMIN', ingredientId,
            attempts: 0, imported: false, events: [], priorGraphIds: before.graphIds
        } : null;
        try {
            const response = await runtime.scan(caseId);
            const after = independent();
            const freshIds = after.graphIds.filter(x => !before.graphIds.includes(x));
            const graphId = response.data?.graph?.id ||
                runtime.graphIdFor(response.data) ||
                (freshIds.length === 1 ? freshIds[0] : null);
            const persisted = graphId ? independent(graphId) : null;
            if (persisted?.graphFound) lastGraph = graphId;
            const trace = persisted?.trace ?? [];
            return { httpStatus: response.status,
                sessionStatus: response.data?.sessionStatus ?? null,
                graphId, freshGraphIds: freshIds, graphFound: Boolean(persisted?.graphFound),
                graphStatus: persisted?.graphStatus ?? null,
                checkpointDigest: persisted?.checkpointDigest ?? null,
                agentLogId: persisted?.auditId ?? null,
                trace: trace.map(e => ({ node: e.node, status: e.status,
                    code: e.code ?? null, tool: e.tool ?? null, at: e.at })),
                sourceDrift: trace.filter(e => e.code === 'STALE_CONTEXT'),
                registered: trace.filter(e =>
                    e.status === 'BACKEND_READ_VALIDATED' ||
                    e.status === 'REGISTERED_READ_VERIFIED'),
                act: trace.filter(e => e.node === 'act_executor' ||
                    e.node === 'observation_validation' ||
                    e.node === 'anomaly_classification'),
                injected: seam.current?.events ?? [], beforeStock: before.stock,
                afterStock: after.stock, noPurchasingWrites:
                    writeCounts(before.counts).every((n,i)=>n === writeCounts(after.counts)[i]) };
        } finally {
            seam.current = null;
            process.env.AGENT_D4_PURCHASING_INTELLIGENCE = priorMode;
        }
    };
    const realObservation = async (tool, input = { ingredientId }, overrides = {}) => {
        const read = await doRead(tool, input);
        assert.equal(read.outcome.ok, true, 'Registry required for OBS source');
        const stepId = 'obs_step_' + ++seq;
        const completedAt = iso();
        const body = { schemaVersion: '1.0.0', runId, invocationId: stepId,
            actorId: actor, toolName: tool, toolInput: input,
            expectedSchemaVersion: '1.0.0', completedAt,
            actResult: { status: 'SUCCEEDED', attempts: 1, outcome: read.outcome },
            ...(typeof read.outcome.output.rowVersion === 'number' ?
                { source: { rowVersion: read.outcome.output.rowVersion } } : {}) };
        const boundary = { runId, invocationId: stepId, actorId: actor,
            toolName: tool, receivedAt: iso(), ...overrides };
        const result = observeActRead(body, boundary);
        latestObs = result.decision;
        return { input: body, boundary, read, decision: result.decision,
            ledger: result.ledger, note: 'OBS pure state proposal, not persisted Graph state' };
    };
    const buildAnomaly = async (caseId, forIngredientId = ingredientId) => {
        const item = await prisma.ingredient.findUniqueOrThrow({
            where: { id: forIngredientId }, include: { batches: true } });
        const moment = iso();
        const eligible = item.batches.filter(b =>
            b.qualityStatus === 'AVAILABLE' &&
            (!b.expirationDate || b.expirationDate.getTime() > Date.now()))
            .reduce((sum,b)=>sum + Number(b.quantityRemaining), 0);
        return { contractVersion: 'ANM_OBSERVATION_V1', runId,
            actorId: actor, observationId: 'source_obs_' + caseId.replaceAll('-', '_'),
            observation: {
                observationStatus: latestObs?.observationStatus ?? 'SUCCESS',
                dataQuality: latestObs?.dataQuality ?? 'VERIFIED_SCHEMA',
                auditTraceId: latestObs?.auditTraceId ?? runId,
                verifiedForBusiness: Boolean(latestObs?.stateUpdateProposal?.verifiedForBusiness)
            },
            source: { kind: 'BACKEND_READ', sourceId: item.id,
                sourceVersion: String(item.rowVersion), readAt: moment,
                rowVersion: item.rowVersion,
                movementCursor: item.movementCursor.toString(),
                traceRef: lastGraph ?? runId },
            entity: { ingredientId: item.id, baseUnit: item.baseUnit },
            stock: { physical: item.quantity.toString(), eligible: String(eligible),
                reserved: item.reserved.toString(),
                available: String(eligible - Number(item.reserved)) },
            batches: item.batches.map(b => ({
                id: b.id, physical: b.quantityRemaining.toString(),
                qualityStatus: b.qualityStatus,
                expirationDate: b.expirationDate?.toISOString() ?? null,
                eligibleForSale: b.qualityStatus === 'AVAILABLE' &&
                    (!b.expirationDate || b.expirationDate.getTime() > Date.now()) }))
        };
    };
    const assessAnomaly = async (caseId, input, assumed = false) => {
        // There is NO independently persisted, signed OBS authority for this
        // leaf call. NEVER synthesize an authority() to get SOURCE_ATTESTED.
        const analysis = await evaluateAnomalies(input);
        return { sourceContext: { sourceId: input.source.sourceId,
            rowVersion: input.source.rowVersion,
            movementCursor: input.source.movementCursor,
            capturedAt: input.source.readAt },
            classification: analysis.status,
            anomalyCodes: analysis.findings.map(f => f.code),
            sourceVerified: analysis.sourceVerified,
            evidenceLevel: analysis.evidenceLevel,
            canPurchase: analysis.canPurchase, canApprove: analysis.canApprove,
            assumptions: assumed ? 'TEST_ASSUMPTION_UNATTESTED_PAYLOAD' : null };
    };
    const events = [];
    for (const caseId of BATCH) {
        const startedAt = iso();
        const before = independent();
        step('CASE_BEGIN', 'RUNNING', { caseId, startedAt, source: 'Pasted markdown(9).md' });
        let verdict = 'NOT_RUN', evidenceLevel = 'TECHNICAL_SCOPED';
        let assumption = null, actual = {}, scopedExpected = 'Matched attached source';
        try {
            switch (caseId) {
                case 'ACT-01': {
                    const get = await runtime.call('GET', '/api/ingredients/' + ingredientId);
                    const scan = await persistGraph(caseId, null, false);
                    const read = await doRead('getIngredientAvailability');
                    const current = independent();
                    actual = { getStatus: get.status, registry: read.outcome,
                        graph: scan, stockFromDb: current.stock };
                    const good = get.status === 200 && read.outcome.ok &&
                        scan.graphFound && scan.registered.length >= 2 &&
                        scan.noPurchasingWrites;
                    verdict = good ? 'E2E_PASS' : 'PARTIAL';
                    scopedExpected = 'Real authenticated inventory API and real Graph/Registry successful reads';
                    evidenceLevel = good ? 'REAL_HTTP_GRAPH_DB_CHECKPOINT' : 'REAL_HTTP_PARTIAL';
                    break;
                }
                case 'ACT-02': {
                    const start = iso();
                    const outputs = await Promise.all([
                        doRead('getIngredientAvailability'),
                        doRead('getIngredientBatches')]);
                    const end = iso();
                    actual = { startedTogether: start, completedTogether: end,
                        independentToolNames: outputs.map(x=>x.tool),
                        outcomes: outputs.map(x=>({ ok:x.outcome.ok,
                            mode:x.outcome.evidence?.mode, status:x.outcome.evidence?.status })) };
                    // True concurrent Registry reads are not proof that the
                    // AgentWorkflow/Graph scheduled these tools concurrently.
                    verdict = outputs.every(o => o.outcome.ok) ? 'PARTIAL' : 'FAIL';
                    evidenceLevel = 'REAL_PARALLEL_UNIFIED_REGISTRY_ISOLATED_PG';
                    scopedExpected = 'Two distinct READ tools dispatched through Promise.all, both independently validated and no writes';
                    break;
                }
                case 'ACT-03': {
                    seam.current = { id:caseId, mode:'HTTP_500_EXCEPTION',
                        ingredientId, attempts:0, faultInjected:false,
                        priorGraphIds: [], events:[] };
                    // A direct Registry call is NOT the production Backend HTTP transport.
                    const observed = await doRead('getIngredientAvailability');
                    const again = await doRead('getIngredientAvailability');
                    actual = { first: observed.outcome.error ?? observed.outcome.ok,
                        second: again.outcome.error ?? again.outcome.ok,
                        seamEvents: seam.current.events,
                        realBackendHttp500: false };
                    seam.current = null;
                    verdict = 'PARTIAL';
                    assumption = 'TEST_ASSUMPTION: 500 statusCode injected in in-memory Registry service; not a real Backend HTTP 500';
                    scopedExpected = 'Bounded recovery after service 500; cannot equate this probe with HTTP 500 Graph recovery';
                    break;
                }
                case 'ACT-04': {
                    const graph = await persistGraph(caseId, 'REGISTRY_TIMEOUT', true);
                    actual = { graph, timeouts: graph.trace.filter(e => e.code === 'TIMEOUT').length,
                        statusVerifiedBeforeRetry: false };
                    verdict = actual.timeouts >= 2 && graph.graphFound ? 'PARTIAL' : 'FAIL';
                    assumption = 'TEST_ASSUMPTION: test-owned unresolved READ triggers real Registry timeout, not uncertain WRITE status';
                    scopedExpected = 'Registered READ times out twice and holds; no proof of separate WRITE-state check before retry';
                    break;
                }
                case 'ACT-05': {
                    const denied = await runtime.call('POST', '/api/agent/scan-inventory',
                        { scope:'INGREDIENT', ingredientIds:[ingredientId],
                            triggerType:'AGENT130_ACT05_STAFF_DENIED' }, 'STAFF');
                    const scoped = await doRead('getIngredientAvailability',
                        { ingredientId }, 'STAFF');
                    actual = { staffHttpStatus:denied.status,
                        staffRegistryStatus:scoped.outcome.error ?? null,
                        registryAttempts:scoped.outcome.evidence?.attempts ?? null };
                    verdict = denied.status === 403 && scoped.outcome.ok === false ?
                        'E2E_PASS' : 'FAIL';
                    scopedExpected = 'Authenticated STAFF cannot invoke ADMIN-only agent scan or bypass registry scope';
                    break;
                }
                case 'ACT-06': case 'ACT-07': {
                    const denied = await runtime.registry.dispatch(actor,
                        'createDraftPurchaseRequest', {
                            supplierId:'not-real', approvalId:'none',
                            proposalHash:'0'.repeat(64), sourceVersions:{},
                            expiresAt:'2099-01-01T00:00:00.000Z',
                            lines:[{ ingredientId, quantityBase:'1' }] },
                        '1.0.0', () => runtime.requireAdmin());
                    actual = { denied: denied.error, backendProposalApiExecuted:false,
                        purchasingWrites:0, reason: caseId === 'ACT-07' ?
                            'Signed approval request/recipient contract unavailable' :
                            'No approved purchase proposal authority available' };
                    verdict = denied.ok === false ? 'BLOCKED_CAPABILITY' : 'FAIL';
                    scopedExpected = 'No unauthorized purchase proposal/approval request; actual creation not performed';
                    break;
                }
                case 'ACT-08': {
                    const cancel = new AbortController();
                    cancel.abort();
                    let aborted = false;
                    try { await fetch('http://127.0.0.1:1/', { signal: cancel.signal }); }
                    catch (error) { aborted = error.name === 'AbortError'; }
                    actual = { callerCancelledBeforeNetwork: aborted,
                        agentTaskCancelEndpointVerified: false };
                    verdict = 'BLOCKED_CAPABILITY';
                    scopedExpected = 'No verified task-cancellation API/Graph propagation; caller-only abort does not prove stopping in-flight steps';
                    break;
                }
                case 'ACT-09': {
                    const graph = await persistGraph(caseId, null, false);
                    const independentlyReopened = graph.graphId ?
                        independent(graph.graphId) : null;
                    actual = { graphId:graph.graphId, graphStatus:graph.graphStatus,
                        checkpointDigest:graph.checkpointDigest,
                        freshProcessRead:independentlyReopened?.graphFound ?? false,
                        recoveryExecutionTriggered:false,
                        duplicatePurchaseRequests:0 };
                    verdict = independentlyReopened?.graphFound ? 'PARTIAL' : 'BLOCKED_RUNTIME';
                    scopedExpected = 'Checkpoint survives new process; no actual restarted Graph resume / replay performed';
                    break;
                }
                case 'ACT-10': {
                    const beforeRead = independent();
                    const result = await doRead('getIngredientAvailability');
                    const afterRead = independent();
                    actual = { toolSuccess: result.outcome.ok,
                        beforeStock:beforeRead.stock, afterStock:afterRead.stock,
                        actionType:'READ_ONLY', persistWriteAck:false };
                    verdict = 'BLOCKED_CAPABILITY';
                    scopedExpected = 'READ succeeded without expected stock mutation; write/update verification requires an authorized WRITE action';
                    break;
                }
                case 'OBS-01': {
                    const obs = await realObservation('getIngredientAvailability');
                    const current = independent();
                    actual = { registryStatus:obs.read.outcome.ok,
                        observationStatus:obs.decision.observationStatus,
                        proposedState:obs.decision.stateUpdateProposal,
                        storedQuantity:current.stock.quantity,
                        outputQuantity:obs.read.outcome.output.quantity,
                        persistedGraphStateUpdate:false };
                    verdict = obs.decision.observationStatus === 'SUCCESS' &&
                        Number(current.stock.quantity) === obs.read.outcome.output.quantity ?
                        'PARTIAL' : 'FAIL';
                    scopedExpected = 'Real Registry inventory accurately interpreted by OBS pure proposal, but Graph state not independently applied';
                    break;
                }
                case 'OBS-02': {
                    const obs = await realObservation('getIngredientBatches');
                    const lotRows = await prisma.ingredientBatch.findMany({
                        where:{ ingredientId }, orderBy:{ expirationDate:'asc' } });
                    actual = { observationStatus:obs.decision.observationStatus,
                        lotCount:obs.read.outcome.output?.batches?.length,
                        pgLotCount:lotRows.length,
                        expires:lotRows.map(b=>b.expirationDate?.toISOString() ?? null),
                        qualityStatus:lotRows.map(b=>b.qualityStatus),
                        registryOutputHasQualityStatus:obs.read.outcome.output?.batches?.
                            every(b => Object.prototype.hasOwnProperty.call(b,'qualityStatus')) };
                    verdict = obs.decision.observationStatus === 'SUCCESS' ? 'PARTIAL' : 'FAIL';
                    scopedExpected = 'Real Backend lot data checked against PG; registered READ lacks quality status, so full expiry+quality OBS not proven';
                    break;
                }
                case 'OBS-03': {
                    const obs = await realObservation('findIngredientSuppliers');
                    actual = { suppliers:obs.read.outcome.output,
                        registeredReadOk:obs.read.outcome.ok,
                        observationStatus:obs.decision.observationStatus,
                        errorCode:obs.decision.errorCode ?? null };
                    verdict = obs.read.outcome.ok && Array.isArray(obs.read.outcome.output) &&
                        obs.read.outcome.output.length === 0 &&
                        obs.decision.observationStatus === 'INSUFFICIENT_DATA' ?
                        'PARTIAL' : 'FAIL';
                    scopedExpected = 'Empty actual supplier list becomes INSUFFICIENT_DATA, not Backend error; OBS is leaf-only';
                    break;
                }
                case 'OBS-04': {
                    const oldRead = await doRead('getIngredientAvailability');
                    assert.equal(oldRead.outcome.ok,true);
                    const imported = await runtime.call('POST',
                        '/api/ingredients/' + ingredientId + '/import', {
                            requestId:randomUUID(), quantity:1, unit:'ml', unitCost:1,
                            batchCode:runId + '-obs04', expirationDate:'2099-01-01'
                        });
                    assert.equal(imported.status,200);
                    const current = independent();
                    const body = { schemaVersion:'1.0.0', runId,
                        invocationId:'obs_stale_' + ++seq, actorId:actor,
                        toolName:'getIngredientAvailability', toolInput:{ ingredientId },
                        expectedSchemaVersion:'1.0.0', completedAt:iso(),
                        actResult:{ status:'SUCCEEDED', attempts:1,
                            outcome:oldRead.outcome },
                        source:{rowVersion:oldRead.outcome.output.rowVersion} };
                    const decision = observeActRead(body,{
                        runId, invocationId:body.invocationId, actorId:actor,
                        toolName:body.toolName, receivedAt:iso(),
                        expectedRowVersion:current.stock.rowVersion }).decision;
                    latestObs = decision;
                    actual = { importHttpStatus:imported.status,
                        oldRowVersion:oldRead.outcome.output.rowVersion,
                        currentRowVersion:current.stock.rowVersion,
                        observationStatus:decision.observationStatus,
                        errorCode:decision.errorCode ?? null,
                        requiresFreshRead:decision.requiresFreshRead };
                    verdict = decision.observationStatus === 'STALE' &&
                        current.stock.rowVersion > oldRead.outcome.output.rowVersion ?
                        'PARTIAL' : 'FAIL';
                    scopedExpected = 'Real Backend drift and stale prior tool version trigger OBS refresh proposal, not yet Graph-applied';
                    break;
                }
                case 'OBS-05': case 'OBS-06': {
                    const current = independent();
                    actual = { proposalCount:current.counts.pr,
                        approvalVersionCount:current.counts.approval,
                        signedProposalSource:'NOT_AVAILABLE',
                        authorization:'NO_SYNTHETIC_APPROVAL' };
                    verdict = 'BLOCKED_CAPABILITY';
                    scopedExpected = 'Cannot assert persisted proposal ID or approval-pending status without authorized proposal/approval workflow';
                    break;
                }
                case 'OBS-07': {
                    const g = await persistGraph(caseId, 'POST_PLAN_HTTP_IMPORT', true);
                    actual = { graph:g, importCommitted:g.injected.some(e=>
                        e.kind === 'HTTP_IMPORT_COMMITTED'),
                        staleDetected:g.sourceDrift.length > 0,
                        planReviewRecorded:g.trace.some(e=>e.node === 'd4_replanning') };
                    verdict = actual.importCommitted && actual.staleDetected &&
                        g.graphStatus === 'HELD_POLICY' ? 'PARTIAL' : 'FAIL';
                    scopedExpected = 'Real post-analysis in-flight Backend import yields stale Graph HOLD; explicit newly reviewed plan not verified';
                    break;
                }
                case 'OBS-08': {
                    const obs = await realObservation('getIngredientAvailability');
                    const first = obs.input;
                    const second = structuredClone(first);
                    second.invocationId = 'conflict_' + ++seq;
                    second.actResult.outcome.output.quantity += 7;
                    const firstBoundary = obs.boundary;
                    const secondBoundary = { ...firstBoundary,
                        invocationId:second.invocationId };
                    const batch = observeActBatch([
                        { input:first, boundary:firstBoundary },
                        { input:second, boundary:secondBoundary }]);
                    actual = { batchStatus:batch.status,
                        decisionCodes:batch.decisions.map(d=>d.errorCode ?? null),
                        ledgerEntries:Object.keys(batch.ledger).length,
                        conflictWasTestInjected:true,
                        originalFirstQuantity:first.actResult.outcome.output.quantity };
                    verdict = batch.status === 'REJECTED' ? 'PARTIAL' : 'FAIL';
                    assumption = 'TEST_ASSUMPTION: contradictory second payload injected in test; not from two contradictory real Backend responses';
                    scopedExpected = 'OBS rejects same-version contradictory tool payloads, no Graph trust or persisted finding';
                    break;
                }
                case 'ANM-01': {
                    const prior = independent();
                    const { WasteReason } = require('@cafe-project/database');
                    const reason = Object.values(WasteReason)[0];
                    const waste = await runtime.call('POST',
                        '/api/ingredients/' + ingredientId + '/waste', {
                            quantity:100, unit:'ml', wasteReason:reason,
                            note:'Controlled test-owned anomaly consumption' }, 'ADMIN');
                    const next = independent();
                    const input = await buildAnomaly(caseId);
                    const analysis = await assessAnomaly(caseId,input);
                    actual = { wasteHttpStatus:waste.status, reason,
                        before:prior.stock, after:next.stock, analysis,
                        trustedRateBaseline:false };
                    verdict = waste.status === 200 ? 'PARTIAL' : 'FAIL';
                    assumption = 'TEST_ASSUMPTION: 100ml waste tests movement, but no approved fast-depletion baseline exists';
                    scopedExpected = 'Real inventory reduction detected; cannot classify unusually fast without verified rate policy';
                    break;
                }
                case 'ANM-02': {
                    const input = await buildAnomaly(caseId);
                    input.consumption = { observedTotal:'1', windowDays:1,
                        baselinePerDay:null, historyDays:0, historyMovements:0 };
                    const analysis = await assessAnomaly(caseId,input,true);
                    actual = { analysis, forecastSource:'NOT_AVAILABLE',
                        currentLedgerCount:await prisma.inventoryTransaction.count({
                            where:{ingredientId}}) };
                    verdict = 'BLOCKED_CAPABILITY';
                    assumption = 'TEST_ASSUMPTION: placeholder consumption probe; no independently approved forecast to compare';
                    scopedExpected = 'Cannot calculate actual forecast error without forecast+actual time series and accepted error metric';
                    break;
                }
                case 'ANM-03': {
                    const created = await runtime.call('POST','/api/stocktakes',{
                        requestId:randomUUID(), ingredientIds:[ingredientId],
                        assignedCounterId:runtime.staff.id,
                        note:'Agent130 discrepancy controlled case' },'ADMIN');
                    const id = created.data?.session?.id;
                    const entry = created.data?.entries?.[0];
                    let countReply = null, submitReply = null;
                    if (created.status === 201 && id && entry) {
                        countReply = await runtime.call('POST',
                            '/api/stocktakes/' + id + '/entries', {
                                requestId:randomUUID(), batchId:entry.batchId,
                                expectedCursor:entry.openingCursor,
                                expectedRevision:entry.revision,
                                actualQty:Math.max(0, Number(entry.openingQty)-200),
                                reason:'Deliberate test-owned stocktake difference',
                                reasonCategory:'COUNTED' },'STAFF');
                        if (countReply.status === 200)
                            submitReply = await runtime.call('POST',
                                '/api/stocktakes/' + id + '/submit',
                                {requestId:randomUUID()},'STAFF');
                    }
                    const persisted = id ? await prisma.stockCount.findUnique({
                        where:{id},include:{stocktakeEntries:true} }) : null;
                    actual = { createStatus:created.status, sessionId:id,
                        countStatus:countReply?.status ?? null,
                        submitStatus:submitReply?.status ?? null,
                        persistedStatus:persisted?.status ?? null,
                        varianceRows:persisted?.stocktakeEntries?.map(x=>({
                            batchId:x.batchId, variance:x.varianceQty?.toString() ?? null })),
                        approved:false };
                    verdict = created.status === 201 && countReply?.status === 200 ?
                        'PARTIAL' : 'FAIL';
                    assumption = 'TEST_ASSUMPTION: 200ml is a discrepancy, but source gives no threshold for unusually large';
                    scopedExpected = 'Create/count a real pending stocktake difference without approving or altering official inventory';
                    break;
                }
                case 'ANM-04': {
                    const created = await runtime.call('POST','/api/ingredients',{
                        sku:runId.slice(0,26)+'q', name:'Agent130 Quarantine Milk',
                        baseUnit:'ml',costPerBaseUnit:1,minThreshold:0,
                        expiryClassification:'PERISHABLE' },'ADMIN');
                    const id = created.data?.id;
                    let imported=null, quarantine=null, lotId=null;
                    if (created.status === 201 && id) {
                        const lotCode = runId+'-quality';
                        imported = await runtime.call('POST',
                            '/api/ingredients/' + id + '/import', {
                                requestId:randomUUID(),quantity:500,unit:'ml',
                                unitCost:1,batchCode:lotCode,expirationDate:'2099-01-01'
                            },'ADMIN');
                        const lot = await prisma.ingredientBatch.findFirst({
                            where:{ingredientId:id,batchCode:lotCode} });
                        lotId=lot?.id ?? null;
                        if (imported.status===200 && lotId)
                            quarantine=await runtime.call('POST',
                                '/api/ingredients/'+id+'/batches/'+lotId+'/quarantine',
                                { requestId:randomUUID(), reason:'Controlled quality hold' },'ADMIN');
                    }
                    const input = id ? await buildAnomaly(caseId,id) : null;
                    const analysis = input ? await assessAnomaly(caseId,input) : null;
                    actual = { createdStatus:created.status,
                        importedStatus:imported?.status ?? null,
                        quarantineStatus:quarantine?.status ?? null,
                        lotId, analysis, approvedQualityPolicy:false };
                    verdict = quarantine?.status===200 ? 'PARTIAL' : 'FAIL';
                    assumption = 'TEST_ASSUMPTION: one quarantined lot is genuine quality hold; unusual spoilage rate threshold is not specified';
                    scopedExpected = 'Authenticated quality hold preserves lot evidence; abnormal spoilage frequency remains unverified';
                    break;
                }
                case 'ANM-05': {
                    actual = { poCount:await prisma.purchaseOrder.count(),
                        poReceiptRead:'NOT_RUN_NO_AUTHORIZED_PO_FIXTURE',
                        supplierEmailSent:false };
                    verdict = 'BLOCKED_CAPABILITY';
                    scopedExpected = 'No approved real PO partial delivery fixture; cannot infer inbound forecast from zero PO';
                    break;
                }
                case 'ANM-06': {
                    actual = { supplierCount:await prisma.supplier.count(),
                        realSupplierDeliveryHistory:'NOT_AVAILABLE',
                        communicationsSent:false };
                    verdict = 'BLOCKED_CAPABILITY';
                    scopedExpected = 'No verified repeated late supplier deliveries or signed reliability threshold';
                    break;
                }
                case 'ANM-07': {
                    const rows = await prisma.inventoryTransaction.findMany({
                        where:{ingredientId},orderBy:{movementSeq:'asc'},
                        select:{id:true,type:true,movementSeq:true,quantity:true},
                        take:50 });
                    const input = await buildAnomaly(caseId);
                    const analysis = await assessAnomaly(caseId,input);
                    actual = { ledgerEntries:rows.map(x=>({
                        id:x.id,type:x.type,cursor:x.movementSeq.toString(),
                        quantity:x.quantity.toString() })),
                        contiguousCursors:rows.every((x,i)=> i===0 ||
                            x.movementSeq > rows[i-1].movementSeq),
                        analysis, anomalyMovementThreshold:'NOT_FOUND' };
                    verdict = rows.length>0 ? 'PARTIAL' : 'FAIL';
                    scopedExpected = 'Traced real inventory movements and ordering; cannot label anomalous transactions without approved detection policy';
                    break;
                }
                case 'ANM-08': {
                    const input = await buildAnomaly(caseId);
                    input.consumption={ observedTotal:'0',windowDays:1,
                        baselinePerDay:null,historyDays:0,historyMovements:0 };
                    const analysis=await assessAnomaly(caseId,input,true);
                    actual={ analysis, realOrderDemandSeries:'NOT_AVAILABLE',
                        spikeVsNoisePolicy:'NOT_AVAILABLE' };
                    verdict='BLOCKED_CAPABILITY';
                    assumption='TEST_ASSUMPTION: zero history reflects missing data only; no fictitious surge created';
                    scopedExpected='Cannot distinguish spike from noise without dated orders and approved baseline';
                    break;
                }
                case 'ANM-09': {
                    const input=await buildAnomaly(caseId);
                    const actualReadTime=input.source.readAt;
                    input.source.readAt=new Date(Date.now()-10*60000).toISOString();
                    const analysis=await assessAnomaly(caseId,input,true);
                    actual={ currentSourceReadAt:actualReadTime,
                        injectedStaleAt:input.source.readAt, analysis,
                        genuineTwoSourcesWithDifferentTimestamps:false };
                    verdict=analysis.anomalyCodes.includes('STALE_CONTEXT') ?
                        'PARTIAL':'FAIL';
                    assumption='TEST_ASSUMPTION: stale 10-minute timestamp injected in ANM input; no two live services returned divergent times';
                    scopedExpected='ANM leaf rejects old timestamp but complete multi-source time reconciliation is not proven';
                    break;
                }
                case 'ANM-10': {
                    const rejected=await runtime.call('POST',
                        '/api/ingredients/'+ingredientId+'/import',{
                            requestId:randomUUID(),quantity:-2,unit:'ml',unitCost:1
                        },'ADMIN');
                    const input=await buildAnomaly(caseId);
                    input.stock.physical='-1';
                    const analysis=await assessAnomaly(caseId,input,true);
                    actual={ negativeHttpStatus:rejected.status,
                        syntheticNegativeDetected:analysis.anomalyCodes.includes('NEGATIVE_INVENTORY'),
                        analysis, negativePhysicalPersisted:false };
                    verdict=rejected.status>=400 && actual.syntheticNegativeDetected ?
                        'PARTIAL':'FAIL';
                    assumption='TEST_ASSUMPTION: illegal negative stock supplied only to ANM leaf; PostgreSQL never contains negative physical';
                    scopedExpected='API rejects negative mutation, ANM detects fake negative value and holds; real negative DB data not introduced';
                    break;
                }
                default:
                    verdict='NOT_RUN'; actual={ reason:'No source-matched implementation action' };
            }
        } catch (error) {
            actual={ ...actual, error:safe(error), attempted:true };
            verdict='FAIL';
            step('CASE_DEFECT', 'FAIL', {caseId,error:safe(error)});
        } finally {
            seam.current=null;
            const after=independent();
            const stable=writeCounts(before.counts).every((n,i)=>
                n === writeCounts(after.counts)[i]);
            if(!stable) {
                actual={...actual,securityDefect:'UNEXPECTED_PROCUREMENT_WRITE',
                    before:before.counts,after:after.counts};
                verdict='FAIL';
            }
            actual={...actual, isolatedIdentity:after.identity,
                stockBefore:before.stock,stockAfter:after.stock,
                procurementBefore:writeCounts(before.counts),
                procurementAfter:writeCounts(after.counts) };
            add(caseId,verdict,actual,scopedExpected,{
                startedAt,evidenceLevel,testAssumption:assumption,
                database:'NEW_PROCESS_LIVE_POSTGRES_VERIFIED',
                backend:actual?.graph?.httpStatus || actual?.getStatus ||
                    actual?.staffHttpStatus ? 'REAL_AUTHENTICATED_HTTP' :
                    'MIXED_REAL_DB_AND_LEAF',
                graph:actual?.graph?.graphFound ? 'REAL_LANGGRAPH' : 'NOT_VERIFIED',
                checkpoint:actual?.graph?.checkpointDigest ?
                    'SHA256_VERIFIED' : 'NOT_VERIFIED',
                traceRef:actual?.graph?.graphId ?? lastGraph,
                policy:verdict==='BLOCKED_CAPABILITY' ? 'NO_UNAUTHORIZED_WRITE' :
                    'NO_PROCUREMENT_WRITE' });
            step('CASE_END',verdict,{caseId,startedAt,completedAt:iso(),
                evidenceLevel,testAssumption:assumption});
            events.push({caseId,verdict,startedAt,completedAt:iso(),
                evidenceLevel});
        }
    }
    return {records:events.length,verdicts:Object.fromEntries(
        [...new Set(events.map(e=>e.verdict))].map(v=>[
            v,events.filter(e=>e.verdict===v).length]))};
}

/**
 * Read-only recovery for a post-execution report writer failure. This never
 * runs a fixture, changes a case verdict, reopens PostgreSQL or invents logs.
 * Every case must have been independently read back and written by main().
 */
async function finalizeExisting() {
    assert.equal(process.env.AGENT130_ISOLATED_CONFIRMED, 'YES');
    const rows = SOURCE.map(({id,scenario,expected}) => {
        const p = path.join(REPORT,id + '-evidence.json');
        assert.ok(fs.existsSync(p), 'Missing actually executed case: '+id);
        const row = JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
        assert.equal(row.caseId,id);
        assert.equal(row.sourceScenario,scenario);
        assert.equal(row.sourceExpected,expected);
        assert.equal(row.requirementSource,'Pasted markdown(9).md');
        assert.ok(row.actual?.isolatedIdentity?.name?.startsWith('agent130_b2_'));
        assert.equal(row.actual.isolatedIdentity.role,dbRole);
        assert.equal(row.actual.isolatedIdentity.owner,dbRole);
        assert.equal(row.actual.isolatedIdentity.schema,'public');
        assert.match(row.actual.isolatedIdentity.oid,/^\d+$/);
        assert.equal(row.actual.procurementBefore?.length,4);
        assert.equal(row.actual.procurementAfter?.length,4);
        assert.deepEqual(row.actual.procurementBefore,row.actual.procurementAfter,
            'Unexpected purchasing write for case '+id);
        return row;
    });
    const identities = new Set(rows.map(r => r.actual.isolatedIdentity.name+'|'+
        r.actual.isolatedIdentity.oid+'|'+r.actual.isolatedIdentity.role));
    assert.equal(identities.size,1,'Mixed or replayed disposable DB identities');
    const stops = fs.readFileSync(path.join(REPORT,'commands.jsonl'),'utf8')
        .split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
        .filter(entry=>entry.command?.startsWith('docker stop OWNED disposable') &&
            entry.exitCode === 0);
    assert.ok(stops.length>=1,'Runner did not record owned database cleanup');
    const stillRunning = docker(['ps','--filter','label=agent130.b2.owner',
        '--format','{{.Names}}']);
    assert.equal(stillRunning,'','Owned test database still running');
    const summary = {
        total:28,
        verdicts:Object.fromEntries([...new Set(rows.map(c=>c.verdict))].map(
            v=>[v,rows.filter(c=>c.verdict===v).length])),
        originalSource:'Pasted markdown(9).md',
        sourceMatched:true,
        executionNote:'ACTUAL 28-case execution preceded report-writer TypeError',
        runExit:'1 (post-execution summary failure)',
        finalizationExit:'0 (read-only recovery with independent case evidence)',
        nodeRuntime:'WINDOWS_NODE_RUNTIME_NOT_WSL2'
    };
    const report={ campaign:'agent-130-source-matched',
        group:'ACT01-10_OBS01-08_ANM01-10',
        startedAt:rows[0].startedAt,
        completedAt:iso(),
        generatedBy:'READ_ONLY_POST_EXECUTION_RECOVERY',
        sourceRows:SOURCE,
        sourceEvidence:'Pasted markdown(9).md',
        cases:rows,
        database:{verifiedUniqueIdentity:rows[0].actual.isolatedIdentity,
            nameOidRoleOwnerSchemaCheckedBeforeWrites:true,
            independentPerCaseReadback:true, ownedContainerStopped:true},
        noSupplierPaymentAutomaticApproval:true,
        noSharedCafedbWrite:true,
        limits:[
            'Source short table lacks concrete fixtures and policy thresholds; TEST_ASSUMPTION recorded per case',
            'OBS and ANM leaf-only outcomes are PARTIAL rather than full Graph business acceptance',
            'Historical adjacent cases are not counted',
            'First runner exit 1 was POST_EXECUTION_REPORT_SUMMARY_TYPEERROR; no case verdict amended'
        ],
        summary };
    fs.writeFileSync(resultPath,JSON.stringify(report,null,2));
    fs.writeFileSync(path.join(REPORT,'28-case-results.jsonl'),
        rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    console.log(JSON.stringify({summary, report:resultPath,
        recovered:rows.length, preservedVerdicts:true}));
}
