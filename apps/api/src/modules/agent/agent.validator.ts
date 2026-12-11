import { z } from 'zod';

export const scanInventorySchema = z.object({
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    scanBatch: z.boolean().optional(),
    inventoryObservationOnly: z.literal(true).optional(),
    createPendingPurchaseRequests: z.literal(true).optional(),
    triggerType: z.string().trim().min(1).default('MANUAL')
}).refine(input => !input.scanBatch || input.scope === 'PRODUCT', {
    message: 'Batch scans require PRODUCT scope.', path: ['scanBatch']
}).refine(input => !input.createPendingPurchaseRequests || input.triggerType === 'MANUAL_ADMIN_SCAN', {
    message: 'Chỉ quản lý được yêu cầu quét và lập yêu cầu nhập chờ duyệt.', path: ['triggerType']
}).refine(input => !(input.inventoryObservationOnly && input.createPendingPurchaseRequests), {
    message: 'Chế độ quan sát tồn kho không được phép tạo yêu cầu nhập hàng.', path: ['inventoryObservationOnly']
}).optional().default({ triggerType: 'MANUAL' });

/**
 * Strictly strips any client-supplied permission/tool/purchase flags.
 * Purpose and tool allowlist are always decided server-side.
 */
export const startInventoryAnalysisSchema = z.object({
    productIds: z.array(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)).max(200).optional(),
    ingredientIds: z.array(z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)).max(200).optional(),
}).strip().optional().default({});

export const recommendReorderSchema = z.object({
    productIds: z.array(z.string().trim().min(1)).optional(),
    ingredientIds: z.array(z.string().trim().min(1)).optional(),
    scope: z.enum(['ALL', 'PRODUCT', 'INGREDIENT']).optional(),
    force: z.boolean().optional().default(false)
}).optional().default({ force: false });
