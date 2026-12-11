import React from "react";
import { formatCurrency } from "../../../utils/formatCurrency";
import type { ProductAnalyticsResponse, ProductPerformanceRow } from "../dashboard.types";

export const ProductAbcChart: React.FC<{
  abcAnalysis: ProductAnalyticsResponse["abcAnalysis"];
  products: ProductPerformanceRow[];
}> = ({ abcAnalysis, products }) => {
  const sold = products.filter((p) => p.recognizedRevenue > 0).slice(0, 12);

  if (abcAnalysis.status !== "AVAILABLE" || sold.length === 0) {
    return (
      <section className="dash-card">
        <h3 className="dash-heading text-base">Biểu đồ Pareto — Phân tích ABC theo doanh thu</h3>
        <div className="py-10 text-center text-xs text-[var(--admin-muted)]">
          Chưa đủ dữ liệu doanh thu ghi nhận trong kỳ để phân nhóm ABC.
        </div>
      </section>
    );
  }

  const W = 680;
  const H = 250;
  const padL = 56;
  const padR = 44;
  const padT = 18;
  const padB = 56;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxRev = Math.max(1000, ...sold.map((s) => s.recognizedRevenue));
  const barSlot = innerW / sold.length;
  const barW = Math.max(14, Math.min(34, barSlot - 10));

  const xCenter = (idx: number) => padL + idx * barSlot + barSlot / 2;
  const yRev = (val: number) => padT + ((maxRev - val) / maxRev) * innerH;
  const yPct = (pct: number) => padT + ((100 - pct) / 100) * innerH;

  const curvePath = sold
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xCenter(idx).toFixed(1)} ${yPct(p.cumulativeRevenueSharePercent).toFixed(1)}`)
    .join(" ");

  const classFill: Record<string, string> = {
    A: "var(--dash-profit)",
    B: "var(--dash-revenue)",
    C: "var(--admin-muted)",
  };

  return (
    <section className="dash-card flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="dash-heading text-base">Biểu đồ Pareto — Phân tích ABC</h3>
          <p className="text-xs text-[var(--admin-muted)]">{abcAnalysis.boundaryRule}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
          {abcAnalysis.groups.map((g) => (
            <span
              key={g.abcClass}
              className="dash-badge"
              data-tone={g.abcClass === "A" ? "ok" : g.abcClass === "B" ? "warn" : "neutral"}
            >
              Nhóm {g.abcClass}: {g.productCount} SP ({g.revenueSharePercent.toFixed(1)}%)
            </span>
          ))}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="dash-chart-svg"
          role="img"
          aria-label="Biểu đồ Pareto phân tích ABC sản phẩm"
        >
          {/* 80% and 95% reference lines */}
          {[80, 95].map((pct) => (
            <g key={pct}>
              <line
                x1={padL}
                x2={W - padR}
                y1={yPct(pct)}
                y2={yPct(pct)}
                stroke="var(--admin-accent)"
                strokeDasharray="4 3"
                strokeOpacity={0.65}
              />
              <text
                x={W - padR + 5}
                y={yPct(pct) + 3}
                fontSize="10"
                fill="var(--admin-accent)"
                fontWeight="700"
              >
                {pct}%
              </text>
            </g>
          ))}

          {/* Left Y labels */}
          {[0, maxRev / 2, maxRev].map((v, i) => (
            <text
              key={i}
              x={padL - 8}
              y={yRev(v) + 3}
              textAnchor="end"
              fontSize="10"
              fill="var(--admin-muted)"
            >
              {v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}tr` : `${Math.round(v / 1000)}k`}
            </text>
          ))}

          {/* Bars */}
          {sold.map((p, idx) => {
            const cx = xCenter(idx);
            const h = Math.max(2, yRev(0) - yRev(p.recognizedRevenue));
            const shortName =
              p.productName.length > 12 ? `${p.productName.slice(0, 11)}…` : p.productName;
            return (
              <g key={p.productId}>
                <rect
                  x={cx - barW / 2}
                  y={yRev(p.recognizedRevenue)}
                  width={barW}
                  height={h}
                  rx={2}
                  fill={classFill[p.abcClass] || "var(--admin-muted)"}
                >
                  <title>
                    {`${p.productName} (Nhóm ${p.abcClass}) · Doanh thu: ${formatCurrency(p.recognizedRevenue)} (${p.revenueSharePercent.toFixed(1)}%) · Tích lũy: ${p.cumulativeRevenueSharePercent.toFixed(1)}%`}
                  </title>
                </rect>
                <text
                  x={cx}
                  y={H - 22}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="var(--admin-ink)"
                >
                  {shortName}
                </text>
                <text
                  x={cx}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--admin-muted)"
                >
                  {p.abcClass} · {p.revenueSharePercent.toFixed(0)}%
                </text>
              </g>
            );
          })}

          {/* Cumulative line */}
          <path d={curvePath} fill="none" stroke="var(--dash-ma7)" strokeWidth={2.2} />
          {sold.map((p, idx) => (
            <circle
              key={`pt-${p.productId}`}
              cx={xCenter(idx)}
              cy={yPct(p.cumulativeRevenueSharePercent)}
              r={3.5}
              fill="var(--dash-ma7)"
            >
              <title>{`Tích lũy sau ${p.productName}: ${p.cumulativeRevenueSharePercent.toFixed(1)}%`}</title>
            </circle>
          ))}
        </svg>
      </div>
    </section>
  );
};
