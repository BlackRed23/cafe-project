import { dashboardStyles } from "../dashboard.styles";
import React from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Boxes, Coffee, FlaskConical } from "lucide-react";
import type { OverviewAnalyticsResponse } from "../dashboard.types";

interface InventoryRiskPanelProps {
  snapshot: OverviewAnalyticsResponse["operationsSnapshot"];
}

export const InventoryRiskPanel: React.FC<InventoryRiskPanelProps> = ({ snapshot }) => {
  const hasAlerts =
    snapshot.packagedOutOfStock +
      snapshot.packagedLowStock +
      snapshot.preparedUnavailable +
      snapshot.ingredientOutOfStock +
      snapshot.ingredientLowStock >
    0;

  const groups: Array<{
    title: string;
    icon: typeof Boxes;
    metrics: Array<{ label: string; val: number | string; names?: string[]; danger?: boolean; warn?: boolean }>;
    link: string;
    linkText: string;
    asChips?: boolean;
  }> = [
    {
      title: "Kho sản phẩm đóng gói",
      icon: Boxes,
      metrics: [
        { label: "Hết tồn khả dụng", val: snapshot.packagedOutOfStock, names: snapshot.packagedOutOfStockNames, danger: snapshot.packagedOutOfStock > 0 },
        { label: "Dưới ngưỡng tối thiểu", val: snapshot.packagedLowStock, names: snapshot.packagedLowStockNames, warn: snapshot.packagedLowStock > 0 },
      ],
      link: "/admin/inventory",
      linkText: "Xem kho sản phẩm",
    },
    {
      title: "Khả năng pha chế",
      icon: Coffee,
      metrics: [
        { label: "Món không thể pha", val: snapshot.preparedUnavailable,
          danger: snapshot.preparedUnavailable > 0,
          names: snapshot.unavailableDrinks.map(({ productName, limitingIngredientName }) =>
            limitingIngredientName ? `${productName} · Thiếu: ${limitingIngredientName}` : productName
          ), },
        { label: "Món có thể pha", val: `${snapshot.preparedReady}/${snapshot.preparedActive}`, danger: false },
      ],
      link: "/admin/products",
      linkText: "Xem công thức & SP",
    },
    {
      title: "Kho nguyên liệu",
      icon: FlaskConical,
      metrics: [
        { label: "Hết tồn khả dụng", val: snapshot.ingredientOutOfStock, names: snapshot.ingredientOutOfStockNames, danger: snapshot.ingredientOutOfStock > 0 },
        { label: "Dưới ngưỡng tối thiểu", val: snapshot.ingredientLowStock, names: snapshot.ingredientLowStockNames, warn: snapshot.ingredientLowStock > 0 },
      ],
      link: "/admin/ingredients",
      linkText: "Xem kho nguyên liệu",
      asChips: true,
    },
  ];

  return (
    <section className={`${dashboardStyles.overviewSurface} flex flex-col gap-3 p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`${dashboardStyles.heading} text-base flex items-center gap-2`}>
            <AlertTriangle size={16} className="text-[var(--admin-accent)]" />
            Cảnh báo tồn kho hiện tại & khả năng phục vụ
          </h3>
          <p className="text-xs text-[var(--admin-muted)]">
            Cập nhật {new Date(snapshot.snapshotAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}.
            Kiểm tra kho trước khi yêu cầu nhập hàng.
          </p>
        </div>
        <Link
          to="/admin/purchase-requests"
          className={
            hasAlerts
              ? "inline-flex items-center gap-1.5 rounded-lg border border-[var(--admin-primary)]/35 bg-[var(--admin-primary)]/15 px-3 py-1.5 text-xs font-semibold text-[var(--admin-primary)] hover:bg-[var(--admin-primary)]/25 transition-colors"
              : "text-xs font-bold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1"
          }
        >
          Yêu cầu nhập hàng <ArrowRight size={12} />
        </Link>
      </div>

      <div className="grid divide-y divide-[var(--admin-line)] md:grid-cols-3 md:divide-x md:divide-y-0">
        {groups.map((g) => {
          const Icon = g.icon;
          const warningItems = g.metrics.flatMap((m) => m.names ?? []);
          return (
            <div key={g.title} className="flex min-w-0 flex-col gap-3 py-3 first:pt-0 last:pb-0 md:px-4 md:py-0 md:first:pl-0 md:last:pr-0">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Icon size={14} className="shrink-0 text-[var(--admin-accent)]" />
                {g.title}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {g.metrics.map((m) => {
                  const isAlert = Boolean(m.danger || m.warn);
                  const isZero = m.val === 0;
                  return (
                    <div
                      key={m.label}
                      className={`flex min-w-0 flex-col rounded-lg border px-3 py-2.5 ${
                        isAlert
                          ? "border-rose-500/30 bg-rose-500/[0.08]"
                          : "border-transparent bg-[var(--admin-soft)]"
                      }`}
                    >
                      <span className="text-[11px] font-medium text-[var(--admin-muted)]">{m.label}</span>
                      <span
                        className={`mt-1 text-xl font-bold tabular-nums ${
                          isAlert
                            ? "text-rose-400"
                            : isZero
                              ? "text-[var(--admin-muted)]"
                              : "text-[var(--admin-ink)]"
                        }`}
                      >
                        {m.val}
                      </span>
                    </div>
                  );
                })}
              </div>
              {warningItems.length > 0 ? (
                g.asChips ? (
                  <div className="flex flex-wrap gap-1.5">
                    {warningItems.slice(0, 6).map((name, index) => (
                      <span
                        key={index}
                        className="inline-flex items-center rounded-md border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-xs font-medium text-rose-300"
                      >
                        {name}
                      </span>
                    ))}
                    {warningItems.length > 6 && (
                      <span className="inline-flex items-center rounded-md border border-[var(--admin-line)] bg-[var(--admin-soft)] px-2 py-0.5 text-xs font-medium text-[var(--admin-muted)]">
                        +{warningItems.length - 6} khác
                      </span>
                    )}
                  </div>
                ) : (
                  <ul className="list-disc list-inside space-y-1.5 rounded-lg border border-rose-500/20 bg-rose-500/[0.06] px-3 py-2 text-xs text-[var(--admin-ink)] break-words">
                    {warningItems.map((name, index) => (
                      <li key={index}>{name}</li>
                    ))}
                  </ul>
                )
              ) : (
                <p className="text-xs text-[var(--admin-muted)]">Ổn định · Không có cảnh báo</p>
              )}
              <Link
                to={g.link}
                className="text-xs font-semibold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1 mt-auto pt-1"
              >
                {g.linkText} <ArrowRight size={12} />
              </Link>
            </div>
          );
        })}
      </div>
    </section>
  );
};
