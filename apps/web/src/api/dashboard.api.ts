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
// tiếp nhận từ backend
export interface AnalyticsQueryParams {
  period?: DashboardPeriodPreset;
  from?: string;
  to?: string;
  productType?: ProductTypeFilter;
}

interface StaffSummaryPayload {
  orders?: { today?: number };
  inventory?: { lowStockCount?: number; outOfStockCount?: number };
  purchaseRequests?: { pendingReceive?: number };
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
  getStaffStats: async (signal?: AbortSignal): Promise<StaffDashboardSummary> => {
    const response = await apiClient.get("/dashboard/staff-summary", { signal });
    const summary = unwrapApiData<StaffSummaryPayload>(response.data);

    return {
      todayOrders: summary?.orders?.today ?? 0,
      lowStockCount: summary?.inventory?.lowStockCount ?? 0,
      outOfStockCount: summary?.inventory?.outOfStockCount ?? 0,
      pendingReceivePRsCount: summary?.purchaseRequests?.pendingReceive ?? 0,
    };
  },

  // Business Data Analytics methods (ADMIN only, strictly READ-ONLY)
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
