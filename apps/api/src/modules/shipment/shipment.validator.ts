import { z } from 'zod';
import { SHIPMENT_STATUSES } from './shipment-state-machine';

const isoDateString = z
    .string()
    .trim()
    .refine((value) => {
        if (!value) return false;
        const parsed = new Date(value);
        return Number.isFinite(parsed.getTime());
    }, 'Ngày không hợp lệ.');

export const createShipmentSchema = z.object({
    orderId: z.string().trim().min(1, 'orderId là bắt buộc.'),
    assignedCourierId: z.string().trim().min(1, 'assignedCourierId không hợp lệ.').optional(),
    externalTrackingCode: z.string().trim().min(1).max(128).optional().nullable(),
    requestId: z.string().trim().min(1).max(128).optional(),
    note: z.string().trim().max(500).optional()
});

export const assignShipmentSchema = z.object({
    courierId: z.string().trim().min(1, 'courierId là bắt buộc.'),
    expectedVersion: z
        .number({ error: 'expectedVersion phải là số nguyên không âm.' })
        .int('expectedVersion phải là số nguyên.')
        .nonnegative('expectedVersion không được âm.'),
    requestId: z.string().trim().min(1).max(128).optional(),
    reason: z.string().trim().max(500).optional()
});

export const shipmentFiltersSchema = z
    .object({
        status: z.enum(SHIPMENT_STATUSES).optional(),
        courierId: z.string().trim().min(1).optional(),
        codUnsettled: z
            .enum(['true', 'false'])
            .transform((value) => value === 'true')
            .optional(),
        codStatus: z.enum(['UNSETTLED', 'SETTLED']).optional(),
        date: z
            .string()
            .trim()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'date phải có định dạng YYYY-MM-DD.')
            .optional(),
        from: isoDateString.optional(),
        to: isoDateString.optional()
    })
    .refine(
        (data) => {
            if (!data.from || !data.to) return true;
            return new Date(data.from).getTime() <= new Date(data.to).getTime();
        },
        { message: 'from phải nhỏ hơn hoặc bằng to.' }
    );

export const transitionShipmentSchema = z
    .object({
        toStatus: z.enum(SHIPMENT_STATUSES),
        requestId: z
            .string({ error: 'requestId là bắt buộc.' })
            .trim()
            .min(1, 'requestId là bắt buộc.')
            .max(128, 'requestId tối đa 128 ký tự.'),
        expectedVersion: z
            .number({ error: 'expectedVersion phải là số nguyên không âm.' })
            .int('expectedVersion phải là số nguyên.')
            .nonnegative('expectedVersion không được âm.'),
        reason: z.string().trim().max(500).optional(),
        failedReason: z.string().trim().max(500).optional(),
        payload: z.record(z.string(), z.unknown()).optional()
    })
    .refine(
        (data) => {
            if (data.toStatus !== 'DELIVERY_FAILED') return true;
            return Boolean(data.failedReason?.trim() || data.reason?.trim());
        },
        { message: 'Cần cung cấp lý do thất bại (failedReason hoặc reason) khi chuyển DELIVERY_FAILED.' }
    );

export const codSettlementSchema = z
    .object({
        courierId: z.string().trim().min(1, 'courierId là bắt buộc.'),
        shipmentIds: z
            .array(z.string().trim().min(1, 'shipmentId không hợp lệ.'))
            .min(1, 'Cần ít nhất 1 vận đơn để đối soát COD.')
            .max(200, 'Tối đa 200 vận đơn mỗi lần đối soát.'),
        requestId: z
            .string({ error: 'requestId là bắt buộc.' })
            .trim()
            .min(1, 'requestId là bắt buộc.')
            .max(120, 'requestId tối đa 120 ký tự.'),
        expectedTotalAmount: z
            .union([z.number().nonnegative(), z.string().trim().regex(/^\d+(\.\d{1,2})?$/)])
            .optional(),
        note: z.string().trim().max(500).optional()
    })
    .refine((data) => new Set(data.shipmentIds).size === data.shipmentIds.length, {
        message: 'shipmentIds không được chứa mã vận đơn trùng lặp.'
    });

export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;
export type AssignShipmentInput = z.infer<typeof assignShipmentSchema>;
export type ShipmentFiltersInput = z.infer<typeof shipmentFiltersSchema>;
export type TransitionShipmentInput = z.infer<typeof transitionShipmentSchema>;
export type CodSettlementInput = z.infer<typeof codSettlementSchema>;
