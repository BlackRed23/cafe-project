import {
    InventoryTransactionType,
    Prisma,
    packagedStockBalance
} from '@cafe-project/database';
import { roundMoney2, toDecimal } from '../../common/ingredient-cost.utils';
import { buildBusinessInsights } from './analytics/business-insight.analytics';
import { detectDashboardAnomalies } from './analytics/data-quality.analytics';
import {
    buildDailyFinancialSeries,
    buildFinanceAnalytics,
    compareMetric,
    computeFinancialPeriodSummary,
    computeOrderItemRevenue,
    isSaleOrderItem
} from './analytics/financial.analytics';
import { buildInventoryAnalytics } from './analytics/inventory.analytics';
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
    parseDashboardAnalyticsQuery,
    startOfTodayVnUtc
} from './dashboard.validator';

export const dashboardService = {
    // =========================================================================
    // LEGACY COMPATIBLE ENDPOINTS (PRESERVED + BUSINESS-STANDARDIZED)
    // =========================================================================

    async getStaffSummary() {
        const now = new Date();
        const todayStartUtc = startOfTodayVnUtc(now);

        const [todayCounts, catalogProducts, prCounts] = await Promise.all([
            dashboardRepository.countOrdersByStatus(todayStartUtc),
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.countPurchaseRequestsByStatus()
        ]);

        const activePackaged = catalogProducts.filter(
            (p) => p.requiresRecipe === false && p.isActive && p.inventory
        );

        let lowStockCount = 0;
        let outOfStockCount = 0;

        for (const p of activePackaged) {
            const inv = p.inventory!;
            const bal = packagedStockBalance(inv, now);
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
                pendingReceive: prCounts.SENT
            }
        };
    },

    async getSummary() {
        const now = new Date();
        const todayStartUtc = startOfTodayVnUtc(now);

        const [
            catalogProducts,
            allOrderCounts,
            todayOrderCounts,
            prCounts,
            totalSuppliers,
            aiMetrics,
            completedOrders
        ] = await Promise.all([
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.countOrdersByStatus(),
            dashboardRepository.countOrdersByStatus(todayStartUtc),
            dashboardRepository.countPurchaseRequestsByStatus(),
            dashboardRepository.countSuppliers(),
            dashboardRepository.findAiMetrics(todayStartUtc),
            dashboardRepository.findAllCompletedOrdersForLegacySummary()
        ]);

        // Packaged inventory snapshot (active, non-deleted packaged products only)
        const packagedWithInv = catalogProducts.filter(
            (p) => p.requiresRecipe === false && p.inventory
        );
        let totalQuantity = 0;
        let lowStockCount = 0;
        let outOfStockCount = 0;

        for (const p of packagedWithInv) {
            const inv = p.inventory!;
            const bal = packagedStockBalance(inv, now);
            totalQuantity += inv.quantity;
            if (!p.isActive) continue;
            if (bal.available <= 0) {
                outOfStockCount++;
            } else if (inv.minThreshold > 0 && bal.available <= inv.minThreshold) {
                lowStockCount++;
            }
        }

        // Standardized financial totals on COMPLETED eligible orders
        // Gross Profit = Recognized Product Revenue (excl. shipping) - Confirmed COGS
        const fin = computeFinancialPeriodSummary(
            completedOrders as unknown as Parameters<typeof computeFinancialPeriodSummary>[0],
            []
        );

        return {
            products: {
                total: catalogProducts.length,
                active: catalogProducts.filter((p) => p.isActive).length,
                inactive: catalogProducts.filter((p) => !p.isActive).length,
                packaged: catalogProducts.filter((p) => p.requiresRecipe === false).length,
                prepared: catalogProducts.filter((p) => p.requiresRecipe === true).length
            },
            inventory: {
                totalQuantity,
                lowStockCount,
                outOfStockCount
            },
            orders: {
                total: allOrderCounts.total,
                today: todayOrderCounts.total,
                pending: allOrderCounts.PENDING,
                processing: allOrderCounts.PROCESSING,
                preparing: allOrderCounts.PREPARING,
                completed: allOrderCounts.COMPLETED,
                cancelled: allOrderCounts.CANCELLED,
                totalRevenue: fin.recognizedRevenue,
                shippingRevenue: fin.shippingRevenue,
                grossOrderValue: fin.grossOrderValue,
                totalCogs: fin.cogs,
                grossProfit: fin.grossProfit,
                grossMarginPercent: fin.grossMarginPercent ?? 0
            },
            purchaseRequests: {
                pending: prCounts.PENDING,
                approved: prCounts.APPROVED,
                sent: prCounts.SENT,
                completed: prCounts.COMPLETED
            },
            suppliers: {
                total: totalSuppliers
            },
            ai: aiMetrics
        };
    },

    async getRevenue(days: number) {
        const { period } = parseDashboardAnalyticsQuery({ days });
        const orders = await dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc);
        const series = buildDailyFinancialSeries(period, orders, []);

        return series.map((pt) => ({
            date: pt.date,
            revenue: pt.recognizedRevenue
        }));
    },

    async getProfit(days: number) {
        const { period } = parseDashboardAnalyticsQuery({ days });
        const orders = await dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc);
        const series = buildDailyFinancialSeries(period, orders, []);

        return series.map((pt) => ({
            date: pt.date,
            revenue: pt.recognizedRevenue,
            cogs: pt.cogs,
            grossProfit: pt.grossProfit
        }));
    },

    async getProductMargins(days: number) {
        const { period } = parseDashboardAnalyticsQuery({ days });
        const [catalog, orders] = await Promise.all([
            dashboardRepository.findCatalogProducts(),
            dashboardRepository.findOrdersInRange(period.startUtc, period.endUtc)
        ]);

        const analytics = buildProductAnalytics(period, 'ALL', catalog, orders, [], new Date());

        return analytics.allProducts
            .filter((p) => p.soldQty > 0)
            .map((p) => ({
                productId: p.productId,
                productName: p.productName,
                productSku: p.productSku,
                currentPrice: p.currentPrice,
                currentCostPrice: p.currentCostPrice,
                soldQty: p.soldQty,
                revenue: p.recognizedRevenue,
                cogs: p.historicalCogs,
                grossProfit: p.grossProfit,
                marginPercent: p.marginPercent ?? 0
            }))
            .sort((a, b) => b.grossProfit - a.grossProfit);
    },

    async getIngredientUsage(days: number) {
        const { period } = parseDashboardAnalyticsQuery({ days });
        const [ingredients, txs] = await Promise.all([
            dashboardRepository.findIngredientsWithBatches(),
            dashboardRepository.findInventoryTransactionsInRange(period.startUtc, period.endUtc, [
                InventoryTransactionType.CONSUME,
                InventoryTransactionType.WASTE
            ])
        ]);

        const usageByIng = new Map<
            string,
            {
                consumeQty: Prisma.Decimal;
                consumeCost: Prisma.Decimal;
                wasteQty: Prisma.Decimal;
                wasteCost: Prisma.Decimal;
            }
        >();

        for (const tx of txs) {
            if (!tx.ingredientId) continue;
            const cur = usageByIng.get(tx.ingredientId) ?? {
                consumeQty: new Prisma.Decimal(0),
                consumeCost: new Prisma.Decimal(0),
                wasteQty: new Prisma.Decimal(0),
                wasteCost: new Prisma.Decimal(0)
            };
            const absQty = toDecimal(tx.quantity).abs();
            const cost = toDecimal(tx.totalCost).abs();
            if (tx.type === InventoryTransactionType.CONSUME) {
                cur.consumeQty = cur.consumeQty.add(absQty);
                cur.consumeCost = cur.consumeCost.add(cost);
            } else if (tx.type === InventoryTransactionType.WASTE) {
                cur.wasteQty = cur.wasteQty.add(absQty);
                cur.wasteCost = cur.wasteCost.add(cost);
            }
            usageByIng.set(tx.ingredientId, cur);
        }

        return ingredients.map((ing) => {
            const u = usageByIng.get(ing.id);
            const positiveBatches = ing.batches.filter((b) => toDecimal(b.quantityRemaining).gt(0));
            const batchValue = positiveBatches.reduce(
                (sum, b) => sum.add(toDecimal(b.quantityRemaining).mul(toDecimal(b.unitCost))),
                new Prisma.Decimal(0)
            );
            const stockValue =
                positiveBatches.length > 0
                    ? roundMoney2(batchValue)
                    : roundMoney2(toDecimal(ing.quantity).mul(toDecimal(ing.costPerBaseUnit)));

            return {
                ingredientId: ing.id,
                ingredientName: ing.name,
                ingredientSku: ing.sku,
                baseUnit: ing.baseUnit,
                costPerBaseUnit: Number(ing.costPerBaseUnit),
                consumeQty: Number(u?.consumeQty ?? 0),
                consumeCost: Number(roundMoney2(u?.consumeCost ?? new Prisma.Decimal(0))),
                wasteQty: Number(u?.wasteQty ?? 0),
                wasteCost: Number(roundMoney2(u?.wasteCost ?? new Prisma.Decimal(0))),
                currentQuantity: Number(ing.quantity),
                currentStockValue: Number(stockValue)
            };
        });
    },

    async getLowStock() {
        const now = new Date();
        const catalog = await dashboardRepository.findCatalogProducts();

        return catalog
            .filter((p) => p.requiresRecipe === false && p.isActive && p.inventory)
            .map((p) => {
                const inv = p.inventory!;
                const bal = packagedStockBalance(inv, now);
                return {
                    productName: p.name,
                    sku: p.sku,
                    quantity: bal.available,
                    threshold: inv.minThreshold,
                    status: bal.available <= 0 ? 'OUT OF STOCK' : 'LOW STOCK'
                };
            })
            .filter((item) => item.quantity <= item.threshold)
            .sort((a, b) => a.quantity - b.quantity);
    },

    async getRecentActivity() {
        const { orders, imports, aiLogs, prs, productById } =
            await dashboardRepository.findRecentActivities();

        const activities: Array<{
            id: string;
            type: 'ORDER' | 'INVENTORY' | 'AI' | 'PURCHASE_REQUEST';
            title: string;
            description: string;
            timestamp: Date;
        }> = [];

        for (const order of orders) {
            activities.push({
                id: `order-${order.id}`,
                type: 'ORDER',
                title: `Order ${order.status}`,
                description: `Order total amount: ${Number(order.totalAmount).toLocaleString('vi-VN')} VND by ${order.user.name}`,
                timestamp: order.createdAt
            });
        }

        for (const imp of imports) {
            const targetName =
                imp.ingredient?.name ??
                (imp.productId ? productById.get(imp.productId)?.name : null) ??
                'Item';
            activities.push({
                id: `import-${imp.id}`,
                type: 'INVENTORY',
                title: 'Goods Imported',
                description: `Imported ${Number(imp.quantity)} unit(s) of ${targetName}. Reason: ${imp.reason || 'None'}`,
                timestamp: imp.createdAt
            });
        }

        for (const log of aiLogs) {
            activities.push({
                id: `ai-${log.id}`,
                type: 'AI',
                title: 'AI Agent Action',
                description: `Action: ${log.action} - Result: ${log.result || 'SKIPPED'}. Reasoning: ${log.reasoning || 'No details'}`,
                timestamp: log.triggered_at
            });
        }

        for (const pr of prs) {
            activities.push({
                id: `pr-${pr.id}`,
                type: 'PURCHASE_REQUEST',
                title: `Purchase Request ${pr.status}`,
                description: `Request number: ${pr.requestNumber} for supplier ${pr.supplier?.name ?? 'CHƯA CHỌN'} totaling ${Number(pr.totalAmount).toLocaleString('vi-VN')} VND`,
                timestamp: pr.createdAt
            });
        }

        return activities
            .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
            .slice(0, 10);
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

        const [
            allOrders,
            catalogProducts,
            ingredients,
            currentTxs,
            previousTxs,
            prCounts,
            recentOrdersRaw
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
            ),
            dashboardRepository.countPurchaseRequestsByStatus(),
            dashboardRepository.findRecentOrders(6)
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

        const recentOrders = recentOrdersRaw.map((o) => {
            const itemsRev = o.items
                .filter((i) => isSaleOrderItem(i))
                .reduce((s, i) => s.add(computeOrderItemRevenue(i)), new Prisma.Decimal(0));
            return {
                id: o.id,
                orderCode: o.id.slice(-8).toUpperCase(),
                customerName: o.user.name || o.user.email || `#${o.id.slice(-8).toUpperCase()}`,
                totalAmount: Number(o.totalAmount),
                itemsRevenue: Number(roundMoney2(itemsRev)),
                shippingFee: Number(o.shippingFee),
                paymentStatus: o.paymentStatus,
                status: o.status,
                createdAt: o.createdAt.toISOString()
            };
        });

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
                cogs: finance.comparison.cogs,
                grossProfit: finance.comparison.grossProfit,
                grossMarginPercent: finance.comparison.grossMarginPercent,
                totalOrders: compareMetric(finance.summary.totalOrders, previousOrders.length),
                completedOrders: finance.comparison.completedOrders,
                aov: finance.comparison.aov,
                soldQuantity: finance.comparison.soldQuantity
            },
            financialBreakdown: {
                shippingRevenue: finance.summary.shippingRevenue,
                grossOrderValue: finance.summary.grossOrderValue,
                unpaidCompletedOrders: finance.summary.unpaidCompletedOrders,
                unpaidCompletedRevenue: finance.summary.unpaidCompletedRevenue,
                orderCompletionRate: finance.summary.orderCompletionRate,
                cancelledOrders: finance.summary.cancelledOrders,
                pendingOrders: finance.summary.pendingOrders
            },
            operationsSnapshot: {
                snapshotAt: inventory.snapshotAt,
                activeProducts: products.catalogSummary.activeProducts,
                totalProducts: products.catalogSummary.totalProducts,
                packagedLowStock: inventory.summary.packaged.lowStock,
                packagedOutOfStock: inventory.summary.packaged.outOfStock,
                ingredientLowStock: inventory.summary.ingredients.lowStock,
                ingredientOutOfStock: inventory.summary.ingredients.outOfStock,
                preparedUnavailable: inventory.summary.prepared.unavailable,
                pendingPurchaseRequests: prCounts.PENDING
            },
            dailyTrend: dailyTrends,
            revenueComposition: finance.revenueComposition,
            topProducts: products.topSellers.slice(0, 6),
            recentOrders,
            highlightedInsights: insightsResult.insights.slice(0, 4)
        };
    }
};
