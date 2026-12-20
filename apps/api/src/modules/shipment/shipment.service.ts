import { randomUUID } from 'node:crypto';
import { DeliveryChannel, Prisma, ShipmentStatus as PrismaShipmentStatus } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import type { JwtUserPayload } from '../auth/auth.service';
import { updatePaymentStatus } from '../payment/payment.service';
import {
    suggestPaymentRefundForShipmentReturn,
    type ShipmentReturnRefundSuggestion
} from '../payment/payment-refund.service';
import {
    ONLINE_PAYMENT_METHODS,
    assertCanCreateShipment,
    assertShipmentTransition,
    isActiveShipmentStatus,
    type OrderStatusLike,
    type PaymentMethodLike,
    type PaymentStatusLike,
    type ShipmentStatus
} from './shipment-state-machine';
import {
    shipmentRepository,
    type ShipmentDetailRecord,
    type ShipmentListRecord
} from './shipment.repository';
import type {
    AssignShipmentInput,
    CodSettlementInput,
    CreateShipmentInput,
    ShipmentFiltersInput,
    TransitionShipmentInput
} from './shipment.validator';

const INTERNAL_COURIER_ROLES = new Set(['ADMIN', 'STAFF']);

const toShipmentDto = (shipment: ShipmentListRecord | ShipmentDetailRecord) => ({
    id: shipment.id,
    orderId: shipment.orderId,
    channel: shipment.channel,
    externalTrackingCode: shipment.externalTrackingCode ?? null,
    status: shipment.status,
    assignedCourierId: shipment.assignedCourierId ?? null,
    assignedCourier: shipment.assignedCourier
        ? {
              id: shipment.assignedCourier.id,
              name: shipment.assignedCourier.name,
              email: shipment.assignedCourier.email,
              phone: shipment.assignedCourier.phone ?? null,
              role: shipment.assignedCourier.role
          }
        : null,
    codAmount: Number(shipment.codAmount ?? 0),
    codCollectedAt: shipment.codCollectedAt ?? null,
    codSettledAt: shipment.codSettledAt ?? null,
    pickupAt: shipment.pickupAt ?? null,
    deliveredAt: shipment.deliveredAt ?? null,
    failedReason: shipment.failedReason ?? null,
    attemptCount: shipment.attemptCount,
    version: shipment.version,
    order: shipment.order
        ? {
              id: shipment.order.id,
              userId: shipment.order.userId,
              status: shipment.order.status,
              totalAmount: Number(shipment.order.totalAmount ?? 0),
              adjustmentTotal: Number(shipment.order.adjustmentTotal ?? 0),
              shippingFee: Number(shipment.order.shippingFee ?? 0),
              shippingName: shipment.order.shippingName ?? null,
              shippingPhone: shipment.order.shippingPhone ?? null,
              shippingAddress: shipment.order.shippingAddress ?? null,
              paymentMethod: shipment.order.paymentMethod ?? null,
              paymentStatus: shipment.order.paymentStatus
          }
        : null,
    ...('events' in shipment
        ? {
              events: shipment.events.map((event) => ({
                  id: event.id,
                  shipmentId: event.shipmentId,
                  fromStatus: event.fromStatus,
                  toStatus: event.toStatus,
                  actorId: event.actorId,
                  reason: event.reason ?? null,
                  payload: event.payload,
                  requestId: event.requestId,
                  createdAt: event.createdAt
              }))
          }
        : {}),
    createdAt: shipment.createdAt,
    updatedAt: shipment.updatedAt
});

export type ShipmentDto = ReturnType<typeof toShipmentDto>;

const ensureValidInternalCourier = async (courierId: string) => {
    const courier = await shipmentRepository.findCourierById(courierId);
    if (!courier) {
        throw new HttpError(404, 'Không tìm thấy nhân viên giao hàng nội bộ.', 'COURIER_NOT_FOUND');
    }
    if (!courier.isActive) {
        throw new HttpError(409, 'Tài khoản shipper nội bộ đang bị khóa.', 'COURIER_INACTIVE');
    }
    if (!INTERNAL_COURIER_ROLES.has(courier.role)) {
        throw new HttpError(
            409,
            'Chỉ tài khoản nội bộ (STAFF/ADMIN) mới có thể được gán làm shipper.',
            'COURIER_ROLE_INVALID'
        );
    }
    return courier;
};

const resolveDateRange = (filters: ShipmentFiltersInput): { createdFrom?: Date; createdTo?: Date } => {
    if (filters.date) {
        const start = new Date(`${filters.date}T00:00:00.000Z`);
        const end = new Date(`${filters.date}T23:59:59.999Z`);
        return { createdFrom: start, createdTo: end };
    }

    const createdFrom = filters.from
        ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(filters.from) ? `${filters.from}T00:00:00.000Z` : filters.from)
        : undefined;
    const createdTo = filters.to
        ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? `${filters.to}T23:59:59.999Z` : filters.to)
        : undefined;

    return { createdFrom, createdTo };
};

export const createShipmentFromOrder = async (
    input: CreateShipmentInput,
    actor: JwtUserPayload
): Promise<ShipmentDto> => {
    const order = await shipmentRepository.findOrderForShipment(input.orderId);
    if (!order) {
        throw new HttpError(404, 'Không tìm thấy đơn hàng.', 'ORDER_NOT_FOUND');
    }

    const hasActiveShipment = (order.shipments ?? []).some((s) =>
        isActiveShipmentStatus(s.status as ShipmentStatus)
    );

    assertCanCreateShipment({
        status: order.status as OrderStatusLike,
        paymentMethod: (order.paymentMethod ?? null) as PaymentMethodLike | null,
        paymentStatus: order.paymentStatus as PaymentStatusLike,
        hasActiveShipment
    });

    let initialStatus: ShipmentStatus = 'PENDING_ASSIGN';
    if (input.assignedCourierId) {
        await ensureValidInternalCourier(input.assignedCourierId);
        initialStatus = 'ASSIGNED';
    }

    const payableTotal = Math.max(
        Number(order.totalAmount ?? 0) + Number(order.adjustmentTotal ?? 0),
        0
    );
    const codAmountNumber =
        order.paymentMethod === 'CASH' && order.paymentStatus !== 'PAID' ? payableTotal : 0;

    const requestId = input.requestId ?? `create-${randomUUID()}`;

    const shipment = await shipmentRepository.createWithEvent({
        orderId: order.id,
        channel: DeliveryChannel.INTERNAL,
        externalTrackingCode: input.externalTrackingCode ?? null,
        status: initialStatus,
        assignedCourierId: input.assignedCourierId ?? null,
        codAmount: new Prisma.Decimal(codAmountNumber.toFixed(2)),
        actorId: actor.id,
        requestId,
        reason: input.note ?? 'Shipment created by admin',
        eventPayload: {
            action: 'CREATE_SHIPMENT',
            orderId: order.id,
            channel: DeliveryChannel.INTERNAL,
            assignedCourierId: input.assignedCourierId ?? null,
            codAmount: codAmountNumber
        }
    });

    return toShipmentDto(shipment);
};

export const assignShipmentCourier = async (
    shipmentId: string,
    input: AssignShipmentInput,
    actor: JwtUserPayload
): Promise<ShipmentDto> => {
    const shipment = await shipmentRepository.findById(shipmentId);
    if (!shipment) {
        throw new HttpError(404, 'Không tìm thấy vận đơn.', 'SHIPMENT_NOT_FOUND');
    }

    if (shipment.version !== input.expectedVersion) {
        throw new HttpError(
            409,
            'Vận đơn đã được cập nhật bởi thao tác khác (xung đột version).',
            'SHIPMENT_VERSION_CONFLICT'
        );
    }

    const currentStatus = shipment.status as ShipmentStatus;
    const isReassign = currentStatus === 'ASSIGNED';

    if (isReassign) {
        if (shipment.assignedCourierId === input.courierId) {
            throw new HttpError(
                409,
                'Shipper này đã được gán cho vận đơn hiện tại.',
                'COURIER_ALREADY_ASSIGNED'
            );
        }
    } else {
        assertShipmentTransition(currentStatus, 'ASSIGNED', {
            attemptCount: shipment.attemptCount
        });
    }

    await ensureValidInternalCourier(input.courierId);

    const requestId = input.requestId ?? `assign-${randomUUID()}`;

    const updated = await shipmentRepository.assignCourierWithOptimisticLock({
        shipmentId: shipment.id,
        expectedVersion: input.expectedVersion,
        courierId: input.courierId,
        fromStatus: currentStatus,
        toStatus: 'ASSIGNED',
        actorId: actor.id,
        requestId,
        reason: input.reason ?? (isReassign ? 'Reassigned internal courier' : 'Assigned internal courier'),
        eventPayload: {
            action: isReassign ? 'REASSIGN_COURIER' : 'ASSIGN_COURIER',
            previousCourierId: shipment.assignedCourierId ?? null,
            courierId: input.courierId,
            expectedVersion: input.expectedVersion
        }
    });

    return toShipmentDto(updated);
};

export const getShipments = async (filters: ShipmentFiltersInput): Promise<ShipmentDto[]> => {
    const { createdFrom, createdTo } = resolveDateRange(filters);
    const shipments = await shipmentRepository.findMany({
        status: filters.status as PrismaShipmentStatus | undefined,
        courierId: filters.courierId,
        codUnsettled: filters.codUnsettled,
        codStatus: filters.codStatus,
        createdFrom,
        createdTo
    });

    return shipments.map(toShipmentDto);
};

export const getShipmentById = async (shipmentId: string): Promise<ShipmentDto> => {
    const shipment = await shipmentRepository.findById(shipmentId);
    if (!shipment) {
        throw new HttpError(404, 'Không tìm thấy vận đơn.', 'SHIPMENT_NOT_FOUND');
    }

    return toShipmentDto(shipment);
};

export const getMyAssignedShipments = async (
    filters: ShipmentFiltersInput,
    actor: JwtUserPayload
): Promise<ShipmentDto[]> => {
    const { createdFrom, createdTo } = resolveDateRange(filters);
    const shipments = await shipmentRepository.findMany({
        status: filters.status as PrismaShipmentStatus | undefined,
        courierId: actor.id,
        createdFrom,
        createdTo
    });

    return shipments.map(toShipmentDto);
};

export interface TransitionShipmentResult {
    shipment: ShipmentDto;
    idempotentReplay: boolean;
    codPaymentUpdated: boolean;
    refundSuggestion: ShipmentReturnRefundSuggestion | null;
}

export const transitionShipmentStatus = async (
    shipmentId: string,
    input: TransitionShipmentInput,
    actor: JwtUserPayload
): Promise<TransitionShipmentResult> => {
    const shipment = await shipmentRepository.findById(shipmentId);
    if (!shipment) {
        throw new HttpError(404, 'Không tìm thấy vận đơn.', 'SHIPMENT_NOT_FOUND');
    }

    if (actor.role !== 'ADMIN' && shipment.assignedCourierId !== actor.id) {
        throw new HttpError(
            403,
            'Bạn chỉ có thể cập nhật vận đơn được gán cho mình.',
            'SHIPMENT_COURIER_FORBIDDEN'
        );
    }

    const existingEvent = await shipmentRepository.findEventByRequestId(shipment.id, input.requestId);
    if (existingEvent) {
        if (existingEvent.toStatus !== input.toStatus || existingEvent.actorId !== actor.id) {
            throw new HttpError(
                409,
                'requestId đã được sử dụng với trạng thái đích hoặc người thực hiện khác.',
                'REQUEST_ID_CONFLICT'
            );
        }

        const existingPayload = (existingEvent.payload ?? {}) as {
            codPaymentUpdated?: boolean;
            refundSuggestion?: ShipmentReturnRefundSuggestion | null;
        };

        return {
            shipment: toShipmentDto(shipment),
            idempotentReplay: true,
            codPaymentUpdated: Boolean(existingPayload.codPaymentUpdated),
            refundSuggestion: existingPayload.refundSuggestion ?? null
        };
    }

    if (shipment.version !== input.expectedVersion) {
        throw new HttpError(
            409,
            'Vận đơn đã được cập nhật bởi thao tác khác (xung đột version).',
            'SHIPMENT_VERSION_CONFLICT'
        );
    }

    const currentStatus = shipment.status as ShipmentStatus;
    assertShipmentTransition(currentStatus, input.toStatus, {
        attemptCount: shipment.attemptCount
    });

    const now = new Date();
    const isCodOrder =
        shipment.order?.paymentMethod === 'CASH' &&
        Number(shipment.codAmount ?? 0) > 0 &&
        shipment.order.paymentStatus !== 'PAID';

    const failedReason =
        input.toStatus === 'DELIVERY_FAILED'
            ? (input.failedReason?.trim() || input.reason?.trim() || null)
            : undefined;

    const updated = await shipmentRepository.transitionWithOptimisticLock({
        shipmentId: shipment.id,
        expectedVersion: input.expectedVersion,
        fromStatus: currentStatus,
        toStatus: input.toStatus,
        actorId: actor.id,
        requestId: input.requestId,
        reason: input.reason ?? failedReason ?? null,
        eventPayload: {
            ...(input.payload ?? {}),
            action: 'TRANSITION_STATUS',
            fromStatus: currentStatus,
            toStatus: input.toStatus,
            expectedVersion: input.expectedVersion
        },
        pickupAt: input.toStatus === 'PICKED_UP' ? (shipment.pickupAt ?? now) : undefined,
        deliveredAt: input.toStatus === 'DELIVERED' ? now : undefined,
        codCollectedAt: input.toStatus === 'DELIVERED' && isCodOrder ? (shipment.codCollectedAt ?? now) : undefined,
        failedReason,
        incrementAttemptCount: input.toStatus === 'DELIVERY_FAILED'
    });

    let codPaymentUpdated = false;
    if (input.toStatus === 'DELIVERED' && isCodOrder) {
        const cashPayment = await shipmentRepository.findLatestPendingCashPayment(shipment.orderId);
        if (cashPayment) {
            await updatePaymentStatus(
                cashPayment.id,
                {
                    status: 'PAID',
                    note: `COD collected on delivery (shipment=${shipment.id}, requestId=${input.requestId})`
                },
                actor
            );
            codPaymentUpdated = true;
        }
    }

    let refundSuggestion: ShipmentReturnRefundSuggestion | null = null;
    if (
        input.toStatus === 'RETURNED' &&
        shipment.order?.paymentMethod &&
        ONLINE_PAYMENT_METHODS.has(shipment.order.paymentMethod as PaymentMethodLike) &&
        shipment.order.paymentStatus === 'PAID'
    ) {
        const paidOnlinePayment = await shipmentRepository.findPaidOnlinePayment(shipment.orderId);
        if (paidOnlinePayment) {
            refundSuggestion = await suggestPaymentRefundForShipmentReturn(
                {
                    paymentId: paidOnlinePayment.id,
                    orderId: shipment.orderId,
                    shipmentId: shipment.id,
                    amount: Number(paidOnlinePayment.amount),
                    requestId: input.requestId,
                    reason:
                        input.reason ??
                        `Hoàn hàng về cửa hàng (shipment ${shipment.id})`
                },
                actor
            );
        }
    }

    const refreshed = codPaymentUpdated
        ? ((await shipmentRepository.findById(shipment.id)) ?? updated)
        : updated;

    return {
        shipment: toShipmentDto(refreshed),
        idempotentReplay: false,
        codPaymentUpdated,
        refundSuggestion
    };
};

export const getOrderTracking = async (orderId: string, actor: JwtUserPayload) => {
    const order = await shipmentRepository.findOrderWithShipmentsForTracking(orderId);
    if (!order) {
        throw new HttpError(404, 'Không tìm thấy đơn hàng.', 'ORDER_NOT_FOUND');
    }

    if (actor.role === 'CUSTOMER' && order.userId !== actor.id) {
        throw new HttpError(
            403,
            'Bạn chỉ có thể theo dõi vận đơn của chính mình.',
            'ORDER_TRACKING_FORBIDDEN'
        );
    }

    const shipments = order.shipments.map((s) => ({
        id: s.id,
        channel: s.channel,
        externalTrackingCode: s.externalTrackingCode ?? null,
        status: s.status,
        codAmount: Number(s.codAmount ?? 0),
        codCollectedAt: s.codCollectedAt ?? null,
        pickupAt: s.pickupAt ?? null,
        deliveredAt: s.deliveredAt ?? null,
        failedReason: s.failedReason ?? null,
        attemptCount: s.attemptCount,
        courier: s.assignedCourier
            ? {
                  name: s.assignedCourier.name,
                  phone: s.assignedCourier.phone ?? null
              }
            : null,
        timeline: s.events.map((e) => ({
            id: e.id,
            fromStatus: e.fromStatus,
            toStatus: e.toStatus,
            reason: e.reason ?? null,
            createdAt: e.createdAt
        })),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
    }));

    return {
        orderId: order.id,
        orderStatus: order.status,
        paymentMethod: order.paymentMethod ?? null,
        paymentStatus: order.paymentStatus,
        shippingName: order.shippingName ?? null,
        shippingPhone: order.shippingPhone ?? null,
        shippingAddress: order.shippingAddress ?? null,
        currentShipment: shipments[0] ?? null,
        shipments
    };
};

export const settleCodShipments = async (
    input: CodSettlementInput,
    actor: JwtUserPayload
) => {
    await ensureValidInternalCourier(input.courierId);

    const expectedTotalAmount =
        input.expectedTotalAmount !== undefined
            ? new Prisma.Decimal(input.expectedTotalAmount)
            : undefined;

    const result = await shipmentRepository.settleCodBatch({
        courierId: input.courierId,
        shipmentIds: input.shipmentIds,
        actorId: actor.id,
        requestId: input.requestId,
        expectedTotalAmount,
        note: input.note
    });

    return {
        requestId: input.requestId,
        courierId: input.courierId,
        settledAt: result.settledAt,
        shipmentCount: result.shipments.length,
        totalCodAmount: result.totalCodAmount.toFixed(2),
        totalCodAmountNumber: Number(result.totalCodAmount),
        shipmentIds: result.shipments.map((s) => s.id),
        shipments: result.shipments.map(toShipmentDto)
    };
};
