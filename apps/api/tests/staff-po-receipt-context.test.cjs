'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const { createRequire } = require('node:module');
const apiRequire = createRequire(path.resolve(__dirname, '../package.json'));
const ts = apiRequire('typescript');
const express = apiRequire('express');
const source = fs.realpathSync(path.resolve(__dirname, '../src'));
const selections = [];
let receiptPosts = 0;
let discrepancyPosts = 0;
let adminDetailCalls = 0;
const seedOrder = {
    id: 'po-123', status: 'PARTIALLY_RECEIVED', supplierId: 'PRIVATE-ID',
    supplierName: 'PRIVATE NAME', recipientEmail: 'PRIVATE@invalid.test',
    totalAmount: 250000, currency: 'VND', purchaseRequestId: 'PR-PRIVATE',
    items: [{ id: 'line-1', ingredientId: 'ingredient-1', quantityOrdered: 15,
        quantityReceived: 6, unit: 'kg', conversionToBase: { toString: () => '1000' },
        unitPrice: '50000', currency: 'VND' }]
};
const db = {
    purchaseOrder: {
        async findUnique({ where, select }) {
            selections.push(select);
            if (where.id !== seedOrder.id) return null;
            assert.deepEqual(Object.keys(select).sort(), ['id', 'items', 'status']);
            assert.deepEqual(Object.keys(select.items.select).sort(), [
                'conversionToBase', 'id', 'ingredientId', 'quantityOrdered',
                'quantityReceived', 'requestItem', 'unit'
            ]);
            assert.deepEqual(Object.keys(select.items.select.requestItem.select.ingredient.select).sort(), [
                'expiryClassification', 'expiryClassificationRequired'
            ]);
            return {
                id: seedOrder.id, status: seedOrder.status,
                items: seedOrder.items.map(({ id, ingredientId, quantityOrdered, quantityReceived, unit, conversionToBase }) =>
                    ({ id, ingredientId, quantityOrdered, quantityReceived, unit, conversionToBase,
                       requestItem: { ingredient: { expiryClassification: 'PERISHABLE', expiryClassificationRequired: true } } }))
            };
        }
    },
    goodsReceipt: {
        async findMany({ where, select }) {
            assert.ok(['staff-1', 'admin-1'].includes(where.receivedBy));
            assert.equal(where.purchaseOrderId, 'po-123');
            assert.deepEqual(Object.keys(select), ['idempotencyKey']);
            return [{ idempotencyKey: where.receivedBy === 'staff-1' ? 'own-receipt-uuid' : 'admin-receipt-uuid' }];
        }
    },
    purchaseDeliveryDiscrepancy: {
        async findMany({ where, select }) {
            assert.ok(['staff-1', 'admin-1'].includes(where.actorId));
            assert.equal(where.purchaseOrderId, 'po-123');
            assert.deepEqual(Object.keys(select), ['requestId']);
            return [{ requestId: where.actorId === 'staff-1' ? 'own-discrepancy-uuid' : 'admin-discrepancy-uuid' }];
        }
    }
};
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const sendSuccess = (res, code, message, data) => res.status(code).json({ success: true, message, data });
const sendError = (res, code, message) => res.status(code).json({ success: false, message, data: null });
function compile(relative, mocks) {
    const file = path.join(source, relative);
    const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }
    }).outputText;
    const exports = {};
    const requireMock = (name) => {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        if (name === 'express') return express;
        throw new Error(`Disallowed test import: ${relative} -> ${name}`);
    };
    vm.runInNewContext(output, { exports, require: requireMock, console, process: { env: {} } }, { filename: file });
    return exports;
}
const auth = compile('modules/auth/auth.middleware.ts', {
    '../../common/http-error': { HttpError },
    '../../common/response': { sendError },
    './security-denial-audit': { recordBackendDenial: async () => {} },
});
const principals = new Map([
    ['staff-token', { id: 'staff-1', role: 'STAFF', email: 'staff@test.invalid' }],
    ['customer-token', { id: 'cust-1', role: 'CUSTOMER', email: 'customer@test.invalid' }],
    ['admin-token', { id: 'admin-1', role: 'ADMIN', email: 'admin@test.invalid' }],
]);
const authenticate = auth.createAuthMiddleware({
    verifyAuthToken(token) {
        if (!principals.has(token)) throw new HttpError(401, 'Bad token');
        return principals.get(token);
    },
    async getCurrentUser(id) {
        const actor = [...principals.values()].find(actor => actor.id === id);
        if (!actor) throw new HttpError(401, 'No current user');
        return actor;
    }
});
const receiptViews = compile('modules/purchase/purchase-receipt-context.service.ts', {
    '@cafe-project/database': { prisma: db },
    '../../common/http-error': { HttpError }
});
const purchaseOrderService = {
    async get(_id, actor) {
        adminDetailCalls++;
        assert.equal(actor.role, 'ADMIN');
        return seedOrder;
    },
    async receive(_id, input) { receiptPosts++; return { order: { ...seedOrder, receipts: [{ id: 'receipt-1', idempotencyKey: input.requestId, receivedBy: 'staff-1', supplierInvoiceNo: 'HIDDEN-INVOICE' }] }, purchaseRequest: { totalAmount: 9000, supplier: { email: 'HIDDEN-SUPPLIER' } }, replayed: false, isStockSafe: true }; },
    async discrepancy(_id, input) { discrepancyPosts++; return { replayed: false, discrepancy: { id: 'discrepancy-1', requestId: input.requestId, purchaseOrderItemId: 'line-1', status: 'HELD', observedQuantity: { toString: () => '4' }, acceptedQuantity: { toString: () => '0' }, rejectedQuantity: { toString: () => '4' }, reason: 'PRIVATE-REASON', evidence: { secret: 'PRIVATE-EVIDENCE' }, actorId: 'staff-1' } }; }
};
const route = compile('modules/purchase/purchase.route.ts', {
    '../../common/async-handler': { asyncHandler: fn => (req, res, next) => void Promise.resolve(fn(req, res, next)).catch(next) },
    '../../common/validate': { validateBody: () => (_req, _res, next) => next() },
    '../auth/auth.middleware': { authenticate, requireRole: auth.requireRole },
    './purchase.controller': {},
    './purchase.validator': {},
    '../email/email.controller': {},
    './purchase-order.service': { purchaseOrderService },
    './purchase-receipt-context.service': { purchaseReceiptContextService: receiptViews.purchaseReceiptContextService, staffReceiptResult: receiptViews.staffReceiptResult, staffDiscrepancyResult: receiptViews.staffDiscrepancyResult },
    './purchase-order.validator': {},
    '../../common/response': { sendSuccess },
    '@cafe-project/database': { prisma: db }
}).purchaseOrderRoutes;
const app = express();
app.use(express.json());
app.use('/api/purchase-orders', route);
app.use((error, _req, res, _next) => sendError(res, error.statusCode || 500, error.message));
let server, origin;
before(async () => {
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
async function request(url, token, method = 'GET') {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const res = await fetch(origin + url, {
        method, headers,
        ...(method === 'POST' ? { body: JSON.stringify({ requestId: 'my-write-uuid' }) } : {})
    });
    return { status: res.status, body: await res.json() };
}
const contextPath = '/api/purchase-orders/po-123/receipt-context';
test('STAFF 200: only receipt-safe fields; no supplier, financial, invoice, or procurement secrets', async () => {
    const response = await request(contextPath, 'staff-token');
    assert.equal(response.status, 200);
    const result = response.body.data;
    assert.deepEqual(Object.keys(result).sort(), ['canReceive', 'discrepancyRequestIds', 'discrepancyRequirements', 'items', 'orderId', 'receiptRequestIds', 'receiptRequirements', 'status']);
    assert.equal(result.orderId, 'po-123');
    assert.equal(result.status, 'PARTIALLY_RECEIVED');
    assert.equal(result.canReceive, true);
    assert.deepEqual(result.receiptRequestIds, ['own-receipt-uuid']);
    assert.deepEqual(result.discrepancyRequestIds, ['own-discrepancy-uuid']);
    assert.equal(result.items.length, 1);
    assert.deepEqual(Object.keys(result.items[0]).sort(), ['conversionToBase','expiryClassification','expiryClassificationRequired','ingredientId','purchaseOrderItemId','quantityOrdered','quantityReceived','remainingQuantity','unit']);
    assert.equal(result.items[0].remainingQuantity, 9);
    assert.equal(result.items[0].conversionToBase, '1000');
    assert.equal(result.receiptRequirements.batchQuantityMustEqualReceived, true);
    const data = JSON.stringify(result);
    for (const secret of ['PRIVATE-ID', 'PRIVATE NAME', 'PRIVATE@invalid.test', '250000', '50000', 'PR-PRIVATE', 'supplierId', 'unitPrice', 'invoice', 'recipientEmail', 'currency']) {
        assert.equal(data.includes(secret), false, `Sensitive field leaked: ${secret}`);
    }
    assert.equal(adminDetailCalls, 0);
    assert.equal(selections.length, 1);
});
test('CUSTOMER 403 and unauthenticated 401; zero persistence reads', async () => {
    const prior = selections.length;
    assert.equal((await request(contextPath, 'customer-token')).status, 403);
    assert.equal((await request(contextPath)).status, 401);
    assert.equal(selections.length, prior);
});
test('ADMIN full detail remains separate; STAFF full detail denied', async () => {
    assert.equal((await request('/api/purchase-orders/po-123', 'staff-token')).status, 403);
    const admin = await request('/api/purchase-orders/po-123', 'admin-token');
    assert.equal(admin.status, 200);
    assert.equal(admin.body.data.supplierName, 'PRIVATE NAME');
    assert.equal(adminDetailCalls, 1);
    assert.equal((await request(contextPath, 'admin-token')).status, 200);
});
test('STAFF POST receipt and discrepancy remain authorized and do not hit real database', async () => {
    const receipt = await request('/api/purchase-orders/po-123/receipts', 'staff-token', 'POST');
    const discrepancy = await request('/api/purchase-orders/po-123/discrepancies', 'staff-token', 'POST');
    assert.equal(receipt.status, 201);
    assert.equal(discrepancy.status, 201);
    assert.equal(receiptPosts, 1);
    assert.equal(discrepancyPosts, 1);
    assert.deepEqual(Object.keys(receipt.body.data).sort(), ['isStockSafe','items','orderId','receiptId','receiptRequestId','replayed','status']);
    assert.deepEqual(Object.keys(discrepancy.body.data).sort(), ['acceptedQuantity','discrepancyId','discrepancyRequestId','observedQuantity','purchaseOrderItemId','rejectedQuantity','replayed','status']);
    for (const [payload, secrets] of [[receipt.body.data, ['HIDDEN-SUPPLIER','HIDDEN-INVOICE','PRIVATE NAME','unitPrice','purchaseRequest','supplier']], [discrepancy.body.data,['PRIVATE-REASON','PRIVATE-EVIDENCE','evidence','actorId']]]) {
        const data = JSON.stringify(payload);
        for (const secret of secrets) assert.equal(data.includes(secret), false, 'Leak: ' + secret);
    }
    assert.equal((await request('/api/purchase-orders/po-123/receipts', 'customer-token', 'POST')).status, 403);
    assert.equal((await request('/api/purchase-orders/po-123/discrepancies', undefined, 'POST')).status, 401);
    assert.equal(receiptPosts, 1);
    assert.equal(discrepancyPosts, 1);
    assert.deepEqual(Object.keys(receipt.body.data).sort(), ['isStockSafe','items','orderId','receiptId','receiptRequestId','replayed','status']);
    assert.deepEqual(Object.keys(discrepancy.body.data).sort(), ['acceptedQuantity','discrepancyId','discrepancyRequestId','observedQuantity','purchaseOrderItemId','rejectedQuantity','replayed','status']);
    for (const [payload, secrets] of [[receipt.body.data, ['HIDDEN-SUPPLIER','HIDDEN-INVOICE','PRIVATE NAME','unitPrice','purchaseRequest','supplier']], [discrepancy.body.data,['PRIVATE-REASON','PRIVATE-EVIDENCE','evidence','actorId']]]) {
        const data = JSON.stringify(payload);
        for (const secret of secrets) assert.equal(data.includes(secret), false, 'Leak: ' + secret);
    }
});
test('404 for unknown purchase order; no disclosure', async () => {
    const notFound = await request('/api/purchase-orders/missing/receipt-context', 'staff-token');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.data, null);
});

test('ADMIN POST receipt and discrepancy retain original full response shape', async () => {
    const receipt = await request('/api/purchase-orders/po-123/receipts', 'admin-token', 'POST');
    const discrepancy = await request('/api/purchase-orders/po-123/discrepancies', 'admin-token', 'POST');
    assert.equal(receipt.status, 201);
    assert.equal(discrepancy.status, 201);
    assert.equal(receipt.body.data.order.supplierName, 'PRIVATE NAME');
    assert.equal(receipt.body.data.purchaseRequest.supplier.email, 'HIDDEN-SUPPLIER');
    assert.equal(discrepancy.body.data.discrepancy.reason, 'PRIVATE-REASON');
});
