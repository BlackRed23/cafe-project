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
export const MAX_REVIEW_EDIT_COUNT = 0;
export const REVIEW_EDIT_DISABLED_CODE = 'REVIEW_EDIT_DISABLED';
export const REVIEW_EDIT_DISABLED_MESSAGE = 'Đánh giá chỉ được gửi 1 lần và không thể chỉnh sửa.';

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

export const canEditReview = (input?: EditReviewPolicyInput): ReviewGuardResult => {
    void input;
    return {
        allowed: false,
        statusCode: 403,
        code: REVIEW_EDIT_DISABLED_CODE,
        message: REVIEW_EDIT_DISABLED_MESSAGE
    };
};

export const assertCanEditReview = (input?: EditReviewPolicyInput): never => {
    const result = canEditReview(input);
    if (!result.allowed) {
        throw new HttpError(result.statusCode, result.message, result.code);
    }
    throw new HttpError(403, REVIEW_EDIT_DISABLED_MESSAGE, REVIEW_EDIT_DISABLED_CODE);
};
