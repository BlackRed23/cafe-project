'use strict';

// Run from repository root: node --test apps/api/tests/review-admin-moderation.test.cjs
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
const testSecret = 'review-admin-moderation-test-secret';

let users = [];
let products = [];
let reviews = [];
let moderationLogs = [];
let transactionCount = 0;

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
    if (include.moderationLogs) {
        out.moderationLogs = moderationLogs
            .filter((log) => log.reviewId === review.id)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .map((log) => ({ ...log }));
    }
    return out;
};

const matchesStringFilter = (value, filter) => {
    if (typeof value !== 'string') return false;
    if (filter?.contains !== undefined) {
        return value.toLowerCase().includes(String(filter.contains).toLowerCase());
    }
    return value === filter;
};

const filterReviews = (where = {}) =>
    reviews.filter((r) => {
        if (where.productId !== undefined && r.productId !== where.productId) return false;
        if (where.status !== undefined && r.status !== where.status) return false;
        if (where.rating !== undefined && r.rating !== where.rating) return false;
        if (where.shopReply === null && r.shopReply !== null) return false;
        if (where.shopReply?.not === null && r.shopReply === null) return false;

        if (Array.isArray(where.OR) && where.OR.length > 0) {
            const product = products.find((p) => p.id === r.productId);
            const user = users.find((u) => u.id === r.userId);
            const matchedOr = where.OR.some((clause) => {
                if (clause.comment) return matchesStringFilter(r.comment, clause.comment);
                if (clause.shopReply) return matchesStringFilter(r.shopReply, clause.shopReply);
                if (clause.orderId) return matchesStringFilter(r.orderId, clause.orderId);
                if (clause.product?.name) return matchesStringFilter(product?.name, clause.product.name);
                if (clause.user?.name) return matchesStringFilter(user?.name, clause.user.name);
                if (clause.user?.email) return matchesStringFilter(user?.email, clause.user.email);
                return false;
            });
            if (!matchedOr) return false;
        }
        return true;
    });

const prismaMock = {
    async $transaction(fn) {
        transactionCount += 1;
        return fn(prismaMock);
    },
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
    productReview: {
        async findUnique({ where, include, select }) {
            const rev = reviews.find((r) => r.id === where.id);
            if (!rev) return null;
            if (select) {
                const picked = {};
                for (const key of Object.keys(select)) {
                    if (select[key]) picked[key] = rev[key];
                }
                return picked;
            }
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
        },
        async update({ where, data, include }) {
            const rev = reviews.find((r) => r.id === where.id);
            if (!rev) throw new Error('Record not found');
            if (data.status !== undefined) rev.status = data.status;
            if (data.hiddenReason !== undefined) rev.hiddenReason = data.hiddenReason;
            if (data.shopReply !== undefined) rev.shopReply = data.shopReply;
            if (data.repliedById !== undefined) rev.repliedById = data.repliedById;
            if (data.repliedAt !== undefined) rev.repliedAt = data.repliedAt;
            rev.updatedAt = new Date();
            return enrichReview(rev, include);
        }
    },
    reviewModerationLog: {
        async create({ data }) {
            const created = {
                id: `mlog-${moderationLogs.length + 1}`,
                reviewId: data.reviewId,
                actorId: data.actorId,
                fromStatus: data.fromStatus,
                toStatus: data.toStatus,
                reason: data.reason ?? null,
                createdAt: new Date(Date.now() + moderationLogs.length)
            };
            moderationLogs.push(created);
            return { ...created };
        }
    }
};

let app;
let adminToken;
let staffToken;
let customerToken;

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
    app.use('/api/admin/reviews', reviewModule.adminReviewRoutes);
    app.use(errorHandler);
});

after(() => {
    Module._load = originalLoad;
});

beforeEach(() => {
    transactionCount = 0;
    moderationLogs = [];

    users = [
        { id: 'admin-1', email: 'admin@cafe.local', name: 'Quản trị viên', avatar: null, role: 'ADMIN', isActive: true },
        { id: 'staff-1', email: 'staff@cafe.local', name: 'Nhân viên A', avatar: null, role: 'STAFF', isActive: true },
        { id: 'cust-1', email: 'alice@cafe.local', name: 'Alice Nguyen', avatar: null, role: 'CUSTOMER', isActive: true },
        { id: 'cust-2', email: 'bob@cafe.local', name: 'Bob Tran', avatar: null, role: 'CUSTOMER', isActive: true }
    ];
    adminToken = signToken(users[0]);
    staffToken = signToken(users[1]);
    customerToken = signToken(users[2]);

    products = [
        { id: 'prod-1', name: 'Cà phê sữa đá', imageUrl: null },
        { id: 'prod-2', name: 'Trà đào cam sả', imageUrl: null }
    ];

    reviews = [
        {
            id: 'rev-1',
            productId: 'prod-1',
            orderId: 'ord-100',
            orderItemId: 'oi-100',
            userId: 'cust-1',
            rating: 5,
            comment: 'Cà phê thơm đậm đà',
            status: 'PUBLISHED',
            isVerifiedPurchase: true,
            shopReply: 'Cảm ơn Alice đã ủng hộ quán!',
            repliedById: 'staff-1',
            repliedAt: new Date('2026-12-20T09:00:00.000Z'),
            hiddenReason: null,
            editedAt: null,
            createdAt: new Date('2026-12-20T08:00:00.000Z'),
            updatedAt: new Date('2026-12-20T09:00:00.000Z')
        },
        {
            id: 'rev-2',
            productId: 'prod-2',
            orderId: 'ord-101',
            orderItemId: 'oi-101',
            userId: 'cust-2',
            rating: 2,
            comment: 'Hơi ngọt và giao hơi chậm',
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
            id: 'rev-3',
            productId: 'prod-1',
            orderId: 'ord-102',
            orderItemId: 'oi-102',
            userId: 'cust-2',
            rating: 1,
            comment: 'Spam link quảng cáo',
            status: 'HIDDEN',
            isVerifiedPurchase: true,
            shopReply: null,
            repliedById: null,
            repliedAt: null,
            hiddenReason: 'Chứa nội dung spam',
            editedAt: null,
            createdAt: new Date('2026-12-20T11:00:00.000Z'),
            updatedAt: new Date('2026-12-20T11:00:00.000Z')
        }
    ];
});

describe('Admin Review RBAC', () => {
    test('enforces role boundaries for list, status moderation, and reply', async () => {
        // Unauthenticated
        assert.equal((await apiCall('GET', '/api/admin/reviews')).status, 401);

        // CUSTOMER blocked on all admin endpoints
        assert.equal((await apiCall('GET', '/api/admin/reviews', { token: customerToken })).status, 403);
        assert.equal(
            (
                await apiCall('PATCH', '/api/admin/reviews/rev-2/status', {
                    token: customerToken,
                    body: { status: 'HIDDEN', reason: 'Spam' }
                })
            ).status,
            403
        );
        assert.equal(
            (
                await apiCall('POST', '/api/admin/reviews/rev-2/reply', {
                    token: customerToken,
                    body: { shopReply: 'Xin lỗi bạn' }
                })
            ).status,
            403
        );

        // STAFF allowed on GET and POST reply, but blocked on PATCH status
        assert.equal((await apiCall('GET', '/api/admin/reviews', { token: staffToken })).status, 200);
        assert.equal(
            (
                await apiCall('PATCH', '/api/admin/reviews/rev-2/status', {
                    token: staffToken,
                    body: { status: 'HIDDEN', reason: 'Vi phạm' }
                })
            ).status,
            403
        );
        assert.equal(
            (
                await apiCall('POST', '/api/admin/reviews/rev-2/reply', {
                    token: staffToken,
                    body: { shopReply: 'Quán xin tiếp thu góp ý ạ.' }
                })
            ).status,
            200
        );
    });
});

describe('Admin Review Listing & Filters (GET /api/admin/reviews)', () => {
    test('filters by status, rating, productId, hasReply, and search keyword', async () => {
        const resHidden = await apiCall('GET', '/api/admin/reviews?status=HIDDEN', { token: adminToken });
        assert.equal(resHidden.status, 200);
        assert.deepEqual(resHidden.body.data.reviews.map((r) => r.id), ['rev-3']);

        const resHasReplyTrue = await apiCall('GET', '/api/admin/reviews?hasReply=true', { token: adminToken });
        assert.equal(resHasReplyTrue.status, 200);
        assert.deepEqual(resHasReplyTrue.body.data.reviews.map((r) => r.id), ['rev-1']);

        const resHasReplyFalse = await apiCall('GET', '/api/admin/reviews?hasReply=false', { token: adminToken });
        assert.equal(resHasReplyFalse.status, 200);
        assert.deepEqual(resHasReplyFalse.body.data.reviews.map((r) => r.id), ['rev-3', 'rev-2']);

        const resProductAndRating = await apiCall(
            'GET',
            '/api/admin/reviews?productId=prod-2&rating=2',
            { token: adminToken }
        );
        assert.equal(resProductAndRating.status, 200);
        assert.deepEqual(resProductAndRating.body.data.reviews.map((r) => r.id), ['rev-2']);

        const resSearchProduct = await apiCall(
            'GET',
            `/api/admin/reviews?search=${encodeURIComponent('Trà đào')}`,
            { token: staffToken }
        );
        assert.equal(resSearchProduct.status, 200);
        assert.deepEqual(resSearchProduct.body.data.reviews.map((r) => r.id), ['rev-2']);

        const resSearchKeyword = await apiCall(
            'GET',
            `/api/admin/reviews?search=${encodeURIComponent('alice@cafe.local')}`,
            { token: adminToken }
        );
        assert.equal(resSearchKeyword.status, 200);
        assert.deepEqual(resSearchKeyword.body.data.reviews.map((r) => r.id), ['rev-1']);
    });
});

describe('Admin Moderation Status & Append-Only Log (PATCH /api/admin/reviews/:id/status)', () => {
    test('requires reason when hiding a review', async () => {
        const resMissing = await apiCall('PATCH', '/api/admin/reviews/rev-2/status', {
            token: adminToken,
            body: { status: 'HIDDEN' }
        });
        assert.equal(resMissing.status, 400);

        const resBlank = await apiCall('PATCH', '/api/admin/reviews/rev-2/status', {
            token: adminToken,
            body: { status: 'HIDDEN', reason: '   ' }
        });
        assert.equal(resBlank.status, 400);
    });

    test('toggles PUBLISHED <-> HIDDEN inside transaction, appends ReviewModerationLog, and updates public view', async () => {
        // Hide rev-1
        const hideRes = await apiCall('PATCH', '/api/admin/reviews/rev-1/status', {
            token: adminToken,
            body: { status: 'HIDDEN', reason: 'Ngôn từ không phù hợp' }
        });

        assert.equal(hideRes.status, 200);
        assert.equal(transactionCount, 1);
        assert.equal(hideRes.body.data.review.status, 'HIDDEN');
        assert.equal(hideRes.body.data.review.hiddenReason, 'Ngôn từ không phù hợp');
        assert.equal(hideRes.body.data.moderationLog.fromStatus, 'PUBLISHED');
        assert.equal(hideRes.body.data.moderationLog.toStatus, 'HIDDEN');
        assert.equal(hideRes.body.data.moderationLog.actorId, 'admin-1');
        assert.equal(hideRes.body.data.moderationLog.reason, 'Ngôn từ không phù hợp');
        assert.equal(hideRes.body.data.review.moderationLogs.length, 1);

        // Public summary for prod-1 now has 0 published reviews
        const publicAfterHide = await apiCall('GET', '/api/products/prod-1/reviews');
        assert.equal(publicAfterHide.status, 200);
        assert.equal(publicAfterHide.body.data.summary.totalReviews, 0);

        // No-op transition HIDDEN -> HIDDEN rejected with 409
        const noopRes = await apiCall('PATCH', '/api/admin/reviews/rev-1/status', {
            token: adminToken,
            body: { status: 'HIDDEN', reason: 'Lần 2' }
        });
        assert.equal(noopRes.status, 409);
        assert.equal(noopRes.body.code, 'REVIEW_STATUS_UNCHANGED');
        assert.equal(moderationLogs.length, 1);

        // Re-publish rev-1 (reason optional)
        const publishRes = await apiCall('PATCH', '/api/admin/reviews/rev-1/status', {
            token: adminToken,
            body: { status: 'PUBLISHED', reason: 'Đã xác minh lại' }
        });
        assert.equal(publishRes.status, 200);
        assert.equal(publishRes.body.data.review.status, 'PUBLISHED');
        assert.equal(publishRes.body.data.review.hiddenReason, null);
        assert.equal(publishRes.body.data.moderationLog.fromStatus, 'HIDDEN');
        assert.equal(publishRes.body.data.moderationLog.toStatus, 'PUBLISHED');
        assert.equal(moderationLogs.length, 2);
        assert.equal(publishRes.body.data.review.moderationLogs.length, 2);

        // Public summary for prod-1 restored to 1 published review (5 stars)
        const publicAfterRestore = await apiCall('GET', '/api/products/prod-1/reviews');
        assert.equal(publicAfterRestore.status, 200);
        assert.equal(publicAfterRestore.body.data.summary.totalReviews, 1);
        assert.equal(publicAfterRestore.body.data.summary.averageRating, 5);
    });
});

describe('Shop Reply (POST /api/admin/reviews/:id/reply)', () => {
    test('STAFF adds reply and ADMIN updates reply with repliedById and repliedAt', async () => {
        const staffReply = await apiCall('POST', '/api/admin/reviews/rev-2/reply', {
            token: staffToken,
            body: { shopReply: '  Cảm ơn bạn đã góp ý, quán sẽ điều chỉnh độ ngọt!  ' }
        });

        assert.equal(staffReply.status, 200);
        assert.equal(
            staffReply.body.data.review.shopReply,
            'Cảm ơn bạn đã góp ý, quán sẽ điều chỉnh độ ngọt!'
        );
        assert.equal(staffReply.body.data.review.repliedById, 'staff-1');
        assert.equal(staffReply.body.data.review.repliedBy.name, 'Nhân viên A');
        assert.ok(staffReply.body.data.review.repliedAt);

        const adminUpdateReply = await apiCall('POST', '/api/admin/reviews/rev-2/reply', {
            token: adminToken,
            body: { shopReply: 'Quán xin gửi voucher giảm giá cho lần tới ạ!' }
        });

        assert.equal(adminUpdateReply.status, 200);
        assert.equal(
            adminUpdateReply.body.data.review.shopReply,
            'Quán xin gửi voucher giảm giá cho lần tới ạ!'
        );
        assert.equal(adminUpdateReply.body.data.review.repliedById, 'admin-1');
        assert.equal(adminUpdateReply.body.data.review.repliedBy.name, 'Quản trị viên');
        assert.ok(adminUpdateReply.body.data.review.repliedAt);
    });

    test('rejects blank reply (400) and unknown review (404)', async () => {
        const blankRes = await apiCall('POST', '/api/admin/reviews/rev-2/reply', {
            token: adminToken,
            body: { shopReply: '   ' }
        });
        assert.equal(blankRes.status, 400);

        const notFoundRes = await apiCall('POST', '/api/admin/reviews/rev-missing/reply', {
            token: adminToken,
            body: { shopReply: 'Xin chào' }
        });
        assert.equal(notFoundRes.status, 404);
    });
});
