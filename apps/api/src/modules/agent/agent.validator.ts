import { z } from 'zod';

export const scanInventorySchema = z.object({
    inventoryObservationOnly: z.literal(true).optional(),
    createPendingPurchaseRequests: z.literal(true).optional(),
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    triggerType: z.string().trim().min(1).default('MANUAL')
}).refine(input => !input.createPendingPurchaseRequests ||
    (!input.inventoryObservationOnly && input.triggerType === 'MANUAL_ADMIN_SCAN'),
    { message: 'Chỉ quản lý được yêu cầu quét và lập phiếu nhập chờ duyệt.' })
    .optional().default({ triggerType: 'MANUAL' });

export const recommendReorderSchema = z.object({
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    force: z.boolean().optional().default(false)
}).optional().default({ force: false });
