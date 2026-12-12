import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ChevronRight, FileSpreadsheet, Receipt } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { DashboardFilters } from "../../features/dashboard/components/DashboardFilters";
import { DashboardHeader } from "../../features/dashboard/components/DashboardHeader";
import {
  DashboardErrorBanner,
  DashboardSectionSkeleton,
} from "../../features/dashboard/components/DashboardKpiCards";
import {
  useDashboardAnalytics,
  useStaffDashboard,
} from "../../features/dashboard/hooks/useDashboardAnalytics";
import { BusinessAnalyticsTab } from "../../features/dashboard/tabs/BusinessAnalyticsTab";
import { InventoryAnalyticsTab } from "../../features/dashboard/tabs/InventoryAnalyticsTab";
import { OverviewTab } from "../../features/dashboard/tabs/OverviewTab";
import type {
  DashboardFilterState,
  DashboardTabKey,
} from "../../features/dashboard/dashboard.types";
import "../../features/dashboard/dashboard.css";

function getTodayVnInputDate(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

function getPastVnInputDate(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(d);
}

const StaffOperationalDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { data, loading, error, retry } = useStaffDashboard(true);

  const cards = [
    {
      title: "Đơn hàng hôm nay",
      val: data?.todayOrders ?? 0,
      desc: "Phát sinh trong ngày kinh doanh (VN)",
      icon: Receipt,
      path: "/admin/orders",
      trend: "Theo dõi đơn hàng",
      warn: false,
    },
    {
      title: "Tồn kho thấp / Hết hàng",
      val: (data?.lowStockCount ?? 0) + (data?.outOfStockCount ?? 0),
      desc: `Thấp: ${data?.lowStockCount ?? 0} · Hết hàng: ${data?.outOfStockCount ?? 0}`,
      icon: AlertTriangle,
      path: "/admin/inventory",
      trend:
        (data?.lowStockCount ?? 0) + (data?.outOfStockCount ?? 0) > 0
          ? "Cần kiểm tra kho"
          : "Ổn định",
      warn: (data?.lowStockCount ?? 0) + (data?.outOfStockCount ?? 0) > 0,
    },
    {
      title: "PR chờ nhận hàng",
      val: data?.pendingReceivePRsCount ?? 0,
      desc: "Phiếu nhập đang về kho (SENT)",
      icon: FileSpreadsheet,
      path: "/admin/purchase-requests",
      trend:
        (data?.pendingReceivePRsCount ?? 0) > 0
          ? "Cần đối chiếu nhận hàng"
          : "Không có hàng về",
      warn: (data?.pendingReceivePRsCount ?? 0) > 0,
    },
  ];

  return (
    <div className="dashboard-analytics">
      <DashboardHeader isStaff onRefresh={retry} isRefreshing={loading} />

      {loading && !data && (
        <DashboardSectionSkeleton label="Đang tải dữ liệu vận hành..." cards={3} />
      )}

      {error && <DashboardErrorBanner message={error} onRetry={retry} />}

      {data && (
        <div className="dash-kpi-grid">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={() => navigate(card.path)}
                className="dash-kpi-card text-left cursor-pointer group"
              >
                <div className="flex items-start justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">
                    {card.title}
                  </span>
                  <div className="flex items-center gap-1 text-[var(--admin-accent)]">
                    <Icon size={17} />
                    <ChevronRight size={15} />
                  </div>
                </div>
                <div className="dash-kpi-value">{card.val}</div>
                <p className="text-xs text-[var(--admin-muted)]">{card.desc}</p>
                <div className="pt-2 border-t border-[var(--admin-line)]">
                  <span
                    className={`text-xs font-semibold ${
                      card.warn ? "text-[var(--dash-warn-ink)]" : "text-[var(--admin-muted)]"
                    }`}
                  >
                    {card.trend}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const AdminDashboardPage: React.FC = () => {
  const { isStaff, user } = useAuth();
  const [activeTab, setActiveTab] = useState<DashboardTabKey>("overview");
  const [filters, setFilters] = useState<DashboardFilterState>({
    period: "30d",
    from: getPastVnInputDate(29),
    to: getTodayVnInputDate(),
    productType: "ALL",
  });

  const userScope = user ? `${user.id}:${user.role}` : "anonymous";
  const analytics = useDashboardAnalytics(activeTab, filters, !isStaff, userScope);

  if (isStaff) {
    return <StaffOperationalDashboard />;
  }

  const isRefreshing =
    (activeTab === "overview" && analytics.overview.loading) ||
    (activeTab === "business" &&
      (analytics.finance.loading ||
        analytics.products.loading ||
        analytics.trends.loading ||
        analytics.insights.loading)) ||
    (activeTab === "inventory" &&
      (analytics.inventory.loading ||
        analytics.trends.loading ||
        analytics.insights.loading));

  return (
    <div className="dashboard-analytics">
      <DashboardHeader
        isStaff={false}
        onRefresh={analytics.refreshCurrentTab}
        isRefreshing={isRefreshing}
      />

      <DashboardFilters
        activeTab={activeTab}
        onTabChange={setActiveTab}
        filters={filters}
        onFilterChange={setFilters}
        customIncomplete={analytics.customIncomplete}
      />

      <main role="tabpanel" aria-label={`Nội dung tab ${activeTab}`}>
        {activeTab === "overview" && (
          <OverviewTab
            data={analytics.overview.data}
            loading={analytics.overview.loading}
            error={analytics.overview.error}
            onRetry={() => analytics.retrySection("overview")}
            onOpenBusinessTab={() => setActiveTab("business")}
          />
        )}

        {activeTab === "business" && (
          <BusinessAnalyticsTab
            finance={analytics.finance}
            products={analytics.products}
            trends={analytics.trends}
            insights={analytics.insights}
            productType={filters.productType}
            onProductTypeChange={(next) =>
              setFilters((prev) => ({ ...prev, productType: next }))
            }
            onLoadTrends={analytics.ensureTrends}
            onLoadInsights={analytics.ensureInsights}
            onRetrySection={analytics.retrySection}
          />
        )}

        {activeTab === "inventory" && (
          <InventoryAnalyticsTab
            inventory={analytics.inventory}
            trends={analytics.trends}
            insights={analytics.insights}
            onLoadInsights={analytics.ensureInsights}
            onRetrySection={analytics.retrySection}
          />
        )}
      </main>
    </div>
  );
};
