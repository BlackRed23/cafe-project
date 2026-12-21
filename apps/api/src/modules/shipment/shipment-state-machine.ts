import { HttpError } from '../../common/http-error';

export const SHIPMENT_STATUSES = [
    'PENDING_ASSIGN',
    'ASSIGNED',
    'PICKED_UP',
    'IN_TRANSIT',
    'DELIVERED',
    'DELIVERY_FAILED',
    'RETURNING',
    'RETURNED',
    'CANCELLED'
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export type OrderStatusLike = 'PENDING' | 'PROCESSING' | 'PREPARING' | 'COMPLETED' | 'CANCELLED';
export type PaymentMethodLike = 'CASH' | 'BANK_TRANSFER' | 'VIET_QR' | 'MOMO' | 'VNPAY';
export type PaymentStatusLike = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export const TERMINAL_SHIPMENT_STATUSES: ReadonlySet<ShipmentStatus> = new Set([
    'DELIVERED',
    'RETURNED',
    'CANCELLED'
]);

export const RETURN_REQUIRED_ON_CANCEL_STATUSES: ReadonlySet<ShipmentStatus> = new Set([
    'PICKED_UP',
    'IN_TRANSIT',
    'DELIVERY_FAILED'
]);

export const DIRECT_CANCEL_ALLOWED_STATUSES: ReadonlySet<ShipmentStatus> = new Set([
    'PENDING_ASSIGN',
    'ASSIGNED'
]);

export const SHIPMENT_TRANSITIONS: Readonly<Record<ShipmentStatus, readonly ShipmentStatus[]>> = {
    PENDING_ASSIGN: ['ASSIGNED', 'CANCELLED'],
    ASSIGNED: ['PENDING_ASSIGN', 'PICKED_UP', 'CANCELLED'],
    PICKED_UP: ['IN_TRANSIT', 'RETURNING'],
    IN_TRANSIT: ['DELIVERED', 'DELIVERY_FAILED', 'RETURNING'],
    DELIVERY_FAILED: ['ASSIGNED', 'IN_TRANSIT', 'RETURNING'],
    RETURNING: ['RETURNED'],
    DELIVERED: [],
    RETURNED: [],
    CANCELLED: []
};

export const ORDER_READY_FOR_SHIPMENT_STATUSES: ReadonlySet<OrderStatusLike> = new Set([
    'PREPARING',
    'COMPLETED'
]);

export const ONLINE_PAYMENT_METHODS: ReadonlySet<PaymentMethodLike> = new Set([
    'BANK_TRANSFER',
    'VIET_QR',
    'MOMO',
    'VNPAY'
]);

export const DEFAULT_MAX_DELIVERY_ATTEMPTS = 3;

export interface ShipmentCreationOrderInput {
    status: OrderStatusLike;
    paymentMethod: PaymentMethodLike | null | undefined;
    paymentStatus: PaymentStatusLike;
    hasActiveShipment?: boolean;
}

export interface ShipmentTransitionContext {
    attemptCount?: number;
    maxDeliveryAttempts?: number;
}

export type GuardResult =
    | { allowed: true }
    | { allowed: false; code: string; message: string };

const resolveAttemptBounds = (context?: ShipmentTransitionContext) => {
    const maxDeliveryAttempts = context?.maxDeliveryAttempts ?? DEFAULT_MAX_DELIVERY_ATTEMPTS;
    const attemptCount = context?.attemptCount ?? 0;

    if (!Number.isInteger(maxDeliveryAttempts) || maxDeliveryAttempts < 1) {
        throw new HttpError(400, 'maxDeliveryAttempts must be a positive integer.', 'INVALID_ATTEMPT_CONFIG');
    }

    if (!Number.isInteger(attemptCount) || attemptCount < 0) {
        throw new HttpError(400, 'attemptCount must be a non-negative integer.', 'INVALID_ATTEMPT_CONFIG');
    }

    return { attemptCount, maxDeliveryAttempts };
};

export const isTerminalShipmentStatus = (status: ShipmentStatus): boolean =>
    TERMINAL_SHIPMENT_STATUSES.has(status);

export const isActiveShipmentStatus = (status: ShipmentStatus): boolean =>
    !TERMINAL_SHIPMENT_STATUSES.has(status);

export const isTransitionInTable = (from: ShipmentStatus, to: ShipmentStatus): boolean =>
    SHIPMENT_TRANSITIONS[from].includes(to);

export const canCreateShipment = (order: ShipmentCreationOrderInput): GuardResult => {
    if (order.hasActiveShipment) {
        return {
            allowed: false,
            code: 'ACTIVE_SHIPMENT_EXISTS',
            message: 'Đơn hàng đã có vận đơn đang hoạt động.'
        };
    }

    if (!ORDER_READY_FOR_SHIPMENT_STATUSES.has(order.status)) {
        return {
            allowed: false,
            code: 'ORDER_NOT_READY_FOR_SHIPMENT',
            message: `Đơn hàng ở trạng thái ${order.status} chưa sẵn sàng để tạo vận đơn.`
        };
    }

    if (!order.paymentMethod) {
        return {
            allowed: false,
            code: 'ORDER_PAYMENT_NOT_ELIGIBLE',
            message: 'Đơn hàng chưa có phương thức thanh toán hợp lệ.'
        };
    }

    if (order.paymentMethod === 'CASH') {
        if (order.paymentStatus === 'PENDING' || order.paymentStatus === 'PAID') {
            return { allowed: true };
        }
        return {
            allowed: false,
            code: 'ORDER_PAYMENT_NOT_ELIGIBLE',
            message: `Đơn hàng COD/CASH ở trạng thái thanh toán ${order.paymentStatus} không thể tạo vận đơn.`
        };
    }

    if (ONLINE_PAYMENT_METHODS.has(order.paymentMethod)) {
        if (order.paymentStatus === 'PAID') {
            return { allowed: true };
        }
        return {
            allowed: false,
            code: 'ORDER_PAYMENT_NOT_ELIGIBLE',
            message: `Đơn hàng thanh toán trực tuyến (${order.paymentMethod}) phải ở trạng thái PAID trước khi tạo vận đơn.`
        };
    }

    return {
        allowed: false,
        code: 'ORDER_PAYMENT_NOT_ELIGIBLE',
        message: 'Phương thức thanh toán không được hỗ trợ để tạo vận đơn.'
    };
};

export const assertCanCreateShipment = (order: ShipmentCreationOrderInput): void => {
    const result = canCreateShipment(order);
    if (!result.allowed) {
        throw new HttpError(409, result.message, result.code);
    }
};

export const canTransitionShipment = (
    from: ShipmentStatus,
    to: ShipmentStatus,
    context?: ShipmentTransitionContext
): GuardResult => {
    const { attemptCount, maxDeliveryAttempts } = resolveAttemptBounds(context);

    if (RETURN_REQUIRED_ON_CANCEL_STATUSES.has(from) && to === 'CANCELLED') {
        return {
            allowed: false,
            code: 'CANCEL_REQUIRES_RETURNING',
            message: `Không thể chuyển trực tiếp từ ${from} sang CANCELLED; hủy đơn sau khi lấy hàng phải chuyển sang RETURNING.`
        };
    }

    if (!isTransitionInTable(from, to)) {
        return {
            allowed: false,
            code: 'INVALID_SHIPMENT_TRANSITION',
            message: `Không thể chuyển trạng thái vận đơn từ ${from} sang ${to}.`
        };
    }

    if (from === 'DELIVERY_FAILED' && attemptCount >= maxDeliveryAttempts && to !== 'RETURNING') {
        return {
            allowed: false,
            code: 'MAX_DELIVERY_ATTEMPTS_EXCEEDED',
            message: `Đã đạt/vượt số lần giao lại tối đa (${attemptCount}/${maxDeliveryAttempts}); chỉ cho phép chuyển sang RETURNING.`
        };
    }

    return { allowed: true };
};

export const assertShipmentTransition = (
    from: ShipmentStatus,
    to: ShipmentStatus,
    context?: ShipmentTransitionContext
): void => {
    const result = canTransitionShipment(from, to, context);
    if (!result.allowed) {
        throw new HttpError(409, result.message, result.code);
    }
};

export const getAllowedNextStatuses = (
    from: ShipmentStatus,
    context?: ShipmentTransitionContext
): ShipmentStatus[] => {
    const { attemptCount, maxDeliveryAttempts } = resolveAttemptBounds(context);

    return SHIPMENT_TRANSITIONS[from].filter((to) => {
        if (from === 'DELIVERY_FAILED' && attemptCount >= maxDeliveryAttempts) {
            return to === 'RETURNING';
        }
        return true;
    });
};

export const resolveCancelShipmentTarget = (
    currentStatus: ShipmentStatus
): 'CANCELLED' | 'RETURNING' => {
    if (DIRECT_CANCEL_ALLOWED_STATUSES.has(currentStatus)) {
        return 'CANCELLED';
    }

    if (RETURN_REQUIRED_ON_CANCEL_STATUSES.has(currentStatus)) {
        return 'RETURNING';
    }

    throw new HttpError(
        409,
        `Không thể hủy vận đơn khi đang ở trạng thái ${currentStatus}.`,
        'CANNOT_CANCEL_SHIPMENT'
    );
};
