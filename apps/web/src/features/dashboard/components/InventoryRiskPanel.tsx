import React from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Boxes, Coffee, FlaskConical } from "lucide-react";
import type { OverviewAnalyticsResponse } from "../dashboard.types";

interface InventoryRiskPanelProps {
  snapshot: OverviewAnalyticsResponse["operationsSnapshot"];
}

export const InventoryRiskPanel: React.FC<InventoryRiskPanelProps> = ({ snapshot }) => {

  const groups: Array<{
    title: string;
    icon: typeof Boxes;
    metrics: Array<{ label: string; val: number | string; danger?: boolean; warn?: boolean }>;
    link: string;
    linkText: string;
  }> = [
    {
      title: "Kho sản phẩm đóng gói",
      icon: Boxes,
      metrics: [
        { label: "Hết tồn khả dụng", val: snapshot.packagedOutOfStock, danger: snapshot.packagedOutOfStock > 0 },
        { label: "Dưới ngưỡng tối thiểu", val: snapshot.packagedLowStock, warn: snapshot.packagedLowStock > 0 },
      ],
      link: "/admin/inventory",
      linkText: "Xem kho sản phẩm",
    },
    {
      title: "Khả năng pha chế",
      icon: Coffee,
      metrics: [
        { label: "Món không thể pha", val: snapshot.preparedUnavailable, danger: snapshot.preparedUnavailable > 0 },
        { label: "Món có thể pha", val: `${snapshot.preparedReady}/${snapshot.preparedActive}`, danger: false },
      ],
      link: "/admin/products",
      linkText: "Xem công thức & SP",
    },
    {
      title: "Kho nguyên liệu",
      icon: FlaskConical,
      metrics: [
        { label: "Hết tồn khả dụng", val: snapshot.ingredientOutOfStock, danger: snapshot.ingredientOutOfStock > 0 },
        { label: "Dưới ngưỡng tối thiểu", val: snapshot.ingredientLowStock, warn: snapshot.ingredientLowStock > 0 },
      ],
      link: "/admin/ingredients",
      linkText: "Xem kho nguyên liệu",
    },
  ];

  return (
    <section className="dash-card flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="dash-heading text-base flex items-center gap-2">
            <AlertTriangle size={16} className="text-[var(--admin-accent)]" />
            Cảnh báo tồn kho hiện tại & khả năng phục vụ
          </h3>
          <p className="text-xs text-[var(--admin-muted)]">
            Sản phẩm đang bán trong danh mục: {snapshot.activeProducts}/{snapshot.totalProducts}
          </p>
        </div>
        <Link
          to="/admin/purchase-requests"
          className="text-xs font-bold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1"
        >
          Yêu cầu nhập hàng <ArrowRight size={12} />
        </Link>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {groups.map((g) => {
          const Icon = g.icon;
          return (
            <div key={g.title} className="dash-card-soft flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <Icon size={14} className="text-[var(--admin-accent)]" />
                  {g.title}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {g.metrics.map((m) => (
                  <div key={m.label} className="flex flex-col">
                    <span className="text-[11px] text-[var(--admin-muted)]">{m.label}</span>
                    <span
                      className={`text-lg font-bold tabular-nums ${
                        m.danger
                          ? "text-[var(--dash-danger-ink)]"
                          : m.warn
                            ? "text-[var(--dash-warn-ink)]"
                            : "text-[var(--admin-ink)]"
                      }`}
                    >
                      {m.val}
                    </span>
                  </div>
                ))}
              </div>
              <Link
                to={g.link}
                className="text-xs font-semibold text-[var(--admin-primary)] hover:underline inline-flex items-center gap-1 pt-1 border-t border-[var(--admin-line)]"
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
