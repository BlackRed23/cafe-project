import {
    InventoryTransactionType,
    Prisma,
    prisma,
    readDemandForecastEvidence
} from '@cafe-project/database';
import { roundMoney2, toDecimal } from '../../../common/ingredient-cost.utils';
import type {
    DashboardIngredientRecord,
    DashboardInventoryTxRecord,
    DashboardOrderRecord
} from '../dashboard.repository';
import type {
    AnalyticsMetadata,
    DatePeriodWindow,
    ForecastItemSummary,
    InventoryAnalyticsResponse,
    TrendAnalyticsResponse,
    TrendDailyPoint
} from '../dashboard.types';
import { DAY_MS, enumerateVnDays, formatVnBusinessDay, VN_TIMEZONE } from '../dashboard.validator';
import {
    computeOrderItemRevenue,
    hasConfirmedCostSnapshot,
    isOrderEligibleForRevenue,
    isSaleOrderItem
} from './financial.analytics';

function movingAverage(values: number[], index: number, windowSize: number): number | null {
    if (index + 1 < windowSize) return null;
    let sum = 0;
    for (let i = index - windowSize + 1; i <= index; i++) {
        sum += values[i] ?? 0;
    }
    return Number((sum / windowSize).toFixed(2));
}
// tính doanh thu theo ngành và trung bình lợi nhuạn
export function computeDailyTrendsWithMovingAverages(
    period: DatePeriodWindow,
    ordersWithLookback: DashboardOrderRecord[]
): { dailyTrends: TrendDailyPoint[]; activeTransactionDays: number; zeroTransactionDays: number } {
    const lookbackDays = 29; // Need 29 preceding days so day 0 of selected period can compute MA30
    const extendedStartUtc = new Date(period.startUtc.getTime() - lookbackDays * DAY_MS);
    const totalExtendedDays = period.days + lookbackDays;
    const allDays = enumerateVnDays(extendedStartUtc, totalExtendedDays);

    const bucketMap = new Map<
        string,
        {
            orderCount: number;
            soldQuantity: number;
            revenue: Prisma.Decimal;
            cogs: Prisma.Decimal;
        }
    >();

    for (const date of allDays) {
        bucketMap.set(date, {
            orderCount: 0,
            soldQuantity: 0,
            revenue: new Prisma.Decimal(0),
            cogs: new Prisma.Decimal(0)
        });
    }

    for (const order of ordersWithLookback) {
        if (!isOrderEligibleForRevenue(order)) continue;
        const dayKey = formatVnBusinessDay(order.createdAt);
        const bucket = bucketMap.get(dayKey);
        if (!bucket) continue;

        bucket.orderCount += 1;
        for (const item of order.items) {
            if (item.attemptType === 'REMAKE' && hasConfirmedCostSnapshot(item)) {
                bucket.cogs = bucket.cogs.add(toDecimal(item.totalCost));
                continue;
            }
            if (!isSaleOrderItem(item)) continue;
            const lineRev = computeOrderItemRevenue(item);
            const lineCost = hasConfirmedCostSnapshot(item)
                ? roundMoney2(toDecimal(item.totalCost))
                : new Prisma.Decimal(0);
            bucket.soldQuantity += item.quantity;
            bucket.revenue = bucket.revenue.add(lineRev);
            bucket.cogs = bucket.cogs.add(lineCost);
        }
    }

    const revArr: number[] = [];
    const profitArr: number[] = [];
    const rawRows = allDays.map((date) => {
        const b = bucketMap.get(date)!;
        const rev = Number(roundMoney2(b.revenue));
        const profit = Number(roundMoney2(b.revenue.sub(b.cogs)));
        revArr.push(rev);
        profitArr.push(profit);
        return {
            date,
            hasTransactions: b.orderCount > 0,
            recognizedRevenue: rev,
            grossProfit: profit,
            soldQuantity: b.soldQuantity
        };
    });

    const dailyTrends: TrendDailyPoint[] = [];
    let activeTransactionDays = 0;
    let zeroTransactionDays = 0;

    for (let i = lookbackDays; i < rawRows.length; i++) {
        const row = rawRows[i]!;
        if (row.hasTransactions) activeTransactionDays++;
        else zeroTransactionDays++;

        dailyTrends.push({
            date: row.date,
            hasTransactions: row.hasTransactions,
            recognizedRevenue: row.recognizedRevenue,
            grossProfit: row.grossProfit,
            soldQuantity: row.soldQuantity,
            ma7Revenue: movingAverage(revArr, i, 7),
            ma14Revenue: movingAverage(revArr, i, 14),
            ma30Revenue: movingAverage(revArr, i, 30),
            ma7Profit: movingAverage(profitArr, i, 7)
        });
    }

    return { dailyTrends, activeTransactionDays, zeroTransactionDays };
}

export async function readReadOnlyDemandForecasts(
    inventory: InventoryAnalyticsResponse,
    asOf: Date
): Promise<ForecastItemSummary[]> {
    // Select top active ingredients (prioritize those with consumption or low stock) + active packaged products
    const candidateIngredients = [...inventory.ingredientItems]
        .filter((i) => i.isActive)
        .sort(
            (a, b) =>
                b.consumeQtyInPeriod - a.consumeQtyInPeriod ||
                (a.status === 'OUT_OF_STOCK' || a.status === 'LOW_STOCK' ? -1 : 1) -
                (b.status === 'OUT_OF_STOCK' || b.status === 'LOW_STOCK' ? -1 : 1)
        )
        .slice(0, 6);

    const candidatePackaged = [...inventory.packagedItems]
        .filter((p) => p.isActive || p.consumedQtyInPeriod > 0)
        .sort((a, b) => b.consumedQtyInPeriod - a.consumedQtyInPeriod)
        .slice(0, 3);

    const targets: Array<{
        itemType: 'INGREDIENT' | 'PRODUCT';
        itemId: string;
        name: string;
        sku: string;
        unit: string;
        availableStock: number | null;
    }> = [
            ...candidateIngredients.map((i) => ({
                itemType: 'INGREDIENT' as const,
                itemId: i.ingredientId,
                name: i.ingredientName,
                sku: i.sku,
                unit: i.baseUnit,
                availableStock: i.availableQty
            })),
            ...candidatePackaged.map((p) => ({
                itemType: 'PRODUCT' as const,
                itemId: p.productId,
                name: p.productName,
                sku: p.sku,
                unit: p.unit,
                availableStock: p.availableQty
            }))
        ];

    const results = await Promise.all(
        targets.map(async (target): Promise<ForecastItemSummary | null> => {
            try {
                const { forecast, series } = await readDemandForecastEvidence(
                    prisma,
                    target.itemType,
                    target.itemId,
                    asOf
                );

                // Compute 7-day rolling average on observed values for chart comparison
                const recent30 = series.slice(-30);
                const recentSeries = recent30.map((pt, idx) => {
                    const windowSlice = recent30.slice(Math.max(0, idx - 6), idx + 1);
                    const knownVals = windowSlice
                        .map((x) => x.quantity)
                        .filter((v): v is number => v !== null);
                    const ma7 =
                        knownVals.length >= 3
                            ? Number(
                                (knownVals.reduce((s, v) => s + v, 0) / knownVals.length).toFixed(3)
                            )
                            : null;
                    return {
                        day: pt.day,
                        actual: pt.quantity,
                        status: pt.status,
                        ma7,
                        forecastRate: forecast.dailyRate ?? forecast.referenceDailyRate
                    };
                });

                return {
                    itemType: target.itemType,
                    itemId: target.itemId,
                    name: target.name,
                    sku: target.sku,
                    unit: target.unit,
                    availableStock: target.availableStock,
                    version: forecast.version,
                    validationStatus: forecast.validationStatus,
                    selectedWindowDays: forecast.selectedWindowDays,
                    dailyRate: forecast.dailyRate,
                    referenceDailyRate: forecast.referenceDailyRate,
                    confidence: forecast.confidence,
                    historyDays: forecast.historyDays,
                    observedDays30d: forecast.observedDays30d,
                    unknownDays30d: forecast.unknownDays30d,
                    commonOrigins: forecast.commonOrigins,
                    anomalousDays: forecast.anomalousDays,
                    cutoffAt: forecast.cutoffAt,
                    candidates: forecast.candidates.map((c) => ({
                        windowDays: c.windowDays,
                        observedDays: c.observedDays,
                        unknownDays: c.unknownDays,
                        observedQuantity: c.observedQuantity,
                        dailyRate: c.dailyRate,
                        referenceDailyRate: c.referenceDailyRate,
                        mae: c.metrics.mae,
                        wape: c.metrics.wape,
                        bias: c.metrics.bias,
                        sampleCount: c.metrics.sampleCount
                    })),
                    recentSeries
                };
            } catch {
                return null;
            }
        })
    );

    return results.filter((r): r is ForecastItemSummary => r !== null);
}

export async function buildTrendAnalytics(
    period: DatePeriodWindow,
    ordersWithLookback: DashboardOrderRecord[],
    ingredients: DashboardIngredientRecord[],
    currentTxs: DashboardInventoryTxRecord[],
    previousTxs: DashboardInventoryTxRecord[],
    inventory: InventoryAnalyticsResponse,
    calculatedAt: Date
): Promise<TrendAnalyticsResponse> {
    const { dailyTrends, activeTransactionDays, zeroTransactionDays } =
        computeDailyTrendsWithMovingAverages(period, ordersWithLookback);

    const canAssertStrongTrend = activeTransactionDays >= 7 && period.days >= 14;
    const historyNote = canAssertStrongTrend
        ? `Có ${activeTransactionDays}/${period.days} ngày phát sinh giao dịch trong kỳ, đủ điều kiện quan sát xu hướng ngắn hạn.`
        : `Chỉ có ${activeTransactionDays}/${period.days} ngày phát sinh giao dịch trong kỳ; lịch sử còn ngắn, chưa đủ cơ sở khẳng định xu hướng mạnh.`;

    // Ingredient consumption comparison
    const aggTx = (txs: DashboardInventoryTxRecord[]) => {
        const map = new Map<
            string,
            { consumeQty: Prisma.Decimal; consumeCost: Prisma.Decimal; wasteQty: Prisma.Decimal; wasteCost: Prisma.Decimal }
        >();
        for (const tx of txs) {
            if (!tx.ingredientId) continue;
            const cur = map.get(tx.ingredientId) ?? {
                consumeQty: new Prisma.Decimal(0),
                consumeCost: new Prisma.Decimal(0),
                wasteQty: new Prisma.Decimal(0),
                wasteCost: new Prisma.Decimal(0)
            };
            const absQty = toDecimal(tx.quantity).abs();
            const absCost = toDecimal(tx.totalCost).abs();
            if (tx.type === InventoryTransactionType.CONSUME) {
                cur.consumeQty = cur.consumeQty.add(absQty);
                cur.consumeCost = cur.consumeCost.add(absCost);
            } else if (tx.type === InventoryTransactionType.WASTE) {
                cur.wasteQty = cur.wasteQty.add(absQty);
                cur.wasteCost = cur.wasteCost.add(absCost);
            }
            map.set(tx.ingredientId, cur);
        }
        return map;
    };

    const curIngMap = aggTx(currentTxs);
    const prevIngMap = aggTx(previousTxs);

    const ingredientConsumptionTrends = ingredients
        .map((ing) => {
            const cur = curIngMap.get(ing.id);
            const prev = prevIngMap.get(ing.id);
            const curQty = Number(cur?.consumeQty ?? 0);
            const prevQty = Number(prev?.consumeQty ?? 0);
            const growthPercent =
                prevQty > 0 ? Number((((curQty - prevQty) / prevQty) * 100).toFixed(2)) : null;

            return {
                ingredientId: ing.id,
                ingredientName: ing.name,
                baseUnit: ing.baseUnit,
                currentPeriodQty: curQty,
                previousPeriodQty: prevQty,
                growthPercent,
                consumeCost: Number(roundMoney2(cur?.consumeCost ?? new Prisma.Decimal(0))),
                wasteQty: Number(cur?.wasteQty ?? 0),
                wasteCost: Number(roundMoney2(cur?.wasteCost ?? new Prisma.Decimal(0)))
            };
        })
        .filter((r) => r.currentPeriodQty > 0 || r.previousPeriodQty > 0 || r.wasteQty > 0)
        .sort((a, b) => b.consumeCost - a.consumeCost);

    const forecasts = await readReadOnlyDemandForecasts(inventory, calculatedAt);

    const warnings: string[] = [];
    if (!canAssertStrongTrend) {
        warnings.push(historyNote);
    }
    const insufficientForecasts = forecasts.filter((f) => f.validationStatus !== 'VALIDATED_ON_OBSERVED_USAGE').length;
    if (forecasts.length > 0 && insufficientForecasts === forecasts.length) {
        warnings.push(
            'Chưa có mặt hàng nào đủ tối thiểu 7 điểm gốc kiểm thử lăn (commonOrigins >= 7) với 30 ngày quan sát liên tục để xác thực mô hình dự báo (MAE/WAPE/Bias).'
        );
    }

    const metadata: AnalyticsMetadata = {
        period: {
            preset: period.preset,
            days: period.days,
            from: period.fromDate,
            to: period.toDate
        },
        comparisonPeriod: {
            from: period.previousFromDate,
            to: period.previousToDate,
            days: period.days
        },
        timezone: VN_TIMEZONE,
        calculatedAt: calculatedAt.toISOString(),
        dataSources: ['Order', 'OrderItem', 'InventoryTransaction', 'packages/database/src/demand-forecast.ts'],
        timeBasis: 'Xu hướng doanh thu dùng Order.createdAt (Asia/Ho_Chi_Minh); dự báo nhu cầu tái sử dụng readDemandForecastEvidence trên sổ cái tiêu hao vật lý đã hoàn tất ngày kinh doanh.',
        dataQuality: {
            status: warnings.length > 0 ? 'WARNING' : 'GOOD',
            warnings,
            limitations: [
                'Ngày không có giao dịch được đánh dấu hasTransactions = false, không tự suy diễn thành thiếu dữ liệu hệ thống.',
                'Không khẳng định mô hình SMA 7/14/30 ngày nào tối ưu khi chưa có kết quả backtest hợp lệ (MAE/WAPE/Bias) từ demand-forecast.ts.'
            ]
        }
    };

    return {
        metadata,
        historySufficiency: {
            totalDaysInWindow: period.days,
            activeTransactionDays,
            zeroTransactionDays,
            canAssertStrongTrend,
            note: historyNote
        },
        dailyTrends,
        ingredientConsumptionTrends,
        forecasts
    };
}
