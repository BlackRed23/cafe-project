'use strict';
/**
 * EXP-AUD-01..10, EXP-EFF-01..10 bounded isolated PostgreSQL + authenticated Backend + actual Graph evidence.
 * Run only with EXP_AUDEFF_ISOLATED_DB_CONFIRMED=YES; records all failures and limitations.
 * This runner owns fixtures only in exp_inv_worker3_20261121 (OID 62416).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });

const DB_NAME = 'exp_audeff_338eff91';
const DB_OID = '67420';
const OUT = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-exp-remaining-102/batch5';
const runId = 'exp-audeff-' + randomUUID();
const rawDir = path.join(OUT, 'raw');
const jsonFile = path.join(rawDir, runId + '.json');
const stepsFile = path.join(rawDir, runId + '-steps.jsonl');
const mdFile = path.join(OUT, 'EXP-AUD-EFF-REAL-BUSINESS-ACCEPTANCE.md');
const safeError = e => String(e?.stack || e).replace(/(?:postgresql?:\/\/)[^\s]+/gi, '[DB_URL_REDACTED]').slice(0, 1600);
const docker = args => execFileSync('docker', args, {
    encoding: 'utf8', windowsHide: true, timeout: 40000,
    stdio: ['ignore', 'pipe', 'pipe']
}).trim();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
async function freePort() {
    const server = net.createServer();
    const port = await listen(server);
    await new Promise(resolve => server.close(resolve));
    return port;
}
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
const canonical = [
    ["EXP-AUD-01", "Agent lập kế hoạch"],
    ["EXP-AUD-02", "Agent lựa chọn công cụ"],
    ["EXP-AUD-03", "Tool trả kết quả"],
    ["EXP-AUD-04", "Agent thay đổi kế hoạch"],
    ["EXP-AUD-05", "Agent tính lượng nhập"],
    ["EXP-AUD-06", "Agent từ chối thực thi do thiếu dữ liệu"],
    ["EXP-AUD-07", "Đề xuất bị từ chối"],
    ["EXP-AUD-08", "Người quản lý phê duyệt"],
    ["EXP-AUD-09", "Workflow thất bại"],
    ["EXP-AUD-10", "Phát lại một nhiệm vụ"],
    ["EXP-EFF-01", "Kiểm tra tồn một nguyên liệu"],
    ["EXP-EFF-02", "Kiểm tra 10 nguyên liệu"],
    ["EXP-EFF-03", "Kiểm tra 100 nguyên liệu"],
    ["EXP-EFF-04", "Đề xuất nhập một nguyên liệu"],
    ["EXP-EFF-05", "Đề xuất nhập nhiều nguyên liệu"],
    ["EXP-EFF-06", "Nhiều nhà cung cấp"],
    ["EXP-EFF-07", "Có kiểm kê chưa duyệt"],
    ["EXP-EFF-08", "Tool gặp lỗi"],
    ["EXP-EFF-09", "Nhiệm vụ có nhiều vòng replan"],
    ["EXP-EFF-10", "Chạy lặp nhiều nhiệm vụ"],
];
const report = {
    runId, startedAt: new Date().toISOString(), scope: 'EXP-AUD-01..10, EXP-EFF-01..10',
    canonicalSource: 'run-20261121-full/canonical-122-scenarios.json',
    isolatedDatabase: DB_NAME, expectedOid: DB_OID,
    evidenceClass: 'LIVE_JWT_HTTP_BACKEND_LANGGRAPH_POSTGRES_WITH_INDEPENDENT_PSQL',
    cases: [], steps: [], setup: [], limitations: []
};
fs.mkdirSync(rawDir, { recursive: true });
function step(id, action, expected, actual, verdict, evidence = undefined) {
    const row = { time: new Date().toISOString(), scenarioId: id,
        action, expected, actual, verdict, ...(evidence ? { evidence } : {}) };
    report.steps.push(row);
    fs.appendFileSync(stepsFile, JSON.stringify(row) + '\n');
    return row;
}
const statusCounts = () => report.cases.reduce((acc, c) => {
    acc[c.verdict] = (acc[c.verdict] || 0) + 1;
    return acc;
}, {});
function writeReport() {
    report.completedAt = new Date().toISOString();
    report.statusCounts = statusCounts();
    fs.writeFileSync(jsonFile, JSON.stringify(report, null, 2));
    const lines = [
        '# EXP-BIZ-01..10 + EXP-ADP-01..10 — Kiểm thử nghiệp vụ thực với PostgreSQL cô lập', '',
        `- Run ID: ${runId}`,
        `- Database: \`${DB_NAME}\`, OID \`${DB_OID}\`, \`cafedb\` OID \`27908\`.`,
        `- Evidence: ${report.evidenceClass}`,
        `- Counts: ${JSON.stringify(report.statusCounts)}`,
        `- Steps: ${report.steps.length}; chi tiết: \`raw/${runId}-steps.jsonl\`.`, '',
        '| Kịch bản | Kỳ vọng từ danh mục | Kết quả | Ghi chú / bằng chứng |',
        '|---|---|---|---|'
    ];
    for (const c of report.cases) lines.push(`| ${c.id} | ${c.title} | ${c.verdict} | ${String(c.note || c.error || c.graph?.status || '').replace(/\|/g, '/') .slice(0, 170)} |`);
    lines.push('', '## Định nghĩa mức độ bằng chứng', '',
        '- **E2E_PASS**: Backend HTTP xác thực, Graph được thực thi (hoặc lỗi an toàn được giữ lại) và kiểm tra lại dữ liệu bằng phiên PostgreSQL độc lập.',
        '- **PARTIAL**: Có dữ liệu thực và kiểm chứng, nhưng hành vi chính chưa có đầy đủ API/Graph hoặc chưa chứng minh đúng thời điểm.',
        '- **BLOCKED_CAPABILITY**: Thiếu API/model tích hợp cần thiết; không suy diễn thành PASS.',
        '- **FAIL**: Sai kỳ vọng, lỗi môi trường hoặc lỗi kiểm thử thực tế.', '',
        '## Giới hạn và điều kiện kiểm chứng', '',
        ...report.limitations.map(v => '- ' + v), '',
        `JSON: \`raw/${runId}.json\`.`);
    fs.writeFileSync(mdFile, lines.join('\n') + '\n');
}
const psql = sql => docker(['exec', 'cafe_postgres', 'psql', '-U', 'cafedb',
    '-d', DB_NAME, '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
function checkPsqlIdentity() {
    const value = psql('SELECT current_database() || \'|\' || (SELECT oid::text FROM pg_database WHERE datname=current_database()) || \'|\' || current_user');
    assert.equal(value, DB_NAME + '|' + DB_OID + '|cafedb', 'Wrong independent PostgreSQL target');
    return value;
}
function dbSnapshot(id) {
    assert.match(id, /^[A-Za-z0-9_-]{1,120}$/);
    checkPsqlIdentity();
    const sql = `SELECT json_build_object(
      'quantity', (SELECT quantity::text FROM "Ingredient" WHERE id='${id}'),
      'reserved', (SELECT reserved::text FROM "Ingredient" WHERE id='${id}'),
      'threshold', (SELECT "minThreshold"::text FROM "Ingredient" WHERE id='${id}'),
      'version', (SELECT "rowVersion" FROM "Ingredient" WHERE id='${id}'),
      'cursor', (SELECT "movementCursor"::text FROM "Ingredient" WHERE id='${id}'),
      'batchSum', (SELECT COALESCE(SUM("quantityRemaining"),0)::text FROM "IngredientBatch" WHERE "ingredientId"='${id}'),
      'usable', (SELECT COALESCE(SUM("quantityRemaining") FILTER (WHERE "qualityStatus"='AVAILABLE' AND ("expirationDate" IS NULL OR "expirationDate">now())),0)::text FROM "IngredientBatch" WHERE "ingredientId"='${id}'),
      'lotCount', (SELECT count(*) FROM "IngredientBatch" WHERE "ingredientId"='${id}'),
      'expiredLots', (SELECT count(*) FROM "IngredientBatch" WHERE "ingredientId"='${id}' AND "expirationDate"<=now() AND "quantityRemaining">0),
      'heldLots', (SELECT count(*) FROM "IngredientBatch" WHERE "ingredientId"='${id}' AND "qualityStatus"<>'AVAILABLE' AND "quantityRemaining">0),
      'reservationRows', (SELECT count(*) FROM "InventoryTransaction" WHERE "ingredientId"='${id}' AND type='RESERVE') )`;
    return JSON.parse(psql(sql));
}
function expectQuantity(id, actual, expected) {
    for (const [key, value] of Object.entries(expected)) {
        assert.equal(Number(actual[key]), value, `${id}: ${key} expected ${value}, got ${actual[key]}`);
    }
    step(id, 'Independent PostgreSQL readback', expected, actual, 'PASS');
}

async function main() {
    assert.equal(process.env.EXP_AUDEFF_ISOLATED_DB_CONFIRMED, 'YES',
        'EXP_AUDEFF_ISOLATED_DB_CONFIRMED=YES required');
    const from = new URL(process.env.DATABASE_URL);
    assert.equal(from.pathname, '/cafedb', 'Expected known .env source; refusing unverified target');
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    assert.equal(checkPsqlIdentity(), DB_NAME + '|' + DB_OID + '|cafedb');
    assert.equal(psql(`SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`), '56');
    report.setup.push('Database name/OID/role verified from separate PostgreSQL process before writes');
    let apiServer, agentServer, prisma, proxyOwned = false, proxyId;
    const proxyName = 'exp-audeff-' + randomUUID().slice(0, 12);
    const ownsProxy = () => {
        if (!proxyOwned) return false;
        try {
            const result = JSON.parse(docker(['inspect', proxyName]));
            return result.length === 1 && result[0].Id === proxyId &&
                result[0].Config.Labels?.['exp.audeff.run'] === runId;
        } catch { return false; }
    };
    try {
        const networks = JSON.parse(docker(['inspect', 'cafe_postgres', '--format', '{{json .NetworkSettings.Networks}}']));
        const pgHost = networks.bridge?.IPAddress;
        assert.match(pgHost ?? '', /^\d{1,3}(?:\.\d{1,3}){3}$/);
        docker(['image', 'inspect', 'cafe-agent:local', '--format', '{{.Id}}']);
        const port = await freePort();
        const proxy = ['const net=require("node:net");',
            'net.createServer(c=>{const u=net.connect(5432,process.env.PG_TARGET);',
            'c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());',
            'c.pipe(u);u.pipe(c)}).listen(27393,"0.0.0.0")'].join('');
        proxyId = docker(['run', '--rm', '-d', '--name', proxyName, '--label',
            'exp.audeff.run=' + runId, '--network', 'bridge', '-p', '127.0.0.1:' + port + ':27393',
            '-e', 'PG_TARGET=' + pgHost, '--entrypoint', 'node', 'cafe-agent:local', '-e', proxy]);
        proxyOwned = true;
        assert.ok(ownsProxy());
        from.hostname = '127.0.0.1';
        from.port = String(port);
        from.pathname = '/' + DB_NAME;
        process.env.DATABASE_URL = from.toString();
        process.env.NODE_ENV = 'test';
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_ACT_READ_EXECUTION = 'YES';
        process.env.AGENT_SERVICE_TIMEOUT_MS = '45000';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = 'agent.workflow.checkpoint.v1.' + runId;
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        for (const key of ['ACT_E2E_ENABLE_FAULTS', 'ACT_E2E_FAULT_CASE', 'ACT_E2E_FAULT_INGREDIENT_ID']) delete process.env[key];
        require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
        ({ prisma } = require('@cafe-project/database'));
        // The temporary Docker TCP proxy can appear running before its listener
        // is accepting connections. Retry ONLY this read-only identity probe;
        // no test fixture write is attempted before it succeeds.
        let identity;
        for (let attempt = 0; attempt < 30; attempt++) {
            try {
                identity = await prisma.$queryRaw`SELECT current_database() AS name,
                    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
                    current_user AS role`;
                break;
            } catch (error) {
                if (attempt === 29) throw error;
                await wait(250);
            }
        }
        assert.deepEqual(identity[0], { name: DB_NAME, oid: DB_OID, role: 'cafedb' });
        report.databaseIdentity = identity[0];
        const user = await prisma.user.create({ data: {
            email: runId + '@example.invalid', name: 'EXP INV Admin', role: 'ADMIN'
        } });
        const jwt = require('jsonwebtoken');
        const token = jwt.sign({ id: user.id, email: user.email, role: user.role },
            process.env.JWT_SECRET, { expiresIn: '30m' });
        const staff = await prisma.user.create({ data: { email: 'staff-'+runId+'@example.invalid', name:'EXP BIZ ADP Counter', role:'STAFF' } });
        const staffToken = jwt.sign({ id: staff.id, email: staff.email, role: staff.role }, process.env.JWT_SECRET, {expiresIn:'30m'});
        const { handleRequest } = require('../src/server.ts');
        agentServer = http.createServer((req, res) =>
            handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
        const agentPort = await listen(agentServer);
        process.env.AGENT_BASE_URL = 'http://127.0.0.1:' + agentPort;
        const express = require('express');
        const app = express();
        app.use(express.json());
        app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use('/api/ingredients', require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use('/api/stocktakes', require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        apiServer = http.createServer(app);
        const apiBase = 'http://127.0.0.1:' + await listen(apiServer);
        process.env.API_INTERNAL_BASE_URL = apiBase;
        process.env.AGENT_BACKEND_READ_BASE_URL = apiBase;
        async function call(method, route, body, actingRole = 'ADMIN') {
            const reply = await fetch(apiBase + route, {
                method,
                headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (actingRole === 'STAFF' ? staffToken : token) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(75000)
            });
            const payload = await reply.json().catch(() => ({}));
            return { status: reply.status, data: payload.data ?? null, error: payload.error ?? null };
        }
        function requireOk(reply, code = 200) {
            assert.equal(reply.status, code, JSON.stringify(reply.error));
            return reply.data;
        }
        async function create(id, threshold, lots) {
            const name = canonical.find(row => row[0] === id)?.[1] ?? id;
            const item = requireOk(await call('POST', '/api/ingredients', {
                sku: runId + '-' + id, name: id + ' ' + name,
                baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: threshold,
                expiryClassification: 'PERISHABLE'
            }), 201);
            step(id, 'POST /api/ingredients', { http: 201, minThreshold: threshold },
                { http: 201, ingredientId: item.id }, 'PASS');
            for (const [index, lot] of lots.entries()) {
                const reply = await call('POST', '/api/ingredients/' + item.id + '/import', {
                    requestId: randomUUID(), quantity: lot.qty, unit: 'ml', unitCost: 1,
                    batchCode: runId + '-' + id + '-lot-' + index,
                    expirationDate: lot.expiry ?? '2099-01-01'
                });
                requireOk(reply);
                step(id, 'POST /api/ingredients/:id/import lot ' + index,
                    { http: 200, qty: lot.qty }, { http: reply.status, qty: lot.qty }, 'PASS');
            }
            return item;
        }
        async function scan(id, ingredientId) {
            let reply;
            for (let attempt = 0; attempt < 25; attempt++) {
                reply = await call('POST', '/api/agent/scan-inventory', {
                    scope: 'INGREDIENT', ingredientIds: [ingredientId],
                    triggerType: 'EXP_INV_' + id + '_' + randomUUID().slice(0, 8)
                });
                if (!reply.data?.activeScanSessionId) break;
                await wait(500);
            }
            step(id, 'JWT POST /api/agent/scan-inventory', { http: 200, graph: 'durable-or-safe-hold' },
                { http: reply.status, status: reply.data?.sessionStatus,
                    graph: reply.data?.graph?.id ?? null,
                    warning: reply.data?.agentWarning ?? null }, reply.status === 200 ? 'PASS' : 'FAIL');
            assert.equal(reply.status, 200, JSON.stringify(reply.error));
            return reply.data;
        }
        async function graphEvidence(id, data, expectHold = false) {
            const graph = data?.graph;
            if (!graph?.id) {
                if (expectHold && data?.sessionStatus?.includes('HELD')) {
                    step(id, 'Graph fail-closed without graph object', 'HELD', data.sessionStatus, 'PASS');
                    return { status: 'HELD_POLICY', reason: data.agentWarning ?? null,
                        checkpointVerified: false };
                }
                throw new Error('Missing Graph audit in authenticated scan: ' + JSON.stringify({
                    sessionStatus: data?.sessionStatus, agentWarning: data?.agentWarning }));
            }
            const setting = await prisma.systemSetting.findUniqueOrThrow({
                where: { key: process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY }
            });
            const envelope = JSON.parse(setting.value);
            assert.equal(createHash('sha256').update(JSON.stringify(envelope.state)).digest('hex'), envelope.digest);
            const saved = envelope.state.graphRuns?.[graph.id];
            assert.ok(saved, 'Missing independent PostgreSQL graph state');
            const log = await prisma.agentLog.findFirstOrThrow({
                where: { reference_id: graph.id }, orderBy: { triggered_at: 'desc' }
            });
            const audit = JSON.parse(log.output);
            assert.equal(audit.status, saved.status);
            assert.deepEqual(audit.trace, saved.trace);
            assert.equal(audit.approvalOrPurchaseAttempted, false);
            if (expectHold) assert.equal(saved.status, 'HELD_POLICY');
            step(id, 'Durable Graph checkpoint + independent AgentLog',
                { match: true, noPurchaseOrApproval: true },
                { match: true, graphId: graph.id, status: saved.status,
                    logId: log.id, traceLength: saved.trace.length,
                    registeredBackendReads: audit.registeredBackendReads }, 'PASS');
            return { graphId: graph.id, status: saved.status, reason: audit.reason ?? null,
                classes: audit.classifications, registeredBackendReads: audit.registeredBackendReads,
                checkpointVerified: true, traceTail: saved.trace.slice(-5).map(t => ({ node: t.node, status: t.status })) };
        }
        async function caseRun(id, action) {
            const title = canonical.find(c => c[0] === id)[1];
            const start = Date.now();
            console.log('START ' + id);
            try {
                const { verdict, ...result } = await action();
                const actualVerdict = verdict || 'E2E_PASS';
                report.cases.push({ id, title, verdict: actualVerdict, durationMs: Date.now() - start, ...result });
                console.log('END ' + id + ' ' + actualVerdict);
            } catch (e) {
                const error = safeError(e);
                report.cases.push({ id, title, verdict: 'FAIL', durationMs: Date.now() - start, error });
                step(id, 'Failure', 'all business assertions pass', error, 'FAIL');
                console.log('END ' + id + ' FAIL ' + error.slice(0, 160));
                process.exitCode = 1;
            }
            writeReport();
        }
        const baseCase = async (id, threshold, lots, expected, opts = {}) => {
            const item = await create(id, threshold, lots);
            const before = dbSnapshot(item.id);
            expectQuantity(id, before, expected);
            if (opts.mutate) await opts.mutate(item);
            const changed = dbSnapshot(item.id);
            if (opts.after) expectQuantity(id, changed, opts.after);
            const read = requireOk(await call('GET', '/api/ingredients/' + item.id + '/reconciliation'));
            assert.equal(read.aggregateBatchDifference,
                String(Number(changed.quantity) - Number(changed.batchSum)));
            step(id, 'JWT GET /api/ingredients/:id/reconciliation',
                { physicalVsBatch: String(Number(changed.quantity) - Number(changed.batchSum)) },
                { physicalVsBatch: read.aggregateBatchDifference,
                    consistent: read.aggregateBatchConsistent }, 'PASS');
            const graphResult = await graphEvidence(id, await scan(id, item.id), Boolean(opts.hold));
            const after = dbSnapshot(item.id);
            assert.deepEqual(after, changed, id + ': Graph READ unexpectedly changed stock');
            step(id, 'Post-Graph immutable stock snapshot', changed, after, 'PASS');
            if (opts.expectedHoldReason) assert.equal(graphResult.reason, opts.expectedHoldReason,
                id + ': HOLD reason does not match safety evidence');
            if (opts.classification) assert.ok(graphResult.classes?.includes(opts.classification),
                'Expected real Graph classification ' + opts.classification);
            if (!opts.hold) assert.equal(graphResult.status, 'SUCCEEDED', 'Unexpected policy HOLD for ' + id);
            return { graph: graphResult, postgres: after };
        };



        const scenarioConfigs = [
            ['EXP-AUD-01',10,20,'AUD_GRAPH_DECISION_TRACE',null],
            ['EXP-AUD-02',10,20,'AUD_TOOL_SELECTION',null],
            ['EXP-AUD-03',10,20,'AUD_PHYSICAL_ELIGIBLE_EXPLANATION',null],
            ['EXP-AUD-04',10,20,'AUD_POLICY_HOLD_REASON',null],
            ['EXP-AUD-05',10,20,'AUD_ROLE_PERMISSION_BOUNDARY',null],
            ['EXP-AUD-06',10,20,'AUD_TOOL_FAULT_NOT_INJECTED','BLOCKED_REQUIREMENT'],
            ['EXP-AUD-07',10,20,'AUD_REPLANNING_NOT_CONNECTED','BLOCKED_REQUIREMENT'],
            ['EXP-AUD-08',10,20,'AUD_DURABLE_CHECKPOINT',null],
            ['EXP-AUD-09',10,20,'AUD_SAFE_HOLD_REASON',null],
            ['EXP-AUD-10',10,20,'AUD_TRACE_COMPLETENESS',null],
            ['EXP-EFF-01',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-02',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-03',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-04',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-05',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-06',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-07',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-08',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-09',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT'],
            ['EXP-EFF-10',10,20,'EFF_AGENT_ARM_WITHOUT_MANUAL_BENCHMARK','BLOCKED_REQUIREMENT']
        ];
        for (const [id,stock,threshold,kind,blocked] of scenarioConfigs) {
            await caseRun(id, async () => {
                const expiry = id==='EXP-AUD-03' || id==='EXP-AUD-04' || id==='EXP-AUD-09' ?
                    '2020-01-01' : '2099-01-01';
                const startTime=Date.now();
                const item=await create(id,threshold,[{qty:stock,expiry}]);
                const before=dbSnapshot(item.id);
                expectQuantity(id,before,{quantity:stock,batchSum:stock,lotCount:1});
                const reply=await call('GET','/api/ingredients/'+item.id+'/reconciliation');
                const details=requireOk(reply);
                assert.equal(Number(details.aggregateBatchDifference),0);
                step(id,'Authenticated Backend inventory reconciliation',0,
                    Number(details.aggregateBatchDifference),'PASS');
                const scanResult=await scan(id,item.id);
                const graph=await graphEvidence(id,scanResult,false);
                const after=dbSnapshot(item.id);
                assert.deepEqual(after,before,'Graph incorrectly mutated stock');
                step(id,'Independent PostgreSQL immutable inventory readback',before,after,'PASS');
                const forensic={kind,graphId:graph.graphId,graphStatus:graph.status,
                    graphReason:graph.reason,classification:graph.classes,
                    backendReads:graph.registeredBackendReads,
                    checkpointVerified:graph.checkpointVerified,
                    sourceId:item.id,elapsedMs:Date.now()-startTime};
                if(id==='EXP-AUD-05'){
                    const check=await call('POST','/api/agent/scan-inventory',{
                        scope:'INGREDIENT',ingredientIds:[item.id],
                        triggerType:'EXP_AUD_05_ROLE_CHECK'},'STAFF');
                    forensic.staffHttpStatus=check.status;
                    forensic.staffGraphId=check.data?.graph?.id || null;
                    step(id,'STAFF JWT role and endpoint boundary','Observed authorized role decision',
                        {status:check.status,graphId:forensic.staffGraphId},'RECORDED');
                }
                if(id==='EXP-AUD-08'){
                    const setting=await prisma.systemSetting.findUniqueOrThrow({
                        where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
                    forensic.durableGraphSettingId=setting.id;
                }
                const counts={pr:await prisma.purchaseRequest.count(),
                    po:await prisma.purchaseOrder.count(),
                    proposals:await prisma.agentPurchaseProposal.count()};
                assert.deepEqual(counts,{pr:0,po:0,proposals:0});
                step(id,'Forbidden purchasing state remains unchanged',
                    {pr:0,po:0,proposals:0},counts,'PASS');
                const verdict=blocked || 'PARTIAL';
                const blocker=blocked ? kind :
                    'EXACT_ORIGINAL_ACCEPTANCE_CRITERIA_UNRECOVERED';
                step(id,'Original business acceptance and benchmark control',
                    'Authoritative source and predeclared metrics',
                    {originalCriteria:'NOT_RECOVERED',
                     manualArm:'NOT_EXECUTED',ruleArm:'NOT_EXECUTED',
                     agentArm:'BOUNDED_GRAPH_READ_ONLY'},
                    'BLOCKED_REQUIREMENT');
                return {verdict,blocker,forensic,graph,postgresBefore:before,
                    postgresAfter:after,benchmark:{M1:'NOT_EXECUTED',M2:'NOT_EXECUTED',
                    M3:'BOUNDED_SCOPED_AGENT_ONLY'}};
            });
        }
        report.noPurchaseOrApproval = {
            purchaseRequests: await prisma.purchaseRequest.count(),
            purchaseOrders: await prisma.purchaseOrder.count(),
            proposals: await prisma.agentPurchaseProposal.count()
        };
        assert.deepEqual(report.noPurchaseOrApproval,
            { purchaseRequests: 0, purchaseOrders: 0, proposals: 0 });
        step('GLOBAL', 'No purchasing/approval side effects',
            { purchaseRequests: 0, purchaseOrders: 0, proposals: 0 },
            report.noPurchaseOrApproval, 'PASS');
    } catch (error) {
        report.fatalError = safeError(error);
        process.exitCode = 1;
    } finally {
        try { await close(apiServer); await close(agentServer); if (prisma) await prisma.$disconnect(); }
        catch (error) { report.closeError = safeError(error); process.exitCode = 1; }
        if (ownsProxy()) {
            try { docker(['stop', '--time', '2', proxyName]); report.proxyRemoved = true; }
            catch (error) { report.proxyCleanupError = safeError(error); process.exitCode = 1; }
        } else if (proxyOwned) report.limitations.push('Proxy ownership mismatch; runner refused to remove unowned container.');
        writeReport();
        console.log(JSON.stringify({ runId, evidence: jsonFile, report: mdFile,
            db: DB_NAME, oid: DB_OID, counts: statusCounts(),
            fatalError: report.fatalError ?? null, proxyRemoved: report.proxyRemoved ?? false }));
    }
}
main().catch(e => { report.fatalError = safeError(e); process.exitCode = 1;
    writeReport(); console.error(report.fatalError); });
