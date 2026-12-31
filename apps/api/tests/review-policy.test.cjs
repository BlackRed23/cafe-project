const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { harness } = require('./product-test-harness.cjs');
const { request } = require('./in-process-http.cjs');

const SECRET = 'product-acceptance-test-secret-only';

test('review-policy: allows first review and blocks duplicate review (409) and any edit (403)', () => {
    const h = harness({});
    const policy = h.load('modules/review/review-policy.ts');

    const first = policy.canCreateReview({
        actorUserId: 'cust_1',
        order: { id: 'ord_1', userId: 'cust_1', status: 'COMPLETED' },
        orderItem: { id: 'item_1', orderId: 'ord_1', productId: 'prod_1' },
        existingReviewForOrderItem: false,
        rating: 5
    });
    assert.deepEqual(first, { allowed: true });

    const duplicate = policy.canCreateReview({
        actorUserId: 'cust_1',
        order: { id: 'ord_1', userId: 'cust_1', status: 'COMPLETED' },
        orderItem: { id: 'item_1', orderId: 'ord_1', productId: 'prod_1' },
        existingReviewForOrderItem: true,
        rating: 4
    });
    assert.equal(duplicate.allowed, false);
    assert.equal(duplicate.statusCode, 409);
    assert.equal(duplicate.code, 'REVIEW_ALREADY_EXISTS');

    const editCheck = policy.canEditReview({
        actorUserId: 'cust_1',
        review: {
            userId: 'cust_1',
            status: 'PUBLISHED',
            createdAt: new Date(),
            editedAt: null
        },
        rating: 4
    });
    assert.equal(editCheck.allowed, false);
    assert.equal(editCheck.statusCode, 403);
    assert.equal(editCheck.code, 'REVIEW_EDIT_DISABLED');
    assert.equal(editCheck.message, 'Đánh giá chỉ được gửi 1 lần và không thể chỉnh sửa.');

    assert.throws(
        () => policy.assertCanEditReview(),
        (err) =>
            err.statusCode === 403 &&
            err.code === 'REVIEW_EDIT_DISABLED' &&
            err.message === 'Đánh giá chỉ được gửi 1 lần và không thể chỉnh sửa.'
    );
});

test('review routes: POST /api/reviews allows once then returns 409, PATCH /api/reviews/:id always returns 403', async () => {
    const reviews = new Map();
    const db = {
        user: {
            findUnique: async ({ where }) =>
                where.id === 'cust_1'
                    ? { id: 'cust_1', email: 'c@example.com', name: 'Customer', role: 'CUSTOMER', isActive: true }
                    : null
        },
        orderItem: {
            findUnique: async ({ where }) => {
                if (where.id !== 'item_1') return null;
                return {
                    id: 'item_1',
                    orderId: 'ord_1',
                    productId: 'prod_1',
                    order: { id: 'ord_1', userId: 'cust_1', status: 'COMPLETED', shipments: [] },
                    product: { id: 'prod_1', name: 'Cà phê sữa đá', imageUrl: null },
                    review: reviews.get('item_1') ? { id: reviews.get('item_1').id } : null
                };
            }
        },
        productReview: {
            create: async ({ data }) => {
                if (reviews.has(data.orderItemId)) {
                    const err = new Error('Unique constraint');
                    err.code = 'P2002';
                    throw err;
                }
                const record = {
                    id: 'rev_1',
                    ...data,
                    shopReply: null,
                    repliedById: null,
                    repliedAt: null,
                    hiddenReason: null,
                    editedAt: null,
                    createdAt: new Date('2026-12-30T00:00:00.000Z'),
                    updatedAt: new Date('2026-12-30T00:00:00.000Z'),
                    user: { id: 'cust_1', name: 'Customer', avatar: null },
                    product: { id: 'prod_1', name: 'Cà phê sữa đá', imageUrl: null },
                    repliedBy: null
                };
                reviews.set(data.orderItemId, record);
                return record;
            }
        }
    };

    const h = harness(db);
    const reviewRoutes = h.load('modules/review/review.route.ts').default;
    const { errorHandler } = h.load('common/error-handler.ts');

    const app = express();
    app.use(express.json());
    app.use('/api/reviews', reviewRoutes);
    app.use(errorHandler);

    const token = jwt.sign({ id: 'cust_1', role: 'CUSTOMER', email: 'c@example.com' }, SECRET);
    const authHeaders = {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json'
    };

    // 1st POST -> 201 Created
    const res1 = await request(app, '/api/reviews', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ orderItemId: 'item_1', rating: 5, comment: 'Rất ngon' })
    });
    assert.equal(res1.status, 201);
    const body1 = await res1.json();
    assert.equal(body1.data.review.id, 'rev_1');
    assert.equal(body1.data.review.rating, 5);

    // 2nd POST for same orderItemId -> 409 Conflict
    const res2 = await request(app, '/api/reviews', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ orderItemId: 'item_1', rating: 4, comment: 'Gửi lại' })
    });
    assert.equal(res2.status, 409);
    const body2 = await res2.json();
    assert.equal(body2.code, 'REVIEW_ALREADY_EXISTS');

    // PATCH with valid body -> 403 REVIEW_EDIT_DISABLED
    const res3 = await request(app, '/api/reviews/rev_1', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ rating: 3, comment: 'Sửa lại' })
    });
    assert.equal(res3.status, 403);
    const body3 = await res3.json();
    assert.equal(body3.code, 'REVIEW_EDIT_DISABLED');
    assert.equal(body3.message, 'Đánh giá chỉ được gửi 1 lần và không thể chỉnh sửa.');

    // PATCH with empty body -> still 403 REVIEW_EDIT_DISABLED
    const res4 = await request(app, '/api/reviews/rev_1', {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({})
    });
    assert.equal(res4.status, 403);
    const body4 = await res4.json();
    assert.equal(body4.code, 'REVIEW_EDIT_DISABLED');
});

test('order.service getMyOrders includes item.review (or null) for /my-orders persistence', async () => {
    const sampleReview = {
        id: 'rev_1',
        productId: 'prod_1',
        orderId: 'ord_1',
        orderItemId: 'item_1',
        userId: 'cust_1',
        rating: 5,
        comment: 'Tuyệt vời',
        status: 'PUBLISHED',
        isVerifiedPurchase: true,
        shopReply: null,
        repliedById: null,
        repliedAt: null,
        hiddenReason: null,
        createdAt: new Date('2026-12-30T00:00:00.000Z'),
        updatedAt: new Date('2026-12-30T00:00:00.000Z')
    };

    const db = {
        order: {
            findMany: async () => [
                {
                    id: 'ord_1',
                    userId: 'cust_1',
                    user: { id: 'cust_1', name: 'Customer', email: 'c@example.com' },
                    status: 'COMPLETED',
                    version: 1,
                    adjustmentTotal: 0,
                    totalAmount: 50000,
                    shippingFee: 0,
                    shippingZone: 'INNER',
                    paymentStatus: 'PAID',
                    paymentMethod: 'CASH',
                    shippingName: 'Customer',
                    shippingPhone: '0900000000',
                    shippingAddress: 'HCM',
                    note: null,
                    stockDeductedAt: null,
                    operations: [],
                    payments: [],
                    items: [
                        {
                            id: 'item_1',
                            orderId: 'ord_1',
                            productId: 'prod_1',
                            recipeId: null,
                            recipeVersion: null,
                            consumptionStatus: 'COMMITTED',
                            quantity: 1,
                            price: 30000,
                            replacedAt: null,
                            attemptType: 'ORIGINAL',
                            toppings: [],
                            product: { id: 'prod_1', name: 'Cà phê sữa', sku: 'CF01', servingUnit: 'ly', imageUrl: null },
                            review: sampleReview
                        },
                        {
                            id: 'item_2',
                            orderId: 'ord_1',
                            productId: 'prod_2',
                            recipeId: null,
                            recipeVersion: null,
                            consumptionStatus: 'COMMITTED',
                            quantity: 1,
                            price: 20000,
                            replacedAt: null,
                            attemptType: 'ORIGINAL',
                            toppings: [],
                            product: { id: 'prod_2', name: 'Trà đào', sku: 'TD01', servingUnit: 'ly', imageUrl: null },
                            review: null
                        }
                    ],
                    createdAt: new Date('2026-12-29T00:00:00.000Z'),
                    updatedAt: new Date('2026-12-30T00:00:00.000Z')
                }
            ]
        }
    };

    const h = harness(db);
    const { getMyOrders } = h.load('modules/order/order.service.ts');
    const orders = await getMyOrders('cust_1');

    assert.equal(orders.length, 1);
    assert.equal(orders[0].items.length, 2);
    assert.deepEqual(orders[0].items[0].review, sampleReview);
    assert.equal(orders[0].items[1].review, null);
});
