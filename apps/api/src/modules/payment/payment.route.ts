import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    attestCashRefundHandler,
    confirmOrderVietQRDemoHandler,
    createPaymentUrlHandler,
    executeRefundHandler,
    findPaymentByOrder,
    getOrderVietQRHandler,
    getRefundHandler,
    getVietQRConfigHandler,
    markPaymentRefundedHandler,
    patchPaymentStatus,
    reconcilePaymentHandler,
    reconcileRefundHandler,
    requestRefundHandler,
    sepayWebhookHandler,
    vnpayIpnHandler
} from './payment.controller';
import {
    attestCashRefundSchema,
    createPaymentUrlSchema,
    markRefundedSchema,
    paymentStatusSchema,
    requestRefundSchema,
} from './payment.validator';

const router = Router();

// Public Webhook / IPN routes (No JWT required, protected by HMAC signature)
// Placed BEFORE parameterized routes like /:id/status
router.get('/webhook/vnpay-ipn', asyncHandler(vnpayIpnHandler));
router.post('/webhook/sepay', asyncHandler(sepayWebhookHandler));
router.get('/vietqr-config', asyncHandler(getVietQRConfigHandler));

// Authenticated routes
router.post('/create-url', authenticate, validateBody(createPaymentUrlSchema), asyncHandler(createPaymentUrlHandler));
router.get('/order/:orderId/vietqr', authenticate, asyncHandler(getOrderVietQRHandler));
router.post('/order/:orderId/vietqr/demo-confirm', authenticate, asyncHandler(confirmOrderVietQRDemoHandler));
router.get('/order/:orderId', authenticate, asyncHandler(findPaymentByOrder));
router.post('/:id/reconcile', authenticate, requireRole(['ADMIN']), asyncHandler(reconcilePaymentHandler));
router.post('/:id/refunds', authenticate, requireRole(['ADMIN']), validateBody(requestRefundSchema), asyncHandler(requestRefundHandler));
router.get('/:id/refunds/:refundId', authenticate, requireRole(['ADMIN']), asyncHandler(getRefundHandler));
router.post('/:id/refunds/:refundId/execute', authenticate, requireRole(['ADMIN']), asyncHandler(executeRefundHandler));
router.post('/:id/refunds/:refundId/reconcile', authenticate, requireRole(['ADMIN']), asyncHandler(reconcileRefundHandler));
router.post('/:id/refunds/:refundId/attest-cash', authenticate, requireRole(['ADMIN']), validateBody(attestCashRefundSchema), asyncHandler(attestCashRefundHandler));
router.post(
    '/:id/mark-refunded',
    authenticate,
    requireRole(['ADMIN']),
    validateBody(markRefundedSchema),
    asyncHandler(markPaymentRefundedHandler)
);
router.patch(
    '/:id/status',
    authenticate,
    requireRole(['ADMIN', 'STAFF']),
    validateBody(paymentStatusSchema),
    asyncHandler(patchPaymentStatus)
);

export default router;
