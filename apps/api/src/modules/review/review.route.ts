import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    listAdminReviews,
    listMyReviewableItems,
    listProductReviews,
    patchAdminReviewStatus,
    patchMyReview,
    postAdminReviewReply,
    storeReview
} from './review.controller';
import {
    createReviewSchema,
    moderateReviewStatusSchema,
    replyReviewSchema,
    updateReviewSchema
} from './review.validator';

const router = Router();

router.post(
    '/',
    authenticate,
    requireRole(['CUSTOMER']),
    validateBody(createReviewSchema),
    asyncHandler(storeReview)
);

router.patch(
    '/:id',
    authenticate,
    requireRole(['CUSTOMER']),
    validateBody(updateReviewSchema),
    asyncHandler(patchMyReview)
);

export const productReviewRoutes = Router();
productReviewRoutes.get('/:productId/reviews', asyncHandler(listProductReviews));

export const meReviewableRoutes = Router();
meReviewableRoutes.get(
    '/',
    authenticate,
    requireRole(['CUSTOMER']),
    asyncHandler(listMyReviewableItems)
);

export const adminReviewRoutes = Router();
adminReviewRoutes.get(
    '/',
    authenticate,
    requireRole(['ADMIN', 'STAFF']),
    asyncHandler(listAdminReviews)
);
adminReviewRoutes.patch(
    '/:id/status',
    authenticate,
    requireRole(['ADMIN']),
    validateBody(moderateReviewStatusSchema),
    asyncHandler(patchAdminReviewStatus)
);
adminReviewRoutes.post(
    '/:id/reply',
    authenticate,
    requireRole(['ADMIN', 'STAFF']),
    validateBody(replyReviewSchema),
    asyncHandler(postAdminReviewReply)
);

export default router;
