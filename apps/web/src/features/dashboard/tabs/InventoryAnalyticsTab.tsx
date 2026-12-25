import { dashboardStyles } from "../dashboard.styles";
import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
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
  onRetrySection: (section: AnalyticsSectionKey) => void;
}

const formatDaysOfCover = (days: number | null, status: DaysOfCoverStatus): string => {
  if (status === "OUT_OF_STOCK") return "0 ngày (hết hàng)";
  if (status === "NO_CONSUMPTION_HISTORY") return "Chưa có tiêu hao";
  if (status === "ZERO_DEMAND") return "Nhu cầu = 0";
  if (status === "INSUFFICIENT_DATA" || days === null) return "Chưa đủ dữ liệu";
  return `${days.toFixed(1)} ngày`;
};

const stockStatus = (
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
      return { label: "Chưa có công thức", tone: "neutral" };
    default:
      return { label: "Ổn định", tone: "ok" };
  }
};

const VALIDATION_LABEL: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "neutral" }
> = {
  VALIDATED_ON_OBSERVED_USAGE: { label: "Đã kiểm định", tone: "ok" },
  INSUFFICIENT_DATA: { label: "Chưa đủ dữ liệu kiểm định", tone: "warn" },
  ANOMALY_REVIEW_REQUIRED: { label: "Cần rà soát đột biến", tone: "warn" },
  HISTORY_UNVERIFIED: { label: "Lịch sử chưa xác minh", tone: "danger" },
  HISTORY_TRUNCATED: { label: "Lịch sử bị cắt ngưỡng", tone: "warn" },
};

type InventoryGroupTab = "ingredients" | "packaged" | "prepared";

export const InventoryAnalyticsTab: React.FC<InventoryAnalyticsTabProps> = ({
  inventory,
  trends,
  insights,
  onRetrySection,
}) => {
  const [activeGroup, setActiveGroup] = useState<InventoryGroupTab>("ingredients");
  const [selectedForecastId, setSelectedForecastId] = useState<string | null>(null);
  const [showBacktest, setShowBacktest] = useState(false);

  const inventoryAnomalies = useMemo(() => {
    const critical = (insights.data?.anomalies ?? []).filter(
      (a) => a.severity === "CRITICAL" && /STOCK|INVENTORY|EXPIR|LOT/i.test(a.code)
    );
    return Array.from(new Map(critical.map((a) => [a.id, a])).values());
  }, [insights.data]);

  const consumptionRows = useMemo(() => {
    const rows = trends.data?.ingredientConsumptionTrends ?? [];
    const included = new Set(rows.map((row) => row.ingredientId));
    // Trends omits inactive periods. Keep current inventory figures even if Trends fails.
    const remaining = (inventory.data?.ingredientItems ?? [])
      .filter((item) => !included.has(item.ingredientId))
      .map((item) => ({
        ingredientId: item.ingredientId,
        ingredientName: item.ingredientName,
        baseUnit: item.baseUnit,
        currentPeriodQty: item.consumeQtyInPeriod,
        previousPeriodQty: null,
        growthPercent: null,
        consumeCost: item.consumeCostInPeriod,
        wasteQty: item.wasteQtyInPeriod,
        wasteCost: item.wasteCostInPeriod,
      }));
    return [...rows, ...remaining];
  }, [inventory.data, trends.data]);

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
      {insights.loading && !insights.data && (
        <p role="status" className="text-xs text-[var(--admin-muted)]">Đang kiểm tra cảnh báo kho…</p>
      )}
      {insights.error && (
        <DashboardErrorBanner message={insights.error} onRetry={() => onRetrySection("insights")} />
      )}
      {inventoryAnomalies.map((an) => (
        <div key={an.id} className={dashboardStyles.banner} data-tone="danger" role="alert">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          <div className="flex flex-col gap-1 text-xs">
            <strong>{an.title}</strong>
            <p>{an.description}</p>
            {an.code === "LOW_STOCK_RISING_DEMAND" && <p>{an.subject}</p>}
            {an.modulePath && (
              <Link to={an.modulePath} className="inline-flex items-center gap-1 font-bold hover:underline">
                Kiểm tra <ArrowRight size={11} />
              </Link>
            )}
          </div>
        </div>
      ))}
      {inventory.loading && !inventory.data && (
        <DashboardSectionSkeleton label="Đang tải phân tích tồn kho..." cards={4} />
      )}
      {inventory.error && (
        <DashboardErrorBanner
          message={inventory.error}
          onRetry={() => onRetrySection("inventory")}
        />
      )}

      {invData && (
        <>
          <DashboardKpiCards items={kpis} variant="inventory" />

          {/* 3 Business Groups (Packaged / Prepared / Ingredients) */}
          <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={dashboardStyles.pillGroup} role="tablist" aria-label="Nhóm tồn kho hiện tại">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "ingredients"}
                  className={dashboardStyles.pill}
                  data-active={activeGroup === "ingredients"}
                  onClick={() => setActiveGroup("ingredients")}
                >
                  Kho nguyên liệu ({invData.ingredientItems.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "packaged"}
                  className={dashboardStyles.pill}
                  data-active={activeGroup === "packaged"}
                  onClick={() => setActiveGroup("packaged")}
                >
                  Sản phẩm đóng gói ({invData.packagedItems.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "prepared"}
                  className={dashboardStyles.pill}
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

                <div className={dashboardStyles.tableWrap}>
                  <table className={dashboardStyles.table}>
                    <thead>
                      <tr>
                        <th className="text-left">Nguyên liệu</th>
                        <th className="text-right">Khả dụng</th>
                        <th className="text-right">Ngưỡng</th>
                        <th className="text-right">Hao hụt kỳ</th>
                        <th className="text-right">Giá trị tồn</th>
                        <th className="text-right">Đủ dùng</th>
                        <th className="text-left">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invData.ingredientItems.map((ing) => {
                        const status = stockStatus(ing.status);
                        return (
                          <tr key={ing.ingredientId}>
                            <td>
                              <div className="font-bold">{ing.ingredientName}</div>
                              {!ing.isActive && <div className="text-xs text-[var(--admin-muted)]">Ngừng sử dụng</div>}
                              {ing.nearExpiryQty > 0 && (
                                <div className="text-xs text-[var(--dash-warn-ink)]">
                                  Sắp hết hạn: {ing.nearExpiryQty} {ing.baseUnit}
                                </div>
                              )}
                              {ing.expiredQty > 0 && (
                                <div className="text-xs text-[var(--dash-danger-ink)]">
                                  Hết hạn: {ing.expiredQty} {ing.baseUnit}
                                </div>
                              )}
                            </td>
                            <td className="text-right font-bold">
                              {ing.availableQty !== null
                                ? `${ing.availableQty.toLocaleString("vi-VN")} ${ing.baseUnit}`
                                : "Lệch lô"}
                              {ing.physicalQty !== ing.availableQty && (
                                <div className="text-[11px] font-normal text-[var(--admin-muted)]">
                                  Thực tế: {ing.physicalQty.toLocaleString("vi-VN")} {ing.baseUnit}
                                </div>
                              )}
                            </td>
                            <td className="text-right">
                              {ing.minThreshold.toLocaleString("vi-VN")} {ing.baseUnit}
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
                              <span className={dashboardStyles.inventoryStatus} data-tone={status.tone}>
                                {status.label}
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
                  <div className={dashboardStyles.tableWrap}>
                    <table className={dashboardStyles.table}>
                      <thead>
                        <tr>
                          <th className="text-left">Sản phẩm</th>
                          <th className="text-right">Thực tế</th>
                          <th className="text-right">Giữ chỗ</th>
                          <th className="text-right">Khả dụng</th>
                          <th className="text-right">Ngưỡng</th>
                          <th className="text-right">Sắp hết hạn</th>
                          <th className="text-right">Giá trị tồn</th>
                          <th className="text-right">Đủ dùng</th>
                          <th className="text-left">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invData.packagedItems.map((item) => {
                          const status = stockStatus(item.status);
                          return (
                            <tr key={item.productId}>
                              <td>
                                <div className="font-bold">{item.productName}</div>
                                {!item.isActive && <div className="text-xs text-[var(--admin-muted)]">Ngừng bán</div>}
                                {item.expiredQty > 0 && (
                                  <div className="text-xs text-[var(--dash-danger-ink)]">
                                    Hết hạn: {item.expiredQty} {item.unit}
                                  </div>
                                )}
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
                                <span className={dashboardStyles.inventoryStatus} data-tone={status.tone}>
                                  {status.label}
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

                <div className={dashboardStyles.tableWrap}>
                  <table className={dashboardStyles.table}>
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
                        const status = stockStatus(item.status);
                        return (
                          <tr key={item.productId}>
                            <td>
                              <div className="font-bold">{item.productName}</div>
                              {!item.isActive && <div className="text-xs text-[var(--admin-muted)]">Ngừng bán</div>}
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
                              <span className={dashboardStyles.inventoryStatus} data-tone={status.tone}>
                                {status.label}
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

      {trends.loading && !trends.data ? (
        <div className={`${dashboardStyles.skeleton} h-56`} />
      ) : trends.error ? (
        <DashboardErrorBanner
          message={trends.error}
          onRetry={() => onRetrySection("trends")}
        />
      ) : trends.data ? (
        <>
          <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={`${dashboardStyles.heading} text-base`}>Dự báo nhu cầu tiêu hao</h3>
              {forecastList.length > 0 && (
                <select
                  aria-label="Chọn mặt hàng xem dự báo"
                  value={
                    selectedForecast
                      ? `${selectedForecast.itemType}:${selectedForecast.itemId}`
                      : ""
                  }
                  onChange={(e) => {
                    setSelectedForecastId(e.target.value);
                    setShowBacktest(false);
                  }}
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
              <div className={`${dashboardStyles.softCard} py-8 text-center text-xs text-[var(--admin-muted)]`}>
                Dữ liệu dự báo chưa khả dụng cho các mặt hàng hiện tại.
              </div>
            ) : selectedForecast.observedDays30d === 0 ? (
              <p className="text-xs text-[var(--admin-muted)]">
                Chưa đủ lịch sử tiêu hao để dự báo (0/30 ngày)
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div className={dashboardStyles.softCard}>
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Trạng thái xác thực
                    </span>
                    <div className="mt-1">
                      <span
                        className={dashboardStyles.inventoryStatus}
                        data-tone={
                          VALIDATION_LABEL[selectedForecast.validationStatus]?.tone ?? "neutral"
                        }
                      >
                        {VALIDATION_LABEL[selectedForecast.validationStatus]?.label ?? "Chưa xác định"}
                      </span>
                    </div>
                  </div>

                  <div className={dashboardStyles.softCard}>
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

                  <div className={dashboardStyles.softCard}>
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Lịch sử quan sát
                    </span>
                    <p className="text-base font-bold mt-1 tabular-nums">
                      {selectedForecast.observedDays30d} / 30 ngày
                    </p>
                  </div>

                  <div className={dashboardStyles.softCard}>
                    <span className="text-[11px] text-[var(--admin-muted)]">
                      Tồn khả dụng
                    </span>
                    <p className="text-base font-bold mt-1 tabular-nums">
                      {selectedForecast.availableStock !== null
                        ? `${selectedForecast.availableStock} ${selectedForecast.unit}`
                        : "Lệch lô"}
                    </p>
                    <p className="text-[11px] text-[var(--admin-muted)]">
                      Ngày đột biến: {selectedForecast.anomalousDays} · Tin cậy:{" "}
                      {selectedForecast.confidence === "MEDIUM" ? "Trung bình" : "Thấp"}
                    </p>
                  </div>
                </div>

                <ActualVsForecastChart item={selectedForecast} />

                <div className="border-t border-[var(--admin-line)] pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowBacktest((v) => !v)}
                    className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {showBacktest ? (
                      <>
                        Ẩn thông số dự báo <ChevronUp size={14} />
                      </>
                    ) : (
                      <>
                        Xem thông số và sai số dự báo{" "}
                        <ChevronDown size={14} />
                      </>
                    )}
                  </button>

                  {showBacktest && (
                    <div className="flex flex-col gap-2 mt-2.5">
                      <p className="text-[11px] text-[var(--admin-muted)]">
                        Phiên bản {selectedForecast.version} · Số mốc kiểm định chung:{" "}
                        {selectedForecast.commonOrigins} (cần ít nhất 7).
                        {selectedForecast.selectedWindowDays !== null &&
                          ` Kỳ trung bình đã chọn: ${selectedForecast.selectedWindowDays} ngày.`}
                      </p>
                      <div className={dashboardStyles.tableWrap}>
                        <table className={dashboardStyles.table}>
                          <thead>
                            <tr>
                              <th className="text-left">Kỳ trung bình</th>
                              <th className="text-right">Ngày quan sát</th>
                              <th className="text-right">Tổng tiêu hao</th>
                              <th className="text-right">Tốc độ/ngày</th>
                              <th className="text-right">Mẫu kiểm định</th>
                              <th className="text-right">Sai số tuyệt đối trung bình</th>
                              <th className="text-right">Sai số tuyệt đối có trọng số (%)</th>
                              <th className="text-right">Độ lệch</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedForecast.candidates.map((c) => (
                              <tr key={c.windowDays}>
                                <td className="font-bold">
                                  {c.windowDays} ngày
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

        </>
      ) : null}

      {consumptionRows.length > 0 && (
        <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
          <h3 className={`${dashboardStyles.heading} text-base`}>
            Phân tích tiêu thụ nguyên liệu (so sánh kỳ trước)
          </h3>
          <div className={dashboardStyles.tableWrap}>
            <table className={dashboardStyles.table}>
              <thead>
                <tr>
                  <th className="text-left">Nguyên liệu</th>
                  <th className="text-right">Tiêu hao kỳ này</th>
                  <th className="text-right">Tiêu hao kỳ trước</th>
                  <th className="text-right">Biến động</th>
                  <th className="text-right">Chi phí tiêu hao</th>
                  <th className="text-right">Hao hụt</th>
                </tr>
              </thead>
              <tbody>
                {consumptionRows.map((t) => (
                  <tr key={t.ingredientId}>
                    <td className="font-bold">{t.ingredientName}</td>
                    <td className="text-right">
                      {t.currentPeriodQty.toLocaleString("vi-VN")} {t.baseUnit}
                    </td>
                    <td className="text-right text-[var(--admin-muted)]">
                      {t.previousPeriodQty === null
                        ? "Chưa có dữ liệu"
                        : `${t.previousPeriodQty.toLocaleString("vi-VN")} ${t.baseUnit}`}
                    </td>
                    <td className="text-right">
                      {t.growthPercent !== null
                        ? `${t.growthPercent > 0 ? "+" : ""}${t.growthPercent.toFixed(1)}%`
                        : t.previousPeriodQty === 0 ? "Kỳ trước bằng 0" : "Chưa thể so sánh"}
                    </td>
                    <td className="text-right font-semibold">
                      {formatCurrency(t.consumeCost)}
                    </td>
                    <td className="text-right">
                      {t.wasteQty.toLocaleString("vi-VN")} {t.baseUnit} ({formatCurrency(t.wasteCost)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
