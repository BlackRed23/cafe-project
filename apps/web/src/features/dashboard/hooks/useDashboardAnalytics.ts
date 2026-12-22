import { useCallback, useEffect, useRef, useState } from "react";
import { getErrorMessage } from "../../../api/client";
import { dashboardApi, type AnalyticsQueryParams } from "../../../api/dashboard.api";
import type {
  DashboardFilterState,
  DashboardTabKey,
  FinanceAnalyticsResponse,
  InsightsAnalyticsResponse,
  InventoryAnalyticsResponse,
  OverviewAnalyticsResponse,
  ProductAnalyticsResponse,
  StaffDashboardSummary,
  TrendAnalyticsResponse,
} from "../dashboard.types";

export type AnalyticsSectionKey =
  | "overview"
  | "finance"
  | "products"
  | "inventory"
  | "trends"
  | "insights";

export interface AsyncSectionState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  filterKey: string | null;
}

interface CacheEntry<T = unknown> {
  data: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 60;

// In-memory cache only (never persisted to localStorage/sessionStorage).
const analyticsCache = new Map<string, CacheEntry>();

export function getVnBusinessDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function getCached<T>(key: string): T | null {
  const entry = analyticsCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    analyticsCache.delete(key);
    return null;
  }
  return entry.data as T;
}

function setCached<T>(key: string, data: T): void {
  if (analyticsCache.has(key)) {
    analyticsCache.delete(key);
  }
  analyticsCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  while (analyticsCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = analyticsCache.keys().next().value;
    if (!oldestKey) break;
    analyticsCache.delete(oldestKey);
  }
}

function clearOtherScopesFromCache(activeScope: string): void {
  const prefix = `${activeScope}|`;
  for (const key of analyticsCache.keys()) {
    if (!key.startsWith(prefix)) {
      analyticsCache.delete(key);
    }
  }
}

const initialSection = <T,>(): AsyncSectionState<T> => ({
  data: null,
  loading: false,
  error: null,
  filterKey: null,
});

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; code?: string };
  return e.name === "CanceledError" || e.name === "AbortError" || e.code === "ERR_CANCELED";
}

function invalidCustomRange({ period, from, to }: DashboardFilterState) {
  if (period !== "custom") return false;
  if (!from || !to) return true;
  const duration = Date.parse(to) - Date.parse(from);
  return !Number.isFinite(duration) || duration < 0 || duration >= 365 * 86_400_000;
}

function makeSectionCacheKey(
  userScope: string,
  section: AnalyticsSectionKey,
  filters: DashboardFilterState
): string {
  const periodPart =
    filters.period === "custom"
      ? `custom:${filters.from}:${filters.to}`
      : `${filters.period}:${getVnBusinessDate()}`;
  return section === "products"
    ? `${userScope}|${section}|${periodPart}|${filters.productType}`
    : `${userScope}|${section}|${periodPart}`;
}

export function useStaffDashboard(enabled: boolean) {
  const [state, setState] = useState<AsyncSectionState<StaffDashboardSummary>>({
    data: null,
    loading: enabled,
    error: null,
    filterKey: null,
  });
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let active = true;

    const run = async () => {
      try {
        const data = await dashboardApi.getStaffStats(controller.signal);
        if (!active || controller.signal.aborted) return;
        setState({ data, loading: false, error: null, filterKey: "staff" });
      } catch (error) {
        if (!active || isAbortError(error)) return;
        setState({
          data: null,
          loading: false,
          error: getErrorMessage(error) || "Không thể tải dữ liệu vận hành cho nhân viên.",
          filterKey: null,
        });
      }
    };

    void run();
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, retryCount]);

  const retry = useCallback(() => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    setRetryCount((c) => c + 1);
  }, []);

  return {
    ...state,
    retry,
  };
}

export function useDashboardAnalytics(
  activeTab: DashboardTabKey,
  filters: DashboardFilterState,
  enabled: boolean,
  userScope: string
) {
  const [overview, setOverview] =
    useState<AsyncSectionState<OverviewAnalyticsResponse>>(initialSection);
  const [finance, setFinance] =
    useState<AsyncSectionState<FinanceAnalyticsResponse>>(initialSection);
  const [products, setProducts] =
    useState<AsyncSectionState<ProductAnalyticsResponse>>(initialSection);
  const [inventory, setInventory] =
    useState<AsyncSectionState<InventoryAnalyticsResponse>>(initialSection);
  const [trends, setTrends] =
    useState<AsyncSectionState<TrendAnalyticsResponse>>(initialSection);
  const [insights, setInsights] =
    useState<AsyncSectionState<InsightsAnalyticsResponse>>(initialSection);

  // Per-section abort controllers, in-flight keys, and generation tokens to prevent race conditions.
  const controllersRef = useRef<Partial<Record<AnalyticsSectionKey, AbortController>>>({});
  const inFlightKeyRef = useRef<Partial<Record<AnalyticsSectionKey, string>>>({});
  const reqIdRef = useRef<Record<AnalyticsSectionKey, number>>({
    overview: 0,
    finance: 0,
    products: 0,
    inventory: 0,
    trends: 0,
    insights: 0,
  });

  // Track whether optional lazy sections have been requested by the user in this session.
  const requestedLazyRef = useRef<{ trends: boolean; insights: boolean }>({
    trends: false,
    insights: false,
  });

  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const customIncomplete = invalidCustomRange(filters);

  // Isolate cache per user/role and clear state on logout/user change.
  useEffect(() => {
    if (!enabled) {
      analyticsCache.clear();
      return;
    }
    clearOtherScopesFromCache(userScope);
  }, [enabled, userScope]);

  // Cancel stale requests even when the next period is served from cache.
  useEffect(() => {
    const controllers = controllersRef.current;
    const inFlight = inFlightKeyRef.current;
    return () => {
      (Object.keys(controllers) as AnalyticsSectionKey[]).forEach((section) => {
        controllers[section]?.abort();
        delete controllers[section];
        delete inFlight[section];
      });
    };
  }, [enabled, userScope, filters.period, filters.from, filters.to]);

  const fetchSection = useCallback(
    async <T,>(
      section: AnalyticsSectionKey,
      setter: React.Dispatch<React.SetStateAction<AsyncSectionState<T>>>,
      fetcher: (params: AnalyticsQueryParams, signal: AbortSignal) => Promise<T>,
      errorFallback: string,
      options?: { force?: boolean; currentFilters?: DashboardFilterState }
    ) => {
      if (!enabled) return;
      const activeFilters = options?.currentFilters ?? filtersRef.current;
      if (invalidCustomRange(activeFilters)) return;

      const cacheKey = makeSectionCacheKey(userScope, section, activeFilters);
      const force = Boolean(options?.force);

      if (!force) {
        const cached = getCached<T>(cacheKey);
        if (cached !== null) {
          if (inFlightKeyRef.current[section] !== cacheKey) {
            controllersRef.current[section]?.abort();
            delete controllersRef.current[section];
            delete inFlightKeyRef.current[section];
          }
          setter((prev) =>
            prev.filterKey === cacheKey && prev.data === cached && !prev.loading && !prev.error
              ? prev
              : { data: cached, loading: false, error: null, filterKey: cacheKey }
          );
          return;
        }
        // Deduplicate concurrent identical requests.
        if (inFlightKeyRef.current[section] === cacheKey) {
          return;
        }
      }

      // Abort previous request for this section only.
      controllersRef.current[section]?.abort();
      const controller = new AbortController();
      controllersRef.current[section] = controller;
      inFlightKeyRef.current[section] = cacheKey;

      const reqId = (reqIdRef.current[section] += 1);

      // Clear stale data when filterKey changes so old period data is never shown under new period.
      setter((prev) => ({
        data: prev.filterKey === cacheKey ? prev.data : null,
        loading: true,
        error: null,
        filterKey: prev.filterKey === cacheKey ? prev.filterKey : null,
      }));

      const queryParams: AnalyticsQueryParams = {
        period: activeFilters.period,
        from: activeFilters.from,
        to: activeFilters.to,
        productType: section === "products" ? activeFilters.productType : undefined,
      };

      try {
        const data = await fetcher(queryParams, controller.signal);
        if (controller.signal.aborted || reqIdRef.current[section] !== reqId) {
          return;
        }
        delete inFlightKeyRef.current[section];
        delete controllersRef.current[section];
        setCached(cacheKey, data);
        setter({ data, loading: false, error: null, filterKey: cacheKey });
      } catch (error) {
        if (
          controller.signal.aborted ||
          reqIdRef.current[section] !== reqId ||
          isAbortError(error)
        ) {
          return;
        }
        delete inFlightKeyRef.current[section];
        delete controllersRef.current[section];
        setter((prev) => ({
          data: prev.filterKey === cacheKey ? prev.data : null,
          loading: false,
          error: getErrorMessage(error) || errorFallback,
          filterKey: prev.filterKey === cacheKey ? prev.filterKey : null,
        }));
      }
    },
    [enabled, userScope]
  );

  const loadOverview = useCallback(
    (force = false) =>
      fetchSection(
        "overview",
        setOverview,
        dashboardApi.getAnalyticsOverview,
        "Không thể tải dữ liệu tổng quan kinh doanh.",
        { force }
      ),
    [fetchSection]
  );

  const loadFinance = useCallback(
    (force = false) =>
      fetchSection(
        "finance",
        setFinance,
        dashboardApi.getAnalyticsFinance,
        "Không thể tải thống kê tài chính.",
        { force }
      ),
    [fetchSection]
  );

  const loadProducts = useCallback(
    (force = false) =>
      fetchSection(
        "products",
        setProducts,
        dashboardApi.getAnalyticsProducts,
        "Không thể tải phân tích sản phẩm.",
        { force }
      ),
    [fetchSection]
  );

  const loadInventory = useCallback(
    (force = false) =>
      fetchSection(
        "inventory",
        setInventory,
        dashboardApi.getAnalyticsInventory,
        "Không thể tải phân tích tồn kho.",
        { force }
      ),
    [fetchSection]
  );

  const loadTrends = useCallback(
    (force = false) => {
      requestedLazyRef.current.trends = true;
      return fetchSection(
        "trends",
        setTrends,
        dashboardApi.getAnalyticsTrends,
        "Không thể tải dữ liệu xu hướng và dự báo.",
        { force }
      );
    },
    [fetchSection]
  );

  const loadInsights = useCallback(
    (force = false) => {
      requestedLazyRef.current.insights = true;
      return fetchSection(
        "insights",
        setInsights,
        dashboardApi.getAnalyticsInsights,
        "Không thể tải nhận định kinh doanh.",
        { force }
      );
    },
    [fetchSection]
  );

  // Sync period-scoped sections when activeTab or period changes (never triggered by productType).
  useEffect(() => {
    if (!enabled || customIncomplete) return;

    const currentPeriodFilters: DashboardFilterState = {
      period: filters.period,
      from: filters.from,
      to: filters.to,
      productType: filtersRef.current.productType,
    };

    const syncCacheOrClear = <T,>(
      section: AnalyticsSectionKey,
      setter: React.Dispatch<React.SetStateAction<AsyncSectionState<T>>>
    ) => {
      const key = makeSectionCacheKey(userScope, section, currentPeriodFilters);
      const cached = getCached<T>(key);
      if (cached !== null) {
        setter((prev) =>
          prev.filterKey === key && prev.data === cached && !prev.loading && !prev.error
            ? prev
            : { data: cached, loading: false, error: null, filterKey: key }
        );
      } else {
        setter((prev) => (prev.filterKey && prev.filterKey !== key ? initialSection<T>() : prev));
      }
    };

    if (activeTab === "overview") {
      void fetchSection(
        "overview",
        setOverview,
        dashboardApi.getAnalyticsOverview,
        "Không thể tải dữ liệu tổng quan kinh doanh.",
        { currentFilters: currentPeriodFilters }
      );
    } else if (activeTab === "business") {
      void fetchSection(
        "finance",
        setFinance,
        dashboardApi.getAnalyticsFinance,
        "Không thể tải thống kê tài chính.",
        { currentFilters: currentPeriodFilters }
      );
      if (requestedLazyRef.current.trends) {
        void fetchSection(
          "trends",
          setTrends,
          dashboardApi.getAnalyticsTrends,
          "Không thể tải dữ liệu xu hướng và dự báo.",
          { currentFilters: currentPeriodFilters }
        );
      } else {
        syncCacheOrClear("trends", setTrends);
      }
      if (requestedLazyRef.current.insights) {
        void fetchSection(
          "insights",
          setInsights,
          dashboardApi.getAnalyticsInsights,
          "Không thể tải nhận định kinh doanh.",
          { currentFilters: currentPeriodFilters }
        );
      } else {
        syncCacheOrClear("insights", setInsights);
      }
    } else if (activeTab === "inventory") {
      void fetchSection(
        "inventory",
        setInventory,
        dashboardApi.getAnalyticsInventory,
        "Không thể tải phân tích tồn kho.",
        { currentFilters: currentPeriodFilters }
      );
      void fetchSection(
        "trends",
        setTrends,
        dashboardApi.getAnalyticsTrends,
        "Không thể tải dữ liệu xu hướng và dự báo.",
        { currentFilters: currentPeriodFilters }
      );
      if (requestedLazyRef.current.insights) {
        void fetchSection(
          "insights",
          setInsights,
          dashboardApi.getAnalyticsInsights,
          "Không thể tải nhận định kinh doanh.",
          { currentFilters: currentPeriodFilters }
        );
      } else {
        syncCacheOrClear("insights", setInsights);
      }
    }
  }, [
    enabled,
    activeTab,
    filters.period,
    filters.from,
    filters.to,
    customIncomplete,
    userScope,
    fetchSection,
  ]);

  // Products section is the ONLY endpoint that depends on filters.productType.
  useEffect(() => {
    if (!enabled || customIncomplete || activeTab !== "business") return;
    void fetchSection(
      "products",
      setProducts,
      dashboardApi.getAnalyticsProducts,
      "Không thể tải phân tích sản phẩm.",
      { currentFilters: filters }
    );
  }, [
    enabled,
    activeTab,
    filters,
    customIncomplete,
    fetchSection,
  ]);

  const retrySection = useCallback(
    (section: AnalyticsSectionKey) => {
      switch (section) {
        case "overview":
          void loadOverview(true);
          break;
        case "finance":
          void loadFinance(true);
          break;
        case "products":
          void loadProducts(true);
          break;
        case "inventory":
          void loadInventory(true);
          break;
        case "trends":
          void loadTrends(true);
          break;
        case "insights":
          void loadInsights(true);
          break;
      }
    },
    [loadOverview, loadFinance, loadProducts, loadInventory, loadTrends, loadInsights]
  );

  const refreshCurrentTab = useCallback(() => {
    if (customIncomplete) return;
    analyticsCache.clear();
    if (activeTab === "overview") {
      void loadOverview(true);
    } else if (activeTab === "business") {
      void loadFinance(true);
      void loadProducts(true);
      if (requestedLazyRef.current.trends) void loadTrends(true);
      if (requestedLazyRef.current.insights) void loadInsights(true);
    } else if (activeTab === "inventory") {
      void loadInventory(true);
      void loadTrends(true);
      if (requestedLazyRef.current.insights) void loadInsights(true);
    }
  }, [
    customIncomplete,
    activeTab,
    loadOverview,
    loadFinance,
    loadProducts,
    loadInventory,
    loadTrends,
    loadInsights,
  ]);

  const ensureTrends = useCallback(() => {
    void loadTrends(false);
  }, [loadTrends]);

  const ensureInsights = useCallback(() => {
    void loadInsights(false);
  }, [loadInsights]);

  return {
    overview,
    finance,
    products,
    inventory,
    trends,
    insights,
    customIncomplete,
    refreshCurrentTab,
    retrySection,
    ensureTrends,
    ensureInsights,
  };
}
