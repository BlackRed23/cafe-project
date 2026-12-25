import { dashboardStyles } from "../dashboard.styles";
import React from "react";
import { ArrowRight, Coffee, TrendingUp } from "lucide-react";
import { formatCurrency } from "../../../utils/formatCurrency";
import type { OverviewAnalyticsResponse } from "../dashboard.types";
import { BusinessInsights } from "../components/BusinessInsights";
import {
  DashboardErrorBanner,
  DashboardKpiCards,
  DashboardSectionSkeleton,
  type KpiCardItem,
} from "../components/DashboardKpiCards";
import { InventoryRiskPanel } from "../components/InventoryRiskPanel";
import { RevenueTrendChart } from "../components/RevenueTrendChart";

interface OverviewTabProps {
  data: OverviewAnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenBusinessTab: () => void;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  data,
  loading,
  error,
  onRetry,
  onOpenBusinessTab,
}) => {
  if (loading && !data) {
    return <DashboardSectionSkeleton label="Đang tải dữ liệu tổng quan kinh doanh..." cards={4} />;
  }
  if (error) {
    return <DashboardErrorBanner message={error} onRetry={onRetry} />;
  }
  if (!data) {
    return (
      <div className={`${dashboardStyles.card} text-center py-10 text-xs text-[var(--admin-muted)]`}>
        Chưa có dữ liệu tổng quan cho kỳ đã chọn.
      </div>
    );
  }

  const { kpis, operationsSnapshot } = data;
  const rev = kpis.recognizedRevenue.current;
  const profit = kpis.grossProfit.current;
  const margin = kpis.grossMarginPercent.current;
  const counts = data.orderStatusCounts;
  const processing = counts.PENDING + counts.PROCESSING + counts.PREPARING;
  const totalOrders = processing + counts.COMPLETED + counts.CANCELLED;

  const kpiItems: KpiCardItem[] = [
    {
      id: "rev",
      label: "Doanh thu sản phẩm",
      value: rev !== null ? formatCurrency(rev) : "Chưa khả dụng",
      comparison: kpis.recognizedRevenue,
    },
    {
      id: "profit",
      label: "Lợi nhuận gộp",
      value: profit !== null ? formatCurrency(profit) : "Chưa khả dụng",
      comparison: kpis.grossProfit,
    },
    {
      id: "orders",
      label: "Tổng đơn",
      value: String(totalOrders),
      subtext: `Hoàn tất ${counts.COMPLETED} · Đang xử lý ${processing} · Đã hủy ${counts.CANCELLED}`,
    },
    {
      id: "margin",
      label: "Biên lợi nhuận gộp",
      value: margin !== null ? `${margin.toFixed(1)}%` : "—",
      comparison: kpis.grossMarginPercent,
      comparisonUnit: "pp",
    },
  ];

  const insights = data.highlightedInsights.filter((item) => item.id !== "insight-inventory-risk");
  const hasTransactions = data.dailyTrend.some((day) => day.hasTransactions);
  const featuredProducts = data.topProducts.slice(0, 5);
  const bottomPanel = `${dashboardStyles.overviewSurface} flex min-h-[220px] flex-col gap-3 p-4`;

  return (
    <div className="flex flex-col gap-4">
      <DashboardKpiCards items={kpiItems} variant="overview" />
      <InventoryRiskPanel snapshot={operationsSnapshot} />

      {insights.length > 0 && (
        <BusinessInsights insights={insights} title="Vấn đề cần chú ý" compact />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className={bottomPanel}>
          {hasTransactions ? (
            <RevenueTrendChart data={data.dailyTrend} title="Xu hướng doanh thu" embedded />
          ) : (
            <>
              <h3 className={`${dashboardStyles.heading} text-base`}>Xu hướng doanh thu</h3>
              <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
                <TrendingUp size={24} className="text-[var(--admin-muted)]/40" />
                <p className="text-xs text-[var(--admin-muted)]">
                  Chưa có giao dịch trong kỳ để hiển thị xu hướng.
                </p>
              </div>
            </>
          )}
        </div>

        <section className={bottomPanel}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className={`${dashboardStyles.heading} text-base`}>Sản phẩm nổi bật</h3>
            <button
              type="button"
              onClick={onOpenBusinessTab}
              className="text-xs font-bold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Phân tích chi tiết <ArrowRight size={12} />
            </button>
          </div>
          {featuredProducts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <Coffee size={24} className="text-[var(--admin-muted)]/40" />
              <p className="text-xs text-[var(--admin-muted)]">
                Chưa có sản phẩm hoàn tất bán trong kỳ đã chọn.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--admin-line)]">
              {featuredProducts.map((p, idx) => (
                <div
                  key={p.productId}
                  className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">
                      {idx + 1}. {p.productName}
                    </p>
                    <p className="text-[11px] text-[var(--admin-muted)]">
                      {p.productType === "PACKAGED" ? "Đóng gói" : "Pha chế"} · Nhóm {p.abcClass} ·{" "}
                      {formatCurrency(p.recognizedRevenue)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-sm font-bold text-[var(--admin-primary)] tabular-nums">
                      {p.soldQty}
                    </span>
                    <span className="block text-[10px] text-[var(--admin-muted)]">đã bán</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
