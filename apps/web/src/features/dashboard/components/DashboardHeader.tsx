import { dashboardStyles } from "../dashboard.styles";
import React from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "../../../components/common/Button";

interface DashboardHeaderProps {
  isStaff: boolean;
  onRefresh: () => void;
  isRefreshing: boolean;
}

export const DashboardHeader: React.FC<DashboardHeaderProps> = ({
  isStaff,
  onRefresh,
  isRefreshing,
}) => {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div className="space-y-0.5">
        <h1 className={`${dashboardStyles.heading} text-2xl sm:text-3xl`}>
          {isStaff ? "Tổng quan vận hành" : "Dashboard phân tích"}
        </h1>
        {isStaff && (
          <p className="text-xs sm:text-sm text-[var(--admin-muted)]">
            Theo dõi đơn hàng trong ngày, cảnh báo tồn kho và đơn mua chờ nhận.
          </p>
        )}
      </div>

      <Button
        size="sm"
        variant="outline"
        onClick={onRefresh}
        disabled={isRefreshing}
        className="flex items-center gap-1.5"
      >
        <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
        Làm mới
      </Button>
    </header>
  );
};
