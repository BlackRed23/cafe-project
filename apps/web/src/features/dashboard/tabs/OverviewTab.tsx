import React from "react";
import { ArrowRight } from "lucide-react";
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
      <div className="dash-card text-center py-10 text-xs text-[var(--admin-muted)]">
        Chưa có dữ liệu tổng quan cho kỳ đã chọn.
      </div>
    );
  }

  const { kpis, operationsSnapshot } = data;
  const rev = kpis.recognizedRevenue.current;
  const profit = kpis.grossProfit.current;
  const margin = kpis.grossMarginPercent.current;
  const completedOrders = kpis.completedOrders.current;
  const totalOrders = kpis.totalOrders.current;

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
      label: "Đơn hoàn tất / Tổng đơn",
      value:
        completedOrders !== null && totalOrders !== null
          ? `${completedOrders} / ${totalOrders}`
          : "Chưa khả dụng",
      comparison: kpis.completedOrders,
    },
    {
      id: "margin",
      label: "Biên lợi nhuận gộp",
      value: margin !== null ? `${margin.toFixed(1)}%` : "Chưa khả dụng",
      comparison: kpis.grossMarginPercent,
      comparisonUnit: "pp",
    },
  ];

  const featuredProducts = data.topProducts.slice(0, 5);

  return (
    <div className="flex flex-col gap-4">
      <DashboardKpiCards items={kpiItems} />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <RevenueTrendChart
            data={data.dailyTrend}
            title="Xu hướng doanh thu & lợi nhuận gộp"
          />
        </div>

        <section className="dash-card flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="dash-heading text-base">Sản phẩm nổi bật</h3>
            <button
              type="button"
              onClick={onOpenBusinessTab}
              className="text-xs font-bold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              Phân tích chi tiết <ArrowRight size={12} />
            </button>
          </div>
          {featuredProducts.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--admin-muted)]">
              Chưa có sản phẩm hoàn tất bán trong kỳ đã chọn.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {featuredProducts.map((p, idx) => (
                <div
                  key={p.productId}
                  className="dash-card-soft flex items-center justify-between gap-2 py-2"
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

      <InventoryRiskPanel snapshot={operationsSnapshot} />

      <BusinessInsights
        insights={data.highlightedInsights}
        title="Vấn đề cần chú ý"
        compact
      />
    </div>
  );
};
