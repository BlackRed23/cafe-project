import { z } from 'zod';
import { UserRole } from '@cafe-project/database';

const phoneSchema = z.preprocess(
    (val) => {
        if (val === undefined) return undefined;
        if (val === null) return null;
        if (typeof val === 'string') {
            const trimmed = val.trim();
            return trimmed === '' ? null : trimmed;
        }
        return val;
    },
    z
        .string()
        .regex(/^\+?[0-9]{10,15}$/, 'Số điện thoại phải gồm 10–15 chữ số.')
        .nullable()
        .optional()
);

const passwordSchema = z
    .string()
    .trim()
    .min(6, 'Mật khẩu phải có ít nhất 6 ký tự.')
    .max(64, 'Mật khẩu tối đa 64 ký tự.')
    .refine((val) => Buffer.byteLength(val, 'utf8') <= 72, 'Mật khẩu không được vượt quá 72 byte.');

export const createUserSchema = z.object({
    email: z.string().trim().email('Email không hợp lệ.').toLowerCase(),
    password: passwordSchema,
    name: z.string().trim().min(1, 'Tên thành viên không được để trống.').max(100, 'Tên thành viên tối đa 100 ký tự.'),
    phone: phoneSchema,
    role: z.nativeEnum(UserRole).default(UserRole.CUSTOMER),
    isActive: z.boolean().optional(),
});

export const updateUserSchema = z.object({
    email: z.string().trim().email('Email không hợp lệ.').toLowerCase().optional(),
    password: passwordSchema.optional(),
    name: z.string().trim().min(1, 'Tên thành viên không được để trống.').max(100, 'Tên thành viên tối đa 100 ký tự.').optional(),
    phone: phoneSchema,
    role: z.nativeEnum(UserRole).optional(),
    isActive: z.boolean().optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
