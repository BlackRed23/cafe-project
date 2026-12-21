'use strict';

// Run from repository root: node --test apps/api/tests/shipment-cod-settlement.test.cjs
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
const testSecret = 'shipment-cod-settlement-test-secret';

class FakeDecimal {
    constructor(value) {
        this.cents = Math.round(Number(value) * 100);
    }
    valueOf() {
        return this.cents / 100;
    }
    toString() {
        return (this.cents / 100).toString();
    }
    toFixed(digits = 2) {
        return (this.cents / 100).toFixed(digits);
    }
    toJSON() {
        return this.cents / 100;
    }
    plus(other) {
        const o = other instanceof FakeDecimal ? other : new FakeDecimal(other);
        const res = new FakeDecimal(0);
        res.cents = this.cents + o.cents;
        return res;
    }
    lte(other) {
        const o = other instanceof FakeDecimal ? other : new FakeDecimal(other);
        return this.cents <= o.cents;
    }
    equals(other) {
        const o = other instanceof FakeDecimal ? other : new FakeDecimal(other);
        return this.cents === o.cents;
    }
}

let users = [];
let orders = [];
let shipments = [];
let shipmentEvents = [];
let simulateConcurrentSettleOnNextUpdate = false;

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

const matchesWhere = (s, where = {}) => {
    if (where.id) {
        if (typeof where.id === 'string' && s.id !== where.id) return false;
        if (where.id.in && !where.id.in.includes(s.id)) return false;
    }
    if (where.status && s.status !== where.status) return false;
    if (where.assignedCourierId && s.assignedCourierId !== where.assignedCourierId) return false;
    if (where.codCollectedAt !== undefined) {
        if (where.codCollectedAt === null && s.codCollectedAt !== null) return false;
        if (where.codCollectedAt?.not === null && s.codCollectedAt === null) return false;
    }
    if (where.codSettledAt !== undefined) {
        if (where.codSettledAt === null && s.codSettledAt !== null) return false;
        if (where.codSettledAt?.not === null && s.codSettledAt === null) return false;
    }
    return true;
};

const prismaMock = {
    user: {
        async findUnique({ where }) {
            return users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null;
        }
    },
    shipment: {
        async findMany({ where = {}, include }) {
            return shipments
                .filter((s) => matchesWhere(s, where))
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .map((s) => cloneShipment(s, include));
        },
        async updateMany({ where = {}, data }) {
            if (simulateConcurrentSettleOnNextUpdate) {
                simulateConcurrentSettleOnNextUpdate = false;
                const firstTarget = shipments.find((s) => matchesWhere(s, where));
                if (firstTarget) {
                    firstTarget.codSettledAt = new Date('2026-12-20T11:00:00.000Z');
                }
            }
            const targets = shipments.filter((s) => matchesWhere(s, where));
            for (const s of targets) {
                if (data.codSettledAt !== undefined) s.codSettledAt = data.codSettledAt;
                if (data.version?.increment) s.version += data.version.increment;
                s.updatedAt = new Date();
            }
            return { count: targets.length };
        }
    },
    shipmentEvent: {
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
        // Snapshot & rollback on error to test atomicity
        const snapShipments = shipments.map((s) => ({ ...s }));
        const snapEvents = shipmentEvents.map((e) => ({ ...e }));
        try {
            return await fn(prismaMock);
        } catch (err) {
            shipments = snapShipments;
            shipmentEvents = snapEvents;
            throw err;
        }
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
    OrderStatus: { PENDING: 'PENDING', PROCESSING: 'PROCESSING', PREPARING: 'PREPARING', COMPLETED: 'COMPLETED', CANCELLED: 'CANCELLED' },
    PaymentMethod: { CASH: 'CASH', BANK_TRANSFER: 'BANK_TRANSFER', VIET_QR: 'VIET_QR', MOMO: 'MOMO', VNPAY: 'VNPAY' },
    PaymentStatus: { PENDING: 'PENDING', PAID: 'PAID', FAILED: 'FAILED', REFUNDED: 'REFUNDED' },
    TransactionStatus: { INITIATED: 'INITIATED', PENDING: 'PENDING', AUTHORIZED: 'AUTHORIZED', PAID: 'PAID', FAILED: 'FAILED', CANCELLED: 'CANCELLED', EXPIRED: 'EXPIRED', REFUNDED: 'REFUNDED' },
    CallbackStatus: { RECEIVED: 'RECEIVED', VERIFIED: 'VERIFIED', APPLIED: 'APPLIED', DUPLICATED: 'DUPLICATED', REJECTED_INVALID_SIGNATURE: 'REJECTED_INVALID_SIGNATURE', FAILED: 'FAILED' },
    PaymentRefundStatus: { REQUESTED: 'REQUESTED', PROCESSING: 'PROCESSING', UNKNOWN: 'UNKNOWN', SUCCEEDED: 'SUCCEEDED', FAILED: 'FAILED' }
};

let app;
let adminToken;
let staffToken;
let customerToken;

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

    const shipmentRoutes = require('../src/modules/shipment/shipment.route').default;
    const { errorHandler } = require('../src/common/error-handler');

    app = express();
    app.use(express.json());
    app.use('/api/shipments', shipmentRoutes);
    app.use(errorHandler);
});

after(() => {
    Module._load = originalLoad;
});

beforeEach(() => {
    simulateConcurrentSettleOnNextUpdate = false;
    shipmentEvents = [];

    users = [
        { id: 'admin-1', name: 'Admin', email: 'admin@cafe.test', phone: '0900000001', role: 'ADMIN', isActive: true },
        { id: 'courier-1', name: 'Courier One', email: 'c1@cafe.test', phone: '0900000002', role: 'STAFF', isActive: true },
        { id: 'courier-2', name: 'Courier Two', email: 'c2@cafe.test', phone: '0900000003', role: 'STAFF', isActive: true },
        { id: 'cust-1', name: 'Customer One', email: 'u1@cafe.test', phone: '0900000004', role: 'CUSTOMER', isActive: true }
    ];

    orders = [
        { id: 'ord-1', userId: 'cust-1', status: 'COMPLETED', totalAmount: new FakeDecimal(125000.5), adjustmentTotal: new FakeDecimal(0), shippingFee: new FakeDecimal(10000), paymentMethod: 'CASH', paymentStatus: 'PAID' },
        { id: 'ord-2', userId: 'cust-1', status: 'COMPLETED', totalAmount: new FakeDecimal(74999.5), adjustmentTotal: new FakeDecimal(0), shippingFee: new FakeDecimal(10000), paymentMethod: 'CASH', paymentStatus: 'PAID' },
        { id: 'ord-3', userId: 'cust-1', status: 'COMPLETED', totalAmount: new FakeDecimal(50000), adjustmentTotal: new FakeDecimal(0), shippingFee: new FakeDecimal(10000), paymentMethod: 'CASH', paymentStatus: 'PAID' },
        { id: 'ord-4', userId: 'cust-1', status: 'COMPLETED', totalAmount: new FakeDecimal(60000), adjustmentTotal: new FakeDecimal(0), shippingFee: new FakeDecimal(10000), paymentMethod: 'CASH', paymentStatus: 'PENDING' },
        { id: 'ord-5', userId: 'cust-1', status: 'COMPLETED', totalAmount: new FakeDecimal(90000), adjustmentTotal: new FakeDecimal(0), shippingFee: new FakeDecimal(10000), paymentMethod: 'CASH', paymentStatus: 'PAID' }
    ];

    shipments = [
        {
            id: 'ship-c1-unsettled-1',
            orderId: 'ord-1',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'DELIVERED',
            assignedCourierId: 'courier-1',
            codAmount: new FakeDecimal('125000.50'),
            codCollectedAt: new Date('2026-12-20T09:00:00.000Z'),
            codSettledAt: null,
            pickupAt: new Date('2026-12-20T08:30:00.000Z'),
            deliveredAt: new Date('2026-12-20T09:00:00.000Z'),
            failedReason: null,
            attemptCount: 0,
            version: 3,
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            updatedAt: new Date('2026-12-20T09:00:00.000Z')
        },
        {
            id: 'ship-c1-unsettled-2',
            orderId: 'ord-2',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'DELIVERED',
            assignedCourierId: 'courier-1',
            codAmount: new FakeDecimal('74999.50'),
            codCollectedAt: new Date('2026-12-20T09:30:00.000Z'),
            codSettledAt: null,
            pickupAt: new Date('2026-12-20T09:10:00.000Z'),
            deliveredAt: new Date('2026-12-20T09:30:00.000Z'),
            failedReason: null,
            attemptCount: 0,
            version: 3,
            createdAt: new Date('2026-12-20T08:15:00.000Z'),
            updatedAt: new Date('2026-12-20T09:30:00.000Z')
        },
        {
            id: 'ship-c1-settled',
            orderId: 'ord-3',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'DELIVERED',
            assignedCourierId: 'courier-1',
            codAmount: new FakeDecimal('50000.00'),
            codCollectedAt: new Date('2026-12-19T09:00:00.000Z'),
            codSettledAt: new Date('2026-12-19T18:00:00.000Z'),
            pickupAt: new Date('2026-12-19T08:30:00.000Z'),
            deliveredAt: new Date('2026-12-19T09:00:00.000Z'),
            failedReason: null,
            attemptCount: 0,
            version: 4,
            createdAt: new Date('2026-12-19T08:00:00.000Z'),
            updatedAt: new Date('2026-12-19T18:00:00.000Z')
        },
        {
            id: 'ship-c1-not-collected',
            orderId: 'ord-4',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'IN_TRANSIT',
            assignedCourierId: 'courier-1',
            codAmount: new FakeDecimal('60000.00'),
            codCollectedAt: null,
            codSettledAt: null,
            pickupAt: new Date('2026-12-20T09:40:00.000Z'),
            deliveredAt: null,
            failedReason: null,
            attemptCount: 0,
            version: 2,
            createdAt: new Date('2026-12-20T09:35:00.000Z'),
            updatedAt: new Date('2026-12-20T09:40:00.000Z')
        },
        {
            id: 'ship-c2-unsettled',
            orderId: 'ord-5',
            channel: 'INTERNAL',
            externalTrackingCode: null,
            status: 'DELIVERED',
            assignedCourierId: 'courier-2',
            codAmount: new FakeDecimal('90000.00'),
            codCollectedAt: new Date('2026-12-20T10:00:00.000Z'),
            codSettledAt: null,
            pickupAt: new Date('2026-12-20T09:45:00.000Z'),
            deliveredAt: new Date('2026-12-20T10:00:00.000Z'),
            failedReason: null,
            attemptCount: 0,
            version: 3,
            createdAt: new Date('2026-12-20T09:40:00.000Z'),
            updatedAt: new Date('2026-12-20T10:00:00.000Z')
        }
    ];

    adminToken = signToken(users[0]);
    staffToken = signToken(users[1]);
    customerToken = signToken(users[3]);
});

describe('COD Settlement API - Filter & Authorization', () => {
    test('GET /api/shipments?codUnsettled=true returns only codCollectedAt != null && codSettledAt == null', async () => {
        const res = await apiCall('GET', '/api/shipments?courierId=courier-1&codUnsettled=true', {
            token: adminToken
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        const ids = body.data.shipments.map((s) => s.id).sort();
        assert.deepEqual(ids, ['ship-c1-unsettled-1', 'ship-c1-unsettled-2']);
    });

    test('POST /api/shipments/cod-settlement requires ADMIN role', async () => {
        const payload = {
            courierId: 'courier-1',
            shipmentIds: ['ship-c1-unsettled-1'],
            requestId: 'settle-auth-1'
        };

        const unauth = await apiCall('POST', '/api/shipments/cod-settlement', { body: payload });
        assert.equal(unauth.status, 401);

        const asStaff = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: staffToken,
            body: payload
        });
        assert.equal(asStaff.status, 403);

        const asCustomer = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: customerToken,
            body: payload
        });
        assert.equal(asCustomer.status, 403);
    });
});

describe('COD Settlement API - Atomic Settlement & Duplicate Prevention', () => {
    test('settles batch of courier COD shipments atomically with Prisma.Decimal and records ShipmentEvents', async () => {
        const res = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1', 'ship-c1-unsettled-2'],
                requestId: 'settle-batch-1',
                expectedTotalAmount: '200000.00',
                note: 'Đối soát ca sáng'
            }
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.data.settlement.courierId, 'courier-1');
        assert.equal(body.data.settlement.shipmentCount, 2);
        assert.equal(body.data.settlement.totalCodAmount, '200000.00');
        assert.equal(body.data.settlement.totalCodAmountNumber, 200000);
        assert.ok(body.data.settlement.settledAt);

        // Both shipments updated with codSettledAt & version incremented
        const s1 = shipments.find((s) => s.id === 'ship-c1-unsettled-1');
        const s2 = shipments.find((s) => s.id === 'ship-c1-unsettled-2');
        assert.ok(s1.codSettledAt);
        assert.ok(s2.codSettledAt);
        assert.equal(s1.version, 4);
        assert.equal(s2.version, 4);

        // Two ShipmentEvents recorded
        assert.equal(shipmentEvents.length, 2);
        assert.equal(shipmentEvents[0].payload.action, 'COD_SETTLED');
        assert.equal(shipmentEvents[0].requestId, 'cod-settle:settle-batch-1');

        // Unsettled filter now returns empty for courier-1
        const afterFilter = await (
            await apiCall('GET', '/api/shipments?courierId=courier-1&codUnsettled=true', {
                token: adminToken
            })
        ).json();
        assert.equal(afterFilter.data.shipments.length, 0);
    });

    test('blocks duplicate settlement on already settled shipment or concurrent race', async () => {
        // Already settled shipment
        const dup = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1', 'ship-c1-settled'],
                requestId: 'settle-dup-1'
            }
        });
        assert.equal(dup.status, 409);
        assert.equal(shipments.find((s) => s.id === 'ship-c1-unsettled-1').codSettledAt, null);
        assert.equal(shipmentEvents.length, 0);

        // Concurrent race condition -> transaction rolls back completely
        simulateConcurrentSettleOnNextUpdate = true;
        const race = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1', 'ship-c1-unsettled-2'],
                requestId: 'settle-race-1'
            }
        });
        assert.equal(race.status, 409);
        assert.equal(shipments.find((s) => s.id === 'ship-c1-unsettled-2').codSettledAt, null);
        assert.equal(shipmentEvents.length, 0);
    });

    test('rejects wrong courier, uncollected COD, amount mismatch, and duplicate shipmentIds', async () => {
        const wrongCourier = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1', 'ship-c2-unsettled'],
                requestId: 'settle-wrong-c'
            }
        });
        assert.equal(wrongCourier.status, 409);

        const uncollected = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-not-collected'],
                requestId: 'settle-uncollected'
            }
        });
        assert.equal(uncollected.status, 409);

        const wrongAmount = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1'],
                requestId: 'settle-wrong-amt',
                expectedTotalAmount: '999999.00'
            }
        });
        assert.equal(wrongAmount.status, 409);

        const dupIds = await apiCall('POST', '/api/shipments/cod-settlement', {
            token: adminToken,
            body: {
                courierId: 'courier-1',
                shipmentIds: ['ship-c1-unsettled-1', 'ship-c1-unsettled-1'],
                requestId: 'settle-dup-ids'
            }
        });
        assert.equal(dupIds.status, 400);
    });
});
