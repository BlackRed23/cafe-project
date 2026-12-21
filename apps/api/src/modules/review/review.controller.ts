import type { Request, Response } from 'express';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import {
    createReview,
    getAdminReviews,
    getMyReviewableItems,
    getProductReviews,
    moderateReviewStatus,
    replyToReview,
    updateMyReview
} from './review.service';
import {
    adminReviewsQuerySchema,
    productReviewsQuerySchema,
    type CreateReviewInput,
    type ModerateReviewStatusInput,
    type ReplyReviewInput,
    type UpdateReviewInput
} from './review.validator';

export const listProductReviews = async (req: Request, res: Response): Promise<void> => {
    const parsed = productReviewsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid review query parameters.');
    }

    const result = await getProductReviews(req.params.productId, parsed.data);
    sendSuccess(res, 200, 'Get product reviews successfully.', result);
};

export const storeReview = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const review = await createReview(req.body as CreateReviewInput, req.user);
    sendSuccess(res, 201, 'Create review successfully.', { review });
};

export const patchMyReview = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const review = await updateMyReview(req.params.id, req.body as UpdateReviewInput, req.user);
    sendSuccess(res, 200, 'Update review successfully.', { review });
};

export const listMyReviewableItems = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const items = await getMyReviewableItems(req.user);
    sendSuccess(res, 200, 'Get reviewable items successfully.', { items });
};

export const listAdminReviews = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = adminReviewsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
        return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid admin review filters.');
    }

    const result = await getAdminReviews(parsed.data);
    sendSuccess(res, 200, 'Get admin reviews successfully.', result);
};

export const patchAdminReviewStatus = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await moderateReviewStatus(
        req.params.id,
        req.body as ModerateReviewStatusInput,
        req.user
    );
    sendSuccess(res, 200, 'Update review status successfully.', result);
};

export const postAdminReviewReply = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const review = await replyToReview(req.params.id, req.body as ReplyReviewInput, req.user);
    sendSuccess(res, 200, 'Reply to review successfully.', { review });
};
