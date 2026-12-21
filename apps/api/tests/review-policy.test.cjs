'use strict';

const assert = require('node:assert/strict');
const { describe, test } = require('node:test');

require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });

const {
    REVIEW_EDIT_WINDOW_DAYS,
    REVIEW_EDIT_WINDOW_MS,
    isValidReviewRating,
    validateReviewRating,
    assertValidReviewRating,
    isOrderEligibleForReview,
    canCreateReview,
    assertCanCreateReview,
    canEditReview,
    assertCanEditReview
} = require('../src/modules/review/review-policy');

const makeCreateInput = (overrides = {}) => ({
    actorUserId: 'user-1',
    order: {
        id: 'order-1',
        userId: 'user-1',
        status: 'COMPLETED',
        shipments: []
    },
    orderItem: {
        id: 'item-1',
        orderId: 'order-1',
        productId: 'prod-1'
    },
    productId: 'prod-1',
    existingReviewForOrderItem: false,
    rating: 5,
    ...overrides
});

const makeEditInput = (overrides = {}) => {
    const createdAt = new Date('2026-12-10T10:00:00.000Z');
    const now = new Date('2026-12-12T10:00:00.000Z');
    return {
        actorUserId: 'user-1',
        review: {
            userId: 'user-1',
            status: 'PUBLISHED',
            createdAt,
            editedAt: null
        },
        rating: 4,
        now,
        ...overrides
    };
};

describe('Review Policy - Rating Validation', () => {
    test('accepts integer ratings 1 through 5', () => {
        for (const rating of [1, 2, 3, 4, 5]) {
            assert.equal(isValidReviewRating(rating), true);
            assert.equal(validateReviewRating(rating).allowed, true);
            assert.doesNotThrow(() => assertValidReviewRating(rating));
        }
    });

    test('rejects ratings outside 1..5 or non-integers', () => {
        for (const rating of [0, -1, 6, 4.5, NaN, Infinity, '5', null, undefined]) {
            assert.equal(isValidReviewRating(rating), false);
            const res = validateReviewRating(rating);
            assert.equal(res.allowed, false);
            assert.equal(res.statusCode, 400);
            assert.equal(res.code, 'INVALID_REVIEW_RATING');
            assert.throws(
                () => assertValidReviewRating(rating),
                (err) => err.statusCode === 400 && err.code === 'INVALID_REVIEW_RATING'
            );
        }
    });
});

describe('Review Policy - Create Review (Verified Purchase)', () => {
    test('allows creating review when order is COMPLETED, owner matches, item belongs to order, not reviewed yet', () => {
        const input = makeCreateInput();
        assert.equal(canCreateReview(input).allowed, true);
        assert.doesNotThrow(() => assertCanCreateReview(input));
    });

    test('allows creating review when order is not COMPLETED yet but has a DELIVERED shipment', () => {
        const input = makeCreateInput({
            order: {
                id: 'order-1',
                userId: 'user-1',
                status: 'PREPARING',
                shipments: [{ status: 'DELIVERY_FAILED' }, { status: 'DELIVERED' }]
            }
        });
        assert.equal(isOrderEligibleForReview(input.order), true);
        assert.equal(canCreateReview(input).allowed, true);
        assert.doesNotThrow(() => assertCanCreateReview(input));
    });

    test('blocks review when order is not COMPLETED and has no DELIVERED shipment', () => {
        for (const status of ['PENDING', 'PROCESSING', 'PREPARING', 'CANCELLED']) {
            const input = makeCreateInput({
                order: {
                    id: 'order-1',
                    userId: 'user-1',
                    status,
                    shipments: [{ status: 'IN_TRANSIT' }]
                }
            });
            const res = canCreateReview(input);
            assert.equal(res.allowed, false);
            assert.equal(res.statusCode, 409);
            assert.equal(res.code, 'REVIEW_ORDER_NOT_ELIGIBLE');
            assert.throws(
                () => assertCanCreateReview(input),
                (err) => err.statusCode === 409 && err.code === 'REVIEW_ORDER_NOT_ELIGIBLE'
            );
        }
    });

    test('blocks review when order is CANCELLED even if shipment list contains DELIVERED', () => {
        const input = makeCreateInput({
            order: {
                id: 'order-1',
                userId: 'user-1',
                status: 'CANCELLED',
                shipments: [{ status: 'DELIVERED' }]
            }
        });
        const res = canCreateReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.code, 'REVIEW_ORDER_NOT_ELIGIBLE');
    });

    test('blocks review when actor is not the order owner', () => {
        const input = makeCreateInput({ actorUserId: 'user-other' });
        const res = canCreateReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 403);
        assert.equal(res.code, 'REVIEW_ORDER_FORBIDDEN');
        assert.throws(
            () => assertCanCreateReview(input),
            (err) => err.statusCode === 403 && err.code === 'REVIEW_ORDER_FORBIDDEN'
        );
    });

    test('blocks review when orderItem does not belong to order', () => {
        const input = makeCreateInput({
            orderItem: { id: 'item-2', orderId: 'order-other', productId: 'prod-1' }
        });
        const res = canCreateReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 400);
        assert.equal(res.code, 'REVIEW_ORDER_ITEM_MISMATCH');
    });

    test('blocks review when productId does not match orderItem.productId', () => {
        const input = makeCreateInput({ productId: 'prod-other' });
        const res = canCreateReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 400);
        assert.equal(res.code, 'REVIEW_PRODUCT_MISMATCH');
    });

    test('blocks review when orderItem already has a review (duplicate orderItemId)', () => {
        const input = makeCreateInput({ existingReviewForOrderItem: true });
        const res = canCreateReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 409);
        assert.equal(res.code, 'REVIEW_ALREADY_EXISTS');
        assert.throws(
            () => assertCanCreateReview(input),
            (err) => err.statusCode === 409 && err.code === 'REVIEW_ALREADY_EXISTS'
        );
    });

    test('blocks review when rating is out of 1..5 range', () => {
        for (const rating of [0, 6, 3.5]) {
            const input = makeCreateInput({ rating });
            const res = canCreateReview(input);
            assert.equal(res.allowed, false);
            assert.equal(res.statusCode, 400);
            assert.equal(res.code, 'INVALID_REVIEW_RATING');
        }
    });
});

describe('Review Policy - Edit Review Rules', () => {
    test('allows editing within 7 days when owner matches, not HIDDEN, and not edited yet', () => {
        const input = makeEditInput();
        assert.equal(canEditReview(input).allowed, true);
        assert.doesNotThrow(() => assertCanEditReview(input));
    });

    test('allows editing at exact 7-day boundary and for PENDING status', () => {
        const createdAt = new Date('2026-12-10T10:00:00.000Z');
        const exactBoundary = new Date(createdAt.getTime() + REVIEW_EDIT_WINDOW_MS);
        const input = makeEditInput({
            review: {
                userId: 'user-1',
                status: 'PENDING',
                createdAt,
                editedAt: null
            },
            now: exactBoundary
        });
        assert.equal(REVIEW_EDIT_WINDOW_DAYS, 7);
        assert.equal(canEditReview(input).allowed, true);
        assert.doesNotThrow(() => assertCanEditReview(input));
    });

    test('blocks editing after 7 days (1ms past window)', () => {
        const createdAt = new Date('2026-12-10T10:00:00.000Z');
        const pastBoundary = new Date(createdAt.getTime() + REVIEW_EDIT_WINDOW_MS + 1);
        const input = makeEditInput({
            review: {
                userId: 'user-1',
                status: 'PUBLISHED',
                createdAt,
                editedAt: null
            },
            now: pastBoundary
        });
        const res = canEditReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 409);
        assert.equal(res.code, 'REVIEW_EDIT_WINDOW_EXPIRED');
        assert.throws(
            () => assertCanEditReview(input),
            (err) => err.statusCode === 409 && err.code === 'REVIEW_EDIT_WINDOW_EXPIRED'
        );
    });

    test('blocks editing when review is HIDDEN', () => {
        const input = makeEditInput({
            review: {
                userId: 'user-1',
                status: 'HIDDEN',
                createdAt: new Date('2026-12-10T10:00:00.000Z'),
                editedAt: null
            }
        });
        const res = canEditReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 409);
        assert.equal(res.code, 'REVIEW_HIDDEN_CANNOT_EDIT');
    });

    test('blocks editing when review has already been edited once', () => {
        const input = makeEditInput({
            review: {
                userId: 'user-1',
                status: 'PUBLISHED',
                createdAt: new Date('2026-12-10T10:00:00.000Z'),
                editedAt: new Date('2026-12-11T10:00:00.000Z')
            }
        });
        const res = canEditReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 409);
        assert.equal(res.code, 'REVIEW_EDIT_LIMIT_EXCEEDED');
    });

    test('blocks editing when actor is not the review author', () => {
        const input = makeEditInput({ actorUserId: 'user-other' });
        const res = canEditReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 403);
        assert.equal(res.code, 'REVIEW_EDIT_FORBIDDEN');
    });

    test('blocks editing when new rating is outside 1..5', () => {
        const input = makeEditInput({ rating: 0 });
        const res = canEditReview(input);
        assert.equal(res.allowed, false);
        assert.equal(res.statusCode, 400);
        assert.equal(res.code, 'INVALID_REVIEW_RATING');
    });
});
