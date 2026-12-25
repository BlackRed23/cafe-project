import type { Request, Response } from 'express';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { attestCashPaymentRefund, getPaymentRefund, requestPaymentRefund } from './payment-refund.service';
import {
    confirmOrderVietQRDemo,
    getOrderVietQR,
    getPaymentByOrderId,
    getVietQRConfig,
    markPaymentRefunded,
    processSepayWebhook,
    type SepayWebhookPayload,
    updatePaymentStatus
} from './payment.service';
import type {
    AttestCashRefundInput,
    MarkRefundedInput,
    PaymentStatusInput,
    RequestRefundInput
} from './payment.validator';

export const findPaymentByOrder = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const payment = await getPaymentByOrderId(req.params.orderId, req.user);
    sendSuccess(res, 200, 'Get payment successfully.', { payment });
};

export const patchPaymentStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const payment = await updatePaymentStatus(req.params.id, req.body as PaymentStatusInput, req.user);
    sendSuccess(res, 200, 'Update payment successfully.', { payment });
};

export const markPaymentRefundedHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const payment = await markPaymentRefunded(req.params.id, req.body as MarkRefundedInput, req.user);
    sendSuccess(res, 200, 'Đã xác nhận hoàn tiền thành công.', { payment });
};


export const sepayWebhookHandler = async (req: Request, res: Response): Promise<void> => {
    const payload = (req.body ?? {}) as SepayWebhookPayload;
    const result = await processSepayWebhook(payload, req.headers as Record<string, unknown>);
    res.status(result.statusCode).json(result.body);
};

export const getVietQRConfigHandler = async (_req: Request, res: Response): Promise<void> => {
    const config = await getVietQRConfig();
    sendSuccess(res, 200, 'Get VietQR config successfully.', config);
};

export const getOrderVietQRHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await getOrderVietQR(req.params.orderId, req.user);
    sendSuccess(res, 200, 'Get VietQR payment info successfully.', result);
};

export const confirmOrderVietQRDemoHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await confirmOrderVietQRDemo(req.params.orderId, req.user);
    sendSuccess(res, 200, 'Xác nhận thanh toán VietQR (Demo/Test) thành công.', result);
};
export const requestRefundHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const refund = await requestPaymentRefund(req.params.id, req.body as RequestRefundInput, req.user);
    sendSuccess(res, 200, 'Refund request recorded; no funds moved.', { refund });
};

export const getRefundHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const refund = await getPaymentRefund(req.params.id, req.params.refundId, req.user);
    sendSuccess(res, 200, 'Refund ledger.', { refund });
};

export const attestCashRefundHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const refund = await attestCashPaymentRefund(req.params.id, req.params.refundId,
        req.body as AttestCashRefundInput, req.user);
    sendSuccess(res, 200, 'Admin đã xác nhận biên nhận hoàn tiền CASH.', { refund });
};
