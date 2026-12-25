const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { PassThrough } = require('node:stream');
const Module = require('node:module');
const { after, before, mock, test } = require('node:test');

require('ts-node').register({ project: require.resolve('../tsconfig.json'), transpileOnly: true });
const express = require('express');

const roles = { STAFF: 'STAFF', ADMIN: 'ADMIN', CUSTOMER: 'CUSTOMER' };
const receipt = {
    id: 'foreign-receipt-id',
    receivedBy: 'foreign-operator-id',
    supplierInvoiceNo: 'foreign-invoice',
    note: 'foreign-receipt-note',
    idempotencyKey: 'foreign-receipt-key',
    requestHash: 'foreign-receipt-hash'
};
const purchaseRequest = {
    id: 'purchase',
    requestNumber: 'PR-1',
    status: 'SENT',
    emailSentAt: new Date('2026-11-01T00:00:00.000Z'),
    supplierId: 'supplier',
    supplier: { id: 'supplier', name: 'Supplier', status: 'ACTIVE', email: 'private-email',
        products: [], ingredients: [] },
    notes: 'private-request-note',
    emailContent: 'private-email-content',
    paymentNote: 'private-payment-note',
    receipts: [receipt],
    items: [{ id: 'purchase-item', productId: 'product', product: { name: 'Coffee' },
        inventory: { unit: 'bag' }, quantity: 5, quantityReceived: 1, notes: 'private-item-note' }]
};
const session = { id: 'private-session-id', createdById: 'owner-id', assignedCounterId: 'counter-id',
    scope: [], status: 'PENDING_APPROVAL', note: 'private-session-note' };
const selfApproval = { ...session, id: 'private-self-approval-id', assignedCounterId: 'admin-counter-id' };
const sessions = new Map([session, selfApproval].map(row => [row.id, row]));
const receiveInput = {
    items: [{ purchaseRequestItemId: 'purchase-item', receivedQuantity: 1, batches: [{ quantity: 1 }] }] };
const logs = [];
let storedReceipt;
let receiveCount = 0;
let inTransaction = false;
let app;
let originalAuditSetting;
let originalDataProvider;

const prisma = {
    goodsReceipt: { findUnique: async ({ where }) =>
        storedReceipt?.idempotencyKey === where.idempotencyKey ? storedReceipt : null },
    inventory: { findUnique: async ({ where }) => where?.productId === 'product' ? {
        id: 'inv-product', productId: 'product', quantity: 10, reservedStock: 0, minThreshold: 5,
        product: { id: 'product', requiresRecipe: false, isActive: true, deletedAt: null, pendingDeleteUntil: null },
        batches: [{ id: 'batch-1', quantity: 10, expirationDate: new Date('2099-01-01T00:00:00.000Z') }]
    } : null },
    purchaseRequestItem: { findMany: async () => [] },
    purchaseOrderItem: { findMany: async () => [] },
    agentLog: { create: async ({ data }) => {
        assert.equal(inTransaction, false);
        logs.push(data);
    } },
    $transaction: async callback => {
        inTransaction = true;
        try {
            return await callback({
                stockCount: {
                    findFirst: async ({ where }) => sessions.get(where.id) ?? null,
                    findUnique: async ({ where }) => sessions.get(where.id) ?? null
                },
                stocktakeEntry: { findMany: async () => [] },
                ingredient: { findMany: async () => [] },
                stocktakeRequest: { findUnique: async () => null, create: async () => {} },
                $queryRaw: async () => []
            });
        } finally {
            inTransaction = false;
        }
    }
};

const { Prisma: RealPrisma } = require('@prisma/client');
const originalLoad = Module._load;
const load = mock.method(Module, '_load', function (name, parent, isMain) {
    switch (name) {
        case '@cafe-project/database':
            return {
                loadVerifiedReconciliationProposals: async () => new Map(),
                packagedStockBalance: inv => ({ valid: true, eligible: inv.quantity, available: inv.quantity - inv.reservedStock }),
                prisma, UserRole: roles, PurchaseRequestStatus: { SENT: 'SENT', RECEIVED: 'RECEIVED' },
                ToppingType: { ADD: 'ADD', REMOVE: 'REMOVE', SUBSTITUTE: 'SUBSTITUTE' },
                StockCountStatus: { DRAFT: 'DRAFT', PENDING_APPROVAL: 'PENDING_APPROVAL',
                    NEEDS_INVESTIGATION: 'NEEDS_INVESTIGATION' },
                Prisma: { Decimal: RealPrisma.Decimal, TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } }
            };
        case './auth.service':
            return {
                verifyAuthToken: token => ({ id: token, role: 'ADMIN' }),
                getCurrentUser: async id => ({ id, role: id.startsWith('admin-') ? 'ADMIN' :
                    id === 'customer-id' ? 'CUSTOMER' : 'STAFF' })
            };
        case './purchase.repository':
            return {
                ACTIVE_PURCHASE_REQUEST_STATUSES: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'],
                purchaseRepository: {
                findMany: async () => [purchaseRequest],
                findById: async () => storedReceipt
                    ? { ...purchaseRequest, receipts: [receipt, storedReceipt] } : purchaseRequest,
                receive: async (request, input, actorId) => {
                    receiveCount++;
                    storedReceipt = {
                        id: 'own-receipt-id', purchaseRequestId: request.id, receivedBy: actorId,
                        idempotencyKey: input.idempotencyKey,
                        requestHash: createHash('sha256').update(JSON.stringify({
                            purchaseOrderId: null, supplierInvoiceNo: null, note: null, items: input.items
                        })).digest('hex')
                    };
                    return { ...request, receipts: [...request.receipts, storedReceipt] };
                }
            } };
        case '../system-setting/system-setting.service':
            return { getOptionalSettingValue: async () => null };
        case '../agent/agent.client':
            return { scanInventoryViaAgentService: async () => {} };
        case '../email/email.controller':
            return { getEmailPreview() {}, sendEmail() {}, retryEmail() {} };
        case './purchase-order.service':
        case './purchase-need.guard':
            return {};
        default:
            return originalLoad.call(this, name, parent, isMain);
    }
});

before(() => {
    originalAuditSetting = process.env.SECURITY_DENIAL_AUDIT_ENABLED;
    originalDataProvider = process.env.DATA_PROVIDER;
    process.env.SECURITY_DENIAL_AUDIT_ENABLED = 'YES';
    delete process.env.DATA_PROVIDER;

    app = express();
    app.use(express.json());
    app.use('/api/purchase-requests', require('../src/modules/purchase/purchase.route').default);
    app.use('/api/stocktakes', require('../src/modules/inventory/stocktake.route').stocktakeRoutes);
    app.use(require('../src/common/error-handler').errorHandler);
});

after(() => {
    load.mock.restore();
    for (const [key, original] of [['SECURITY_DENIAL_AUDIT_ENABLED', originalAuditSetting],
        ['DATA_PROVIDER', originalDataProvider]]) {
        if (original === undefined) delete process.env[key];
        else process.env[key] = original;
    }
});

function request(path, actor, { method = 'GET', body } = {}) {
    const req = new IncomingMessage(new PassThrough());
    req.method = method;
    req.url = '/api' + path;
    req.headers = { authorization: `Bearer ${actor}`, 'x-actor-id': 'spoofed-actor' };
    if (body) {
        const payload = Buffer.from(JSON.stringify(body));
        req.headers['content-type'] = 'application/json';
        req.headers['content-length'] = String(payload.length);
        req.push(payload);
    }
    req.push(null);

    const res = new ServerResponse(req);
    return new Promise((resolve, reject) => {
        res.end = chunk => {
            try {
                resolve({ status: res.statusCode, body: JSON.parse(chunk) });
            } catch (error) {
                reject(error);
            }
        };
        app(req, res);
    });
}

function assertStaffProjection(projected) {
    assert.equal(projected.id, purchaseRequest.id);
    assert.equal(projected.status, 'SENT');
    assert.deepEqual(projected.supplier, { id: 'supplier', name: 'Supplier', status: 'ACTIVE' });
    assert.deepEqual(projected.emailDraft, { status: 'Đã gửi' });
    assert.equal(projected.items[0].quantityReceived, 1);
    assert.equal(projected.items[0].inventoryUnit, 'bag');
    assert.doesNotMatch(JSON.stringify(projected), /receipts|foreign-|private-|own-receipt|caller-key/);
}

test('purchase list and detail reject STAFF and preserve ADMIN receipts', async () => {
    for (const [path, select] of [
        ['/purchase-requests', data => data.purchaseRequests[0]],
        ['/purchase-requests/purchase', data => data.purchaseRequest]
    ]) {
        const staff = await request(path, 'staff-id');
        const admin = await request(path, 'admin-id');
        assert.equal(staff.status, 403);
        assert.equal(staff.body.data, null);
        assert.equal(admin.status, 200);
        assert.deepEqual(select(admin.body.data).receipts, [receipt]);
        assert.equal(select(admin.body.data).supplier.email, 'private-email');
    }
});

test('legacy receive projects STAFF fresh and replay responses while ADMIN keeps raw receipts', async () => {
    const path = '/purchase-requests/purchase/receive';
    for (const actor of ['staff-id', 'admin-id']) {
        const options = { method: 'PATCH', body: { ...receiveInput, idempotencyKey: actor + '-caller-key' } };
        for (const replay of [false, true]) {
            const response = await request(path, actor, options);
            assert.equal(response.status, 200);
            assert.equal(response.body.data.isStockSafe, true);
            assert.equal(response.body.data.replayed, replay ? true : undefined);
            if (actor === 'staff-id') assertStaffProjection(response.body.data.purchaseRequest);
            else {
                const receipts = response.body.data.purchaseRequest.receipts;
                assert.deepEqual(receipts[0], receipt);
                assert.equal(receipts.at(-1).idempotencyKey, options.body.idempotencyKey);
            }
        }
    }
    assert.equal(receiveCount, 2);
});

test('stocktake resource denials audit verified actors once with safe metadata', async () => {
    const path = '/stocktakes/' + session.id;
    const requestId = 'a83d10ac-3535-4df2-a428-75b8b6170924';
    for (const [deniedPath, actor, options] of [
        [path + '?reason=private-query', 'staff-id', {}],
        [path + '/entries', 'owner-id', { method: 'POST', body: { requestId, batchId: 'private-batch',
            expectedCursor: '0', expectedRevision: 0, actualQty: 1, reason: 'private-reason', reasonCategory: 'COUNTED' } }],
        [path + '/submit', 'owner-id', { method: 'POST', body: { requestId } }],
        ['/stocktakes/' + selfApproval.id + '/approve', 'admin-counter-id',
            { method: 'POST', body: { requestId } }]
    ]) {
        const offset = logs.length;
        const response = await request(deniedPath, actor, options);
        assert.equal(response.status, 403);
        assert.equal(response.body.data, null);
        assert.equal(logs.length, offset + 1);
        const [audit] = logs.slice(offset);
        assert.equal(audit.action, 'SECURITY_DENIAL');
        assert.equal(audit.createdBy, actor);
        const { timestamp, correlationId, ...metadata } = JSON.parse(audit.input);
        assert.ok(timestamp);
        assert.equal(correlationId, audit.reference_id);
        assert.deepEqual(metadata, { version: 'SEC_G2_V1', reasonCode: 'RESOURCE_SCOPE_DENIED',
            operation: options.method ?? 'GET', scope: '/api/stocktakes', actorReference: actor });
        assert.doesNotMatch(JSON.stringify(audit), /private-|spoofed-actor/);
    }
});

test('stocktake role denials are audited once and reads or missing sessions add no scope audit', async () => {
    const path = '/stocktakes/' + session.id;
    const offset = logs.length;
    assert.equal((await request(path + '/approve', 'staff-id', { method: 'POST' })).status, 403);
    assert.equal((await request(path, 'customer-id')).status, 403);
    assert.equal((await request(path, 'counter-id')).status, 200);
    assert.equal((await request('/stocktakes/missing', 'staff-id')).status, 404);
    assert.deepEqual(logs.slice(offset).map(row => JSON.parse(row.input).reasonCode),
        ['ROLE_FORBIDDEN', 'ROLE_FORBIDDEN']);
});
