import { HttpError } from '../../common/http-error';
import type { Prisma } from '@cafe-project/database';
import { internalAgentSettingPrefixes, systemSettingRepository, type SystemSettingRecord } from './system-setting.repository';
import { systemSettingKeySchema } from './system-setting.validator';
import { verifyStoreEmailForSmtp } from '../email/email.service';
import { emailAccountRepository } from '../email-account/email-account.repository';

const DEFAULT_SETTINGS: Record<string, string> = {
    'ai.enabled': 'true',
    'ai.slogan': '',
    'ai.promptPrefix': '',
    'ai.scanCron': '*/5 * * * *',
    'inventory.defaultMinThreshold': '10',
    'inventory.lotNearExpiryDays': '7',
    'inventory.reorderPlanningPeriod': 'WEEKLY',
    'inventory.reorderPlanningCustomDays': '14',
    'store.name': 'Cafe System',
    'store.email': '',
    'store.phone': '',
    'payment.vietqr.enabled': 'false',
    'payment.vietqr.bankName': '',
    'payment.vietqr.accountNumber': '',
    'payment.vietqr.accountName': ''
};

export type SystemSettingDto = {
    key: string;
    value: string;
    updatedAt: Date | null;
};

const toDto = (setting: SystemSettingRecord): SystemSettingDto => ({
    key: setting.key,
    value: setting.value,
    updatedAt: setting.updatedAt
});

const toDefaultDto = (key: string): SystemSettingDto => ({
    key,
    value: DEFAULT_SETTINGS[key] ?? '',
    updatedAt: null
});

const normalizeKey = (key: string): string => {
    const parsed = systemSettingKeySchema.safeParse(key);
    if (!parsed.success) {
        throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Khóa cấu hình không hợp lệ.');
    }

    if (internalAgentSettingPrefixes.some(prefix => parsed.data.startsWith(prefix))) {
        throw new HttpError(404, 'Không tìm thấy cấu hình.');
    }
    return parsed.data;
};

export const getSupportedSystemSettingKeys = (): string[] => Object.keys(DEFAULT_SETTINGS);

/** Existing store policy, including explicit application defaults; never model supplied. */
export const getReorderPlanningSettings = async (tx?: Pick<Prisma.TransactionClient, 'systemSetting'>) => {
    const read = async (key: string) => {
        if (!tx) return getSettingByKey(key);
        const row = await tx.systemSetting.findUnique({ where: { key } });
        return row ? toDto(row) : toDefaultDto(key);
    };
    const period = await read('inventory.reorderPlanningPeriod');
    if (period.value === 'WEEKLY' || period.value === 'MONTHLY') return {
        days: period.value === 'WEEKLY' ? 7 : 30, source: period.updatedAt ? 'DATABASE' as const : 'DEFAULT_POLICY' as const,
    };
    if (period.value !== 'CUSTOM') throw new HttpError(409, 'Invalid reorder planning period.', 'BLOCKED');
    const custom = await read('inventory.reorderPlanningCustomDays');
    if (!/^\d+$/.test(custom.value) || Number(custom.value) < 1 || Number(custom.value) > 90) {
        throw new HttpError(409, 'Invalid custom planning days.', 'BLOCKED');
    }
    return { days: Number(custom.value), source: period.updatedAt && custom.updatedAt ? 'DATABASE' as const : 'DEFAULT_POLICY' as const };
};

export const getAllSettings = async (): Promise<SystemSettingDto[]> => {
    const settings = await systemSettingRepository.findMany(getSupportedSystemSettingKeys());
    const byKey = new Map(settings.map((setting) => [setting.key, toDto(setting)]));

    for (const key of getSupportedSystemSettingKeys()) {
        if (!byKey.has(key)) {
            byKey.set(key, toDefaultDto(key));
        }
    }

    return Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
};

export const getSettingByKey = async (key: string): Promise<SystemSettingDto> => {
    const normalizedKey = normalizeKey(key);
    const setting = await systemSettingRepository.findByKey(normalizedKey);

    if (setting) {
        return toDto(setting);
    }

    if (normalizedKey in DEFAULT_SETTINGS) {
        return toDefaultDto(normalizedKey);
    }

    throw new HttpError(404, 'Không tìm thấy cấu hình hệ thống.');
};

export const upsertSetting = async (key: string, value: string): Promise<SystemSettingDto> => {
    const normalizedKey = normalizeKey(key);
    if (normalizedKey === 'inventory.lotNearExpiryDays' &&
        (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value) * 86400000))) {
        throw new HttpError(400, 'Near-expiry threshold must be nonnegative whole days.');
    }
    if (normalizedKey === 'payment.vietqr.enabled' && value !== 'true' && value !== 'false') {
        throw new HttpError(400, 'Trạng thái bật/tắt VietQR phải là "true" hoặc "false".');
    }
    if (normalizedKey === 'payment.vietqr.bankName' && value !== '' && !/^[A-Za-z0-9]+$/.test(value)) {
        throw new HttpError(400, 'Mã ngân hàng VietQR chỉ được chứa chữ cái và số (A-Z, a-z, 0-9).');
    }
    if (normalizedKey === 'payment.vietqr.accountNumber' && value !== '' && !/^[0-9]+$/.test(value)) {
        throw new HttpError(400, 'Số tài khoản VietQR chỉ được chứa chữ số (0-9).');
    }
    let valueToPersist = value;
    if (normalizedKey === 'store.email') {
        const activeAccount = await emailAccountRepository.findActive();
        if (activeAccount) {
            throw new HttpError(
                409,
                'Email cửa hàng đang đồng bộ với tài khoản gửi email đặt hàng. Vui lòng thay đổi tại mục "Tài khoản gửi email đặt hàng".',
                'STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT'
            );
        }
        const verification = verifyStoreEmailForSmtp(value);
        if (!verification.ok) {
            throw new HttpError(verification.status, verification.message, verification.code);
        }
        valueToPersist = verification.email;
    }
    const setting = await systemSettingRepository.upsert(normalizedKey, valueToPersist);

    return toDto(setting);
};

export const getOptionalSettingValue = async (key: string): Promise<string | null> => {
    const normalizedKey = normalizeKey(key);
    const setting = await systemSettingRepository.findByKey(normalizedKey);

    return setting?.value ?? DEFAULT_SETTINGS[normalizedKey] ?? null;
};
