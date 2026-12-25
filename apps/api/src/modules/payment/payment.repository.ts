import {
    CallbackStatus,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    TransactionStatus,
    prisma,
    Prisma
} from '@cafe-project/database';
import { HttpError } from '../../common/http-error';

const paymentInclude = {
    order: { include: { user: { select: { id: true, name: true, email: true } } } }
} satisfies Prisma.PaymentInclude;

export type PaymentRecord = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

export interface ManualPaymentAuditEntry {
    by: string;
    from: TransactionStatus;
    to: TransactionStatus;
    at: string;
    note?: string | null;
}

export const MAX_VIETQR_EXPIRE_MINUTES = 5;

export const resolveVietQRPaymentExpireMinutes = (rawEnvValue?: string): number => {
    const parsed = Number(rawEnvValue ?? process.env.VIETQR_PAYMENT_EXPIRE_MINUTES ?? MAX_VIETQR_EXPIRE_MINUTES);
    if (!Number.isFinite(parsed) || parsed < 1) {
        return MAX_VIETQR_EXPIRE_MINUTES;
    }
    return Math.min(MAX_VIETQR_EXPIRE_MINUTES, Math.floor(parsed));
};

export const appendManualPaymentAudit = (
    existingPayload: Prisma.JsonValue | null | undefined,
    entry: ManualPaymentAuditEntry
): Prisma.InputJsonValue => {
    const baseObj =
        existingPayload && typeof existingPayload === 'object' && !Array.isArray(existingPayload)
            ? { ...(existingPayload as Record<string, unknown>) }
            : {};
    const prevList = Array.isArray(baseObj.manualUpdates) ? [...baseObj.manualUpdates] : [];
    prevList.push(entry);
    return {
        ...baseObj,
        manualUpdates: prevList
    } as unknown as Prisma.InputJsonValue;
};

const mapTransactionToOrderPaymentStatus = (status: TransactionStatus): PaymentStatus => {
    switch (status) {
        case TransactionStatus.PAID:
            return PaymentStatus.PAID;
        case TransactionStatus.REFUNDED:
            return PaymentStatus.REFUNDED;
        case TransactionStatus.FAILED:
        case TransactionStatus.CANCELLED:
        case TransactionStatus.EXPIRED:
            return PaymentStatus.FAILED;
        default:
            return PaymentStatus.PENDING;
    }
};

export const paymentRepository = {
    async findLatestByOrderId(orderId: string): Promise<PaymentRecord | null> {
        return prisma.payment.findFirst({
            where: { orderId },
            orderBy: [{ attemptNo: 'desc' }, { createdAt: 'desc' }],
            include: paymentInclude
        });
    },

    async findByOrderId(orderId: string): Promise<PaymentRecord | null> {
        return this.findLatestByOrderId(orderId);
    },

    async findById(id: string): Promise<PaymentRecord | null> {
        return prisma.payment.findUnique({ where: { id }, include: paymentInclude });
    },

    async findByMerchantRefAndMethod(merchantRef: string, method: PaymentMethod): Promise<PaymentRecord | null> {
        return prisma.payment.findFirst({
            where: { merchantRef, method },
            orderBy: [{ attemptNo: 'desc' }, { createdAt: 'desc' }],
            include: paymentInclude
        });
    },

    async findByProviderTxnId(providerTxnId: string): Promise<PaymentRecord | null> {
        return prisma.payment.findUnique({
            where: { providerTxnId },
            include: paymentInclude
        });
    },

    async createCallbackLog(input: {
        method: PaymentMethod;
        providerEventId: string | null;
        eventType?: string;
        paymentId?: string | null;
        signatureValid: boolean;
        rawPayload: Prisma.InputJsonValue;
        headers?: Prisma.InputJsonValue;
        status: CallbackStatus;
        errorMessage?: string | null;
    }) {
        return prisma.paymentCallback.create({
            data: {
                method: input.method,
                providerEventId: input.providerEventId,
                eventType: input.eventType ?? null,
                paymentId: input.paymentId ?? null,
                signatureValid: input.signatureValid,
                rawPayload: input.rawPayload,
                headers: input.headers,
                status: input.status,
                errorMessage: input.errorMessage ?? null,
                processedAt:
                    input.status === CallbackStatus.REJECTED_INVALID_SIGNATURE ||
                    input.status === CallbackStatus.FAILED ||
                    input.status === CallbackStatus.DUPLICATED
                        ? new Date()
                        : null
            }
        });
    },

    async applySepayWebhookTx(input: {
        paymentId: string;
        orderId: string;
        providerTxnId: string;
        providerEventId: string;
        rawPayload: Prisma.InputJsonValue;
        headers?: Prisma.InputJsonValue;
    }): Promise<{ outcome: 'APPLIED' | 'DUPLICATED' | 'ORDER_CANCELLED' | 'PAYMENT_EXPIRED' }> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR UPDATE`;

            const freshOrder = await tx.order.findUnique({ where: { id: input.orderId } });
            const freshPayment = await tx.payment.findUnique({ where: { id: input.paymentId } });

            if (!freshOrder || !freshPayment) {
                throw new Error(`Order or Payment not found during SePay webhook transaction (${input.paymentId})`);
            }

            if (freshOrder.status === OrderStatus.CANCELLED) {
                await tx.paymentCallback.create({
                    data: {
                        method: PaymentMethod.VIET_QR,
                        providerEventId: null,
                        eventType: 'SEPAY_WEBHOOK',
                        paymentId: freshPayment.id,
                        signatureValid: true,
                        rawPayload: input.rawPayload,
                        headers: input.headers,
                        status: CallbackStatus.FAILED,
                        errorMessage: 'ORDER_CANCELLED',
                        processedAt: new Date()
                    }
                });
                return { outcome: 'ORDER_CANCELLED' as const };
            }

            const now = new Date();
            if (
                freshPayment.status === TransactionStatus.EXPIRED ||
                (freshPayment.expiresAt && freshPayment.expiresAt <= now)
            ) {
                await tx.paymentCallback.create({
                    data: {
                        method: PaymentMethod.VIET_QR,
                        providerEventId: null,
                        eventType: 'SEPAY_WEBHOOK',
                        paymentId: freshPayment.id,
                        signatureValid: true,
                        rawPayload: input.rawPayload,
                        headers: input.headers,
                        status: CallbackStatus.FAILED,
                        errorMessage: 'PAYMENT_EXPIRED',
                        processedAt: now
                    }
                });
                return { outcome: 'PAYMENT_EXPIRED' as const };
            }

            const existingByTxn = await tx.payment.findUnique({
                where: { providerTxnId: input.providerTxnId }
            });
            if (existingByTxn || freshPayment.status === TransactionStatus.PAID) {
                await tx.paymentCallback.create({
                    data: {
                        method: PaymentMethod.VIET_QR,
                        providerEventId: null,
                        eventType: 'SEPAY_WEBHOOK',
                        paymentId: freshPayment.id,
                        signatureValid: true,
                        rawPayload: input.rawPayload,
                        headers: input.headers,
                        status: CallbackStatus.DUPLICATED,
                        errorMessage: 'DUPLICATE_TRANSACTION',
                        processedAt: new Date()
                    }
                });
                return { outcome: 'DUPLICATED' as const };
            }

            const paidAt = new Date();
            const updatedPayment = await tx.payment.updateMany({
                where: {
                    id: freshPayment.id,
                    status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] }
                },
                data: {
                    status: TransactionStatus.PAID,
                    paidAt,
                    providerTxnId: input.providerTxnId,
                    failureCode: null,
                    failureMessage: null
                }
            });

            if (updatedPayment.count !== 1) {
                await tx.paymentCallback.create({
                    data: {
                        method: PaymentMethod.VIET_QR,
                        providerEventId: null,
                        eventType: 'SEPAY_WEBHOOK',
                        paymentId: freshPayment.id,
                        signatureValid: true,
                        rawPayload: input.rawPayload,
                        headers: input.headers,
                        status: CallbackStatus.DUPLICATED,
                        errorMessage: 'PAYMENT_NOT_PENDING',
                        processedAt: new Date()
                    }
                });
                return { outcome: 'DUPLICATED' as const };
            }

            await tx.order.update({
                where: { id: freshOrder.id },
                data: {
                    paymentStatus: PaymentStatus.PAID,
                    paidAt,
                    paymentMethod: PaymentMethod.VIET_QR
                }
            });

            await tx.paymentCallback.create({
                data: {
                    method: PaymentMethod.VIET_QR,
                    providerEventId: input.providerEventId,
                    eventType: 'SEPAY_WEBHOOK',
                    paymentId: freshPayment.id,
                    signatureValid: true,
                    rawPayload: input.rawPayload,
                    headers: input.headers,
                    status: CallbackStatus.APPLIED,
                    errorMessage: null,
                    processedAt: paidAt
                }
            });

            return { outcome: 'APPLIED' as const };
        });
    },

    async applyVietQRDemoConfirmTx(input: {
        paymentId: string;
        orderId: string;
        actorId: string;
        actorRole: string;
    }): Promise<{
        outcome: 'APPLIED' | 'ALREADY_PAID';
        paymentStatus: PaymentStatus;
        orderStatus: OrderStatus;
    }> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${input.orderId} FOR UPDATE`;

            const freshOrder = await tx.order.findUnique({ where: { id: input.orderId } });
            const freshPayment = await tx.payment.findUnique({ where: { id: input.paymentId } });

            if (!freshOrder || !freshPayment) {
                throw new HttpError(404, 'Không tìm thấy đơn hàng hoặc giao dịch thanh toán.');
            }

            if (freshOrder.status === OrderStatus.CANCELLED) {
                throw new HttpError(409, 'Không thể xác nhận thanh toán cho đơn hàng đã hủy.');
            }

            if (
                freshPayment.status === TransactionStatus.PAID ||
                freshOrder.paymentStatus === PaymentStatus.PAID
            ) {
                return {
                    outcome: 'ALREADY_PAID' as const,
                    paymentStatus: PaymentStatus.PAID,
                    orderStatus: freshOrder.status
                };
            }

            const paidAt = new Date();
            const providerTxnId = `DEMO_VIETQR_${freshPayment.id}_${paidAt.getTime()}`;
            const updatedPayment = await tx.payment.updateMany({
                where: {
                    id: freshPayment.id,
                    status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] }
                },
                data: {
                    status: TransactionStatus.PAID,
                    paidAt,
                    providerTxnId,
                    failureCode: null,
                    failureMessage: null
                }
            });

            if (updatedPayment.count !== 1) {
                const reloadedOrder = await tx.order.findUnique({ where: { id: freshOrder.id } });
                return {
                    outcome: 'ALREADY_PAID' as const,
                    paymentStatus: reloadedOrder?.paymentStatus ?? freshOrder.paymentStatus,
                    orderStatus: reloadedOrder?.status ?? freshOrder.status
                };
            }

            const nextOrderStatus =
                freshOrder.status === OrderStatus.PENDING
                    ? OrderStatus.PROCESSING
                    : freshOrder.status;

            await tx.order.update({
                where: { id: freshOrder.id },
                data: {
                    paymentStatus: PaymentStatus.PAID,
                    paidAt,
                    paymentMethod: PaymentMethod.VIET_QR,
                    ...(freshOrder.status === OrderStatus.PENDING
                        ? { status: OrderStatus.PROCESSING }
                        : {})
                }
            });

            await tx.paymentCallback.create({
                data: {
                    method: PaymentMethod.VIET_QR,
                    providerEventId: `DEMO_VIETQR:${freshPayment.id}`,
                    eventType: 'VIETQR_DEMO_CONFIRM',
                    paymentId: freshPayment.id,
                    signatureValid: true,
                    rawPayload: {
                        demo: true,
                        source: 'VIETQR_DEMO_CONFIRM',
                        orderId: freshOrder.id,
                        paymentId: freshPayment.id,
                        merchantRef: freshPayment.merchantRef,
                        amount: Number(freshPayment.amount),
                        confirmedBy: input.actorId,
                        confirmedByRole: input.actorRole,
                        confirmedAt: paidAt.toISOString()
                    } as Prisma.InputJsonValue,
                    status: CallbackStatus.APPLIED,
                    errorMessage: null,
                    processedAt: paidAt
                }
            });

            return {
                outcome: 'APPLIED' as const,
                paymentStatus: PaymentStatus.PAID,
                orderStatus: nextOrderStatus
            };
        });
    },
    async updateStatus(
        id: string,
        status: TransactionStatus,
        audit?: { by: string; note?: string }
    ): Promise<PaymentRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const identity = await tx.payment.findUniqueOrThrow({ where: { id }, select: { orderId: true } });
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${identity.orderId} FOR UPDATE`;
            const existing = await tx.payment.findUnique({ where: { id } });
            if (!existing) {
                throw new Error('Payment not found.');
            }
            if (![TransactionStatus.INITIATED, TransactionStatus.PENDING].includes(existing.status as 'INITIATED' | 'PENDING') || status === TransactionStatus.REFUNDED) {
                throw new HttpError(409, 'Trạng thái đã thay đổi hoặc cần dùng luồng hoàn tiền riêng.');
            }
            if (status === TransactionStatus.PAID) {
                const order = await tx.order.findUniqueOrThrow({ where: { id: existing.orderId } });
                if (order.status === OrderStatus.CANCELLED || order.paymentStatus === PaymentStatus.PAID) throw new HttpError(409, 'Đơn đã hủy hoặc đã thanh toán.');
            }

            // Never clear paidAt once a payment was PAID
            const paidAt =
                status === TransactionStatus.PAID
                    ? existing.paidAt ?? new Date()
                    : existing.paidAt;

            const nextResponsePayload = audit
                ? appendManualPaymentAudit(existing.responsePayload, {
                      by: audit.by,
                      from: existing.status,
                      to: status,
                      at: new Date().toISOString(),
                      note: audit.note ?? null
                  })
                : undefined;

            const updated = await tx.payment.update({
                where: { id },
                data: {
                    status,
                    paidAt,
                    ...(nextResponsePayload !== undefined ? { responsePayload: nextResponsePayload } : {})
                },
                include: paymentInclude
            });

            const orderPaymentStatus = mapTransactionToOrderPaymentStatus(status);
            const otherPaidCount = await tx.payment.count({
                where: {
                    orderId: existing.orderId,
                    id: { not: existing.id },
                    status: TransactionStatus.PAID
                }
            });

            // Do not downgrade Order.paymentStatus from PAID if another attempt is already PAID
            const shouldSkipOrderSync =
                otherPaidCount > 0 &&
                orderPaymentStatus !== PaymentStatus.PAID &&
                orderPaymentStatus !== PaymentStatus.REFUNDED;

            if (!shouldSkipOrderSync) {
                await tx.order.update({
                    where: { id: existing.orderId },
                    data: {
                        paymentStatus: orderPaymentStatus,
                        ...(orderPaymentStatus === PaymentStatus.PAID ? { paidAt } : {})
                    }
                });
            }

            return updated;
        });
    },

    async markRefunded(
        id: string,
        userId: string,
        note?: string
    ): Promise<PaymentRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const identity = await tx.payment.findUniqueOrThrow({ where: { id }, select: { orderId: true } });
            await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${identity.orderId} FOR UPDATE`;
            const existing = await tx.payment.findUnique({ where: { id } });
            if (!existing) {
                throw new Error('Payment not found.');
            }
            if (existing.method !== PaymentMethod.CASH || existing.status !== TransactionStatus.PAID || existing.failureCode !== 'REFUND_REQUIRED') {
                throw new HttpError(409, 'Chỉ xác nhận hoàn tiền CASH đã thanh toán và cần hoàn tiền; online cần bằng chứng từ cổng.');
            }

            const nextResponsePayload = appendManualPaymentAudit(existing.responsePayload, {
                by: userId,
                from: existing.status,
                to: TransactionStatus.REFUNDED,
                at: new Date().toISOString(),
                note: note ?? 'Xác nhận đã hoàn tiền thủ công'
            });

            const updated = await tx.payment.update({
                where: { id },
                data: {
                    status: TransactionStatus.REFUNDED,
                    failureCode: 'REFUNDED_MANUAL',
                    failureMessage: note ? `Đã hoàn tiền thủ công: ${note}` : 'Đã hoàn tiền thủ công cho khách hàng.',
                    responsePayload: nextResponsePayload
                },
                include: paymentInclude
            });

            await tx.order.update({
                where: { id: existing.orderId },
                data: {
                    paymentStatus: PaymentStatus.REFUNDED
                }
            });

            return updated;
        });
    },

    async markVietQRPaymentExpired(paymentId: string): Promise<number> {
        const res = await prisma.payment.updateMany({
            where: {
                id: paymentId,
                method: PaymentMethod.VIET_QR,
                status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] }
            },
            data: {
                status: TransactionStatus.EXPIRED,
                failureCode: 'EXPIRED',
                failureMessage: 'Đã hết thời gian chuyển khoản VietQR (5 phút).'
            }
        });
        return res.count;
    },

    async expireStaleOnlinePayments(now = new Date()): Promise<number> {
        const vietqrRes = await prisma.payment.updateMany({
            where: {
                status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] },
                method: PaymentMethod.VIET_QR,
                expiresAt: { lte: now }
            },
            data: {
                status: TransactionStatus.EXPIRED,
                failureCode: 'EXPIRED',
                failureMessage: 'Đã hết thời gian chuyển khoản VietQR (5 phút).'
            }
        });
        return vietqrRes.count;
    }
};
