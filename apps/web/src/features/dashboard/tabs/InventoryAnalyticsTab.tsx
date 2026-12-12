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
  DaysOfCoverStatus,
  InsightsAnalyticsResponse,
  InventoryAnalyticsResponse,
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
import { ActualVsForecastChart } from "../components/RevenueTrendChart";

interface InventoryAnalyticsTabProps {
  inventory: AsyncSectionState<InventoryAnalyticsResponse>;
  trends: AsyncSectionState<TrendAnalyticsResponse>;
  insights: AsyncSectionState<InsightsAnalyticsResponse>;
  onLoadInsights: () => void;
  onRetrySection: (section: AnalyticsSectionKey) => void;
}

const formatDaysOfCover = (days: number | null, status: DaysOfCoverStatus): string => {
  if (status === "OUT_OF_STOCK") return "0 ngày (hết hàng)";
  if (status === "NO_CONSUMPTION_HISTORY") return "Chưa có tiêu hao";
  if (status === "ZERO_DEMAND") return "Nhu cầu = 0";
  if (status === "INSUFFICIENT_DATA" || days === null) return "Chưa đủ dữ liệu";
  return `${days.toFixed(1)} ngày`;
};

const statusBadge = (
  status: string
): { label: string; tone: "ok" | "warn" | "danger" | "neutral" } => {
  switch (status) {
    case "OUT_OF_STOCK":
    case "UNAVAILABLE":
      return { label: "Hết khả dụng", tone: "danger" };
    case "LOW_STOCK":
    case "LOW_CAPACITY":
      return { label: "Tồn thấp", tone: "warn" };
    case "INTEGRITY_WARNING":
      return { label: "Lệch đối soát", tone: "danger" };
    case "NO_RECIPE":
      return { label: "Chưa có CT", tone: "neutral" };
    default:
      return { label: "Ổn định", tone: "ok" };
  }
};

const VALIDATION_LABEL: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "neutral" }
> = {
  VALIDATED_ON_OBSERVED_USAGE: { label: "Đã xác thực backtest", tone: "ok" },
  INSUFFICIENT_DATA: { label: "Chưa đủ dữ liệu backtest", tone: "warn" },
  ANOMALY_REVIEW_REQUIRED: { label: "Cần rà soát đột biến", tone: "warn" },
  HISTORY_UNVERIFIED: { label: "Lịch sử chưa xác minh", tone: "danger" },
  HISTORY_TRUNCATED: { label: "Lịch sử bị cắt ngưỡng", tone: "warn" },
};

type InventoryGroupTab = "ingredients" | "packaged" | "prepared";

export const InventoryAnalyticsTab: React.FC<InventoryAnalyticsTabProps> = ({
  inventory,
  trends,
  insights,
  onLoadInsights,
  onRetrySection,
}) => {
  const [activeGroup, setActiveGroup] = useState<InventoryGroupTab>("ingredients");
  const [selectedForecastId, setSelectedForecastId] = useState<string | null>(null);
  const [showBacktest, setShowBacktest] = useState(false);
  const [showInsightsPanel, setShowInsightsPanel] = useState(false);

  const inventoryInsights = useMemo(
    () =>
      (insights.data?.insights ?? []).filter(
        (i) => i.type === "INVENTORY" || i.type === "DATA_QUALITY"
      ),
    [insights.data]
  );

  const inventoryAnomalies = useMemo(
    () =>
      (insights.data?.anomalies ?? []).filter(
        (a) =>
          a.code.toUpperCase().includes("STOCK") ||
          a.code.toUpperCase().includes("INVENTORY") ||
          a.code.toUpperCase().includes("EXPIR") ||
          a.code.toUpperCase().includes("LOT")
      ),
    [insights.data]
  );

  const handleToggleInsights = () => {
    const next = !showInsightsPanel;
    setShowInsightsPanel(next);
    if (next && !insights.data && !insights.loading) {
      onLoadInsights();
    }
  };

  if (inventory.loading && !inventory.data) {
    return (
      <DashboardSectionSkeleton
        label="Đang tải phân tích tồn kho, tiêu thụ & dự báo..."
        cards={4}
      />
    );
  }
  if (inventory.error && !inventory.data) {
    return (
      <DashboardErrorBanner
        message={inventory.error}
        onRetry={() => onRetrySection("inventory")}
      />
    );
  }

  const invData = inventory.data;
  const forecastList = trends.data?.forecasts ?? [];
  const selectedForecast =
    forecastList.find((f) => `${f.itemType}:${f.itemId}` === selectedForecastId) ??
    forecastList[0] ??
    null;

  const kpis: KpiCardItem[] = invData
    ? [
        {
          id: "inv-val",
          label: "Giá trị tồn kho vật lý",
          value: formatCurrency(invData.valuation.totalPhysicalStockValue),
          subtext: `NL: ${formatCurrency(invData.valuation.ingredientStockValue)} · ĐG: ${formatCurrency(invData.valuation.packagedStockValue)}`,
        },
        {
          id: "inv-turnover",
          label: "Vòng quay tồn kho",
          value:
            invData.turnover.value !== null
              ? `${invData.turnover.value.toFixed(2)}x`
              : "Chưa đủ dữ liệu",
        },
        {
          id: "inv-consume",
          label: "Tiêu hao nguyên liệu kỳ",
          value: formatCurrency(invData.summary.ingredients.totalConsumeCostInPeriod),
          subtext: `Hao hụt: ${formatCurrency(invData.summary.ingredients.totalWasteCostInPeriod)}`,
        },
        {
          id: "inv-alerts",
          label: "Cảnh báo tồn hiện tại",
          value: `${invData.summary.ingredients.outOfStock + invData.summary.ingredients.lowStock} NL · ${invData.summary.packaged.outOfStock + invData.summary.packaged.lowStock} ĐG`,
          subtext: `Không thể pha: ${invData.summary.prepared.unavailable} · Sắp hết hạn: ${invData.summary.ingredients.nearExpiry + invData.summary.packaged.nearExpiry}`,
        },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      {inventory.error && (
        <DashboardErrorBanner
          message={inventory.error}
          onRetry={() => onRetrySection("inventory")}
        />
      )}

      {invData && (
        <>
          <DashboardKpiCards items={kpis} />

          {/* 3 Business Groups (Packaged / Prepared / Ingredients) */}
          <section className="dash-card flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="dash-pill-group" role="tablist" aria-label="Nhóm tồn kho hiện tại">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "ingredients"}
                  className="dash-pill"
                  data-active={activeGroup === "ingredients"}
                  onClick={() => setActiveGroup("ingredients")}
                >
                  Kho nguyên liệu ({invData.ingredientItems.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "packaged"}
                  className="dash-pill"
                  data-active={activeGroup === "packaged"}
                  onClick={() => setActiveGroup("packaged")}
                >
                  Sản phẩm đóng gói ({invData.packagedItems.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "prepared"}
                  className="dash-pill"
                  data-active={activeGroup === "prepared"}
                  onClick={() => setActiveGroup("prepared")}
                >
                  Khả năng pha chế ({invData.preparedItems.length})
                </button>
              </div>

              <Link
                to={
                  activeGroup === "ingredients"
                    ? "/admin/ingredients"
                    : activeGroup === "packaged"
                      ? "/admin/inventory"
                      : "/admin/products"
                }
                className="text-xs font-bold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1"
              >
                {activeGroup === "ingredients"
                  ? "Quản lý kho nguyên liệu"
                  : activeGroup === "packaged"
                    ? "Quản lý kho sản phẩm"
                    : "Xem công thức sản phẩm"}{" "}
                <ArrowRight size={12} />
              </Link>
            </div>

            {activeGroup === "ingredients" && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--admin-muted)]">
                  <span>Hết khả dụng: {invData.summary.ingredients.outOfStock}</span>
                  <span>·</span>
                  <span>Dưới ngưỡng: {invData.summary.ingredients.lowStock}</span>
                  <span>·</span>
                  <span>Sắp hết hạn: {invData.summary.ingredients.nearExpiry}</span>
                  {invData.summary.ingredients.integrityWarnings > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-[var(--dash-danger-ink)] font-semibold">
                        Lệch đối soát: {invData.summary.ingredients.integrityWarnings}
                      </span>
                    </>
                  )}
                </div>

                <div className="dash-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th className="text-left">Nguyên liệu</th>
                        <th className="text-right">Thực tế</th>
                        <th className="text-right">Khả dụng</th>
                        <th className="text-right">Ngưỡng</th>
                        <th className="text-right">Tiêu hao kỳ</th>
                        <th className="text-right">Hao hụt kỳ</th>
                        <th className="text-right">Giá trị tồn</th>
                        <th className="text-right">Days of Cover</th>
                        <th className="text-left">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invData.ingredientItems.map((ing) => {
                        const badge = statusBadge(ing.status);
                        return (
                          <tr key={ing.ingredientId}>
                            <td>
                              <div className="font-bold">{ing.ingredientName}</div>
                              <div className="text-[11px] text-[var(--admin-muted)]">
                                {ing.sku} · ĐVT: {ing.baseUnit}
                                {ing.nearExpiryQty > 0
                                  ? ` · Sắp hết hạn: ${ing.nearExpiryQty} ${ing.baseUnit}`
                                  : ""}
                                {ing.expiredQty > 0
                                  ? ` · Hết hạn: ${ing.expiredQty} ${ing.baseUnit}`
                                  : ""}
                              </div>
                            </td>
                            <td className="text-right">
                              {ing.physicalQty.toLocaleString("vi-VN")} {ing.baseUnit}
                            </td>
                            <td className="text-right font-bold">
                              {ing.availableQty !== null
                                ? `${ing.availableQty.toLocaleString("vi-VN")} ${ing.baseUnit}`
                                : "Lệch lô"}
                            </td>
                            <td className="text-right">
                              {ing.minThreshold.toLocaleString("vi-VN")} {ing.baseUnit}
                            </td>
                            <td className="text-right">
                              <div>
                                {ing.consumeQtyInPeriod.toLocaleString("vi-VN")} {ing.baseUnit}
                              </div>
                              <div className="text-[10px] text-[var(--admin-muted)]">
                                {formatCurrency(ing.consumeCostInPeriod)}
                              </div>
                            </td>
                            <td className="text-right">
                              <div>
                                {ing.wasteQtyInPeriod.toLocaleString("vi-VN")} {ing.baseUnit}
                              </div>
                              {ing.wasteCostInPeriod > 0 && (
                                <div className="text-[10px] text-[var(--dash-danger-ink)]">
                                  {formatCurrency(ing.wasteCostInPeriod)}
                                </div>
                              )}
                            </td>
                            <td className="text-right font-semibold">
                              {formatCurrency(ing.stockValue)}
                            </td>
                            <td className="text-right text-xs">
                              {formatDaysOfCover(ing.daysOfCover, ing.daysOfCoverStatus)}
                            </td>
                            <td>
                              <span className="dash-badge" data-tone={badge.tone}>
                                {badge.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {activeGroup === "packaged" && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--admin-muted)]">
                  <span>Hết hàng: {invData.summary.packaged.outOfStock}</span>
                  <span>·</span>
                  <span>Dưới ngưỡng: {invData.summary.packaged.lowStock}</span>
                  <span>·</span>
                  <span>Sắp hết hạn (7 ngày): {invData.summary.packaged.nearExpiry}</span>
                </div>

                {invData.packagedItems.length === 0 ? (
                  <p className="text-xs text-[var(--admin-muted)] py-6 text-center">
                    Không có sản phẩm đóng gói nào trong danh mục.
                  </p>
                ) : (
                  <div className="dash-table-wrap">
                    <table className="dash-table">
                      <thead>
                        <tr>
                          <th className="text-left">Sản phẩm</th>
                          <th className="text-right">Thực tế</th>
                          <th className="text-right">Giữ chỗ</th>
                          <th className="text-right">Khả dụng</th>
                          <th className="text-right">Ngưỡng</th>
                          <th className="text-right">Sắp hết hạn</th>
                          <th className="text-right">Giá trị tồn</th>
                          <th className="text-right">Days of Cover</th>
                          <th className="text-left">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invData.packagedItems.map((item) => {
                          const badge = statusBadge(item.status);
                          return (
                            <tr key={item.productId}>
                              <td>
                                <div className="font-bold">{item.productName}</div>
                                <div className="text-[11px] text-[var(--admin-muted)]">
                                  {item.sku} {!item.isActive ? "· Ngừng bán" : ""}
                                </div>
                              </td>
                              <td className="text-right">
                                {item.physicalQty} {item.unit}
                              </td>
                              <td className="text-right">{item.reservedQty}</td>
                              <td className="text-right font-bold">
                                {item.availableQty !== null
                                  ? `${item.availableQty} ${item.unit}`
                                  : "Lệch lô"}
                              </td>
                              <td className="text-right">{item.minThreshold}</td>
                              <td className="text-right">
                                {item.nearExpiryQty > 0 ? (
                                  <span className="text-[var(--dash-warn-ink)] font-bold">
                                    {item.nearExpiryQty}
                                  </span>
                                ) : (
                                  "0"
                                )}
                              </td>
                              <td className="text-right">
                                {item.stockValue !== null
                                  ? formatCurrency(item.stockValue)
                                  : "Chưa có giá vốn"}
                              </td>
                              <td className="text-right text-xs">
                                {formatDaysOfCover(item.daysOfCover, item.daysOfCoverStatus)}
                              </td>
                              <td>
                                <span className="dash-badge" data-tone={badge.tone}>
                                  {badge.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {activeGroup === "prepared" && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--admin-muted)]">
                  <span>Sẵn sàng: {invData.summary.prepared.ready}</span>
                  <span>·</span>
                  <span>Sắp hết NL: {invData.summary.prepared.lowCapacity}</span>
                  <span>·</span>
                  <span>Không thể pha: {invData.summary.prepared.unavailable}</span>
                  <span>·</span>
                  <span>Chưa có công thức: {invData.summary.prepared.noRecipe}</span>
                </div>

                <div className="dash-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th className="text-left">Món pha chế</th>
                        <th className="text-right">Số phần có thể pha</th>
                        <th className="text-left">Nguyên liệu giới hạn</th>
                        <th className="text-right">NL khả dụng / Định mức</th>
                        <th className="text-right">Đã bán kỳ</th>
                        <th className="text-left">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invData.preparedItems.slice(0, 20).map((item) => {
                        const badge = statusBadge(item.status);
                        return (
                          <tr key={item.productId}>
                            <td>
                              <div className="font-bold">{item.productName}</div>
                              <div className="text-[11px] text-[var(--admin-muted)]">
                                {item.sku} {!item.isActive ? "· Ngừng bán" : ""}
                              </div>
                            </td>
                            <td className="text-right font-bold">
                              {item.maxServings !== null ? item.maxServings : "—"}
                            </td>
                            <td>{item.limitingIngredientName || "—"}</td>
                            <td className="text-right text-xs">
                              {item.limitingIngredientAvailable !== null &&
                              item.limitingRequiredPerServing !== null
                                ? `${item.limitingIngredientAvailable} / ${item.limitingRequiredPerServing} ${item.limitingIngredientUnit ?? ""}`
                                : "—"}
                            </td>
                            <td className="text-right">{item.soldQtyInPeriod}</td>
                            <td>
                              <span className="dash-badge" data-tone={badge.tone}>
                                {badge.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* DEMAND FORECAST & BACKTEST ACCURACY */}
      {trends.loading && !trends.data ? (
        <div className="dash-skeleton h-56" />
      ) : trends.error ? (
        <DashboardErrorBanner
          message={trends.error}
          onRetry={() => onRetrySection("trends")}
        />
      ) : trends.data ? (
        <>
          <section className="dash-card flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="dash-heading text-base">Dự báo nhu cầu tiêu hao</h3>
              {forecastList.length > 0 && (
                <select
                  aria-label="Chọn mặt hàng xem dự báo"
                  value={
                    selectedForecast
                      ? `${selectedForecast.itemType}:${selectedForecast.itemId}`
                      : ""
                  }
                  onChange={(e) => setSelectedForecastId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-semibold"
                >
                  {forecastList.map((f) => (
                    <option
                      key={`${f.itemType}:${f.itemId}`}
                      value={`${f.itemType}:${f.itemId}`}
                    >
                      [{f.itemType === "INGREDIENT" ? "Nguyên liệu" : "Đóng gói"}] {f.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!selectedForecast ? (
              <div className="dash-card-soft py-8 text-center text-xs text-[var(--admin-muted)]">
                Dữ liệu dự báo chưa khả dụng cho các mặt hàng hiện tại.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="dash-card-soft">
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Trạng thái xác thực
                    </span>
                    <div className="mt-1">
                      <span
                        className="dash-badge"
                        data-tone={
                          VALIDATION_LABEL[selectedForecast.validationStatus]?.tone ?? "neutral"
                        }
                      >
                        {VALIDATION_LABEL[selectedForecast.validationStatus]?.label ??
                          selectedForecast.validationStatus}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--admin-muted)] mt-1">
                      Mô hình:{" "}
                      {selectedForecast.selectedWindowDays
                        ? `SMA-${selectedForecast.selectedWindowDays}`
                        : "Chưa đủ backtest"}
                    </p>
                  </div>

                  <div className="dash-card-soft">
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Nhu cầu dự báo / ngày
                    </span>
                    <p className="text-base font-bold mt-1 tabular-nums">
                      {selectedForecast.dailyRate !== null
                        ? `${selectedForecast.dailyRate} ${selectedForecast.unit}/ngày`
                        : "Chưa xác thực"}
                    </p>
                    <p className="text-[11px] text-[var(--admin-muted)]">
                      Tham khảo 30 ngày:{" "}
                      {selectedForecast.referenceDailyRate !== null
                        ? `${selectedForecast.referenceDailyRate} ${selectedForecast.unit}/ngày`
                        : "Chưa có"}
                    </p>
                  </div>

                  <div className="dash-card-soft">
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Lịch sử quan sát
                    </span>
                    <p className="text-base font-bold mt-1 tabular-nums">
                      {selectedForecast.observedDays30d} / 30 ngày
                    </p>
                    <p className="text-[11px] text-[var(--admin-muted)]">
                      Điểm backtest: {selectedForecast.commonOrigins} (yêu cầu ≥ 7)
                    </p>
                  </div>

                  <div className="dash-card-soft">
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Tồn khả dụng & Đột biến
                    </span>
                    <p className="text-base font-bold mt-1 tabular-nums">
                      {selectedForecast.availableStock !== null
                        ? `${selectedForecast.availableStock} ${selectedForecast.unit}`
                        : "Lệch lô"}
                    </p>
                    <p className="text-[11px] text-[var(--admin-muted)]">
                      Ngày đột biến: {selectedForecast.anomalousDays} · Tin cậy:{" "}
                      {selectedForecast.confidence}
                    </p>
                  </div>
                </div>

                <ActualVsForecastChart item={selectedForecast} />

                {/* Collapsible Forecast Accuracy / Backtest Metrics (default collapsed) */}
                <div className="border-t border-[var(--admin-line)] pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowBacktest((v) => !v)}
                    className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showBacktest ? (
                      <>
                        Ẩn độ chính xác dự báo (MAE / WAPE / Bias) <ChevronUp size={14} />
                      </>
                    ) : (
                      <>
                        Xem độ chính xác dự báo & Backtest (MAE / WAPE / Bias){" "}
                        <ChevronDown size={14} />
                      </>
                    )}
                  </button>

                  {showBacktest && (
                    <div className="flex flex-col gap-2 mt-2.5">
                      <p className="text-[11px] text-[var(--admin-muted)]">
                        Mô hình {selectedForecast.version} · Điểm backtest chung:{" "}
                        {selectedForecast.commonOrigins} · Không hiển thị sai số bằng 0 khi chưa đủ
                        mẫu.
                      </p>
                      <div className="dash-table-wrap">
                        <table className="dash-table">
                          <thead>
                            <tr>
                              <th className="text-left">Cửa sổ SMA</th>
                              <th className="text-right">Ngày quan sát</th>
                              <th className="text-right">Tổng tiêu hao</th>
                              <th className="text-right">Tốc độ/ngày</th>
                              <th className="text-right">Mẫu backtest</th>
                              <th className="text-right">MAE</th>
                              <th className="text-right">WAPE (%)</th>
                              <th className="text-right">Bias</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedForecast.candidates.map((c) => (
                              <tr key={c.windowDays}>
                                <td className="font-bold">
                                  SMA-{c.windowDays} ngày
                                  {selectedForecast.selectedWindowDays === c.windowDays
                                    ? " ★"
                                    : ""}
                                </td>
                                <td className="text-right">
                                  {c.observedDays}/{c.windowDays}
                                </td>
                                <td className="text-right">
                                  {c.observedQuantity.toLocaleString("vi-VN")}{" "}
                                  {selectedForecast.unit}
                                </td>
                                <td className="text-right">
                                  {c.dailyRate !== null
                                    ? `${c.dailyRate} ${selectedForecast.unit}`
                                    : c.referenceDailyRate !== null
                                      ? `${c.referenceDailyRate} (tham khảo)`
                                      : "—"}
                                </td>
                                <td className="text-right">{c.sampleCount}</td>
                                <td className="text-right">
                                  {c.mae !== null ? c.mae : "Chưa đủ mẫu"}
                                </td>
                                <td className="text-right">
                                  {c.wape !== null ? `${c.wape.toFixed(1)}%` : "Chưa đủ mẫu"}
                                </td>
                                <td className="text-right">
                                  {c.bias !== null ? c.bias : "Chưa đủ mẫu"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* CONSUMPTION ANALYSIS (Comparison vs Previous Period) */}
          {trends.data.ingredientConsumptionTrends.length > 0 && (
            <section className="dash-card flex flex-col gap-3">
              <h3 className="dash-heading text-base">
                Phân tích tiêu thụ nguyên liệu (so sánh kỳ trước)
              </h3>
              <div className="dash-table-wrap">
                <table className="dash-table">
                  <thead>
                    <tr>
                      <th className="text-left">Nguyên liệu</th>
                      <th className="text-right">Tiêu hao kỳ này</th>
                      <th className="text-right">Tiêu hao kỳ trước</th>
                      <th className="text-right">Biến động</th>
                      <th className="text-right">Chi phí tiêu hao</th>
                      <th className="text-right">Hao hụt (WASTE)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trends.data.ingredientConsumptionTrends.map((t) => (
                      <tr key={t.ingredientId}>
                        <td className="font-bold">{t.ingredientName}</td>
                        <td className="text-right">
                          {t.currentPeriodQty.toLocaleString("vi-VN")} {t.baseUnit}
                        </td>
                        <td className="text-right text-[var(--admin-muted)]">
                          {t.previousPeriodQty.toLocaleString("vi-VN")} {t.baseUnit}
                        </td>
                        <td className="text-right">
                          {t.growthPercent !== null
                            ? `${t.growthPercent > 0 ? "+" : ""}${t.growthPercent.toFixed(1)}%`
                            : "Kỳ trước = 0"}
                        </td>
                        <td className="text-right font-semibold">
                          {formatCurrency(t.consumeCost)}
                        </td>
                        <td className="text-right">
                          {t.wasteQty > 0
                            ? `${t.wasteQty.toLocaleString("vi-VN")} ${t.baseUnit} (${formatCurrency(t.wasteCost)})`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : null}

      {/* INVENTORY INSIGHTS (Lazy-loaded on expand) */}
      <section className="dash-card flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="dash-heading text-base">Nhận định tồn kho & dự báo</h3>
            {insights.data && (
              <span className="dash-badge" data-tone="neutral">
                {inventoryInsights.length} nhận định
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
                {inventoryAnomalies.length > 0 && (
                  <div className="grid gap-2.5 md:grid-cols-2">
                    {inventoryAnomalies.map((an) => (
                      <div key={an.id} className="dash-card-soft flex flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {an.severity === "CRITICAL" ? (
                            <ShieldAlert size={14} className="text-[var(--dash-danger-ink)]" />
                          ) : (
                            <AlertTriangle size={14} className="text-[var(--dash-warn-ink)]" />
                          )}
                          <span className="dash-badge" data-tone="warn">
                            Cảnh báo tồn kho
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
                  insights={inventoryInsights}
                  title="Nhận định tồn kho, tiêu thụ & chất lượng dữ liệu"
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
