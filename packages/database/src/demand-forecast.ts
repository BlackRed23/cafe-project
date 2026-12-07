import { Prisma } from '@prisma/client';
import { businessDay, readDemandLedger, summarizeDemandLedger, type DemandItemType } from './demand-history';

export const FORECAST_VERSION = 'BUSINESS_DAY_SMA_V1' as const;
export const FORECAST_HISTORY_DAYS = 90;
export const FORECAST_WINDOWS = [7, 14, 30] as const;
export const MIN_COMMON_ORIGINS = 7;
const DAY = 86400000;
const VN_OFFSET = 7 * 3600000; // Asia/Ho_Chi_Minh, modern business dates (UTC+07).
type WindowDays = typeof FORECAST_WINDOWS[number];
type Observation = { id: string; quantity: Prisma.Decimal; createdAt: Date };
export type DailyDemandObservation = {
    day: string;
    quantity: number | null;
    movementCount: number;
    status: 'OBSERVED' | 'ZERO_OBSERVED' | 'UNKNOWN';
};
export type ForecastMetrics = {
    sampleCount: number; mae: number | null; wape: number | null; bias: number | null;
};
export type ForecastCandidate = {
    windowDays: WindowDays; observedDays: number; unknownDays: number;
    observedQuantity: number; dailyRate: number | null; referenceDailyRate: number | null;
    metrics: ForecastMetrics;
};
export type ForecastResult = {
    version: typeof FORECAST_VERSION;
    basis: 'VERIFIED_PHYSICAL_ORDER_CONSUMPTION';
    timezone: 'Asia/Ho_Chi_Minh';
    cutoffAt: string; historyDays: number; horizonDays: 1;
    validationStatus: 'VALIDATED_ON_OBSERVED_USAGE' | 'INSUFFICIENT_DATA' |
        'ANOMALY_REVIEW_REQUIRED' | 'HISTORY_UNVERIFIED' | 'HISTORY_TRUNCATED';
    selectedWindowDays: WindowDays | null;
    dailyRate: number | null;
    referenceDailyRate: number | null;
    referenceWindowDays: 30;
    confidence: 'LOW' | 'MEDIUM';
    observedMovements30d: number; observedDays30d: number; unknownDays30d: number;
    anomalousDays: number; commonOrigins: number;
    candidates: ForecastCandidate[];
    // Model selection sample is not an independent out-of-sample claim.
    evaluationBasis: 'ROLLING_ONE_DAY_OBSERVED_USAGE';
};

/** Only finished Vietnam business days. No partial current day or future rows. */
export function completedBusinessDayWindow(asOf: Date, days = FORECAST_HISTORY_DAYS) {
    if (!Number.isFinite(asOf.getTime()) || !Number.isSafeInteger(days) || days < 1 || days > 365)
        throw new Error('INVALID_FORECAST_WINDOW');
    const endMs = Math.floor((asOf.getTime() + VN_OFFSET) / DAY) * DAY - VN_OFFSET;
    return { windowStart: new Date(endMs - days * DAY), windowEnd: new Date(endMs) };
}

/** No movement is UNKNOWN unless the caller has separately verified open and
 * sellable full-day evidence. Runtime has no such source yet; never invent zeros.
 * Quantities are physical ledger usage, including authorised remakes.
 */
export function buildDailyDemandSeries(rows: readonly Observation[], cutoff: Date,
    days = FORECAST_HISTORY_DAYS, verifiedZeroDays: ReadonlySet<string> = new Set()): DailyDemandObservation[] {
    const { windowStart, windowEnd } = completedBusinessDayWindow(cutoff, days);
    if (windowEnd.getTime() !== cutoff.getTime()) throw new Error('INVALID_FORECAST_CUTOFF');
    const eligible = rows.filter(row => row.createdAt >= windowStart && row.createdAt < windowEnd);
    const byDay = new Map(summarizeDemandLedger(eligible).dailyObservations.map(row => [row.day, row]));
    return Array.from({ length: days }, (_, index) => {
        const day = businessDay(new Date(windowStart.getTime() + index * DAY));
        const row = byDay.get(day);
        const zero = !row && verifiedZeroDays.has(day);
        return { day, quantity: row ? row.quantity.toNumber() : zero ? 0 : null,
            movementCount: row?.movementCount ?? 0,
            status: row ? 'OBSERVED' : zero ? 'ZERO_OBSERVED' : 'UNKNOWN' };
    });
}

const rounded = (n: number) => Number(n.toFixed(6));
const known = (rows: readonly DailyDemandObservation[]) => rows.every(row => row.quantity !== null);
const sum = (rows: readonly DailyDemandObservation[]) => rows.reduce((n, row) => n.plus(row.quantity ?? 0), new Prisma.Decimal(0));
const average = (rows: readonly DailyDemandObservation[]) => sum(rows).div(rows.length).toNumber();
function metrics(predicted: number[], actual: number[]): ForecastMetrics {
    if (!actual.length) return { sampleCount: 0, mae: null, wape: null, bias: null };
    const errors = predicted.map((value, index) => value - actual[index]!);
    const absolute = errors.reduce((n, value) => n + Math.abs(value), 0);
    const actualTotal = actual.reduce((n, value) => n + value, 0);
    return { sampleCount: actual.length, mae: rounded(absolute / actual.length),
        wape: actualTotal > 0 ? rounded(100 * absolute / actualTotal) : null,
        bias: rounded(errors.reduce((n, value) => n + value, 0) / actual.length) };
}

/** Common rolling origins: every candidate sees the SAME known target and
 * a complete preceding 30-day training window. Never train on the target.
 * Unknown days are excluded from validation, not imputed as zero.
 */
export function evaluateDemandForecast(series: readonly DailyDemandObservation[], cutoff: Date,
    quality: 'VERIFIED' | 'HISTORY_UNVERIFIED' | 'HISTORY_TRUNCATED' = 'VERIFIED'): ForecastResult {
    const { windowStart, windowEnd } = completedBusinessDayWindow(cutoff, series.length);
    if (series.length < 30 || cutoff.getTime() !== windowEnd.getTime() ||
        series.some((row, i) => row.day !== businessDay(new Date(windowStart.getTime() + i * DAY)) ||
            !Number.isSafeInteger(row.movementCount) || row.movementCount < 0 ||
            (row.status === 'UNKNOWN' ? row.quantity !== null || row.movementCount !== 0 :
                row.quantity === null || !Number.isFinite(row.quantity) || row.quantity < 0 ||
                (row.status === 'ZERO_OBSERVED' ? row.quantity !== 0 || row.movementCount !== 0 :
                    row.status !== 'OBSERVED' || row.quantity <= 0 || row.movementCount < 1))))
        throw new Error('INVALID_DAILY_DEMAND_SERIES');
    const origins: number[] = [];
    if (quality === 'VERIFIED') for (let i = 30; i < series.length; i++) {
        if (series[i]!.quantity !== null && known(series.slice(i - 30, i))) origins.push(i);
    }
    const actual = origins.map(i => series[i]!.quantity!);
    const candidates: ForecastCandidate[] = FORECAST_WINDOWS.map(windowDays => {
        const recent = series.slice(-windowDays);
        const observedDays = recent.filter(row => row.quantity !== null).length;
        const observedQuantity = sum(recent).toNumber();
        return { windowDays, observedDays, unknownDays: windowDays - observedDays,
            observedQuantity, dailyRate: quality === 'VERIFIED' && known(recent) ? rounded(average(recent)) : null,
            // Descriptive observed throughput per calendar day, NOT imputed demand.
            referenceDailyRate: quality === 'VERIFIED' && observedDays ? rounded(observedQuantity / windowDays) : null,
            metrics: metrics(origins.map(i => average(series.slice(i - windowDays, i))), actual) };
    });
    const baseline = candidates[2]!;
    const recent = series.slice(-30);
    const positives = recent.flatMap(row => row.quantity !== null && row.quantity > 0 ? [row.quantity] : []).sort((a, b) => a - b);
    const median = positives[Math.floor((positives.length - 1) / 2)] ?? 0;
    // Flag spikes for review; do not clip or discard genuine demand.
    const anomalousDays = positives.length >= 7 ? positives.filter(n => n > median * 3).length : 0;
    const eligible = candidates.filter(c => c.dailyRate !== null && c.metrics.mae !== null);
    const status: ForecastResult['validationStatus'] = quality !== 'VERIFIED' ? quality :
        anomalousDays > 0 ? 'ANOMALY_REVIEW_REQUIRED' :
        origins.length < MIN_COMMON_ORIGINS || !eligible.length ? 'INSUFFICIENT_DATA' : 'VALIDATED_ON_OBSERVED_USAGE';
    const selected = status === 'VALIDATED_ON_OBSERVED_USAGE'
        ? [...eligible].sort((a, b) => a.metrics.mae! - b.metrics.mae! || b.windowDays - a.windowDays)[0]! : null;
    return {
        version: FORECAST_VERSION, basis: 'VERIFIED_PHYSICAL_ORDER_CONSUMPTION', timezone: 'Asia/Ho_Chi_Minh',
        cutoffAt: cutoff.toISOString(), historyDays: series.length, horizonDays: 1,
        validationStatus: status, selectedWindowDays: selected?.windowDays ?? null,
        dailyRate: selected?.dailyRate ?? null, referenceDailyRate: baseline.referenceDailyRate,
        referenceWindowDays: 30, confidence: selected ? 'MEDIUM' : 'LOW',
        observedMovements30d: recent.reduce((n, row) => n + row.movementCount, 0),
        observedDays30d: baseline.observedDays, unknownDays30d: baseline.unknownDays,
        anomalousDays, commonOrigins: origins.length, candidates,
        evaluationBasis: 'ROLLING_ONE_DAY_OBSERVED_USAGE'
    };
}

/** Single read contract shared by Backend and Agent, within the caller's read snapshot. */
export async function readDemandForecastEvidence(
    db: Pick<Prisma.TransactionClient, 'inventoryTransaction' | 'orderItem'>,
    itemType: DemandItemType, itemId: string, asOf: Date
) {
    const window = completedBusinessDayWindow(asOf);
    const history = await readDemandLedger(db, itemType, itemId, window.windowStart, window.windowEnd);
    const quality = history.unverifiedItemIds.size ? 'HISTORY_UNVERIFIED' as const :
        history.truncated ? 'HISTORY_TRUNCATED' as const : 'VERIFIED' as const;
    const series = buildDailyDemandSeries(quality === 'VERIFIED' ? history.rows.map(row => ({
        ...row, createdAt: new Date(Math.max(row.createdAt.getTime(), row.committedAt.getTime()))
    })) : [], window.windowEnd);
    return { forecast: evaluateDemandForecast(series, window.windowEnd, quality), series };
}

export async function readDemandForecast(
    db: Pick<Prisma.TransactionClient, 'inventoryTransaction' | 'orderItem'>,
    itemType: DemandItemType, itemId: string, asOf: Date
): Promise<ForecastResult> {
    return (await readDemandForecastEvidence(db, itemType, itemId, asOf)).forecast;
}
