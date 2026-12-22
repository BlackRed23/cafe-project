import { businessDay } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import type { DashboardPeriodPreset, DatePeriodWindow, ProductTypeFilter } from './dashboard.types';

export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh' as const;
export const DAY_MS = 86_400_000;
export const VN_OFFSET_MS = 7 * 3_600_000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const analyticsQuerySchema = z.object({
    period: z.enum(['today', '7d', '14d', '30d', '90d', 'custom']).optional(),
    days: z.coerce.number().int().min(1).max(365).optional(),
    from: z.string().regex(DATE_PATTERN, 'Định dạng ngày bắt đầu phải là YYYY-MM-DD.').optional(),
    to: z.string().regex(DATE_PATTERN, 'Định dạng ngày kết thúc phải là YYYY-MM-DD.').optional(),
    productType: z.enum(['ALL', 'PACKAGED', 'PREPARED']).optional()
});

export function vnDayStartUtc(dateStr: string): Date {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) {
        throw new HttpError(400, 'Ngày kinh doanh không hợp lệ.');
    }
    const utcMidnight = Date.UTC(y, m - 1, d);
    const parsed = new Date(utcMidnight);
    if (
        parsed.getUTCFullYear() !== y ||
        parsed.getUTCMonth() !== m - 1 ||
        parsed.getUTCDate() !== d
    ) {
        throw new HttpError(400, `Ngày "${dateStr}" không tồn tại.`);
    }
    return new Date(utcMidnight - VN_OFFSET_MS);
}

export function startOfTodayVnUtc(now = new Date()): Date {
    const todayStr = businessDay(now);
    return vnDayStartUtc(todayStr);
}

export function formatVnBusinessDay(date: Date): string {
    return businessDay(date);
}

export function enumerateVnDays(startUtc: Date, days: number): string[] {
    const result: string[] = [];
    for (let i = 0; i < days; i++) {
        result.push(businessDay(new Date(startUtc.getTime() + i * DAY_MS)));
    }
    return result;
}

export function parseDashboardAnalyticsQuery(
    query: Record<string, unknown>,
    now = new Date()
): { period: DatePeriodWindow; productType: ProductTypeFilter } {
    const parsed = analyticsQuerySchema.safeParse({
        period: query.period === '' ? undefined : query.period,
        days: query.days !== undefined && query.days !== '' ? query.days : undefined,
        from: query.from === '' ? undefined : query.from,
        to: query.to === '' ? undefined : query.to,
        productType:
            typeof query.productType === 'string' && query.productType
                ? query.productType.toUpperCase()
                : query.productType === '' ? undefined : query.productType
    });

    if (!parsed.success) {
        const message = parsed.error.issues[0]?.message || 'Tham số truy vấn Dashboard không hợp lệ.';
        throw new HttpError(400, message);
    }

    const { period: rawPeriod, days: rawDays, from, to, productType = 'ALL' } = parsed.data;
    const todayStr = businessDay(now);
    const todayStartUtc = vnDayStartUtc(todayStr);

    if (rawPeriod && rawPeriod !== 'custom' && (from || to)) {
        throw new HttpError(400, 'Không thể kết hợp kỳ định sẵn với khoảng ngày tùy chọn.');
    }

    if (rawPeriod === 'custom' || (!rawPeriod && (from || to))) {
        if (!from || !to) {
            throw new HttpError(400, 'Khoảng thời gian tùy chọn yêu cầu cả ngày bắt đầu (from) và ngày kết thúc (to).');
        }
        const startUtc = vnDayStartUtc(from);
        const toDayStartUtc = vnDayStartUtc(to);
        if (startUtc.getTime() > toDayStartUtc.getTime()) {
            throw new HttpError(400, 'Ngày bắt đầu không được lớn hơn ngày kết thúc.');
        }
        const days = Math.round((toDayStartUtc.getTime() - startUtc.getTime()) / DAY_MS) + 1;
        if (days > 365) {
            throw new HttpError(400, 'Khoảng thời gian tùy chọn tối đa là 365 ngày.');
        }
        const endUtc = new Date(toDayStartUtc.getTime() + DAY_MS);
        const previousStartUtc = new Date(startUtc.getTime() - days * DAY_MS);
        const previousEndUtc = new Date(startUtc.getTime());

        return {
            period: {
                preset: 'custom',
                days,
                fromDate: from,
                toDate: to,
                startUtc,
                endUtc,
                previousFromDate: businessDay(previousStartUtc),
                previousToDate: businessDay(new Date(previousEndUtc.getTime() - DAY_MS)),
                previousStartUtc,
                previousEndUtc
            },
            productType
        };
    }

    const presetToDays: Record<Exclude<DashboardPeriodPreset, 'custom'>, number> = {
        today: 1,
        '7d': 7,
        '14d': 14,
        '30d': 30,
        '90d': 90
    };

    let preset: DashboardPeriodPreset = rawPeriod ?? '30d';
    const days = rawPeriod ? presetToDays[rawPeriod] : rawDays ?? 30;
    if (!rawPeriod && rawDays !== undefined) {
        if (rawDays === 1) preset = 'today';
        else if (rawDays === 7) preset = '7d';
        else if (rawDays === 14) preset = '14d';
        else if (rawDays === 30) preset = '30d';
        else if (rawDays === 90) preset = '90d';
        else preset = 'custom';
    }

    const startUtc = new Date(todayStartUtc.getTime() - (days - 1) * DAY_MS);
    const endUtc = new Date(todayStartUtc.getTime() + DAY_MS);
    const previousStartUtc = new Date(startUtc.getTime() - days * DAY_MS);
    const previousEndUtc = new Date(startUtc.getTime());

    return {
        period: {
            preset,
            days,
            fromDate: businessDay(startUtc),
            toDate: todayStr,
            startUtc,
            endUtc,
            previousFromDate: businessDay(previousStartUtc),
            previousToDate: businessDay(new Date(previousEndUtc.getTime() - DAY_MS)),
            previousStartUtc,
            previousEndUtc
        },
        productType
    };
}
