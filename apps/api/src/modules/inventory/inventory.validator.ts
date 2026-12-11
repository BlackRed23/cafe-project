import { z } from 'zod';

export const inventoryIdSchema = z.string().trim().min(1, 'Mã tồn kho là bắt buộc.');

export const importInventorySchema = z.object({
    inventoryId: inventoryIdSchema,
    supplierProductId: z.string().trim().min(1, 'Supplier product is required.').optional(),
    supplierId: z.string().trim().min(1, 'Supplier is required.').optional(),
    quantity: z.coerce.number().int('Số lượng phải là số nguyên.').positive('Số lượng phải lớn hơn 0.').optional(),
    purchaseQuantity: z.coerce.number().finite().positive('Số lượng nhập phải lớn hơn 0.').optional(),
    batchCode: z.string().trim().optional(),
    expirationDate: z.string().trim().min(1, 'Ngày hết hạn là bắt buộc.'),
    note: z.string().trim().max(1000, 'Ghi chú tối đa 1000 ký tự.').optional().nullable()
}).superRefine((data, ctx) => {
    if (data.quantity === undefined && data.purchaseQuantity === undefined) {
        ctx.addIssue({
            code: 'custom',
            message: 'Quantity or purchaseQuantity is required.',
            path: ['quantity']
        });
    }
});

export const adjustInventorySchema = z.object({
    inventoryId: inventoryIdSchema,
    batchId: z.string().trim().min(1, 'Mã lô là bắt buộc.').optional(),
    quantity: z.coerce.number().int('Số lượng phải là số nguyên.').refine((value) => value !== 0, 'Số lượng điều chỉnh không được bằng 0.'),
    note: z.string().trim().max(1000, 'Ghi chú tối đa 1000 ký tự.').optional().nullable()
});

const reconciliationFields = {
    requestId: z.string().uuid(),
    itemId: inventoryIdSchema,
    batchId: inventoryIdSchema,
    reason: z.string().trim().min(1, 'Vui lòng nhập lý do chênh lệch.').max(1000)
};
const physicalQty = z.number().finite().nonnegative().max(99999999999.999)
    .refine(value => Math.abs(value * 1000 - Math.round(value * 1000)) < 0.0001,
        'Số lượng nguyên liệu có tối đa 3 chữ số thập phân.');
const packagedQty = z.number().int().min(0).max(2147483647);
export const reconcileStockSchema = z.discriminatedUnion('kind', [
    z.object({ ...reconciliationFields, kind: z.literal('INGREDIENT'),
        expectedQuantity: physicalQty, actualQuantity: physicalQty,
        expectedRowVersion: z.number().int().nonnegative() }).strict(),
    z.object({ ...reconciliationFields, kind: z.literal('PRODUCT'),
        expectedQuantity: packagedQty, actualQuantity: packagedQty,
        expectedUpdatedAt: z.iso.datetime() }).strict()
]);
export type ReconcileStockInput = z.infer<typeof reconcileStockSchema>;

export const updateThresholdSchema = z.object({
    inventoryId: inventoryIdSchema,
    minThreshold: z.coerce.number().int('Ngưỡng phải là số nguyên.').min(0, 'Ngưỡng không được âm.')
});

export type ImportInventoryInput = z.infer<typeof importInventorySchema>;
export type AdjustInventoryInput = z.infer<typeof adjustInventorySchema>;
export type UpdateThresholdInput = z.infer<typeof updateThresholdSchema>;
