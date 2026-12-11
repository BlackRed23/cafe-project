import { z } from 'zod';

export const scanInventorySchema = z.object({
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    scanBatch: z.boolean().optional(),
    createPendingPurchaseRequests: z.literal(true).optional(),
    triggerType: z.string().trim().min(1).default('MANUAL')
}).refine(input => !input.scanBatch || input.scope === 'PRODUCT', {
    message: 'Batch scans require PRODUCT scope.', path: ['scanBatch']
}).refine(input => !input.createPendingPurchaseRequests || input.triggerType === 'MANUAL_ADMIN_SCAN', {
    message: 'Chỉ quản lý được yêu cầu quét và lập yêu cầu nhập chờ duyệt.', path: ['triggerType']
}).optional().default({ triggerType: 'MANUAL' });

export const recommendReorderSchema = z.object({
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    force: z.boolean().optional().default(false)
}).optional().default({ force: false });
