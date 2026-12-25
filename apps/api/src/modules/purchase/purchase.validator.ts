import { PurchaseRequestStatus } from '@cafe-project/database';
import { z } from 'zod';
import { duplicateReceiptItemIndex } from './purchase.receipt-validation';

export const createPurchaseRequestSchema = z.object({
    supplierId: z.string().trim().min(1, 'Supplier is required.'),
    demandSourceKey: z.string().trim().min(8).max(200).optional(),
    notes: z.string().trim().max(1000, 'Notes must be at most 1000 characters.').optional().nullable(),
    aiGenerated: z.coerce.boolean().optional().default(false),
    items: z.array(z.object({
        inventoryId: z.string().trim().optional(),
        ingredientId: z.string().trim().optional(),
        quantity: z.coerce.number().int('Quantity must be an integer.').positive('Quantity must be greater than 0.'),
        unitPrice: z.coerce.number().finite().min(0, 'Unit price must be greater than or equal to 0.').optional().nullable(),
        notes: z.string().trim().max(1000, 'Item notes must be at most 1000 characters.').optional().nullable()
    }).superRefine((item, ctx) => {
        const hasInventory = Boolean(item.inventoryId && item.inventoryId.length > 0);
        const hasIngredient = Boolean(item.ingredientId && item.ingredientId.length > 0);
        if (hasInventory === hasIngredient) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Mỗi dòng yêu cầu nhập hàng phải chọn đúng 1 trong inventoryId hoặc ingredientId.',
                path: ['inventoryId']
            });
        }
    })).min(1, 'Items cannot be empty.')
});

export const rejectPurchaseRequestSchema = z.object({
    reason: z.string().trim().min(1, 'Reject reason is required.').max(1000, 'Reason must be at most 1000 characters.'),
    proposalId: z.string().trim().min(1).max(120).optional(),
    expectedStateVersion: z.string().regex(/^[a-f0-9]{64}$/).optional()
});

export const receivePurchaseRequestSchema = z.object({
    idempotencyKey: z.string().trim().min(1).max(200),
    purchaseOrderId: z.string().trim().min(1).optional(),
    supplierInvoiceNo: z.string().trim().max(200).optional().nullable(),
    note: z.string().trim().max(1000, 'Note must be at most 1000 characters.').optional().nullable(),
    items: z.array(z.object({
        purchaseRequestItemId: z.string().trim().min(1, 'Purchase request item is required.'),
        receivedQuantity: z.number().int().positive().max(2147483647),
        unitPrice: z.number().finite().positive().refine(v => /^\d{1,10}(?:\.\d{1,2})?$/.test(String(v)),
            'Đơn giá tối đa 10 chữ số nguyên và 2 chữ số thập phân.').optional(),
        batches: z.array(z.object({
            batchCode: z.string().trim().min(1).max(100).optional().nullable(),
            expirationDate: z.string().trim().transform(day => day.length === 10 ? day + 'T00:00:00+07:00' : day).pipe(z.string().datetime({ offset: true })).optional().nullable(),
            quantity: z.number().int().positive().max(2147483647)
        }).strict()).min(1)
    }).superRefine((data, ctx) => {
        if (data.batches && data.batches.length > 0) {
            const totalBatchQty = data.batches.reduce((sum, b) => sum + b.quantity, 0);
            if (totalBatchQty !== data.receivedQuantity) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: 'Tổng số lượng các lô phải bằng đúng số lượng nhận.',
                    path: ['batches']
                });
            }
        }
    })).min(1, 'Receive items cannot be empty.')
}).superRefine((data, ctx) => {
    const duplicateIndex = duplicateReceiptItemIndex(data.items);
    if (duplicateIndex !== -1) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Each purchase request item can appear only once per receipt.',
            path: ['items', duplicateIndex, 'purchaseRequestItemId']
        });
    }
});

export const markPurchaseRequestPaidSchema = z.object({
    paymentNote: z.string().trim().max(1000, 'Payment note must be at most 1000 characters.').optional().nullable()
});

export const purchaseRequestFiltersSchema = z.object({
    status: z.nativeEnum(PurchaseRequestStatus).optional(),
    supplierId: z.string().trim().optional(),
    aiGenerated: z.coerce.boolean().optional()
});

export type CreatePurchaseRequestInput = z.infer<typeof createPurchaseRequestSchema>;
export type RejectPurchaseRequestInput = z.infer<typeof rejectPurchaseRequestSchema>;
export type ReceivePurchaseRequestInput = z.infer<typeof receivePurchaseRequestSchema>;
export type MarkPurchaseRequestPaidInput = z.infer<typeof markPurchaseRequestPaidSchema>;
export type PurchaseRequestFiltersInput = z.infer<typeof purchaseRequestFiltersSchema>;
