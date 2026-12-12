import { Prisma } from '@cafe-project/database';
import { roundMoney2, toDecimal } from '../../../common/ingredient-cost.utils';
import type { DashboardCatalogProduct, DashboardOrderRecord } from '../dashboard.repository';
import type {
    AbcClass,
    AnalyticsMetadata,
    DatePeriodWindow,
    ProductAnalyticsResponse,
    ProductPerformanceRow,
    ProductTypeFilter
} from '../dashboard.types';
import { VN_TIMEZONE } from '../dashboard.validator';
import {
    computeOrderItemRevenue,
    hasConfirmedCostSnapshot,
    isOrderEligibleForRevenue,
    isSaleOrderItem
} from './financial.analytics';

function classifyProductType(requiresRecipe: boolean | null): 'PACKAGED' | 'PREPARED' | 'UNCLASSIFIED' {
    if (requiresRecipe === false) return 'PACKAGED';
    if (requiresRecipe === true) return 'PREPARED';
    return 'UNCLASSIFIED';
}

function matchesProductTypeFilter(
    type: 'PACKAGED' | 'PREPARED' | 'UNCLASSIFIED',
    filter: ProductTypeFilter
): boolean {
    if (filter === 'ALL') return true;
    return type === filter;
}

export function buildProductAnalytics(
    period: DatePeriodWindow,
    productType: ProductTypeFilter,
    catalogProducts: DashboardCatalogProduct[],
    currentOrders: DashboardOrderRecord[],
    previousOrders: DashboardOrderRecord[],
    calculatedAt: Date
): ProductAnalyticsResponse {
    const currentAgg = new Map<
        string,
        {
            soldQty: number;
            revenue: Prisma.Decimal;
            cogs: Prisma.Decimal;
            hasMissingSnapshot: boolean;
            hasUnconfirmedZeroCost: boolean;
        }
    >();

    for (const order of currentOrders) {
        if (!isOrderEligibleForRevenue(order)) continue;
        for (const item of order.items) {
            if (!isSaleOrderItem(item)) continue;
            const prev = currentAgg.get(item.productId) ?? {
                soldQty: 0,
                revenue: new Prisma.Decimal(0),
                cogs: new Prisma.Decimal(0),
                hasMissingSnapshot: false,
                hasUnconfirmedZeroCost: false
            };

            const lineRev = computeOrderItemRevenue(item);
            const hasSnap = hasConfirmedCostSnapshot(item);
            const lineCost = hasSnap ? roundMoney2(toDecimal(item.totalCost)) : new Prisma.Decimal(0);

            prev.soldQty += item.quantity;
            prev.revenue = prev.revenue.add(lineRev);
            prev.cogs = prev.cogs.add(lineCost);
            if (!hasSnap) prev.hasMissingSnapshot = true;
            if (hasSnap && lineCost.eq(0) && lineRev.gt(0)) prev.hasUnconfirmedZeroCost = true;

            currentAgg.set(item.productId, prev);
        }
    }

    const prevQtyMap = new Map<string, number>();
    for (const order of previousOrders) {
        if (!isOrderEligibleForRevenue(order)) continue;
        for (const item of order.items) {
            if (!isSaleOrderItem(item)) continue;
            prevQtyMap.set(item.productId, (prevQtyMap.get(item.productId) ?? 0) + item.quantity);
        }
    }

    const catalogSummary = {
        totalProducts: catalogProducts.length,
        activeProducts: catalogProducts.filter((p) => p.isActive).length,
        inactiveProducts: catalogProducts.filter((p) => !p.isActive).length,
        packagedProducts: catalogProducts.filter((p) => p.requiresRecipe === false).length,
        preparedProducts: catalogProducts.filter((p) => p.requiresRecipe === true).length,
        unclassifiedProducts: catalogProducts.filter((p) => p.requiresRecipe === null).length,
        productsWithSales: 0,
        unsoldActiveProducts: 0,
        missingCostProducts: 0
    };

    const filteredCatalog = catalogProducts.filter((p) =>
        matchesProductTypeFilter(classifyProductType(p.requiresRecipe), productType)
    );

    const rows: ProductPerformanceRow[] = filteredCatalog.map((prod) => {
        const stats = currentAgg.get(prod.id);
        const soldQty = stats?.soldQty ?? 0;
        const previousSoldQty = prevQtyMap.get(prod.id) ?? 0;
        const revenueDec = stats?.revenue ?? new Prisma.Decimal(0);
        const cogsDec = stats?.cogs ?? new Prisma.Decimal(0);
        const profitDec = roundMoney2(revenueDec.sub(cogsDec));

        const recognizedRevenue = Number(roundMoney2(revenueDec));
        const historicalCogs = Number(roundMoney2(cogsDec));
        const grossProfit = Number(profitDec);

        const marginPercent = revenueDec.gt(0)
            ? Number(profitDec.div(revenueDec).mul(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))
            : null;

        const qtyGrowthPercent =
            previousSoldQty > 0
                ? Number((((soldQty - previousSoldQty) / previousSoldQty) * 100).toFixed(2))
                : null;

        const hasMissingCostSnapshot = Boolean(stats?.hasMissingSnapshot);
        const hasUnconfirmedZeroCost = Boolean(stats?.hasUnconfirmedZeroCost);

        return {
            productId: prod.id,
            productName: prod.name,
            productSku: prod.sku,
            categoryName: prod.category.name,
            productType: classifyProductType(prod.requiresRecipe),
            isActive: prod.isActive,
            currentPrice: Number(prod.price),
            currentCostPrice: Number(prod.costPrice),
            soldQty,
            previousSoldQty,
            qtyGrowthPercent,
            recognizedRevenue,
            historicalCogs,
            grossProfit,
            marginPercent,
            revenueSharePercent: 0,
            cumulativeRevenueSharePercent: 0,
            abcClass: 'UNCLASSIFIED' as AbcClass,
            hasMissingCostSnapshot,
            hasUnconfirmedZeroCost,
            performanceTag: 'NORMAL'
        };
    });

    // ABC Analysis (Pareto by recognized revenue, sorted descending)
    const soldRowsSortedByRevenue = rows
        .filter((r) => r.recognizedRevenue > 0)
        .sort((a, b) => b.recognizedRevenue - a.recognizedRevenue || b.soldQty - a.soldQty);

    const totalRecognizedRevenue = Number(
        roundMoney2(
            soldRowsSortedByRevenue.reduce(
                (sum, r) => sum.add(toDecimal(r.recognizedRevenue)),
                new Prisma.Decimal(0)
            )
        )
    );

    const abcGroups: Record<'A' | 'B' | 'C', { count: number; revenue: Prisma.Decimal }> = {
        A: { count: 0, revenue: new Prisma.Decimal(0) },
        B: { count: 0, revenue: new Prisma.Decimal(0) },
        C: { count: 0, revenue: new Prisma.Decimal(0) }
    };

    if (totalRecognizedRevenue > 0) {
        let cumulative = 0;
        for (const row of soldRowsSortedByRevenue) {
            const share = (row.recognizedRevenue / totalRecognizedRevenue) * 100;
            const prevCumulative = cumulative;
            cumulative = Math.min(100, cumulative + share);
            row.revenueSharePercent = Number(share.toFixed(2));
            row.cumulativeRevenueSharePercent = Number(cumulative.toFixed(2));

            // Explicit boundary rule: item crossing 80% enters A; item crossing 95% enters B; remainder enters C
            let cls: 'A' | 'B' | 'C';
            if (prevCumulative < 80) {
                cls = 'A';
            } else if (prevCumulative < 95) {
                cls = 'B';
            } else {
                cls = 'C';
            }
            row.abcClass = cls;
            abcGroups[cls].count += 1;
            abcGroups[cls].revenue = abcGroups[cls].revenue.add(toDecimal(row.recognizedRevenue));
        }
    }

    // Tag performance roles
    const avgSoldQty =
        soldRowsSortedByRevenue.length > 0
            ? soldRowsSortedByRevenue.reduce((s, r) => s + r.soldQty, 0) / soldRowsSortedByRevenue.length
            : 0;

    for (const row of rows) {
        if (row.hasMissingCostSnapshot || row.hasUnconfirmedZeroCost) {
            row.performanceTag = 'MISSING_COST';
        } else if (row.soldQty === 0) {
            row.performanceTag = 'UNSOLD';
        } else if (row.marginPercent !== null && row.marginPercent < 30) {
            row.performanceTag = 'LOW_MARGIN';
        } else if (row.abcClass === 'A') {
            row.performanceTag = 'TOP_SELLER';
        } else if (row.soldQty < Math.max(2, avgSoldQty * 0.4)) {
            row.performanceTag = 'SLOW_MOVER';
        } else {
            row.performanceTag = 'NORMAL';
        }
    }

    catalogSummary.productsWithSales = rows.filter((r) => r.soldQty > 0).length;
    catalogSummary.unsoldActiveProducts = rows.filter((r) => r.isActive && r.soldQty === 0).length;
    catalogSummary.missingCostProducts = rows.filter(
        (r) => r.hasMissingCostSnapshot || r.hasUnconfirmedZeroCost
    ).length;

    const topSellers = [...rows]
        .filter((r) => r.soldQty > 0)
        .sort((a, b) => b.soldQty - a.soldQty || b.recognizedRevenue - a.recognizedRevenue)
        .slice(0, 10);

    const slowMovers = [...rows]
        .filter((r) => r.soldQty > 0 && r.abcClass !== 'A')
        .sort((a, b) => a.soldQty - b.soldQty || a.recognizedRevenue - b.recognizedRevenue)
        .slice(0, 10);

    const unsoldProducts = rows
        .filter((r) => r.isActive && r.soldQty === 0)
        .sort((a, b) => a.productName.localeCompare(b.productName));

    const lowMarginProducts = rows
        .filter((r) => r.soldQty > 0 && r.marginPercent !== null && r.marginPercent < 30)
        .sort((a, b) => (a.marginPercent ?? 0) - (b.marginPercent ?? 0));

    const missingCostProducts = rows.filter(
        (r) => r.hasMissingCostSnapshot || r.hasUnconfirmedZeroCost
    );

    const allProductsSorted = [...rows].sort(
        (a, b) =>
            b.recognizedRevenue - a.recognizedRevenue ||
            b.soldQty - a.soldQty ||
            a.productName.localeCompare(b.productName)
    );

    const warnings: string[] = [];
    if (missingCostProducts.length > 0) {
        warnings.push(
            `${missingCostProducts.length} sản phẩm có phát sinh bán trong kỳ nhưng thiếu snapshot giá vốn hoặc giá vốn lịch sử bằng 0 đ.`
        );
    }
    if (catalogSummary.unclassifiedProducts > 0) {
        warnings.push(
            `Có ${catalogSummary.unclassifiedProducts} sản phẩm chưa phân loại rõ đóng gói / pha chế (requiresRecipe = null).`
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
        dataSources: ['Product', 'Category', 'Order', 'OrderItem', 'OrderItemTopping'],
        timeBasis: 'Order.createdAt (Asia/Ho_Chi_Minh); chỉ tính đơn COMPLETED không bị hoàn tiền và dòng SALE chưa bị hủy/thay thế.',
        dataQuality: {
            status: missingCostProducts.length > 0 ? 'WARNING' : 'GOOD',
            warnings,
            limitations: [
                'Giá bán và giá vốn hiện tại (currentPrice, currentCostPrice) phản ánh cấu hình danh mục tại thời điểm xem, tách biệt với doanh thu và giá vốn lịch sử trong kỳ.'
            ]
        }
    };

    return {
        metadata,
        filter: { productType },
        catalogSummary,
        abcAnalysis: {
            status: totalRecognizedRevenue > 0 ? 'AVAILABLE' : 'INSUFFICIENT_DATA',
            boundaryRule:
                'Sắp xếp giảm dần theo doanh thu ghi nhận: sản phẩm đẩy tỷ trọng tích lũy chạm/vượt 80% thuộc nhóm A; sản phẩm tiếp theo đẩy tỷ trọng tích lũy chạm/vượt 95% thuộc nhóm B; phần còn lại thuộc nhóm C.',
            totalRecognizedRevenue,
            groups: (['A', 'B', 'C'] as const).map((cls) => ({
                abcClass: cls,
                productCount: abcGroups[cls].count,
                revenue: Number(roundMoney2(abcGroups[cls].revenue)),
                revenueSharePercent:
                    totalRecognizedRevenue > 0
                        ? Number(
                              abcGroups[cls].revenue
                                  .div(totalRecognizedRevenue)
                                  .mul(100)
                                  .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
                          )
                        : 0
            }))
        },
        topSellers,
        slowMovers,
        unsoldProducts,
        lowMarginProducts,
        missingCostProducts,
        allProducts: allProductsSorted
    };
}
