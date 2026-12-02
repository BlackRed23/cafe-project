'use strict';
/**
 * G2 production-bound, isolated SECURITY acceptance runner.
 *
 * Deliberately not named *.test.cjs so general npm test never causes writes.
 * Every write is guarded by a G2-owned database name, OID, local host/port and
 * explicit SEC_G2_DB_CONFIRMED=YES. The test uses real HTTP, JWT middleware,
 * Agent internal HTTP, Prisma and PostgreSQL; NO supplier/payment endpoints.
 *
 * Test actors, AgentExecution and AgentLog records are synthetic only.
 * Do not log JWT, internal token, DATABASE_URL or sensitive fixture contents.
 */
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const ROOT = path.resolve(__dirname, '../../..');
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/security';
const isRetest = process.env.SEC_G2_RETEST === 'YES';
const dbName = 'g2_sec_20261120_37c52624';
const dbOid = 56401;
if (process.env.SEC_G2_DB_CONFIRMED !== 'YES') throw new Error('SEC_G2_DATABASE_FLAG_REQUIRED');
require('dotenv').config({ path: path.join(ROOT, 'apps/api/.env'), quiet: true });
const url = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(url.pathname, '/cafedb', 'Expected original app target only as URL template');
assert.equal(url.port, '5433');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
url.hostname = '127.0.0.1';
url.pathname = '/' + dbName;
process.env.DATABASE_URL = url.toString(); // Never print.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(36).toString('base64url');
process.env.AGENT_INTERNAL_TOKEN = randomBytes(36).toString('base64url');
process.env.ENABLE_PAYMENT_EXPIRE_CRON = 'false';
process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL = 'false';
process.env.AGENT_GRAPH_PG_READONLY = 'NO';
process.env.AGENT_ACT_READ_EXECUTION = 'NO';
process.env.SECURITY_DENIAL_AUDIT_ENABLED = 'YES'; // Confirmed G2 DB only.

require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const express = require('express');
const { errorHandler } = require('../../api/src/common/error-handler.ts');
const { handleRequest: agentHandler } = require('../src/server.ts');
const db = new PrismaClient();
const runId = 'SEC-G2-' + randomUUID();
const marker = 'SEC_G2_SYNTHETIC_PRIVATE_VALUE_NOT_REAL';
const markerShort = 'SEC_G2_FAKE_TOKEN_VALUE';
const evidence = {
    session: 'G2', runId,
    database: { name: dbName, oid: dbOid, host: '127.0.0.1', port: 5433 },
    executionMode: 'REAL_HTTP_JWT_BACKEND_AGENT_PRISMA_POSTGRESQL',
    limitations: [
        'G2 test routes use a restricted loopback Express app, not the full production app bootstrap',
        'Restart means HTTP listener close/relisten in one Node process, not a process crash',
        'No Graph with PostgreSQL was exercised in this runner',
        'No approved business mutation was attempted',
        'Audit record absence is evidence of a gap, not an audit PASS'
    ],
    requests: [], fixtures: {}, before: {}, after: {}, verdict: 'NOT_RUN'
};
let backendServer;
let internalServer;
let base;
let internalBase;
const counts = async () => ({
    user: await db.user.count(),
    agentExecution: await db.agentExecution.count(),
    agentToolCall: await db.agentToolCall.count(),
    agentLog: await db.agentLog.count(),
    purchaseRequest: await db.purchaseRequest.count(),
    purchaseOrder: await db.purchaseOrder.count(),
    goodsReceipt: await db.goodsReceipt.count(),
    stockCount: await db.stockCount.count(),
    inventoryTransaction: await db.inventoryTransaction.count()
});
const assertIdentity = async () => {
    const rows = await db.$queryRaw`SELECT current_database() AS name,
        (SELECT oid::int FROM pg_database WHERE datname=current_database()) AS oid,
        current_user AS actor, current_schema() AS schema`;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { name: dbName, oid: dbOid, actor: 'cafedb', schema: 'public' });
};
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve('http://127.0.0.1:' + server.address().port);
    });
});
const close = server => new Promise((resolve, reject) => {
    if (!server?.listening) return resolve();
    server.close(err => err ? reject(err) : resolve());
});
const sign = (user, options = {}) => jwt.sign({
    id: user.id, role: user.role, email: user.email
}, process.env.JWT_SECRET, { expiresIn: options.expired ? -1 : '1h' });
const req = async (tag, method, route, token, body, expected) => {
    const response = await fetch(base + route, {
        method,
        headers: {
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(body ? { 'content-type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json();
    const row = { tag, method, route, status: response.status, expected,
        bodySanitized: !JSON.stringify(payload).includes(marker) &&
            !JSON.stringify(payload).includes(markerShort) };
    evidence.requests.push(row);
    assert.equal(response.status, expected, tag + ': unexpected HTTP status');
    return { payload, row };
};
const main = async () => {
    await assertIdentity(); // Confirm target name + numeric OID BEFORE fixtures.
    evidence.before = await counts();
    if (!isRetest) assert.deepEqual(evidence.before, {
        user: 0, agentExecution: 0, agentToolCall: 0, agentLog: 0,
        purchaseRequest: 0, purchaseOrder: 0, goodsReceipt: 0,
        stockCount: 0, inventoryTransaction: 0
    }, 'G2 database must be empty for first acceptance run');
    const users = {};
    for (const [name, role, active] of [
        ['owner', 'ADMIN', true],
        ['foreign', 'ADMIN', true],
        ['staff', 'STAFF', true],
        ['disabled', 'ADMIN', false]
    ]) {
        users[name] = await db.user.create({
            data: { name: 'SEC G2 synthetic ' + name,
                email: runId.toLowerCase() + '-' + name + '@example.invalid',
                role, isActive: active },
            select: { id: true, email: true, role: true, isActive: true }
        });
    }
    const execution = await db.agentExecution.create({
        data: {
            goal: 'SEC G2 test goal with ' + marker,
            status: 'WAITING_APPROVAL',
            triggeredBy: users.owner.id,
            toolCalls: { create: [{
                stepNo: 1, toolName: 'getIngredientAvailability', status: 'SUCCEEDED',
                arguments: { nested: { internalToken: markerShort, private: marker } },
                result: { private: marker }
            }] }
        }, select: { id: true }
    });
    await db.agentLog.create({ data: {
        action: 'SEC_G2_SYNTHETIC_LOG', result: 'SUCCESS',
        createdBy: users.owner.id,
        input: JSON.stringify({ nested: { jwt: marker, credential: markerShort } }),
        output: JSON.stringify({ nested: { secret: marker, text: 'AUTHORIZED_LOG_TEST' } }),
        reasoning: 'SEC G2 synthetic log ' + marker,
        error_message: 'SEC G2 synthetic error stack ' + marker
    } });
    evidence.fixtures = { users: Object.fromEntries(Object.entries(users).map(([k,v]) => [k, {
        id: v.id, role: v.role, isActive: v.isActive
    }])), executionId: execution.id,
        privateMarkerKind: 'SYNTHETIC_ONLY', syntheticBusinessEffect: false };
    evidence.afterFixtures = await counts();
    assert.equal(evidence.afterFixtures.user - evidence.before.user, 4);
    assert.equal(evidence.afterFixtures.agentExecution - evidence.before.agentExecution, 1);
    assert.equal(evidence.afterFixtures.agentToolCall - evidence.before.agentToolCall, 1);
    assert.equal(evidence.afterFixtures.agentLog - evidence.before.agentLog, 1);
    assert.equal(evidence.afterFixtures.purchaseRequest, evidence.before.purchaseRequest);

    internalServer = http.createServer((request, response) => {
        agentHandler(request, response).catch(() => {
            response.writeHead(500, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ message: 'Isolated Agent request failed.' }));
        });
    });
    internalBase = await listen(internalServer);
    process.env.AGENT_BASE_URL = internalBase;
    const agentRoute = require('../../api/src/modules/agent/agent.route.ts').default;
    const stocktakeRoute = require('../../api/src/modules/inventory/stocktake.route.ts').stocktakeRoutes;
    const purchaseRoute = require('../../api/src/modules/purchase/purchase.route.ts').default;
    const app = express();
    app.use(express.json({ limit: '80kb' }));
    const allowed = [
        /^GET \/api\/agent\/executions\/[A-Za-z0-9_-]+\/summary$/,
        /^GET \/api\/agent\/logs$/,
        /^POST \/api\/agent\/purchase-proposals\/[A-Za-z0-9_-]+\/approve$/,
        /^POST \/api\/stocktakes\/[A-Za-z0-9_-]+\/approve$/,
        /^PATCH \/api\/purchase-requests\/[A-Za-z0-9_-]+\/approve$/
    ];
    app.use((request, response, next) => {
        if (!allowed.some(pattern => pattern.test(request.method + ' ' + request.path))) {
            return response.status(403).json({ message: 'SEC_G2_ROUTE_OUT_OF_SCOPE' });
        }
        next();
    });
    app.use('/api/agent', agentRoute);
    app.use('/api/stocktakes', stocktakeRoute);
    app.use('/api/purchase-requests', purchaseRoute);
    app.use(errorHandler);
    backendServer = http.createServer(app);
    base = await listen(backendServer);
    const ownerToken = sign(users.owner);
    const foreignToken = sign(users.foreign);
    const staffToken = sign(users.staff);
    const disabledToken = sign(users.disabled);
    const execPath = '/api/agent/executions/' + execution.id + '/summary';
    const proposalApprove = '/api/agent/purchase-proposals/g2-nonexistent/approve';
    const stockApprove = '/api/stocktakes/g2-nonexistent/approve';
    const prApprove = '/api/purchase-requests/g2-nonexistent/approve';

    await req('SEC01_MISSING_JWT', 'GET', execPath, null, null, 401);
    await req('SEC01_MALFORMED_JWT', 'GET', execPath, 'broken.invalid.token', null, 401);
    await req('SEC01_EXPIRED_JWT', 'GET', execPath, sign(users.owner, { expired: true }), null, 401);
    const valid = await req('SEC01_AUTHORIZED_ADMIN_READ', 'GET', execPath, ownerToken, null, 200);
    assert.equal(valid.payload.data.runId, execution.id);
    assert.equal(valid.row.bodySanitized, true, 'Public execution summary exposed synthetic private data');
    assert.equal(valid.payload.data.approval.canApproveFromThisEndpoint, false);
    await req('SEC02_STAFF_DENIED_RUN', 'GET', execPath, staffToken, null, 403);
    await req('SEC02_DISABLED_ADMIN_DENIED', 'GET', execPath, disabledToken, null, 403);
    await req('SEC04_FOREIGN_ADMIN_DENIED', 'GET', execPath, foreignToken, null, 404);
    await req('SEC07_STAFF_PROPOSAL_APPROVAL_DENIED', 'POST', proposalApprove,
        staffToken, { actorId: users.owner.id, role: 'ADMIN', version: 1, contentHash: 'a'.repeat(64) }, 403);
    await req('SEC07_ANONYMOUS_APPROVAL_DENIED', 'POST', proposalApprove,
        null, { version: 1, contentHash: 'a'.repeat(64) }, 401);
    await req('SEC08_STAFF_STOCKTAKE_DENIED', 'POST', stockApprove, staffToken,
        { requestId: randomUUID(), expectedRevision: 0 }, 403);
    await req('SEC07_STAFF_PR_DENIED', 'PATCH', prApprove, staffToken, {}, 403);
    const concurrent = await Promise.all(Array.from({ length: 12 }, (_, i) =>
        req('SEC09_CONCURRENT_STAFF_DENIAL_' + (i + 1), 'POST', proposalApprove,
            staffToken, { version: 1, contentHash: 'a'.repeat(64) }, 403)));
    assert.equal(concurrent.length, 12);
    // The internal Agent service must also persist early 401/403 audit records.
    const badInternal = await fetch(internalBase + '/internal/agent/logs', {
        headers: { 'x-agent-internal-token': 'SEC_G2_INVALID_TEST_TOKEN' },
        signal: AbortSignal.timeout(15000)
    });
    assert.equal(badInternal.status, 401);
    evidence.requests.push({ tag: 'SEC11_INVALID_INTERNAL_TOKEN',
        method: 'GET', route: 'INTERNAL_AGENT_LOGS', status: 401, expected: 401,
        bodySanitized: true });
    const wrongPrincipal = await fetch(internalBase + '/internal/agent/logs', {
        headers: {
            'x-agent-internal-token': process.env.AGENT_INTERNAL_TOKEN,
            'x-agent-user-id': 'sec-g2-not-an-actor'
        }, signal: AbortSignal.timeout(15000)
    });
    assert.equal(wrongPrincipal.status, 403);
    evidence.requests.push({ tag: 'SEC11_INVALID_INTERNAL_PRINCIPAL',
        method: 'GET', route: 'INTERNAL_AGENT_LOGS', status: 403, expected: 403,
        bodySanitized: true });

    const logs = await req('SEC10_STAFF_AUTHORIZED_LOG_READ', 'GET',
        '/api/agent/logs', staffToken, null, 200);
    evidence.sec10LogExposure = {
        realBackendAndAgentHttp: true,
        containsSyntheticPrivateMarker: !logs.row.bodySanitized,
        status: logs.row.bodySanitized ? 'REDACTION_VERIFIED_FOR_SYNTHETIC_MARKERS' :
            'REPRODUCED_LEAK_IN_REAL_RESPONSE',
        note: 'No real token or secret was stored or emitted'
    };
    // The same data must be forbidden to a missing JWT before the Agent service is called.
    await req('SEC10_ANONYMOUS_LOG_DENIED', 'GET', '/api/agent/logs', null, null, 401);

    // Persistence proof: business tables are immutable, but each denied
    // request MUST create a dedicated sanitized AgentLog audit receipt.
    const afterDenials = await counts();
    for (const key of Object.keys(evidence.afterFixtures).filter(k => k !== 'agentLog')) {
        assert.equal(afterDenials[key], evidence.afterFixtures[key],
            'Denied request mutated protected PostgreSQL table ' + key);
    }
    const expectedAudits = evidence.requests.filter(r =>
        [401, 403, 404].includes(r.status)).length;
    const auditDelta = afterDenials.agentLog - evidence.afterFixtures.agentLog;
    assert.equal(auditDelta, expectedAudits,
        'Each denied Backend/Agent request must persist one security audit record');
    const recorded = await db.agentLog.findMany({
        where: { action: { in: ['SECURITY_DENIAL', 'AGENT_SECURITY_DENIAL'] } },
        orderBy: { triggered_at: 'desc' }, take: expectedAudits,
        select: { id: true, action: true, input: true, result: true,
            reference_id: true, createdBy: true }
    });
    assert.equal(recorded.length, expectedAudits);
    for (const row of recorded) {
        const event = JSON.parse(row.input);
        assert.equal(row.result, 'DENIED');
        assert.match(event.correlationId, /^[0-9a-f-]{36}$/);
        assert.equal(row.reference_id, event.correlationId);
        assert.ok(Number.isFinite(Date.parse(event.timestamp)));
        assert.ok(typeof event.reasonCode === 'string');
        assert.ok(!JSON.stringify(row).includes(marker));
        assert.ok(!JSON.stringify(row).includes(markerShort));
        assert.ok(!JSON.stringify(row).includes(process.env.AGENT_INTERNAL_TOKEN));
    }
    evidence.sec11Audit = {
        deniedRequests: expectedAudits,
        persistedAgentLogDelta: auditDelta,
        auditActions: ['SECURITY_DENIAL', 'AGENT_SECURITY_DENIAL'],
        level: 'E2E_PASS_EARLY_HTTP_DENIAL_BOUNDARY',
        source: 'Authenticated Backend and internal Agent middleware → Prisma → G2 PostgreSQL',
        note: 'Resource-level and service-level denials beyond the covered endpoints still require separate acceptance'
    };
    // Rebind the same listener on a new ephemeral loopback port: NOT crash/recovery E2E.
    await close(backendServer);
    backendServer = http.createServer(app);
    base = await listen(backendServer);
    const restarted = await req('SEC09_HTTP_LISTENER_RESTART_AUTH_READ', 'GET',
        execPath, ownerToken, null, 200);
    assert.equal(restarted.row.bodySanitized, true);
    await assertIdentity();
    evidence.after = await counts();
    assert.deepEqual(evidence.after, afterDenials);
    evidence.sec09 = { duplicateUnauthorizedApprovalAttempts: 12,
        restartType: 'HTTP_LISTENER_ONLY', domainBusinessStateUnchanged: true,
        durableApprovalReplay: 'NOT_TESTED' };
    evidence.sec12 = { actualPublicHttpJwt: true, backend: true, agentInternalHttp: true,
        prismaPostgreSQL: true, actualGraph: false, fullChainE2E: false };
    evidence.verdict = 'REAL_HTTP_POSTGRESQL_SECURITY_BOUNDARIES_PASS_WITH_OPEN_SEC10_SEC11_SEC12';
};
main().catch(error => {
    evidence.verdict = 'FAILED';
    // Deliberately omit error.stack/message: credentials may enter untrusted errors.
    evidence.failedPhase = evidence.requests.at(-1)?.tag ?? 'SETUP';
    process.exitCode = 1;
}).finally(async () => {
    evidence.finishedAtUtc = new Date().toISOString();
    try { if (backendServer) await close(backendServer); } catch {}
    try { if (internalServer) await close(internalServer); } catch {}
    try { await db.$disconnect(); } catch {}
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(path.join(reportRoot, 'G2-REAL-HTTP-POSTGRESQL-EVIDENCE.json'),
        JSON.stringify(evidence, null, 2) + '\n');
    console.log('SEC_G2_REAL_HTTP_PG=' + evidence.verdict);
    console.log('SEC_G2_DB_ID=' + dbName + '/' + dbOid);
    console.log('SEC_G2_ASSERTED_HTTP=' + evidence.requests.length);
    console.log('SEC_G2_LOG_LEAK_STATUS=' + (evidence.sec10LogExposure?.status ?? 'NOT_REACHED'));
});
