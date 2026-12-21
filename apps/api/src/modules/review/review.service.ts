import { HttpError } from '../../common/http-error';
import type { JwtUserPayload } from '../auth/auth.types';
import { assertCanCreateReview, assertCanEditReview } from './review-policy';
import {
    createProductReviewRecord,
    findAdminReviews,
    findOrderItemForReview,
    findProductById,
    findPublishedProductReviews,
    findReviewableOrderItemsByUser,
    findReviewById,
    getPublishedProductReviewSummary,
    moderateReviewStatusTransaction,
    replyToReviewRecord,
    updateProductReviewRecord
} from './review.repository';
import type {
    AdminReviewsQueryInput,
    CreateReviewInput,
    ModerateReviewStatusInput,
    ProductReviewsQueryInput,
    ReplyReviewInput,
    UpdateReviewInput
} from './review.validator';

const normalizeComment = (comment: string | null | undefined): string | null => {
    if (comment === undefined || comment === null) return null;
    const trimmed = comment.trim();
    return trimmed.length > 0 ? trimmed : null;
};

const isPrismaUniqueViolation = (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002';

export const getProductReviews = async (
    productId: string,
    query: ProductReviewsQueryInput
) => {
    const product = await findProductById(productId);
    if (!product) {
        throw new HttpError(404, 'Không tìm thấy sản phẩm.', 'PRODUCT_NOT_FOUND');
    }

    const [{ reviews, total }, summary] = await Promise.all([
        findPublishedProductReviews(productId, {
            rating: query.rating,
            page: query.page,
            limit: query.limit
        }),
        getPublishedProductReviewSummary(productId)
    ]);

    const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

    return {
        reviews,
        summary,
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages
        }
    };
};

export const createReview = async (
    input: CreateReviewInput,
    actor: Pick<JwtUserPayload, 'id' | 'role'>
) => {
    const orderItem = await findOrderItemForReview(input.orderItemId);
    if (!orderItem) {
        throw new HttpError(404, 'Không tìm thấy mục đơn hàng để đánh giá.', 'ORDER_ITEM_NOT_FOUND');
    }

    assertCanCreateReview({
        actorUserId: actor.id,
        order: {
            id: orderItem.order.id,
            userId: orderItem.order.userId,
            status: orderItem.order.status,
            shipments: orderItem.order.shipments
        },
        orderItem: {
            id: orderItem.id,
            orderId: orderItem.orderId,
            productId: orderItem.productId
        },
        existingReviewForOrderItem: Boolean(orderItem.review),
        rating: input.rating
    });

    try {
        return await createProductReviewRecord({
            productId: orderItem.productId,
            orderId: orderItem.orderId,
            orderItemId: orderItem.id,
            userId: actor.id,
            rating: input.rating,
            comment: normalizeComment(input.comment),
            status: 'PUBLISHED',
            isVerifiedPurchase: true
        });
    } catch (error) {
        if (isPrismaUniqueViolation(error)) {
            throw new HttpError(
                409,
                'Món này trong đơn hàng đã được đánh giá.',
                'REVIEW_ALREADY_EXISTS'
            );
        }
        throw error;
    }
};

export const updateMyReview = async (
    reviewId: string,
    input: UpdateReviewInput,
    actor: Pick<JwtUserPayload, 'id' | 'role'>
) => {
    const existing = await findReviewById(reviewId);
    if (!existing) {
        throw new HttpError(404, 'Không tìm thấy đánh giá.', 'REVIEW_NOT_FOUND');
    }

    assertCanEditReview({
        actorUserId: actor.id,
        review: {
            userId: existing.userId,
            status: existing.status,
            createdAt: existing.createdAt,
            editedAt: existing.editedAt
        },
        rating: input.rating
    });

    const updatePayload: { rating?: number; comment?: string | null; editedAt: Date } = {
        editedAt: new Date()
    };

    if (input.rating !== undefined) {
        updatePayload.rating = input.rating;
    }
    if (input.comment !== undefined) {
        updatePayload.comment = normalizeComment(input.comment);
    }

    return updateProductReviewRecord(existing.id, updatePayload);
};

export const getMyReviewableItems = async (actor: Pick<JwtUserPayload, 'id' | 'role'>) => {
    const items = await findReviewableOrderItemsByUser(actor.id);

    return items.map((item) => ({
        orderItemId: item.id,
        orderId: item.orderId,
        orderStatus: item.order.status,
        orderedAt: item.order.createdAt,
        productId: item.productId,
        productName: item.product.name,
        productImageUrl: item.product.imageUrl,
        quantity: item.quantity,
        price: item.price
    }));
};

export const getAdminReviews = async (query: AdminReviewsQueryInput) => {
    const { reviews, total } = await findAdminReviews({
        status: query.status,
        rating: query.rating,
        productId: query.productId,
        hasReply: query.hasReply,
        search: query.search,
        page: query.page,
        limit: query.limit
    });

    const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

    return {
        reviews,
        pagination: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages
        }
    };
};

export const moderateReviewStatus = async (
    reviewId: string,
    input: ModerateReviewStatusInput,
    actor: Pick<JwtUserPayload, 'id' | 'role'>
) => {
    const normalizedReason = normalizeComment(input.reason);
    if (input.status === 'HIDDEN' && !normalizedReason) {
        throw new HttpError(400, 'Cần cung cấp lý do (reason) khi ẩn đánh giá.', 'MODERATION_REASON_REQUIRED');
    }

    const result = await moderateReviewStatusTransaction({
        reviewId,
        actorId: actor.id,
        toStatus: input.status,
        reason: normalizedReason
    });

    if (!result.found) {
        throw new HttpError(404, 'Không tìm thấy đánh giá.', 'REVIEW_NOT_FOUND');
    }

    if (result.unchanged) {
        throw new HttpError(
            409,
            `Đánh giá đã ở trạng thái ${result.currentStatus}.`,
            'REVIEW_STATUS_UNCHANGED'
        );
    }

    return {
        review: result.review,
        moderationLog: result.moderationLog
    };
};

export const replyToReview = async (
    reviewId: string,
    input: ReplyReviewInput,
    actor: Pick<JwtUserPayload, 'id' | 'role'>
) => {
    const existing = await findReviewById(reviewId);
    if (!existing) {
        throw new HttpError(404, 'Không tìm thấy đánh giá.', 'REVIEW_NOT_FOUND');
    }

    const replyText = input.shopReply.trim();
    if (!replyText) {
        throw new HttpError(400, 'Nội dung phản hồi không được để trống.', 'INVALID_SHOP_REPLY');
    }

    return replyToReviewRecord({
        reviewId: existing.id,
        shopReply: replyText,
        repliedById: actor.id,
        repliedAt: new Date()
    });
};
