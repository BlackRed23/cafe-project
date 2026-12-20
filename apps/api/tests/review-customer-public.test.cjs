'use strict';

// Run from repository root: node --test apps/api/tests/review-customer-public.test.cjs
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
const testSecret = 'review-customer-public-test-secret';

let users = [];
let products = [];
let orders = [];
let orderItems = [];
let shipments = [];
let reviews = [];

const enrichReview = (review, include = {}) => {
    const out = { ...review };
    if (include.user) {
        const user = users.find((u) => u.id === review.userId) ?? null;
        out.user = user ? { id: user.id, name: user.name, avatar: user.avatar ?? null } : null;
    }
    if (include.product) {
        const product = products.find((p) => p.id === review.productId) ?? null;
        out.product = product
            ? { id: product.id, name: product.name, imageUrl: product.imageUrl ?? null }
            : null;
    }
    if (include.repliedBy) {
        const replier = review.repliedById
            ? users.find((u) => u.id === review.repliedById) ?? null
            : null;
        out.repliedBy = replier ? { id: replier.id, name: replier.name } : null;
    }
    return out;
};

const filterReviews = (where = {}) =>
    reviews.filter((r) => {
        if (where.productId !== undefined && r.productId !== where.productId) return false;
        if (where.status !== undefined && r.status !== where.status) return false;
        if (where.rating !== undefined && r.rating !== where.rating) return false;
        if (where.userId !== undefined && r.userId !== where.userId) return false;
        return true;
    });

const prismaMock = {
    user: {
        async findUnique({ where }) {
            return users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null;
        }
    },
    product: {
        async findUnique({ where }) {
            const p = products.find((item) => item.id === where.id);
            return p ? { ...p } : null;
        }
    },
    orderItem: {
        async findUnique({ where, include }) {
            const item = orderItems.find((oi) => oi.id === where.id);
            if (!item) return null;
            const out = { ...item };
            if (include?.order) {
                const order = orders.find((o) => o.id === item.orderId) ?? null;
                out.order = order
                    ? {
                          ...order,
                          shipments: shipments
                              .filter((s) => s.orderId === order.id)
                              .map((s) => ({ status: s.status }))
                      }
                    : null;
            }
            if (include?.product) {
                const product = products.find((p) => p.id === item.productId) ?? null;
                out.product = product ? { ...product } : null;
            }
            if (include?.review) {
                const rev = reviews.find((r) => r.orderItemId === item.id) ?? null;
                out.review = rev ? { id: rev.id } : null;
            }
            return out;
        },
        async findMany({ where, orderBy, include }) {
            let matched = orderItems.filter((item) => {
                const order = orders.find((o) => o.id === item.orderId);
                if (!order) return false;

                if (where?.review === null) {
                    const hasReview = reviews.some((r) => r.orderItemId === item.id);
                    if (hasReview) return false;
                }

                if (where?.order) {
                    if (where.order.userId && order.userId !== where.order.userId) return false;
                    if (Array.isArray(where.order.OR)) {
                        const ok = where.order.OR.some((branch) => {
                            if (branch.status === 'COMPLETED') {
                                return order.status === 'COMPLETED';
                            }
                            if (branch.status?.not && order.status === branch.status.not) {
                                return false;
                            }
                            if (branch.shipments?.some?.status) {
                                return shipments.some(
                                    (s) => s.orderId === order.id && s.status === branch.shipments.some.status
                                );
                            }
                            return false;
                        });
                        if (!ok) return false;
                    }
                }
                return true;
            });

            if (orderBy?.createdAt === 'desc') {
                matched = matched.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            }

            return matched.map((item) => {
                const out = { ...item };
                if (include?.product) {
                    const product = products.find((p) => p.id === item.productId) ?? null;
                    out.product = product ? { ...product } : null;
                }
                if (include?.order) {
                    const order = orders.find((o) => o.id === item.orderId) ?? null;
                    out.order = order ? { ...order } : null;
                }
                return out;
            });
        }
    },
    productReview: {
        async findUnique({ where, include }) {
            const rev = reviews.find((r) =>
                where.id ? r.id === where.id : r.orderItemId === where.orderItemId
            );
            return rev ? enrichReview(rev, include) : null;
        },
        async create({ data, include }) {
            if (reviews.some((r) => r.orderItemId === data.orderItemId)) {
                const err = new Error('Unique constraint failed on the fields: (`orderItemId`)');
                err.code = 'P2002';
                throw err;
            }
            const now = new Date();
            const created = {
                id: `rev-${reviews.length + 1}`,
                productId: data.productId,
                orderId: data.orderId,
                orderItemId: data.orderItemId,
                userId: data.userId,
                rating: data.rating,
                comment: data.comment ?? null,
                status: data.status ?? 'PUBLISHED',
                isVerifiedPurchase: data.isVerifiedPurchase ?? true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: now,
                updatedAt: now
            };
            reviews.push(created);
            return enrichReview(created, include);
        },
        async update({ where, data, include }) {
            const rev = reviews.find((r) => r.id === where.id);
            if (!rev) throw new Error('Record not found');
            if (data.rating !== undefined) rev.rating = data.rating;
            if (data.comment !== undefined) rev.comment = data.comment;
            if (data.editedAt !== undefined) rev.editedAt = data.editedAt;
            rev.updatedAt = new Date();
            return enrichReview(rev, include);
        },
        async findMany({ where, orderBy, skip = 0, take, include }) {
            let matched = filterReviews(where);
            if (orderBy?.createdAt === 'desc') {
                matched = matched.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
            }
            const sliced = take !== undefined ? matched.slice(skip, skip + take) : matched.slice(skip);
            return sliced.map((r) => enrichReview(r, include));
        },
        async count({ where }) {
            return filterReviews(where).length;
        },
        async groupBy({ where }) {
            const matched = filterReviews(where);
            const buckets = new Map();
            for (const r of matched) {
                buckets.set(r.rating, (buckets.get(r.rating) ?? 0) + 1);
            }
            return Array.from(buckets.entries()).map(([rating, count]) => ({
                rating,
                _count: { _all: count }
            }));
        }
    }
};

let app;
let customer1Token;
let customer2Token;
let adminToken;

const signToken = (user) =>
    jwt.sign({ id: user.id, email: user.email, role: user.role }, testSecret, { expiresIn: '1h' });

const apiCall = async (method, route, { token, body } = {}) => {
    const res = await request(app, route, {
        method,
        headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body !== undefined ? { 'content-type': 'application/json' } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let parsedBody = null;
    try {
        parsedBody = text ? JSON.parse(text) : null;
    } catch {
        parsedBody = text;
    }
    return { status: res.status, body: parsedBody };
};

before(() => {
    process.env.JWT_SECRET = testSecret;
    process.env.SECURITY_DENIAL_AUDIT_ENABLED = 'false';

    Module._load = function (req, parent, isMain) {
        if (req === '@cafe-project/database') {
            return {
                prisma: prismaMock,
                Prisma: {
                    PrismaClientKnownRequestError: Error,
                    PrismaClientValidationError: class PrismaClientValidationError extends Error {}
                },
                ReviewStatus: {
                    PENDING: 'PENDING',
                    PUBLISHED: 'PUBLISHED',
                    HIDDEN: 'HIDDEN'
                }
            };
        }
        return originalLoad.call(this, req, parent, isMain);
    };

    const reviewModule = require('../src/modules/review/review.route');
    const { errorHandler } = require('../src/common/error-handler');

    app = express();
    app.use(express.json());
    app.use('/api/products', reviewModule.productReviewRoutes);
    app.use('/api/reviews', reviewModule.default);
    app.use('/api/me/reviewable-items', reviewModule.meReviewableRoutes);
    app.use(errorHandler);
});

after(() => {
    Module._load = originalLoad;
});

beforeEach(() => {
    users = [
        { id: 'cust-1', email: 'c1@test.local', name: 'Alice', avatar: null, role: 'CUSTOMER', isActive: true },
        { id: 'cust-2', email: 'c2@test.local', name: 'Bob', avatar: null, role: 'CUSTOMER', isActive: true },
        { id: 'admin-1', email: 'admin@test.local', name: 'Admin', avatar: null, role: 'ADMIN', isActive: true }
    ];
    customer1Token = signToken(users[0]);
    customer2Token = signToken(users[1]);
    adminToken = signToken(users[2]);

    products = [
        { id: 'prod-1', name: 'Cà phê sữa đá', imageUrl: 'https://img/1.png', price: 35000 },
        { id: 'prod-2', name: 'Matcha Latte', imageUrl: 'https://img/2.png', price: 45000 }
    ];

    orders = [
        { id: 'ord-completed-c1', userId: 'cust-1', status: 'COMPLETED', createdAt: new Date('2026-12-18T10:00:00.000Z') },
        { id: 'ord-delivered-c1', userId: 'cust-1', status: 'PREPARING', createdAt: new Date('2026-12-19T10:00:00.000Z') },
        { id: 'ord-pending-c1', userId: 'cust-1', status: 'PENDING', createdAt: new Date('2026-12-20T10:00:00.000Z') },
        { id: 'ord-completed-c2', userId: 'cust-2', status: 'COMPLETED', createdAt: new Date('2026-12-18T11:00:00.000Z') }
    ];

    shipments = [
        { id: 'ship-1', orderId: 'ord-delivered-c1', status: 'DELIVERED' },
        { id: 'ship-2', orderId: 'ord-pending-c1', status: 'IN_TRANSIT' }
    ];

    orderItems = [
        { id: 'oi-1', orderId: 'ord-completed-c1', productId: 'prod-1', quantity: 2, price: 35000, createdAt: new Date('2026-12-18T10:00:00.000Z') },
        { id: 'oi-2', orderId: 'ord-delivered-c1', productId: 'prod-2', quantity: 1, price: 45000, createdAt: new Date('2026-12-19T10:00:00.000Z') },
        { id: 'oi-3', orderId: 'ord-pending-c1', productId: 'prod-1', quantity: 1, price: 35000, createdAt: new Date('2026-12-20T10:00:00.000Z') },
        { id: 'oi-4', orderId: 'ord-completed-c2', productId: 'prod-1', quantity: 1, price: 35000, createdAt: new Date('2026-12-18T11:00:00.000Z') }
    ];

    reviews = [];
});

describe('Customer Review Creation & Guards (POST /api/reviews)', () => {
    test('creates review for COMPLETED order item and blocks duplicate orderItemId', async () => {
        const res1 = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-1', rating: 5, comment: '  Rất ngon và đậm vị!  ' }
        });

        assert.equal(res1.status, 201);
        assert.equal(res1.body.data.review.productId, 'prod-1');
        assert.equal(res1.body.data.review.orderId, 'ord-completed-c1');
        assert.equal(res1.body.data.review.orderItemId, 'oi-1');
        assert.equal(res1.body.data.review.rating, 5);
        assert.equal(res1.body.data.review.comment, 'Rất ngon và đậm vị!');
        assert.equal(res1.body.data.review.status, 'PUBLISHED');
        assert.equal(res1.body.data.review.isVerifiedPurchase, true);

        const resDup = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-1', rating: 4, comment: 'Đánh giá lại' }
        });

        assert.equal(resDup.status, 409);
        assert.equal(resDup.body.code, 'REVIEW_ALREADY_EXISTS');
    });

    test('creates review for order with DELIVERED shipment', async () => {
        const res = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-2', rating: 4, comment: 'Giao nhanh' }
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.data.review.orderItemId, 'oi-2');
        assert.equal(res.body.data.review.productId, 'prod-2');
    });

    test('blocks customer from reviewing another user order', async () => {
        const res = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-4', rating: 1, comment: 'Review hộ' }
        });

        assert.equal(res.status, 403);
        assert.equal(res.body.code, 'REVIEW_ORDER_FORBIDDEN');
    });

    test('blocks review for non-completed and non-delivered order', async () => {
        const res = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-3', rating: 5 }
        });

        assert.equal(res.status, 409);
        assert.equal(res.body.code, 'REVIEW_ORDER_NOT_ELIGIBLE');
    });

    test('blocks non-CUSTOMER role from POST /api/reviews', async () => {
        const res = await apiCall('POST', '/api/reviews', {
            token: adminToken,
            body: { orderItemId: 'oi-1', rating: 5 }
        });

        assert.equal(res.status, 403);
    });
});

describe('Customer Review Editing (PATCH /api/reviews/:id)', () => {
    test('allows author to edit once within 7 days and blocks second edit', async () => {
        const created = await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-1', rating: 4, comment: 'Ổn' }
        });
        const reviewId = created.body.data.review.id;

        const edited = await apiCall('PATCH', `/api/reviews/${reviewId}`, {
            token: customer1Token,
            body: { rating: 5, comment: 'Uống lại thấy rất ngon' }
        });

        assert.equal(edited.status, 200);
        assert.equal(edited.body.data.review.rating, 5);
        assert.equal(edited.body.data.review.comment, 'Uống lại thấy rất ngon');
        assert.ok(edited.body.data.review.editedAt);

        const secondEdit = await apiCall('PATCH', `/api/reviews/${reviewId}`, {
            token: customer1Token,
            body: { rating: 3 }
        });

        assert.equal(secondEdit.status, 409);
        assert.equal(secondEdit.body.code, 'REVIEW_EDIT_LIMIT_EXCEEDED');
    });

    test('blocks editing another user review, HIDDEN review, or expired (>7d) review', async () => {
        reviews.push(
            {
                id: 'rev-c2',
                productId: 'prod-1',
                orderId: 'ord-completed-c2',
                orderItemId: 'oi-4',
                userId: 'cust-2',
                rating: 4,
                comment: 'Ok',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date(),
                updatedAt: new Date()
            },
            {
                id: 'rev-hidden',
                productId: 'prod-1',
                orderId: 'ord-completed-c1',
                orderItemId: 'oi-1',
                userId: 'cust-1',
                rating: 1,
                comment: 'Spam',
                status: 'HIDDEN',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: 'Spam',
                editedAt: null,
                createdAt: new Date(),
                updatedAt: new Date()
            },
            {
                id: 'rev-expired',
                productId: 'prod-2',
                orderId: 'ord-delivered-c1',
                orderItemId: 'oi-2',
                userId: 'cust-1',
                rating: 4,
                comment: 'Old',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
                updatedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
            }
        );

        const resOther = await apiCall('PATCH', '/api/reviews/rev-c2', {
            token: customer1Token,
            body: { rating: 1 }
        });
        assert.equal(resOther.status, 403);
        assert.equal(resOther.body.code, 'REVIEW_EDIT_FORBIDDEN');

        const resHidden = await apiCall('PATCH', '/api/reviews/rev-hidden', {
            token: customer1Token,
            body: { rating: 5 }
        });
        assert.equal(resHidden.status, 409);
        assert.equal(resHidden.body.code, 'REVIEW_HIDDEN_CANNOT_EDIT');

        const resExpired = await apiCall('PATCH', '/api/reviews/rev-expired', {
            token: customer1Token,
            body: { rating: 5 }
        });
        assert.equal(resExpired.status, 409);
        assert.equal(resExpired.body.code, 'REVIEW_EDIT_WINDOW_EXPIRED');
    });
});

describe('Reviewable Items (GET /api/me/reviewable-items)', () => {
    test('returns only unreviewed items from eligible orders of current customer', async () => {
        const resBefore = await apiCall('GET', '/api/me/reviewable-items', {
            token: customer1Token
        });
        assert.equal(resBefore.status, 200);
        const idsBefore = resBefore.body.data.items.map((item) => item.orderItemId);
        assert.deepEqual(idsBefore, ['oi-2', 'oi-1']);

        await apiCall('POST', '/api/reviews', {
            token: customer1Token,
            body: { orderItemId: 'oi-1', rating: 5 }
        });

        const resAfter = await apiCall('GET', '/api/me/reviewable-items', {
            token: customer1Token
        });
        assert.equal(resAfter.status, 200);
        const idsAfter = resAfter.body.data.items.map((item) => item.orderItemId);
        assert.deepEqual(idsAfter, ['oi-2']);
    });
});

describe('Public Product Reviews & Summary (GET /api/products/:productId/reviews)', () => {
    test('computes accurate summary over PUBLISHED reviews, supports rating filter and pagination', async () => {
        reviews.push(
            {
                id: 'r1',
                productId: 'prod-1',
                orderId: 'o1',
                orderItemId: 'oi-a',
                userId: 'cust-1',
                rating: 5,
                comment: 'Tuyệt vời 1',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date('2026-12-20T12:00:00.000Z'),
                updatedAt: new Date('2026-12-20T12:00:00.000Z')
            },
            {
                id: 'r2',
                productId: 'prod-1',
                orderId: 'o2',
                orderItemId: 'oi-b',
                userId: 'cust-2',
                rating: 5,
                comment: 'Tuyệt vời 2',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date('2026-12-20T11:00:00.000Z'),
                updatedAt: new Date('2026-12-20T11:00:00.000Z')
            },
            {
                id: 'r3',
                productId: 'prod-1',
                orderId: 'o3',
                orderItemId: 'oi-c',
                userId: 'cust-1',
                rating: 4,
                comment: 'Khá ngon',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date('2026-12-20T10:00:00.000Z'),
                updatedAt: new Date('2026-12-20T10:00:00.000Z')
            },
            {
                id: 'r4',
                productId: 'prod-1',
                orderId: 'o4',
                orderItemId: 'oi-d',
                userId: 'cust-2',
                rating: 2,
                comment: 'Hơi ngọt',
                status: 'PUBLISHED',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date('2026-12-20T09:00:00.000Z'),
                updatedAt: new Date('2026-12-20T09:00:00.000Z')
            },
            {
                id: 'r5-hidden',
                productId: 'prod-1',
                orderId: 'o5',
                orderItemId: 'oi-e',
                userId: 'cust-2',
                rating: 1,
                comment: 'Hidden spam',
                status: 'HIDDEN',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: 'Spam',
                editedAt: null,
                createdAt: new Date('2026-12-20T08:00:00.000Z'),
                updatedAt: new Date('2026-12-20T08:00:00.000Z')
            },
            {
                id: 'r6-pending',
                productId: 'prod-1',
                orderId: 'o6',
                orderItemId: 'oi-f',
                userId: 'cust-1',
                rating: 1,
                comment: 'Pending',
                status: 'PENDING',
                isVerifiedPurchase: true,
                shopReply: null,
                repliedById: null,
                repliedAt: null,
                hiddenReason: null,
                editedAt: null,
                createdAt: new Date('2026-12-20T07:00:00.000Z'),
                updatedAt: new Date('2026-12-20T07:00:00.000Z')
            }
        );

        // Unfiltered page 1 limit 2: total PUBLISHED = 4, average = (5+5+4+2)/4 = 4
        const resAll = await apiCall('GET', '/api/products/prod-1/reviews?page=1&limit=2');
        assert.equal(resAll.status, 200);
        assert.equal(resAll.body.data.reviews.length, 2);
        assert.deepEqual(
            resAll.body.data.reviews.map((r) => r.id),
            ['r1', 'r2']
        );
        assert.deepEqual(resAll.body.data.summary, {
            averageRating: 4,
            totalReviews: 4,
            distribution: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 2 }
        });
        assert.deepEqual(resAll.body.data.pagination, {
            page: 1,
            limit: 2,
            total: 4,
            totalPages: 2
        });

        // Filtered by rating=5: reviews has only 5-star items, summary still reflects all PUBLISHED
        const resFive = await apiCall('GET', '/api/products/prod-1/reviews?rating=5&page=1&limit=10');
        assert.equal(resFive.status, 200);
        assert.equal(resFive.body.data.reviews.length, 2);
        assert.equal(resFive.body.data.pagination.total, 2);
        assert.equal(resFive.body.data.summary.totalReviews, 4);
        assert.equal(resFive.body.data.summary.averageRating, 4);
    });

    test('returns 404 for unknown product and 400 for invalid rating filter', async () => {
        const res404 = await apiCall('GET', '/api/products/nonexistent/reviews');
        assert.equal(res404.status, 404);

        const res400 = await apiCall('GET', '/api/products/prod-1/reviews?rating=6');
        assert.equal(res400.status, 400);
    });
});
