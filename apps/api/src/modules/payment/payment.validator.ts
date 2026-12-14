import { z } from 'zod';

export const paymentStatusSchema = z.object({
    status: z.enum([
        'INITIATED',
        'PENDING',
        'AUTHORIZED',
        'SUCCESS',
        'PAID',
        'FAILED',
        'CANCELLED',
        'EXPIRED',
        'REFUNDED'
    ]),
    note: z.string().trim().optional()
});

export const markRefundedSchema = z.object({
    note: z.string().trim().optional()
}).strict();

export const createPaymentUrlSchema = z.object({
    orderId: z.string().trim().min(1, 'orderId là bắt buộc.'),
    method: z.enum(['VNPAY'])
});

export const requestRefundSchema = z.object({
    requestId: z.string().trim().regex(/^[a-zA-Z0-9_-]{8,64}$/),
    amount: z.string().trim().regex(/^[1-9]\d{0,11}$/, 'Số tiền phải là số VND nguyên dương.'),
    reason: z.string().trim().min(8).max(500),
    approvalRef: z.string().trim().min(8).max(120)
}).strict();

export const attestCashRefundSchema = z.object({
    receiptRef: z.string().trim().regex(/^[a-zA-Z0-9_-]{8,120}$/)
}).strict();

export type PaymentStatusInput = z.infer<typeof paymentStatusSchema>;
export type MarkRefundedInput = z.infer<typeof markRefundedSchema>;
export type CreatePaymentUrlInput = z.infer<typeof createPaymentUrlSchema>;
export type RequestRefundInput = z.infer<typeof requestRefundSchema>;
export type AttestCashRefundInput = z.infer<typeof attestCashRefundSchema>;
