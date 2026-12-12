export type DashboardPeriodPreset = 'today' | '7d' | '14d' | '30d' | '90d' | 'custom';

export type ProductTypeFilter = 'ALL' | 'PACKAGED' | 'PREPARED';

export type MetricAvailability =
    | 'AVAILABLE'
    | 'NO_TRANSACTIONS'
    | 'INSUFFICIENT_DATA'
    | 'PARTIAL_DATA'
    | 'NOT_APPLICABLE';

export type DataQualityLevel = 'GOOD' | 'WARNING' | 'DEGRADED';

export type InsightSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export type InsightCategory = 'DATA_QUALITY' | 'FINANCE' | 'PRODUCT' | 'INVENTORY' | 'TREND';

export interface DatePeriodWindow {
    preset: DashboardPeriodPreset;
    days: number;
    fromDate: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
    toDate: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
    startUtc: Date;
    endUtc: Date; // exclusive
    previousFromDate: string;
    previousToDate: string;
    previousStartUtc: Date;
    previousEndUtc: Date; // exclusive
}

export interface AnalyticsMetadata {
    period: {
        preset: DashboardPeriodPreset;
        days: number;
        from: string;
        to: string;
    };
    comparisonPeriod: {
        from: string;
        to: string;
        days: number;
    };
    timezone: 'Asia/Ho_Chi_Minh';
    calculatedAt: string;
    snapshotAt?: string;
    dataSources: string[];
    timeBasis: string;
    dataQuality: {
        status: DataQualityLevel;
        warnings: string[];
        limitations: string[];
    };
}

export interface PeriodComparisonMetric {
    current: number | null;
    previous: number | null;
    delta: number | null;
    growthPercent: number | null;
    status: MetricAvailability;
    note?: string;
}

export interface FinancialSummaryMetrics {
    recognizedRevenue: number;
    shippingRevenue: number;
    grossOrderValue: number;
    adjustmentTotal: number;
    cogs: number;
    grossProfit: number;
    grossMarginPercent: number | null;
    grossMarginStatus: MetricAvailability;
    completedOrders: number;
    paidCompletedOrders: number;
    unpaidCompletedOrders: number;
    unpaidCompletedRevenue: number;
    totalOrders: number;
    cancelledOrders: number;
    pendingOrders: number;
    preparingOrders: number;
    processingOrders: number;
    orderCompletionRate: number | null;
    soldQuantity: number;
    aov: number | null;
    aovStatus: MetricAvailability;
    wasteCost: number;
    packagedRevenue: number;
    packagedCogs: number;
    packagedGrossProfit: number;
    preparedRevenue: number;
    preparedCogs: number;
    preparedGrossProfit: number;
    unclassifiedRevenue: number;
    missingCostSnapshotItems: number;
    missingCostSnapshotRevenue: number;
    unconfirmedZeroCostItems: number;
    unconfirmedZeroCostRevenue: number;
    missingCommittedAtItems: number;
    reconciledIdentityGap: number;
}

export interface DailyFinancialPoint {
    date: string;
    hasTransactions: boolean;
    orderCount: number;
    soldQuantity: number;
    recognizedRevenue: number;
    shippingRevenue: number;
    cogs: number;
    grossProfit: number;
    grossMarginPercent: number | null;
    wasteCost: number;
}

export interface FinanceAnalyticsResponse {
    metadata: AnalyticsMetadata;
    summary: FinancialSummaryMetrics;
    comparison: {
        recognizedRevenue: PeriodComparisonMetric;
        cogs: PeriodComparisonMetric;
        grossProfit: PeriodComparisonMetric;
        grossMarginPercent: PeriodComparisonMetric;
        completedOrders: PeriodComparisonMetric;
        soldQuantity: PeriodComparisonMetric;
        aov: PeriodComparisonMetric;
    };
    dailySeries: DailyFinancialPoint[];
    revenueComposition: Array<{
        key: 'PACKAGED' | 'PREPARED' | 'UNCLASSIFIED';
        label: string;
        revenue: number;
        cogs: number;
        grossProfit: number;
        sharePercent: number | null;
        marginPercent: number | null;
    }>;
    costQualityAlerts: Array<{
        code: string;
        severity: InsightSeverity;
        message: string;
        affectedItems: number;
        affectedRevenue: number;
    }>;
}

export type AbcClass = 'A' | 'B' | 'C' | 'UNCLASSIFIED';

export interface ProductPerformanceRow {
    productId: string;
    productName: string;
    productSku: string;
    categoryName: string;
    productType: 'PACKAGED' | 'PREPARED' | 'UNCLASSIFIED';
    isActive: boolean;
    currentPrice: number;
    currentCostPrice: number;
    soldQty: number;
    previousSoldQty: number;
    qtyGrowthPercent: number | null;
    recognizedRevenue: number;
    historicalCogs: number;
    grossProfit: number;
    marginPercent: number | null;
    revenueSharePercent: number;
    cumulativeRevenueSharePercent: number;
    abcClass: AbcClass;
    hasMissingCostSnapshot: boolean;
    hasUnconfirmedZeroCost: boolean;
    performanceTag: 'TOP_SELLER' | 'HIGH_PROFIT' | 'LOW_MARGIN' | 'SLOW_MOVER' | 'UNSOLD' | 'MISSING_COST' | 'NORMAL';
}

export interface ProductAnalyticsResponse {
    metadata: AnalyticsMetadata;
    filter: {
        productType: ProductTypeFilter;
    };
    catalogSummary: {
        totalProducts: number;
        activeProducts: number;
        inactiveProducts: number;
        packagedProducts: number;
        preparedProducts: number;
        unclassifiedProducts: number;
        productsWithSales: number;
        unsoldActiveProducts: number;
        missingCostProducts: number;
    };
    abcAnalysis: {
        status: MetricAvailability;
        boundaryRule: string;
        totalRecognizedRevenue: number;
        groups: Array<{
            abcClass: 'A' | 'B' | 'C';
            productCount: number;
            revenue: number;
            revenueSharePercent: number;
        }>;
    };
    topSellers: ProductPerformanceRow[];
    slowMovers: ProductPerformanceRow[];
    unsoldProducts: ProductPerformanceRow[];
    lowMarginProducts: ProductPerformanceRow[];
    missingCostProducts: ProductPerformanceRow[];
    allProducts: ProductPerformanceRow[];
}

export type DaysOfCoverStatus =
    | 'CALCULATED'
    | 'OUT_OF_STOCK'
    | 'NO_CONSUMPTION_HISTORY'
    | 'ZERO_DEMAND'
    | 'INSUFFICIENT_DATA';

export interface PackagedInventoryItem {
    productId: string;
    productName: string;
    sku: string;
    isActive: boolean;
    unit: string;
    physicalQty: number;
    reservedQty: number;
    eligibleQty: number;
    availableQty: number | null;
    minThreshold: number;
    stockValid: boolean;
    status: 'OUT_OF_STOCK' | 'LOW_STOCK' | 'HEALTHY' | 'INTEGRITY_WARNING';
    nearExpiryQty: number;
    expiredQty: number;
    currentCostPrice: number;
    stockValue: number | null;
    consumedQtyInPeriod: number;
    avgDailyConsumption: number | null;
    daysOfCover: number | null;
    daysOfCoverStatus: DaysOfCoverStatus;
    slowMoving: boolean;
}

export interface PreparedBrewabilityItem {
    productId: string;
    productName: string;
    sku: string;
    isActive: boolean;
    hasActiveRecipe: boolean;
    maxServings: number | null;
    limitingIngredientId: string | null;
    limitingIngredientName: string | null;
    limitingIngredientUnit: string | null;
    limitingIngredientAvailable: number | null;
    limitingRequiredPerServing: number | null;
    status: 'UNAVAILABLE' | 'LOW_CAPACITY' | 'READY' | 'NO_RECIPE';
    soldQtyInPeriod: number;
}

export interface IngredientInventoryItem {
    ingredientId: string;
    ingredientName: string;
    sku: string;
    isActive: boolean;
    baseUnit: string;
    physicalQty: number;
    reservedQty: number;
    usableQty: number;
    availableQty: number | null;
    minThreshold: number;
    stockValid: boolean;
    status: 'OUT_OF_STOCK' | 'LOW_STOCK' | 'HEALTHY' | 'INTEGRITY_WARNING';
    nearExpiryQty: number;
    expiredQty: number;
    unknownExpiryLots: number;
    nonAvailableLots: number;
    costPerBaseUnit: number;
    stockValue: number;
    consumeQtyInPeriod: number;
    consumeCostInPeriod: number;
    wasteQtyInPeriod: number;
    wasteCostInPeriod: number;
    avgDailyConsumption: number | null;
    daysOfCover: number | null;
    daysOfCoverStatus: DaysOfCoverStatus;
    slowMoving: boolean;
}

export interface InventoryAnalyticsResponse {
    metadata: AnalyticsMetadata;
    snapshotAt: string;
    valuation: {
        packagedStockValue: number;
        ingredientStockValue: number;
        totalPhysicalStockValue: number;
        unvaluedPackagedProducts: number;
        note: string;
    };
    turnover: {
        status: MetricAvailability;
        value: number | null;
        cogsInPeriod: number;
        currentPhysicalStockValue: number;
        reason: string;
    };
    summary: {
        packaged: {
            total: number;
            active: number;
            lowStock: number;
            outOfStock: number;
            nearExpiry: number;
            integrityWarnings: number;
        };
        prepared: {
            total: number;
            active: number;
            ready: number;
            lowCapacity: number;
            unavailable: number;
            noRecipe: number;
        };
        ingredients: {
            total: number;
            active: number;
            lowStock: number;
            outOfStock: number;
            nearExpiry: number;
            expiredLotsPresent: number;
            integrityWarnings: number;
            totalConsumeCostInPeriod: number;
            totalWasteCostInPeriod: number;
        };
    };
    packagedItems: PackagedInventoryItem[];
    preparedItems: PreparedBrewabilityItem[];
    ingredientItems: IngredientInventoryItem[];
}

export interface TrendDailyPoint {
    date: string;
    hasTransactions: boolean;
    recognizedRevenue: number;
    grossProfit: number;
    soldQuantity: number;
    ma7Revenue: number | null;
    ma14Revenue: number | null;
    ma30Revenue: number | null;
    ma7Profit: number | null;
}

export interface ForecastItemSummary {
    itemType: 'INGREDIENT' | 'PRODUCT';
    itemId: string;
    name: string;
    sku: string;
    unit: string;
    availableStock: number | null;
    version: string;
    validationStatus: string;
    selectedWindowDays: number | null;
    dailyRate: number | null;
    referenceDailyRate: number | null;
    confidence: 'LOW' | 'MEDIUM';
    historyDays: number;
    observedDays30d: number;
    unknownDays30d: number;
    commonOrigins: number;
    anomalousDays: number;
    cutoffAt: string;
    candidates: Array<{
        windowDays: number;
        observedDays: number;
        unknownDays: number;
        observedQuantity: number;
        dailyRate: number | null;
        referenceDailyRate: number | null;
        mae: number | null;
        wape: number | null;
        bias: number | null;
        sampleCount: number;
    }>;
    recentSeries: Array<{
        day: string;
        actual: number | null;
        status: 'OBSERVED' | 'ZERO_OBSERVED' | 'UNKNOWN';
        ma7: number | null;
        forecastRate: number | null;
    }>;
}

export interface TrendAnalyticsResponse {
    metadata: AnalyticsMetadata;
    historySufficiency: {
        totalDaysInWindow: number;
        activeTransactionDays: number;
        zeroTransactionDays: number;
        canAssertStrongTrend: boolean;
        note: string;
    };
    dailyTrends: TrendDailyPoint[];
    ingredientConsumptionTrends: Array<{
        ingredientId: string;
        ingredientName: string;
        baseUnit: string;
        currentPeriodQty: number;
        previousPeriodQty: number;
        growthPercent: number | null;
        consumeCost: number;
        wasteQty: number;
        wasteCost: number;
    }>;
    forecasts: ForecastItemSummary[];
}

export interface AnomalyItem {
    id: string;
    category: 'DATA_QUALITY' | 'BUSINESS';
    code: string;
    severity: InsightSeverity;
    title: string;
    description: string;
    subject: string;
    currentValue: string;
    expectedOrThreshold: string;
    detectionRule: string;
    modulePath?: string;
}

export interface BusinessInsightItem {
    id: string;
    type: InsightCategory;
    title: string;
    description: string;
    severity: InsightSeverity;
    period: string;
    subject: string;
    currentValue: string;
    benchmarkValue: string;
    dataSource: string;
    formulaOrCondition: string;
    threshold: string;
    dataQuality: DataQualityLevel;
    limitation: string;
    recommendedCheck: string;
    modulePath?: string;
}

export interface InsightsAnalyticsResponse {
    metadata: AnalyticsMetadata;
    anomalies: AnomalyItem[];
    insights: BusinessInsightItem[];
    dataQualitySummary: {
        level: DataQualityLevel;
        dataAnomalyCount: number;
        businessAnomalyCount: number;
        warnings: string[];
        limitations: string[];
    };
}

export interface OverviewAnalyticsResponse {
    metadata: AnalyticsMetadata;
    kpis: {
        recognizedRevenue: PeriodComparisonMetric;
        cogs: PeriodComparisonMetric;
        grossProfit: PeriodComparisonMetric;
        grossMarginPercent: PeriodComparisonMetric;
        totalOrders: PeriodComparisonMetric;
        completedOrders: PeriodComparisonMetric;
        aov: PeriodComparisonMetric;
        soldQuantity: PeriodComparisonMetric;
    };
    financialBreakdown: {
        shippingRevenue: number;
        grossOrderValue: number;
        unpaidCompletedOrders: number;
        unpaidCompletedRevenue: number;
        orderCompletionRate: number | null;
        cancelledOrders: number;
        pendingOrders: number;
    };
    operationsSnapshot: {
        snapshotAt: string;
        activeProducts: number;
        totalProducts: number;
        packagedLowStock: number;
        packagedOutOfStock: number;
        ingredientLowStock: number;
        ingredientOutOfStock: number;
        preparedUnavailable: number;
        pendingPurchaseRequests: number;
    };
    dailyTrend: TrendDailyPoint[];
    revenueComposition: FinanceAnalyticsResponse['revenueComposition'];
    topProducts: ProductPerformanceRow[];
    recentOrders: Array<{
        id: string;
        orderCode: string;
        customerName: string;
        totalAmount: number;
        itemsRevenue: number;
        shippingFee: number;
        paymentStatus: string;
        status: string;
        createdAt: string;
    }>;
    highlightedInsights: BusinessInsightItem[];
}
