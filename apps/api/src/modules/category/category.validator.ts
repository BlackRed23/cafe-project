import { z } from 'zod';

export const normalizeCategoryDisplayName = (value: string): string =>
    value.normalize('NFC').trim().replace(/\s+/g, ' ');

export const normalizeCategoryUniqueKey = (value: string): string =>
    normalizeCategoryDisplayName(value).toLowerCase();

export const normalizeCategorySearchText = (value: string): string =>
    value
        .normalize('NFC')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd');

export const categoryKindSchema = z.enum(['PRODUCT', 'INGREDIENT'], {
    message: 'Loại danh mục không hợp lệ. Chỉ chấp nhận PRODUCT hoặc INGREDIENT.'
});

const categoryNameSchema = z
    .string({ message: 'Tên danh mục là bắt buộc.' })
    .transform(normalizeCategoryDisplayName)
    .pipe(
        z
            .string()
            .min(1, 'Tên danh mục không được để trống.')
            .max(255, 'Tên danh mục tối đa 255 ký tự.')
    );

const categoryDescriptionSchema = z
    .string({ message: 'Mô tả danh mục không hợp lệ.' })
    .max(1000, 'Mô tả danh mục tối đa 1000 ký tự.')
    .optional()
    .nullable();

const categorySortOrderSchema = z
    .union([z.number(), z.string().trim().min(1).transform(Number)], {
        message: 'Thứ tự hiển thị phải là số nguyên.'
    })
    .pipe(z.number({ message: 'Thứ tự hiển thị phải là số nguyên.' })
        .int('Thứ tự hiển thị phải là số nguyên.')
        .min(0, 'Thứ tự hiển thị không được âm.')
        .max(2147483647, 'Thứ tự hiển thị tối đa 2147483647.'))
    .optional();

export const createCategorySchema = z.object({
    name: categoryNameSchema,
    kind: categoryKindSchema.optional().default('PRODUCT'),
    description: categoryDescriptionSchema,
    sortOrder: categorySortOrderSchema
});

export const updateCategorySchema = z
    .object({
        name: categoryNameSchema.optional(),
        kind: categoryKindSchema.optional(),
        description: categoryDescriptionSchema,
        sortOrder: categorySortOrderSchema
    })
    .refine((data) => Object.keys(data).length > 0, {
        message: 'Cần cung cấp ít nhất một trường để cập nhật.'
    });

export const listCategoriesQuerySchema = z.object({
    kind: categoryKindSchema.optional().default('PRODUCT'),
    search: z.string().optional()
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
