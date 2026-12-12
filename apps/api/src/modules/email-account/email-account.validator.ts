import { z } from 'zod';

const hasControlChars = (value: string): boolean =>
    Array.from(value).some((char) => {
        const code = char.charCodeAt(0);
        return code <= 31 || code === 127;
    });

const providerField = z.string({ error: 'Nhà cung cấp email là bắt buộc.' }).trim().min(1, 'Nhà cung cấp email là bắt buộc.');
const authMethodField = z.string({ error: 'Phương thức xác thực là bắt buộc.' }).trim().min(1, 'Phương thức xác thực là bắt buộc.');
const emailField = z.string({ error: 'Địa chỉ email là bắt buộc.' }).trim().min(1, 'Địa chỉ email là bắt buộc.').max(254, 'Địa chỉ email quá dài.');
const credentialField = z.string({ error: 'Thông tin xác thực là bắt buộc.' })
    .min(1, 'Thông tin xác thực không được để trống.')
    .max(512, 'Thông tin xác thực quá dài.')
    .refine((value) => !hasControlChars(value), 'Thông tin xác thực chứa ký tự điều khiển không hợp lệ.');

export const verifyEmailAccountSchema = z.object({
    provider: providerField,
    email: emailField,
    authMethod: authMethodField,
    credential: credentialField
}).strict();

export const activateEmailAccountSchema = z.object({
    provider: providerField,
    email: emailField,
    authMethod: authMethodField,
    credential: credentialField,
    verificationProof: z.string().trim().min(1).max(256).optional(),
    expectedConfigurationVersion: z.number().int().nonnegative().optional()
}).strict();

export const updateEmailCredentialSchema = z.object({
    credential: credentialField,
    verificationProof: z.string().trim().min(1).max(256).optional(),
    expectedConfigurationVersion: z.number().int().positive().optional()
}).strict();

export type VerifyEmailAccountInput = z.infer<typeof verifyEmailAccountSchema>;
export type ActivateEmailAccountInput = z.infer<typeof activateEmailAccountSchema>;
export type UpdateEmailCredentialInput = z.infer<typeof updateEmailCredentialSchema>;
