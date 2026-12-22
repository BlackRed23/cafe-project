import { z } from 'zod';
import { ALLOWED_PRODUCT_UNITS } from '../../common/units';

// Supplier packs and canonical inventory units; exclude prepared drink units.
const unitSchema = z.enum([...ALLOWED_PRODUCT_UNITS, 'g', 'ml', 'lít', 'piece', 'lon', 'cái'] as const, {
    message: 'Đơn vị tính không được hỗ trợ.'
});

// ─── Supplier ────────────────────────────────────────────────────────────────

// Base object schema WITHOUT any .refine() / .superRefine() so that .partial()
// can be safely called on it later.
const orderCostSchema = z.number().int().min(0, 'Chi phí không được âm.').max(99999999999999, 'Giá trị vượt giới hạn.').nullable().optional();
const supplierBaseSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Vui lòng nhập tên nhà cung cấp.')
        .max(255, 'Tên nhà cung cấp tối đa 255 ký tự.').transform(value => value.replace(/\s+/g, ' ')),
    email: z
        .string()
        .trim()
        .email('Email không hợp lệ.')
        .optional()
        .nullable()
        .or(z.literal('')),
    phone: z.string().trim().max(50, 'Số điện thoại tối đa 50 ký tự.')
        .regex(/^$|^\+?(?=.*\d)[\d ().-]+$/, 'Số điện thoại không hợp lệ.').optional().nullable(),
    contact: z
        .string()
        .trim()
        .max(50, 'Liên hệ tối đa 50 ký tự.')
        .optional()
        .nullable(),
    address: z
        .string()
        .trim()
        .max(1000, 'Địa chỉ tối đa 1000 ký tự.')
        .optional()
        .nullable(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    shippingFee: orderCostSchema,
    paymentTerms: z.string().trim().max(500, 'Điều khoản thanh toán tối đa 500 ký tự.').nullable().optional()
});

// create: no extra refinements needed beyond field-level validation
export const createSupplierSchema = supplierBaseSchema;

// update: .partial() is called on the base (refine-free) schema, THEN we refine
export const updateSupplierSchema = supplierBaseSchema
    .partial()
    .refine((data) => Object.keys(data).length > 0, {
        message: 'Vui lòng cung cấp ít nhất một trường.'
    });

// ─── Supplier Product ─────────────────────────────────────────────────────────

// Base object schema WITHOUT any .refine() / .superRefine().
// This lets us safely call .partial() for the update schema.
const supplierProductBaseSchema = z.object({
    supplierId: z.string().trim().min(1, 'Vui lòng chọn nhà cung cấp.'),
    productId: z.string().trim().min(1, 'Vui lòng chọn mặt hàng.'),
    price: z.number({ message: 'Giá phải là số.' }).finite().positive('Giá phải lớn hơn 0.')
        .max(9999999999.99, 'Giá vượt giới hạn.').multipleOf(0.01, 'Giá chỉ được có tối đa 2 chữ số thập phân.'),
    termsBasis: z.literal('PURCHASE_UNIT').optional(),
    supplierSku: z.string().trim().optional().nullable(),
    minOrderQuantity: z.number({ message: 'MOQ phải là số.' }).int('MOQ phải là số nguyên.')
        .min(1, 'MOQ phải lớn hơn 0.').max(2147483647, 'MOQ vượt giới hạn.').optional(),
    leadTimeDays: z.number({ message: 'Vui lòng nhập thời gian giao hàng.' })
        .int('Thời gian giao hàng phải là số nguyên.')
        .min(0, 'Thời gian giao hàng không được âm.').max(365, 'Thời gian giao hàng tối đa 365 ngày.'),
    isPreferred: z.boolean({ message: 'Trạng thái ưu tiên không hợp lệ.' }).optional(),
    // Backend derives the target from the actual inventory item.
    purchaseUnit: unitSchema.optional().nullable(),
    conversionQuantity: z.number({ message: 'Hệ số quy đổi phải là số.' }).finite()
        .positive('Hệ số quy đổi phải lớn hơn 0.')
        .optional()
        .nullable(),
    conversionTargetUnit: unitSchema.optional().nullable()
});

// Shared refinement: if any conversion field is set, all three must be set.
const validateConversionFields = (
    data: {
        purchaseUnit?: string | null;
        conversionQuantity?: number | null;
        conversionTargetUnit?: string | null;
        termsBasis?: 'PURCHASE_UNIT';
        price?: number;
        minOrderQuantity?: number;
        leadTimeDays?: number;
    },
    ctx: z.RefinementCtx
) => {
    const hasAny = Boolean(
        data.purchaseUnit || data.conversionQuantity || data.conversionTargetUnit
    );
    const hasAll = Boolean(data.purchaseUnit && data.conversionQuantity);

    if (hasAny && !hasAll) {
        ctx.addIssue({
            code: 'custom',
            message:
                'Vui lòng nhập đơn vị đặt hàng và số lượng trong mỗi đơn vị.',
            path: ['conversionQuantity']
        });
    }
    if (data.termsBasis === 'PURCHASE_UNIT') {
        if (!hasAny && !hasAll)
            ctx.addIssue({ code: 'custom', message: 'Vui lòng nhập quy cách đặt hàng.', path: ['conversionQuantity'] });
        if (data.price == null || !Number.isFinite(data.price) || data.price <= 0)
            ctx.addIssue({ code: 'custom', message: 'Vui lòng nhập giá mỗi đơn vị đặt hàng lớn hơn 0.', path: ['price'] });
        if (!Number.isSafeInteger(data.minOrderQuantity) || data.minOrderQuantity! <= 0)
            ctx.addIssue({ code: 'custom', message: 'Vui lòng nhập số lượng đặt tối thiểu là số nguyên lớn hơn 0.', path: ['minOrderQuantity'] });
        if (data.leadTimeDays === undefined)
            ctx.addIssue({ code: 'custom', message: 'Vui lòng nhập thời gian giao hàng dự kiến (số ngày).', path: ['leadTimeDays'] });
    }
};

// create: base schema + conversion refinement
// .superRefine() is applied AFTER the base object is defined — NOT before .partial()
export const createSupplierProductSchema = supplierProductBaseSchema.superRefine(
    validateConversionFields
);

// update: .partial() is called on the base (refine-free) schema, THEN we superRefine
// This avoids the ZodError: ".partial() cannot be used on object schemas containing refinements"
const supplierProductPartialSchema = supplierProductBaseSchema.partial();

export const updateSupplierProductSchema = supplierProductPartialSchema
    .superRefine(validateConversionFields)
    .refine((data) => Object.keys(data).length > 0, {
        message: 'Vui lòng cung cấp ít nhất một trường.'
    });

// ─── Inferred types ──────────────────────────────────────────────────────────

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
export type CreateSupplierProductInput = z.infer<typeof createSupplierProductSchema>;
export type UpdateSupplierProductInput = z.infer<typeof updateSupplierProductSchema>;
