import { z } from 'zod';

// Bounds limit one administrative transaction, not the number of items in the catalog.
const MAX_DAYS = 90;
const MAX_LINES = 2000;
const item = z.object({
    productId: z.string().trim().min(1).max(120),
    quantity: z.coerce.number().int().positive().max(1000000)
});
const date = z.iso.date();
const day = z.object({ date, items: z.array(item).max(MAX_LINES) });
const isConsecutive = (dates: string[]) => dates.every((value, i) => i === 0 ||
    Date.parse(value) - Date.parse(dates[i - 1]!) === 86400000);
const note = z.string().max(500).refine(value => !/\[(?:sim-|restore-of:)/i.test(value),
    'Ghi chú không được chứa mã kỹ thuật của giao dịch mô phỏng.').optional().nullable();

const previewDates = z.array(date).min(1).max(MAX_DAYS).refine(isConsecutive, 'Các ngày mô phỏng phải liên tiếp.');
const selectedPreviewSchema = z.object({
    dates: previewDates,
    items: z.array(item).min(1).max(MAX_LINES)
}).strict().refine(v => new Set(v.items.map(i => i.productId)).size === v.items.length &&
    v.items.length * v.dates.length <= MAX_LINES, 'Sản phẩm trùng hoặc kịch bản vượt giới hạn xử lý.');
const randomOnlyPreviewSchema = z.object({
    dates: previewDates,
    productCount: z.coerce.number().int().positive().max(MAX_LINES),
    minQuantity: z.coerce.number().int().positive().max(1000000),
    maxQuantity: z.coerce.number().int().positive().max(1000000)
}).strict().refine(v => v.maxQuantity >= v.minQuantity && v.productCount * v.dates.length <= MAX_LINES,
    'Khoảng số lượng hoặc kích thước kịch bản vượt giới hạn xử lý.');
export const randomPreviewSchema = z.union([selectedPreviewSchema, randomOnlyPreviewSchema]);

export const simulateSaleSchema = z.object({
    days: z.array(day).min(1).max(MAX_DAYS).optional(),
    productId: z.string().trim().min(1).max(120).optional(),
    quantity: item.shape.quantity.optional(),
    items: z.array(item).min(1).max(MAX_LINES).optional(),
    simulationMode: z.enum(['ONE_DAY', 'WEEK', 'MONTH', 'CUSTOM_RANGE']).optional(),
    startDate: date.optional().nullable(),
    endDate: date.optional().nullable(),
    dailySimulatedQuantity: item.shape.quantity.optional(),
    isPreview: z.boolean().optional(),
    note
}).superRefine((data, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['days'], message });
    const single = Boolean(data.productId && (data.quantity || data.dailySimulatedQuantity));
    if (Number(Boolean(data.days)) + Number(Boolean(data.items)) + Number(single) !== 1) {
        fail('Chọn đúng một kịch bản theo ngày, một sản phẩm hoặc danh sách sản phẩm.');
    }
    if (data.days) {
        const rows = data.days.flatMap(d => d.items);
        if (!rows.length || rows.length > MAX_LINES || !isConsecutive(data.days.map(d => d.date))) {
            fail('Kịch bản phải có giao dịch, ngày liên tiếp và không vượt giới hạn xử lý.');
        }
    }
    for (const items of data.days?.map(d => d.items) ?? [data.items ?? []]) {
        if (new Set(items.map(i => i.productId)).size !== items.length) {
            fail('Không được chọn trùng sản phẩm trong cùng một ngày.');
        }
    }
});
export const restoreBatchSchema = z.object({
    transactionIds: z.array(z.string().trim().min(1).max(120)).min(1).max(MAX_LINES).optional(),
    scenarioId: z.string().trim().min(1).max(120).optional()
}).strict().superRefine((data, ctx) => {
    const hasTxns = Boolean(data.transactionIds?.length);
    const hasScenario = Boolean(data.scenarioId);
    if (hasTxns === hasScenario) {
        ctx.addIssue({
            code: 'custom',
            path: ['transactionIds'],
            message: 'Vui lòng cung cấp danh sách mã giao dịch hoặc mã kịch bản mô phỏng (không đồng thời cả hai).'
        });
    }
});

export type SimulateSaleInput = z.infer<typeof simulateSaleSchema>;
export type RandomPreviewInput = z.infer<typeof randomPreviewSchema>;
export type RestoreBatchInput = z.infer<typeof restoreBatchSchema>;
