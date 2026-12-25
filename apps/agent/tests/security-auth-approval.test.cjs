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

test('SEC-02/07 internal token cannot impersonate ADMIN; PR approval enforces verified ADMIN identity', async () => {
    proposalCalls.length = 0;
    for (const suffix of ['approve', 'reject']) {
        const result = await webRequest(`/api/agent/purchase-proposals/p/${suffix}`, {
            internalToken: internalSecret, body: { ...reference, reason: 'Rejected' },
        });
        assert.equal(result.status, 401);
    }
    assert.equal(proposalCalls.length, 0);

    purchaseCalls.length = 0;
    for (const [token, status] of [[undefined, 401], [sign('customer'), 403],
        [sign('staff', 'ADMIN'), 403], [sign('disabled'), 403], [sign('missing'), 401]]) {
        assert.equal((await webRequest('/api/purchase-requests/pr/approve', { method: 'PATCH', token })).status, status);
    }
    assert.equal(purchaseCalls.length, 0);

    const result = await webRequest('/api/purchase-requests/pr/approve', {
        method: 'PATCH', token: sign('admin', 'CUSTOMER'), body: { userId: 'staff', role: 'STAFF' },
    });
    assert.equal(result.status, 200, await result.text());
    assert.deepEqual(purchaseCalls.map(call => [call.name, call.actorId]), [['approvePurchaseRequest', 'admin']]);
});

test('SEC-08 stocktake routes deny staff even with forged ADMIN JWT and validate requestId/actor', async () => {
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

    const rejectedInput = await webRequest('/api/stocktakes/st/approve', {
        token: sign('admin'), body: { requestId: 'invalid' },
    });
    assert.equal(rejectedInput.status, 400);
    assert.equal(stocktakeCalls.length, 0);
    const requestId = randomUUID();
    const valid = await webRequest('/api/stocktakes/st/approve', {
        token: sign('admin', 'CUSTOMER'), body: { requestId, actorId: 'staff' },
    });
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

test('SEC-09 purchase execute enforces approval, idempotent replay, key conflict and receipt integrity', async () => {
    const noApproval = createSyntheticProposalDb();
    noApproval.revisions.get('proposal').approvedById = null;
    noApproval.revisions.get('proposal').approvedAt = null;
    await assert.rejects(noApproval.service.execute('proposal', { ...noApproval.reference, idempotencyKey: 'key-1' }),
        error => error.statusCode === 403 && error.message === 'APPROVAL_REQUIRED');
    assert.equal(noApproval.writes.purchase, 0);
    assert.equal(noApproval.writes.receipt, 0);

    const replayDb = createSyntheticProposalDb();
    const replayInput = { ...replayDb.reference, idempotencyKey: 'same-command' };
    const first = await replayDb.service.execute('proposal', replayInput);
    const replay = await replayDb.service.execute('proposal', replayInput);
    assert.equal(first.purchaseRequest.id, replay.purchaseRequest.id);
    assert.equal(replayDb.writes.purchase, 1);
    assert.equal(replayDb.writes.receipt, 1);
    assert.equal(replayDb.receipts.size, 1);

    const conflictDb = createSyntheticProposalDb();
    await conflictDb.service.execute('proposal', { ...conflictDb.reference, idempotencyKey: 'collision' });
    conflictDb.addProposal('different-proposal');
    await assert.rejects(conflictDb.service.execute('different-proposal', { ...conflictDb.reference, idempotencyKey: 'collision' }),
        error => error.statusCode === 409 && error.message === 'IDEMPOTENCY_CONFLICT');
    assert.equal(conflictDb.writes.purchase, 1);
    assert.equal(conflictDb.writes.receipt, 1);

    const integrityDb = createSyntheticProposalDb();
    const lostInput = { ...integrityDb.reference, idempotencyKey: 'lost-receipt-replay' };
    await integrityDb.service.execute('proposal', lostInput);
    integrityDb.requests.delete('proposal');
    await assert.rejects(integrityDb.service.execute('proposal', lostInput),
        error => error.statusCode === 409 && error.message === 'RECEIPT_INTEGRITY');
    assert.equal(integrityDb.writes.purchase, 1);
    assert.equal(integrityDb.writes.receipt, 1);
});

test('SEC-11 approval uses authenticated ADMIN and rejects stale version, demoted approver and tampered snapshot', async () => {
    proposalCalls.length = 0;
    const result = await webRequest('/api/agent/purchase-proposals/p/approve', {
        token: sign('admin', 'STAFF'), body: { ...reference, userId: 'staff' },
    });
    assert.equal(result.status, 200);
    assert.deepEqual(proposalCalls.map(x => [x.name, x.args[1]]), [['approve', 'admin']]);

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

    const t = createSyntheticProposalDb();
    t.revisions.get('proposal').snapshot.notes = 'tampered content';
    await assert.rejects(t.service.execute('proposal', { ...t.reference, idempotencyKey: 'tampered' }),
        error => error.statusCode === 409 && error.message === 'SNAPSHOT_INTEGRITY');
    assert.equal(t.writes.purchase, 0);
    assert.equal(t.writes.receipt, 0);
});
