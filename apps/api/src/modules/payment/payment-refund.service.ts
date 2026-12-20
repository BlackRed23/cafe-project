import { PaymentMethod, PaymentRefundStatus } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import type { JwtUserPayload } from '../auth/auth.service';
import { paymentRefundRepository } from './payment-refund.repository';
import { paymentRepository } from './payment.repository';
import { queryProviderRefund, submitProviderRefund } from './payment-provider';
import type { AttestCashRefundInput, RequestRefundInput } from './payment.validator';

const adminOnly = (user: JwtUserPayload) => {
    if (user.role !== 'ADMIN') throw new HttpError(403, 'Chỉ ADMIN được quản lý hoàn tiền.');
};

export const requestPaymentRefund = async (paymentId: string, input: RequestRefundInput, user: JwtUserPayload) => {
    adminOnly(user);
    return paymentRefundRepository.request({ paymentId, ...input, actorId: user.id });
};

export const getPaymentRefund = async (paymentId: string, refundId: string, user: JwtUserPayload) => {
    adminOnly(user);
    const refund = await paymentRefundRepository.get(paymentId, refundId);
    if (!refund) throw new HttpError(404, 'Không tìm thấy refund.');
    return refund;
};

export const executePaymentRefund = async (paymentId: string, refundId: string, user: JwtUserPayload) => {
    adminOnly(user);
    const { refund, payment } = await paymentRefundRepository.beginDispatch(paymentId, refundId, user.id);
    try {
        if (!payment.providerTxnId || !payment.merchantRef || payment.method === PaymentMethod.CASH) {
            throw new HttpError(409, 'CASH cần bằng chứng trao trả trực tiếp; online cần định danh provider.');
        }
        const result = await submitProviderRefund({
            method: payment.method, merchantRef: payment.merchantRef,
            providerTxnId: payment.providerTxnId, refundId: refund.id, amount: refund.amount,
            originalAmount: payment.amount, requestPayload: payment.requestPayload
        });
        return paymentRefundRepository.recordProviderResult(refund.id, result, user.id);
    } catch (error) {
        // Timeout, crash or invalid provider response does NOT prove failure.
        await paymentRefundRepository.markTransportUnknown(refund.id, error);
        throw new HttpError(502, 'Chưa xác định kết quả hoàn tiền; cần đối soát trước khi thử lại.', 'REFUND_OUTCOME_UNKNOWN');
    }
};

export const reconcilePaymentRefund = async (paymentId: string, refundId: string, user: JwtUserPayload) => {
    adminOnly(user);
    const refund = await paymentRefundRepository.get(paymentId, refundId);
    if (!refund) throw new HttpError(404, 'Không tìm thấy refund.');
    if (![PaymentRefundStatus.PROCESSING, PaymentRefundStatus.UNKNOWN].includes(refund.status as 'PROCESSING' | 'UNKNOWN')) {
        throw new HttpError(409, 'Yêu cầu này chưa cần đối soát.');
    }
    // An in-flight process may still be calling the provider. Never race its request.
    if (refund.status === PaymentRefundStatus.PROCESSING && refund.startedAt &&
        Date.now() - refund.startedAt.getTime() < 90000) {
        throw new HttpError(409, 'Yêu cầu đang xử lý; chưa thể kết luận kết quả.');
    }
    const original = await paymentRepository.findById(paymentId);
    if (!original) throw new HttpError(404, 'Không tìm thấy payment gốc.');
    let outcome: Awaited<ReturnType<typeof queryProviderRefund>>;
    try {
        outcome = await queryProviderRefund({ method: original.method, refundId: refund.id, amount: refund.amount });
    } catch {
        throw new HttpError(502, 'Không có kết quả đối soát hoàn tiền đáng tin cậy.', 'REFUND_LOOKUP_UNKNOWN');
    }
    return paymentRefundRepository.recordProviderResult(refund.id, outcome, user.id);
};

export const attestCashPaymentRefund = async (
    paymentId: string, refundId: string, input: AttestCashRefundInput, user: JwtUserPayload
) => {
    adminOnly(user);
    return paymentRefundRepository.attestCashRefund(paymentId, refundId, input.receiptRef, user.id);
};

export interface ShipmentReturnRefundSuggestion {
    status: 'REQUESTED' | 'SUGGESTED';
    paymentId: string;
    orderId: string;
    shipmentId: string;
    amount: number;
    refundId: string | null;
    requestId: string;
    reason: string;
    note?: string;
}

export const suggestPaymentRefundForShipmentReturn = async (
    input: {
        paymentId: string;
        orderId: string;
        shipmentId: string;
        amount: number;
        requestId: string;
        reason: string;
    },
    user: JwtUserPayload
): Promise<ShipmentReturnRefundSuggestion> => {
    const refundRequestId = `shipment-return:${input.shipmentId}:${input.requestId}`.slice(0, 128);
    const roundedAmount = Math.round(input.amount);

    if (user.role === 'ADMIN' && roundedAmount > 0) {
        try {
            const refund = await requestPaymentRefund(
                input.paymentId,
                {
                    requestId: refundRequestId,
                    amount: String(roundedAmount),
                    reason: input.reason,
                    approvalRef: `SHIPMENT_RETURN:${input.shipmentId}`
                },
                user
            );
            return {
                status: 'REQUESTED',
                paymentId: input.paymentId,
                orderId: input.orderId,
                shipmentId: input.shipmentId,
                amount: roundedAmount,
                refundId: refund.id,
                requestId: refundRequestId,
                reason: input.reason
            };
        } catch (error) {
            if (error instanceof HttpError && error.code === 'REFUND_POLICY_DISABLED') {
                return {
                    status: 'SUGGESTED',
                    paymentId: input.paymentId,
                    orderId: input.orderId,
                    shipmentId: input.shipmentId,
                    amount: roundedAmount,
                    refundId: null,
                    requestId: refundRequestId,
                    reason: input.reason,
                    note: 'Chính sách hoàn tiền chưa kích hoạt; đã tạo gợi ý hoàn tiền chờ ADMIN xử lý.'
                };
            }
            throw error;
        }
    }

    return {
        status: 'SUGGESTED',
        paymentId: input.paymentId,
        orderId: input.orderId,
        shipmentId: input.shipmentId,
        amount: roundedAmount,
        refundId: null,
        requestId: refundRequestId,
        reason: input.reason,
        note: 'Đơn online đã thanh toán bị hoàn hàng; cần ADMIN phê duyệt hoàn tiền.'
    };
};
