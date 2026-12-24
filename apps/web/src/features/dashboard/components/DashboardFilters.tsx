import { dashboardStyles } from "../dashboard.styles";
import React from "react";
import { BarChart3, Boxes, Calendar, TrendingUp } from "lucide-react";
import type {
  DashboardFilterState,
  DashboardPeriodPreset,
  DashboardTabKey,
} from "../dashboard.types";

interface DashboardFiltersProps {
  activeTab: DashboardTabKey;
  onTabChange: (tab: DashboardTabKey) => void;
  filters: DashboardFilterState;
  onFilterChange: (next: DashboardFilterState) => void;
  customIncomplete: boolean;
}

const TABS: Array<{
  key: DashboardTabKey;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}> = [
  { key: "overview", label: "Tổng quan", icon: BarChart3 },
  { key: "business", label: "Phân tích kinh doanh", icon: TrendingUp },
  { key: "inventory", label: "Phân tích tồn kho", icon: Boxes },
];

const PERIODS: Array<{ key: DashboardPeriodPreset; label: string }> = [
  { key: "today", label: "Hôm nay" },
  { key: "7d", label: "7 ngày" },
  { key: "14d", label: "14 ngày" },
  { key: "30d", label: "30 ngày" },
  { key: "90d", label: "90 ngày" },
  { key: "custom", label: "Tùy chọn" },
];

export const DashboardFilters: React.FC<DashboardFiltersProps> = ({
  activeTab,
  onTabChange,
  filters,
  onFilterChange,
  customIncomplete,
}) => {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between border-b border-[var(--admin-line)] pb-2.5">
        <nav className={dashboardStyles.tabs} role="tablist" aria-label="Các nhóm phân tích Dashboard">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={dashboardStyles.tab}
                onClick={() => onTabChange(tab.key)}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--admin-muted)]">
            <Calendar size={13} /> Kỳ:
          </span>
          <div className={dashboardStyles.pillGroup} role="group" aria-label="Chọn kỳ thống kê">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                className={dashboardStyles.pill}
                data-active={filters.period === p.key}
                onClick={() => onFilterChange({ ...filters, period: p.key })}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filters.period === "custom" && (
        <div className={`${dashboardStyles.softCard} flex flex-wrap items-center gap-3 py-2`}>
          <label className="flex items-center gap-1.5 text-xs text-[var(--admin-muted)]">
            Từ
            <input
              type="date"
              value={filters.from}
              onChange={(e) => onFilterChange({ ...filters, from: e.target.value })}
              className="px-2 py-1 text-xs"
              aria-label="Ngày bắt đầu"
            />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-[var(--admin-muted)]">
            Đến
            <input
              type="date"
              value={filters.to}
              onChange={(e) => onFilterChange({ ...filters, to: e.target.value })}
              className="px-2 py-1 text-xs"
              aria-label="Ngày kết thúc"
            />
          </label>
          {customIncomplete && (
            <span className="text-xs font-semibold text-[var(--dash-danger-ink)]">
              Chọn đủ hai ngày theo thứ tự từ sớm đến muộn, tối đa 365 ngày.
            </span>
          )}
        </div>
      )}
    </div>
  );
};
