import { dashboardStyles } from "../dashboard.styles";
import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
} from "lucide-react";
import { formatCurrency } from "../../../utils/formatCurrency";
import type {
  FinanceAnalyticsResponse,
  InsightsAnalyticsResponse,
  ProductAnalyticsResponse,
  ProductPerformanceRow,
} from "../dashboard.types";
import type { AnalyticsSectionKey, AsyncSectionState } from "../hooks/useDashboardAnalytics";
import {
  DashboardErrorBanner,
  DashboardKpiCards,
  DashboardSectionSkeleton,
  type KpiCardItem,
} from "../components/DashboardKpiCards";
import {
  DailyFinanceGroupedBarChart,
  RevenueCompositionDonut,
} from "../components/RevenueTrendChart";

interface BusinessAnalyticsTabProps {
  finance: AsyncSectionState<FinanceAnalyticsResponse>;
  products: AsyncSectionState<ProductAnalyticsResponse>;
  insights: AsyncSectionState<InsightsAnalyticsResponse>;
  onRetrySection: (section: AnalyticsSectionKey) => void;
}

type ProductQuickFilter = "ALL" | "TOP" | "SLOW" | "UNSOLD" | "MISSING_COST";

const PRODUCT_FILTERS: Array<{ key: ProductQuickFilter; label: string }> = [
  { key: "ALL", label: "Tất cả" },
  { key: "TOP", label: "Bán chạy" },
  { key: "SLOW", label: "Bán chậm" },
  { key: "UNSOLD", label: "Chưa bán" },
  { key: "MISSING_COST", label: "Thiếu giá vốn" },
];

const TAG_MAP: Record<
  Exclude<ProductPerformanceRow["performanceTag"], "UNSOLD">,
  { label: string; tone: "ok" | "warn" | "danger" | "neutral" | "info" }
> = {
  TOP_SELLER: { label: "Bán chạy (A)", tone: "ok" },
  HIGH_PROFIT: { label: "Lãi cao", tone: "ok" },
  LOW_MARGIN: { label: "Biên thấp", tone: "danger" },
  SLOW_MOVER: { label: "Bán chậm", tone: "warn" },
  MISSING_COST: { label: "Thiếu giá vốn", tone: "danger" },
  NORMAL: { label: "Ổn định", tone: "info" },
};

const INITIAL_PRODUCT_ROWS = 10;

export const BusinessAnalyticsTab: React.FC<BusinessAnalyticsTabProps> = ({
  finance,
  products,
  insights,
  onRetrySection,
}) => {
  const [showFinanceDetail, setShowFinanceDetail] = useState(false);
  const [quickFilter, setQuickFilter] = useState<ProductQuickFilter>("ALL");
  const [expandedProductId, setExpandedProductId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_PRODUCT_ROWS);

  const productGroups = useMemo<Record<ProductQuickFilter, ProductPerformanceRow[]>>(() => {
    const all = products.data?.allProducts ?? [];
    const revenueRows = all.filter((p) => p.recognizedRevenue > 0);
    const avgSoldQty = revenueRows.length
      ? revenueRows.reduce((sum, p) => sum + p.soldQty, 0) / revenueRows.length
      : 0;
    const slowThreshold = Math.max(2, avgSoldQty * 0.4);
    return {
      ALL: all,
      TOP: products.data?.topSellers.slice(0, 10) ?? [],
      SLOW: all.filter((p) => p.soldQty > 0 && p.soldQty < slowThreshold),
      UNSOLD: all.filter((p) => p.isActive && p.soldQty === 0),
      MISSING_COST: all.filter((p) => p.hasMissingCostSnapshot || p.hasUnconfirmedZeroCost),
    };
  }, [products.data]);
  const filteredProducts = productGroups[quickFilter];

  const financeShowsMissingCost = !finance.error && finance.data?.costQualityAlerts.some(
    (alert) => alert.code === "MISSING_COST_SNAPSHOT" && alert.severity === "CRITICAL"
  );
  const businessAnomalies = (insights.data?.anomalies ?? []).filter(
    (a) => a.severity === "CRITICAL" &&
      !a.code.includes("STOCK") && !a.code.includes("INVENTORY") &&
      !(a.code === "MISSING_COST_SNAPSHOT" && financeShowsMissingCost)
  );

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
          id: "biz-quantity",
          label: "Số lượng bán",
          value: String(financeSummary.soldQuantity),
          comparison: financeComparison.soldQuantity,
        },
        {
          id: "biz-completion",
          label: "Tỷ lệ hoàn tất đơn",
          value: financeSummary.orderCompletionRate === null
            ? "Chưa khả dụng"
            : `${financeSummary.orderCompletionRate.toFixed(1)}%`,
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
                  className={dashboardStyles.banner}
                  data-tone={alert.severity === "CRITICAL" ? "danger" : "warn"}
                >
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <p className="text-xs font-bold">{alert.message}</p>
                </div>
              ))}
            </div>
          )}

          <DashboardKpiCards items={financialKpis} variant="business" />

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

          <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <h3 className={`${dashboardStyles.heading} text-base`}>Chi tiết tài chính</h3>
                {financeSummary.unpaidCompletedOrders > 0 && (
                  <span className={dashboardStyles.badge} data-tone="warn">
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
                  <div className={dashboardStyles.softCard}>
                    <span className="text-[var(--admin-muted)]">Phí vận chuyển (tách riêng)</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.shippingRevenue)}
                    </p>
                  </div>
                  <div className={dashboardStyles.softCard}>
                    <span className="text-[var(--admin-muted)]">Tổng giá trị đơn hàng</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.grossOrderValue)}
                    </p>
                  </div>
                  <div className={dashboardStyles.softCard}>
                    <span className="text-[var(--admin-muted)]">Chi phí hao hụt (WASTE)</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {formatCurrency(financeSummary.wasteCost)}
                    </p>
                  </div>
                  <div className={dashboardStyles.softCard}>
                    <span className="text-[var(--admin-muted)]">Đơn đã / chưa thanh toán</span>
                    <p className="font-bold mt-0.5 tabular-nums">
                      {financeSummary.paidCompletedOrders} PAID · {financeSummary.unpaidCompletedOrders} chưa PAID
                    </p>
                  </div>
                </div>

                <div className={dashboardStyles.businessTableWrap}>
                  <table className={dashboardStyles.table}>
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

      <section className="flex flex-col gap-4">
        {products.loading && !products.data ? (
          <DashboardSectionSkeleton label="Đang tải phân tích sản phẩm..." cards={4} />
        ) : products.error ? (
          <DashboardErrorBanner
            message={products.error}
            onRetry={() => onRetrySection("products")}
          />
        ) : products.data ? (
          <>
            {productGroups.MISSING_COST.length > 0 && (
              <div className={dashboardStyles.banner} data-tone="warn">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <p className="text-xs">
                  <strong>
                    {productGroups.MISSING_COST.length} sản phẩm chưa xác nhận giá vốn lịch sử:
                  </strong>{" "}
                  {productGroups.MISSING_COST.map((p) => p.productName).join(", ")}.
                </p>
              </div>
            )}

            {/* Unified Product Performance Table */}
            <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`${dashboardStyles.heading} text-base`}>
                  Hiệu quả sản phẩm ({filteredProducts.length})
                </h3>
                <div className={dashboardStyles.pillGroup} role="group" aria-label="Lọc nhanh sản phẩm">
                  {PRODUCT_FILTERS.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      className={dashboardStyles.pill}
                      data-active={quickFilter === chip.key}
                      onClick={() => {
                        setQuickFilter(chip.key);
                        setVisibleCount(INITIAL_PRODUCT_ROWS);
                      }}
                    >
                      {chip.label} ({productGroups[chip.key].length})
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
                  <div className={dashboardStyles.businessTableWrap}>
                    <table className={dashboardStyles.table}>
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
                          const tag = p.performanceTag === "UNSOLD" ? null : TAG_MAP[p.performanceTag];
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
                                    {tag && (
                                      <span className={dashboardStyles.badge} data-tone={tag.tone}>
                                        {tag.label}
                                      </span>
                                    )}
                                  </div>
                                  {!p.isActive && (
                                    <span className="text-[11px] text-[var(--admin-muted)]">Ngừng bán</span>
                                  )}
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

      {insights.loading && !insights.data && (
        <p role="status" className="text-xs text-[var(--admin-muted)]">Đang kiểm tra cảnh báo kinh doanh…</p>
      )}
      {insights.error && (
        <DashboardErrorBanner message={insights.error} onRetry={() => onRetrySection("insights")} />
      )}
      {businessAnomalies.map((an) => (
        <div key={an.id} className={dashboardStyles.banner} data-tone="danger" role="alert">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          <div className="flex flex-col gap-1 text-xs">
            <strong>{an.title}</strong>
            <p>{an.description}</p>
            <p>Hiện tại: {an.currentValue} · Ngưỡng: {an.expectedOrThreshold}</p>
            {an.modulePath && (
              <Link to={an.modulePath} className="inline-flex items-center gap-1 font-bold hover:underline">
                Kiểm tra <ArrowRight size={11} />
              </Link>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
