import { dashboardStyles } from "../dashboard.styles";
import React from "react";
import { formatCurrency } from "../../../utils/formatCurrency";
import type {
  DailyFinancialPoint,
  ForecastItemSummary,
  RevenueCompositionItem,
  TrendDailyPoint,
} from "../dashboard.types";

const formatShortVnd = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${sign}${Math.round(abs)}`;
};

const shortDate = (iso: string) => iso.slice(5); // MM-DD

interface RevenueTrendChartProps {
  data: TrendDailyPoint[];
  title: string;
  showMovingAverages?: boolean;
  embedded?: boolean;
}

export const RevenueTrendChart: React.FC<RevenueTrendChartProps> = ({
  data,
  title,
  showMovingAverages = false,
  embedded = false,
}) => {
  const surface = embedded ? "min-w-0" : dashboardStyles.card;

  if (data.length === 0 || data.every((d) => !d.hasTransactions)) {
    return (
      <div className={surface}>
        <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
        <div className="py-12 text-center text-xs text-[var(--admin-muted)]">
          Chưa có giao dịch trong kỳ đã chọn.
        </div>
      </div>
    );
  }

  const W = 680;
  const H = 240;
  const padL = 56;
  const padR = 18;
  const padT = 16;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const allVals = data.flatMap((d) => [
    d.recognizedRevenue,
    d.grossProfit,
    ...(showMovingAverages
      ? [d.ma7Revenue ?? 0, d.ma14Revenue ?? 0, d.ma30Revenue ?? 0]
      : []),
  ]);
  const minVal = Math.min(0, ...allVals);
  const maxVal = Math.max(1000, ...allVals);
  const range = maxVal - minVal || 1;

  const xAt = (idx: number) =>
    data.length === 1 ? padL + innerW / 2 : padL + (idx / (data.length - 1)) * innerW;
  const yAt = (val: number) => padT + ((maxVal - val) / range) * innerH;
  const zeroY = yAt(0);

  const buildPath = (getter: (pt: TrendDailyPoint) => number | null): string => {
    let d = "";
    let started = false;
    data.forEach((pt, idx) => {
      const val = getter(pt);
      if (val === null) {
        started = false;
        return;
      }
      d += `${started ? "L" : "M"} ${xAt(idx).toFixed(1)} ${yAt(val).toFixed(1)} `;
      started = true;
    });
    return d.trim();
  };

  const yTicks = 4;
  const tickValues = Array.from({ length: yTicks + 1 }, (_, i) => minVal + (range * i) / yTicks);
  const labelStep = Math.max(1, Math.ceil(data.length / 7));

  return (
    <section className={`${surface} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 inline-block bg-[var(--dash-revenue)]" /> Doanh thu SP
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 inline-block bg-[var(--dash-profit)]" /> Lãi gộp
          </span>
          {showMovingAverages && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 inline-block bg-[var(--dash-ma7)]" /> MA7
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 inline-block bg-[var(--dash-ma14)]" /> MA14
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 inline-block bg-[var(--dash-ma30)]" /> MA30
              </span>
            </>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className={dashboardStyles.chart}
          role="img"
          aria-label={title}
        >
          {tickValues.map((val, i) => {
            const y = yAt(val);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  x2={W - padR}
                  y1={y}
                  y2={y}
                  stroke="var(--admin-line)"
                  strokeDasharray={val === 0 ? undefined : "3 3"}
                  strokeOpacity={val === 0 ? 0.9 : 0.45}
                />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--admin-muted)"
                >
                  {formatShortVnd(val)}
                </text>
              </g>
            );
          })}

          {minVal < 0 && (
            <line
              x1={padL}
              x2={W - padR}
              y1={zeroY}
              y2={zeroY}
              stroke="var(--admin-ink)"
              strokeOpacity={0.5}
              strokeWidth={1.2}
            />
          )}

          <path
            d={buildPath((d) => d.recognizedRevenue)}
            fill="none"
            stroke="var(--dash-revenue)"
            strokeWidth={2.2}
          />
          <path
            d={buildPath((d) => d.grossProfit)}
            fill="none"
            stroke="var(--dash-profit)"
            strokeWidth={2}
          />

          {showMovingAverages && (
            <>
              <path
                d={buildPath((d) => d.ma7Revenue)}
                fill="none"
                stroke="var(--dash-ma7)"
                strokeWidth={1.6}
                strokeDasharray="4 2"
              />
              <path
                d={buildPath((d) => d.ma14Revenue)}
                fill="none"
                stroke="var(--dash-ma14)"
                strokeWidth={1.5}
                strokeDasharray="6 3"
              />
              <path
                d={buildPath((d) => d.ma30Revenue)}
                fill="none"
                stroke="var(--dash-ma30)"
                strokeWidth={1.5}
                strokeDasharray="2 2"
              />
            </>
          )}

          {data.map((pt, idx) => {
            const cx = xAt(idx);
            return (
              <g key={pt.date}>
                {idx % labelStep === 0 || idx === data.length - 1 ? (
                  <text
                    x={cx}
                    y={H - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--admin-muted)"
                  >
                    {shortDate(pt.date)}
                  </text>
                ) : null}
                {pt.hasTransactions && (
                  <>
                    <circle
                      cx={cx}
                      cy={yAt(pt.recognizedRevenue)}
                      r={3}
                      fill="var(--dash-revenue)"
                    />
                    <circle
                      cx={cx}
                      cy={yAt(pt.grossProfit)}
                      r={2.5}
                      fill="var(--dash-profit)"
                    />
                  </>
                )}
                <rect
                  x={cx - Math.max(8, innerW / (data.length * 2))}
                  y={padT}
                  width={Math.max(16, innerW / data.length)}
                  height={innerH}
                  fill="transparent"
                >
                  <title>
                    {`${pt.date} | Doanh thu: ${formatCurrency(pt.recognizedRevenue)} | Lãi gộp: ${formatCurrency(pt.grossProfit)} | SL: ${pt.soldQuantity}`}
                  </title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
};

export const DailyFinanceGroupedBarChart: React.FC<{
  data: DailyFinancialPoint[];
  title: string;
}> = ({ data, title }) => {
  if (data.length === 0 || data.every((d) => !d.hasTransactions)) {
    return (
      <div className={dashboardStyles.card}>
        <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
        <div className="py-10 text-center text-xs text-[var(--admin-muted)]">
          Chưa có giao dịch trong kỳ đã chọn.
        </div>
      </div>
    );
  }

  const bucketSize = data.length > 14 ? Math.ceil(data.length / 14) : 1;
  const display =
    bucketSize === 1
      ? data.map((d) => ({
          key: d.date,
          label: shortDate(d.date),
          rangeLabel: d.date,
          recognizedRevenue: d.recognizedRevenue,
          cogs: d.cogs,
          grossProfit: d.grossProfit,
        }))
      : Array.from({ length: Math.ceil(data.length / bucketSize) }, (_, i) => {
          const slice = data.slice(i * bucketSize, (i + 1) * bucketSize);
          const first = slice[0]!;
          const last = slice[slice.length - 1]!;
          return {
            key: `${first.date}_${last.date}`,
            label: shortDate(first.date),
            rangeLabel: first.date === last.date ? first.date : `${first.date} → ${last.date}`,
            recognizedRevenue: slice.reduce((s, d) => s + d.recognizedRevenue, 0),
            cogs: slice.reduce((s, d) => s + d.cogs, 0),
            grossProfit: slice.reduce((s, d) => s + d.grossProfit, 0),
          };
        });

  const W = 680;
  const H = 240;
  const padL = 56;
  const padR = 16;
  const padT = 14;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const allVals = display.flatMap((d) => [d.recognizedRevenue, d.cogs, d.grossProfit]);
  const minVal = Math.min(0, ...allVals);
  const maxVal = Math.max(1000, ...allVals);
  const range = maxVal - minVal || 1;
  const yAt = (v: number) => padT + ((maxVal - v) / range) * innerH;
  const zeroY = yAt(0);
  const groupW = innerW / display.length;
  const barW = Math.max(4, Math.min(12, (groupW - 8) / 3));

  return (
    <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
          {bucketSize > 1 && (
            <p className="text-[11px] text-[var(--admin-muted)]">
              Tổng hợp {data.length} ngày ({bucketSize} ngày/cột)
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[var(--dash-revenue)] inline-block" /> Doanh thu SP
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[var(--dash-cogs)] inline-block" /> Giá vốn (COGS)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[var(--dash-profit)] inline-block" /> Lãi gộp
          </span>
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className={dashboardStyles.chart} role="img" aria-label={title}>
          <line x1={padL} x2={W - padR} y1={zeroY} y2={zeroY} stroke="var(--admin-line)" />
          {[minVal, (minVal + maxVal) / 2, maxVal].map((v, i) => (
            <text
              key={i}
              x={padL - 8}
              y={yAt(v) + 3}
              textAnchor="end"
              fontSize="10"
              fill="var(--admin-muted)"
            >
              {formatShortVnd(v)}
            </text>
          ))}

          {display.map((pt, idx) => {
            const gx = padL + idx * groupW + (groupW - barW * 3 - 4) / 2;
            const series: Array<[string, number, string]> = [
              ["Doanh thu SP", pt.recognizedRevenue, "var(--dash-revenue)"],
              ["Giá vốn", pt.cogs, "var(--dash-cogs)"],
              ["Lãi gộp", pt.grossProfit, "var(--dash-profit)"],
            ];
            return (
              <g key={pt.key}>
                {series.map(([label, val, fill], sIdx) => {
                  const yTop = val >= 0 ? yAt(val) : zeroY;
                  const h = Math.max(val === 0 ? 0 : 2, Math.abs(yAt(val) - zeroY));
                  return (
                    <rect
                      key={label}
                      x={gx + sIdx * (barW + 2)}
                      y={yTop}
                      width={barW}
                      height={h}
                      rx={1.5}
                      fill={fill}
                    >
                      <title>{`${pt.rangeLabel} · ${label}: ${formatCurrency(val)}`}</title>
                    </rect>
                  );
                })}
                {idx % Math.max(1, Math.ceil(display.length / 7)) === 0 ||
                idx === display.length - 1 ? (
                  <text
                    x={padL + idx * groupW + groupW / 2}
                    y={H - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--admin-muted)"
                  >
                    {pt.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
};

export const RevenueCompositionDonut: React.FC<{
  items: RevenueCompositionItem[];
  title?: string;
}> = ({ items, title = "Cơ cấu doanh thu theo loại sản phẩm" }) => {
  const total = items.reduce((s, i) => s + i.revenue, 0);
  const colors: Record<RevenueCompositionItem["key"], string> = {
    PREPARED: "var(--dash-profit)",
    PACKAGED: "var(--dash-revenue)",
    UNCLASSIFIED: "var(--admin-muted)",
  };

  if (total <= 0) {
    return (
      <section className={dashboardStyles.card}>
        <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
        <div className="py-10 text-center text-xs text-[var(--admin-muted)]">
          Chưa có doanh thu ghi nhận trong kỳ để phân tích cơ cấu.
        </div>
      </section>
    );
  }

  const R = 52;
  const C = 2 * Math.PI * R;
  const segments = items
    .filter((i) => i.revenue > 0)
    .reduce<Array<{ item: RevenueCompositionItem; frac: number; dash: number; offset: number }>>(
      (acc, item) => {
        const frac = item.revenue / total;
        const dash = frac * C;
        const prev = acc[acc.length - 1];
        const segOffset = prev ? prev.offset + prev.dash : 0;
        acc.push({ item, frac, dash, offset: segOffset });
        return acc;
      },
      []
    );

  return (
    <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
      <div>
        <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
      </div>
      <div className="flex flex-col sm:flex-row items-center gap-5">
        <svg width="144" height="144" viewBox="0 0 144 144" role="img" aria-label={title} className="shrink-0">
          <circle cx="72" cy="72" r={R} fill="none" stroke="var(--admin-soft)" strokeWidth="18" />
          {segments.map(({ item, frac, dash, offset: segOffset }) => (
            <circle
              key={item.key}
              cx="72"
              cy="72"
              r={R}
              fill="none"
              stroke={colors[item.key]}
              strokeWidth="18"
              strokeDasharray={`${dash} ${C - dash}`}
              strokeDashoffset={-segOffset}
              transform="rotate(-90 72 72)"
            >
              <title>{`${item.label}: ${formatCurrency(item.revenue)} (${(frac * 100).toFixed(1)}%)`}</title>
            </circle>
          ))}
          <text x="72" y="69" textAnchor="middle" fontSize="11" fill="var(--admin-muted)">
            Tổng SP
          </text>
          <text x="72" y="85" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--admin-ink)">
            {formatShortVnd(total)}
          </text>
        </svg>

        <div className="flex flex-col gap-2.5 flex-1 w-full">
          {items.map((item) => (
            <div key={item.key} className={`${dashboardStyles.softCard} flex items-center justify-between gap-2 py-2`}>
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-3 h-3 rounded-xs shrink-0"
                  style={{ background: colors[item.key] }}
                />
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">{item.label}</p>
                  <p className="text-[11px] text-[var(--admin-muted)]">
                    COGS: {formatCurrency(item.cogs)} · Margin:{" "}
                    {item.marginPercent !== null ? `${item.marginPercent.toFixed(1)}%` : "N/A"}
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-xs font-bold">{formatCurrency(item.revenue)}</p>
                <p className="text-[11px] text-[var(--admin-muted)]">
                  {item.sharePercent !== null ? `${item.sharePercent.toFixed(1)}%` : "0%"}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export const ActualVsForecastChart: React.FC<{
  item: ForecastItemSummary;
}> = ({ item }) => {
  const series = item.recentSeries;
  const observedPoints = series.filter((p) => p.actual !== null);

  if (observedPoints.length === 0) {
    return (
      <div className={`${dashboardStyles.softCard} py-8 text-center text-xs text-[var(--admin-muted)]`}>
        Chưa có dữ liệu tiêu hao thực tế trong 30 ngày kinh doanh gần nhất cho {item.name}.
      </div>
    );
  }

  const W = 640;
  const H = 190;
  const padL = 48;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxVal = Math.max(
    1,
    ...series.flatMap((p) => [p.actual ?? 0, p.ma7 ?? 0, p.forecastRate ?? 0])
  );
  const xAt = (idx: number) =>
    series.length === 1 ? padL + innerW / 2 : padL + (idx / (series.length - 1)) * innerW;
  const yAt = (v: number) => padT + ((maxVal - v) / maxVal) * innerH;

  const forecastRate = item.dailyRate ?? item.referenceDailyRate;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={dashboardStyles.chart}
        role="img"
        aria-label={`Thực tế và dự báo nhu cầu ${item.name}`}
      >
        {[0, maxVal / 2, maxVal].map((v, i) => (
          <g key={i}>
            <line
              x1={padL}
              x2={W - padR}
              y1={yAt(v)}
              y2={yAt(v)}
              stroke="var(--admin-line)"
              strokeOpacity={0.4}
              strokeDasharray="3 3"
            />
            <text x={padL - 6} y={yAt(v) + 3} textAnchor="end" fontSize="10" fill="var(--admin-muted)">
              {v.toFixed(v >= 10 ? 0 : 1)}
            </text>
          </g>
        ))}

        {forecastRate !== null && (
          <line
            x1={padL}
            x2={W - padR}
            y1={yAt(forecastRate)}
            y2={yAt(forecastRate)}
            stroke="var(--dash-ma7)"
            strokeWidth={1.8}
            strokeDasharray="6 3"
          />
        )}

        {series.map((pt, idx) => {
          const cx = xAt(idx);
          const barW = Math.max(4, innerW / series.length - 3);
          return (
            <g key={pt.day}>
              {pt.actual === 0 && (
                <circle cx={cx} cy={yAt(0)} r={3} fill="var(--dash-revenue)">
                  <title>{`${pt.day}: Tiêu hao thực tế 0 ${item.unit}`}</title>
                </circle>
              )}
              {pt.actual !== null && pt.actual > 0 && (
                <rect
                  x={cx - barW / 2}
                  y={yAt(pt.actual)}
                  width={barW}
                  height={Math.max(2, yAt(0) - yAt(pt.actual))}
                  rx={1.5}
                  fill="var(--dash-revenue)"
                >
                  <title>{`${pt.day}: Tiêu hao thực tế ${pt.actual} ${item.unit}`}</title>
                </rect>
              )}
              {idx % 5 === 0 || idx === series.length - 1 ? (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize="9.5" fill="var(--admin-muted)">
                  {shortDate(pt.day)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <p className="text-[11px] text-[var(--admin-muted)]">
        Cột là lượng tiêu hao thực tế. Chấm biểu thị 0, khoảng trống là ngày chưa có dữ liệu.
        {forecastRate !== null && (item.dailyRate === null
          ? " Đường đứt nét là mức tham khảo."
          : " Đường đứt nét là mức dự báo.")}
      </p>
    </div>
  );
};
