import {
    ConsumptionStatus,
    InventoryTransactionType,
    OrderStatus,
    PaymentStatus,
    Prisma,
    TransactionStatus
} from '@cafe-project/database';
import { roundMoney2, toDecimal } from '../../../common/ingredient-cost.utils';
import type {
    DashboardInventoryTxRecord,
    DashboardOrderRecord
} from '../dashboard.repository';
import type {
    AnalyticsMetadata,
    DailyFinancialPoint,
    DatePeriodWindow,
    FinanceAnalyticsResponse,
    FinancialSummaryMetrics,
    MetricAvailability,
    PeriodComparisonMetric
} from '../dashboard.types';
import { enumerateVnDays, formatVnBusinessDay, VN_TIMEZONE } from '../dashboard.validator';

export function isOrderEligibleForRevenue(order: Pick<DashboardOrderRecord, 'status' | 'paymentStatus' | 'payments'>): boolean {
    if (order.status !== OrderStatus.COMPLETED) return false;
    if (order.paymentStatus === PaymentStatus.REFUNDED) return false;
    if (order.payments.some((p) => p.status === TransactionStatus.REFUNDED)) return false;
    return true;
}

export function isSaleOrderItem(
    item: Pick<DashboardOrderRecord['items'][number], 'attemptType' | 'replacedAt' | 'consumptionStatus'>
): boolean {
    return (
        item.attemptType === 'SALE' &&
        item.replacedAt === null &&
        item.consumptionStatus !== ConsumptionStatus.VOIDED
    );
}

export function hasConfirmedCostSnapshot(
    item: Pick<DashboardOrderRecord['items'][number], 'consumptionStatus' | 'committedAt'>
): boolean {
    return item.consumptionStatus === ConsumptionStatus.COMMITTED && item.committedAt !== null;
}

export function computeOrderItemRevenue(item: {
    price: Prisma.Decimal | number | string;
    quantity: number;
    toppings?: Array<{ price: Prisma.Decimal | number | string; quantity: number }>;
}): Prisma.Decimal {
    const baseRev = toDecimal(item.price).mul(item.quantity);
    const toppingRev = (item.toppings ?? []).reduce(
        (sum, t) => sum.add(toDecimal(t.price).mul(t.quantity)),
        new Prisma.Decimal(0)
    );
    return roundMoney2(baseRev.add(toppingRev));
}

export function compareMetric(
    current: number | null,
    previous: number | null,
    options?: { isPercentagePoint?: boolean }
): PeriodComparisonMetric {
    if (current === null) {
        return {
            current: null,
            previous,
            delta: null,
            growthPercent: null,
            status: 'INSUFFICIENT_DATA',
            note: 'Chưa đủ dữ liệu kỳ hiện tại.'
        };
    }

    if (previous === null) {
        return {
            current,
            previous: null,
            delta: null,
            growthPercent: null,
            status: 'PARTIAL_DATA',
            note: 'Chưa có dữ liệu kỳ trước để so sánh.'
        };
    }

    const delta = Number(roundMoney2(toDecimal(current).sub(toDecimal(previous))));

    if (options?.isPercentagePoint) {
        return {
            current,
            previous,
            delta,
            growthPercent: delta,
            status: 'AVAILABLE',
            note: 'Chênh lệch theo điểm phần trăm (%).'
        };
    }

    if (previous === 0) {
        return {
            current,
            previous,
            delta,
            growthPercent: null,
            status: current === 0 ? 'NO_TRANSACTIONS' : 'PARTIAL_DATA',
            note: current === 0 ? 'Cả hai kỳ không phát sinh.' : 'Kỳ trước bằng 0, không tính % tăng trưởng.'
        };
    }

    const growth = Number(
        toDecimal(current)
            .sub(toDecimal(previous))
            .div(toDecimal(previous).abs())
            .mul(100)
            .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    );

    return {
        current,
        previous,
        delta,
        growthPercent: growth,
        status: 'AVAILABLE'
    };
}

export function computeFinancialPeriodSummary(
    orders: DashboardOrderRecord[],
    wasteTxs: DashboardInventoryTxRecord[]
): FinancialSummaryMetrics {
    let recognizedRevenueDec = new Prisma.Decimal(0);
    let shippingRevenueDec = new Prisma.Decimal(0);
    let grossOrderValueDec = new Prisma.Decimal(0);
    let adjustmentTotalDec = new Prisma.Decimal(0);
    let cogsDec = new Prisma.Decimal(0);
    let unpaidCompletedRevenueDec = new Prisma.Decimal(0);
    let packagedRevenueDec = new Prisma.Decimal(0);
    let packagedCogsDec = new Prisma.Decimal(0);
    let preparedRevenueDec = new Prisma.Decimal(0);
    let preparedCogsDec = new Prisma.Decimal(0);
    let unclassifiedRevenueDec = new Prisma.Decimal(0);
    let missingCostSnapshotRevenueDec = new Prisma.Decimal(0);
    let unconfirmedZeroCostRevenueDec = new Prisma.Decimal(0);

    let completedOrders = 0;
    let paidCompletedOrders = 0;
    let unpaidCompletedOrders = 0;
    let cancelledOrders = 0;
    let pendingOrders = 0;
    let preparingOrders = 0;
    let processingOrders = 0;
    let soldQuantity = 0;
    let missingCostSnapshotItems = 0;
    let unconfirmedZeroCostItems = 0;
    let missingCommittedAtItems = 0;

    for (const order of orders) {
        if (order.status === OrderStatus.CANCELLED) cancelledOrders++;
        else if (order.status === OrderStatus.PENDING) pendingOrders++;
        else if (order.status === OrderStatus.PREPARING) preparingOrders++;
        else if (order.status === OrderStatus.PROCESSING) processingOrders++;

        if (!isOrderEligibleForRevenue(order)) continue;

        completedOrders++;
        const isPaid = order.paymentStatus === PaymentStatus.PAID;
        if (isPaid) paidCompletedOrders++;
        else unpaidCompletedOrders++;

        shippingRevenueDec = shippingRevenueDec.add(toDecimal(order.shippingFee));
        grossOrderValueDec = grossOrderValueDec.add(toDecimal(order.totalAmount));
        adjustmentTotalDec = adjustmentTotalDec.add(toDecimal(order.adjustmentTotal));

        let orderRecognizedRev = new Prisma.Decimal(0);

        for (const item of order.items) {
            // Remake committed cost is still COGS for the completed order, but not duplicate customer sales
            if (item.attemptType === 'REMAKE' && hasConfirmedCostSnapshot(item)) {
                const remakeCost = toDecimal(item.totalCost);
                cogsDec = cogsDec.add(remakeCost);
                if (item.product.requiresRecipe === true) {
                    preparedCogsDec = preparedCogsDec.add(remakeCost);
                } else if (item.product.requiresRecipe === false) {
                    packagedCogsDec = packagedCogsDec.add(remakeCost);
                }
                continue;
            }

            if (!isSaleOrderItem(item)) continue;

            const lineRev = computeOrderItemRevenue(item);
            orderRecognizedRev = orderRecognizedRev.add(lineRev);
            recognizedRevenueDec = recognizedRevenueDec.add(lineRev);
            soldQuantity += item.quantity;

            if (!item.committedAt) {
                missingCommittedAtItems++;
            }

            const hasSnapshot = hasConfirmedCostSnapshot(item);
            let lineCost = new Prisma.Decimal(0);

            if (hasSnapshot) {
                lineCost = roundMoney2(toDecimal(item.totalCost));
                if (lineCost.eq(0) && lineRev.gt(0)) {
                    unconfirmedZeroCostItems++;
                    unconfirmedZeroCostRevenueDec = unconfirmedZeroCostRevenueDec.add(lineRev);
                }
            } else {
                // Never overwrite historical COGS silently with current product.costPrice
                missingCostSnapshotItems++;
                missingCostSnapshotRevenueDec = missingCostSnapshotRevenueDec.add(lineRev);
            }

            cogsDec = cogsDec.add(lineCost);

            if (item.product.requiresRecipe === false) {
                packagedRevenueDec = packagedRevenueDec.add(lineRev);
                packagedCogsDec = packagedCogsDec.add(lineCost);
            } else if (item.product.requiresRecipe === true) {
                preparedRevenueDec = preparedRevenueDec.add(lineRev);
                preparedCogsDec = preparedCogsDec.add(lineCost);
            } else {
                unclassifiedRevenueDec = unclassifiedRevenueDec.add(lineRev);
            }
        }

        if (!isPaid) {
            unpaidCompletedRevenueDec = unpaidCompletedRevenueDec.add(orderRecognizedRev);
        }
    }

    const wasteCostDec = wasteTxs
        .filter((tx) => tx.type === InventoryTransactionType.WASTE)
        .reduce((sum, tx) => sum.add(toDecimal(tx.totalCost).abs()), new Prisma.Decimal(0));

    // Exact accounting identity: Gross Profit = Recognized Product Revenue - Confirmed COGS
    const grossProfitDec = roundMoney2(recognizedRevenueDec.sub(cogsDec));
    const recognizedRevenue = Number(roundMoney2(recognizedRevenueDec));
    const cogs = Number(roundMoney2(cogsDec));
    const grossProfit = Number(grossProfitDec);
    const reconciledIdentityGap = Number(
        roundMoney2(toDecimal(recognizedRevenue).sub(toDecimal(cogs)).sub(toDecimal(grossProfit)))
    );

    let grossMarginPercent: number | null = null;
    let grossMarginStatus: MetricAvailability = 'NO_TRANSACTIONS';
    if (recognizedRevenueDec.gt(0)) {
        grossMarginPercent = Number(
            grossProfitDec
                .div(recognizedRevenueDec)
                .mul(100)
                .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        );
        grossMarginStatus =
            missingCostSnapshotItems > 0 || unconfirmedZeroCostItems > 0
                ? 'PARTIAL_DATA'
                : 'AVAILABLE';
    }

    const totalOrders = orders.length;
    const orderCompletionRate =
        totalOrders > 0
            ? Number(
                  new Prisma.Decimal(completedOrders)
                      .div(totalOrders)
                      .mul(100)
                      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
              )
            : null;

    const aov =
        completedOrders > 0
            ? Number(roundMoney2(recognizedRevenueDec.div(completedOrders)))
            : null;

    return {
        recognizedRevenue,
        shippingRevenue: Number(roundMoney2(shippingRevenueDec)),
        grossOrderValue: Number(roundMoney2(grossOrderValueDec)),
        adjustmentTotal: Number(roundMoney2(adjustmentTotalDec)),
        cogs,
        grossProfit,
        grossMarginPercent,
        grossMarginStatus,
        completedOrders,
        paidCompletedOrders,
        unpaidCompletedOrders,
        unpaidCompletedRevenue: Number(roundMoney2(unpaidCompletedRevenueDec)),
        totalOrders,
        cancelledOrders,
        pendingOrders,
        preparingOrders,
        processingOrders,
        orderCompletionRate,
        soldQuantity,
        aov,
        aovStatus: completedOrders > 0 ? 'AVAILABLE' : 'NO_TRANSACTIONS',
        wasteCost: Number(roundMoney2(wasteCostDec)),
        packagedRevenue: Number(roundMoney2(packagedRevenueDec)),
        packagedCogs: Number(roundMoney2(packagedCogsDec)),
        packagedGrossProfit: Number(roundMoney2(packagedRevenueDec.sub(packagedCogsDec))),
        preparedRevenue: Number(roundMoney2(preparedRevenueDec)),
        preparedCogs: Number(roundMoney2(preparedCogsDec)),
        preparedGrossProfit: Number(roundMoney2(preparedRevenueDec.sub(preparedCogsDec))),
        unclassifiedRevenue: Number(roundMoney2(unclassifiedRevenueDec)),
        missingCostSnapshotItems,
        missingCostSnapshotRevenue: Number(roundMoney2(missingCostSnapshotRevenueDec)),
        unconfirmedZeroCostItems,
        unconfirmedZeroCostRevenue: Number(roundMoney2(unconfirmedZeroCostRevenueDec)),
        missingCommittedAtItems,
        reconciledIdentityGap
    };
}

export function buildDailyFinancialSeries(
    period: DatePeriodWindow,
    orders: DashboardOrderRecord[],
    wasteTxs: DashboardInventoryTxRecord[]
): DailyFinancialPoint[] {
    const days = enumerateVnDays(period.startUtc, period.days);
    const buckets = new Map<
        string,
        {
            orderCount: number;
            soldQuantity: number;
            recognizedRevenue: Prisma.Decimal;
            shippingRevenue: Prisma.Decimal;
            cogs: Prisma.Decimal;
            wasteCost: Prisma.Decimal;
        }
    >();

    for (const date of days) {
        buckets.set(date, {
            orderCount: 0,
            soldQuantity: 0,
            recognizedRevenue: new Prisma.Decimal(0),
            shippingRevenue: new Prisma.Decimal(0),
            cogs: new Prisma.Decimal(0),
            wasteCost: new Prisma.Decimal(0)
        });
    }

    for (const order of orders) {
        if (!isOrderEligibleForRevenue(order)) continue;
        const dayKey = formatVnBusinessDay(order.createdAt);
        const bucket = buckets.get(dayKey);
        if (!bucket) continue;

        bucket.orderCount += 1;
        bucket.shippingRevenue = bucket.shippingRevenue.add(toDecimal(order.shippingFee));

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
            bucket.recognizedRevenue = bucket.recognizedRevenue.add(lineRev);
            bucket.cogs = bucket.cogs.add(lineCost);
        }
    }

    for (const tx of wasteTxs) {
        if (tx.type !== InventoryTransactionType.WASTE) continue;
        const dayKey = formatVnBusinessDay(tx.createdAt);
        const bucket = buckets.get(dayKey);
        if (!bucket) continue;
        bucket.wasteCost = bucket.wasteCost.add(toDecimal(tx.totalCost).abs());
    }

    return days.map((date) => {
        const b = buckets.get(date)!;
        const grossProfitDec = roundMoney2(b.recognizedRevenue.sub(b.cogs));
        const margin = b.recognizedRevenue.gt(0)
            ? Number(
                  grossProfitDec
                      .div(b.recognizedRevenue)
                      .mul(100)
                      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
              )
            : null;

        return {
            date,
            hasTransactions: b.orderCount > 0,
            orderCount: b.orderCount,
            soldQuantity: b.soldQuantity,
            recognizedRevenue: Number(roundMoney2(b.recognizedRevenue)),
            shippingRevenue: Number(roundMoney2(b.shippingRevenue)),
            cogs: Number(roundMoney2(b.cogs)),
            grossProfit: Number(grossProfitDec),
            grossMarginPercent: margin,
            wasteCost: Number(roundMoney2(b.wasteCost))
        };
    });
}

export function buildFinanceAnalytics(
    period: DatePeriodWindow,
    currentOrders: DashboardOrderRecord[],
    previousOrders: DashboardOrderRecord[],
    currentWasteTxs: DashboardInventoryTxRecord[],
    previousWasteTxs: DashboardInventoryTxRecord[],
    calculatedAt: Date
): FinanceAnalyticsResponse {
    const current = computeFinancialPeriodSummary(currentOrders, currentWasteTxs);
    const previous = computeFinancialPeriodSummary(previousOrders, previousWasteTxs);
    const dailySeries = buildDailyFinancialSeries(period, currentOrders, currentWasteTxs);

    const warnings: string[] = [];
    const costQualityAlerts: FinanceAnalyticsResponse['costQualityAlerts'] = [];

    if (current.missingCostSnapshotItems > 0) {
        const msg = `Có ${current.missingCostSnapshotItems} dòng sản phẩm hoàn tất thiếu snapshot giá vốn (doanh thu ${current.missingCostSnapshotRevenue.toLocaleString('vi-VN')} đ); không dùng giá vốn hiện tại để thay thế lịch sử.`;
        warnings.push(msg);
        costQualityAlerts.push({
            code: 'MISSING_COST_SNAPSHOT',
            severity: 'CRITICAL',
            message: msg,
            affectedItems: current.missingCostSnapshotItems,
            affectedRevenue: current.missingCostSnapshotRevenue
        });
    }

    if (current.unconfirmedZeroCostItems > 0) {
        const msg = `Có ${current.unconfirmedZeroCostItems} dòng sản phẩm có snapshot giá vốn bằng 0 đ (doanh thu ${current.unconfirmedZeroCostRevenue.toLocaleString('vi-VN')} đ). Cần kiểm tra giá nhập kho hoặc cấu hình giá vốn.`;
        warnings.push(msg);
        costQualityAlerts.push({
            code: 'UNCONFIRMED_ZERO_COST',
            severity: 'WARNING',
            message: msg,
            affectedItems: current.unconfirmedZeroCostItems,
            affectedRevenue: current.unconfirmedZeroCostRevenue
        });
    }

    if (current.unpaidCompletedOrders > 0) {
        const msg = `Có ${current.unpaidCompletedOrders} đơn hàng đã COMPLETED nhưng trạng thái thanh toán chưa PAID (doanh thu sản phẩm ${current.unpaidCompletedRevenue.toLocaleString('vi-VN')} đ).`;
        warnings.push(msg);
        costQualityAlerts.push({
            code: 'UNPAID_COMPLETED_ORDERS',
            severity: 'WARNING',
            message: msg,
            affectedItems: current.unpaidCompletedOrders,
            affectedRevenue: current.unpaidCompletedRevenue
        });
    }

    const totalRev = current.recognizedRevenue;
    const buildComp = (
        key: 'PACKAGED' | 'PREPARED' | 'UNCLASSIFIED',
        label: string,
        revenue: number,
        cogs: number,
        grossProfit: number
    ) => ({
        key,
        label,
        revenue,
        cogs,
        grossProfit,
        sharePercent: totalRev > 0 ? Number(((revenue / totalRev) * 100).toFixed(2)) : null,
        marginPercent: revenue > 0 ? Number(((grossProfit / revenue) * 100).toFixed(2)) : null
    });

    const revenueComposition = [
        buildComp('PREPARED', 'Sản phẩm pha chế', current.preparedRevenue, current.preparedCogs, current.preparedGrossProfit),
        buildComp('PACKAGED', 'Sản phẩm đóng gói', current.packagedRevenue, current.packagedCogs, current.packagedGrossProfit),
        ...(current.unclassifiedRevenue > 0
            ? [buildComp('UNCLASSIFIED', 'Chưa phân loại công thức', current.unclassifiedRevenue, 0, current.unclassifiedRevenue)]
            : [])
    ];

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
        dataSources: ['Order', 'OrderItem', 'OrderItemTopping', 'InventoryTransaction(WASTE)'],
        timeBasis: 'Order.createdAt (Asia/Ho_Chi_Minh); model Order hiện chưa có cột completedAt.',
        dataQuality: {
            status:
                current.missingCostSnapshotItems > 0
                    ? 'DEGRADED'
                    : warnings.length > 0
                      ? 'WARNING'
                      : 'GOOD',
            warnings,
            limitations: [
                'Model Order không có cột completedAt; doanh thu đơn COMPLETED được phân kỳ theo Order.createdAt (múi giờ Asia/Ho_Chi_Minh).',
                'Phí vận chuyển (shippingFee) được tách riêng khỏi doanh thu sản phẩm ghi nhận để đảm bảo Lợi nhuận gộp = Doanh thu sản phẩm − Giá vốn (COGS).'
            ]
        }
    };

    return {
        metadata,
        summary: current,
        comparison: {
            recognizedRevenue: compareMetric(current.recognizedRevenue, previous.recognizedRevenue),
            cogs: compareMetric(current.cogs, previous.cogs),
            grossProfit: compareMetric(current.grossProfit, previous.grossProfit),
            grossMarginPercent: compareMetric(current.grossMarginPercent, previous.grossMarginPercent, {
                isPercentagePoint: true
            }),
            completedOrders: compareMetric(current.completedOrders, previous.completedOrders),
            soldQuantity: compareMetric(current.soldQuantity, previous.soldQuantity),
            aov: compareMetric(current.aov, previous.aov)
        },
        dailySeries,
        revenueComposition,
        costQualityAlerts
    };
}
