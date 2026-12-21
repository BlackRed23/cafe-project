import { OrderStatus, PaymentMethod, PaymentStatus } from '@cafe-project/database';
import { z } from 'zod';

export const orderItemToppingInputSchema = z.object({
    toppingId: z.string().trim().min(1, 'Topping ID không được để trống.'),
    quantity: z.coerce.number().int('Số lượng topping phải là số nguyên.').positive('Số lượng topping phải lớn hơn 0.').default(1)
});

export const createOrderSchema = z.object({
    requestId: z.string().trim().min(1).max(128).optional(),
    items: z.array(z.object({
        productId: z.string().trim().min(1, 'Product is required.'),
        quantity: z.coerce.number().int('Quantity must be an integer.').positive('Quantity must be greater than 0.'),
        toppings: z.array(orderItemToppingInputSchema).optional().default([])
    })).min(1, 'Order items cannot be empty.'),
    shippingName: z
        .string()
        .trim()
        .refine(
            (v) => v === '' || (v.length >= 2 && v.length <= 100 && /\p{L}/u.test(v)),
            'Họ tên người nhận phải từ 2 đến 100 ký tự và chứa chữ cái hợp lệ.'
        )
        .optional(),
    shippingAddress: z
        .string()
        .trim()
        .refine(
            (v) => v === '' || (v.length >= 5 && v.length <= 400),
            'Địa chỉ giao hàng phải từ 5 đến 400 ký tự.'
        )
        .optional(),
    shippingPhone: z
        .string()
        .trim()
        .transform((v) => v.replace(/[\s.-]+/g, ''))
        .refine(
            (v) => v === '' || /^(0|\+84)(3|5|7|8|9)\d{8}$/.test(v),
            'Số điện thoại không hợp lệ (định dạng Việt Nam).'
        )
        .optional(),
    note: z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự.').optional().nullable(),
    paymentMethod: z.enum([PaymentMethod.CASH, PaymentMethod.VNPAY, PaymentMethod.VIET_QR]).default(PaymentMethod.CASH)
});

export const orderStatusSchema = z.object({
    status: z.enum(['PENDING', 'CONFIRMED', 'PROCESSING', 'PREPARING', 'COMPLETED', 'CANCELLED']),
    expectedVersion: z.number().int().nonnegative().optional(),
    paymentStatus: z.nativeEnum(PaymentStatus).refine(value => value === PaymentStatus.PAID,
        'Only manual PAID confirmation is allowed; refunds require authorized refund workflow.').optional()
});

export const confirmPaymentSchema = z.object({
    note: z.string().trim().optional(),
    bankTxnRef: z
        .string()
        .trim()
        .max(128, 'Mã giao dịch ngân hàng tối đa 128 ký tự.')
        .transform((v) => (v === '' ? undefined : v))
        .optional()
});

export const orderFiltersSchema = z.object({
    status: z.nativeEnum(OrderStatus).optional(),
    paymentStatus: z.nativeEnum(PaymentStatus).optional()
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type OrderStatusInput = z.infer<typeof orderStatusSchema>;
export type ConfirmPaymentInput = z.infer<typeof confirmPaymentSchema>;
export type OrderFiltersInput = z.infer<typeof orderFiltersSchema>;

const item = z.object({ productId: z.string().min(1), quantity: z.number().int().positive() });
export const orderOperationSchema = z.object({
    requestId: z.string().trim().min(1).max(128), expectedVersion: z.number().int().nonnegative(),
    kind: z.enum(['CANCEL', 'REMAKE', 'CORRECTION']), reason: z.string().trim().min(1).max(1000),
    originalItemId: z.string().min(1).optional(), quantity: z.number().int().positive().optional(), replacement: item.optional()
}).refine(v => v.kind !== 'REMAKE' || (v.quantity && v.originalItemId && !v.replacement), 'Chọn món và số lượng pha lại.');
export const approveOperationSchema = z.object({ expectedVersion: z.number().int().nonnegative() });
export const editItemsSchema = z.object({ requestId: z.string().trim().min(1).max(128),
    expectedVersion: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(1000),
    items: z.array(item).min(1) });
export const prepareItemSchema = z.object({ requestId: z.string().trim().min(1).max(128),
    expectedVersion: z.number().int().nonnegative() });
