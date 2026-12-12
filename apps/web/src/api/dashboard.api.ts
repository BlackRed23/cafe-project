import { apiClient, unwrapApiData } from "./client";
import type {
  DashboardPeriodPreset,
  FinanceAnalyticsResponse,
  InsightsAnalyticsResponse,
  InventoryAnalyticsResponse,
  OverviewAnalyticsResponse,
  ProductAnalyticsResponse,
  ProductTypeFilter,
  StaffDashboardSummary,
  TrendAnalyticsResponse,
} from "../features/dashboard/dashboard.types";

export interface DailyProfitPoint {
  date: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
}

export interface ProductMarginStat {
  productId: string;
  productName: string;
  productSku: string;
  currentPrice: number;
  currentCostPrice: number;
  soldQty: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

export interface IngredientUsageStat {
  ingredientId: string;
  ingredientName: string;
  ingredientSku: string;
  baseUnit: string;
  costPerBaseUnit: number;
  consumeQty: number;
  consumeCost: number;
  wasteQty: number;
  wasteCost: number;
  currentQuantity: number;
  currentStockValue: number;
}

export interface AnalyticsQueryParams {
  period?: DashboardPeriodPreset;
  from?: string;
  to?: string;
  productType?: ProductTypeFilter;
}

interface DashboardSummary {
  products?: { total?: number; active?: number; inactive?: number };
  orders?: {
    total?: number;
    today?: number;
    pending?: number;
    completed?: number;
    cancelled?: number;
    totalRevenue?: number;
    shippingRevenue?: number;
    grossOrderValue?: number;
    totalCogs?: number;
    grossProfit?: number;
    grossMarginPercent?: number;
  };
  inventory?: { lowStockCount?: number; outOfStockCount?: number };
  purchaseRequests?: { pending?: number; pendingReceive?: number };
  [key: string]: unknown;
}

function buildAnalyticsParams(params?: AnalyticsQueryParams) {
  if (!params) return undefined;
  const out: Record<string, string> = {};
  if (params.period) out.period = params.period;
  if (params.period === "custom" && params.from && params.to) {
    out.from = params.from;
    out.to = params.to;
  }
  if (params.productType && params.productType !== "ALL") {
    out.productType = params.productType;
  }
  return out;
}

export const dashboardApi = {
  // Legacy methods (preserved, with accurate totalOrders mapping)
  getStats: async () => {
    const response = await apiClient.get("/dashboard/summary");
    const summary = unwrapApiData<DashboardSummary>(response.data);

    return {
      ...summary,
      totalProducts: summary?.products?.total ?? 0,
      totalOrders: summary?.orders?.total ?? 0,
      lowStockCount: summary?.inventory?.lowStockCount ?? 0,
      pendingPRsCount: summary?.purchaseRequests?.pending ?? 0,
      totalRevenue: summary?.orders?.totalRevenue ?? 0,
      totalCogs: summary?.orders?.totalCogs ?? 0,
      grossProfit: summary?.orders?.grossProfit ?? 0,
      grossMarginPercent: summary?.orders?.grossMarginPercent ?? 0,
    };
  },

  getStaffStats: async (signal?: AbortSignal): Promise<StaffDashboardSummary> => {
    const response = await apiClient.get("/dashboard/staff-summary", { signal });
    const summary = unwrapApiData<DashboardSummary>(response.data);

    return {
      todayOrders: summary?.orders?.today ?? 0,
      lowStockCount: summary?.inventory?.lowStockCount ?? 0,
      outOfStockCount: summary?.inventory?.outOfStockCount ?? 0,
      pendingReceivePRsCount: summary?.purchaseRequests?.pendingReceive ?? 0,
    };
  },

  getProfit: async (days = 30): Promise<DailyProfitPoint[]> => {
    const response = await apiClient.get("/dashboard/profit", { params: { days } });
    return unwrapApiData<DailyProfitPoint[]>(response.data) ?? [];
  },

  getProductMargins: async (days = 30): Promise<ProductMarginStat[]> => {
    const response = await apiClient.get("/dashboard/product-margins", {
      params: { days },
    });
    return unwrapApiData<ProductMarginStat[]>(response.data) ?? [];
  },

  getIngredientUsage: async (days = 30): Promise<IngredientUsageStat[]> => {
    const response = await apiClient.get("/dashboard/ingredient-usage", {
      params: { days },
    });
    return unwrapApiData<IngredientUsageStat[]>(response.data) ?? [];
  },

  // New Business Data Analytics methods (ADMIN only, strictly READ-ONLY)
  getAnalyticsOverview: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<OverviewAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/overview", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<OverviewAnalyticsResponse>(response.data);
  },

  getAnalyticsFinance: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<FinanceAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/finance", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<FinanceAnalyticsResponse>(response.data);
  },

  getAnalyticsProducts: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<ProductAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/products", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<ProductAnalyticsResponse>(response.data);
  },

  getAnalyticsInventory: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<InventoryAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/inventory", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<InventoryAnalyticsResponse>(response.data);
  },

  getAnalyticsTrends: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<TrendAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/trends", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<TrendAnalyticsResponse>(response.data);
  },

  getAnalyticsInsights: async (
    params: AnalyticsQueryParams,
    signal?: AbortSignal
  ): Promise<InsightsAnalyticsResponse> => {
    const response = await apiClient.get("/dashboard/analytics/insights", {
      params: buildAnalyticsParams(params),
      signal,
    });
    return unwrapApiData<InsightsAnalyticsResponse>(response.data);
  },
};
