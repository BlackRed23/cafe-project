import crypto from 'node:crypto';
import {
    CallbackStatus,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    Prisma,
    TransactionStatus
} from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { createAgentLogViaAgentService } from '../agent/agent.client';
import type { JwtUserPayload } from '../auth/auth.service';
import { systemSettingRepository } from '../system-setting/system-setting.repository';
import { getVNPayConfig } from './payment-gateway.config';
import { createVNPayUrl, verifyVNPaySignature, type VNPayIpnQuery } from './vnpay.gateway';
import { paymentRepository, resolveVietQRPaymentExpireMinutes, type PaymentRecord } from './payment.repository';
import { orderRepository } from '../order/order.repository';
import type {
    CreatePaymentUrlInput,
    MarkRefundedInput,
    PaymentStatusInput,
} from './payment.validator';

export type PaymentDto = ReturnType<typeof toPaymentDto>;

export interface CreatePaymentUrlResult {
    payUrl: string;
    paymentId: string;
    merchantRef: string;
    expiresAt: Date;
}

export interface VNPayIpnResponse {
    RspCode: string;
    Message: string;
}

export interface VietQRConfigDto {
    enabled: boolean;
    bankName: string;
    accountNumber: string;
    accountName: string;
}

export interface OrderVietQRDto {
    src: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
    amount: number;
    memo: string;
    paymentStatus: PaymentStatus;
    orderStatus: OrderStatus;
    orderId: string;
    paymentId: string;
    demoConfirmEnabled: boolean;
    expiresAt: string | null;
    serverNow: string;
    expired: boolean;
}

export { resolveVietQRPaymentExpireMinutes };

export const isVietQRDemoConfirmEnabled = (): boolean => {
    if ((process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production') {
        return false;
    }
    return (process.env.VIETQR_DEMO_CONFIRM_ENABLED ?? '').trim().toLowerCase() === 'true';
};

const readOptionalSettingValue = async (key: string): Promise<string> => {
    const record = await systemSettingRepository.findByKey(key);
    return record?.value ?? '';
};

export const getVietQRConfig = async (): Promise<VietQRConfigDto> => {
    const [enabledRaw, bankName, accountNumber, accountName] = await Promise.all([
        readOptionalSettingValue('payment.vietqr.enabled'),
        readOptionalSettingValue('payment.vietqr.bankName'),
        readOptionalSettingValue('payment.vietqr.accountNumber'),
        readOptionalSettingValue('payment.vietqr.accountName')
    ]);

    return {
        enabled: enabledRaw === 'true',
        bankName: bankName ?? '',
        accountNumber: accountNumber ?? '',
        accountName: accountName ?? ''
    };
};

export const getOrderVietQR = async (orderId: string, user: JwtUserPayload): Promise<OrderVietQRDto> => {
    const cleanOrderId = extractOrderIdFromMerchantRef(orderId) || orderId;
    const payment = await ensurePayment(await paymentRepository.findLatestByOrderId(cleanOrderId));
    if (user.role === 'CUSTOMER' && payment.order.userId !== user.id) {
        throw new HttpError(403, 'Forbidden.');
    }
    if (payment.method !== PaymentMethod.VIET_QR) {
        throw new HttpError(400, 'Đơn hàng này không sử dụng phương thức thanh toán VietQR.');
    }

    const config = await getVietQRConfig();
    const bankName = config.bankName.trim();
    const accountNumber = config.accountNumber.trim();
    const accountName = config.accountName.trim();
    if (!config.enabled || !bankName || !accountNumber || !accountName) {
        throw new HttpError(400, 'Phương thức thanh toán VietQR hiện chưa được bật hoặc chưa cấu hình đầy đủ.');
    }

    const now = new Date();
    const effectiveExpiresAt =
        payment.expiresAt ??
        new Date(payment.createdAt.getTime() + resolveVietQRPaymentExpireMinutes() * 60 * 1000);

    let currentOrderStatus = payment.order.status;
    let currentPaymentStatus = payment.order.paymentStatus;
    const isExpired =
        payment.status === TransactionStatus.EXPIRED ||
        (currentPaymentStatus === PaymentStatus.PENDING && effectiveExpiresAt <= now);

    if (isExpired && currentPaymentStatus === PaymentStatus.PENDING && currentOrderStatus !== OrderStatus.CANCELLED) {
        await paymentRepository.markVietQRPaymentExpired(payment.id);
        const fullOrder = await orderRepository.findById(payment.orderId);
        if (fullOrder && fullOrder.status !== OrderStatus.CANCELLED) {
            const cancelledOrder = await orderRepository.updateStatus(
                fullOrder,
                OrderStatus.CANCELLED,
                null,
                PaymentStatus.FAILED
            );
            currentOrderStatus = cancelledOrder.status;
            currentPaymentStatus = cancelledOrder.paymentStatus;
        } else {
            currentOrderStatus = OrderStatus.CANCELLED;
            currentPaymentStatus = PaymentStatus.FAILED;
        }
    }

    const amount = Math.round(Number(payment.amount));
    const merchantRef = payment.merchantRef?.trim() || `CF${payment.orderId.slice(-8).toUpperCase()}`;
    const memo = `Thanh toan don hang ${merchantRef}`;
    const demoConfirmEnabled = isVietQRDemoConfirmEnabled();
    const src = isExpired
        ? ''
        : `https://img.vietqr.io/image/${bankName}-${accountNumber}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(accountName)}`;

    return {
        src,
        bankName,
        accountNumber,
        accountName,
        amount,
        memo,
        paymentStatus: currentPaymentStatus,
        orderStatus: currentOrderStatus,
        orderId: payment.orderId,
        paymentId: payment.id,
        demoConfirmEnabled,
        expiresAt: effectiveExpiresAt.toISOString(),
        serverNow: now.toISOString(),
        expired: isExpired
    };
};

export const confirmOrderVietQRDemo = async (
    orderId: string,
    user: JwtUserPayload
): Promise<OrderVietQRDto> => {
    if (!isVietQRDemoConfirmEnabled()) {
        throw new HttpError(
            403,
            'Chức năng xác nhận thanh toán VietQR (Demo/Test) hiện đang tắt.'
        );
    }

    const cleanOrderId = extractOrderIdFromMerchantRef(orderId) || orderId;
    const payment = await ensurePayment(await paymentRepository.findLatestByOrderId(cleanOrderId));
    if (user.role === 'CUSTOMER' && payment.order.userId !== user.id) {
        throw new HttpError(403, 'Forbidden.');
    }
    if (payment.method !== PaymentMethod.VIET_QR) {
        throw new HttpError(400, 'Đơn hàng này không sử dụng phương thức thanh toán VietQR.');
    }

    const txResult = await paymentRepository.applyVietQRDemoConfirmTx({
        paymentId: payment.id,
        orderId: payment.orderId,
        actorId: user.id,
        actorRole: user.role
    });

    const config = await getVietQRConfig();
    const bankName = config.bankName.trim();
    const accountNumber = config.accountNumber.trim();
    const accountName = config.accountName.trim();
    const amount = Math.round(Number(payment.amount));
    const merchantRef = payment.merchantRef?.trim() || `CF${payment.orderId.slice(-8).toUpperCase()}`;
    const memo = `Thanh toan don hang ${merchantRef}`;
    const src =
        bankName && accountNumber
            ? `https://img.vietqr.io/image/${bankName}-${accountNumber}-compact2.png?amount=${amount}&addInfo=${encodeURIComponent(memo)}&accountName=${encodeURIComponent(accountName)}`
            : '';

    return {
        src,
        bankName,
        accountNumber,
        accountName,
        amount,
        memo,
        paymentStatus: txResult.paymentStatus,
        orderStatus: txResult.orderStatus,
        orderId: payment.orderId,
        paymentId: payment.id,
        demoConfirmEnabled: true,
        expiresAt: payment.expiresAt ? payment.expiresAt.toISOString() : null,
        serverNow: new Date().toISOString(),
        expired: false
    };
};

export const MANUAL_CONFIRMABLE_METHODS = new Set<PaymentMethod>([
    PaymentMethod.CASH,
    PaymentMethod.VIET_QR
]);

/**
 * Tách orderId từ merchantRef có dạng `${orderId}_${attemptNo}`.
 * Nếu phần sau dấu `_` cuối cùng là số nguyên dương thì cắt bỏ hậu tố `_${attemptNo}`,
 * ngược lại giữ nguyên chuỗi.
 */
export const extractOrderIdFromMerchantRef = (merchantRef: string | null | undefined): string => {
    const raw = String(merchantRef ?? '').trim();
    if (!raw) return '';
    const lastUnderscore = raw.lastIndexOf('_');
    if (lastUnderscore <= 0) return raw;
    const suffix = raw.slice(lastUnderscore + 1);
    if (/^\d+$/.test(suffix)) {
        return raw.slice(0, lastUnderscore);
    }
    return raw;
};

const toPaymentDto = (payment: PaymentRecord) => ({
    id: payment.id,
    orderId: payment.orderId,
    method: payment.method,
    merchantRef: payment.merchantRef,
    providerTxnId: payment.providerTxnId,
    attemptNo: payment.attemptNo,
    amount: Number(payment.amount),
    status: payment.status,
    failureCode: payment.failureCode ?? null,
    failureMessage: payment.failureMessage ?? null,
    paidAt: payment.paidAt,
    expiresAt: payment.expiresAt,
    customer: payment.order.user,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt
});

const normalizeStatus = (status: PaymentStatusInput['status']): TransactionStatus => {
    if (status === 'SUCCESS') return TransactionStatus.PAID;
    return status as TransactionStatus;
};

const ensurePayment = async (payment: PaymentRecord | null): Promise<PaymentRecord> => {
    if (!payment) throw new HttpError(404, 'Không tìm thấy giao dịch thanh toán.');
    return payment;
};

const isPrismaUniqueError = (error: unknown): boolean => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return true;
    }
    return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
};

/**
 * BUG-4: Kiểm tra state machine khi cập nhật trạng thái thanh toán thủ công
 */
export const assertManualPaymentTransition = (
    currentStatus: TransactionStatus,
    nextStatus: TransactionStatus,
    method: PaymentMethod,
    userRole: string
): void => {
    if (currentStatus === TransactionStatus.INITIATED || currentStatus === TransactionStatus.PENDING) {
        const allowedFromPending = new Set<TransactionStatus>([
            TransactionStatus.PAID,
            TransactionStatus.FAILED,
            TransactionStatus.CANCELLED
        ]);
        if (!allowedFromPending.has(nextStatus)) {
            throw new HttpError(
                409,
                `Không thể chuyển trạng thái thanh toán từ ${currentStatus} sang ${nextStatus}.`
            );
        }
        if (nextStatus === TransactionStatus.PAID && !MANUAL_CONFIRMABLE_METHODS.has(method)) {
            throw new HttpError(
                409,
                'Đơn đang chờ cổng thanh toán xác nhận, không thể xác nhận thủ công.'
            );
        }
        return;
    }

    if (currentStatus === TransactionStatus.PAID) {
        if (nextStatus === TransactionStatus.REFUNDED) {
            if (userRole !== 'ADMIN') {
                throw new HttpError(
                    403,
                    'Chỉ Quản trị viên (ADMIN) mới có quyền hoàn tiền giao dịch.'
                );
            }
            return;
        }
        throw new HttpError(
            409,
            `Không thể chuyển trạng thái thanh toán từ ${currentStatus} sang ${nextStatus}.`
        );
    }

    throw new HttpError(
        409,
        `Không thể chuyển trạng thái thanh toán từ ${currentStatus} sang ${nextStatus}.`
    );
};

export const getPaymentByOrderId = async (orderId: string, user: JwtUserPayload): Promise<PaymentDto> => {
    const cleanOrderId = extractOrderIdFromMerchantRef(orderId) || orderId;
    const payment = await ensurePayment(await paymentRepository.findLatestByOrderId(cleanOrderId));
    if (user.role === 'CUSTOMER' && payment.order.userId !== user.id) throw new HttpError(403, 'Forbidden.');
    return toPaymentDto(payment);
};

export const updatePaymentStatus = async (
    id: string,
    input: PaymentStatusInput,
    user?: JwtUserPayload
): Promise<PaymentDto> => {
    const payment = await ensurePayment(await paymentRepository.findById(id));
    const nextStatus = normalizeStatus(input.status);
    const role = user?.role ?? 'ADMIN';

    assertManualPaymentTransition(payment.status, nextStatus, payment.method, role);
    if (nextStatus === TransactionStatus.REFUNDED) {
        return markPaymentRefunded(id, { note: input.note }, user!);
    }

    const updated = await paymentRepository.updateStatus(id, nextStatus, {
        by: user?.id ?? 'system',
        note: input.note
    });
    return toPaymentDto(updated);
};

export const markPaymentRefunded = async (
    id: string,
    input: MarkRefundedInput,
    user: JwtUserPayload
): Promise<PaymentDto> => {
    if (user.role !== 'ADMIN') {
        throw new HttpError(403, 'Chỉ Quản trị viên (ADMIN) mới có quyền xác nhận hoàn tiền.');
    }

    const payment = await ensurePayment(await paymentRepository.findById(id));
    if (payment.status === TransactionStatus.REFUNDED) {
        throw new HttpError(409, 'Giao dịch này đã được hoàn tiền trước đó.');
    }
    if (payment.status !== TransactionStatus.PAID || payment.failureCode !== 'REFUND_REQUIRED') {
        throw new HttpError(
            409,
            'Chỉ có thể xác nhận hoàn tiền cho giao dịch đã thanh toán có đánh dấu cần hoàn tiền (REFUND_REQUIRED).'
        );
    }

    const updated = await paymentRepository.markRefunded(id, user.id, input.note);

    createAgentLogViaAgentService({
        action: 'PAYMENT_REFUNDED_MANUAL',
        result: 'SUCCESS',
        reasoning: `Admin đã xác nhận hoàn tiền thủ công cho đơn hàng ${payment.orderId}.`,
        input: {
            orderId: payment.orderId,
            paymentId: payment.id,
            confirmedBy: user.id,
            note: input.note ?? null
        }
    }).catch(() => {});

    return toPaymentDto(updated);
};

export const createPaymentUrl = async (
    user: JwtUserPayload,
    input: CreatePaymentUrlInput,
    clientIp = '127.0.0.1'
): Promise<CreatePaymentUrlResult> => {
    const order = await paymentRepository.findOrderWithPayments(input.orderId);
    if (!order) {
        throw new HttpError(404, 'Không tìm thấy đơn hàng.');
    }

    if (user.role === 'CUSTOMER' && order.userId !== user.id) {
        throw new HttpError(403, 'Bạn không có quyền thanh toán đơn hàng này.');
    }

    if (order.paymentStatus === PaymentStatus.PAID || order.payments.some((p) => p.status === TransactionStatus.PAID)) {
        throw new HttpError(409, 'Đơn hàng này đã được thanh toán.');
    }

    if (order.status === OrderStatus.CANCELLED) {
        throw new HttpError(409, 'Không thể thanh toán đơn hàng đã bị hủy.');
    }

    const method = PaymentMethod.VNPAY;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);
    // Amount always sourced from Order DB (totalAmount already includes shippingFee from order.repository.ts)
    const amountNumber = Math.round(Number(order.totalAmount));

    const attempt = await paymentRepository.createAttemptSupersedingActive({
        orderId: order.id,
        method,
        amount: order.totalAmount,
        expiresAt
    });

    const merchantRef = attempt.merchantRef ?? `${order.id}_${attempt.attemptNo}`;

    try {
        const vnpayRes = createVNPayUrl({
            merchantRef,
            orderId: order.id,
            amount: amountNumber,
            ipAddr: clientIp,
            orderInfo: `Thanh toan don hang ${order.id}`,
            now,
            expiresAt
        });

        await paymentRepository.markAttemptPendingWithPayload(
            attempt.id,
            vnpayRes.requestPayload as Prisma.InputJsonValue,
            { payUrl: vnpayRes.payUrl } as Prisma.InputJsonValue
        );

        return {
            payUrl: vnpayRes.payUrl,
            paymentId: attempt.id,
            merchantRef,
            expiresAt
        };
    } catch (error) {
        const errObj = error as Error & {
            gatewayCode?: string;
            requestPayload?: Prisma.InputJsonValue;
            responsePayload?: Prisma.InputJsonValue;
        };
        await paymentRepository.markAttemptGatewayError(
            attempt.id,
            errObj.gatewayCode || (error instanceof HttpError && error.code === 'PAYMENT_CONFIG_ERROR' ? 'PAYMENT_CONFIG_ERROR' : 'GATEWAY_OUTCOME_UNKNOWN'),
            errObj.message || 'Failed to create payment URL',
            errObj.requestPayload,
            errObj.responsePayload
        );
        throw error;
    }
};

export const processVNPayIpn = async (
    query: VNPayIpnQuery,
    headers?: Record<string, unknown>
): Promise<VNPayIpnResponse> => {
    const rawPayload = (query ?? {}) as Prisma.InputJsonValue;
    const rawHeaders = headers ? (headers as Prisma.InputJsonValue) : undefined;

    // 1. Verify HMAC-SHA512 signature first
    let signatureValid = false;
    try {
        signatureValid = verifyVNPaySignature(query) && query.vnp_TmnCode === getVNPayConfig().tmnCode;
    } catch {
        signatureValid = false;
    }

    if (!signatureValid) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VNPAY,
            providerEventId: null,
            eventType: 'VNPAY_IPN',
            paymentId: null,
            signatureValid: false,
            rawPayload,
            headers: rawHeaders,
            status: CallbackStatus.REJECTED_INVALID_SIGNATURE,
            errorMessage: 'Invalid VNPay HMAC-SHA512 checksum'
        });
        return { RspCode: '97', Message: 'Invalid Checksum' };
    }

    const merchantRef = String(query.vnp_TxnRef ?? '').trim();
    const responseCode = String(query.vnp_ResponseCode ?? '');
    const transactionStatus = String(query.vnp_TransactionStatus ?? '');
    const isSuccess = responseCode === '00' && transactionStatus === '00';
    const vnpTxnNo =
        query.vnp_TransactionNo && String(query.vnp_TransactionNo).trim() !== '' && String(query.vnp_TransactionNo).trim() !== '0'
            ? String(query.vnp_TransactionNo).trim()
            : null;

    // 2. Find Payment first so we can return VNPay standard codes (01 = Order not found, 04 = Invalid amount, 02 = Already confirmed)
    const payment = await paymentRepository.findByMerchantRef(merchantRef);

    if (!payment || (isSuccess && !vnpTxnNo)) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VNPAY,
            providerEventId: null,
            eventType: 'VNPAY_IPN',
            paymentId: null,
            signatureValid: true,
            rawPayload,
            headers: rawHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: `Order/Payment not found for vnp_TxnRef=${merchantRef}`
        });
        return { RspCode: '01', Message: 'Order not found' };
    }

    // 3. Check amount (vnp_Amount is multiplied by 100)
    const expectedAmount = new Prisma.Decimal(payment.amount).mul(100);
    const receivedAmount = String(query.vnp_Amount ?? '');
    if (payment.method !== PaymentMethod.VNPAY || payment.currency !== 'VND' ||
        (query.vnp_CurrCode !== undefined && query.vnp_CurrCode !== 'VND') || !/^\d+$/.test(receivedAmount) || !expectedAmount.eq(receivedAmount)) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VNPAY,
            providerEventId: null,
            eventType: 'VNPAY_IPN',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: rawHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: `AMOUNT_MISMATCH: expected ${expectedAmount}, got ${receivedAmount} (raw=${query.vnp_Amount})`
        });
        return { RspCode: '04', Message: 'Invalid amount' };
    }

    // 4. Idempotency check via providerEventId @unique
    const providerEventId = vnpTxnNo
        ? `VNPAY:${merchantRef}:${vnpTxnNo}:${responseCode}:${transactionStatus}`
        : `VNPAY:${merchantRef}:${responseCode}:${transactionStatus}`;

    let callbackLog: { id: string };
    try {
        callbackLog = await paymentRepository.createCallbackLog({
            method: PaymentMethod.VNPAY,
            providerEventId,
            eventType: 'VNPAY_IPN',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: rawHeaders,
            status: CallbackStatus.VERIFIED
        });
    } catch (error) {
        if (isPrismaUniqueError(error)) {
            await paymentRepository.incrementCallbackRetryByEventId(providerEventId);
            const previous = await paymentRepository.findCallbackByEventId(providerEventId);
            if (!previous || (previous.status !== CallbackStatus.VERIFIED && !previous.errorMessage?.startsWith('PROCESSING_ERROR:'))) {
                return { RspCode: '02', Message: 'Order already confirmed' };
            }
            callbackLog = previous;
        } else {
            return { RspCode: '99', Message: 'Unknown error' };
        }
    }

    try {
        if (isSuccess) {
            const txResult = await paymentRepository.applySuccessfulWebhookTx({
                callbackId: callbackLog.id,
                payment,
                providerTxnId: vnpTxnNo ? `VNPAY:${vnpTxnNo}` : null,
                method: PaymentMethod.VNPAY
            });

            if (txResult.outcome === 'ALREADY_PAID_SAME_ATTEMPT') {
                return { RspCode: '02', Message: 'Order already confirmed' };
            }

            if (txResult.outcome === 'DUPLICATE_PAYMENT_OTHER_ATTEMPT') {
                console.warn(
                    `[PAYMENT][VNPAY] DUPLICATE_PAYMENT warning: Order ${payment.orderId} already PAID, but attempt ${payment.id} received PAID IPN (vnp_TransactionNo=${vnpTxnNo}). Manual refund required.`
                );
                return { RspCode: '02', Message: 'Order already confirmed' };
            }

            if (txResult.outcome === 'PAID_AFTER_CANCEL') {
                console.warn(
                    `[PAYMENT][VNPAY] PAID_AFTER_CANCEL warning: Order ${payment.orderId} was CANCELLED before PAID IPN arrived (paymentId=${payment.id}, vnp_TransactionNo=${vnpTxnNo}). Flagged REFUND_REQUIRED.`
                );
                createAgentLogViaAgentService({
                    action: 'PAYMENT_PAID_AFTER_CANCEL',
                    result: 'WARNING',
                    reasoning: `Đơn hàng ${payment.orderId} đã hủy nhưng nhận được IPN thanh toán VNPay thành công. Cần hoàn tiền thủ công.`,
                    input: {
                        orderId: payment.orderId,
                        paymentId: payment.id,
                        providerTxnId: vnpTxnNo
                    }
                }).catch(() => {});
                return { RspCode: '00', Message: 'Confirm Success' };
            }

            return { RspCode: '00', Message: 'Confirm Success' };
        }

        await paymentRepository.applyFailedWebhookTx({
            callbackId: callbackLog.id,
            payment,
            failureCode: `${responseCode}_${transactionStatus}`,
            failureMessage: `VNPay payment failed (ResponseCode=${responseCode}, TransactionStatus=${transactionStatus})`
        });

        return { RspCode: '00', Message: 'Confirm Success' };
    } catch (error) {
        if (isPrismaUniqueError(error)) {
            await paymentRepository.updateCallbackLog(callbackLog.id, {
                paymentId: payment.id,
                status: CallbackStatus.DUPLICATED,
                errorMessage: 'Duplicate providerTxnId (P2002)'
            });
            return { RspCode: '02', Message: 'Order already confirmed' };
        }
        await paymentRepository.updateCallbackLog(callbackLog.id, {
            paymentId: payment.id,
            status: CallbackStatus.FAILED,
            errorMessage: 'PROCESSING_ERROR: ' + (error instanceof Error ? error.message : 'Unexpected VNPay IPN error')
        });
        return { RspCode: '99', Message: 'Unknown error' };
    }
};

export interface SepayWebhookPayload {
    id?: number | string;
    gateway?: string;
    transactionDate?: string;
    accountNumber?: string;
    code?: string | null;
    content?: string | null;
    transferType?: string;
    transferAmount?: number | string;
    referenceCode?: string | null;
    description?: string | null;
}

export interface SepayWebhookResult {
    statusCode: number;
    body: {
        success: boolean;
        status: string;
        message: string;
    };
}

const sanitizeWebhookHeaders = (headers?: Record<string, unknown>): Prisma.InputJsonValue | undefined => {
    if (!headers) return undefined;
    const copy: Record<string, unknown> = { ...headers };
    if ('authorization' in copy) {
        copy.authorization = '[REDACTED]';
    }
    return copy as Prisma.InputJsonValue;
};

const verifySepayApiKey = (headers?: Record<string, unknown>): boolean => {
    const expectedKey = (process.env.SEPAY_WEBHOOK_API_KEY ?? '').trim();
    if (!expectedKey) return false;

    const rawAuth = headers?.authorization ?? headers?.Authorization;
    const authValue = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
    if (typeof authValue !== 'string') return false;

    const match = /^Apikey\s+(.+)$/.exec(authValue.trim());
    if (!match) return false;

    const providedBuf = Buffer.from(match[1].trim(), 'utf8');
    const expectedBuf = Buffer.from(expectedKey, 'utf8');
    if (providedBuf.length !== expectedBuf.length) return false;

    return crypto.timingSafeEqual(providedBuf, expectedBuf);
};

const extractVietQRMerchantRef = (payload: SepayWebhookPayload): string | null => {
    const candidates = [payload.content, payload.description, payload.code];
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const match = /(CF[A-Z0-9]{8})/i.exec(candidate);
        if (match) return match[1].toUpperCase();
    }
    return null;
};

export const processSepayWebhook = async (
    payload: SepayWebhookPayload,
    headers?: Record<string, unknown>
): Promise<SepayWebhookResult> => {
    const safePayload = (payload ?? {}) as SepayWebhookPayload;
    const rawPayload = safePayload as Prisma.InputJsonValue;
    const sanitizedHeaders = sanitizeWebhookHeaders(headers);

    if (!verifySepayApiKey(headers)) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: null,
            signatureValid: false,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.REJECTED_INVALID_SIGNATURE,
            errorMessage: 'Invalid or missing SePay Apikey'
        });
        return {
            statusCode: 401,
            body: {
                success: false,
                status: 'REJECTED_INVALID_SIGNATURE',
                message: 'Invalid or missing SePay Apikey.'
            }
        };
    }

    let transferAmount: Prisma.Decimal;
    try {
        if (
            safePayload.transferAmount === undefined ||
            safePayload.transferAmount === null ||
            String(safePayload.transferAmount).trim() === ''
        ) {
            throw new Error('Missing transferAmount');
        }
        transferAmount = new Prisma.Decimal(String(safePayload.transferAmount));
    } catch {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: null,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: 'INVALID_TRANSFER_AMOUNT'
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'IGNORED',
                message: 'Invalid transfer amount.'
            }
        };
    }

    if (safePayload.transferType !== 'in' || !transferAmount.gt(0)) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: null,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: `IGNORED_TRANSFER: type=${String(safePayload.transferType ?? '')}, amount=${transferAmount.toString()}`
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'IGNORED',
                message: 'Only incoming positive transfers are processed.'
            }
        };
    }

    const merchantRef = extractVietQRMerchantRef(safePayload);
    if (!merchantRef) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: null,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: 'MERCHANT_REF_NOT_FOUND'
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'IGNORED',
                message: 'No VietQR order code found in transfer content.'
            }
        };
    }

    const payment = await paymentRepository.findByMerchantRefAndMethod(merchantRef, PaymentMethod.VIET_QR);
    if (!payment) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: null,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: `VIETQR_PAYMENT_NOT_FOUND: ${merchantRef}`
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'IGNORED',
                message: 'Matching VietQR payment not found.'
            }
        };
    }

    const refCode = typeof safePayload.referenceCode === 'string' ? safePayload.referenceCode.trim() : '';
    const sepayId = safePayload.id !== undefined && safePayload.id !== null ? String(safePayload.id).trim() : '';
    const providerTxnId = refCode || (sepayId ? `sepay_${sepayId}` : `sepay_${merchantRef}_${transferAmount.toString()}`);

    const existingByTxn = await paymentRepository.findByProviderTxnId(providerTxnId);
    if (existingByTxn || payment.status === TransactionStatus.PAID) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.DUPLICATED,
            errorMessage: `DUPLICATED: providerTxnId=${providerTxnId}`
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'DUPLICATED',
                message: 'Transaction already processed.'
            }
        };
    }

    if (payment.order.status === OrderStatus.CANCELLED) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: 'ORDER_CANCELLED'
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'ORDER_CANCELLED',
                message: 'Order is cancelled; payment not marked as PAID.'
            }
        };
    }

    if (
        payment.status === TransactionStatus.EXPIRED ||
        (payment.expiresAt && payment.expiresAt <= new Date())
    ) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: 'PAYMENT_EXPIRED'
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'PAYMENT_EXPIRED',
                message: 'Payment has expired; not marked as PAID.'
            }
        };
    }

    const expectedAmount = new Prisma.Decimal(payment.amount);
    if (transferAmount.lt(expectedAmount)) {
        await paymentRepository.createCallbackLog({
            method: PaymentMethod.VIET_QR,
            providerEventId: null,
            eventType: 'SEPAY_WEBHOOK',
            paymentId: payment.id,
            signatureValid: true,
            rawPayload,
            headers: sanitizedHeaders,
            status: CallbackStatus.FAILED,
            errorMessage: `UNDERPAID: expected ${expectedAmount.toString()}, got ${transferAmount.toString()}`
        });
        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'UNDERPAID',
                message: 'Transfer amount is less than order amount.'
            }
        };
    }

    const providerEventId = `SEPAY:${providerTxnId}`;
    try {
        const txResult = await paymentRepository.applySepayWebhookTx({
            paymentId: payment.id,
            orderId: payment.orderId,
            providerTxnId,
            providerEventId,
            rawPayload,
            headers: sanitizedHeaders
        });

        if (txResult.outcome === 'DUPLICATED') {
            return {
                statusCode: 200,
                body: {
                    success: true,
                    status: 'DUPLICATED',
                    message: 'Transaction already processed.'
                }
            };
        }

        if (txResult.outcome === 'ORDER_CANCELLED') {
            return {
                statusCode: 200,
                body: {
                    success: true,
                    status: 'ORDER_CANCELLED',
                    message: 'Order is cancelled; payment not marked as PAID.'
                }
            };
        }

        if (txResult.outcome === 'PAYMENT_EXPIRED') {
            return {
                statusCode: 200,
                body: {
                    success: true,
                    status: 'PAYMENT_EXPIRED',
                    message: 'Payment has expired; not marked as PAID.'
                }
            };
        }

        return {
            statusCode: 200,
            body: {
                success: true,
                status: 'APPLIED',
                message: 'Payment confirmed via SePay webhook.'
            }
        };
    } catch (error) {
        if (isPrismaUniqueError(error)) {
            await paymentRepository.createCallbackLog({
                method: PaymentMethod.VIET_QR,
                providerEventId: null,
                eventType: 'SEPAY_WEBHOOK',
                paymentId: payment.id,
                signatureValid: true,
                rawPayload,
                headers: sanitizedHeaders,
                status: CallbackStatus.DUPLICATED,
                errorMessage: 'Duplicate providerTxnId or providerEventId (P2002)'
            });
            return {
                statusCode: 200,
                body: {
                    success: true,
                    status: 'DUPLICATED',
                    message: 'Transaction already processed.'
                }
            };
        }
        throw error;
    }
};
