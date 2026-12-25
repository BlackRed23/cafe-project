'use strict';

// Run from repository root: node --test apps/api/tests/vietqr-sepay-webhook.test.cjs
const assert = require('node:assert/strict');
const { before, after, beforeEach, describe, test } = require('node:test');
const Module = require('node:module');
const path = require('node:path');
const { createRequire } = require('node:module');
const { request } = require('./in-process-http.cjs');

const apiRequire = createRequire(path.resolve(__dirname, '../package.json'));
const express = apiRequire('express');
const jwt = apiRequire('jsonwebtoken');

require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });

const originalLoad = Module._load;
const TEST_JWT_SECRET = 'vietqr-sepay-webhook-test-jwt-secret';
const TEST_SEPAY_API_KEY = 'sepay-test-secret-key-2026';

let users = [];
let orders = [];
let payments = [];
let callbacks = [];
let settings = [];
let idSeq = 1;

const nextId = (prefix) => `${prefix}_${idSeq++}`;

const clonePayment = (payment, include = {}) => {
    if (!payment) return null;
    const out = { ...payment };
    if (include?.order) {
        const order = orders.find((o) => o.id === payment.orderId) ?? null;
        if (order) {
            const orderCopy = { ...order };
            if (include.order.include?.user) {
                const user = users.find((u) => u.id === order.userId) ?? null;
                orderCopy.user = user ? { id: user.id, name: user.name, email: user.email } : null;
            }
            out.order = orderCopy;
        } else {
            out.order = null;
        }
    }
    return out;
};

const cloneOrder = (order, include = {}) => {
    if (!order) return null;
    const out = { ...order };
    if (include?.user) {
        const user = users.find((u) => u.id === order.userId) ?? null;
        out.user = user ? { id: user.id, name: user.name, email: user.email } : null;
    }
    if (include?.items) {
        out.items = order.items ?? [];
    }
    if (include?.operations) {
        out.operations = order.operations ?? [];
    }
    if (include?.payments) {
        out.payments = payments
            .filter((p) => p.orderId === order.id)
            .sort((a, b) => (b.attemptNo - a.attemptNo) || (b.createdAt.getTime() - a.createdAt.getTime()))
            .map((p) => ({ ...p }));
    }
    return out;
};

const prismaMock = {
    async $queryRaw() {
        return [{ id: 'locked' }];
    },
    async $transaction(fn) {
        return fn(prismaMock);
    },
    user: {
        async findUnique({ where }) {
            return users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null;
        }
    },
    systemSetting: {
        async findUnique({ where }) {
            return settings.find((s) => s.key === where.key) ?? null;
        },
        async findMany() {
            return settings.map((s) => ({ ...s }));
        },
        async upsert({ where, update, create }) {
            const existing = settings.find((s) => s.key === where.key);
            if (existing) {
                existing.value = update.value;
                existing.updatedAt = new Date();
                return { ...existing };
            }
            const created = { key: create.key, value: create.value, updatedAt: new Date() };
            settings.push(created);
            return { ...created };
        }
    },
    order: {
        async findUnique({ where, include }) {
            const order = orders.find((o) => o.id === where.id);
            return cloneOrder(order, include);
        },
        async update({ where, data }) {
            const order = orders.find((o) => o.id === where.id);
            if (!order) throw new Error(`Order not found: ${where.id}`);
            Object.assign(order, data, { updatedAt: new Date() });
            return { ...order };
        },
        async updateMany({ where, data }) {
            let count = 0;
            for (const order of orders) {
                if (where.id && order.id !== where.id) continue;
                if (where.status && typeof where.status === 'string' && order.status !== where.status) continue;
                if (where.status?.not && order.status === where.status.not) continue;
                if (where.paymentStatus?.not && order.paymentStatus === where.paymentStatus.not) continue;
                const nextData = { ...data };
                if (nextData.version && typeof nextData.version === 'object' && 'increment' in nextData.version) {
                    nextData.version = (order.version ?? 0) + nextData.version.increment;
                }
                Object.assign(order, nextData, { updatedAt: new Date() });
                count += 1;
            }
            return { count };
        }
    },
    orderOperation: {
        async create({ data }) {
            return { id: nextId('op'), ...data };
        }
    },
    payment: {
        async findFirst({ where, include }) {
            const matches = payments
                .filter((p) => {
                    if (where.orderId && p.orderId !== where.orderId) return false;
                    if (where.merchantRef && p.merchantRef !== where.merchantRef) return false;
                    if (where.method && p.method !== where.method) return false;
                    return true;
                })
                .sort((a, b) => (b.attemptNo - a.attemptNo) || (b.createdAt.getTime() - a.createdAt.getTime()));
            return clonePayment(matches[0] ?? null, include);
        },
        async findUnique({ where, include }) {
            const found = payments.find((p) => {
                if (where.id) return p.id === where.id;
                if (where.providerTxnId) return p.providerTxnId === where.providerTxnId;
                return false;
            });
            return clonePayment(found ?? null, include);
        },
        async update({ where, data }) {
            const payment = payments.find((p) => p.id === where.id);
            if (!payment) throw new Error(`Payment not found: ${where.id}`);
            if (data.providerTxnId && payments.some((p) => p.id !== payment.id && p.providerTxnId === data.providerTxnId)) {
                const err = new Error('Unique constraint failed on providerTxnId');
                err.code = 'P2002';
                throw err;
            }
            Object.assign(payment, data, { updatedAt: new Date() });
            return { ...payment };
        },
        async updateMany({ where, data }) {
            let count = 0;
            for (const payment of payments) {
                if (where.id && payment.id !== where.id) continue;
                if (where.status?.in && !where.status.in.includes(payment.status)) continue;
                if (data.providerTxnId && payments.some((p) => p.id !== payment.id && p.providerTxnId === data.providerTxnId)) {
                    const err = new Error('Unique constraint failed on providerTxnId');
                    err.code = 'P2002';
                    throw err;
                }
                Object.assign(payment, data, { updatedAt: new Date() });
                count += 1;
            }
            return { count };
        },
        async create({ data }) {
            if (data.providerTxnId && payments.some((p) => p.providerTxnId === data.providerTxnId)) {
                const err = new Error('Unique constraint failed on providerTxnId');
                err.code = 'P2002';
                throw err;
            }
            const created = {
                id: data.id ?? nextId('pay'),
                currency: 'VND',
                attemptNo: 1,
                providerTxnId: null,
                failureCode: null,
                failureMessage: null,
                paidAt: null,
                expiresAt: null,
                responsePayload: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                ...data
            };
            payments.push(created);
            return { ...created };
        }
    },
    paymentCallback: {
        async create({ data }) {
            if (data.providerEventId && callbacks.some((c) => c.providerEventId === data.providerEventId)) {
                const err = new Error('Unique constraint failed on providerEventId');
                err.code = 'P2002';
                throw err;
            }
            const created = {
                id: nextId('cb'),
                receivedAt: new Date(),
                retryCount: 0,
                ...data
            };
            callbacks.push(created);
            return { ...created };
        },
        async findUnique({ where }) {
            return callbacks.find((c) => c.providerEventId === where.providerEventId) ?? null;
        },
        async update({ where, data }) {
            const cb = callbacks.find((c) => c.id === where.id);
            if (!cb) throw new Error(`Callback not found: ${where.id}`);
            Object.assign(cb, data);
            return { ...cb };
        }
    }
};

let app;
let prevSepayKey;
let prevJwtSecret;

const signToken = (user) =>
    jwt.sign({ id: user.id, email: user.email, role: user.role }, TEST_JWT_SECRET, { expiresIn: '1h' });

const seedBaseData = () => {
    idSeq = 1;
    users = [
        { id: 'user_admin', name: 'Admin', email: 'admin@cafe.local', role: 'ADMIN', isActive: true },
        { id: 'user_staff', name: 'Staff', email: 'staff@cafe.local', role: 'STAFF', isActive: true },
        { id: 'user_cust_1', name: 'Customer 1', email: 'cust1@cafe.local', role: 'CUSTOMER', isActive: true },
        { id: 'user_cust_2', name: 'Customer 2', email: 'cust2@cafe.local', role: 'CUSTOMER', isActive: true }
    ];
    settings = [
        { key: 'payment.vietqr.enabled', value: 'true', updatedAt: new Date() },
        { key: 'payment.vietqr.bankName', value: 'MB', updatedAt: new Date() },
        { key: 'payment.vietqr.accountNumber', value: '0012345678', updatedAt: new Date() },
        { key: 'payment.vietqr.accountName', value: 'NGUYEN VAN A', updatedAt: new Date() }
    ];
    orders = [
        {
            id: 'ord_00001234abcd',
            userId: 'user_cust_1',
            status: 'PENDING',
            totalAmount: 125000,
            shippingFee: 15000,
            shippingZone: 'INNER',
            paymentMethod: 'VIET_QR',
            paymentStatus: 'PENDING',
            paidAt: null,
            version: 0,
            adjustmentTotal: 0,
            items: [],
            operations: [],
            createdAt: new Date(),
            updatedAt: new Date()
        },
        {
            id: 'ord_00009999efgh',
            userId: 'user_cust_1',
            status: 'CANCELLED',
            totalAmount: 85000,
            shippingFee: 0,
            shippingZone: 'INNER',
            paymentMethod: 'VIET_QR',
            paymentStatus: 'PENDING',
            paidAt: null,
            version: 0,
            adjustmentTotal: 0,
            items: [],
            operations: [],
            createdAt: new Date(),
            updatedAt: new Date()
        },
        {
            id: 'ord_00005555wxyz',
            userId: 'user_cust_1',
            status: 'PENDING',
            totalAmount: 65000,
            shippingFee: 0,
            shippingZone: 'INNER',
            paymentMethod: 'VIET_QR',
            paymentStatus: 'PENDING',
            paidAt: null,
            version: 0,
            adjustmentTotal: 0,
            items: [],
            operations: [],
            createdAt: new Date(),
            updatedAt: new Date()
        }
    ];
    payments = [
        {
            id: 'pay_vietqr_1',
            orderId: 'ord_00001234abcd',
            method: 'VIET_QR',
            merchantRef: 'CF1234ABCD',
            providerTxnId: null,
            amount: 125000,
            currency: 'VND',
            status: 'PENDING',
            attemptNo: 1,
            failureCode: null,
            failureMessage: null,
            paidAt: null,
            expiresAt: null,
            responsePayload: null,
            createdAt: new Date(),
            updatedAt: new Date()
        },
        {
            id: 'pay_vietqr_cancelled',
            orderId: 'ord_00009999efgh',
            method: 'VIET_QR',
            merchantRef: 'CF9999EFGH',
            providerTxnId: null,
            amount: 85000,
            currency: 'VND',
            status: 'PENDING',
            attemptNo: 1,
            failureCode: null,
            failureMessage: null,
            paidAt: null,
            expiresAt: null,
            responsePayload: null,
            createdAt: new Date(),
            updatedAt: new Date()
        },
        {
            id: 'pay_vietqr_2',
            orderId: 'ord_00005555wxyz',
            method: 'VIET_QR',
            merchantRef: 'CF5555WXYZ',
            providerTxnId: null,
            amount: 65000,
            currency: 'VND',
            status: 'PENDING',
            attemptNo: 1,
            failureCode: null,
            failureMessage: null,
            paidAt: null,
            expiresAt: null,
            responsePayload: null,
            createdAt: new Date(),
            updatedAt: new Date()
        }
    ];
    callbacks = [];
};

before(() => {
    prevSepayKey = process.env.SEPAY_WEBHOOK_API_KEY;
    prevJwtSecret = process.env.JWT_SECRET;
    process.env.SEPAY_WEBHOOK_API_KEY = TEST_SEPAY_API_KEY;
    process.env.JWT_SECRET = TEST_JWT_SECRET;

    Module._load = function patchedLoad(requestName, parent, isMain) {
        if (requestName === '@cafe-project/database') {
            const realDb = originalLoad.apply(this, arguments);
            return { ...realDb, prisma: prismaMock };
        }
        if (requestName.endsWith('/agent/agent.client') || requestName === '../agent/agent.client') {
            return {
                createAgentLogViaAgentService: async () => ({}),
                scanCommittedBusinessEvent: async () => ({})
            };
        }
        if (requestName.endsWith('/security-denial-audit') || requestName === './security-denial-audit') {
            return {
                recordBackendDenial: async () => {}
            };
        }
        return originalLoad.apply(this, arguments);
    };

    const paymentRoutes = require('../src/modules/payment/payment.route').default;
    const orderRoutes = require('../src/modules/order/order.route').default;
    const { errorHandler } = require('../src/common/error-handler');

    app = express();
    app.use(express.json());
    app.use('/api/payments', paymentRoutes);
    app.use('/api/orders', orderRoutes);
    app.use(errorHandler);
});

after(() => {
    Module._load = originalLoad;
    if (prevSepayKey === undefined) delete process.env.SEPAY_WEBHOOK_API_KEY;
    else process.env.SEPAY_WEBHOOK_API_KEY = prevSepayKey;
    if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwtSecret;
});

beforeEach(() => {
    seedBaseData();
});

describe('VietQR & SePay Webhook + Manual Fallback', () => {
    test('1. Rejects invalid or missing SePay Apikey with 401 and logs REJECTED_INVALID_SIGNATURE', async () => {
        const res = await request(app, '/api/payments/webhook/sepay', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: 'Apikey wrong-secret-key'
            },
            body: JSON.stringify({
                id: 1001,
                transferType: 'in',
                transferAmount: 125000,
                content: 'Thanh toan don hang CF1234ABCD',
                referenceCode: 'FT263540001'
            })
        });

        assert.equal(res.status, 401);
        const body = await res.json();
        assert.equal(body.success, false);
        assert.equal(body.status, 'REJECTED_INVALID_SIGNATURE');
        assert.equal(callbacks.length, 1);
        assert.equal(callbacks[0].status, 'REJECTED_INVALID_SIGNATURE');
        assert.equal(callbacks[0].signatureValid, false);
        assert.equal(payments[0].status, 'PENDING');
        assert.equal(orders[0].paymentStatus, 'PENDING');
    });

    test('2. Marks Payment and Order as PAID automatically on valid SePay incoming webhook', async () => {
        const res = await request(app, '/api/payments/webhook/sepay', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Apikey ${TEST_SEPAY_API_KEY}`
            },
            body: JSON.stringify({
                id: 2002,
                gateway: 'MBBank',
                transactionDate: '2026-12-20 21:30:00',
                accountNumber: '0012345678',
                code: null,
                content: 'MBVCB.9988.Thanh toan don hang CF1234ABCD',
                transferType: 'in',
                transferAmount: 125000,
                referenceCode: 'FT263540002',
                description: 'Incoming transfer'
            })
        });

        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.status, 'APPLIED');

        assert.equal(payments[0].status, 'PAID');
        assert.equal(payments[0].providerTxnId, 'FT263540002');
        assert.ok(payments[0].paidAt instanceof Date);
        assert.equal(orders[0].paymentStatus, 'PAID');
        assert.ok(orders[0].paidAt instanceof Date);

        assert.equal(callbacks.length, 1);
        assert.equal(callbacks[0].status, 'APPLIED');
        assert.equal(callbacks[0].paymentId, 'pay_vietqr_1');
        assert.equal(callbacks[0].signatureValid, true);
    });

    test('3. Handles duplicate SePay webhook idempotently with 200 DUPLICATED', async () => {
        const payload = JSON.stringify({
            id: 2003,
            transferType: 'in',
            transferAmount: 125000,
            content: 'Thanh toan don hang CF1234ABCD',
            referenceCode: 'FT263540003'
        });
        const headers = {
            'content-type': 'application/json',
            authorization: `Apikey ${TEST_SEPAY_API_KEY}`
        };

        const first = await request(app, '/api/payments/webhook/sepay', { method: 'POST', headers, body: payload });
        assert.equal(first.status, 200);
        assert.equal((await first.json()).status, 'APPLIED');

        const paidAtAfterFirst = payments[0].paidAt;

        const second = await request(app, '/api/payments/webhook/sepay', { method: 'POST', headers, body: payload });
        assert.equal(second.status, 200);
        const secondBody = await second.json();
        assert.equal(secondBody.success, true);
        assert.equal(secondBody.status, 'DUPLICATED');

        assert.equal(payments[0].status, 'PAID');
        assert.equal(payments[0].paidAt, paidAtAfterFirst);
        assert.equal(callbacks.length, 2);
        assert.equal(callbacks[1].status, 'DUPLICATED');
    });

    test('4. Does not mark PAID when transferAmount is underpaid or order is already CANCELLED', async () => {
        const underpaidRes = await request(app, '/api/payments/webhook/sepay', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Apikey ${TEST_SEPAY_API_KEY}`
            },
            body: JSON.stringify({
                id: 2004,
                transferType: 'in',
                transferAmount: 100000,
                content: 'Thanh toan don hang CF1234ABCD',
                referenceCode: 'FT263540004'
            })
        });

        assert.equal(underpaidRes.status, 200);
        const underpaidBody = await underpaidRes.json();
        assert.equal(underpaidBody.status, 'UNDERPAID');
        assert.equal(payments[0].status, 'PENDING');
        assert.equal(orders[0].paymentStatus, 'PENDING');
        assert.equal(callbacks.length, 1);
        assert.equal(callbacks[0].status, 'FAILED');
        assert.match(callbacks[0].errorMessage, /UNDERPAID/);

        const cancelledRes = await request(app, '/api/payments/webhook/sepay', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Apikey ${TEST_SEPAY_API_KEY}`
            },
            body: JSON.stringify({
                id: 2005,
                transferType: 'in',
                transferAmount: 85000,
                content: 'Thanh toan don hang CF9999EFGH',
                referenceCode: 'FT263540005'
            })
        });

        assert.equal(cancelledRes.status, 200);
        const cancelledBody = await cancelledRes.json();
        assert.equal(cancelledBody.status, 'ORDER_CANCELLED');
        assert.equal(payments[1].status, 'PENDING');
        assert.equal(orders[1].paymentStatus, 'PENDING');
        assert.equal(callbacks.length, 2);
        assert.equal(callbacks[1].status, 'FAILED');
        assert.equal(callbacks[1].errorMessage, 'ORDER_CANCELLED');
    });

    test('6. Generates VietQR URL preserving leading zeros in accountNumber and using DB amount', async () => {
        const custToken = signToken(users[2]); // user_cust_1
        const res = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
            method: 'GET',
            headers: { authorization: `Bearer ${custToken}` }
        });

        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.data.bankName, 'MB');
        assert.equal(body.data.accountNumber, '0012345678');
        assert.equal(body.data.accountName, 'NGUYEN VAN A');
        assert.equal(body.data.amount, 125000);
        assert.equal(body.data.memo, 'Thanh toan don hang CF1234ABCD');
        assert.equal(body.data.paymentStatus, 'PENDING');
        assert.equal(body.data.orderStatus, 'PENDING');
        assert.equal(body.data.orderId, 'ord_00001234abcd');
        assert.equal(body.data.paymentId, 'pay_vietqr_1');
        assert.equal(
            body.data.src,
            'https://img.vietqr.io/image/MB-0012345678-compact2.png?amount=125000&addInfo=Thanh%20toan%20don%20hang%20CF1234ABCD&accountName=NGUYEN%20VAN%20A'
        );

        // Another customer cannot view someone else's order QR
        const otherCustToken = signToken(users[3]);
        const forbiddenRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
            method: 'GET',
            headers: { authorization: `Bearer ${otherCustToken}` }
        });
        assert.equal(forbiddenRes.status, 403);
    });

    test('7. Admin manual confirm saves bankTxnRef, blocks duplicate bankTxnRef (409), and blocks CUSTOMER (403)', async () => {
        const custToken = signToken(users[2]);
        const adminToken = signToken(users[0]);

        // CUSTOMER is blocked (403)
        const custRes = await request(app, '/api/orders/ord_00001234abcd/confirm-payment', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${custToken}`
            },
            body: JSON.stringify({ bankTxnRef: 'MANUAL_TXN_001', note: 'Customer trying' })
        });
        assert.equal(custRes.status, 403);

        // ADMIN confirms VIET_QR order 1 with bankTxnRef
        const adminRes = await request(app, '/api/orders/ord_00001234abcd/confirm-payment', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({ bankTxnRef: 'MANUAL_TXN_001', note: 'Verified via bank app' })
        });
        assert.equal(adminRes.status, 200);
        const adminBody = await adminRes.json();
        assert.equal(adminBody.success, true);
        assert.equal(orders[0].paymentStatus, 'PAID');
        assert.equal(payments[0].status, 'PAID');
        assert.equal(payments[0].providerTxnId, 'MANUAL_TXN_001');

        // ADMIN tries to reuse same bankTxnRef on order 3 -> blocked with 409
        const dupRes = await request(app, '/api/orders/ord_00005555wxyz/confirm-payment', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${adminToken}`
            },
            body: JSON.stringify({ bankTxnRef: 'MANUAL_TXN_001', note: 'Duplicate ref' })
        });
        assert.equal(dupRes.status, 409);
        assert.equal(orders[2].paymentStatus, 'PENDING');
        assert.equal(payments[2].status, 'PENDING');
    });

    test('8. VietQR Demo/Test confirm is disabled by default and in production (403)', async () => {
        const prevDemo = process.env.VIETQR_DEMO_CONFIRM_ENABLED;
        const prevNodeEnv = process.env.NODE_ENV;
        const custToken = signToken(users[2]);

        try {
            delete process.env.VIETQR_DEMO_CONFIRM_ENABLED;
            process.env.NODE_ENV = 'development';

            const getRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
                method: 'GET',
                headers: { authorization: `Bearer ${custToken}` }
            });
            assert.equal(getRes.status, 200);
            assert.equal((await getRes.json()).data.demoConfirmEnabled, false);

            const postDisabled = await request(app, '/api/payments/order/ord_00001234abcd/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${custToken}` }
            });
            assert.equal(postDisabled.status, 403);

            // Even if flag is true, NODE_ENV=production forces it off
            process.env.VIETQR_DEMO_CONFIRM_ENABLED = 'true';
            process.env.NODE_ENV = 'production';

            const getProd = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
                method: 'GET',
                headers: { authorization: `Bearer ${custToken}` }
            });
            assert.equal(getProd.status, 200);
            assert.equal((await getProd.json()).data.demoConfirmEnabled, false);

            const postProd = await request(app, '/api/payments/order/ord_00001234abcd/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${custToken}` }
            });
            assert.equal(postProd.status, 403);
        } finally {
            if (prevDemo === undefined) delete process.env.VIETQR_DEMO_CONFIRM_ENABLED;
            else process.env.VIETQR_DEMO_CONFIRM_ENABLED = prevDemo;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });

    test('9. VietQR Demo/Test confirm checks owner, blocks CANCELLED, marks PAID + PROCESSING, logs callback, and is idempotent', async () => {
        const prevDemo = process.env.VIETQR_DEMO_CONFIRM_ENABLED;
        const prevNodeEnv = process.env.NODE_ENV;
        const ownerToken = signToken(users[2]);
        const otherCustToken = signToken(users[3]);

        try {
            process.env.VIETQR_DEMO_CONFIRM_ENABLED = 'true';
            process.env.NODE_ENV = 'development';

            const getRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
                method: 'GET',
                headers: { authorization: `Bearer ${ownerToken}` }
            });
            assert.equal(getRes.status, 200);
            const getBody = await getRes.json();
            assert.equal(getBody.data.demoConfirmEnabled, true);
            assert.match(getBody.data.src, /^https:\/\/img\.vietqr\.io\/image\/MB-0012345678-compact2\.png\?/);

            // Non-owner customer -> 403
            const forbiddenRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${otherCustToken}` }
            });
            assert.equal(forbiddenRes.status, 403);

            // Cancelled order -> 409
            const cancelledRes = await request(app, '/api/payments/order/ord_00009999efgh/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${ownerToken}` }
            });
            assert.equal(cancelledRes.status, 409);

            // Owner confirms PENDING order -> PAID + PROCESSING + demo callback log
            const confirmRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${ownerToken}` }
            });
            assert.equal(confirmRes.status, 200);
            const confirmBody = await confirmRes.json();
            assert.equal(confirmBody.success, true);
            assert.equal(confirmBody.data.paymentStatus, 'PAID');
            assert.equal(confirmBody.data.orderStatus, 'PROCESSING');
            assert.equal(confirmBody.data.demoConfirmEnabled, true);

            assert.equal(payments[0].status, 'PAID');
            assert.ok(payments[0].paidAt instanceof Date);
            assert.match(payments[0].providerTxnId, /^DEMO_VIETQR_/);
            assert.equal(orders[0].paymentStatus, 'PAID');
            assert.equal(orders[0].status, 'PROCESSING');

            assert.equal(callbacks.length, 1);
            assert.equal(callbacks[0].eventType, 'VIETQR_DEMO_CONFIRM');
            assert.equal(callbacks[0].status, 'APPLIED');
            assert.equal(callbacks[0].rawPayload.demo, true);

            // Second call is idempotent
            const replayRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr/demo-confirm', {
                method: 'POST',
                headers: { authorization: `Bearer ${ownerToken}` }
            });
            assert.equal(replayRes.status, 200);
            assert.equal((await replayRes.json()).data.paymentStatus, 'PAID');
            assert.equal(callbacks.length, 1);
        } finally {
            if (prevDemo === undefined) delete process.env.VIETQR_DEMO_CONFIRM_ENABLED;
            else process.env.VIETQR_DEMO_CONFIRM_ENABLED = prevDemo;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });

    test('10. VietQR expires after 5 minutes: returns expiresAt/serverNow, auto-expires on GET, and rejects late SePay webhook', async () => {
        const ownerToken = signToken(users[2]);
        const { resolveVietQRPaymentExpireMinutes } = require('../src/modules/payment/payment.service');

        // Clamp check: always <= 5 minutes
        assert.equal(resolveVietQRPaymentExpireMinutes('5'), 5);
        assert.equal(resolveVietQRPaymentExpireMinutes('15'), 5);
        assert.equal(resolveVietQRPaymentExpireMinutes('3'), 3);

        // Fresh order with expiresAt 5 minutes in future
        payments[0].expiresAt = new Date(Date.now() + 5 * 60 * 1000);
        const activeRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
            method: 'GET',
            headers: { authorization: `Bearer ${ownerToken}` }
        });
        assert.equal(activeRes.status, 200);
        const activeBody = await activeRes.json();
        assert.equal(activeBody.data.expired, false);
        assert.ok(activeBody.data.expiresAt);
        assert.ok(activeBody.data.serverNow);
        assert.match(activeBody.data.src, /^https:\/\/img\.vietqr\.io\/image\//);

        // Simulate expired payment (expiresAt in the past)
        payments[0].expiresAt = new Date(Date.now() - 10 * 1000);
        const expiredRes = await request(app, '/api/payments/order/ord_00001234abcd/vietqr', {
            method: 'GET',
            headers: { authorization: `Bearer ${ownerToken}` }
        });
        assert.equal(expiredRes.status, 200);
        const expiredBody = await expiredRes.json();
        assert.equal(expiredBody.data.expired, true);
        assert.equal(expiredBody.data.src, '');
        assert.equal(expiredBody.data.orderStatus, 'CANCELLED');
        assert.equal(expiredBody.data.paymentStatus, 'FAILED');
        assert.equal(payments[0].status, 'EXPIRED');

        // Late SePay webhook after expiry must NOT mark PAID
        const lateWebhook = await request(app, '/api/payments/webhook/sepay', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Apikey ${TEST_SEPAY_API_KEY}`
            },
            body: JSON.stringify({
                id: 9090,
                transferType: 'in',
                transferAmount: 125000,
                content: 'Thanh toan don hang CF1234ABCD',
                referenceCode: 'FT_LATE_EXPIRED_001'
            })
        });
        assert.equal(lateWebhook.status, 200);
        const lateBody = await lateWebhook.json();
        assert.ok(['ORDER_CANCELLED', 'PAYMENT_EXPIRED'].includes(lateBody.status));
        assert.notEqual(payments[0].status, 'PAID');
        assert.notEqual(orders[0].paymentStatus, 'PAID');
    });
});
