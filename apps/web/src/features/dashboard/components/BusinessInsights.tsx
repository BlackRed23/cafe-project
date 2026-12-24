import { dashboardStyles } from "../dashboard.styles";
import React, { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldAlert,
} from "lucide-react";
import type { BusinessInsightItem } from "../dashboard.types";

interface BusinessInsightsProps {
  insights: BusinessInsightItem[];
  title?: string;
  compact?: boolean;
}

const SEVERITY_LABEL: Record<BusinessInsightItem["severity"], { label: string; tone: "danger" | "warn" | "info" }> = {
  CRITICAL: { label: "Nghiêm trọng", tone: "danger" },
  WARNING: { label: "Cảnh báo", tone: "warn" },
  INFO: { label: "Thông tin", tone: "info" },
};

const TYPE_LABEL: Record<BusinessInsightItem["type"], string> = {
  DATA_QUALITY: "Chất lượng dữ liệu",
  FINANCE: "Tài chính",
  PRODUCT: "Sản phẩm",
  INVENTORY: "Tồn kho",
  TREND: "Xu hướng",
};

export const BusinessInsights: React.FC<BusinessInsightsProps> = ({
  insights,
  title = "Nhận định kinh doanh có bằng chứng",
  compact = true,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggle = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <section className={`${dashboardStyles.card} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`${dashboardStyles.heading} text-base`}>{title}</h3>
        </div>
        <span className={dashboardStyles.badge} data-tone="neutral">
          {insights.length} nhận định
        </span>
      </div>

      {insights.length === 0 ? (
        <div className={`${dashboardStyles.softCard} text-center text-xs text-[var(--admin-muted)] py-8`}>
          Chưa phát hiện nhận định nổi bật hoặc cảnh báo bất thường trong kỳ đã chọn.
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {insights.map((ins) => {
            const sev = SEVERITY_LABEL[ins.severity];
            const isOpen = !compact || Boolean(expandedIds[ins.id]);
            const Icon =
              ins.severity === "CRITICAL"
                ? ShieldAlert
                : ins.severity === "WARNING"
                  ? AlertTriangle
                  : Info;

            return (
              <article key={ins.id} className={`${dashboardStyles.softCard} flex flex-col gap-2`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <Icon size={16} className="mt-0.5 shrink-0 text-[var(--admin-accent)]" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 mb-1">
                        <span className={dashboardStyles.badge} data-tone={sev.tone}>
                          {sev.label}
                        </span>
                        <span className={dashboardStyles.badge} data-tone="neutral">
                          {TYPE_LABEL[ins.type]}
                        </span>
                        <span className="text-[11px] text-[var(--admin-muted)]">
                          {ins.period}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-[var(--admin-ink)]">
                        {ins.title}
                      </h4>
                    </div>
                  </div>

                  {compact && (
                    <button
                      type="button"
                      onClick={() => toggle(ins.id)}
                      className="text-xs font-semibold text-[var(--admin-primary)] inline-flex items-center gap-1 shrink-0"
                    >
                      {isOpen ? (
                        <>
                          Thu gọn <ChevronUp size={13} />
                        </>
                      ) : (
                        <>
                          Bằng chứng <ChevronDown size={13} />
                        </>
                      )}
                    </button>
                  )}
                </div>

                {isOpen && (
                  <div className="grid gap-2 pt-2 mt-1 border-t border-[var(--admin-line)] text-xs sm:grid-cols-2">
                    <div>
                      <span className="font-semibold text-[var(--admin-muted)]">Đối tượng: </span>
                      <span>{ins.subject}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[var(--admin-muted)]">Giá trị hiện tại: </span>
                      <span className="font-semibold">{ins.currentValue}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[var(--admin-muted)]">Đối chiếu / Ngưỡng: </span>
                      <span>{ins.benchmarkValue} ({ins.threshold})</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[var(--admin-muted)]">Nguồn dữ liệu: </span>
                      <span>{ins.dataSource}</span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="font-semibold text-[var(--admin-muted)]">Điều kiện phát hiện: </span>
                      <code className="text-[11px]">{ins.formulaOrCondition}</code>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="font-semibold text-[var(--admin-muted)]">Giới hạn dữ liệu: </span>
                      <span className="text-[var(--admin-muted)]">{ins.limitation}</span>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div>
                        <span className="font-semibold text-[var(--admin-primary)]">Đề xuất kiểm tra: </span>
                        <span>{ins.recommendedCheck}</span>
                      </div>
                      {ins.modulePath && (
                        <Link
                          to={ins.modulePath}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[var(--admin-primary)] hover:underline shrink-0"
                        >
                          Mở module liên quan <ArrowRight size={12} />
                        </Link>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
