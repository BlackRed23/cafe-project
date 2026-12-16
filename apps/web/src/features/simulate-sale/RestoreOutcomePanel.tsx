import { useState } from "react";
import {
  formatQuantityWithUnit,
  getAgentEvaluationPresentation,
  getExecutionStatusLabel,
  getStockAfterLabel,
  getStockKindShortLabel,
  type RestoreAgentTone,
  type RestoreBatchOutcome,
  type RestoreItemExecutionStatus,
} from "./simulateSaleRestore.presentation";

const TONE_CLASS: Record<RestoreAgentTone, string> = {
  success: "text-[light-dark(#1e6b48,#8ad1a8)]",
  warning: "text-[light-dark(#9a5b13,#e6b06b)]",
  danger: "text-[light-dark(#a61d3a,#f29ca8)]",
  neutral: "text-[var(--admin-muted)]",
};

const EXECUTION_STATUS_CLASS: Record<RestoreItemExecutionStatus, string> = {
  CONFIRMED: "text-[light-dark(#1e6b48,#8ad1a8)]",
  CONFIRMED_FAILED: "text-[light-dark(#a61d3a,#f29ca8)]",
  UNCONFIRMED: "text-[light-dark(#9a5b13,#e6b06b)]",
  NOT_EXECUTED: "text-[var(--admin-muted)]",
};

interface RestoreOutcomePanelProps {
  outcome: RestoreBatchOutcome;
  onClose: () => void;
  defaultExpanded?: boolean;
}

export function RestoreOutcomePanel({
  outcome,
  onClose,
  defaultExpanded = false,
}: RestoreOutcomePanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const hasIssues =
    outcome.confirmedFailedCount > 0 ||
    outcome.unconfirmedCount > 0 ||
    outcome.notExecutedCount > 0;

  const headlineToneClass = !hasIssues
    ? TONE_CLASS.success
    : outcome.confirmedCount > 0
      ? TONE_CLASS.warning
      : TONE_CLASS.danger;

  const issueParts: string[] = [];
  if (outcome.confirmedFailedCount > 0) {
    issueParts.push(`${outcome.confirmedFailedCount} thất bại`);
  }
  if (outcome.unconfirmedCount > 0) {
    issueParts.push(`${outcome.unconfirmedCount} chưa xác định`);
  }
  if (outcome.notExecutedCount > 0) {
    issueParts.push(`${outcome.notExecutedCount} chưa thực hiện`);
  }

  const isSingleCleanSuccess =
    outcome.totalRequested === 1 && outcome.confirmedCount === 1 && !hasIssues;
  const singleConfirmedItem = isSingleCleanSuccess ? outcome.items[0] : null;
  const singleAgentEval = singleConfirmedItem?.result?.agentEvaluation
    ? getAgentEvaluationPresentation(singleConfirmedItem.result.agentEvaluation)
    : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-6 border-b border-[var(--admin-line)]/60 pb-5"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className={`text-sm font-semibold ${headlineToneClass}`}>
              Đã khôi phục {outcome.confirmedCount}/{outcome.totalRequested} giao dịch
            </p>
            {issueParts.length > 0 && (
              <p className="text-xs font-normal text-[light-dark(#9a5b13,#e6b06b)]">
                ({issueParts.join(" · ")})
              </p>
            )}
          </div>

          {outcome.stoppedErrorMessage && (
            <p className="text-xs font-normal leading-relaxed text-[light-dark(#a61d3a,#f29ca8)]">
              Dừng xử lý do lỗi: {outcome.stoppedErrorMessage}
              {outcome.unconfirmedCount > 0
                ? " Không tự động gửi lại giao dịch chưa xác định; hãy đối soát danh sách giao dịch trước khi tiếp tục."
                : ""}
            </p>
          )}

          {outcome.reloadErrorMessage && (
            <p className="text-xs font-normal leading-relaxed text-[light-dark(#9a5b13,#e6b06b)]">
              Kết quả khôi phục đã xác nhận ở trên vẫn được giữ nguyên, nhưng chưa tải lại được danh sách chờ khôi phục: {outcome.reloadErrorMessage}
            </p>
          )}

          {outcome.productGroups.length > 0 && (
            <ul className="space-y-1.5 pt-1 text-sm">
              {outcome.productGroups.map((group) => (
                <li
                  key={group.key}
                  className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"
                >
                  <span className="font-medium text-[var(--admin-ink)]">
                    {group.productName}
                    {group.productSku ? ` (${group.productSku})` : ""}
                    {group.productIsActive === false ? " · Ngừng bán" : ""}
                  </span>
                  {group.totalRestoredQuantity !== null && (
                    <span className={`font-medium tabular-nums ${TONE_CLASS.success}`}>
                      +{formatQuantityWithUnit(group.totalRestoredQuantity, group.unit)}
                    </span>
                  )}
                  {group.latestRestoredStock !== null && (
                    <span className="text-xs font-normal text-[var(--admin-muted)] tabular-nums">
                      {getStockAfterLabel(group.stockKind)}:{" "}
                      <span className="font-medium text-[var(--admin-ink)]">
                        {formatQuantityWithUnit(group.latestRestoredStock, group.unit)}
                      </span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {outcome.agentSummaries.length > 0 && (
            <div className="space-y-1 pt-1">
              {outcome.agentSummaries.map((entry) => (
                <p
                  key={entry.status}
                  className={`text-xs font-normal leading-relaxed ${TONE_CLASS[entry.tone]}`}
                >
                  {entry.text}
                </p>
              ))}
            </div>
          )}

          {isSingleCleanSuccess && singleAgentEval?.detail && (
            <p className="text-xs font-normal leading-relaxed text-[var(--admin-muted)]">
              {singleAgentEval.detail}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng thông báo kết quả khôi phục"
          className="shrink-0 px-2 py-1 text-lg leading-none font-normal text-[var(--admin-muted)] transition-colors hover:text-[var(--admin-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)]"
        >
          ×
        </button>
      </div>

      {!isSingleCleanSuccess && outcome.items.length > 0 && (
        <div className="mt-4 border-t border-[var(--admin-line)]/40 pt-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-normal text-[var(--admin-muted)]">
              Chi tiết từng giao dịch ({outcome.items.length})
            </span>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
              className="text-xs font-medium text-[var(--admin-ink)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)]"
            >
              {expanded ? "Ẩn" : "Xem"}
            </button>
          </div>

          {expanded && (
            <div className="mt-3 max-h-72 overflow-y-auto pr-1">
              <ul className="divide-y divide-[var(--admin-line)]/40">
                {outcome.items.map((item) => {
                  const res = item.result;
                  const qty =
                    item.status === "CONFIRMED" &&
                    res &&
                    typeof res.decreasedQuantity === "number" &&
                    Number.isFinite(res.decreasedQuantity)
                      ? `+${formatQuantityWithUnit(res.decreasedQuantity, item.unit)}`
                      : typeof item.requestedQuantity === "number" &&
                          Number.isFinite(item.requestedQuantity)
                        ? formatQuantityWithUnit(item.requestedQuantity, item.unit)
                        : null;

                  const stockText =
                    item.status === "CONFIRMED" &&
                    res &&
                    typeof res.restoredStock === "number" &&
                    Number.isFinite(res.restoredStock)
                      ? `${getStockKindShortLabel(item.stockKind)}: ${formatQuantityWithUnit(res.restoredStock, item.unit)}`
                      : null;

                  const agentPres =
                    item.status === "CONFIRMED"
                      ? getAgentEvaluationPresentation(res?.agentEvaluation)
                      : null;

                  return (
                    <li
                      key={item.transactionId}
                      className="grid grid-cols-1 gap-1.5 py-2.5 text-xs sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_auto] sm:items-baseline sm:gap-4"
                    >
                      <div className="min-w-0">
                        <span className="mr-1.5 font-normal text-[var(--admin-muted)] tabular-nums">
                          #{item.index}
                        </span>
                        <span className="font-medium text-[var(--admin-ink)]">
                          {item.productName}
                          {item.productSku ? ` (${item.productSku})` : ""}
                          {item.productIsActive === false ? " · Ngừng bán" : ""}
                        </span>
                        {qty && (
                          <span
                            className={`ml-2 font-medium tabular-nums ${
                              item.status === "CONFIRMED"
                                ? TONE_CLASS.success
                                : "text-[var(--admin-muted)]"
                            }`}
                          >
                            {qty}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 space-y-0.5 text-[var(--admin-muted)]">
                        {stockText && (
                          <p className="font-normal tabular-nums">{stockText}</p>
                        )}
                        {agentPres && (
                          <p className={`font-normal ${TONE_CLASS[agentPres.tone]}`}>
                            {agentPres.label}
                          </p>
                        )}
                        {item.errorMessage && (
                          <p className="font-normal text-[light-dark(#a61d3a,#f29ca8)]">
                            {item.errorMessage}
                          </p>
                        )}
                        {item.status === "NOT_EXECUTED" && (
                          <p className="font-normal text-[var(--admin-muted)]">
                            Đã dừng trước khi xử lý giao dịch này
                          </p>
                        )}
                      </div>

                      <div className="sm:text-right">
                        <span
                          className={`font-medium ${EXECUTION_STATUS_CLASS[item.status]}`}
                        >
                          {getExecutionStatusLabel(item.status)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
