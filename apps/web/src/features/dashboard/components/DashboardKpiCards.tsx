import React from "react";
import { AlertTriangle, RefreshCw, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { Button } from "../../../components/common/Button";
import type { PeriodComparisonMetric } from "../dashboard.types";

export interface KpiCardItem {
  id: string;
  label: string;
  value: string;
  subtext?: string;
  comparison?: PeriodComparisonMetric;
  comparisonUnit?: "percent" | "pp";
  invertTrendColor?: boolean;
  tone?: "default" | "ok" | "warn" | "danger";
  onClick?: () => void;
}

export const DashboardKpiCards: React.FC<{ items: KpiCardItem[] }> = ({ items }) => {
  return (
    <div className="dash-kpi-grid">
      {items.map((item) => {
        const comp = item.comparison;
        const growth = comp?.growthPercent ?? null;
        let badgeTone: "ok" | "danger" | "neutral" = "neutral";
        if (growth !== null && growth !== 0) {
          const isPositive = growth > 0;
          const isGood = item.invertTrendColor ? !isPositive : isPositive;
          badgeTone = isGood ? "ok" : "danger";
        }

        const Tag = item.onClick ? "button" : "div";

        return (
          <Tag
            key={item.id}
            type={item.onClick ? "button" : undefined}
            onClick={item.onClick}
            className={`dash-kpi-card text-left ${item.onClick ? "cursor-pointer" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">
                {item.label}
              </span>
              {comp && (
                <span
                  className="dash-badge"
                  data-tone={badgeTone}
                  title={comp.note || "So sánh với kỳ trước cùng độ dài"}
                >
                  {growth !== null ? (
                    <>
                      {growth > 0 ? (
                        <TrendingUp size={11} />
                      ) : growth < 0 ? (
                        <TrendingDown size={11} />
                      ) : (
                        <Minus size={11} />
                      )}
                      {growth > 0 ? "+" : ""}
                      {growth.toFixed(1)}
                      {item.comparisonUnit === "pp" ? " đ%" : "%"}
                    </>
                  ) : (
                    <span>{comp.previous === 0 ? "Kỳ trước: 0" : "Chưa có kỳ trước"}</span>
                  )}
                </span>
              )}
            </div>

            <div className="dash-kpi-value">{item.value}</div>

            {item.subtext && (
              <p className="text-xs text-[var(--admin-muted)] leading-snug">{item.subtext}</p>
            )}
          </Tag>
        );
      })}
    </div>
  );
};

export const DashboardSectionSkeleton: React.FC<{ label?: string; cards?: number }> = ({
  label = "Đang tải dữ liệu kinh doanh...",
  cards = 4,
}) => (
  <div className="flex flex-col gap-4" role="status" aria-live="polite">
    <p className="text-xs font-semibold text-[var(--admin-muted)]">{label}</p>
    <div className="dash-kpi-grid">
      {Array.from({ length: cards }).map((_, idx) => (
        <div key={idx} className="dash-skeleton h-28" />
      ))}
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="dash-skeleton h-64" />
      <div className="dash-skeleton h-64" />
    </div>
  </div>
);

export const DashboardErrorBanner: React.FC<{
  message: string;
  onRetry?: () => void;
}> = ({ message, onRetry }) => (
  <div className="dash-banner justify-between items-center" data-tone="danger" role="alert">
    <div className="flex items-start gap-2">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div>
        <p className="font-bold">Không thể tải dữ liệu</p>
        <p className="text-xs opacity-90 mt-0.5">{message} Vui lòng thử lại.</p>
      </div>
    </div>
    {onRetry && (
      <Button size="sm" variant="outline" onClick={onRetry} className="shrink-0 flex items-center gap-1">
        <RefreshCw size={13} /> Thử lại
      </Button>
    )}
  </div>
);
