import { HttpError } from '../../common/http-error';

export const REVIEW_STATUSES = ['PENDING', 'PUBLISHED', 'HIDDEN'] as const;
export type ReviewStatusLike = (typeof REVIEW_STATUSES)[number];

export type OrderStatusLike = 'PENDING' | 'PROCESSING' | 'PREPARING' | 'COMPLETED' | 'CANCELLED';
export type ShipmentStatusLike =
    | 'PENDING_ASSIGN'
    | 'ASSIGNED'
    | 'PICKED_UP'
    | 'IN_TRANSIT'
    | 'DELIVERED'
    | 'DELIVERY_FAILED'
    | 'RETURNING'
    | 'RETURNED'
    | 'CANCELLED';

export const MIN_REVIEW_RATING = 1;
export const MAX_REVIEW_RATING = 5;
export const REVIEW_EDIT_WINDOW_DAYS = 7;
export const REVIEW_EDIT_WINDOW_MS = REVIEW_EDIT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
export const MAX_REVIEW_EDIT_COUNT = 1;

export type ReviewGuardResult =
    | { allowed: true }
    | { allowed: false; statusCode: number; code: string; message: string };

export interface ReviewOrderLike {
    id: string;
    userId: string;
    status: OrderStatusLike;
    shipments?: ReadonlyArray<{ status: ShipmentStatusLike }>;
}

export interface ReviewOrderItemLike {
    id: string;
    orderId: string;
    productId: string;
}

export interface CreateReviewPolicyInput {
    actorUserId: string;
    order: ReviewOrderLike;
    orderItem: ReviewOrderItemLike;
    productId?: string;
    existingReviewForOrderItem?: boolean;
    rating: unknown;
}

export interface EditableReviewLike {
    userId: string;
    status: ReviewStatusLike;
    createdAt: Date | string;
    editedAt: Date | string | null;
}

export interface EditReviewPolicyInput {
    actorUserId: string;
    review: EditableReviewLike;
    rating?: unknown;
    now?: Date;
    editWindowDays?: number;
}

const toTimestampMs = (value: Date | string): number => {
    const date = value instanceof Date ? value : new Date(value);
    return date.getTime();
};

export const isValidReviewRating = (rating: unknown): rating is number =>
    typeof rating === 'number' &&
    Number.isInteger(rating) &&
    rating >= MIN_REVIEW_RATING &&
    rating <= MAX_REVIEW_RATING;

export const validateReviewRating = (rating: unknown): ReviewGuardResult => {
    if (!isValidReviewRating(rating)) {
        return {
            allowed: false,
            statusCode: 400,
            code: 'INVALID_REVIEW_RATING',
            message: `Số sao đánh giá phải là số nguyên từ ${MIN_REVIEW_RATING} đến ${MAX_REVIEW_RATING}.`
        };
    }

    return { allowed: true };
};

export const assertValidReviewRating = (rating: unknown): void => {
    const result = validateReviewRating(rating);
    if (!result.allowed) {
        throw new HttpError(result.statusCode, result.message, result.code);
    }
};

export const isOrderEligibleForReview = (order: Pick<ReviewOrderLike, 'status' | 'shipments'>): boolean => {
    if (order.status === 'COMPLETED') {
        return true;
    }

    if (order.status === 'CANCELLED') {
        return false;
    }

    return Boolean(order.shipments?.some((shipment) => shipment.status === 'DELIVERED'));
};

export const canCreateReview = (input: CreateReviewPolicyInput): ReviewGuardResult => {
    const ratingCheck = validateReviewRating(input.rating);
    if (!ratingCheck.allowed) {
        return ratingCheck;
    }

    if (input.order.userId !== input.actorUserId) {
        return {
            allowed: false,
            statusCode: 403,
            code: 'REVIEW_ORDER_FORBIDDEN',
            message: 'Bạn không có quyền đánh giá đơn hàng này.'
        };
    }

    if (input.orderItem.orderId !== input.order.id) {
        return {
            allowed: false,
            statusCode: 400,
            code: 'REVIEW_ORDER_ITEM_MISMATCH',
            message: 'Món được chọn không thuộc đơn hàng này.'
        };
    }

    if (input.productId !== undefined && input.orderItem.productId !== input.productId) {
        return {
            allowed: false,
            statusCode: 400,
            code: 'REVIEW_PRODUCT_MISMATCH',
            message: 'Sản phẩm đánh giá không khớp với mục trong đơn hàng.'
        };
    }

    if (!isOrderEligibleForReview(input.order)) {
        return {
            allowed: false,
            statusCode: 409,
            code: 'REVIEW_ORDER_NOT_ELIGIBLE',
            message: 'Chỉ có thể đánh giá sau khi đơn hàng đã hoàn thành hoặc giao hàng thành công.'
        };
    }

    if (input.existingReviewForOrderItem) {
        return {
            allowed: false,
            statusCode: 409,
            code: 'REVIEW_ALREADY_EXISTS',
            message: 'Món này trong đơn hàng đã được đánh giá.'
        };
    }

    return { allowed: true };
};

export const assertCanCreateReview = (input: CreateReviewPolicyInput): void => {
    const result = canCreateReview(input);
    if (!result.allowed) {
        throw new HttpError(result.statusCode, result.message, result.code);
    }
};

export const canEditReview = (input: EditReviewPolicyInput): ReviewGuardResult => {
    if (input.rating !== undefined) {
        const ratingCheck = validateReviewRating(input.rating);
        if (!ratingCheck.allowed) {
            return ratingCheck;
        }
    }

    if (input.review.userId !== input.actorUserId) {
        return {
            allowed: false,
            statusCode: 403,
            code: 'REVIEW_EDIT_FORBIDDEN',
            message: 'Bạn chỉ có thể chỉnh sửa đánh giá của chính mình.'
        };
    }

    if (input.review.status === 'HIDDEN') {
        return {
            allowed: false,
            statusCode: 409,
            code: 'REVIEW_HIDDEN_CANNOT_EDIT',
            message: 'Đánh giá đã bị ẩn nên không thể chỉnh sửa.'
        };
    }

    if (input.review.editedAt !== null) {
        return {
            allowed: false,
            statusCode: 409,
            code: 'REVIEW_EDIT_LIMIT_EXCEEDED',
            message: `Mỗi đánh giá chỉ được chỉnh sửa tối đa ${MAX_REVIEW_EDIT_COUNT} lần.`
        };
    }

    const editWindowDays = input.editWindowDays ?? REVIEW_EDIT_WINDOW_DAYS;
    if (!Number.isFinite(editWindowDays) || editWindowDays <= 0) {
        throw new HttpError(400, 'editWindowDays must be a positive number.', 'INVALID_EDIT_WINDOW_CONFIG');
    }

    const createdAtMs = toTimestampMs(input.review.createdAt);
    const nowMs = (input.now ?? new Date()).getTime();
    if (!Number.isFinite(createdAtMs) || !Number.isFinite(nowMs)) {
        return {
            allowed: false,
            statusCode: 400,
            code: 'INVALID_REVIEW_TIMESTAMP',
            message: 'Thời gian đánh giá không hợp lệ.'
        };
    }

    const editWindowMs = editWindowDays * 24 * 60 * 60 * 1000;
    if (nowMs - createdAtMs > editWindowMs) {
        return {
            allowed: false,
            statusCode: 409,
            code: 'REVIEW_EDIT_WINDOW_EXPIRED',
            message: `Đã quá thời hạn ${editWindowDays} ngày để chỉnh sửa đánh giá.`
        };
    }

    return { allowed: true };
};

export const assertCanEditReview = (input: EditReviewPolicyInput): void => {
    const result = canEditReview(input);
    if (!result.allowed) {
        throw new HttpError(result.statusCode, result.message, result.code);
    }
};
