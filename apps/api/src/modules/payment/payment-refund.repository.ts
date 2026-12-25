import crypto from 'node:crypto';
import {
    PaymentMethod, PaymentRefundStatus, PaymentStatus, Prisma, TransactionStatus, prisma
} from '@cafe-project/database';
import { HttpError } from '../../common/http-error';

const lockOrder = async (tx: Prisma.TransactionClient, orderId: string) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
};

const policy = () => {
    const version = process.env.PAYMENT_REFUND_POLICY_VERSION?.trim();
    const max = process.env.PAYMENT_REFUND_MAX_VND?.trim();
    if (process.env.PAYMENT_REFUND_POLICY_ENABLED !== 'true' || !version || !max || !/^\d+$/.test(max) || Number(max) < 1) {
        throw new HttpError(403, 'Chưa kích hoạt chính sách hoàn tiền được phê duyệt.', 'REFUND_POLICY_DISABLED');
    }
    return { version, max: new Prisma.Decimal(max) };
};

const totalReserved = async (tx: Prisma.TransactionClient, paymentId: string, excludeId?: string) => {
    const result = await tx.paymentRefund.aggregate({ where: {
        paymentId, ...(excludeId ? { id: { not: excludeId } } : {}),
        status: { not: PaymentRefundStatus.FAILED }
    }, _sum: { amount: true } });
    return result._sum.amount ?? new Prisma.Decimal(0);
};

export const paymentRefundRepository = {
    async request(input: {
        paymentId: string; requestId: string; amount: string; reason: string; approvalRef: string; actorId: string;
    }) {
        const config = policy();
        const amount = new Prisma.Decimal(input.amount);
        if (!amount.isInteger() || amount.lessThanOrEqualTo(0) || amount.greaterThan(config.max)) {
            throw new HttpError(422, 'Số tiền hoàn phải là số VND nguyên dương trong hạn mức được duyệt.');
        }
        const hash = crypto.createHash('sha256').update(JSON.stringify({
            paymentId: input.paymentId, amount: amount.toFixed(0), reason: input.reason,
            approvalRef: input.approvalRef, policyVersion: config.version
        })).digest('hex');
        return prisma.$transaction(async tx => {
            const identity = await tx.payment.findUnique({ where: { id: input.paymentId }, select: { orderId: true } });
            if (!identity) throw new HttpError(404, 'Không tìm thấy payment.');
            await lockOrder(tx, identity.orderId);
            const existing = await tx.paymentRefund.findUnique({
                where: { paymentId_requestId: { paymentId: input.paymentId, requestId: input.requestId } }
            });
            if (existing) {
                if (existing.requestHash !== hash) throw new HttpError(409, 'requestId đã được sử dụng với nội dung khác.');
                return existing;
            }
            const payment = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId } });
            if (payment.status !== TransactionStatus.PAID) throw new HttpError(409, 'Chỉ cho phép tạo hoàn tiền cho payment đã nhận tiền.');
            if (payment.method !== PaymentMethod.CASH && payment.method !== PaymentMethod.VIET_QR) {
                throw new HttpError(409, 'Phương thức thanh toán chưa được hỗ trợ hoàn tiền.');
            }
            if (payment.method !== PaymentMethod.CASH && !payment.providerTxnId) {
                throw new HttpError(409, 'Thiếu bằng chứng giao dịch online đã nhận tiền.');
            }
            if ((await totalReserved(tx, payment.id)).plus(amount).greaterThan(payment.amount)) {
                throw new HttpError(409, 'Tổng số tiền hoàn và đang chờ hoàn vượt số tiền đã thanh toán.');
            }
            const refund = await tx.paymentRefund.create({ data: {
                paymentId: payment.id, requestId: input.requestId, requestHash: hash, amount,
                reason: input.reason, approvalRef: input.approvalRef, policyVersion: config.version,
                requestedBy: input.actorId,
                events: { create: { status: PaymentRefundStatus.REQUESTED, kind: 'REQUESTED', actorId: input.actorId,
                    detail: { policyVersion: config.version, approvalRef: input.approvalRef } } }
            } });
            return refund;
        });
    },

    async get(paymentId: string, refundId: string) {
        return prisma.paymentRefund.findFirst({ where: { id: refundId, paymentId }, include: { events: { orderBy: { createdAt: 'asc' } } } });
    },

    async attestCashRefund(paymentId: string, refundId: string, receiptRef: string, actorId: string) {
        const config = policy();
        return prisma.$transaction(async tx => {
            const payment = await tx.payment.findUnique({ where: { id: paymentId } });
            if (!payment) throw new HttpError(404, 'Không tìm thấy payment.');
            await lockOrder(tx, payment.orderId);
            const refund = await tx.paymentRefund.findFirst({ where: { id: refundId, paymentId } });
            if (!refund) throw new HttpError(404, 'Không tìm thấy refund.');
            if (payment.method !== PaymentMethod.CASH || payment.status !== TransactionStatus.PAID ||
                refund.status !== PaymentRefundStatus.REQUESTED || refund.policyVersion !== config.version) {
                throw new HttpError(409, 'Chỉ có thể xác nhận CASH đã nhận tiền, chưa ghi nhận hoàn và đúng chính sách.');
            }
            const reference = `CASH:${receiptRef}`;
            const reused = await tx.paymentRefund.findFirst({ where: { paymentId, providerRefundId: reference } });
            if (reused) throw new HttpError(409, 'Biên nhận hoàn tiền đã được ghi nhận trước đó.');
            const refundUpdated = await tx.paymentRefund.update({ where: { id: refund.id }, data: {
                status: PaymentRefundStatus.SUCCEEDED, providerRefundId: reference, providerCode: 'ADMIN_CASH_ATTESTED',
                completedAt: new Date()
            } });
            await tx.paymentRefundEvent.create({ data: {
                refundId: refund.id, status: PaymentRefundStatus.SUCCEEDED,
                kind: 'CASH_RECEIPT_ATTESTED', actorId, providerRef: reference,
                detail: { receiptRef, policyVersion: config.version, approvalRef: refund.approvalRef }
            } });
            const succeeded = await tx.paymentRefund.aggregate({ where: {
                paymentId, status: PaymentRefundStatus.SUCCEEDED
            }, _sum: { amount: true } });
            if ((succeeded._sum.amount ?? new Prisma.Decimal(0)).greaterThanOrEqualTo(payment.amount)) {
                await tx.payment.update({ where: { id: payment.id }, data: { status: TransactionStatus.REFUNDED } });
                const otherPaid = await tx.payment.count({ where: {
                    orderId: payment.orderId, id: { not: payment.id }, status: TransactionStatus.PAID
                } });
                if (otherPaid === 0) await tx.order.update({ where: { id: payment.orderId }, data: { paymentStatus: PaymentStatus.REFUNDED } });
            }
            return refundUpdated;
        });
    }
};
