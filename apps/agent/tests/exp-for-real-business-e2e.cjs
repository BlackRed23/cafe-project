'use strict';
/**
 * EXP-FOR-01..10: JWT HTTP -> current Backend demand risk -> real PostgreSQL.
 *
 * Every fixture is test-owned in a NEW disposable postgres:15-alpine container.
 * Shared cafedb is accessed ONLY by pg_dump --schema-only. Historical CONSUME
 * history is inserted append-only with explicit timestamps in the disposable
 * database; the current-day event also passes through the authorized
 * /internal-use API. No transaction is updated or deleted.
 *
 * Run: $env:EXP_FOR_E2E_RUN='YES'; node apps/agent/tests/exp-for-real-business-e2e.cjs
 * Reports: D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/
 *          run-20261121-exp-inv-for/EXP-FOR-REAL-E2E-<runId>.json
 *
 * Calendar holidays, future weekday seasonality, product-sales attribution,
 * and automatic forecast-error feedback have no verified production interfaces.
 * Their cases retain backend evidence but explicitly report BLOCKED_CAPABILITY.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const stamp = () => new Date().toISOString();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const asNumber = value => Number(value);
const round3 = number => Number(number.toFixed(3));
const redact = error => String(error?.stack || error)
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 1800);
const REPORT_DIR = process.env.EXP_FOR_REPORT_DIR ||
    'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-exp-inv-for';
const CATALOG = [
    ['EXP-FOR-01', 'Tiêu thụ ổn định'],
    ['EXP-FOR-02', 'Tiêu thụ tăng dần'],
    ['EXP-FOR-03', 'Tiêu thụ giảm dần'],
    ['EXP-FOR-04', 'Ngày cuối tuần bán nhiều hơn'],
    ['EXP-FOR-05', 'Ngày lễ có nhu cầu tăng'],
    ['EXP-FOR-06', 'Có một ngày doanh số bất thường'],
    ['EXP-FOR-07', 'Dữ liệu lịch sử không đầy đủ'],
    ['EXP-FOR-08', 'Sản phẩm mới chưa có lịch sử'],
    ['EXP-FOR-09', 'Nhiều sản phẩm dùng chung nguyên liệu'],
    ['EXP-FOR-10', 'Dự báo sai lệch lớn với thực tế']
];
const runId = 'expfor-' + randomUUID();
const reportPath = path.join(REPORT_DIR, 'EXP-FOR-REAL-E2E-' + runId + '.json');
const dbName = 'expfor_' + randomBytes(6).toString('hex');
const container = 'expfor-pg-' + randomBytes(6).toString('hex');
const password = randomBytes(30).toString('base64url');
const jwtSecret = randomBytes(36).toString('base64url');
const serviceToken = randomBytes(36).toString('base64url');
const run = (command, args, opts = {}) => {
    const p = spawnSync(command, args, { encoding: 'utf8', windowsHide: true,
        timeout: 45000, maxBuffer: 3 * 1024 * 1024, ...opts });
    if (p.status !== 0 || p.error) throw Error(
        'COMMAND_FAILED ' + command + ' ' + args.filter(x => !String(x).includes('PASSWORD='))
            .join(' ') + ' ' + redact(p.error || p.stderr).slice(0, 700));
    return (p.stdout || '').trim();
};
const docker = args => run('docker', args);
const freePort = async () => {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return port;
};
const dbIdentity = async prisma => {
    const [row] = await prisma.$queryRaw`SELECT current_database() AS name,
        (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
        current_user AS role, session_user AS "sessionRole", current_schema() AS schema`;
    assert.equal(row?.name, process.env.EXP_FOR_DB_NAME);
    assert.equal(row?.oid, process.env.EXP_FOR_EXPECTED_OID);
    assert.equal(row?.role, 'expfor');
    assert.equal(row?.sessionRole, 'expfor');
    assert.equal(row?.schema, 'public');
    assert.notEqual(row?.name, 'cafedb');
    return row;
};
function assertOptIn() {
    assert.equal(process.env.EXP_FOR_E2E_RUN, 'YES', 'EXP_FOR_E2E_RUN=YES required');
}
function validateChild() {
    assertOptIn();
    assert.equal(process.env.EXP_FOR_ISOLATED_DB_CONFIRMED, 'YES');
    assert.match(process.env.EXP_FOR_DB_NAME || '', /^expfor_[a-f0-9]{12}$/);
    assert.match(process.env.EXP_FOR_EXPECTED_OID || '', /^\d+$/);
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, '/' + process.env.EXP_FOR_DB_NAME);
    assert.equal(url.username, 'expfor');
}
function loadDb() {
    require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
    return require('@prisma/client').PrismaClient;
}
function independentOracle(rows, at) {
    // Independently calculate expected forecast numbers from the fresh SQL
    // readback; preserve raw totals separately to expose outlier trimming.
    // No import/call of production forecast implementation occurs here.
    const dailyTotals = Array(30).fill(0);
    for (const row of rows) {
        const ageDays = (at - new Date(row.createdAt)) / 86400000;
        assert.ok(ageDays >= 0 && ageDays < 30, 'Historical SQL fixture escaped 30-day window');
        dailyTotals[Math.floor(ageDays)] -= Number(row.quantity);
    }
    const positives = dailyTotals.filter(n => n > 0).sort((a, b) => a - b);
    const central = positives.length ?
        positives[Math.floor((positives.length - 1) / 2)] : 0;
    const upperDayLimit = central > 0 ? central * 3 : Number.POSITIVE_INFINITY;
    const boundedDaily = dailyTotals.map(n => Math.min(n, upperDayLimit));
    const recent = boundedDaily.slice(0, 7).reduce((a, n) => a + n, 0);
    const previous = boundedDaily.slice(7, 14).reduce((a, n) => a + n, 0);
    return { observedMovements: rows.length,
        activeDays: positives.length,
        rawRecentSevenDays: dailyTotals.slice(0, 7).reduce((a, n) => a + n, 0),
        rawPreviousSevenDays: dailyTotals.slice(7, 14).reduce((a, n) => a + n, 0),
        medianPositiveDay: central, dailyOutlierCap: upperDayLimit,
        expectedAnomalousDailySpikes: dailyTotals.filter(n => n > upperDayLimit).length,
        recentSevenDays: round3(recent), previousSevenDays: round3(previous),
        dailyRate: round3(recent / 7) };
}
async function backendChild() {
    validateChild();
    process.env.NODE_ENV = 'test';
    process.env.ENABLE_PAYMENT_EXPIRE_CRON = 'false';
    process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL = 'false';
    loadDb();
    const { prisma } = require('@cafe-project/database');
    try {
        await dbIdentity(prisma); // BEFORE listening for any fixture request
        const express = require('express');
        const app = express();
        app.use(express.json({ limit: '100kb' }));
        app.set('json replacer', (_k, v) => typeof v === 'bigint' ? v.toString() : v);
        app.use('/api/ingredients', require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
        app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
        app.use(require('../../api/src/common/error-handler').errorHandler);
        app.get('/expfor-health', (_req, res) => res.json({ success: true, isolated: true }));
        const server = app.listen(Number(process.env.EXP_FOR_HTTP_PORT), '127.0.0.1',
            () => console.log('EXP_FOR_BACKEND_READY'));
        process.on('SIGTERM', () => server.close(() => process.exit(0)));
    } catch (error) {
        console.error(redact(error));
        process.exitCode = 1;
        await prisma.$disconnect();
    }
}
async function independentReadbackChild() {
    validateChild();
    const PrismaClient = loadDb();
    const db = new PrismaClient();
    try {
        const identity = await dbIdentity(db);
        const inputs = JSON.parse(fs.readFileSync(process.env.EXP_FOR_READBACK_SOURCE, 'utf8'));
        const readbacks = [];
        for (const item of inputs.cases) {
            assert.match(item.ingredientId, /^[A-Za-z0-9_-]{4,200}$/);
            const ingredient = await db.ingredient.findUniqueOrThrow({ where: { id: item.ingredientId },
                select: { id: true, sku: true, quantity: true, reserved: true, batches: {
                    select: { id: true, quantityRemaining: true, qualityStatus: true } } } });
            assert.equal(ingredient.sku, item.sku);
            const rows = await db.inventoryTransaction.findMany({ where: {
                ingredientId: ingredient.id, type: 'CONSUME'
            }, select: { id: true, quantity: true, createdAt: true, referenceType: true,
                referenceId: true, batchId: true, performedBy: true } });
            const observed = rows.map(x => ({ id: x.id, quantity: x.quantity.toString(),
                createdAt: x.createdAt.toISOString(), referenceType: x.referenceType,
                referenceId: x.referenceId, batchId: x.batchId, performedBy: x.performedBy }));
            const refSet = new Set(item.events.map(x => x.requestId));
            assert.equal(observed.length, item.events.length);
            assert.ok(observed.every(row => refSet.has(row.referenceId)));
            assert.ok(observed.every(row => row.batchId && row.performedBy === inputs.actorId));
            assert.ok(observed.every(row =>
                ['InternalUsage', 'ExpForHistoricalFixture'].includes(row.referenceType)));
            assert.ok(observed.every(row => Number(row.quantity) < 0));
            const oracle = independentOracle(observed, new Date(item.forecastAt));
            assert.equal(oracle.observedMovements, item.events.length);
            const remaining = asNumber(ingredient.quantity);
            const original = item.openingStock;
            const actualConsumed = observed.reduce((a, x) => a - asNumber(x.quantity), 0);
            assert.equal(round3(original - actualConsumed), round3(remaining));
            assert.equal(round3(remaining), round3(ingredient.batches.reduce(
                (a, x) => a + asNumber(x.quantityRemaining), 0)));
            assert.equal(asNumber(ingredient.reserved), 0);
            readbacks.push({ caseId: item.id, ingredientId: item.ingredientId,
                movementIds: observed.map(x => x.id), rows: observed,
                oracle, physical: remaining, batchTotal: round3(ingredient.batches.reduce(
                    (a, x) => a + asNumber(x.quantityRemaining), 0)) });
        }
        const global = { purchaseRequest: await db.purchaseRequest.count(),
            purchaseOrder: await db.purchaseOrder.count(),
            goodsReceipt: await db.goodsReceipt.count(),
            agentPurchaseProposal: await db.agentPurchaseProposal.count() };
        assert.ok(Object.values(global).every(count => count === 0),
            'No purchase/approval side effects allowed');
        console.log('EXP_FOR_INDEPENDENT_READBACK=' + JSON.stringify({
            identity, readbacks, global, checkedAt: stamp()
        }));
    } finally { await db.$disconnect(); }
}
if (process.argv.includes('--backend-child')) {
    backendChild().catch(error => { console.error(redact(error)); process.exitCode = 1; });
} else if (process.argv.includes('--independent-readback-child')) {
    independentReadbackChild().catch(error => { console.error(redact(error)); process.exitCode = 1; });
} else {
    main().catch(error => { console.error(redact(error)); process.exitCode = 1; });
}
async function main() {
    assertOptIn();
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    const report = { schemaVersion: 1, runId, startedAt: stamp(),
        target: 'EXP-FOR-01..EXP-FOR-10',
        transport: 'REAL_JWT_HTTP_BACKEND_PRISMA_ISOLATED_POSTGRES',
        historicalFixture: 'APPEND_ONLY_ISOLATED_HISTORY_PLUS_REAL_SAME_DAY_INTERNAL_USE_API',
        source: 'apps/api/src/modules/agent/ingredient-demand-risk.ts:75-153,206-342',
        sourceCatalog: 'run-20261121-full/canonical-122-scenarios.json',
        database: { name: dbName, container, oid: null, source: 'SCHEMA_ONLY_FROM_SHARED_CAFEDB',
            sharedCafedbWrites: false },
        cases: [], steps: [], http: [], errors: [], cleanup: { ownedContainerRemoved: false },
        summary: null };
    const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    const step = (name, detail) => { report.steps.push({ at: stamp(), name, detail }); save(); };
    let started = false, expectedContainerId, db, apiServer, env, actor, token;
    const ownContainer = () => {
        if (!started || !expectedContainerId) return false;
        try {
            const raw = JSON.parse(docker(['inspect', container]));
            return raw.length === 1 && raw[0].Id === expectedContainerId &&
                raw[0].Config.Labels?.['expfor.owner'] === runId;
        } catch { return false; }
    };
    const caseError = (c, error) => {
        c.verdict = 'FAIL'; c.error = redact(error); report.errors.push({
            caseId: c.id, at: stamp(), error: c.error }); save();
    };
    try {
        step('OPT_IN_CONFIRMED', 'Explicit EXP_FOR_E2E_RUN=YES');
        docker(['inspect', 'cafe_postgres', '--format', '{{.State.Running}}']);
        docker(['image', 'inspect', 'postgres:15-alpine', '--format', '{{.Id}}']);
        const port = await freePort();
        expectedContainerId = docker(['run', '-d', '--name', container,
            '--label', 'expfor.owner=' + runId,
            '--label', 'db-isolation=EXPFOR_DISPOSABLE',
            '-e', 'POSTGRES_USER=expfor', '-e', 'POSTGRES_PASSWORD=' + password,
            '-e', 'POSTGRES_DB=' + dbName,
            '-p', '127.0.0.1:' + port + ':5432', 'postgres:15-alpine']);
        started = true;
        assert.ok(ownContainer(), 'Fresh test-owned PostgreSQL container identity mismatch');
        let identityText = '';
        const identitySql = 'SELECT current_database(), (SELECT oid::text FROM pg_database ' +
            'WHERE datname=current_database()), current_user';
        const getIdentity = () => docker(['exec', container, 'psql', '-U', 'expfor', '-d',
            dbName, '-At', '-c', identitySql]);
        for (let attempt = 0; attempt < 65; attempt++) {
            try {
                const first = getIdentity();
                await sleep(450);
                const second = getIdentity();
                if (first === second) { identityText = second; break; }
            } catch {}
            await sleep(300);
        }
        assert.ok(identityText, 'Container database never reached stable SQL identity');
        const [actualName, actualOid, actualRole] = identityText.split('|');
        assert.equal(actualName, dbName); assert.equal(actualRole, 'expfor');
        assert.match(actualOid, /^\d+$/); assert.notEqual(actualName, 'cafedb');
        report.database.oid = actualOid; report.database.owner = actualRole;
        report.database.dockerContainerId = expectedContainerId;
        report.database.nameOidGuardVerifiedBeforeAnyWrite = true;
        step('ISOLATED_DB_VERIFIED', { name: actualName, oid: actualOid, role: actualRole });
        await new Promise((resolve, reject) => {
            const dump = spawn('docker', ['exec', 'cafe_postgres', 'pg_dump', '-U', 'cafedb',
                '-d', 'cafedb', '--schema-only', '--no-owner', '--no-acl'], { windowsHide: true });
            const load = spawn('docker', ['exec', '-i', container, 'psql',
                '-U', 'expfor', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-q'],
                { windowsHide: true });
            let dumpExit, loadExit, dumpErrors = '', loadErrors = '';
            dump.stdout.pipe(load.stdin);
            dump.stderr.on('data', b => { dumpErrors += b.toString().slice(0, 300); });
            load.stderr.on('data', b => { loadErrors += b.toString().slice(0, 300); });
            const done = () => {
                if (dumpExit === undefined || loadExit === undefined) return;
                if (dumpExit === 0 && loadExit === 0) resolve();
                else reject(Error('SCHEMA_ONLY_DUMP_FAILED ' + dumpExit + '/' +
                    loadExit + ' ' + dumpErrors + ' ' + loadErrors));
            };
            dump.once('error', reject); load.once('error', reject);
            dump.once('close', code => { dumpExit = code; done(); });
            load.once('close', code => { loadExit = code; done(); });
        });
        assert.equal(getIdentity(), identityText, 'Identity changed after schema bootstrap');
        report.database.tables = asNumber(docker(['exec', container, 'psql', '-U', 'expfor',
            '-d', dbName, '-At', '-c', 'SELECT count(*) FROM information_schema.tables ' +
            "WHERE table_schema='public' AND table_type='BASE TABLE'"]));
        assert.ok(report.database.tables >= 50, 'Missing schema tables');
        step('SCHEMA_ONLY_BOOTSTRAPPED', { tables: report.database.tables });
        const httpPort = await freePort();
        env = { ...process.env,
            DATABASE_URL: 'postgresql://expfor:' + password +
                '@127.0.0.1:' + port + '/' + dbName + '?schema=public',
            EXP_FOR_E2E_RUN: 'YES', EXP_FOR_ISOLATED_DB_CONFIRMED: 'YES',
            EXP_FOR_DB_NAME: dbName, EXP_FOR_EXPECTED_OID: actualOid,
            EXP_FOR_HTTP_PORT: String(httpPort),
            JWT_SECRET: jwtSecret, AGENT_INTERNAL_TOKEN: serviceToken,
            NODE_ENV: 'test', AGENT_GRAPH_READONLY: 'YES',
            AGENT_GRAPH_PG_READONLY: 'YES',
            PAYMENT_REFUND_POLICY_ENABLED: 'false',
            PAYMENT_REFUND_EXECUTION_ENABLED: 'false'
        };
        Object.assign(process.env, env);
        const PrismaClient = loadDb();
        db = new PrismaClient();
        await dbIdentity(db);
        assert.equal(await db.user.count(), 0);
        assert.equal(await db.ingredient.count(), 0);
        assert.equal(await db.inventoryTransaction.count(), 0);
        actor = await db.user.create({ data: {
            name: 'EXP-FOR Test Admin', email: runId + '@example.invalid',
            role: 'ADMIN', isActive: true
        } });
        step('TEST_ACTOR_CREATED', { userId: actor.id, role: actor.role });
        const jwt = require('jsonwebtoken');
        token = jwt.sign({ id: actor.id, email: actor.email, role: actor.role },
            jwtSecret, { expiresIn: '1h' });
        apiServer = spawn(process.execPath, [__filename, '--backend-child'], {
            cwd: process.cwd(), env, windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        apiServer.stderr.on('data', b => { stderr = (stderr + b.toString()).slice(-1800); });
        apiServer.stdout.on('data', () => {});
        let ready = false;
        const base = 'http://127.0.0.1:' + httpPort;
        for (let i = 0; i < 70; i++) {
            if (apiServer.exitCode !== null) break;
            try {
                const res = await fetch(base + '/expfor-health', { signal: AbortSignal.timeout(800) });
                if (res.ok) { ready = true; break; }
            } catch {}
            await sleep(250);
        }
        assert.ok(ready, 'Current Backend did not start: ' + stderr);
        step('CURRENT_BACKEND_READY', { localHttp: true, authenticatedJwt: true });
        const api = async (method, route, body, id) => {
            const startedAt = stamp();
            const res = await fetch(base + '/api' + route, {
                method, headers: { authorization: 'Bearer ' + token, accept: 'application/json',
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                redirect: 'error', signal: AbortSignal.timeout(25000)
            });
            const payload = await res.json();
            report.http.push({ at: startedAt, completedAt: stamp(), method,
                route: route.replace(/\/[a-f0-9-]{36}(?=\/|$)/g, '/:id'),
                caseId: id, status: res.status, success: payload.success });
            save();
            return { status: res.status, payload };
        };
        const checked = (response, expected) => {
            assert.equal(response.status, expected, JSON.stringify(response.payload).slice(0, 650));
            assert.ok(response.payload?.data);
            return response.payload.data;
        };
        const caseDefs = CATALOG.map(([id, description]) => ({ id, description }));
        for (const definition of caseDefs) {
            const c = { ...definition, verdict: 'NOT_RUN', steps: [], events: [],
                openingStock: 10000, risk: null, sku: 'EXPFOR-' + definition.id.slice(-2) +
                    '-' + runId.slice(-8).toUpperCase() };
            report.cases.push(c); save();
            const record = (action, data) => {
                c.steps.push({ at: stamp(), action, data }); save();
            };
            try {
                const row = checked(await api('POST', '/ingredients', {
                    sku: c.sku, name: c.id + ' synthetic historical forecast test',
                    baseUnit: 'ml', costPerBaseUnit: 1, minThreshold: 0,
                    expiryClassification: 'PERISHABLE', isActive: true
                }, c.id), 201);
                c.ingredientId = row.id;
                assert.ok(c.ingredientId);
                record('REAL_BACKEND_INGREDIENT_CREATED', { ingredientId: c.ingredientId });
                checked(await api('POST', '/ingredients/' + c.ingredientId + '/import', {
                    requestId: randomUUID(), quantity: c.openingStock, unit: 'ml', unitCost: 1,
                    expirationDate: '2099-01-01T00:00:00.000Z',
                    batchCode: 'FOR-' + runId.slice(-8) + '-' + c.id.slice(-2),
                    note: 'test-owned isolated import'
                }, c.id), 200);
                record('REAL_BACKEND_IMPORT', { openingStock: c.openingStock });
                const history = [];
                if (['EXP-FOR-01', 'EXP-FOR-02', 'EXP-FOR-03',
                    'EXP-FOR-04', 'EXP-FOR-05', 'EXP-FOR-06', 'EXP-FOR-10']
                    .includes(c.id)) {
                    for (let age = 13; age >= 0; age--) {
                        let quantity = 10;
                        if (c.id === 'EXP-FOR-02') quantity = age >= 7 ? 5 : 15;
                        if (c.id === 'EXP-FOR-03') quantity = age >= 7 ? 20 : 5;
                        if (c.id === 'EXP-FOR-04') {
                            const when = new Date(Date.now() - (age + 0.2) * 86400000);
                            quantity = [0, 6].includes(when.getUTCDay()) ? 25 : 5;
                        }
                        if (c.id === 'EXP-FOR-05' && age === 2) quantity = 30;
                        if (c.id === 'EXP-FOR-06' && age === 2) quantity = 100;
                        history.push({ age, quantity });
                    }
                }
                if (c.id === 'EXP-FOR-07') history.push(
                    { age: 12, quantity: 10 }, { age: 4, quantity: 15 }, { age: 1, quantity: 12 });
                if (c.id === 'EXP-FOR-09') history.push(
                    { age: 4, quantity: 12, source: 'MENU_ITEM_A_UNATTRIBUTED' },
                    { age: 3, quantity: 18, source: 'MENU_ITEM_B_UNATTRIBUTED' });
                // Historical fixtures are appended at creation with timestamps;
                // current-day observations use authorized internal-use HTTP.
                // Immutable ledger entries are never changed after creation.
                const fixtureAt = Date.now();
                const batch = await db.ingredientBatch.findFirstOrThrow({
                    where: { ingredientId: c.ingredientId },
                    select: { id: true, unitCost: true }
                });
                for (const h of history) {
                    const requestId = randomUUID();
                    const historicalTime = new Date(fixtureAt - (h.age + 0.2) * 86400000);
                    let tx, eventOrigin;
                    if (h.age === 0) {
                        const result = checked(await api('POST',
                            '/ingredients/' + c.ingredientId + '/internal-use', {
                            requestId, quantity: h.quantity, unit: 'ml',
                            purpose: 'EXP-FOR synthetic ' + c.id + ' day ' + h.age,
                            recipient: 'disposable forecast E2E'
                        }, c.id), 200);
                        assert.equal(result.replayed, false);
                        tx = await db.inventoryTransaction.findFirstOrThrow({
                            where: { ingredientId: c.ingredientId, type: 'CONSUME',
                                referenceId: requestId },
                            select: { id: true, quantity: true, referenceType: true,
                                createdAt: true } });
                        eventOrigin = 'REAL_INTERNAL_USE_API';
                    } else {
                        tx = await db.$transaction(async transaction => {
                            await transaction.ingredientBatch.update({ where: { id: batch.id },
                                data: { quantityRemaining: { decrement: h.quantity } } });
                            const entry = await transaction.inventoryTransaction.create({
                                data: {
                                    ingredientId: c.ingredientId, batchId: batch.id,
                                    type: 'CONSUME', quantity: -h.quantity,
                                    unitCost: batch.unitCost, totalCost: h.quantity,
                                    referenceType: 'ExpForHistoricalFixture',
                                    referenceId: requestId, performedBy: actor.id,
                                    reason: 'Synthetic historical input, disposable DB only',
                                    createdAt: historicalTime
                                }
                            });
                            await transaction.ingredient.update({ where: {
                                id: c.ingredientId
                            }, data: { quantity: { decrement: h.quantity },
                                rowVersion: { increment: 1 } } });
                            return entry;
                        });
                        eventOrigin = 'APPEND_ONLY_DB_HISTORY_FIXTURE';
                    }
                    assert.equal(Number(tx.quantity), -h.quantity);
                    assert.equal(tx.referenceType, h.age === 0 ?
                        'InternalUsage' : 'ExpForHistoricalFixture');
                    c.events.push({ requestId, transactionId: tx.id, quantity: h.quantity,
                        ageDays: h.age, source: h.source || eventOrigin,
                        fixtureOrigin: eventOrigin, createdAt: tx.createdAt.toISOString() });
                    if (h.age === 0 || h.age === 7 || h.age === 13)
                        record('HISTORICAL_LEDGER_COMMITTED', { ageDays: h.age,
                            transactionId: tx.id, quantity: h.quantity });
                }
                record('REAL_CONSUME_MOVEMENTS_COMMITTED', { count: c.events.length,
                    totalBase: c.events.reduce((a, x) => a + x.quantity, 0),
                    fixtureDateControl: 'APPEND_ONLY_CREATED_AT_IN_TEST_DB' });
                const forecast = checked(await api('GET',
                    '/agent/demand-risk/' + c.ingredientId, undefined, c.id), 200);
                c.forecastAt = forecast.asOf;
                c.risk = { asOf: forecast.asOf, model: forecast.demand.model,
                    evidenceWindowDays: forecast.demand.evidenceWindowDays,
                    observedMovements: forecast.demand.observedMovements,
                    observedConsumptionDays: forecast.demand.observedConsumptionDays,
                    dailyRate: forecast.demand.dailyRate, recentSevenDays: forecast.demand.recentSevenDays,
                    previousSevenDays: forecast.demand.previousSevenDays,
                    confidence: forecast.demand.confidence,
                    anomalousDailySpikes: forecast.demand.anomalousDailySpikes,
                    trend: forecast.demand.trend, codes: forecast.codes,
                    stockoutEstimateDays: forecast.stockoutEstimateDays,
                    availableBase: forecast.availableBase, writesPerformed: forecast.writesPerformed,
                    purchasingDecision: forecast.purchasingDecision,
                    responseFields: Object.keys(forecast).sort() };
                assert.equal(c.risk.model, 'DETERMINISTIC_LEDGER_BASELINE');
                assert.equal(c.risk.evidenceWindowDays, 30);
                assert.equal(c.risk.observedMovements, c.events.length);
                assert.equal(c.risk.writesPerformed, false);
                assert.equal(c.risk.purchasingDecision, 'HOLD_FOR_AUTHORIZED_REVIEW');
                record('REAL_JWT_FORECAST_READ', c.risk);
                if (c.id === 'EXP-FOR-10') {
                    // Actual new demand arrives AFTER the first real forecast.
                    // Observe both the discrepancy and backend's next projection.
                    c.preShockRisk = { ...c.risk };
                    const requestId = randomUUID();
                    checked(await api('POST', '/ingredients/' + c.ingredientId +
                        '/internal-use', {
                        requestId, quantity: 400, unit: 'ml',
                        purpose: 'EXP-FOR-10 new unanticipated demand',
                        recipient: 'disposable E2E forecast error probe'
                    }, c.id), 200);
                    const shock = await db.inventoryTransaction.findFirstOrThrow({
                        where: { ingredientId: c.ingredientId, type: 'CONSUME',
                            referenceId: requestId }, select: {
                            id: true, quantity: true, referenceType: true, createdAt: true
                        } });
                    assert.equal(Number(shock.quantity), -400);
                    assert.equal(shock.referenceType, 'InternalUsage');
                    c.events.push({ requestId, transactionId: shock.id, quantity: 400,
                        ageDays: 0, source: 'UNANTICIPATED_REAL_INTERNAL_USE_API',
                        fixtureOrigin: 'REAL_INTERNAL_USE_API',
                        createdAt: shock.createdAt.toISOString() });
                    const after = checked(await api('GET',
                        '/agent/demand-risk/' + c.ingredientId, undefined, c.id), 200);
                    c.forecastAt = after.asOf;
                    c.risk = {
                        ...c.risk, asOf: after.asOf, availableBase: after.availableBase,
                        observedMovements: after.demand.observedMovements,
                        observedConsumptionDays: after.demand.observedConsumptionDays,
                        recentSevenDays: after.demand.recentSevenDays,
                        previousSevenDays: after.demand.previousSevenDays,
                        dailyRate: after.demand.dailyRate,
                        anomalousDailySpikes: after.demand.anomalousDailySpikes,
                        confidence: after.demand.confidence, trend: after.demand.trend,
                        codes: after.codes, stockoutEstimateDays: after.stockoutEstimateDays,
                        responseFields: Object.keys(after).sort()
                    };
                    c.realizedDeviation = {
                        initialDailyForecastBase: c.preShockRisk.dailyRate,
                        actualSingleEventBase: 400,
                        deviationBase: 400 - c.preShockRisk.dailyRate,
                        reforecastDailyBase: c.risk.dailyRate,
                        outlierReviewSignal: c.risk.codes.includes('OUTLIER_REVIEW_REQUIRED'),
                        formalForecastErrorMetricPresent: c.risk.responseFields.some(x =>
                            /forecast.error|backtest|accuracy|mape|drift/i.test(x))
                    };
                    assert.equal(c.risk.observedMovements, c.events.length);
                    assert.equal(c.realizedDeviation.formalForecastErrorMetricPresent, false);
                    record('REALIZED_SHOCK_AND_REFORECAST', c.realizedDeviation);
                }
                c.verdict = 'PENDING_INDEPENDENT_READBACK';
            } catch (error) {
                caseError(c, error);
            }
            save();
        }
        // A second fresh Node process verifies committed rows, unit arithmetic,
        // original actor, independent SQL name/OID and forbidden purchasing writes.
        const readyCases = report.cases.filter(c => c.verdict === 'PENDING_INDEPENDENT_READBACK');
        if (readyCases.length) {
            const inputPath = path.join(REPORT_DIR, 'EXP-FOR-READBACK-INPUT-' + runId + '.json');
            fs.writeFileSync(inputPath, JSON.stringify({
                actorId: actor.id, cases: readyCases.map(c => ({
                    id: c.id, ingredientId: c.ingredientId, sku: c.sku,
                    openingStock: c.openingStock, forecastAt: c.forecastAt,
                    events: c.events
                }))
            }, null, 2));
            const childEnv = { ...env, EXP_FOR_READBACK_SOURCE: inputPath };
            const child = spawnSync(process.execPath,
                [__filename, '--independent-readback-child'], {
                cwd: process.cwd(), env: childEnv, encoding: 'utf8',
                timeout: 90000, windowsHide: true, maxBuffer: 3 * 1024 * 1024
            });
            if (child.status !== 0) throw Error('INDEPENDENT_READBACK_FAILED ' +
                redact(child.stderr || child.error || child.stdout));
            const line = child.stdout.split(/\r?\n/).find(x =>
                x.startsWith('EXP_FOR_INDEPENDENT_READBACK='));
            assert.ok(line, 'Fresh process returned no PostgreSQL readback');
            const readback = JSON.parse(line.slice('EXP_FOR_INDEPENDENT_READBACK='.length));
            report.independentReadback = { pidBoundary: 'FRESH_NODE_PROCESS',
                at: readback.checkedAt, identity: readback.identity,
                global: readback.global,
                sha256: createHash('sha256').update(line).digest('hex') };
            for (const c of readyCases) {
                try {
                const p = readback.readbacks.find(x => x.caseId === c.id);
                assert.ok(p, 'Missing persisted independent readback: ' + c.id);
                c.readback = { actualMovements: p.rows.length, movementIds: p.movementIds,
                    committedRows: p.rows, independentOracle: p.oracle,
                    physical: p.physical, batchTotal: p.batchTotal };
                assert.equal(p.oracle.observedMovements, c.risk.observedMovements);
                assert.equal(p.oracle.recentSevenDays, c.risk.recentSevenDays);
                assert.equal(p.oracle.previousSevenDays, c.risk.previousSevenDays);
                assert.equal(p.oracle.dailyRate, c.risk.dailyRate);
                if (c.id === 'EXP-FOR-01') {
                    assert.equal(c.risk.trend, 'STABLE');
                    assert.equal(c.risk.confidence, 'HIGH');
                } else if (c.id === 'EXP-FOR-02') {
                    assert.equal(c.risk.trend, 'RISING');
                    assert.equal(c.risk.confidence, 'HIGH');
                } else if (c.id === 'EXP-FOR-03') {
                    assert.equal(c.risk.trend, 'FALLING');
                    assert.equal(c.risk.confidence, 'MEDIUM');
                    assert.ok(c.risk.codes.includes('OUTLIER_REVIEW_REQUIRED'));
                } else if (c.id === 'EXP-FOR-06') {
                    assert.ok(c.risk.anomalousDailySpikes > 0);
                    assert.ok(c.risk.codes.includes('OUTLIER_REVIEW_REQUIRED'));
                    assert.equal(c.risk.confidence, 'MEDIUM');
                } else if (c.id === 'EXP-FOR-07') {
                    assert.equal(c.risk.confidence, 'LOW');
                    assert.ok(c.risk.codes.includes('SPARSE_HISTORY_FALLBACK'));
                } else if (c.id === 'EXP-FOR-08') {
                    assert.equal(c.risk.observedMovements, 0);
                    assert.equal(c.risk.dailyRate, 0);
                    assert.equal(c.risk.stockoutEstimateDays, null);
                    assert.equal(c.risk.confidence, 'LOW');
                }
                c.verdict = 'PASS';
                if (['EXP-FOR-04', 'EXP-FOR-05'].includes(c.id)) {
                    c.verdict = 'BLOCKED_CAPABILITY';
                    c.limitation = 'Production risk model returns trailing seven-day rate and trend; ' +
                        'no holiday calendar, weekday features or target-date seasonal forecast output.';
                    c.verifiedSubset = 'Real ledger aggregate and HTTP forecast verified.';
                } else if (c.id === 'EXP-FOR-09') {
                    c.verdict = 'BLOCKED_CAPABILITY';
                    c.limitation = 'CONSUME ledger aggregates ingredient movements but does not ' +
                        'attribute demand per actual Recipe/MenuProduct sales in forecast endpoint.';
                    c.verifiedSubset = 'Two append-only historical ledger records on one ingredient; ' +
                        'no product attribution implied.';
                } else if (c.id === 'EXP-FOR-10') {
                    c.verdict = 'BLOCKED_CAPABILITY';
                    c.limitation = 'No production forecast-vs-realized error scoring, ' +
                        'drift tolerance, alert or automated recalibration contract.';
                    c.verifiedSubset = 'Real baseline forecast, subsequent 400 ml business consumption, ' +
                        'outlier review and a second forecast verified; formal forecast-error ' +
                        'feedback unavailable.';
                }
                c.steps.push({ at: stamp(), action: 'FRESH_PROCESS_PG_READBACK_AND_ORACLE',
                    data: { oid: readback.identity.oid, observed: p.oracle, verdict: c.verdict } });
                save();
                } catch (error) {
                    caseError(c, error);
                }
            }
            fs.unlinkSync(inputPath);
        }
        report.summary = {
            total: 10, pass: report.cases.filter(c => c.verdict === 'PASS').length,
            blockedCapability: report.cases.filter(c => c.verdict === 'BLOCKED_CAPABILITY').length,
            failed: report.cases.filter(c => c.verdict === 'FAIL').length,
            pending: report.cases.filter(c => c.verdict === 'NOT_RUN' ||
                c.verdict === 'PENDING_INDEPENDENT_READBACK').length,
            verdict: report.cases.some(c => c.verdict === 'FAIL' ||
                c.verdict === 'PENDING_INDEPENDENT_READBACK') ? 'FAIL' :
                'PARTIAL_CAPABILITY_GAPS'
        };
        step('FORECAST_CASES_EVALUATED', report.summary);
        if (report.summary.failed || report.summary.pending) process.exitCode = 1;
    } catch (error) {
        report.errors.push({ at: stamp(), scope: 'RUNNER_INFRA_OR_READBACK',
            error: redact(error) });
        process.exitCode = 1;
    } finally {
        if (apiServer && apiServer.exitCode === null) {
            apiServer.kill('SIGTERM');
            for (let attempt = 0; attempt < 20 && apiServer.exitCode === null; attempt++)
                await sleep(100);
            if (apiServer.exitCode === null) apiServer.kill('SIGKILL');
        }
        if (db) { try { await db.$disconnect(); } catch {} }
        if (ownContainer()) {
            try {
                docker(['rm', '-f', container]);
                report.cleanup.ownedContainerRemoved = true;
            } catch (error) {
                report.cleanup.error = redact(error);
                process.exitCode = 1;
            }
        } else if (started) {
            report.cleanup.error = 'CONTAINER_OWNER_ID_MISMATCH; manual ownership review required';
            process.exitCode = 1;
        }
        if (!report.summary) {
            report.summary = {
                total: 10, pass: report.cases.filter(c => c.verdict === 'PASS').length,
                blockedCapability: report.cases.filter(c =>
                    c.verdict === 'BLOCKED_CAPABILITY').length,
                failed: report.cases.filter(c => c.verdict === 'FAIL').length,
                pending: 10 - report.cases.filter(c =>
                    ['PASS', 'FAIL', 'BLOCKED_CAPABILITY'].includes(c.verdict)).length,
                verdict: 'FAIL_INCOMPLETE'
            };
        }
        if (report.errors.length || report.cleanup.error) report.summary.verdict = 'FAIL';
        const csvPath = path.join(REPORT_DIR, 'EXP-FOR-COVERAGE-' + runId + '.csv');
        const mdPath = path.join(REPORT_DIR, 'EXP-FOR-VERIFICATION-' + runId + '.md');
        const quoteCsv = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
        const csvRows = [
            ['scenarioId', 'description', 'verdict', 'httpModel', 'observedMovements',
                'dailyRate', 'trend', 'confidence', 'oracleDailyRate', 'freshSqlReadback',
                'limitation', 'error'],
            ...report.cases.map(c => [
                c.id, c.description, c.verdict, c.risk?.model,
                c.risk?.observedMovements, c.risk?.dailyRate, c.risk?.trend,
                c.risk?.confidence, c.readback?.independentOracle?.dailyRate,
                Boolean(c.readback), c.limitation, c.error
            ])
        ];
        fs.writeFileSync(csvPath,
            csvRows.map(row => row.map(quoteCsv).join(',')).join('\r\n') + '\r\n');
        const md = [
            '# EXP-FOR-01..10 — real Backend forecast evaluation',
            '',
            'Run: `' + runId + '`',
            '',
            '- Database: `' + dbName + '` / OID `' + (report.database.oid || 'NOT_VERIFIED') +
                '` / PostgreSQL user `expfor`',
            '- Isolated disposable container removed: **' +
                report.cleanup.ownedContainerRemoved + '**',
            '- Evidence: live ADMIN JWT HTTP → current Backend → Prisma → disposable PostgreSQL.',
            '- Historical demand: append-only synthetic INSERTs into the disposable database;' +
                ' same-day demand through real authenticated internal-use HTTP.',
            '- Each validated forecast compared with a separate Node process reading' +
                ' persisted PostgreSQL transactions and inventory totals.',
            '- Overall: **' + report.summary.verdict + '** (PASS ' + report.summary.pass +
                ', BLOCKED_CAPABILITY ' + report.summary.blockedCapability +
                ', FAIL ' + report.summary.failed + ', pending ' + report.summary.pending + ').',
            '',
            '| Case | Verdict | DB movements | Forecast ml/day | Trend | Confidence |',
            '|---|---|---:|---:|---|---|',
            ...report.cases.map(c => '| ' + c.id + ' | ' + c.verdict + ' | ' +
                (c.readback?.actualMovements ?? c.events.length) + ' | ' +
                (c.risk?.dailyRate ?? '—') + ' | ' + (c.risk?.trend ?? '—') +
                ' | ' + (c.risk?.confidence ?? '—') + ' |'),
            '',
            '## Capability and evidence boundaries',
            '',
            ...report.cases.filter(c => c.limitation).map(c =>
                '- **' + c.id + '**: ' + c.limitation + ' Verified subset: ' + c.verifiedSubset),
            '',
            'The source forecast uses 30-day immutable CONSUME ledger observations,' +
                ' a seven-day rate, median×3 daily trimming, trend and confidence.' +
                ' It does not produce target-date seasonal projections or product-specific sales forecasts.',
            '',
            'No PR, PO, goods receipt, supplier contact, auto-approval or payment is created.',
            '',
            '## Raw references',
            '',
            '- `' + path.basename(reportPath) + '`: per-step HTTP, fixture movement IDs,' +
                ' independent committed SQL rows, oracle and full failure stacks.',
            '- `' + path.basename(csvPath) + '`: 10-case comparison.',
            '- Source: `apps/api/src/modules/agent/ingredient-demand-risk.ts:75-153,206-342`',
            '',
            ...(report.errors.length ? ['## Runner errors', '',
                ...report.errors.map(e => '- ' + (e.scope || e.caseId) + ': ' +
                    String(e.error).split('\n')[0]), ''] : [])
        ].join('\n');
        fs.writeFileSync(mdPath, md + '\n');
        report.artifacts = { json: reportPath, csv: csvPath, markdown: mdPath };
        report.completedAt = stamp();
        save();
        const manifest = {
            runId, generatedAt: stamp(),
            files: [reportPath, csvPath, mdPath].map(file => ({
                filename: path.basename(file),
                bytes: fs.statSync(file).size,
                sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex')
            }))
        };
        fs.writeFileSync(path.join(REPORT_DIR,
            'EXP-FOR-SHA256-' + runId + '.json'), JSON.stringify(manifest, null, 2) + '\n');
        console.log(JSON.stringify({ runId, reportPath, database: {
            name: report.database.name, oid: report.database.oid,
            ownerContainerRemoved: report.cleanup.ownedContainerRemoved
        }, summary: report.summary, errorCount: report.errors.length }));
    }
}
