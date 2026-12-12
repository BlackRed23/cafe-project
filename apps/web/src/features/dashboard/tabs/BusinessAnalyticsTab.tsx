import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Filter,
  Info,
  ShieldAlert,
} from "lucide-react";
import { formatCurrency } from "../../../utils/formatCurrency";
import type {
  FinanceAnalyticsResponse,
  InsightsAnalyticsResponse,
  ProductAnalyticsResponse,
  ProductPerformanceRow,
  ProductTypeFilter,
  TrendAnalyticsResponse,
} from "../dashboard.types";
import type { AnalyticsSectionKey, AsyncSectionState } from "../hooks/useDashboardAnalytics";
import { BusinessInsights } from "../components/BusinessInsights";
import {
  DashboardErrorBanner,
  DashboardKpiCards,
  DashboardSectionSkeleton,
  type KpiCardItem,
} from "../components/DashboardKpiCards";
import { ProductAbcChart } from "../components/ProductAbcChart";
import {
  DailyFinanceGroupedBarChart,
  RevenueCompositionDonut,
  RevenueTrendChart,
} from "../components/RevenueTrendChart";

interface BusinessAnalyticsTabProps {
  finance: AsyncSectionState<FinanceAnalyticsResponse>;
  products: AsyncSectionState<ProductAnalyticsResponse>;
  trends: AsyncSectionState<TrendAnalyticsResponse>;
  insights: AsyncSectionState<InsightsAnalyticsResponse>;
  productType: ProductTypeFilter;
  onProductTypeChange: (next: ProductTypeFilter) => void;
  onLoadTrends: () => void;
  onLoadInsights: () => void;
  onRetrySection: (section: AnalyticsSectionKey) => void;
}

const PRODUCT_TYPES: Array<{ key: ProductTypeFilter; label: string }> = [
  { key: "ALL", label: "Tất cả" },
  { key: "PREPARED", label: "Pha chế" },
  { key: "PACKAGED", label: "Đóng gói" },
];

type ProductQuickFilter = "ALL" | "TOP" | "SLOW" | "UNSOLD" | "MISSING_COST";

const TAG_MAP: Record<
  ProductPerformanceRow["performanceTag"],
  { label: string; tone: "ok" | "warn" | "danger" | "neutral" | "info" }
> = {
  TOP_SELLER: { label: "Bán chạy (A)", tone: "ok" },
  HIGH_PROFIT: { label: "Lãi cao", tone: "ok" },
  LOW_MARGIN: { label: "Biên thấp", tone: "danger" },
  SLOW_MOVER: { label: "Bán chậm", tone: "warn" },
  UNSOLD: { label: "Chưa bán", tone: "neutral" },
  MISSING_COST: { label: "Thiếu giá vốn", tone: "danger" },
  NORMAL: { label: "Ổn định", tone: "info" },
};

const INITIAL_PRODUCT_ROWS = 10;

export const BusinessAnalyticsTab: React.FC<BusinessAnalyticsTabProps> = ({
  finance,
  products,
  trends,
  insights,
  productType,
  onProductTypeChange,
  onLoadTrends,
  onLoadInsights,
  onRetrySection,
}) => {
  const [showFinanceDetail, setShowFinanceDetail] = useState(false);
  const [showTrendPanel, setShowTrendPanel] = useState(false);
  const [showInsightsPanel, setShowInsightsPanel] = useState(false);
  const [quickFilter, setQuickFilter] = useState<ProductQuickFilter>("ALL");
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_PRODUCT_ROWS);

  const filteredProducts = useMemo(() => {
    const all = products.data?.allProducts ?? [];
    if (quickFilter === "TOP") {
      return all.filter((p) => p.performanceTag === "TOP_SELLER" || p.abcClass === "A");
    }
    if (quickFilter === "SLOW") {
      return all.filter((p) => p.performanceTag === "SLOW_MOVER");
    }
    if (quickFilter === "UNSOLD") {
      return all.filter((p) => p.performanceTag === "UNSOLD");
    }
    if (quickFilter === "MISSING_COST") {
      return all.filter((p) => p.hasMissingCostSnapshot || p.hasUnconfirmedZeroCost);
    }
    return all;
  }, [products.data, quickFilter]);

  const businessInsights = useMemo(
    () =>
      (insights.data?.insights ?? []).filter(
        (i) => i.type !== "INVENTORY"
      ),
    [insights.data]
  );

  const businessAnomalies = useMemo(
    () =>
      (insights.data?.anomalies ?? []).filter(
        (a) => !a.code.toUpperCase().includes("STOCK") && !a.code.toUpperCase().includes("INVENTORY")
      ),
    [insights.data]
  );

  const handleToggleTrends = () => {
    const next = !showTrendPanel;
    setShowTrendPanel(next);
    if (next && !trends.data && !trends.loading) {
      onLoadTrends();
    }
  };

  const handleToggleInsights = () => {
    const next = !showInsightsPanel;
    setShowInsightsPanel(next);
    if (next && !insights.data && !insights.loading) {
      onLoadInsights();
    }
  };

  const financeSummary = finance.data?.summary;
  const financeComparison = finance.data?.comparison;

  const financialKpis: KpiCardItem[] = financeSummary && financeComparison
    ? [
        {
          id: "biz-rev",
          label: "Doanh thu sản phẩm",
          value: formatCurrency(financeSummary.recognizedRevenue),
          comparison: financeComparison.recognizedRevenue,
        },
        {
          id: "biz-cogs",
          label: "Giá vốn (COGS)",
          value: formatCurrency(financeSummary.cogs),
          comparison: financeComparison.cogs,
          invertTrendColor: true,
        },
        {
          id: "biz-gp",
          label: "Lợi nhuận gộp",
          value: formatCurrency(financeSummary.grossProfit),
          comparison: financeComparison.grossProfit,
        },
        {
          id: "biz-margin",
          label: "Biên lợi nhuận",
          value:
            financeSummary.grossMarginPercent !== null
              ? `${financeSummary.grossMarginPercent.toFixed(1)}%`
              : "Chưa khả dụng",
          comparison: financeComparison.grossMarginPercent,
          comparisonUnit: "pp",
        },
        {
          id: "biz-orders",
          label: "Đơn hoàn tất",
          value: `${financeSummary.completedOrders}`,
          comparison: financeComparison.completedOrders,
        },
        {
          id: "biz-aov",
          label: "Giá trị đơn TB (AOV)",
          value:
            financeSummary.aov !== null
              ? formatCurrency(financeSummary.aov)
              : "Chưa khả dụng",
          comparison: financeComparison.aov,
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      {/* SECTION 1: FINANCIAL PERFORMANCE (Global store scope) */}
      {finance.loading && !finance.data ? (
        <DashboardSectionSkeleton label="Đang tải hiệu quả tài chính..." cards={6} />
      ) : finance.error ? (
        <DashboardErrorBanner
          message={finance.error}
          onRetry={() => onRetrySection("finance")}
        />
      ) : finance.data && financeSummary ? (
        <>
          {finance.data.costQualityAlerts.length > 0 && (
            <div className="flex flex-col gap-2">
              {finance.data.costQualityAlerts.map((alert) => (
                <div
                  key={alert.code}
                  className="dash-banner"
                  data-tone={alert.severity === "CRITICAL" ? "danger" : "warn"}
                >
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <p className="text-xs font-bold">{alert.message}</p>
                </div>
              ))}
            </div>
          )}

          <DashboardKpiCards items={financialKpis} />

          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <DailyFinanceGroupedBarChart
                data={finance.data.dailySeries}
                title="Hiệu quả tài chính: Doanh thu, Giá vốn & Lợi nhuận gộp"
              />
            </div>
            <RevenueCompositionDonut
              items={finance.data.revenueComposition}
              title="Cơ cấu doanh thu theo loại sản phẩm"
            />
          </div>

          {/* Collapsible Supplementary Financial Details & Daily Ledger */}
          <section className="dash-card flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <h3 className="dash-heading text-base">Chi tiết tài chính & sổ cái theo ngày</h3>
                <span className="dash-badge" data-tone="neutral">
                  Phí ship: {formatCurrency(financeSummary.shippingRevenue)}
                </span>
                <span className="dash-badge" data-tone="neutral">
                  Tổng GT đơn: {formatCurrency(financeSummary.grossOrderValue)}
                </span>
                {financeSummary.unpaidCompletedOrders > 0 && (
                  <span className="dash-badge" data-tone="warn">
                    Chưa thanh toán: {financeSummary.unpaidCompletedOrders} đơn (
                    {formatCurrency(financeSummary.unpaidCompletedRevenue)})
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowFinanceDetail((v) => !v)}
                className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                {showFinanceDetail ? (
                  <>
                    Thu gọn <ChevronUp size={14} />
                  </>
                ) : (
                  <>
                    Xem chi tiết ({finance.data.dailySeries.length} ngày) <ChevronDown size={14} />
                  </>
                )}
              </button>
            </div>

            {showFinanceDetail && (
              <div className="flex flex-col gap-3 pt-2 border-t border-[var(--admin-line)]">
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                  <div className="dash-card-soft">
                    <span className="text-[var(--admin-muted)]">Phí vận chuyển (tách riêng)</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.shippingRevenue)}
                    </p>
                  </div>
                  <div className="dash-card-soft">
                    <span className="text-[var(--admin-muted)]">Tổng giá trị đơn hàng</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.grossOrderValue)}
                    </p>
                  </div>
                  <div className="dash-card-soft">
                    <span className="text-[var(--admin-muted)]">Chi phí hao hụt (WASTE)</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.wasteCost)}
                    </p>
                  </div>
                  <div className="dash-card-soft">
                    <span className="text-[var(--admin-muted)]">Đơn đã / chưa thanh toán</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {financeSummary.paidCompletedOrders} PAID · {financeSummary.unpaidCompletedOrders} chưa PAID
                    </p>
                  </div>
                </div>

                <div className="dash-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th className="text-left">Ngày (VN)</th>
                        <th className="text-right">Đơn hoàn tất</th>
                        <th className="text-right">SL bán</th>
                        <th className="text-right">Doanh thu SP</th>
                        <th className="text-right">Phí ship</th>
                        <th className="text-right">Giá vốn</th>
                        <th className="text-right">Lãi gộp</th>
                        <th className="text-right">Biên lãi</th>
                        <th className="text-right">Hao hụt</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...finance.data.dailySeries].reverse().map((row) => (
                        <tr
                          key={row.date}
                          className={!row.hasTransactions ? "opacity-60" : undefined}
                        >
                          <td className="font-semibold">{row.date}</td>
                          <td className="text-right">{row.orderCount}</td>
                          <td className="text-right">{row.soldQuantity}</td>
                          <td className="text-right font-semibold">
                            {formatCurrency(row.recognizedRevenue)}
                          </td>
                          <td className="text-right text-[var(--admin-muted)]">
                            {formatCurrency(row.shippingRevenue)}
                          </td>
                          <td className="text-right text-[var(--dash-cogs)]">
                            {formatCurrency(row.cogs)}
                          </td>
                          <td className="text-right font-bold text-[var(--dash-profit)]">
                            {formatCurrency(row.grossProfit)}
                          </td>
                          <td className="text-right">
                            {row.grossMarginPercent !== null
                              ? `${row.grossMarginPercent.toFixed(1)}%`
                              : "—"}
                          </td>
                          <td className="text-right text-[var(--admin-muted)]">
                            {row.wasteCost > 0 ? formatCurrency(row.wasteCost) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* SECTION 2: MOVING AVERAGE & TREND ANALYSIS (Lazy-loaded on expand) */}
      <section className="dash-card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="dash-heading text-base">
              Xu hướng doanh thu & Moving Average (MA7 / MA14 / MA30)
            </h3>
            {trends.data && (
              <span
                className="dash-badge"
                data-tone={trends.data.historySufficiency.canAssertStrongTrend ? "ok" : "warn"}
              >
                {trends.data.historySufficiency.activeTransactionDays}/
                {trends.data.historySufficiency.totalDaysInWindow} ngày có đơn
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleToggleTrends}
            className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            {showTrendPanel ? (
              <>
                Thu gọn <ChevronUp size={14} />
              </>
            ) : (
              <>
                Mở phân tích MA <ChevronDown size={14} />
              </>
            )}
          </button>
        </div>

        {showTrendPanel && (
          <div className="flex flex-col gap-3 pt-2 border-t border-[var(--admin-line)]">
            {trends.loading && !trends.data && (
              <div className="dash-skeleton h-52" />
            )}
            {trends.error && (
              <DashboardErrorBanner
                message={trends.error}
                onRetry={() => onRetrySection("trends")}
              />
            )}
            {trends.data && (
              <>
                <div
                  className="dash-banner"
                  data-tone={
                    trends.data.historySufficiency.canAssertStrongTrend ? "info" : "warn"
                  }
                >
                  <Info size={15} className="mt-0.5 shrink-0" />
                  <p className="text-xs">{trends.data.historySufficiency.note}</p>
                </div>
                <RevenueTrendChart
                  data={trends.data.dailyTrends}
                  title="Đường xu hướng doanh thu & trung bình động (MA7 / MA14 / MA30)"
                  showMovingAverages
                />
              </>
            )}
          </div>
        )}
      </section>

      {/* SECTION 3: PRODUCT ANALYSIS & ABC (Local productType filter only affects this area) */}
      <section className="flex flex-col gap-4">
        <div className="dash-card flex flex-wrap items-center justify-between gap-3 py-3">
          <div>
            <h2 className="dash-heading text-lg">Phân tích sản phẩm & ABC</h2>
            {products.data && (
              <p className="text-xs text-[var(--admin-muted)]">
                Đang bán: {products.data.catalogSummary.activeProducts}/
                {products.data.catalogSummary.totalProducts} · Có bán:{" "}
                {products.data.catalogSummary.productsWithSales} · Chưa bán:{" "}
                {products.data.catalogSummary.unsoldActiveProducts}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--admin-muted)]">
              <Filter size={13} /> Loại sản phẩm:
            </span>
            <div className="dash-pill-group" role="group" aria-label="Lọc loại sản phẩm cục bộ">
              {PRODUCT_TYPES.map((pt) => (
                <button
                  key={pt.key}
                  type="button"
                  className="dash-pill"
                  data-active={productType === pt.key}
                  onClick={() => {
                    onProductTypeChange(pt.key);
                    setVisibleCount(INITIAL_PRODUCT_ROWS);
                  }}
                >
                  {pt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {products.loading && !products.data ? (
          <DashboardSectionSkeleton label="Đang tải phân tích sản phẩm & ABC..." cards={4} />
        ) : products.error ? (
          <DashboardErrorBanner
            message={products.error}
            onRetry={() => onRetrySection("products")}
          />
        ) : products.data ? (
          <>
            {products.data.missingCostProducts.length > 0 && (
              <div className="dash-banner" data-tone="warn">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <p className="text-xs">
                  <strong>
                    {products.data.missingCostProducts.length} sản phẩm chưa xác nhận giá vốn lịch sử:
                  </strong>{" "}
                  {products.data.missingCostProducts.map((p) => p.productName).join(", ")}.
                </p>
              </div>
            )}

            <ProductAbcChart
              abcAnalysis={products.data.abcAnalysis}
              products={products.data.allProducts}
            />

            {/* Unified Product Performance Table */}
            <section className="dash-card flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="dash-heading text-base">
                  Hiệu quả sản phẩm ({filteredProducts.length})
                </h3>
                <div className="dash-pill-group" role="group" aria-label="Lọc nhanh sản phẩm">
                  {(
                    [
                      { key: "ALL", label: `Tất cả (${products.data.allProducts.length})` },
                      { key: "TOP", label: `Bán chạy (${products.data.topSellers.length})` },
                      { key: "SLOW", label: `Bán chậm (${products.data.slowMovers.length})` },
                      { key: "UNSOLD", label: `Chưa bán (${products.data.unsoldProducts.length})` },
                      {
                        key: "MISSING_COST",
                        label: `Thiếu giá vốn (${products.data.missingCostProducts.length})`,
                      },
                    ] as Array<{ key: ProductQuickFilter; label: string }>
                  ).map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      className="dash-pill"
                      data-active={quickFilter === chip.key}
                      onClick={() => {
                        setQuickFilter(chip.key);
                        setVisibleCount(INITIAL_PRODUCT_ROWS);
                      }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--admin-muted)]">
                  Không có sản phẩm nào phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                <>
                  <div className="dash-table-wrap">
                    <table className="dash-table">
                      <thead>
                        <tr>
                          <th className="text-left">Sản phẩm</th>
                          <th className="text-left">Loại sản phẩm</th>
                          <th className="text-right">SL bán</th>
                          <th className="text-right">Doanh thu</th>
                          <th className="text-right">Giá vốn lịch sử</th>
                          <th className="text-right">Lợi nhuận gộp</th>
                          <th className="text-right">Biên lợi nhuận</th>
                          <th className="text-right">Chi tiết</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredProducts.slice(0, visibleCount).map((p) => {
                          const tag = TAG_MAP[p.performanceTag];
                          const isOpen = expandedProductId === p.productId;
                          return (
                            <React.Fragment key={p.productId}>
                              <tr>
                                <td>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Link
                                      to={`/admin/products/${p.productId}/edit`}
                                      className="font-bold hover:underline"
                                    >
                                      {p.productName}
                                    </Link>
                                    <span className="dash-badge" data-tone={tag.tone}>
                                      {tag.label}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-[var(--admin-muted)]">
                                    {p.productSku}
                                    {!p.isActive ? " · Ngừng bán" : ""}
                                  </div>
                                </td>
                                <td className="text-xs">
                                  {p.productType === "PACKAGED"
                                    ? "Đóng gói"
                                    : p.productType === "PREPARED"
                                      ? "Pha chế"
                                      : "Chưa phân loại"}
                                </td>
                                <td className="text-right font-semibold">{p.soldQty}</td>
                                <td className="text-right font-semibold">
                                  {formatCurrency(p.recognizedRevenue)}
                                </td>
                                <td className="text-right text-[var(--dash-cogs)]">
                                  {formatCurrency(p.historicalCogs)}
                                </td>
                                <td className="text-right font-bold text-[var(--dash-profit)]">
                                  {formatCurrency(p.grossProfit)}
                                </td>
                                <td className="text-right">
                                  {p.marginPercent !== null
                                    ? `${p.marginPercent.toFixed(1)}%`
                                    : "—"}
                                </td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedProductId(isOpen ? null : p.productId)
                                    }
                                    className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-0.5 cursor-pointer"
                                    aria-expanded={isOpen}
                                  >
                                    {isOpen ? (
                                      <ChevronUp size={14} />
                                    ) : (
                                      <ChevronDown size={14} />
                                    )}
                                  </button>
                                </td>
                              </tr>
                              {isOpen && (
                                <tr className="bg-[var(--admin-paper)]">
                                  <td colSpan={8} className="text-xs">
                                    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6 py-1">
                                      <div>
                                        <span className="text-[var(--admin-muted)]">Nhóm ABC: </span>
                                        <strong>
                                          {p.abcClass === "UNCLASSIFIED" ? "—" : p.abcClass}
                                        </strong>
                                      </div>
                                      <div>
                                        <span className="text-[var(--admin-muted)]">Tỷ trọng DT: </span>
                                        <strong>
                                          {p.revenueSharePercent > 0
                                            ? `${p.revenueSharePercent.toFixed(1)}%`
                                            : "—"}
                                        </strong>
                                      </div>
                                      <div>
                                        <span className="text-[var(--admin-muted)]">Tích lũy: </span>
                                        <strong>
                                          {p.cumulativeRevenueSharePercent > 0
                                            ? `${p.cumulativeRevenueSharePercent.toFixed(1)}%`
                                            : "—"}
                                        </strong>
                                      </div>
                                      <div>
                                        <span className="text-[var(--admin-muted)]">Giá bán HT: </span>
                                        <strong>{formatCurrency(p.currentPrice)}</strong>
                                      </div>
                                      <div>
                                        <span className="text-[var(--admin-muted)]">Giá vốn HT: </span>
                                        <strong>{formatCurrency(p.currentCostPrice)}</strong>
                                      </div>
                                      <div>
                                        <span className="text-[var(--admin-muted)]">So kỳ trước: </span>
                                        <strong>
                                          {p.qtyGrowthPercent !== null
                                            ? `${p.qtyGrowthPercent > 0 ? "+" : ""}${p.qtyGrowthPercent.toFixed(1)}%`
                                            : `Kỳ trước: ${p.previousSoldQty}`}
                                        </strong>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {filteredProducts.length > INITIAL_PRODUCT_ROWS && (
                    <div className="flex justify-center gap-3 pt-1">
                      {visibleCount < filteredProducts.length ? (
                        <button
                          type="button"
                          onClick={() => setVisibleCount((c) => c + 15)}
                          className="text-xs font-semibold text-[var(--admin-primary)] hover:underline cursor-pointer"
                        >
                          Xem thêm ({filteredProducts.length - visibleCount} sản phẩm còn lại)
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setVisibleCount(INITIAL_PRODUCT_ROWS)}
                          className="text-xs font-semibold text-[var(--admin-muted)] hover:underline cursor-pointer"
                        >
                          Thu gọn danh sách
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        ) : null}
      </section>

      {/* SECTION 4: BUSINESS INSIGHTS & ANOMALIES (Lazy-loaded on expand) */}
      <section className="dash-card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="dash-heading text-base">
              Nhận định kinh doanh & chất lượng dữ liệu
            </h3>
            {insights.data && (
              <span className="dash-badge" data-tone="neutral">
                {businessInsights.length} nhận định
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleToggleInsights}
            className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            {showInsightsPanel ? (
              <>
                Thu gọn <ChevronUp size={14} />
              </>
            ) : (
              <>
                Xem nhận định & bằng chứng <ChevronDown size={14} />
              </>
            )}
          </button>
        </div>

        {showInsightsPanel && (
          <div className="flex flex-col gap-3 pt-2 border-t border-[var(--admin-line)]">
            {insights.loading && !insights.data && <div className="dash-skeleton h-32" />}
            {insights.error && (
              <DashboardErrorBanner
                message={insights.error}
                onRetry={() => onRetrySection("insights")}
              />
            )}
            {insights.data && (
              <>
                {businessAnomalies.length > 0 && (
                  <div className="grid gap-2.5 md:grid-cols-2">
                    {businessAnomalies.map((an) => (
                      <div key={an.id} className="dash-card-soft flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {an.severity === "CRITICAL" ? (
                            <ShieldAlert size={14} className="text-[var(--dash-danger-ink)]" />
                          ) : (
                            <AlertTriangle size={14} className="text-[var(--dash-warn-ink)]" />
                          )}
                          <span
                            className="dash-badge"
                            data-tone={an.category === "DATA_QUALITY" ? "danger" : "warn"}
                          >
                            {an.category === "DATA_QUALITY"
                              ? "Chất lượng dữ liệu"
                              : "Bất thường kinh doanh"}
                          </span>
                        </div>
                        <h4 className="text-xs font-bold">{an.title}</h4>
                        <p className="text-xs text-[var(--admin-muted)]">{an.description}</p>
                        <div className="text-[11px] pt-1 border-t border-[var(--admin-line)] flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Hiện tại: <strong>{an.currentValue}</strong> · Ngưỡng:{" "}
                            {an.expectedOrThreshold}
                          </span>
                          {an.modulePath && (
                            <Link
                              to={an.modulePath}
                              className="inline-flex items-center gap-1 font-bold text-[var(--admin-primary)] hover:underline"
                            >
                              Kiểm tra <ArrowRight size={11} />
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <BusinessInsights
                  insights={businessInsights}
                  title="Nhận định tài chính, sản phẩm & xu hướng"
                  compact
                />
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
