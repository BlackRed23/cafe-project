import { DeliveryChannel, Prisma, ShipmentStatus, prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import type { ShipmentStatus as MachineShipmentStatus } from './shipment-state-machine';

export const shipmentDetailInclude = {
    order: {
        select: {
            id: true,
            userId: true,
            status: true,
            totalAmount: true,
            adjustmentTotal: true,
            shippingFee: true,
            shippingName: true,
            shippingPhone: true,
            shippingAddress: true,
            paymentMethod: true,
            paymentStatus: true
        }
    },
    assignedCourier: {
        select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            isActive: true
        }
    },
    events: {
        orderBy: { createdAt: 'asc' as const }
    }
} satisfies Prisma.ShipmentInclude;

export const shipmentListInclude = {
    order: {
        select: {
            id: true,
            userId: true,
            status: true,
            totalAmount: true,
            adjustmentTotal: true,
            shippingFee: true,
            shippingName: true,
            shippingPhone: true,
            shippingAddress: true,
            paymentMethod: true,
            paymentStatus: true
        }
    },
    assignedCourier: {
        select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            role: true,
            isActive: true
        }
    }
} satisfies Prisma.ShipmentInclude;

export type ShipmentDetailRecord = Prisma.ShipmentGetPayload<{ include: typeof shipmentDetailInclude }>;
export type ShipmentListRecord = Prisma.ShipmentGetPayload<{ include: typeof shipmentListInclude }>;

export interface CreateShipmentRecordInput {
    orderId: string;
    channel: DeliveryChannel;
    externalTrackingCode?: string | null;
    status: MachineShipmentStatus;
    assignedCourierId?: string | null;
    codAmount: Prisma.Decimal;
    actorId: string;
    requestId: string;
    reason?: string | null;
    eventPayload: Prisma.InputJsonValue;
}

export interface AssignShipmentRecordInput {
    shipmentId: string;
    expectedVersion: number;
    courierId: string;
    fromStatus: MachineShipmentStatus;
    toStatus: MachineShipmentStatus;
    actorId: string;
    requestId: string;
    reason?: string | null;
    eventPayload: Prisma.InputJsonValue;
}

export interface ShipmentQueryFilters {
    status?: ShipmentStatus;
    courierId?: string;
    codUnsettled?: boolean;
    codStatus?: 'UNSETTLED' | 'SETTLED';
    createdFrom?: Date;
    createdTo?: Date;
}

export interface SettleCodBatchInput {
    courierId: string;
    shipmentIds: string[];
    actorId: string;
    requestId: string;
    expectedTotalAmount?: Prisma.Decimal;
    note?: string;
}

export interface TransitionShipmentRecordInput {
    shipmentId: string;
    expectedVersion: number;
    fromStatus: MachineShipmentStatus;
    toStatus: MachineShipmentStatus;
    actorId: string;
    requestId: string;
    reason?: string | null;
    eventPayload: Prisma.InputJsonValue;
    pickupAt?: Date;
    deliveredAt?: Date;
    codCollectedAt?: Date;
    failedReason?: string | null;
    incrementAttemptCount?: boolean;
}

export const shipmentRepository = {
    async findOrderForShipment(orderId: string) {
        return prisma.order.findUnique({
            where: { id: orderId },
            include: {
                shipments: {
                    select: {
                        id: true,
                        status: true
                    }
                }
            }
        });
    },

    async findCourierById(courierId: string) {
        return prisma.user.findUnique({
            where: { id: courierId },
            select: {
                id: true,
                name: true,
                email: true,
                phone: true,
                role: true,
                isActive: true
            }
        });
    },

    async findById(id: string): Promise<ShipmentDetailRecord | null> {
        return prisma.shipment.findUnique({
            where: { id },
            include: shipmentDetailInclude
        });
    },

    async findMany(filters: ShipmentQueryFilters): Promise<ShipmentListRecord[]> {
        const where: Prisma.ShipmentWhereInput = {};

        if (filters.status) {
            where.status = filters.status;
        }

        if (filters.courierId) {
            where.assignedCourierId = filters.courierId;
        }

        if (filters.codUnsettled === true || filters.codStatus === 'UNSETTLED') {
            where.codCollectedAt = { not: null };
            where.codSettledAt = null;
        } else if (filters.codStatus === 'SETTLED') {
            where.codSettledAt = { not: null };
        }

        if (filters.createdFrom || filters.createdTo) {
            where.createdAt = {
                ...(filters.createdFrom ? { gte: filters.createdFrom } : {}),
                ...(filters.createdTo ? { lte: filters.createdTo } : {})
            };
        }

        return prisma.shipment.findMany({
            where,
            include: shipmentListInclude,
            orderBy: { createdAt: 'desc' }
        });
    },

    async createWithEvent(input: CreateShipmentRecordInput): Promise<ShipmentDetailRecord> {
        return prisma.$transaction(async (tx) => {
            const created = await tx.shipment.create({
                data: {
                    orderId: input.orderId,
                    channel: input.channel,
                    externalTrackingCode: input.externalTrackingCode ?? null,
                    status: input.status as ShipmentStatus,
                    assignedCourierId: input.assignedCourierId ?? null,
                    codAmount: input.codAmount,
                    events: {
                        create: {
                            fromStatus: ShipmentStatus.PENDING_ASSIGN,
                            toStatus: input.status as ShipmentStatus,
                            actorId: input.actorId,
                            reason: input.reason ?? null,
                            payload: input.eventPayload,
                            requestId: input.requestId
                        }
                    }
                },
                include: shipmentDetailInclude
            });

            return created;
        });
    },

    async assignCourierWithOptimisticLock(input: AssignShipmentRecordInput): Promise<ShipmentDetailRecord> {
        return prisma.$transaction(async (tx) => {
            const updated = await tx.shipment.updateMany({
                where: {
                    id: input.shipmentId,
                    version: input.expectedVersion
                },
                data: {
                    assignedCourierId: input.courierId,
                    status: input.toStatus as ShipmentStatus,
                    version: { increment: 1 }
                }
            });

            if (updated.count !== 1) {
                throw new HttpError(
                    409,
                    'Vận đơn đã được cập nhật bởi thao tác khác (xung đột version).',
                    'SHIPMENT_VERSION_CONFLICT'
                );
            }

            await tx.shipmentEvent.create({
                data: {
                    shipmentId: input.shipmentId,
                    fromStatus: input.fromStatus as ShipmentStatus,
                    toStatus: input.toStatus as ShipmentStatus,
                    actorId: input.actorId,
                    reason: input.reason ?? null,
                    payload: input.eventPayload,
                    requestId: input.requestId
                }
            });

            return tx.shipment.findUniqueOrThrow({
                where: { id: input.shipmentId },
                include: shipmentDetailInclude
            });
        });
    },

    async findEventByRequestId(shipmentId: string, requestId: string) {
        return prisma.shipmentEvent.findUnique({
            where: {
                shipmentId_requestId: {
                    shipmentId,
                    requestId
                }
            }
        });
    },

    async transitionWithOptimisticLock(input: TransitionShipmentRecordInput): Promise<ShipmentDetailRecord> {
        return prisma.$transaction(async (tx) => {
            const updateData: Prisma.ShipmentUpdateManyMutationInput = {
                status: input.toStatus as ShipmentStatus,
                version: { increment: 1 },
                ...(input.pickupAt ? { pickupAt: input.pickupAt } : {}),
                ...(input.deliveredAt ? { deliveredAt: input.deliveredAt } : {}),
                ...(input.codCollectedAt ? { codCollectedAt: input.codCollectedAt } : {}),
                ...(input.failedReason !== undefined ? { failedReason: input.failedReason } : {}),
                ...(input.incrementAttemptCount ? { attemptCount: { increment: 1 } } : {})
            };

            const updated = await tx.shipment.updateMany({
                where: {
                    id: input.shipmentId,
                    version: input.expectedVersion
                },
                data: updateData
            });

            if (updated.count !== 1) {
                throw new HttpError(
                    409,
                    'Vận đơn đã được cập nhật bởi thao tác khác (xung đột version).',
                    'SHIPMENT_VERSION_CONFLICT'
                );
            }

            await tx.shipmentEvent.create({
                data: {
                    shipmentId: input.shipmentId,
                    fromStatus: input.fromStatus as ShipmentStatus,
                    toStatus: input.toStatus as ShipmentStatus,
                    actorId: input.actorId,
                    reason: input.reason ?? null,
                    payload: input.eventPayload,
                    requestId: input.requestId
                }
            });

            return tx.shipment.findUniqueOrThrow({
                where: { id: input.shipmentId },
                include: shipmentDetailInclude
            });
        });
    },

    async findLatestPendingCashPayment(orderId: string) {
        return prisma.payment.findFirst({
            where: {
                orderId,
                method: 'CASH',
                status: { in: ['INITIATED', 'PENDING'] }
            },
            orderBy: { createdAt: 'desc' }
        });
    },

    async findPaidOnlinePayment(orderId: string) {
        return prisma.payment.findFirst({
            where: {
                orderId,
                method: { not: 'CASH' },
                status: 'PAID'
            },
            orderBy: { createdAt: 'desc' }
        });
    },

    async findOrderWithShipmentsForTracking(orderId: string) {
        return prisma.order.findUnique({
            where: { id: orderId },
            select: {
                id: true,
                userId: true,
                status: true,
                totalAmount: true,
                adjustmentTotal: true,
                shippingFee: true,
                shippingName: true,
                shippingPhone: true,
                shippingAddress: true,
                paymentMethod: true,
                paymentStatus: true,
                createdAt: true,
                updatedAt: true,
                shipments: {
                    orderBy: { createdAt: 'desc' },
                    include: {
                        assignedCourier: {
                            select: {
                                id: true,
                                name: true,
                                phone: true
                            }
                        },
                        events: {
                            orderBy: { createdAt: 'asc' },
                            select: {
                                id: true,
                                fromStatus: true,
                                toStatus: true,
                                reason: true,
                                createdAt: true
                            }
                        }
                    }
                }
            }
        });
    },

    async settleCodBatch(input: SettleCodBatchInput): Promise<{
        settledAt: Date;
        totalCodAmount: Prisma.Decimal;
        shipments: ShipmentDetailRecord[];
    }> {
        return prisma.$transaction(async (tx) => {
            const rows = await tx.shipment.findMany({
                where: { id: { in: input.shipmentIds } },
                include: shipmentDetailInclude
            });

            if (rows.length !== input.shipmentIds.length) {
                const foundIds = new Set(rows.map((r) => r.id));
                const missingIds = input.shipmentIds.filter((id) => !foundIds.has(id));
                throw new HttpError(
                    404,
                    `Không tìm thấy vận đơn: ${missingIds.join(', ')}.`,
                    'SHIPMENT_NOT_FOUND'
                );
            }

            let totalCodAmount = new Prisma.Decimal(0);

            for (const row of rows) {
                if (row.assignedCourierId !== input.courierId) {
                    throw new HttpError(
                        409,
                        `Vận đơn ${row.id} không thuộc shipper ${input.courierId}.`,
                        'SHIPMENT_COURIER_MISMATCH'
                    );
                }

                if (row.codSettledAt !== null) {
                    throw new HttpError(
                        409,
                        `Vận đơn ${row.id} đã được đối soát COD trước đó.`,
                        'COD_ALREADY_SETTLED'
                    );
                }

                const codDecimal = new Prisma.Decimal(row.codAmount);
                if (row.status !== ShipmentStatus.DELIVERED || !row.codCollectedAt || codDecimal.lte(0)) {
                    throw new HttpError(
                        409,
                        `Vận đơn ${row.id} chưa thu tiền COD hợp lệ để đối soát.`,
                        'COD_NOT_COLLECTED'
                    );
                }

                totalCodAmount = totalCodAmount.plus(codDecimal);
            }

            if (input.expectedTotalAmount && !totalCodAmount.equals(input.expectedTotalAmount)) {
                throw new HttpError(
                    409,
                    `Tổng tiền COD không khớp (kỳ vọng ${input.expectedTotalAmount.toFixed(2)}, thực tế ${totalCodAmount.toFixed(2)}).`,
                    'COD_AMOUNT_MISMATCH'
                );
            }

            const settledAt = new Date();
            const updated = await tx.shipment.updateMany({
                where: {
                    id: { in: input.shipmentIds },
                    assignedCourierId: input.courierId,
                    status: ShipmentStatus.DELIVERED,
                    codCollectedAt: { not: null },
                    codSettledAt: null
                },
                data: {
                    codSettledAt: settledAt,
                    version: { increment: 1 }
                }
            });

            if (updated.count !== input.shipmentIds.length) {
                throw new HttpError(
                    409,
                    'Một hoặc nhiều vận đơn đã được đối soát đồng thời hoặc không còn hợp lệ.',
                    'COD_ALREADY_SETTLED'
                );
            }

            const eventRequestId = `cod-settle:${input.requestId}`.slice(0, 128);
            for (const row of rows) {
                const codDecimal = new Prisma.Decimal(row.codAmount);
                await tx.shipmentEvent.create({
                    data: {
                        shipmentId: row.id,
                        fromStatus: row.status,
                        toStatus: row.status,
                        actorId: input.actorId,
                        reason: input.note ?? 'Admin confirmed COD settlement',
                        requestId: eventRequestId,
                        payload: {
                            action: 'COD_SETTLED',
                            courierId: input.courierId,
                            codAmount: codDecimal.toFixed(2),
                            batchTotalCodAmount: totalCodAmount.toFixed(2),
                            batchShipmentIds: input.shipmentIds,
                            settledAt: settledAt.toISOString()
                        }
                    }
                });
            }

            const settledShipments = await tx.shipment.findMany({
                where: { id: { in: input.shipmentIds } },
                include: shipmentDetailInclude,
                orderBy: { createdAt: 'desc' }
            });

            return {
                settledAt,
                totalCodAmount,
                shipments: settledShipments
            };
        });
    }
};
