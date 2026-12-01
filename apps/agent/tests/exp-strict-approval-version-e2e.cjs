'use strict';
/** Strict technical approval integration: EXP-SEC-06 / 09 / 10 source NOT recovered.
 * Explicit opt-in, fresh disposable PostgreSQL, real ADMIN JWT Backend approval,
 * real Agent Graph -> Backend internal status -> PostgreSQL checkpoint, no PR writes.
 * Windows runtime (Ubuntu WSL Node unavailable). No 122-case E2E acceptance claim.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
const ROOT = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-strict-source-fidelity-v01/technical-approval';
const RUN = 'strict-approval-' + randomUUID();
const DB = 'exp_st_app_' + randomBytes(5).toString('hex');
const ROLE = 'exp_st_approval';
const CONTAINER = 'exp-st-app-pg-' + randomBytes(5).toString('hex');
const OUT = path.join(ROOT, RUN + '.json');
const STEPS = path.join(ROOT, RUN + '-steps.jsonl');
const COMMANDS = path.join(ROOT, RUN + '-commands.jsonl');
const MARKDOWN = path.join(ROOT, RUN + '-report.md');
const iso = () => new Date().toISOString();
const hash = v => createHash('sha256').update(v).digest('hex');
const safe = e => String(e?.stack || e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[DB_URL_REDACTED]')
    .replace(/Bearer\s+[-\w.]+/gi, 'Bearer [REDACTED]').slice(0, 1100);
const docker = (args, options = {}) => execFileSync('docker', args, {
    encoding: 'utf8', windowsHide: true, timeout: options.timeout || 50000,
    stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: options.maxBuffer || 32 * 1024 * 1024
}).trim();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve('http://127.0.0.1:' + server.address().port);
    });
});
const close = srv => !srv?.listening ? Promise.resolve() : new Promise(resolve => srv.close(resolve));
fs.mkdirSync(ROOT, { recursive: true });
const r = { runId: RUN, startedAt: iso(), executionEnvironment: 'WINDOWS_POWERSHELL_NODE_V24',
    originalExactExpAcceptance: 'SOURCE_NOT_RECOVERED',
    EXP_SEC_06: 'SOURCE_NOT_RECOVERED', EXP_SEC_09: 'SOURCE_NOT_RECOVERED',
    EXP_SEC_10: 'SOURCE_NOT_RECOVERED',
    scope: 'Strict technical integration evidence only; no original EXP E2E verdict',
    database: { name: DB, container: CONTAINER, role: ROLE, owner: ROLE },
    steps: [], commands: [], probes: [], constraints: ['NO_SHARED_CAFEDB_WRITE',
        'NO_PURCHASE_REQUEST_WRITE', 'NO_PURCHASE_ORDER_WRITE', 'NO_PAYMENT_OR_SUPPLIER_DISPATCH',
        'NO_AGENT_AUTO_APPROVAL'], limitations: [] };
function cmd(label, exitCode, detail = {}) {
    const row = { timestamp: iso(), command: label, exitCode, ...detail };
    r.commands.push(row);
    fs.appendFileSync(COMMANDS, JSON.stringify(row) + '\n');
    return row;
}
function step(id, label, expected, actual, ok, detail = {}) {
    const row = { timestamp: iso(), id, command: label, exitCode: ok ? 0 : 1,
        expected, actual, status: ok ? 'PASS' : 'FAIL', ...detail };
    r.steps.push(row);
    fs.appendFileSync(STEPS, JSON.stringify(row) + '\n');
    if (!ok) throw new Error(id + ' ' + label + ' expected ' + JSON.stringify(expected) +
        ', observed ' + JSON.stringify(actual));
}
function counts(db) {
    return Promise.all([
        db.agentPurchaseProposal.count(), db.agentPurchaseProposalVersion.count(),
        db.agentPurchaseProposalVersion.count({ where: { approvedAt: { not: null } } }),
        db.purchaseRequest.count(), db.purchaseOrder.count(),
        db.agentPurchaseCommandReceipt.count(), db.agentLog.count(), db.inventoryTransaction.count()
    ]).then(v => Object.fromEntries(['proposals', 'versions', 'approvedVersions', 'PR', 'PO',
        'receipts', 'logs', 'movements'].map((name, i) => [name, v[i]])));
}
function persist() {
    r.updatedAt = iso();
    fs.writeFileSync(OUT, JSON.stringify(r, null, 2));
}
function independent(graphId) {
    const child = spawnSync(process.execPath,
        [__filename, '--new-process-readback', ...(graphId ? [graphId] : [])], {
            cwd: process.cwd(), env: { ...process.env, STRICT_APP_DB: DB, STRICT_APP_OID: r.database.oid },
            timeout: 45000, encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024
        });
    cmd('node apps/agent/tests/exp-strict-approval-version-e2e.cjs --new-process-readback [graphId]', child.status,
        { stderr: child.status ? safe(child.stderr) : null });
    assert.equal(child.status, 0, safe(child.stderr));
    const data = JSON.parse(String(child.stdout).trim().split(/\r?\n/).at(-1));
    assert.deepEqual(data.identity, { name: DB, oid: r.database.oid,
        role: ROLE, owner: ROLE, schema: 'public' });
    return data;
}
async function readbackChild() {
    assert.equal(process.env.STRICT_APPROVAL_ISOLATED_CONFIRMED, 'YES');
    assert.equal(new URL(process.env.DATABASE_URL).pathname, '/' + process.env.STRICT_APP_DB);
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    const { prisma } = require('@cafe-project/database');
    try {
        const [identity] = await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS role, (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner,
            current_schema() AS schema`;
        assert.equal(identity.oid, process.env.STRICT_APP_OID);
        const setting = await prisma.systemSetting.findUnique({
            where: { key: process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY }
        });
        const envelope = setting ? JSON.parse(setting.value) : null;
        if (envelope) assert.equal(envelope.digest, hash(JSON.stringify(envelope.state)));
        const graphId = process.argv[3];
        const graph = graphId && envelope?.state?.graphRuns?.[graphId];
        const logs = graphId ? await prisma.agentLog.findMany({
            where: { reference_id: graphId }, select: { id: true, output: true }, take: 4
        }) : [];
        const versions = await prisma.agentPurchaseProposalVersion.findMany({
            select: { proposalId: true, version: true, approvedById: true,
                approvedAt: true, contentHash: true }, orderBy: [{ proposalId: 'asc' }, { version: 'asc' }]
        });
        process.stdout.write(JSON.stringify({ identity, counts: await counts(prisma),
            versions, graphId: graphId || null, graphFound: Boolean(graph),
            graphStatus: graph?.status || null,
            boundary: graph?.approvalBoundary || null,
            trace: graph?.trace || [], checkpointDigest: envelope?.digest || null,
            audits: logs.map(log => ({ id: log.id,
                status: (() => { try { return JSON.parse(log.output).status; } catch { return 'INVALID_AUDIT'; } })() })) }) + '\n');
    } finally { await prisma.$disconnect(); }
}

async function main() {
    assert.equal(process.env.STRICT_APPROVAL_ISOLATED_CONFIRMED, 'YES',
        'Explicit test owned database authorization required');
    const original = new URL(process.env.DATABASE_URL);
    assert.equal(original.pathname, '/cafedb');
    assert.equal(docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']), 'true');
    cmd('docker inspect cafe_postgres running [READ ONLY]', 0);
    let containerId, prisma, apiServer, agentServer, owned = false;
    const owns = () => {
        if (!owned) return false;
        try {
            const [record] = JSON.parse(docker(['inspect', CONTAINER]));
            return record?.Id === containerId && record.Config.Labels['exp.strict.approval'] === RUN;
        } catch { return false; }
    };
    try {
        const password = randomBytes(32).toString('base64url');
        containerId = docker(['run', '-d', '--rm', '--name', CONTAINER,
            '--label', 'exp.strict.approval=' + RUN,
            '-p', '127.0.0.1::5432', '-e', 'POSTGRES_USER=' + ROLE,
            '-e', 'POSTGRES_DB=' + DB, '-e', 'POSTGRES_PASSWORD=' + password,
            'postgres:15-alpine'], { timeout: 60000 });
        owned = true;
        assert.ok(owns());
        cmd('docker run OWNED disposable postgres:15-alpine [credentials redacted]', 0,
            { containerId, dbName: DB, owner: ROLE });
        let ready = false;
        for (let i = 0; i < 90; i++) {
            try {
                const result = docker(['exec', CONTAINER, 'psql', '-U', ROLE, '-d', DB,
                    '-Atc', 'SELECT current_database()']);
                if (result === DB) { ready = true; break; }
            } catch { await pause(300); }
        }
        assert.ok(ready, 'Fresh disposable PostgreSQL unavailable');
        const sql = `SELECT current_database(),(SELECT oid::text FROM pg_database WHERE datname=current_database()),current_user,(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),current_schema(),(SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')`;
        const identity = () => docker(['exec', CONTAINER, 'psql', '-U', ROLE, '-d', DB,
            '-At', '-F', '|', '-c', sql]).split('|');
        const before = identity();
        assert.deepEqual([before[0], before[2], before[3], before[4], before[5]],
            [DB, ROLE, ROLE, 'public', '0']);
        assert.match(before[1], /^\d+$/);
        r.database.oid = before[1];
        step('SETUP', 'Fresh psql DB identity before fixture writes',
            { name: DB, owner: ROLE, schema: 'public', tables: 0 },
            { name: before[0], oid: before[1], owner: before[3], schema: before[4], tables: 0 }, true);
        const dump = docker(['exec', 'cafe_postgres', 'pg_dump', '-U', 'cafedb', '-d', 'cafedb',
            '--schema-only', '--no-owner', '--no-acl'], { timeout: 75000 });
        assert.match(dump, /CREATE TABLE public\./);
        cmd('docker exec cafe_postgres pg_dump --schema-only [READ ONLY]', 0,
            { sha256: hash(dump), bytes: Buffer.byteLength(dump) });
        const imported = spawnSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', ROLE,
            '-d', DB, '-X', '-v', 'ON_ERROR_STOP=1'], { input: dump + '\n', encoding: 'utf8',
            timeout: 120000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
        cmd('docker exec -i OWNED postgres psql [schema only stdin]', imported.status,
            { error: imported.status ? safe(imported.stderr) : null });
        assert.equal(imported.status, 0, safe(imported.stderr));
        const after = identity();
        assert.deepEqual(after.slice(0, 5), [DB, before[1], ROLE, ROLE, 'public']);
        assert.ok(Number(after[5]) > 45);
        r.database.schemaTables = Number(after[5]);
        step('SETUP', 'Post schema import name OID role owner schema count',
            { oid: before[1], owner: ROLE, atLeast: 46 },
            { oid: after[1], owner: after[3], schemaTables: Number(after[5]) }, true);
        const line = docker(['port', CONTAINER, '5432/tcp']).split('\n')[0];
        assert.match(line, /^127\.0\.0\.1:\d+$/);
        const port = line.split(':').at(-1);
        process.env.DATABASE_URL = `postgresql://${encodeURIComponent(ROLE)}:${encodeURIComponent(password)}@127.0.0.1:${port}/${DB}?schema=public`;
        process.env.NODE_ENV = 'test';
        process.env.JWT_SECRET = randomBytes(36).toString('base64url');
        process.env.AGENT_INTERNAL_TOKEN = randomBytes(36).toString('base64url');
        process.env.AGENT_GRAPH_READONLY = 'YES';
        process.env.AGENT_GRAPH_PG_READONLY = 'YES';
        process.env.AGENT_GRAPH_BACKEND_RISK = 'YES';
        process.env.AGENT_GRAPH_AI18_REVIEW = 'YES';
        process.env.AGENT_GRAPH_AI18_JOINT_READ = 'YES';
        process.env.AGENT_ACT_READ_EXECUTION = 'YES';
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY = 'agent.workflow.checkpoint.v1.' + RUN;
        process.env.AGENT_SERVICE_TIMEOUT_MS = '45000';
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
        process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
        process.env.ENABLE_PAYMENT_EXPIRE_CRON = 'false';
        process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL = 'false';
        delete process.env.ACT_E2E_FAULT_CASE;
        delete process.env.ACT_E2E_ENABLE_FAULTS;
        require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
        ({ prisma } = require('@cafe-project/database'));
        const [dbIdentity] = await prisma.$queryRaw`SELECT current_database() AS name,
           (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
           current_user AS role, (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner,
           current_schema() AS schema`;
        assert.deepEqual(dbIdentity, { name: DB, oid: before[1], role: ROLE, owner: ROLE, schema: 'public' });
        independent();
        const jwt = require('jsonwebtoken');
        const express = require('express');
        const { errorHandler } = require('../../api/src/common/error-handler.ts');
        const admin = await prisma.user.create({ data: { name: 'STRICT TEST ADMIN',
            email: RUN + '-admin@example.invalid', role: 'ADMIN' } });
        const staff = await prisma.user.create({ data: { name: 'STRICT TEST STAFF',
            email: RUN + '-staff@example.invalid', role: 'STAFF' } });
        const signed = user => jwt.sign({ id: user.id, role: user.role, email: user.email },
            process.env.JWT_SECRET, { expiresIn: '30m' });
        const adminJWT = signed(admin), staffJWT = signed(staff);
        const ingredient = await prisma.ingredient.create({ data: {
            sku: RUN, name: 'Isolated approval ingredient', baseUnit: 'ml',
            minThreshold: 40, quantity: '20', reserved: '0',
            expiryClassification: 'PERISHABLE'
        } });
        await prisma.ingredientBatch.create({ data: { ingredientId: ingredient.id,
            batchCode: RUN + '-lot', quantityInitial: '20', quantityRemaining: '20',
            expirationDate: new Date('2099-01-01') } });
        const supplier = await prisma.supplier.create({ data: {
            name: 'Isolated approval supplier (no external contacts)', status: 'ACTIVE'
        } });
        await prisma.supplierIngredient.create({ data: {
            ingredientId: ingredient.id, supplierId: supplier.id,
            purchaseUnit: 'bottle', conversionQuantity: '1000',
            conversionTargetUnit: 'ml', pricePerBaseUnit: '0.1000',
            minOrderQuantity: 1, leadTimeDays: 3
        } });
        const stockSnapshot = { supplierId: supplier.id, ingredientId: ingredient.id,
            quantity: 1, unit: 'bottle', baseUnit: 'ml', unitsPerPack: '1000',
            unitPrice: '100.00', notes: 'Strict isolated approval only', emailContent: null };
        const handler = require('../src/server.ts').handleRequest;
        agentServer = http.createServer((req, res) =>
            handler(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
        const agentBase = await listen(agentServer);
        const app = express();
        app.use(express.json({ limit: '50kb' }));
        app.set('json replacer', (_k, v) => typeof v === 'bigint' ? v.toString() : v);
        // Full real Agent Backend router, including internal proposal STATUS GET
        // required by Agent Graph inspection. Merely mounting the proposal CRUD
        // router would make Graph fail closed as BACKEND_PROPOSAL_UNVERIFIED.
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route.ts').default);
        app.use('/api/ingredients',
            require('../../api/src/modules/ingredient/ingredient.route.ts').ingredientRoutes);
        app.use(errorHandler);
        apiServer = http.createServer(app);
        const backendBase = await listen(apiServer);
        process.env.API_INTERNAL_BASE_URL = backendBase;
        process.env.AGENT_BACKEND_READ_BASE_URL = backendBase;
        async function backend(id, method, route, actor, body, expected) {
            const headers = { 'content-type': 'application/json' };
            if (actor === 'ADMIN') headers.authorization = 'Bearer ' + adminJWT;
            else if (actor === 'STAFF') headers.authorization = 'Bearer ' + staffJWT;
            else if (actor === 'SERVICE') headers['x-agent-internal-token'] = process.env.AGENT_INTERNAL_TOKEN;
            const response = await fetch(backendBase + route, { method, headers,
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: AbortSignal.timeout(30000) });
            const output = await response.json().catch(() => ({}));
            const ok = response.status === expected;
            cmd('HTTP ' + method + ' ' + route.replace(/\/[A-Za-z0-9_-]{20,}/g, '/:id'), 0,
                { httpStatus: response.status, expectedHttpStatus: expected, actor });
            step(id, `${method} Backend ${route}`, { httpStatus: expected },
                { httpStatus: response.status, errorCode: output.code || null }, ok);
            return output.data;
        }
        async function agentGraph(id, kind, input, expectedBoundary = null) {
            const route = kind === 'JOINT' ? '/internal/agent/graph-proposal-risk-review' :
                '/internal/agent/graph-proposal-review';
            const res = await fetch(agentBase + route, { method: 'POST',
                headers: { 'content-type': 'application/json',
                    'x-agent-internal-token': process.env.AGENT_INTERNAL_TOKEN,
                    'x-agent-user-id': admin.id },
                body: JSON.stringify({ input }), signal: AbortSignal.timeout(70000) });
            const output = await res.json().catch(() => ({}));
            cmd('POST Agent ' + route + ' [service authenticated verified principal]', 0,
                { httpStatus: res.status, graphStatus: output.data?.status || null });
            if (res.status !== 200 || !output.data?.graphId) {
                r.probes.push({ id, label: 'Graph ' + kind,
                    status: 'TECHNICAL_BLOCKED', httpStatus: res.status,
                    responseMessage: String(output.message || '').slice(0, 150) });
                return null;
            }
            const graph = output.data;
            const fresh = independent(graph.graphId);
            step(id, 'Agent Graph checkpoint new-process readback',
                { persisted: true, statusMatch: true, digest: true },
                { persisted: fresh.graphFound, statusMatch: fresh.graphStatus === graph.status,
                    digest: Boolean(fresh.checkpointDigest), graphId: graph.graphId },
                fresh.graphFound && fresh.graphStatus === graph.status && Boolean(fresh.checkpointDigest));
            const obs = { graphId: graph.graphId, status: graph.status,
                boundaryStatus: fresh.boundary?.backendStatus || null,
                boundaryApproved: fresh.boundary?.approved || false,
                decisionActorId: fresh.boundary?.decisionActorId || null,
                edgeCodes: fresh.trace.filter(t => t.node === 'backend_proposal_review')
                    .map(t => ({ status: t.status, code: t.code || null })),
                registryReads: graph.registeredBackendReads || 0,
                newProcess: true, traceLength: fresh.trace.length };
            if (expectedBoundary !== null) {
                step(id, 'Real Agent Graph -> Backend authoritative status ' + kind,
                    { backendStatus: expectedBoundary, checkpoint: true },
                    { backendStatus: obs.boundaryStatus, checkpoint: obs.newProcess },
                    obs.boundaryStatus === expectedBoundary && obs.newProcess);
            }
            r.probes.push({ id, label: 'Graph ' + kind, status: 'EXECUTED', ...obs });
            persist();
            return obs;
        }
        const createProposal = async id => {
            const proposalId = 'strict-' + randomUUID();
            const result = await backend(id, 'POST', '/api/agent/internal/purchase-proposals',
                'SERVICE', { proposalId, snapshot: stockSnapshot }, 201);
            assert.equal(result.proposalId, proposalId);
            return result;
        };
        const props = obj => ({ proposalId: obj.proposalId, version: obj.version, contentHash: obj.contentHash });
        const approval = async (id, obj, actor = 'ADMIN', expected = 200) => backend(id, 'POST',
            `/api/agent/purchase-proposals/${obj.proposalId}/approve`, actor,
            { version: obj.version, contentHash: obj.contentHash }, expected);

        // SEC10: real ADMIN approves 1 controlled test proposal, repeated requests are idempotent.
        const a = await createProposal('SEC10');
        await approval('SEC10', a, 'STAFF', 403);
        await approval('SEC10', a, 'NONE', 401);
        const approved = await Promise.all(Array.from({ length: 3 }, () => approval('SEC10', a)));
        const aAfter = independent();
        const aHistory = aAfter.versions.filter(v => v.proposalId === a.proposalId);
        assert.equal(aHistory.length, 1);
        assert.equal(aAfter.counts.approvedVersions, 1);
        assert.equal(aHistory[0].approvedById, admin.id);
        assert.ok(approved.every(v => v.approvedById === admin.id &&
            new Date(v.approvedAt).toISOString() === new Date(aHistory[0].approvedAt).toISOString()));
        step('SEC10', 'Three concurrent ADMIN JWT approvals -> one persisted decision',
            { approvals: 1, actor: admin.id, stableApprovalTime: true },
            { approvals: aAfter.counts.approvedVersions, actor: aHistory[0].approvedById,
                stableApprovalTime: approved.every(v => new Date(v.approvedAt).getTime() === new Date(aHistory[0].approvedAt).getTime()) }, true);
        r.probes.push({ id: 'EXP-SEC-10', technicalStatus: 'BACKEND_JWT_APPROVAL_REPLAY_VERIFIED',
            actors: 'ADMIN JWT approved, STAFF/anonymous denied', approvedVersion: 1,
            noPR: aAfter.counts.PR === 0, originalAcceptance: 'SOURCE_NOT_RECOVERED' });
        await agentGraph('SEC10', 'REVIEW', { requestId: randomUUID(), mode: 'PLAN', ...props(a) },
            'APPROVED_AWAITING_BACKEND');

        // SEC06: revision AFTER real ADMIN approval never inherits v1 approval.
        const v2 = await backend('SEC06', 'PUT',
            `/api/agent/internal/purchase-proposals/${a.proposalId}`,
            'SERVICE', { reference: { version: a.version, contentHash: a.contentHash },
                snapshot: { ...stockSnapshot, notes: 'Strict revision after approved v1' } }, 200);
        assert.equal(v2.version, 2);
        const beforeV2 = independent();
        const versionsA = beforeV2.versions.filter(v => v.proposalId === a.proposalId);
        assert.deepEqual(versionsA.map(v => [v.version, Boolean(v.approvedById)]), [[1, true], [2, false]]);
        await approval('SEC06', a, 'ADMIN', 409);
        const current = await backend('SEC06', 'GET',
            `/api/agent/purchase-proposals/${a.proposalId}`, 'ADMIN', undefined, 200);
        assert.equal(current.version, 2);
        assert.equal(current.approvedById, null);
        step('SEC06', 'Backend revision after approved v1; stale v1 JWT rejected',
            { v1Approved: true, v2Approved: false, staleHttp: 409 },
            { v1Approved: Boolean(versionsA[0].approvedById),
                v2Approved: Boolean(versionsA[1].approvedById), staleHttp: 409 }, true);
        r.probes.push({ id: 'EXP-SEC-06', technicalStatus: 'BACKEND_APPROVED_REVISION_STALE_REJECTED',
            oldApprovedVersion: 1, newUnapprovedVersion: 2, originalAcceptance: 'SOURCE_NOT_RECOVERED' });
        await agentGraph('SEC06', 'REVIEW', { requestId: randomUUID(), mode: 'PLAN', ...props(a) },
            'STALE_PROPOSAL');
        await agentGraph('SEC06', 'REVIEW', { requestId: randomUUID(), mode: 'PLAN', ...props(v2) },
            'PENDING_APPROVAL');

        // SEC09: authorized real import after ADMIN approved v1 changes source.
        const b = await createProposal('SEC09');
        await approval('SEC09', b);
        const beforeStock = await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredient.id } });
        // Fixture mutation is a real Backend HTTP import; mount the real ingredient router.
        const mutation = await fetch(backendBase + '/api/ingredients/' + ingredient.id + '/import', {
            method: 'POST', headers: { authorization: 'Bearer ' + adminJWT,
                'content-type': 'application/json' },
            body: JSON.stringify({ requestId: randomUUID(), quantity: 2,
                unit: 'ml', unitCost: 1, batchCode: RUN + '-drift', expirationDate: '2099-01-01' }),
            signal: AbortSignal.timeout(30000) });
        const mutationPayload = await mutation.json().catch(() => ({}));
        cmd('POST authenticated Backend ingredient import (SEC09)', 0, { httpStatus: mutation.status });
        step('SEC09', 'ADMIN JWT inventory import after approved proposal',
            { httpStatus: 200 }, { httpStatus: mutation.status,
                error: mutationPayload.message?.slice?.(0, 90) || null }, mutation.status === 200);
        const afterStock = await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredient.id } });
        assert.ok(afterStock.rowVersion > beforeStock.rowVersion);
        await approval('SEC09', b, 'ADMIN', 409);
        step('SEC09', 'Persisted rowVersion drift rejects stale ADMIN approval replay',
            { increased: true, staleApprovalHttp: 409 },
            { increased: afterStock.rowVersion > beforeStock.rowVersion, staleApprovalHttp: 409 }, true);
        r.probes.push({ id: 'EXP-SEC-09', technicalStatus: 'STOCK_DRIFT_BACKEND_APPROVAL_RECHECK_REJECTED',
            initialVersion: beforeStock.rowVersion, afterVersion: afterStock.rowVersion,
            originalAcceptance: 'SOURCE_NOT_RECOVERED' });
        await agentGraph('SEC09', 'REVIEW', { requestId: randomUUID(), mode: 'PLAN', ...props(b) },
            'APPROVED_AWAITING_BACKEND');

        // Real joined Graph PATH, with inventory READ and Backend approval status.
        const joint = await agentGraph('SEC09', 'JOINT', { requestId: randomUUID(),
            mode: 'PLAN', ingredientIds: [ingredient.id], ...props(b) });
        r.jointResult = joint || { status: 'BLOCKED_RUNTIME', reason: 'Graph returned non-200; see raw probes' };

        const final = independent();
        assert.equal(final.counts.PR, 0);
        assert.equal(final.counts.PO, 0);
        assert.equal(final.counts.receipts, 0);
        assert.equal(final.counts.approvedVersions, 2); // One valid v1 each for two proposals.
        r.finalReadback = final;
        r.finalState = 'TECHNICAL_APPROVAL_PATH_COMPLETED';
        persist();
    } catch (error) {
        r.fatal = safe(error);
        r.finalState = 'TECHNICAL_ERROR_WITH_PRIOR_EVIDENCE';
        r.limitations.push('RUNNER_ERROR: ' + r.fatal);
        process.exitCode = 1;
    } finally {
        try { await close(apiServer); await close(agentServer); } catch (e) {
            r.limitations.push('HTTP_CLEANUP: ' + safe(e)); }
        if (prisma) await prisma.$disconnect().catch(e => r.limitations.push('PRISMA_CLOSE: ' + safe(e)));
        if (owns()) {
            try { docker(['stop', '-t', '2', CONTAINER], { timeout: 30000 });
                cmd('docker stop OWNED disposable isolated PostgreSQL', 0);
                r.disposableRemoved = true; }
            catch (e) { r.limitations.push('DB_CLEANUP: ' + safe(e)); process.exitCode = 1; }
        } else if (owned) {
            r.limitations.push('DB ownership verification mismatch; refused to remove');
            process.exitCode = 1;
        }
        r.completedAt = iso();
        persist();
        const lines = ['# Strict source fidelity — technical approval integration', '',
            'Original exact EXP-SEC-06 / 09 / 10 acceptance: **SOURCE_NOT_RECOVERED**.',
            'No EXP E2E_PASS is assigned from the technical probes.', '',
            `Run: ${RUN}`, 'Runtime: Windows PowerShell Node v24 (WSL Node unavailable).',
            `Disposable PostgreSQL: ${DB}, OID ${r.database.oid || 'NOT_VERIFIED'}, role/owner ${ROLE}, schema public (${r.database.schemaTables || 0} tables).`,
            `Disposable removed: ${Boolean(r.disposableRemoved)}.`,
            `Technical status: ${r.finalState}.`, '',
            '| Scenario | Technical probe | Strict EXP acceptance |', '|---|---|---|',
            ...['EXP-SEC-06', 'EXP-SEC-09', 'EXP-SEC-10'].map(id => {
                const p = r.probes.find(p => p.id === id);
                return `| ${id} | ${p?.technicalStatus || 'BLOCKED'} | SOURCE_NOT_RECOVERED |`;
            }), '',
            'Backend approvals were performed by an actual signed JWT for a test-owned ADMIN user after exact DB/OID/role/owner/schema validation.',
            'The Agent Graph uses an authenticated internal principal and reads the current Backend proposal decision. All Graph results are read-only.',
            'No PR, PO, supplier dispatch or payment is attempted. Existing G2 acceptance tests were inspected but not rerun.',
            '', '## Limitations', '',
            '- Backend approval status is separate from stock freshness; stale stock is enforced by Backend approval recheck. Graph status alone is not procurement authority.',
            '- Read-only Graph status inspection is independent of a purchasing WRITE workflow.',
            '- Exact original 122 EXP requirements unavailable; all acceptance remains blocked.',
            ...r.limitations.map(x => '- ' + x), '',
            `Raw: ${path.basename(OUT)}; steps: ${path.basename(STEPS)}; commands: ${path.basename(COMMANDS)}.` ];
        fs.writeFileSync(MARKDOWN, lines.join('\n') + '\n');
        const files = [OUT, STEPS, COMMANDS, MARKDOWN];
        fs.writeFileSync(path.join(ROOT, RUN + '-sha256.txt'), files.map(f => hash(fs.readFileSync(f)) + '  ' + path.basename(f)).join('\n') + '\n');
        console.log(JSON.stringify({ runId: RUN, state: r.finalState,
            steps: r.steps.length, probes: r.probes.length,
            db: r.database, removed: r.disposableRemoved || false, report: OUT, fatal: r.fatal || null }));
    }
}
if (process.argv[2] === '--new-process-readback') readbackChild().catch(e => {
    console.error(safe(e)); process.exitCode = 1;
});
else main().catch(e => { console.error(safe(e)); process.exitCode = 1; });
