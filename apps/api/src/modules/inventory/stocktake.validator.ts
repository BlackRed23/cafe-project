import { z } from 'zod';

const id = z.string().trim().min(1);
const uuid = z.string().uuid('requestId phải là UUID hợp lệ.');
const note = z.string().trim().min(1, 'Vui lòng nhập lý do.').max(1000);
const quantity = z.number().finite().nonnegative('Số lượng kiểm kê không được âm.')
    .max(99999999999.999).refine(
        n => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.00001,
        'Số lượng kiểm kê có tối đa 3 chữ số thập phân.'
    );

export const stocktakeEntrySchema = z.object({
    requestId: uuid,
    batchId: id,
    expectedCursor: z.string().regex(/^\d+$/, 'Cần mã phiên bản tồn kho hợp lệ.'),
    expectedRevision: z.number().int().nonnegative(),
    actualQty: quantity,
    reason: note,
    reasonCategory: z.enum(['COUNTED', 'DAMAGED', 'VERIFIED_WASTE', 'WRONG_LOT', 'EXPIRED', 'UNEXPLAINED'])
}).strict();

export const stocktakeSubmitSchema = z.object({ requestId: uuid }).strict();
export const stocktakeDecisionSchema = z.object({ requestId: uuid, reason: note }).strict();
export const stocktakeListSchema = z.object({
    view: z.enum(['ALL', 'ACTIVE', 'HISTORY']).default('ALL'),
    q: z.string().trim().max(120).default(''),
    page: z.coerce.number().int().min(1).max(100000).default(1)
}).strict();
export type StocktakeListInput = z.infer<typeof stocktakeListSchema>;
export type StocktakeEntryInput = z.infer<typeof stocktakeEntrySchema>;
export type StocktakeSubmitInput = z.infer<typeof stocktakeSubmitSchema>;
export type StocktakeDecisionInput = z.infer<typeof stocktakeDecisionSchema>;
