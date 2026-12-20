'use strict';

// Run from repository root: node --test apps/api/tests/shipment-courier-customer.test.cjs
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
const testSecret = 'shipment-courier-customer-test-secret';

class FakeDecimal {
    constructor(value) {
        this.value = Number(value);
    }
    valueOf() {
        return this.value;
    }
    toString() {
        return String(this.value);
    }
    toFixed(digits) {
        return this.value.toFixed(digits);
    }
    toJSON() {
        return this.value;
    }
    isInteger() {
        return Number.isInteger(this.value);
    }
    lessThanOrEqualTo(n) {
        return this.value <= Number(n);
    }
    greaterThan(n) {
        return this.value > Number(n);
    }
    add(n) {
        return new FakeDecimal(this.value + Number(n));
    }
    plus(n) {
        return new FakeDecimal(this.value + Number(n));
    }
}

let users = [];
let orders = [];
let payments = [];
let paymentRefunds = [];
let shipments = [];
let shipmentEvents = [];
let paymentUpdateCalls = [];

const cloneShipment = (shipment, include = {}) => {
    const out = { ...shipment };
    if (include.order) {
        const order = orders.find((o) => o.id === shipment.orderId) ?? null;
        out.order = order ? { ...order } : null;
    }
    if (include.assignedCourier) {
        const courier = users.find((u) => u.id === shipment.assignedCourierId) ?? null;
        out.assignedCourier = courier ? { ...courier } : null;
    }
    if (include.events) {
        out.events = shipmentEvents
            .filter((e) => e.shipmentId === shipment.id)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .map((e) => ({ ...e }));
    }
    return out;
};

const prismaMock = {
    async $queryRaw() {
        return [];
    },
    user: {
        async findUnique({ where }) {
            return users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null;
        }
    },
    order: {
        async findUnique({ where, select }) {
            const order = orders.find((o) => o.id === where.id);
            if (!order) return null;
            const out = { ...order };
            if (select?.shipments) {
                out.shipments = shipments
                    .filter((s) => s.orderId === order.id)
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                    .map((s) => ({
                        ...s,
                        assignedCourier: users.find((u) => u.id === s.assignedCourierId) ?? null,
                        events: shipmentEvents
                            .filter((e) => e.shipmentId === s.id)
                            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
                            .map((e) => ({ ...e }))
                    }));
            }
            return out;
        },
        async findUniqueOrThrow({ where, select }) {
            const found = await prismaMock.order.findUnique({ where, select });
            if (!found) throw new Error('Order not found');
            return found;
        },
        async update({ where, data }) {
            const order = orders.find((o) => o.id === where.id);
            if (!order) throw new Error('Order not found');
            Object.assign(order, data);
            return { ...order };
        }
    },
    payment: {
        async findUnique({ where }) {
            const payment = payments.find((p) => p.id === where.id);
            if (!payment) return null;
            const order = orders.find((o) => o.id === payment.orderId);
            const user = order ? users.find((u) => u.id === order.userId) : null;
            return { ...payment, order: order ? { ...order, user } : null };
        },
        async findUniqueOrThrow({ where }) {
            const found = await prismaMock.payment.findUnique({ where });
            if (!found) throw new Error('Payment not found');
            return found;
        },
        async findFirst({ where }) {
            return (
                payments.find((p) => {
                    if (where.orderId && p.orderId !== where.orderId) return false;
                    if (typeof where.method === 'string' && p.method !== where.method) return false;
                    if (where.method?.not && p.method === where.method.not) return false;
                    if (typeof where.status === 'string' && p.status !== where.status) return false;
                    if (where.status?.in && !where.status.in.includes(p.status)) return false;
                    return true;
                }) ?? null
            );
        },
        async count({ where }) {
            return payments.filter((p) => {
                if (where.orderId && p.orderId !== where.orderId) return false;
                if (where.id?.not && p.id === where.id.not) return false;
                if (where.status && p.status !== where.status) return false;
                return true;
            }).length;
        },
        async update({ where, data }) {
            const payment = payments.find((p) => p.id === where.id);
            if (!payment) throw new Error('Payment not found');
            Object.assign(payment, data);
            paymentUpdateCalls.push({ id: where.id, data });
            const order = orders.find((o) => o.id === payment.orderId);
            const user = order ? users.find((u) => u.id === order.userId) : null;
            return { ...payment, order: order ? { ...order, user } : null };
        }
    },
    paymentRefund: {
        async aggregate({ where }) {
            const total = paymentRefunds
                .filter((r) => r.paymentId === where.paymentId && r.status !== 'FAILED')
                .reduce((sum, r) => sum + Number(r.amount), 0);
            return { _sum: { amount: new FakeDecimal(total) } };
        },
        async findUnique({ where }) {
            if (where.paymentId_requestId) {
                return (
                    paymentRefunds.find(
                        (r) =>
                            r.paymentId === where.paymentId_requestId.paymentId &&
                            r.requestId === where.paymentId_requestId.requestId
                    ) ?? null
                );
            }
            return paymentRefunds.find((r) => r.id === where.id) ?? null;
        },
        async create({ data }) {
            const refund = {
                id: `refund-${paymentRefunds.length + 1}`,
                ...data,
                status: data.status ?? 'REQUESTED',
                createdAt: new Date(),
                updatedAt: new Date()
            };
            paymentRefunds.push(refund);
            return refund;
        }
    },
    shipment: {
        async findUnique({ where, include }) {
            const shipment = shipments.find((s) => s.id === where.id);
            if (!shipment) return null;
            return cloneShipment(shipment, include);
        },
        async findUniqueOrThrow({ where, include }) {
            const found = await prismaMock.shipment.findUnique({ where, include });
            if (!found) throw new Error('Shipment not found');
            return found;
        },
        async findMany({ where = {}, include }) {
            return shipments
                .filter((s) => {
                    if (where.status && s.status !== where.status) return false;
                    if (where.assignedCourierId && s.assignedCourierId !== where.assignedCourierId) return false;
                    return true;
                })
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .map((s) => cloneShipment(s, include));
        },
        async updateMany({ where, data }) {
            const shipment = shipments.find((s) => s.id === where.id);
            if (!shipment) return { count: 0 };
            if (where.version !== undefined && shipment.version !== where.version) return { count: 0 };
            if (data.status !== undefined) shipment.status = data.status;
            if (data.pickupAt !== undefined) shipment.pickupAt = data.pickupAt;
            if (data.deliveredAt !== undefined) shipment.deliveredAt = data.deliveredAt;
            if (data.codCollectedAt !== undefined) shipment.codCollectedAt = data.codCollectedAt;
            if (data.failedReason !== undefined) shipment.failedReason = data.failedReason;
            if (data.attemptCount?.increment) shipment.attemptCount += data.attemptCount.increment;
            if (data.version?.increment) shipment.version += data.version.increment;
            shipment.updatedAt = new Date();
            return { count: 1 };
        }
    },
    shipmentEvent: {
        async findUnique({ where }) {
            if (where.shipmentId_requestId) {
                return (
                    shipmentEvents.find(
                        (e) =>
                            e.shipmentId === where.shipmentId_requestId.shipmentId &&
                            e.requestId === where.shipmentId_requestId.requestId
                    ) ?? null
                );
            }
            return null;
        },
        async create({ data }) {
            const ev = {
                id: `ev-${shipmentEvents.length + 1}`,
                shipmentId: data.shipmentId,
                fromStatus: data.fromStatus,
                toStatus: data.toStatus,
                actorId: data.actorId,
                reason: data.reason ?? null,
                payload: data.payload,
                requestId: data.requestId,
                createdAt: new Date()
            };
            shipmentEvents.push(ev);
            return ev;
        }
    },
    async $transaction(fn) {
        return fn(prismaMock);
    }
};

const enums = {
    DeliveryChannel: { INTERNAL: 'INTERNAL' },
    ShipmentStatus: {
        PENDING_ASSIGN: 'PENDING_ASSIGN',
        ASSIGNED: 'ASSIGNED',
        PICKED_UP: 'PICKED_UP',
        IN_TRANSIT: 'IN_TRANSIT',
        DELIVERED: 'DELIVERED',
        DELIVERY_FAILED: 'DELIVERY_FAILED',
        RETURNING: 'RETURNING',
        RETURNED: 'RETURNED',
        CANCELLED: 'CANCELLED'
    },
    OrderStatus: {
        PENDING: 'PENDING',
        PROCESSING: 'PROCESSING',
        PREPARING: 'PREPARING',
        COMPLETED: 'COMPLETED',
        CANCELLED: 'CANCELLED'
    },
    PaymentMethod: {
        CASH: 'CASH',
        BANK_TRANSFER: 'BANK_TRANSFER',
        VIET_QR: 'VIET_QR',
        MOMO: 'MOMO',
        VNPAY: 'VNPAY'
    },
    PaymentStatus: {
        PENDING: 'PENDING',
        PAID: 'PAID',
        FAILED: 'FAILED',
        REFUNDED: 'REFUNDED'
    },
    TransactionStatus: {
        INITIATED: 'INITIATED',
        PENDING: 'PENDING',
        AUTHORIZED: 'AUTHORIZED',
        PAID: 'PAID',
        FAILED: 'FAILED',
        CANCELLED: 'CANCELLED',
        EXPIRED: 'EXPIRED',
        REFUNDED: 'REFUNDED'
    },
    CallbackStatus: {
        RECEIVED: 'RECEIVED',
        VERIFIED: 'VERIFIED',
        APPLIED: 'APPLIED',
        DUPLICATED: 'DUPLICATED',
        REJECTED_INVALID_SIGNATURE: 'REJECTED_INVALID_SIGNATURE',
        FAILED: 'FAILED'
    },
    PaymentRefundStatus: {
        REQUESTED: 'REQUESTED',
        PROCESSING: 'PROCESSING',
        UNKNOWN: 'UNKNOWN',
        SUCCEEDED: 'SUCCEEDED',
        FAILED: 'FAILED'
    }
};

let app;
let adminToken;
let courier1Token;
let courier2Token;
let customer1Token;
let customer2Token;

const signToken = (user) =>
    jwt.sign({ id: user.id, email: user.email, role: user.role }, testSecret, { expiresIn: '1h' });

const apiCall = (method, route, { token, body } = {}) =>
    request(app, route, {
        method,
        headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { 'content-type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
    });

before(() => {
    process.env.JWT_SECRET = testSecret;
    process.env.SECURITY_DENIAL_AUDIT_ENABLED = 'false';

    Module._load = function (req, parent, isMain) {
        if (req === '@cafe-project/database') {
            return {
                prisma: prismaMock,
                Prisma: {
                    Decimal: FakeDecimal,
                    PrismaClientKnownRequestError: Error,
                    PrismaClientValidationError: class PrismaClientValidationError extends Error {}
                },
                ...enums
            };
        }
        return originalLoad.call(this, req, parent, isMain);
    };

    const shipmentModule = require('../src/modules/shipment/shipment.route');
    const { errorHandler } = require('../src/common/error-handler');

    app = express();
    app.use(express.json());
    app.use('/api/shipments', shipmentModule.default);
    app.use('/api/me/shipments', shipmentModule.courierShipmentRoutes);
    app.use('/api/orders', shipmentModule.orderTrackingRoutes);
    app.use(errorHandler);
});

after(() => {
    Module._load = originalLoad;
    delete process.env.PAYMENT_REFUND_POLICY_ENABLED;
    delete process.env.PAYMENT_REFUND_POLICY_VERSION;
    delete process.env.PAYMENT_REFUND_MAX_VND;
});

beforeEach(() => {
    delete process.env.PAYMENT_REFUND_POLICY_ENABLED;
    delete process.env.PAYMENT_REFUND_POLICY_VERSION;
    delete process.env.PAYMENT_REFUND_MAX_VND;

    paymentUpdateCalls = [];
    paymentRefunds = [];
    shipmentEvents = [];

    users = [
        { id: 'admin-1', name: 'Admin', email: 'admin@cafe.test', phone: '0900000001', role: 'ADMIN', isActive: true },
        { id: 'courier-1', name: 'Courier One', email: 'c1@cafe.test', phone: '0900000002', role: 'STAFF', isActive: true },
        { id: 'courier-2', name: 'Courier Two', email: 'c2@cafe.test', phone: '0900000003', role: 'STAFF', isActive: true },
        { id: 'cust-1', name: 'Customer One', email: 'u1@cafe.test', phone: '0900000004', role: 'CUSTOMER', isActive: true },
        { id: 'cust-2', name: 'Customer Two', email: 'u2@cafe.test', phone: '0900000005', role: 'CUSTOMER', isActive: true }
    ];

    orders = [
        {
            id: 'ord-cod',
            userId: 'cust-1',
            status: 'COMPLETED',
            totalAmount: new FakeDecimal(150000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(15000),
            shippingName: 'Customer One',
            shippingPhone: '0900000004',
            shippingAddress: '123 Nguyen Hue, Q1',
            paymentMethod: 'CASH',
            paymentStatus: 'PENDING',
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            updatedAt: new Date('2026-12-20T08:00:00.000Z')
        },
        {
            id: 'ord-vnpay',
            userId: 'cust-2',
            status: 'COMPLETED',
            totalAmount: new FakeDecimal(95000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(10000),
            shippingName: 'Customer Two',
            shippingPhone: '0900000005',
            shippingAddress: '456 Le Loi, Q1',
            paymentMethod: 'VNPAY',
            paymentStatus: 'PAID',
            createdAt: new Date('2026-12-20T08:30:00.000Z'),
            updatedAt: new Date('2026-12-20T08:30:00.000Z')
        }
    ];

    payments = [
        {
            id: 'pay-cod',
            orderId: 'ord-cod',
            method: 'CASH',
            providerTxnId: null,
            merchantRef: 'ord-cod_1',
            attemptNo: 1,
            amount: new FakeDecimal(150000),
            status: 'PENDING',
            paidAt: null,
            expiresAt: null,
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            updatedAt: new Date('2026-12-20T08:00:00.000Z')
        },
        {
            id: 'pay-vnpay',
            orderId: 'ord-vnpay',
            method: 'VNPAY',
            providerTxnId: 'VNPAY:TXN-999',
            merchantRef: 'ord-vnpay_1',
            attemptNo: 1,
            amount: new FakeDecimal(95000),
            status: 'PAID',
            paidAt: new Date('2026-12-20T08:31:00.000Z'),
            expiresAt: null,
            createdAt: new Date('2026-12-20T08:30:00.000Z'),
            updatedAt: new Date('2026-12-20T08:31:00.000Z')
        }
    ];

    shipments = [
        {
            id: 'ship-cod',
            orderId: 'ord-cod',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'ASSIGNED',
            assignedCourierId: 'courier-1',
            codAmount: new FakeDecimal(150000),
            codCollectedAt: null,
            codSettledAt: null,
            pickupAt: null,
            deliveredAt: null,
            failedReason: null,
            attemptCount: 0,
            version: 1,
            createdAt: new Date('2026-12-20T09:00:00.000Z'),
            updatedAt: new Date('2026-12-20T09:00:00.000Z')
        },
        {
            id: 'ship-vnpay',
            orderId: 'ord-vnpay',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'ASSIGNED',
            assignedCourierId: 'courier-2',
            codAmount: new FakeDecimal(0),
            codCollectedAt: null,
            codSettledAt: null,
            pickupAt: null,
            deliveredAt: null,
            failedReason: null,
            attemptCount: 0,
            version: 1,
            createdAt: new Date('2026-12-20T09:15:00.000Z'),
            updatedAt: new Date('2026-12-20T09:15:00.000Z')
        }
    ];

    adminToken = signToken(users[0]);
    courier1Token = signToken(users[1]);
    courier2Token = signToken(users[2]);
    customer1Token = signToken(users[3]);
    customer2Token = signToken(users[4]);
});

describe('Courier & Customer API - Authorization', () => {
    test('GET /api/me/shipments only returns shipments assigned to logged-in courier', async () => {
        const unauth = await apiCall('GET', '/api/me/shipments');
        assert.equal(unauth.status, 401);

        const asCust = await apiCall('GET', '/api/me/shipments', { token: customer1Token });
        assert.equal(asCust.status, 403);

        // Even if courier-1 tries passing ?courierId=courier-2, only courier-1 shipments are returned
        const asCourier1 = await apiCall('GET', '/api/me/shipments?courierId=courier-2', {
            token: courier1Token
        });
        assert.equal(asCourier1.status, 200);
        const body = await asCourier1.json();
        assert.equal(body.data.shipments.length, 1);
        assert.equal(body.data.shipments[0].id, 'ship-cod');
        assert.equal(body.data.shipments[0].assignedCourierId, 'courier-1');
    });

    test('POST /api/shipments/:id/transition rejects CUSTOMER and unassigned STAFF courier', async () => {
        const asCust = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: customer1Token,
            body: { toStatus: 'PICKED_UP', requestId: 'req-1', expectedVersion: 1 }
        });
        assert.equal(asCust.status, 403);

        const wrongCourier = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier2Token,
            body: { toStatus: 'PICKED_UP', requestId: 'req-1', expectedVersion: 1 }
        });
        assert.equal(wrongCourier.status, 403);

        const missingRequestId = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'PICKED_UP', expectedVersion: 1 }
        });
        assert.equal(missingRequestId.status, 400);
    });

    test('GET /api/orders/:id/tracking lets CUSTOMER view own order only', async () => {
        const unauth = await apiCall('GET', '/api/orders/ord-cod/tracking');
        assert.equal(unauth.status, 401);

        const ownRes = await apiCall('GET', '/api/orders/ord-cod/tracking', { token: customer1Token });
        assert.equal(ownRes.status, 200);
        const ownBody = await ownRes.json();
        assert.equal(ownBody.data.tracking.orderId, 'ord-cod');
        assert.equal(ownBody.data.tracking.currentShipment.id, 'ship-cod');
        assert.equal(ownBody.data.tracking.currentShipment.courier.name, 'Courier One');

        const otherRes = await apiCall('GET', '/api/orders/ord-vnpay/tracking', { token: customer1Token });
        assert.equal(otherRes.status, 403);

        const adminRes = await apiCall('GET', '/api/orders/ord-vnpay/tracking', { token: adminToken });
        assert.equal(adminRes.status, 200);
    });
});

describe('Courier Transition API - Idempotent requestId', () => {
    test('replaying same requestId returns 200 without bumping version or duplicating events', async () => {
        const first = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'PICKED_UP', requestId: 'idem-pickup-1', expectedVersion: 1 }
        });
        assert.equal(first.status, 200);
        const firstBody = await first.json();
        assert.equal(firstBody.data.idempotentReplay, false);
        assert.equal(firstBody.data.shipment.status, 'PICKED_UP');
        assert.equal(firstBody.data.shipment.version, 2);

        // Replay with same requestId and same stale expectedVersion=1
        const replay = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'PICKED_UP', requestId: 'idem-pickup-1', expectedVersion: 1 }
        });
        assert.equal(replay.status, 200);
        const replayBody = await replay.json();
        assert.equal(replayBody.data.idempotentReplay, true);
        assert.equal(replayBody.data.shipment.version, 2);
        assert.equal(shipmentEvents.length, 1);

        // Reusing requestId with different toStatus returns 409 conflict
        const conflict = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'IN_TRANSIT', requestId: 'idem-pickup-1', expectedVersion: 2 }
        });
        assert.equal(conflict.status, 409);
    });
});

describe('Courier Transition API - COD Delivery Flow', () => {
    test('ASSIGNED -> PICKED_UP -> IN_TRANSIT -> DELIVERED marks COD payment PAID via payment service', async () => {
        const pickup = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'PICKED_UP', requestId: 'cod-1', expectedVersion: 1 }
        });
        assert.equal(pickup.status, 200);

        const transit = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'IN_TRANSIT', requestId: 'cod-2', expectedVersion: 2 }
        });
        assert.equal(transit.status, 200);

        const deliver = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'DELIVERED', requestId: 'cod-3', expectedVersion: 3 }
        });
        assert.equal(deliver.status, 200);
        const deliverBody = await deliver.json();
        assert.equal(deliverBody.data.shipment.status, 'DELIVERED');
        assert.ok(deliverBody.data.shipment.pickupAt);
        assert.ok(deliverBody.data.shipment.deliveredAt);
        assert.ok(deliverBody.data.shipment.codCollectedAt);
        assert.equal(deliverBody.data.codPaymentUpdated, true);
        assert.equal(deliverBody.data.refundSuggestion, null);

        // Verify payment.service updated Payment & Order to PAID
        assert.equal(paymentUpdateCalls.length, 1);
        assert.equal(payments[0].status, 'PAID');
        assert.equal(orders[0].paymentStatus, 'PAID');

        // Replaying DELIVERED requestId does NOT call payment.service again
        const replay = await apiCall('POST', '/api/shipments/ship-cod/transition', {
            token: courier1Token,
            body: { toStatus: 'DELIVERED', requestId: 'cod-3', expectedVersion: 3 }
        });
        assert.equal(replay.status, 200);
        assert.equal(paymentUpdateCalls.length, 1);
    });
});

describe('Courier Transition API - Return Flow & Online PAID Refund Suggestion', () => {
    test('PICKED_UP -> IN_TRANSIT -> DELIVERY_FAILED -> RETURNING -> RETURNED suggests refund for online PAID order', async () => {
        await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: courier2Token,
            body: { toStatus: 'PICKED_UP', requestId: 'ret-1', expectedVersion: 1 }
        });

        // Cannot CANCEL directly from PICKED_UP
        const badCancel = await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: adminToken,
            body: { toStatus: 'CANCELLED', requestId: 'ret-bad-cancel', expectedVersion: 2 }
        });
        assert.equal(badCancel.status, 409);

        await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: courier2Token,
            body: { toStatus: 'IN_TRANSIT', requestId: 'ret-2', expectedVersion: 2 }
        });

        const failed = await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: courier2Token,
            body: {
                toStatus: 'DELIVERY_FAILED',
                requestId: 'ret-3',
                expectedVersion: 3,
                failedReason: 'Khách không nghe máy'
            }
        });
        assert.equal(failed.status, 200);
        const failedBody = await failed.json();
        assert.equal(failedBody.data.shipment.attemptCount, 1);
        assert.equal(failedBody.data.shipment.failedReason, 'Khách không nghe máy');

        const returning = await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: courier2Token,
            body: { toStatus: 'RETURNING', requestId: 'ret-4', expectedVersion: 4, reason: 'Hoàn về cửa hàng' }
        });
        assert.equal(returning.status, 200);

        // Enable refund policy and let ADMIN confirm RETURNED -> creates PaymentRefund via payment-refund.service
        process.env.PAYMENT_REFUND_POLICY_ENABLED = 'true';
        process.env.PAYMENT_REFUND_POLICY_VERSION = 'v1';
        process.env.PAYMENT_REFUND_MAX_VND = '500000';

        const returned = await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: adminToken,
            body: { toStatus: 'RETURNED', requestId: 'ret-5', expectedVersion: 5, reason: 'Đã nhận hàng hoàn' }
        });
        assert.equal(returned.status, 200);
        const returnedBody = await returned.json();
        assert.equal(returnedBody.data.shipment.status, 'RETURNED');
        assert.ok(returnedBody.data.refundSuggestion);
        assert.equal(returnedBody.data.refundSuggestion.status, 'REQUESTED');
        assert.equal(returnedBody.data.refundSuggestion.paymentId, 'pay-vnpay');
        assert.equal(returnedBody.data.refundSuggestion.amount, 95000);
        assert.ok(returnedBody.data.refundSuggestion.refundId);
        assert.equal(paymentRefunds.length, 1);
    });

    test('STAFF confirming RETURNED on online PAID order creates SUGGESTED refund when not ADMIN', async () => {
        shipments[1].status = 'RETURNING';
        shipments[1].version = 4;

        const returned = await apiCall('POST', '/api/shipments/ship-vnpay/transition', {
            token: courier2Token,
            body: { toStatus: 'RETURNED', requestId: 'ret-staff-1', expectedVersion: 4, reason: 'Đã trả hàng tại quầy' }
        });
        assert.equal(returned.status, 200);
        const body = await returned.json();
        assert.equal(body.data.shipment.status, 'RETURNED');
        assert.equal(body.data.refundSuggestion.status, 'SUGGESTED');
        assert.equal(body.data.refundSuggestion.paymentId, 'pay-vnpay');
        assert.equal(body.data.refundSuggestion.refundId, null);
    });
});
