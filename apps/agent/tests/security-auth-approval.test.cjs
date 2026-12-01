// SEC-01/02/07/08/09/10/11: focused synthetic security contracts.
// Real middleware/routes/services are exercised with an isolated in-memory store;
// no PostgreSQL connection, network listener, or supplier side effect is used.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const jwt = require('jsonwebtoken');
const express = require('express');
const { Prisma: ActualPrisma } = require('@prisma/client');
const { request } = require('../../api/tests/in-process-http.cjs');

const jwtSecret = randomBytes(32).toString('base64url');
const internalSecret = randomBytes(32).toString('base64url');
process.env.AGENT_INTERNAL_TOKEN = internalSecret;
const users = {
    admin: { id: 'admin', email: 'admin@example.test', role: 'ADMIN', isActive: true },
    otherAdmin: { id: 'otherAdmin', email: 'other@example.test', role: 'ADMIN', isActive: true },
    staff: { id: 'staff', email: 'staff@example.test', role: 'STAFF', isActive: true },
    customer: { id: 'customer', email: 'customer@example.test', role: 'CUSTOMER', isActive: true },
    disabled: { id: 'disabled', email: 'disabled@example.test', role: 'ADMIN', isActive: false },
};

const realLoad = Module._load;
const rawPrisma = {
    ...ActualPrisma,
    TransactionIsolationLevel: { Serializable: 'Serializable' },
};
const dbModule = {
    prisma: { user: { findUnique: async ({ where }) => users[where.id] ?? null } },
    Prisma: rawPrisma,
    UserRole: { ADMIN: 'ADMIN', STAFF: 'STAFF', CUSTOMER: 'CUSTOMER' },
    PurchaseRequestStatus: { PENDING: 'PENDING', APPROVED: 'APPROVED', SENT: 'SENT', RECEIVED: 'RECEIVED' },
    StockCountStatus: { DRAFT: 'DRAFT', PENDING_APPROVAL: 'PENDING_APPROVAL', NEEDS_INVESTIGATION: 'NEEDS_INVESTIGATION', COMPLETED: 'COMPLETED', REJECTED: 'REJECTED' },
};
const stocktakeCalls = [];
const stocktakeStub = Object.fromEntries(['create', 'get', 'save', 'submit', 'approve', 'reject', 'reopen']
    .map(name => [name, async (...args) => { stocktakeCalls.push({ name, args }); return { action: name }; }]));
const purchaseCalls = [];
const purchaseControllers = Object.fromEntries([
    'listPurchaseRequests', 'findPurchaseRequest', 'storePurchaseRequest', 'approvePurchaseRequest',
    'rejectPurchaseRequest', 'markPurchaseRequestSent', 'receivePurchaseRequest',
    'markPurchaseRequestPaid', 'completePurchaseRequest', 'removePurchaseRequest',
].map(name => [name, async (req, res) => {
    purchaseCalls.push({ name, actorId: req.user?.id, body: req.body });
    res.status(200).json({ ok: true, action: name, actorId: req.user?.id });
}]));
const emailControllers = Object.fromEntries(['getEmailPreview', 'sendEmail', 'retryEmail']
    .map(name => [name, async (_req, res) => { res.status(200).json({ ok: true }); }]));
const noopOrderService = new Proxy({}, { get: () => async () => ({}) });

Module._extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }
).outputText, filename);
Module._load = function patchedLoad(name, parent, isMain) {
    const parentFile = parent?.filename ?? '';
    if (name === '@cafe-project/database') return dbModule;
    if (name === './auth.service' && parentFile.endsWith('auth.middleware.ts')) {
        return {
            verifyAuthToken: token => verifySignedToken(token, jwtSecret),
            getCurrentUser: async id => {
                const user = users[id];
                if (!user) throw new HttpError(401, 'Unknown user');
                if (!user.isActive) throw new HttpError(403, 'Disabled user');
                return user;
            },
        };
    }
    if (parentFile.endsWith('stocktake.route.ts') && name === './stocktake.service')
        return { stocktakeService: stocktakeStub };
    if (parentFile.endsWith('purchase.route.ts')) {
        if (name === './purchase.controller') return purchaseControllers;
        if (name === '../email/email.controller') return emailControllers;
        if (name === './purchase-order.service') return { purchaseOrderService: noopOrderService };
    }
    if (parentFile.endsWith('server.ts') && name === './services/agent.service') {
        return { agentService: agentServerStub };
    }
    if (name === 'dotenv') return { config() {} };
    return realLoad.call(this, name, parent, isMain);
};
const agentCalls = [];
const agentServerStub = Object.fromEntries([
    'scanInventory', 'logs', 'recommendReorder', 'getRecommendations',
    'createPurchaseRequestFromRecommendation', 'createLog',
].map(name => [name, async (...args) => {
    agentCalls.push({ name, args });
    if (name === 'recommendReorder') throw new Error(`PRIVATE: ${internalSecret} and admin@example.test`);
    return { ok: true };
}]));

const { HttpError } = require('../../api/src/common/http-error.ts');
const { verifySignedToken } = require('../../api/src/modules/auth/auth.tokens.ts');
const { createAuthMiddleware } = require('../../api/src/modules/auth/auth.middleware.ts');
const { createPurchaseProposalRouter, requireProposalService } =
    require('../../api/src/modules/agent/purchase-proposal.route.ts');
const { PurchaseProposalService } = require('../../api/src/modules/agent/purchase-proposal.service.ts');
const { stocktakeRoutes } = require('../../api/src/modules/inventory/stocktake.route.ts');
const { stocktakeService: realStocktakeService } = require('../../api/src/modules/inventory/stocktake.service.ts');
const purchaseRoutes = require('../../api/src/modules/purchase/purchase.route.ts').default;
const { handleRequest } = require('../src/server.ts');

const proposalCalls = [];
const proposalRouteService = Object.fromEntries(['create', 'get', 'revise', 'approve', 'reject', 'execute']
    .map(name => [name, async (...args) => { proposalCalls.push({ name, args }); return { action: name }; }]));
const app = express();
app.use(express.json());
app.use('/api/agent', createPurchaseProposalRouter(proposalRouteService));
app.use('/api/stocktakes', stocktakeRoutes);
app.use('/api/purchase-requests', purchaseRoutes);
app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
const sign = (id, role = 'ADMIN', options = {}) => jwt.sign(
    { id, email: 'claim@example.test', role }, jwtSecret, { expiresIn: '1h', ...options });
const webRequest = (route, { method = 'POST', token, internalToken, body = {} } = {}) => request(app, route, {
    method,
    headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(internalToken ? { 'x-agent-internal-token': internalToken } : {}),
    },
    body: method === 'GET' ? undefined : JSON.stringify(body),
});
const reference = { version: 1, contentHash: 'a'.repeat(64) };

test('SEC-01 JWT rejects tampered, expired and incomplete signed identities', () => {
    assert.equal(verifySignedToken(sign('admin'), jwtSecret).id, 'admin');
    for (const token of [
        `${sign('admin').slice(0, -1)}X`,
        jwt.sign({ id: 'admin', role: 'ADMIN', email: 'a@b.test' }, 'different-secret'),
        jwt.sign({ id: 'admin', role: 'ADMIN', email: 'a@b.test' }, jwtSecret, { expiresIn: -1 }),
        jwt.sign({ id: 'admin', email: 'a@b.test' }, jwtSecret),
    ]) assert.throws(() => verifySignedToken(token, jwtSecret), error => error.statusCode === 401);
});

test('SEC-01 middleware takes role from current user and fails closed when lookup unavailable', async () => {
    const auth = createAuthMiddleware({
        verifyAuthToken: token => verifySignedToken(token, jwtSecret),
        getCurrentUser: async id => {
            if (id === 'offline') throw new Error('db unavailable');
            if (id === 'disabled') throw new HttpError(403, 'Disabled');
            return users[id] ?? Promise.reject(new HttpError(401, 'Unknown'));
        },
    });
    const dispatch = async token => {
        const req = { headers: { authorization: token ? `Bearer ${token}` : undefined }, user: { role: 'ADMIN' } };
        let status = null, nextCount = 0;
        const res = { type: () => res, status: code => { status = code; return res; }, json: () => res };
        await auth(req, res, () => nextCount++);
        return { req, status, nextCount };
    };
    const drift = await dispatch(sign('staff', 'ADMIN'));
    assert.equal(drift.nextCount, 1);
    assert.equal(drift.req.user.role, 'STAFF');
    for (const [token, expected] of [[undefined, 401], [sign('disabled'), 403], [sign('offline'), 503]]) {
        const observed = await dispatch(token);
        assert.equal(observed.status, expected);
        assert.equal(observed.nextCount, 0);
        assert.equal(observed.req.user, undefined);
    }
});

test('SEC-02 service secret rejects missing, weak and incorrect credentials', () => {
    let allowed = 0;
    const gate = headers => {
        let rejected;
        requireProposalService({ headers }, {}, error => { if (error) rejected = error; else allowed++; });
        return rejected;
    };
    assert.equal(gate({ 'x-agent-internal-token': internalSecret }), undefined);
    for (const h of [{}, { 'x-agent-internal-token': 'wrong' },
        { 'x-agent-internal-token': [internalSecret] }])
        assert.equal(gate(h).statusCode, 403);
    const saved = process.env.AGENT_INTERNAL_TOKEN;
    process.env.AGENT_INTERNAL_TOKEN = 'weak';
    try { assert.equal(gate({ 'x-agent-internal-token': 'weak' }).statusCode, 503); }
    finally { process.env.AGENT_INTERNAL_TOKEN = saved; }
    assert.equal(allowed, 1);
});

test('SEC-02 internal token cannot impersonate an ADMIN to approve or reject', async () => {
    proposalCalls.length = 0;
    for (const suffix of ['approve', 'reject']) {
        const result = await webRequest(`/api/agent/purchase-proposals/p/${suffix}`, {
            internalToken: internalSecret, body: { ...reference, reason: 'Rejected' },
        });
        assert.equal(result.status, 401);
    }
    assert.equal(proposalCalls.length, 0);
});

test('SEC-07 purchase request approval rejects anonymous, customer, staff and disabled principals', async () => {
    purchaseCalls.length = 0;
    for (const [token, status] of [[undefined, 401], [sign('customer'), 403],
        [sign('staff', 'ADMIN'), 403], [sign('disabled'), 403], [sign('missing'), 401]]) {
        assert.equal((await webRequest('/api/purchase-requests/pr/approve', { method: 'PATCH', token })).status, status);
    }
    assert.equal(purchaseCalls.length, 0);
});

test('SEC-07 PR approval uses verified ADMIN identity even when body forges an actor', async () => {
    purchaseCalls.length = 0;
    const result = await webRequest('/api/purchase-requests/pr/approve', {
        method: 'PATCH', token: sign('admin', 'CUSTOMER'), body: { userId: 'staff', role: 'STAFF' },
    });
    assert.equal(result.status, 200, await result.text());
    assert.deepEqual(purchaseCalls.map(call => [call.name, call.actorId]), [['approvePurchaseRequest', 'admin']]);
});

test('SEC-08 stocktake approval and rejection deny staff even when JWT claims ADMIN', async () => {
    stocktakeCalls.length = 0;
    for (const suffix of ['approve', 'reject', 'reopen']) {
        for (const [token, expected] of [[undefined, 401], [sign('staff', 'ADMIN'), 403], [sign('disabled'), 403]]) {
            const result = await webRequest(`/api/stocktakes/st/${suffix}`, {
                token, body: { requestId: randomUUID(), reason: 'Audit refusal' },
            });
            assert.equal(result.status, expected);
        }
    }
    assert.equal(stocktakeCalls.length, 0);
});

test('SEC-08 stocktake approvals preserve authenticated actor and validate request ID', async () => {
    stocktakeCalls.length = 0;
    const rejectedInput = await webRequest('/api/stocktakes/st/approve', {
        token: sign('admin'), body: { requestId: 'invalid' },
    });
    assert.equal(rejectedInput.status, 400);
    assert.equal(stocktakeCalls.length, 0);
    const requestId = randomUUID();
    const valid = await webRequest('/api/stocktakes/st/approve', {
        token: sign('admin', 'CUSTOMER'), body: { requestId, actorId: 'staff' },
    });
    // Strict input validation rejects identity injection prior to service invocation.
    assert.equal(valid.status, 400);
    const accepted = await webRequest('/api/stocktakes/st/approve', {
        token: sign('admin'), body: { requestId },
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(stocktakeCalls.map(x => [x.name, x.args[2].id]), [['approve', 'admin']]);
});

test('SEC-08 direct stocktake service denies staff and self-approval before inventory adjustment', async () => {
    const previous = dbModule.prisma.$transaction;
    let businessWrites = 0, attemptedTransactions = 0;
    const session = { id: 'stocktake', kind: 'STOCKTAKE', scope: [],
        status: 'PENDING_APPROVAL', assignedCounterId: 'admin', createdById: 'admin' };
    const tx = {
        stockCount: {
            findFirst: async () => session,
            findUnique: async () => session,
            update: async () => { businessWrites++; },
        },
        $queryRaw: async () => [{ id: 'locked' }],
        stocktakeRequest: {
            findUnique: async () => null,
            create: async () => ({ requestId: 'synthetic' }),
        },
        inventoryTransaction: { create: async () => { businessWrites++; } },
    };
    dbModule.prisma.$transaction = async fn => { attemptedTransactions++; return fn(tx); };
    try {
        await assert.rejects(realStocktakeService.approve('stocktake', { requestId: randomUUID() },
            { id: 'staff', role: 'STAFF' }), error => error.statusCode === 403);
        assert.equal(attemptedTransactions, 0);
        await assert.rejects(realStocktakeService.approve('stocktake', { requestId: randomUUID() },
            { id: 'admin', role: 'ADMIN' }), error => error.statusCode === 403 && /không được tự phê duyệt/.test(error.message));
        assert.equal(attemptedTransactions, 1);
        assert.equal(businessWrites, 0);
    } finally { dbModule.prisma.$transaction = previous; }
});

function createSyntheticProposalDb() {
    const snapshot = {
        supplierId: 'supplier', ingredientId: 'ingredient', quantity: 2,
        unit: 'pack', baseUnit: 'ml', unitsPerPack: '1000', unitPrice: '10.00',
        notes: 'approved purchase', emailContent: null,
    };
    const hash = createHash('sha256').update(JSON.stringify(snapshot, Object.keys(snapshot).sort())).digest('hex');
    const revisions = new Map();
    const proposals = new Map();
    const receipts = new Map();
    const requests = new Map();
    const writes = { purchase: 0, receipt: 0, approval: 0, transaction: 0, audit: 0 };
    const addProposal = (id, approver = 'admin') => {
        proposals.set(id, { id, currentVersion: 1 });
        revisions.set(id, {
            proposalId: id, version: 1, snapshot: { ...snapshot }, contentHash: hash,
            approvedById: approver, approvedAt: approver ? new Date('2025-01-02') : null,
            rejectedById: null, rejectedAt: null, rejectionReason: null,
            createdAt: new Date('2025-01-01'),
        });
    };
    addProposal('proposal');
    const tx = {
        $queryRaw: async () => [{ id: 'locked' }],
        user: { findUnique: async ({ where }) => users[where.id] ?? null },
        agentPurchaseProposal: { findUnique: async ({ where }) => proposals.get(where.id) ?? null },
        agentPurchaseProposalVersion: {
            findUnique: async ({ where }) => revisions.get(where.proposalId_version.proposalId) ?? null,
            update: async ({ where, data }) => {
                writes.approval++;
                const r = revisions.get(where.proposalId_version.proposalId);
                Object.assign(r, data);
                return r;
            },
        },
        agentPurchaseCommandReceipt: {
            findUnique: async ({ where }) => receipts.get(where.key) ?? null,
            create: async ({ data }) => { writes.receipt++; receipts.set(data.key, { ...data }); return data; },
        },
        purchaseRequest: {
            findUnique: async ({ where }) => requests.get(where.agentProposalId_agentProposalVersion.agentProposalId) ?? null,
            create: async ({ data }) => {
                writes.purchase++;
                const record = { ...data, id: `request-${writes.purchase}`,
                    items: [{ ...data.items.create }], totalAmount: data.totalAmount };
                requests.set(data.agentProposalId, record);
                return record;
            },
        },
        supplier: { findUnique: async () => ({ status: 'ACTIVE', deletedAt: null }) },
        ingredient: { findUnique: async () => ({
            id: 'ingredient', baseUnit: 'ml', isActive: true, deletedAt: null, updatedAt: new Date('2020-01-01'),
            rowVersion: 1, movementCursor: 0n,
            quantity: new ActualPrisma.Decimal(1000), reserved: new ActualPrisma.Decimal(0),
            minThreshold: new ActualPrisma.Decimal(2000),
            batches: [{ quantityRemaining: new ActualPrisma.Decimal(1000),
                qualityStatus: 'AVAILABLE', expirationDate: null }],
        }) },
        supplierIngredient: { findUnique: async () => ({
            conversionTargetUnit: 'ml', purchaseUnit: 'pack', conversionQuantity: new ActualPrisma.Decimal(1000),
            minOrderQuantity: 1, pricePerBaseUnit: new ActualPrisma.Decimal('0.01'),
        }) },
        ingredientBatch: { findFirst: async () => null },
        stockCount: { findFirst: async () => null },
        purchaseOrderItem: { findFirst: async () => null, findMany: async () => [] },
        purchaseRequestItem: { findFirst: async ({ where }) => {
            const match = [...requests.values()].find(request =>
                where.request.status.in.includes(request.status) &&
                request.items.some(item => item.ingredientId === where.ingredientId));
            return match ? { requestId: match.id } : null;
        } },
        agentLog: { create: async ({ data }) => { writes.audit++; return data; } },
    };
    const db = { $transaction: async fn => { writes.transaction++; return fn(tx); } };
    return { service: new PurchaseProposalService(db), db, writes, revisions, receipts, requests, addProposal,
        reference: { version: 1, contentHash: hash } };
}

test('SEC-09 purchase execute fails with no approval and performs zero purchasing writes', async () => {
    const s = createSyntheticProposalDb();
    s.revisions.get('proposal').approvedById = null;
    s.revisions.get('proposal').approvedAt = null;
    await assert.rejects(s.service.execute('proposal', { ...s.reference, idempotencyKey: 'key-1' }),
        error => error.statusCode === 403 && error.message === 'APPROVAL_REQUIRED');
    assert.equal(s.writes.purchase, 0);
    assert.equal(s.writes.receipt, 0);
});

test('SEC-09 approved execute is idempotent on replay and records one authoritative receipt', async () => {
    const s = createSyntheticProposalDb();
    const input = { ...s.reference, idempotencyKey: 'same-command' };
    const first = await s.service.execute('proposal', input);
    const replay = await s.service.execute('proposal', input);
    assert.equal(first.purchaseRequest.id, replay.purchaseRequest.id);
    assert.equal(s.writes.purchase, 1);
    assert.equal(s.writes.receipt, 1);
    assert.equal(s.receipts.size, 1);
});

test('SEC-09 conflicting key reuse across proposals fails without extra purchase writes', async () => {
    const s = createSyntheticProposalDb();
    await s.service.execute('proposal', { ...s.reference, idempotencyKey: 'collision' });
    s.addProposal('different-proposal');
    await assert.rejects(s.service.execute('different-proposal', { ...s.reference, idempotencyKey: 'collision' }),
        error => error.statusCode === 409 && error.message === 'IDEMPOTENCY_CONFLICT');
    assert.equal(s.writes.purchase, 1);
    assert.equal(s.writes.receipt, 1);
});

test('SEC-09 replay receipt with missing purchase record fails integrity check', async () => {
    const s = createSyntheticProposalDb();
    const input = { ...s.reference, idempotencyKey: 'lost-receipt-replay' };
    await s.service.execute('proposal', input);
    s.requests.delete('proposal');
    await assert.rejects(s.service.execute('proposal', input),
        error => error.statusCode === 409 && error.message === 'RECEIPT_INTEGRITY');
    assert.equal(s.writes.purchase, 1);
    assert.equal(s.writes.receipt, 1);
});

test('SEC-10 internal Agent errors redact credential and sensitive principal data', async () => {
    const { EventEmitter } = require('node:events');
    const dispatch = async (headers, body) => {
        const req = new EventEmitter();
        Object.assign(req, { method: 'POST', url: '/internal/agent/recommend-reorder', headers });
        let output;
        const res = { writeHead(status) { this.status = status; }, end(text) { output = { status: this.status, text }; } };
        const running = handleRequest(req, res);
        setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
        await running;
        return output;
    };
    agentCalls.length = 0;
    const blocked = await dispatch({ 'x-agent-internal-token': 'wrong', 'x-agent-user-id': 'admin' }, {});
    assert.equal(blocked.status, 401);
    assert.equal(agentCalls.length, 0);
    const errored = await dispatch({ 'x-agent-internal-token': internalSecret, 'x-agent-user-id': 'admin' },
        { input: { email: 'admin@example.test' } });
    assert.equal(errored.status, 500);
    assert.equal(agentCalls.length, 1);
    assert.ok(!errored.text.includes(internalSecret));
    assert.ok(!errored.text.includes('admin@example.test'));
    assert.equal(JSON.parse(errored.text).message, 'Agent service error.');
});

test('SEC-10 unauthorized Agent principal is rejected before request body parsing', async () => {
    const { EventEmitter } = require('node:events');
    agentCalls.length = 0;
    const req = new EventEmitter();
    Object.assign(req, { method: 'POST', url: '/internal/agent/scan-inventory', headers: {
        'x-agent-internal-token': internalSecret, 'x-agent-user-id': 'staff',
    } });
    let response;
    const res = { writeHead(status) { this.status = status; }, end(data) { response = { status: this.status, data }; } };
    await handleRequest(req, res);
    assert.equal(response.status, 403);
    assert.equal(agentCalls.length, 0);
});

test('SEC-11 approval route uses authenticated ADMIN and never JSON userId', async () => {
    proposalCalls.length = 0;
    const result = await webRequest('/api/agent/purchase-proposals/p/approve', {
        token: sign('admin', 'STAFF'), body: { ...reference, userId: 'staff' },
    });
    assert.equal(result.status, 200);
    assert.deepEqual(proposalCalls.map(x => [x.name, x.args[1]]), [['approve', 'admin']]);
});

test('SEC-11 stale approval reference and demoted approver cannot authorize purchase', async () => {
    const s = createSyntheticProposalDb();
    await assert.rejects(s.service.execute('proposal', { version: 2, contentHash: s.reference.contentHash,
        idempotencyKey: 'stale' }), error => error.statusCode === 409 && error.message === 'STALE_PROPOSAL');
    s.revisions.get('proposal').approvedById = 'staff';
    await assert.rejects(s.service.execute('proposal', { ...s.reference, idempotencyKey: 'revoked' }),
        error => error.statusCode === 403 && error.message === 'ADMIN_REQUIRED');
    await assert.rejects(s.service.approve('proposal', 'staff', s.reference),
        error => error.statusCode === 403 && error.message === 'ADMIN_REQUIRED');
    assert.equal(s.writes.purchase, 0);
    assert.equal(s.writes.receipt, 0);
    assert.equal(s.writes.approval, 0);
});

test('SEC-11 tampered persisted approved snapshot fails integrity before purchasing', async () => {
    const s = createSyntheticProposalDb();
    s.revisions.get('proposal').snapshot.notes = 'tampered content';
    await assert.rejects(s.service.execute('proposal', { ...s.reference, idempotencyKey: 'tampered' }),
        error => error.statusCode === 409 && error.message === 'SNAPSHOT_INTEGRITY');
    assert.equal(s.writes.purchase, 0);
    assert.equal(s.writes.receipt, 0);
});
