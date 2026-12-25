import {
    InventoryTransactionType,
    packagedStockBalance
} from '@cafe-project/database';
import { buildBusinessInsights } from './analytics/business-insight.analytics';
import { detectDashboardAnomalies } from './analytics/data-quality.analytics';
import {
    buildFinanceAnalytics,
    compareMetric,
    computeFinancialPeriodSummary
} from './analytics/financial.analytics';
import { buildInventoryAnalytics, ingredientStockBalance } from './analytics/inventory.analytics';
import { buildProductAnalytics } from './analytics/product.analytics';
import {
    buildTrendAnalytics,
    computeDailyTrendsWithMovingAverages
} from './analytics/trend.analytics';
import { dashboardRepository } from './dashboard.repository';
import type {
    DatePeriodWindow,
    FinanceAnalyticsResponse,
    InsightsAnalyticsResponse,
    InventoryAnalyticsResponse,
    OverviewAnalyticsResponse,
    ProductAnalyticsResponse,
    ProductTypeFilter,
    TrendAnalyticsResponse
} from './dashboard.types';
import {
    DAY_MS,
    startOfTodayVnUtc
} from './dashboard.validator';

export const dashboardService = {
    async getStaffSummary() {
        const now = new Date();
        const todayStartUtc = startOfTodayVnUtc(now);

        const [todayCounts, packagedProducts, ingredients, pendingReceiveCount] = await Promise.all([
            dashboardRepository.countOrdersByStatus(todayStartUtc),
            dashboardRepository.findPackagedProductsForStock(),
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.countPurchaseOrdersAwaitingReceipt()
        ]);

        let lowStockCount = 0;
        let outOfStockCount = 0;

        for (const ing of ingredients) {
            if (!ing.isActive) continue;
            const { availableQty } = ingredientStockBalance(ing, now);
            if (availableQty === null) continue;
            if (availableQty <= 0) outOfStockCount++;
            else if (availableQty <= Number(ing.minThreshold)) lowStockCount++;
        }

        for (const p of packagedProducts) {
            if (!p.inventory) {
                outOfStockCount++;
                continue;
            }
            const inv = p.inventory;
            const bal = packagedStockBalance(inv, now);
            if (!bal.valid) continue;
            if (bal.available <= 0) {
                outOfStockCount++;
            } else if (inv.minThreshold > 0 && bal.available <= inv.minThreshold) {
                lowStockCount++;
            }
        }

        return {
            orders: {
                today: todayCounts.total
            },
            inventory: {
                lowStockCount,
                outOfStockCount
            },
            purchaseRequests: {
                pendingReceive: pendingReceiveCount
            }
        };
    },

    // =========================================================================
    // NEW BUSINESS DATA ANALYTICS ENDPOINTS (ADMIN ONLY, STRICTLY READ-ONLY)
    // =========================================================================

    async getAnalyticsFinance(period: DatePeriodWindow): Promise<FinanceAnalyticsResponse> {
        const now = new Date();
        const [currentOrders, previousOrders, currentWasteTxs, previousWasteTxs] =
            await Promise.all([
                dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc),
                dashboardRepository.findOrdersInRange(period.previousStartUtc, period.previousEndUtc),
                dashboardRepository.findInventoryTransactionsInRange(
                    period.startUtc,
                    period.endUtc,
                    [InventoryTransactionType.WASTE]
                ),
                dashboardRepository.findInventoryTransactionsInRange(
                    period.previousStartUtc,
                    period.previousEndUtc,
                    [InventoryTransactionType.WASTE]
                )
            ]);

        return buildFinanceAnalytics(
            period,
            currentOrders,
            previousOrders,
            currentWasteTxs,
            previousWasteTxs,
            now
        );
    },

    async getAnalyticsProducts(
        period: DatePeriodWindow,
        productType: ProductTypeFilter
    ): Promise<ProductAnalyticsResponse> {
        const now = new Date();
        const [catalogProducts, currentOrders, previousOrders] = await Promise.all([
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc),
            dashboardRepository.findOrdersInRange(period.previousStartUtc, period.previousEndUtc)
        ]);

        return buildProductAnalytics(
            period,
            productType,
            catalogProducts,
            currentOrders,
            previousOrders,
            now
        );
    },

    async getAnalyticsInventory(period: DatePeriodWindow): Promise<InventoryAnalyticsResponse> {
        const now = new Date();
        const [catalogProducts, ingredients, periodTxs, periodOrders] = await Promise.all([
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.findInventoryTransactionsInRange(period.startUtc, period.endUtc, [
                InventoryTransactionType.CONSUME,
                InventoryTransactionType.WASTE,
                InventoryTransactionType.ORDER
            ]),
            dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc)
        ]);

        const finSummary = computeFinancialPeriodSummary(periodOrders, periodTxs);
        return buildInventoryAnalytics(
            period,
            catalogProducts,
            ingredients,
            periodTxs,
            periodOrders,
            finSummary.cogs,
            now
        );
    },

    async getAnalyticsTrends(period: DatePeriodWindow): Promise<TrendAnalyticsResponse> {
        const now = new Date();
        const lookbackStartUtc = new Date(period.startUtc.getTime() - 29 * DAY_MS);

        const [
            ordersWithLookback,
            catalogProducts,
            ingredients,
            currentTxs,
            previousTxs
        ] = await Promise.all([
            dashboardRepository.findOrdersInRange(lookbackStartUtc, period.endUtc),
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.findInventoryTransactionsInRange(period.startUtc, period.endUtc, [
                InventoryTransactionType.CONSUME,
                InventoryTransactionType.WASTE,
                InventoryTransactionType.ORDER
            ]),
            dashboardRepository.findInventoryTransactionsInRange(
                period.previousStartUtc,
                period.previousEndUtc,
                [InventoryTransactionType.CONSUME, InventoryTransactionType.WASTE]
            )
        ]);

        const currentOrders = ordersWithLookback.filter(
            (o) => o.createdAt >= period.startUtc && o.createdAt < period.endUtc
        );
        const finSummary = computeFinancialPeriodSummary(currentOrders, currentTxs);
        const inventory = buildInventoryAnalytics(
            period,
            catalogProducts,
            ingredients,
            currentTxs,
            currentOrders,
            finSummary.cogs,
            now
        );

        return buildTrendAnalytics(
            period,
            ordersWithLookback,
            ingredients,
            currentTxs,
            previousTxs,
            inventory,
            now
        );
    },

    async getAnalyticsInsights(period: DatePeriodWindow): Promise<InsightsAnalyticsResponse> {
        const now = new Date();
        const lookbackStartUtc = new Date(
            Math.min(period.previousStartUtc.getTime(), period.startUtc.getTime() - 29 * DAY_MS)
        );

        const [
            allOrders,
            catalogProducts,
            ingredients,
            currentTxs,
            previousTxs
        ] = await Promise.all([
            dashboardRepository.findOrdersInRange(lookbackStartUtc, period.endUtc),
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.findInventoryTransactionsInRange(period.startUtc, period.endUtc, [
                InventoryTransactionType.CONSUME,
                InventoryTransactionType.WASTE,
                InventoryTransactionType.ORDER
            ]),
            dashboardRepository.findInventoryTransactionsInRange(
                period.previousStartUtc,
                period.previousEndUtc,
                [InventoryTransactionType.CONSUME, InventoryTransactionType.WASTE]
            )
        ]);

        const currentOrders = allOrders.filter(
            (o) => o.createdAt >= period.startUtc && o.createdAt < period.endUtc
        );
        const previousOrders = allOrders.filter(
            (o) => o.createdAt >= period.previousStartUtc && o.createdAt < period.previousEndUtc
        );

        const finance = buildFinanceAnalytics(
            period,
            currentOrders,
            previousOrders,
            currentTxs,
            previousTxs,
            now
        );
        const products = buildProductAnalytics(
            period,
            'ALL',
            catalogProducts,
            currentOrders,
            previousOrders,
            now
        );
        const inventory = buildInventoryAnalytics(
            period,
            catalogProducts,
            ingredients,
            currentTxs,
            currentOrders,
            finance.summary.cogs,
            now
        );
        const trends = await buildTrendAnalytics(
            period,
            allOrders,
            ingredients,
            currentTxs,
            previousTxs,
            inventory,
            now
        );

        const anomalies = detectDashboardAnomalies(finance, products, inventory, trends);
        return buildBusinessInsights(finance, products, inventory, trends, anomalies);
    },

    async getAnalyticsOverview(period: DatePeriodWindow): Promise<OverviewAnalyticsResponse> {
        const now = new Date();
        const lookbackStartUtc = new Date(
            Math.min(period.previousStartUtc.getTime(), period.startUtc.getTime() - 29 * DAY_MS)
        );
        // sác định đơn hàng thông tin tồn kho
        const [
            allOrders,
            catalogProducts,
            ingredients,
            currentTxs,
            previousTxs
        ] = await Promise.all([
            dashboardRepository.findOrdersInRange(lookbackStartUtc, period.endUtc),
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.findInventoryTransactionsInRange(period.startUtc, period.endUtc, [
                InventoryTransactionType.CONSUME,
                InventoryTransactionType.WASTE,
                InventoryTransactionType.ORDER
            ]),
            dashboardRepository.findInventoryTransactionsInRange(
                period.previousStartUtc,
                period.previousEndUtc,
                [InventoryTransactionType.CONSUME, InventoryTransactionType.WASTE]
            )
        ]);

        const currentOrders = allOrders.filter(
            (o) => o.createdAt >= period.startUtc && o.createdAt < period.endUtc
        );
        const orderStatusCounts = { PENDING: 0, PROCESSING: 0, PREPARING: 0, COMPLETED: 0, CANCELLED: 0 };
        for (const order of currentOrders) {
            orderStatusCounts[order.status]++;
        }
        const previousOrders = allOrders.filter(
            (o) => o.createdAt >= period.previousStartUtc && o.createdAt < period.previousEndUtc
        );

        const finance = buildFinanceAnalytics(
            period,
            currentOrders,
            previousOrders,
            currentTxs,
            previousTxs,
            now
        );
        const products = buildProductAnalytics(
            period,
            'ALL',
            catalogProducts,
            currentOrders,
            previousOrders,
            now
        );
        const inventory = buildInventoryAnalytics(
            period,
            catalogProducts,
            ingredients,
            currentTxs,
            currentOrders,
            finance.summary.cogs,
            now
        );
        const { dailyTrends } = computeDailyTrendsWithMovingAverages(period, allOrders);
        const lightweightTrends: TrendAnalyticsResponse = {
            metadata: finance.metadata,
            historySufficiency: {
                totalDaysInWindow: period.days,
                activeTransactionDays: dailyTrends.filter((d) => d.hasTransactions).length,
                zeroTransactionDays: dailyTrends.filter((d) => !d.hasTransactions).length,
                canAssertStrongTrend:
                    dailyTrends.filter((d) => d.hasTransactions).length >= 7 && period.days >= 14,
                note: ''
            },
            dailyTrends,
            ingredientConsumptionTrends: [],
            forecasts: []
        };
        const anomalies = detectDashboardAnomalies(finance, products, inventory, lightweightTrends);
        const insightsResult = buildBusinessInsights(
            finance,
            products,
            inventory,
            lightweightTrends,
            anomalies
        );

        return {
            metadata: {
                ...finance.metadata,
                snapshotAt: inventory.snapshotAt,
                dataQuality: {
                    status: insightsResult.dataQualitySummary.level,
                    warnings: insightsResult.dataQualitySummary.warnings,
                    limitations: insightsResult.dataQualitySummary.limitations
                }
            },
            kpis: {
                recognizedRevenue: finance.comparison.recognizedRevenue,
                grossProfit: finance.comparison.grossProfit,
                grossMarginPercent: finance.comparison.grossMarginPercent,
                totalOrders: compareMetric(finance.summary.totalOrders, previousOrders.length),
                completedOrders: finance.comparison.completedOrders
            },
            orderStatusCounts,
            operationsSnapshot: {
                snapshotAt: inventory.snapshotAt,
                activeProducts: products.catalogSummary.activeProducts,
                totalProducts: products.catalogSummary.totalProducts,
                packagedOutOfStockNames: inventory.packagedItems
                    .filter((item) => item.isActive && item.status === 'OUT_OF_STOCK')
                    .map((item) => item.productName),
                packagedLowStockNames: inventory.packagedItems
                    .filter((item) => item.isActive && item.status === 'LOW_STOCK')
                    .map((item) => item.productName),
                ingredientOutOfStockNames: inventory.ingredientItems
                    .filter((item) => item.isActive && item.status === 'OUT_OF_STOCK')
                    .map((item) => item.ingredientName),
                ingredientLowStockNames: inventory.ingredientItems
                    .filter((item) => item.isActive && item.status === 'LOW_STOCK')
                    .map((item) => item.ingredientName),
                unavailableDrinks: inventory.preparedItems
                    .filter((item) => item.isActive && item.status === 'UNAVAILABLE')
                    .map(({ productName, limitingIngredientName }) => ({ productName, limitingIngredientName })),
                packagedLowStock: inventory.summary.packaged.lowStock,
                packagedOutOfStock: inventory.summary.packaged.outOfStock,
                ingredientLowStock: inventory.summary.ingredients.lowStock,
                ingredientOutOfStock: inventory.summary.ingredients.outOfStock,
                preparedUnavailable: inventory.summary.prepared.unavailable,
                preparedReady: inventory.summary.prepared.ready + inventory.summary.prepared.lowCapacity,
                preparedActive: inventory.summary.prepared.active
            },
            dailyTrend: dailyTrends,
            topProducts: products.topSellers.slice(0, 6),
            highlightedInsights: insightsResult.insights.slice(0, 4)
        };
    }
};
