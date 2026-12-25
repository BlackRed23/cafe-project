'use strict';

// Run from repository root: node --test apps/api/tests/shipment-admin.test.cjs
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
const testSecret = 'shipment-admin-integration-test-secret';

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
    toJSON() {
        return this.value;
    }
}

let users = [];
let orders = [];
let shipments = [];
let shipmentEvents = [];
let simulateConcurrentBumpOnNextAssign = false;

const cloneWithRelations = (shipment, include = {}) => {
    const base = { ...shipment };
    if (include.order) {
        const order = orders.find((o) => o.id === shipment.orderId) ?? null;
        base.order = order ? { ...order } : null;
    }
    if (include.assignedCourier) {
        const courier = users.find((u) => u.id === shipment.assignedCourierId) ?? null;
        base.assignedCourier = courier ? { ...courier } : null;
    }
    if (include.events) {
        base.events = shipmentEvents
            .filter((e) => e.shipmentId === shipment.id)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .map((e) => ({ ...e }));
    }
    return base;
};

const prismaMock = {
    user: {
        async findUnique({ where }) {
            return users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null;
        }
    },
    order: {
        async findUnique({ where, include }) {
            const order = orders.find((o) => o.id === where.id);
            if (!order) return null;
            const out = { ...order };
            if (include?.shipments) {
                out.shipments = shipments
                    .filter((s) => s.orderId === order.id)
                    .map((s) => ({ id: s.id, status: s.status }));
            }
            return out;
        }
    },
    shipment: {
        async findUnique({ where, include }) {
            const shipment = shipments.find((s) => s.id === where.id);
            if (!shipment) return null;
            return cloneWithRelations(shipment, include);
        },
        async findUniqueOrThrow({ where, include }) {
            const found = await prismaMock.shipment.findUnique({ where, include });
            if (!found) throw new Error(`Shipment ${where.id} not found`);
            return found;
        },
        async findMany({ where = {}, include }) {
            const filtered = shipments.filter((s) => {
                if (where.status && s.status !== where.status) return false;
                if (where.assignedCourierId && s.assignedCourierId !== where.assignedCourierId) return false;
                if (where.createdAt) {
                    const ts = s.createdAt.getTime();
                    if (where.createdAt.gte && ts < where.createdAt.gte.getTime()) return false;
                    if (where.createdAt.lte && ts > where.createdAt.lte.getTime()) return false;
                }
                return true;
            });
            return filtered
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .map((s) => cloneWithRelations(s, include));
        },
        async create({ data, include }) {
            const now = new Date();
            const shipment = {
                id: `ship-${shipments.length + 1}`,
                orderId: data.orderId,
                channel: data.channel ?? 'INTERNAL',
                externalTrackingCode: data.externalTrackingCode ?? null,
                status: data.status ?? 'PENDING_ASSIGN',
                assignedCourierId: data.assignedCourierId ?? null,
                codAmount: data.codAmount ?? new FakeDecimal(0),
                codCollectedAt: null,
                codSettledAt: null,
                pickupAt: null,
                deliveredAt: null,
                failedReason: null,
                attemptCount: 0,
                version: 0,
                createdAt: now,
                updatedAt: now
            };
            shipments.push(shipment);

            if (data.events?.create) {
                const ev = data.events.create;
                shipmentEvents.push({
                    id: `ev-${shipmentEvents.length + 1}`,
                    shipmentId: shipment.id,
                    fromStatus: ev.fromStatus,
                    toStatus: ev.toStatus,
                    actorId: ev.actorId,
                    reason: ev.reason ?? null,
                    payload: ev.payload,
                    requestId: ev.requestId,
                    createdAt: new Date(now.getTime() + 1)
                });
            }

            return cloneWithRelations(shipment, include);
        },
        async updateMany({ where, data }) {
            const shipment = shipments.find((s) => s.id === where.id);
            if (!shipment) return { count: 0 };

            if (simulateConcurrentBumpOnNextAssign) {
                simulateConcurrentBumpOnNextAssign = false;
                shipment.version += 1;
            }

            if (where.version !== undefined && shipment.version !== where.version) {
                return { count: 0 };
            }

            if (data.assignedCourierId !== undefined) shipment.assignedCourierId = data.assignedCourierId;
            if (data.status !== undefined) shipment.status = data.status;
            if (data.version?.increment) shipment.version += data.version.increment;
            shipment.updatedAt = new Date();

            return { count: 1 };
        }
    },
    shipmentEvent: {
        async create({ data }) {
            const exists = shipmentEvents.some(
                (e) => e.shipmentId === data.shipmentId && e.requestId === data.requestId
            );
            if (exists) {
                const err = new Error('Unique constraint failed');
                err.code = 'P2002';
                throw err;
            }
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

const DeliveryChannel = { INTERNAL: 'INTERNAL' };
const ShipmentStatus = {
    PENDING_ASSIGN: 'PENDING_ASSIGN',
    ASSIGNED: 'ASSIGNED',
    PICKED_UP: 'PICKED_UP',
    IN_TRANSIT: 'IN_TRANSIT',
    DELIVERED: 'DELIVERED',
    DELIVERY_FAILED: 'DELIVERY_FAILED',
    RETURNING: 'RETURNING',
    RETURNED: 'RETURNED',
    CANCELLED: 'CANCELLED'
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
                DeliveryChannel,
                ShipmentStatus,
                OrderStatus: { PENDING: 'PENDING', PROCESSING: 'PROCESSING', PREPARING: 'PREPARING', COMPLETED: 'COMPLETED', CANCELLED: 'CANCELLED' },
                PaymentMethod: { CASH: 'CASH', BANK_TRANSFER: 'BANK_TRANSFER', VIET_QR: 'VIET_QR', MOMO: 'MOMO' },
                PaymentStatus: { PENDING: 'PENDING', PAID: 'PAID', FAILED: 'FAILED', REFUNDED: 'REFUNDED' },
                TransactionStatus: { INITIATED: 'INITIATED', PENDING: 'PENDING', AUTHORIZED: 'AUTHORIZED', PAID: 'PAID', FAILED: 'FAILED', CANCELLED: 'CANCELLED', EXPIRED: 'EXPIRED', REFUNDED: 'REFUNDED' },
                CallbackStatus: { RECEIVED: 'RECEIVED', VERIFIED: 'VERIFIED', APPLIED: 'APPLIED', DUPLICATED: 'DUPLICATED', REJECTED_INVALID_SIGNATURE: 'REJECTED_INVALID_SIGNATURE', FAILED: 'FAILED' },
                PaymentRefundStatus: { REQUESTED: 'REQUESTED', PROCESSING: 'PROCESSING', UNKNOWN: 'UNKNOWN', SUCCEEDED: 'SUCCEEDED', FAILED: 'FAILED' }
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
    simulateConcurrentBumpOnNextAssign = false;
    users = [
        { id: 'admin-1', name: 'Admin User', email: 'admin@cafe.test', phone: '0901000001', role: 'ADMIN', isActive: true },
        { id: 'staff-1', name: 'Shipper One', email: 'shipper1@cafe.test', phone: '0901000002', role: 'STAFF', isActive: true },
        { id: 'staff-2', name: 'Shipper Two', email: 'shipper2@cafe.test', phone: '0901000003', role: 'STAFF', isActive: true },
        { id: 'staff-inactive', name: 'Inactive Shipper', email: 'inactive@cafe.test', phone: '0901000004', role: 'STAFF', isActive: false },
        { id: 'cust-1', name: 'Customer One', email: 'cust@cafe.test', phone: '0901000005', role: 'CUSTOMER', isActive: true }
    ];
    orders = [
        {
            id: 'ord-cod-ready',
            userId: 'cust-1',
            status: 'COMPLETED',
            totalAmount: new FakeDecimal(125000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(15000),
            shippingName: 'Customer One',
            shippingPhone: '0901000005',
            shippingAddress: '123 Nguyen Hue, Q1',
            paymentMethod: 'CASH',
            paymentStatus: 'PENDING'
        },
        {
            id: 'ord-online-paid',
            userId: 'cust-1',
            status: 'PREPARING',
            totalAmount: new FakeDecimal(80000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(10000),
            shippingName: 'Customer One',
            shippingPhone: '0901000005',
            shippingAddress: '456 Le Loi, Q1',
            paymentMethod: 'VIET_QR',
            paymentStatus: 'PAID'
        },
        {
            id: 'ord-online-unpaid',
            userId: 'cust-1',
            status: 'COMPLETED',
            totalAmount: new FakeDecimal(80000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(10000),
            paymentMethod: 'VIET_QR',
            paymentStatus: 'PENDING'
        },
        {
            id: 'ord-pending',
            userId: 'cust-1',
            status: 'PENDING',
            totalAmount: new FakeDecimal(50000),
            adjustmentTotal: new FakeDecimal(0),
            shippingFee: new FakeDecimal(10000),
            paymentMethod: 'CASH',
            paymentStatus: 'PENDING'
        }
    ];
    shipments = [];
    shipmentEvents = [];

    adminToken = signToken(users[0]);
    staffToken = signToken(users[1]);
    customerToken = signToken(users[4]);
});

describe('Admin Shipment API - Authorization & Courier Eligibility', () => {
    test('rejects unauthenticated (401), non-ADMIN (403), and invalid couriers (CUSTOMER/inactive STAFF)', async () => {
        const endpoints = [
            ['GET', '/api/shipments'],
            ['GET', '/api/shipments/ship-1'],
            ['POST', '/api/shipments'],
            ['POST', '/api/shipments/ship-1/assign']
        ];

        for (const [method, route] of endpoints) {
            const unauth = await apiCall(method, route, { body: method === 'POST' ? {} : undefined });
            assert.equal(unauth.status, 401, `${method} ${route} should require auth`);

            const asStaff = await apiCall(method, route, {
                token: staffToken,
                body: method === 'POST' ? {} : undefined
            });
            assert.equal(asStaff.status, 403, `${method} ${route} should reject STAFF`);

            const asCustomer = await apiCall(method, route, {
                token: customerToken,
                body: method === 'POST' ? {} : undefined
            });
            assert.equal(asCustomer.status, 403, `${method} ${route} should reject CUSTOMER`);
        }

        const created = await (
            await apiCall('POST', '/api/shipments', {
                token: adminToken,
                body: { orderId: 'ord-cod-ready' }
            })
        ).json();
        const id = created.data.shipment.id;

        const custRes = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'cust-1', expectedVersion: 0 }
        });
        assert.equal(custRes.status, 409);

        const inactiveRes = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'staff-inactive', expectedVersion: 0 }
        });
        assert.equal(inactiveRes.status, 409);
    });
});

describe('Admin Shipment API - POST /api/shipments', () => {
    test('creates COD and online PAID shipments and rejects ineligible or duplicate orders', async () => {
        const res = await apiCall('POST', '/api/shipments', {
            token: adminToken,
            body: { orderId: 'ord-cod-ready', note: 'Giao nhanh' }
        });
        assert.equal(res.status, 201);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.data.shipment.orderId, 'ord-cod-ready');
        assert.equal(body.data.shipment.channel, 'INTERNAL');
        assert.equal(body.data.shipment.status, 'PENDING_ASSIGN');
        assert.equal(body.data.shipment.codAmount, 125000);
        assert.equal(body.data.shipment.version, 0);
        assert.equal(body.data.shipment.events.length, 1);
        assert.equal(body.data.shipment.events[0].toStatus, 'PENDING_ASSIGN');
        assert.equal(body.data.shipment.events[0].actorId, 'admin-1');

        const onlineRes = await apiCall('POST', '/api/shipments', {
            token: adminToken,
            body: { orderId: 'ord-online-paid', assignedCourierId: 'staff-1' }
        });
        assert.equal(onlineRes.status, 201);
        const onlineBody = await onlineRes.json();
        assert.equal(onlineBody.data.shipment.status, 'ASSIGNED');
        assert.equal(onlineBody.data.shipment.assignedCourierId, 'staff-1');
        assert.equal(onlineBody.data.shipment.codAmount, 0);

        const unpaid = await apiCall('POST', '/api/shipments', {
            token: adminToken,
            body: { orderId: 'ord-online-unpaid' }
        });
        assert.equal(unpaid.status, 409);

        const notReady = await apiCall('POST', '/api/shipments', {
            token: adminToken,
            body: { orderId: 'ord-pending' }
        });
        assert.equal(notReady.status, 409);

        const dup = await apiCall('POST', '/api/shipments', {
            token: adminToken,
            body: { orderId: 'ord-cod-ready' }
        });
        assert.equal(dup.status, 409);
    });
});

describe('Admin Shipment API - Assign, Optimistic Locking & Listing', () => {
    test('filters/details shipments, assigns/reassigns with version bump, and rejects stale/concurrent 409', async () => {
        const created = await (
            await apiCall('POST', '/api/shipments', {
                token: adminToken,
                body: { orderId: 'ord-cod-ready' }
            })
        ).json();
        const id = created.data.shipment.id;

        // Stale version mismatch before updateMany
        const stale = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'staff-1', expectedVersion: 99 }
        });
        assert.equal(stale.status, 409);

        // Concurrent modification between read and updateMany
        simulateConcurrentBumpOnNextAssign = true;
        const race = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'staff-1', expectedVersion: 0 }
        });
        assert.equal(race.status, 409);

        // Reset version after simulated bump and perform assign + reassign
        shipments[0].version = 0;
        const assign1 = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'staff-1', expectedVersion: 0, reason: 'Gán shipper 1' }
        });
        assert.equal(assign1.status, 200);
        const body1 = await assign1.json();
        assert.equal(body1.data.shipment.status, 'ASSIGNED');
        assert.equal(body1.data.shipment.assignedCourierId, 'staff-1');
        assert.equal(body1.data.shipment.version, 1);
        assert.equal(body1.data.shipment.events.length, 2);

        const assign2 = await apiCall('POST', `/api/shipments/${id}/assign`, {
            token: adminToken,
            body: { courierId: 'staff-2', expectedVersion: 1, reason: 'Đổi sang shipper 2' }
        });
        assert.equal(assign2.status, 200);
        const body2 = await assign2.json();
        assert.equal(body2.data.shipment.status, 'ASSIGNED');
        assert.equal(body2.data.shipment.assignedCourierId, 'staff-2');
        assert.equal(body2.data.shipment.version, 2);
        assert.equal(body2.data.shipment.events.length, 3);

        // Listing filters & detail/404
        shipments = [];
        shipmentEvents = [];
        shipments.push(
            {
                id: 'ship-101', orderId: 'ord-cod-ready', channel: 'INTERNAL', externalTrackingCode: null,
                status: 'ASSIGNED', assignedCourierId: 'staff-1', codAmount: new FakeDecimal(125000),
                codCollectedAt: null, codSettledAt: null, pickupAt: null, deliveredAt: null,
                failedReason: null, attemptCount: 0, version: 1,
                createdAt: new Date('2026-12-19T10:00:00.000Z'), updatedAt: new Date('2026-12-19T10:00:00.000Z')
            },
            {
                id: 'ship-102', orderId: 'ord-online-paid', channel: 'INTERNAL', externalTrackingCode: null,
                status: 'PENDING_ASSIGN', assignedCourierId: null, codAmount: new FakeDecimal(0),
                codCollectedAt: null, codSettledAt: null, pickupAt: null, deliveredAt: null,
                failedReason: null, attemptCount: 0, version: 0,
                createdAt: new Date('2026-12-20T09:30:00.000Z'), updatedAt: new Date('2026-12-20T09:30:00.000Z')
            }
        );
        shipmentEvents.push({
            id: 'ev-101', shipmentId: 'ship-101', fromStatus: 'PENDING_ASSIGN', toStatus: 'ASSIGNED',
            actorId: 'admin-1', reason: 'Initial assign', payload: { courierId: 'staff-1' },
            requestId: 'req-101', createdAt: new Date('2026-12-19T10:01:00.000Z')
        });

        const byStatus = await (await apiCall('GET', '/api/shipments?status=ASSIGNED', { token: adminToken })).json();
        assert.equal(byStatus.data.shipments.length, 1);
        assert.equal(byStatus.data.shipments[0].id, 'ship-101');

        const byCourier = await (await apiCall('GET', '/api/shipments?courierId=staff-1', { token: adminToken })).json();
        assert.equal(byCourier.data.shipments.length, 1);
        assert.equal(byCourier.data.shipments[0].id, 'ship-101');

        const byDate = await (await apiCall('GET', '/api/shipments?date=2026-12-20', { token: adminToken })).json();
        assert.equal(byDate.data.shipments.length, 1);
        assert.equal(byDate.data.shipments[0].id, 'ship-102');

        const detailRes = await apiCall('GET', '/api/shipments/ship-101', { token: adminToken });
        assert.equal(detailRes.status, 200);
        const detail = await detailRes.json();
        assert.equal(detail.data.shipment.id, 'ship-101');
        assert.equal(detail.data.shipment.events.length, 1);
        assert.equal(detail.data.shipment.events[0].requestId, 'req-101');

        const missingRes = await apiCall('GET', '/api/shipments/does-not-exist', { token: adminToken });
        assert.equal(missingRes.status, 404);
    });
});

// Transferred from shipment-state-machine.test.cjs
describe('Shipment State Machine', () => {
    const {
        SHIPMENT_STATUSES,
        SHIPMENT_TRANSITIONS,
        DEFAULT_MAX_DELIVERY_ATTEMPTS,
        isTerminalShipmentStatus,
        isActiveShipmentStatus,
        canCreateShipment,
        assertCanCreateShipment,
        canTransitionShipment,
        assertShipmentTransition,
        getAllowedNextStatuses,
        resolveCancelShipmentTarget
    } = require('../src/modules/shipment/shipment-state-machine');

    test('allows declared transitions, rejects undeclared/self/terminal exits, and flags terminal statuses', () => {
        for (const from of SHIPMENT_STATUSES) {
            for (const to of SHIPMENT_TRANSITIONS[from]) {
                const res = canTransitionShipment(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 });
                assert.equal(res.allowed, true, `Expected ${from} -> ${to} to be allowed`);
                assert.doesNotThrow(() =>
                    assertShipmentTransition(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 })
                );
            }
            const allowedSet = new Set(SHIPMENT_TRANSITIONS[from]);
            for (const to of SHIPMENT_STATUSES) {
                if (allowedSet.has(to)) continue;
                const res = canTransitionShipment(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 });
                assert.equal(res.allowed, false, `Expected ${from} -> ${to} to be rejected`);
                assert.throws(
                    () => assertShipmentTransition(from, to, { attemptCount: 1, maxDeliveryAttempts: 3 }),
                    (err) => err.statusCode === 409 && typeof err.code === 'string'
                );
            }
        }
        for (const status of ['DELIVERED', 'RETURNED', 'CANCELLED']) {
            assert.equal(isTerminalShipmentStatus(status), true);
            assert.equal(isActiveShipmentStatus(status), false);
            assert.deepEqual(getAllowedNextStatuses(status), []);
        }
        for (const status of ['PENDING_ASSIGN', 'ASSIGNED', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERY_FAILED', 'RETURNING']) {
            assert.equal(isTerminalShipmentStatus(status), false);
            assert.equal(isActiveShipmentStatus(status), true);
        }
    });

    test('enforces creation eligibility for ready orders, payment methods/statuses, and active shipment uniqueness', () => {
        for (const status of ['PREPARING', 'COMPLETED']) {
            for (const paymentStatus of ['PENDING', 'PAID']) {
                assert.equal(canCreateShipment({ status, paymentMethod: 'CASH', paymentStatus }).allowed, true);
                assert.doesNotThrow(() => assertCanCreateShipment({ status, paymentMethod: 'CASH', paymentStatus }));
            }
            for (const paymentMethod of ['BANK_TRANSFER', 'VIET_QR', 'MOMO']) {
                assert.equal(canCreateShipment({ status, paymentMethod, paymentStatus: 'PAID' }).allowed, true);
                assert.doesNotThrow(() => assertCanCreateShipment({ status, paymentMethod, paymentStatus: 'PAID' }));
            }
        }
        for (const status of ['PENDING', 'PROCESSING', 'CANCELLED']) {
            const res = canCreateShipment({ status, paymentMethod: 'CASH', paymentStatus: 'PENDING' });
            assert.equal(res.allowed, false);
            assert.equal(res.code, 'ORDER_NOT_READY_FOR_SHIPMENT');
            assert.throws(
                () => assertCanCreateShipment({ status, paymentMethod: 'CASH', paymentStatus: 'PENDING' }),
                (err) => err.statusCode === 409 && err.code === 'ORDER_NOT_READY_FOR_SHIPMENT'
            );
        }
        for (const paymentMethod of ['BANK_TRANSFER', 'VIET_QR', 'MOMO']) {
            for (const paymentStatus of ['PENDING', 'FAILED', 'REFUNDED']) {
                const res = canCreateShipment({ status: 'COMPLETED', paymentMethod, paymentStatus });
                assert.equal(res.allowed, false);
                assert.equal(res.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');
            }
        }
        for (const paymentStatus of ['FAILED', 'REFUNDED']) {
            const res = canCreateShipment({ status: 'COMPLETED', paymentMethod: 'CASH', paymentStatus });
            assert.equal(res.allowed, false);
            assert.equal(res.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');
        }
        const missingMethod = canCreateShipment({ status: 'COMPLETED', paymentMethod: null, paymentStatus: 'PAID' });
        assert.equal(missingMethod.allowed, false);
        assert.equal(missingMethod.code, 'ORDER_PAYMENT_NOT_ELIGIBLE');

        const dup = canCreateShipment({
            status: 'COMPLETED', paymentMethod: 'CASH', paymentStatus: 'PENDING', hasActiveShipment: true
        });
        assert.equal(dup.allowed, false);
        assert.equal(dup.code, 'ACTIVE_SHIPMENT_EXISTS');
    });

    test('enforces cancel/return target rules and max delivery attempt limits', () => {
        assert.equal(resolveCancelShipmentTarget('PENDING_ASSIGN'), 'CANCELLED');
        assert.equal(resolveCancelShipmentTarget('ASSIGNED'), 'CANCELLED');
        assert.doesNotThrow(() => assertShipmentTransition('PENDING_ASSIGN', 'CANCELLED'));
        assert.doesNotThrow(() => assertShipmentTransition('ASSIGNED', 'CANCELLED'));

        for (const status of ['PICKED_UP', 'IN_TRANSIT', 'DELIVERY_FAILED']) {
            assert.equal(resolveCancelShipmentTarget(status), 'RETURNING');
            assert.doesNotThrow(() => assertShipmentTransition(status, 'RETURNING'));
            const directCancel = canTransitionShipment(status, 'CANCELLED');
            assert.equal(directCancel.allowed, false);
            assert.equal(directCancel.code, 'CANCEL_REQUIRES_RETURNING');
            assert.throws(
                () => assertShipmentTransition(status, 'CANCELLED'),
                (err) => err.statusCode === 409 && err.code === 'CANCEL_REQUIRES_RETURNING'
            );
        }
        for (const status of ['DELIVERED', 'RETURNING', 'RETURNED', 'CANCELLED']) {
            assert.throws(
                () => resolveCancelShipmentTarget(status),
                (err) => err.statusCode === 409 && err.code === 'CANNOT_CANCEL_SHIPMENT'
            );
        }

        const max = DEFAULT_MAX_DELIVERY_ATTEMPTS;
        assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount: max - 1, maxDeliveryAttempts: max }), [
            'ASSIGNED', 'IN_TRANSIT', 'RETURNING'
        ]);
        assert.doesNotThrow(() => assertShipmentTransition('DELIVERY_FAILED', 'ASSIGNED', { attemptCount: max - 1, maxDeliveryAttempts: max }));
        assert.doesNotThrow(() => assertShipmentTransition('DELIVERY_FAILED', 'IN_TRANSIT', { attemptCount: max - 1, maxDeliveryAttempts: max }));

        for (const attemptCount of [max, max + 1]) {
            assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount }), ['RETURNING']);
            for (const target of ['ASSIGNED', 'IN_TRANSIT']) {
                const res = canTransitionShipment('DELIVERY_FAILED', target, { attemptCount });
                assert.equal(res.allowed, false);
                assert.equal(res.code, 'MAX_DELIVERY_ATTEMPTS_EXCEEDED');
                assert.throws(
                    () => assertShipmentTransition('DELIVERY_FAILED', target, { attemptCount }),
                    (err) => err.statusCode === 409 && err.code === 'MAX_DELIVERY_ATTEMPTS_EXCEEDED'
                );
            }
            assert.doesNotThrow(() => assertShipmentTransition('DELIVERY_FAILED', 'RETURNING', { attemptCount }));
        }

        assert.deepEqual(getAllowedNextStatuses('DELIVERY_FAILED', { attemptCount: 1, maxDeliveryAttempts: 1 }), ['RETURNING']);
        assert.throws(
            () => canTransitionShipment('DELIVERY_FAILED', 'RETURNING', { attemptCount: -1 }),
            (err) => err.statusCode === 400 && err.code === 'INVALID_ATTEMPT_CONFIG'
        );
        assert.throws(
            () => canTransitionShipment('DELIVERY_FAILED', 'RETURNING', { maxDeliveryAttempts: 0 }),
            (err) => err.statusCode === 400 && err.code === 'INVALID_ATTEMPT_CONFIG'
        );
    });
});
