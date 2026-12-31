const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { harness } = require('./product-test-harness.cjs');
const { request } = require('./in-process-http.cjs');

const SECRET = 'product-acceptance-test-secret-only';

test('TC_PAY_03 RBAC: STAFF and CUSTOMER receive 403 on all refund endpoints; ADMIN is authorized', async () => {
    const users = {
        admin_1: { id: 'admin_1', email: 'admin@example.com', name: 'Admin', role: 'ADMIN', isActive: true },
        staff_1: { id: 'staff_1', email: 'staff@example.com', name: 'Staff', role: 'STAFF', isActive: true },
        cust_1: { id: 'cust_1', email: 'cust@example.com', name: 'Customer', role: 'CUSTOMER', isActive: true }
    };

    const paymentRow = {
        id: 'pay_1',
        orderId: 'ord_1',
        method: 'CASH',
        merchantRef: null,
        providerTxnId: null,
        attemptNo: 1,
        amount: 50000,
        status: 'PAID',
        failureCode: 'REFUND_REQUIRED',
        failureMessage: null,
        paidAt: new Date('2026-12-30T00:00:00.000Z'),
        expiresAt: null,
        createdAt: new Date('2026-12-30T00:00:00.000Z'),
        updatedAt: new Date('2026-12-30T00:00:00.000Z'),
        order: { id: 'ord_1', userId: 'cust_1', status: 'CANCELLED', user: { id: 'cust_1', name: 'Customer', email: 'cust@example.com' } }
    };

    const db = {
        user: {
            findUnique: async ({ where }) => users[where.id] ?? null
        },
        payment: {
            findUnique: async ({ where }) => (where.id === 'pay_1' ? { ...paymentRow } : null),
            update: async ({ where, data }) => ({ ...paymentRow, id: where.id, status: data.status })
        },
        order: {
            update: async () => ({})
        },
        $transaction: async (fn) =>
            fn({
                $queryRaw: async () => [{ id: 'ord_1' }],
                payment: {
                    findUniqueOrThrow: async () => ({ orderId: 'ord_1' }),
                    findUnique: async () => ({ ...paymentRow }),
                    update: async ({ data }) => ({ ...paymentRow, status: data.status })
                },
                order: {
                    update: async () => ({})
                }
            })
    };

    const h = harness(db);
    const paymentRoutes = h.load('modules/payment/payment.route.ts').default;
    const { errorHandler } = h.load('common/error-handler.ts');

    const app = express();
    app.use(express.json());
    app.use('/api/payments', paymentRoutes);
    app.use(errorHandler);

    const makeHeaders = (userId) => ({
        authorization: `Bearer ${jwt.sign({ id: userId, role: users[userId].role, email: users[userId].email }, SECRET)}`,
        'content-type': 'application/json'
    });

    const refundEndpoints = [
        {
            method: 'POST',
            path: '/api/payments/pay_1/refunds',
            body: JSON.stringify({
                requestId: 'ref_test_12345678',
                amount: '50000',
                reason: 'Khách hủy đơn sau thanh toán',
                approvalRef: 'ADMIN-APPROVE-001'
            })
        },
        {
            method: 'GET',
            path: '/api/payments/pay_1/refunds/refund_1'
        },
        {
            method: 'POST',
            path: '/api/payments/pay_1/refunds/refund_1/attest-cash',
            body: JSON.stringify({ receiptRef: 'CASH-RCPT-001' })
        },
        {
            method: 'POST',
            path: '/api/payments/pay_1/mark-refunded',
            body: JSON.stringify({ note: 'Hoàn tiền mặt cho khách' })
        },
        {
            method: 'PATCH',
            path: '/api/payments/pay_1/status',
            body: JSON.stringify({ status: 'REFUNDED', note: 'Thử hoàn tiền' })
        }
    ];

    for (const roleUser of ['staff_1', 'cust_1']) {
        for (const ep of refundEndpoints) {
            const res = await request(app, ep.path, {
                method: ep.method,
                headers: makeHeaders(roleUser),
                body: ep.body
            });
            assert.equal(
                res.status,
                403,
                `Expected 403 for ${users[roleUser].role} on ${ep.method} ${ep.path}, got ${res.status}`
            );
        }
    }

    // ADMIN can mark-refunded on PAID + REFUND_REQUIRED payment
    const adminRes = await request(app, '/api/payments/pay_1/mark-refunded', {
        method: 'POST',
        headers: makeHeaders('admin_1'),
        body: JSON.stringify({ note: 'Admin xác nhận đã hoàn tiền mặt' })
    });
    assert.equal(adminRes.status, 200);
    const adminBody = await adminRes.json();
    assert.equal(adminBody.data.payment.status, 'REFUNDED');
});
