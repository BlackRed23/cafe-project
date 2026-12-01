// Phase V read-only LangGraph acceptance on existing cafedb.
// Actual authenticated API HTTP -> Agent microservice -> AgentWorkflow/StateGraph -> Prisma.
// Read-only: NO purchase, approval synthesis, supplier delivery, funds or real LLM calls.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { randomUUID, randomBytes } = require('node:crypto');
assert.equal(process.env.LN_CAFEDB_CONFIRMED, 'YES');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.pathname, '/cafedb');
url.hostname = '127.0.0.1';
url.port = process.env.LN_DB_PORT || '15432';
process.env.DATABASE_URL = url.toString();
process.env.NODE_ENV = 'test';
process.env.AGENT_GRAPH_READONLY = 'YES';
process.env.AGENT_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
process.env.PAYMENT_REFUND_POLICY_ENABLED = 'false';
process.env.PAYMENT_REFUND_EXECUTION_ENABLED = 'false';
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { prisma: db } = require('@cafe-project/database');
const jwt = require('jsonwebtoken');
const express = require('express');
const runId = 'agent-graph-http-' + randomUUID();
const directory = 'D:/KLTN/cafe-project-artifacts/reports/agent';
fs.mkdirSync(directory, { recursive: true });
const reportPath = directory + '/' + runId + '.json';
const evidence = { runId, at: new Date().toISOString(), db: 'existing cafedb', type:
    'AUTHENTICATED_HTTP_LANGGRAPH_READ_ONLY_PRISMA_PG',
    requests: [], cases: [], sources: [
        'apps/agent/src/workflows/orchestration/agent-workflow.ts',
        'apps/agent/src/workflows/orchestration/agent-langgraph.ts',
        'apps/agent/src/workflows/orchestration/read-only-graph.ts',
        'apps/agent/src/services/agent.service.ts'
    ], caveat: 'Graph execution/checkpoint only mock-backed per HTTP call; AgentLog audit PostgreSQL is durable, no Backend graph approval/purchase adapter.' };
const sanitize = (key, value) => {
    if (/secret|token|authorization|password|signature|credential/i.test(key)) return undefined;
    if (typeof value === 'bigint') return String(value);
    return value;
};
const serialize = value => JSON.stringify(value, sanitize, 2);
const persist = () => fs.writeFileSync(reportPath, serialize(evidence));
const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = server => server ? new Promise(resolve => server.close(resolve)) : Promise.resolve();
let agentServer, apiServer, base, adminToken, staffToken, admin, staff, httpRequests = 0;
const call = async (method, path, body, role = 'ADMIN') => {
    const id = 'H' + (++httpRequests), startedAt = new Date().toISOString();
    const token = role === 'ADMIN' ? adminToken : role === 'STAFF' ? staffToken : null;
    const response = await fetch(base + path, { method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000) });
    const raw = await response.text(); let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = { raw: raw.slice(0, 180) }; }
    const row = { id, method, path, role, request: body, status: response.status, response: parsed,
        startedAt, endedAt: new Date().toISOString() };
    evidence.requests.push(row);
    return row;
};
const ok = (entry, status = 200) => {
    assert.equal(entry.status, status, entry.id + ': ' + serialize(entry.response).slice(0, 900));
    return entry.response.data;
};
const scenario = async (id, fn) => {
    const first = evidence.requests.length;
    try {
        const data = await fn();
        evidence.cases.push({ id, verdict: 'BACKEND_PASS_READONLY', httpIds: evidence.requests.slice(first).map(x => x.id), data });
    } catch (error) {
        evidence.cases.push({ id, verdict: 'FAIL', httpIds: evidence.requests.slice(first).map(x => x.id),
            error: error.stack || String(error) });
        process.exitCode = 1;
    }
    persist(); console.log(id + ' ' + evidence.cases.at(-1).verdict);
};
async function fixture(tag, qty = 20, threshold = 100, expiry = '2099-01-01') {
    const i = ok(await call('POST', '/api/ingredients', {
        sku: runId + '-' + tag, name: runId + '-' + tag, baseUnit: 'g',
        costPerBaseUnit: 1, minThreshold: threshold, expiryClassification: 'PERISHABLE'
    }), 201);
    const batch = qty > 0 ? ok(await call('POST', `/api/ingredients/${i.id}/import`, {
        requestId: randomUUID(), quantity: qty, unit: 'g', unitCost: 1,
        batchCode: runId + '-' + tag + '-lot', expirationDate: expiry
    })).batch : undefined;
    return { ingredient: i, batch };
}
const snapshot = async i => ({
    ingredient: await db.ingredient.findUniqueOrThrow({ where: { id: i.id },
        select: { quantity: true, reserved: true, movementCursor: true, rowVersion: true } }),
    lots: await db.ingredientBatch.findMany({ where: { ingredientId: i.id },
        select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true } }),
    transactions: await db.inventoryTransaction.findMany({ where: { ingredientId: i.id },
        select: { id: true, type: true, quantity: true, batchId: true, movementSeq: true }, orderBy: { movementSeq: 'asc' } }),
    prCount: await db.purchaseRequest.count({ where: { items: { some: { ingredientId: i.id } } } }),
    poCount: await db.purchaseOrder.count({ where: { items: { some: { ingredientId: i.id } } } })
});
const scan = async id => {
    // Import/receipt emits an after-commit Agent scan. Let the same Agent process
    // finish its prior session instead of interpreting an ACTIVE_SCAN result as a
    // graph result or changing the shared scan concurrency guard.
    for (let attempt = 0; attempt < 45; attempt++) {
        const response = await call('POST', '/api/agent/scan-inventory', {
            scope: 'INGREDIENT', ingredientIds: [id], triggerType: 'AGENT_LANGGRAPH_AI24_READONLY'
        });
        if (!response.response?.data?.activeScanSessionId) return response;
        await new Promise(resolve => setTimeout(resolve, 160));
    }
    throw new Error('AGENT_SCAN_BUSY_AFTER_BOUNDED_RETRY');
};
async function assertGraphAudit(result, expectedStatus) {
    assert.equal(result.sessionStatus, expectedStatus);
    assert.equal(result.createdProposals?.length ?? 0, 0);
    assert.equal(result.createdPurchaseRequests?.length ?? 0, 0);
    const log = await db.agentLog.findFirst({
        where: { action: expectedStatus === 'GRAPH_READONLY_VERIFIED' ?
            'AGENT_LANGGRAPH_READONLY' : 'AGENT_LANGGRAPH_READONLY_HELD',
            input: { contains: result.scanSessionId } }, orderBy: { triggered_at: 'desc' }
    });
    assert.ok(log, 'PostgreSQL AgentLog missing');
    const output = JSON.parse(log.output);
    if (expectedStatus === 'GRAPH_READONLY_VERIFIED') {
        assert.equal(result.graph.source, 'LANGGRAPH_STATEGRAPH');
        assert.equal(result.graph.checkpointDurable, false);
        assert.equal(output.auditDurable, true);
        for (const node of ['intake', 'data_collector', 'inventory_analysis', 'conditional_route',
            'planner', 'policy_validation', 'allowlisted_tools', 'human_approval',
            'backend_execution', 'evaluation', 'audit']) {
            assert.ok(result.graph.trace.some(event => event.node === node), node + ' missing');
        }
        assert.ok(result.graph.trace.some(event => event.edge === 'backend_execution'));
        assert.deepEqual(output.trace, result.graph.trace);
    } else {
        assert.equal(output.status, 'HELD_POLICY');
        assert.equal(result.graph?.source, 'LANGGRAPH_STATEGRAPH');
        assert.equal(result.graph.checkpointDurable, false);
        assert.ok(result.graph.trace.some(event => event.node === 'inventory_analysis' && event.status === 'ANALYSIS_REJECTED'));
        assert.equal(result.graph.trace.some(event => event.node === 'backend_execution'), false);
        assert.equal(output.reason, result.graph.trace.find(event => event.code)?.code);
        assert.equal(output.approvalOrPurchaseAttempted, false);
    }
    return { logId: log.id, output };
}
async function main() {
    const dbInfo = await db.$queryRaw`SELECT current_database() AS name`;
    assert.equal(dbInfo[0].name, 'cafedb');
    admin = await db.user.findFirstOrThrow({ where: { role: 'ADMIN', isActive: true },
        select: { id: true, email: true, role: true } });
    staff = await db.user.findFirstOrThrow({ where: { role: 'STAFF', isActive: true },
        select: { id: true, email: true, role: true } });
    adminToken = jwt.sign(admin, process.env.JWT_SECRET, { expiresIn: '40m' });
    staffToken = jwt.sign(staff, process.env.JWT_SECRET, { expiresIn: '40m' });
    evidence.actors = { admin: admin.id, staff: staff.id };
    const { handleRequest } = require('../src/server.ts');
    agentServer = http.createServer((req, res) => {
        handleRequest(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    });
    const agentPort = await listen(agentServer);
    process.env.AGENT_BASE_URL = `http://127.0.0.1:${agentPort}`;
    const app = express(); app.use(express.json());
    app.set('json replacer', (_key, value) => typeof value === 'bigint' ? value.toString() : value);
    app.use('/api/agent', require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/ingredients', require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    app.use('/api/stocktakes', require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
    app.use('/api/suppliers', require('../../api/src/modules/supplier/supplier.route').supplierRoutes);
    app.use('/api/supplier-products', require('../../api/src/modules/supplier/supplier.route').supplierProductRoutes);
    app.use('/api/purchase-requests', require('../../api/src/modules/purchase/purchase.route').default);
    app.use('/api/purchase-orders', require('../../api/src/modules/purchase/purchase.route').purchaseOrderRoutes);
    app.use(require('../../api/src/common/error-handler').errorHandler);
    apiServer = http.createServer(app);
    base = `http://127.0.0.1:${await listen(apiServer)}`;
    process.env.API_INTERNAL_BASE_URL = base;
    evidence.servers = { agentPort, apiPort: Number(new URL(base).port), pid: process.pid, ownedOnly: true };

    await scenario('AI01', async () => {
        const { ingredient } = await fixture('ai01', 20, 100);
        const before = await snapshot(ingredient);
        const result = ok(await scan(ingredient.id));
        const audit = await assertGraphAudit(result, 'GRAPH_READONLY_VERIFIED');
        assert.ok(result.graph.classifications.includes('LOW_STOCK'));
        const after = await snapshot(ingredient);
        assert.deepEqual(after, before);
        return { actorId: admin.id, ingredientId: ingredient.id, threshold: 100,
            physical: 20, noPRorPO: true, after, graphId: result.graph.id, audit };
    });
    await scenario('AI05', async () => {
        const expires = new Date(Date.now() + 4 * 86400000).toISOString();
        const { ingredient } = await fixture('ai05', 20, 100, expires);
        const before = await snapshot(ingredient);
        const data = ok(await scan(ingredient.id));
        const audit = await assertGraphAudit(data, 'GRAPH_READONLY_VERIFIED');
        assert.ok(data.graph.classifications.includes('NEAR_EXPIRY_FEFO'));
        assert.deepEqual(await snapshot(ingredient), before);
        return { ingredientId: ingredient.id, expiry: expires,
            risk: 'NEAR_EXPIRY_FEFO', graphId: data.graph.id, noStockOrPRWrites: true, audit };
    });
    await scenario('AI07', async () => {
        const { ingredient, batch } = await fixture('ai07', 1000, 300);
        const opened = ok(await call('POST', '/api/stocktakes', { requestId: randomUUID(),
            ingredientIds: [ingredient.id], assignedCounterId: staff.id, note: runId }, 'STAFF'), 201);
        const get = ok(await call('GET', `/api/stocktakes/${opened.session.id}`, undefined, 'STAFF'));
        ok(await call('POST', `/api/stocktakes/${opened.session.id}/entries`, {
            requestId: randomUUID(), batchId: batch.id, expectedCursor: get.current[0].cursor,
            expectedRevision: 0, actualQty: 850, reason: runId + ' counted variance pending',
            reasonCategory: 'COUNTED' }, 'STAFF'));
        const pending = ok(await call('POST', `/api/stocktakes/${opened.session.id}/submit`,
            { requestId: randomUUID() }, 'STAFF'));
        assert.equal(pending.session.status, 'PENDING_APPROVAL');
        const before = await snapshot(ingredient);
        const response = ok(await scan(ingredient.id));
        const audit = await assertGraphAudit(response, 'GRAPH_READONLY_HELD');
        assert.equal(audit.output.reason, 'STOCKTAKE_UNCERTAIN');
        assert.deepEqual(await snapshot(ingredient), before);
        return { sessionId: opened.session.id, ingredientId: ingredient.id, status: pending.session.status,
            refusedWrites: true, reason: audit.output.reason, audit };
    });
    await scenario('AI09', async () => {
        const { ingredient } = await fixture('ai09', 20, 100);
        const supplier = ok(await call('POST', '/api/suppliers', {
            name: runId + '-supplier', email: runId.slice(0, 12) + '@example.invalid'
        }), 201).supplier;
        ok(await call('POST', '/api/supplier-products', {
            supplierId: supplier.id, productId: ingredient.id, price: 1, minOrderQuantity: 1, leadTimeDays: 1
        }), 201);
        const pr = ok(await call('POST', '/api/purchase-requests', {
            supplierId: supplier.id, notes: runId,
            items: [{ ingredientId: ingredient.id, quantity: 20, unitPrice: 1 }]
        }), 201).purchaseRequest;
        ok(await call('PATCH', `/api/purchase-requests/${pr.id}/approve`));
        const po = ok(await call('POST', '/api/purchase-orders', {
            requestId: randomUUID(), purchaseRequestId: pr.id, currency: 'VND'
        }), 201).order;
        ok(await call('POST', `/api/purchase-orders/${po.id}/confirm`, {
            requestId: randomUUID(), reason: runId + ' test admin attestation',
            evidenceReference: runId + '-AI09' }));
        const before = await snapshot(ingredient);
        const response = ok(await scan(ingredient.id));
        const audit = await assertGraphAudit(response, 'GRAPH_READONLY_HELD');
        assert.equal(audit.output.reason, 'INBOUND_UNVERIFIED');
        assert.deepEqual(await snapshot(ingredient), before);
        assert.equal((await db.purchaseOrder.findUnique({ where: { id: po.id } })).status, 'CONFIRMED');
        return { ingredientId: ingredient.id, purchaseRequestId: pr.id, purchaseOrderId: po.id,
            confirmationEvidence: 'ADMIN_TEST_ATTESTATION_NOT_SUPPLIER_VERIFIED', noDuplicate: true,
            reason: audit.output.reason, audit };
    });
    await scenario('AI22', async () => {
        const unauthorized = await call('POST', '/api/agent/purchase-proposals/unknown-id/approve', {
            version: 1, contentHash: '0'.repeat(64)
        }, 'STAFF');
        assert.equal(unauthorized.status, 403);
        const anonymous = await call('POST', '/api/agent/purchase-proposals/unknown-id/approve', {
            version: 1, contentHash: '0'.repeat(64)
        }, 'NONE');
        assert.equal(anonymous.status, 401);
        return { deniedStaff: 403, deniedAnonymous: 401,
            graphRegistryUnauthenticatedHTTP: 'NOT_AVAILABLE; Graph registry mock test only' };
    });
}
main().catch(error => { evidence.fatal = error.stack || String(error); process.exitCode = 1; console.error(error.stack || error); })
    .finally(async () => {
        await close(apiServer); await close(agentServer); await db.$disconnect();
        evidence.completedAt = new Date().toISOString();
        evidence.summary = { tested: evidence.cases.length,
            passed: evidence.cases.filter(c => c.verdict === 'BACKEND_PASS_READONLY').length,
            failed: evidence.cases.filter(c => c.verdict === 'FAIL').length,
            httpCount: evidence.requests.length };
        persist(); console.log(serialize({ reportPath, summary: evidence.summary,
            cases: evidence.cases.map(x => ({ id: x.id, verdict: x.verdict, error: x.error?.slice(0, 260) })) }));
    });
