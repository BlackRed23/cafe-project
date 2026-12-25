import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AgentLog } from '../../types/agentLog.types';
import type { WorkflowRunEvidence } from './agentWorkspace.types';
import type { WorkflowEvidenceSummary } from '../../api/agentWorkspace.api';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { formatDate } from '../../utils/formatDate';
import { agentTriggerLabel } from './agentWorkspace.presentation';
import {
  buildMergedBusinessSteps,
  buildStopConclusion,
  formatAvailableStock,
  resolveDetailCta,
  resolveLogBusinessStatus,
  SEMANTIC_BORDER_CLASS,
  SEMANTIC_TEXT_CLASS,
} from './agentLogDetail.presentation';

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const fmtNumber = (value: string | number | null | undefined, unit?: string): string => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const formatted = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(n);
  if (!unit) return formatted;
  return `${formatted} ${unit === 'piece' ? 'cái' : unit}`;
};

const RECONCILIATION_DECISION_VI: Record<string, string> = {
  KEEP: 'Giữ nguyên lượng đặt hiện có',
  INCREASE: 'Cần xem xét tăng lượng đặt',
  DECREASE: 'Cần xem xét giảm lượng đặt',
  ADMIN_REVIEW: 'Cần quản lý đối chiếu chứng từ',
};

export function RunEvidenceSections({ run }: { run: WorkflowRunEvidence }) {
  const [showTechnical, setShowTechnical] = useState(false);
  const steps = buildMergedBusinessSteps(run);
  const perception = run.perception[0] ?? null;
  const product = run.productEvidence?.[0] ?? null;
  const unit = perception?.baseUnit ?? product?.unit ?? '';
  const supplier = run.recommendation?.supplier ?? null;
  const reconciliation = run.reconciliation ?? null;

  const demandWindowText =
    perception?.demandWindowDays != null ? `${perception.demandWindowDays} ngày` : '—';
  const openRequestsText =
    perception?.outstandingPurchaseRequests != null
      ? `${perception.outstandingPurchaseRequests.length} yêu cầu`
      : product != null
        ? `${product.openPurchaseRequestCount} yêu cầu`
        : '—';
  const projectedDaysText =
    perception?.projectedDaysRemaining != null
      ? `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(perception.projectedDaysRemaining)} ngày`
      : '—';
  const packRuleText = supplier
    ? `${fmtNumber(supplier.packSizeBase, unit)} / ${supplier.purchaseUnit} (tối thiểu ${supplier.minimumPacks})`
    : 'Chưa xác minh';
  const reconciliationText = reconciliation
    ? [
        RECONCILIATION_DECISION_VI[reconciliation.decision] ?? 'Đã đối chiếu',
        reconciliation.outstandingBase != null ? `đang đặt ${fmtNumber(reconciliation.outstandingBase, unit)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Chưa đối chiếu trong phiên này';

  const technicalEvents = run.events.filter(
    ev =>
      ev.tool ||
      ev.toolName ||
      ev.state === 'held' ||
      ev.title.startsWith('Mô hình AI chọn công cụ') ||
      ev.title.startsWith('Thực thi')
  );

  return (
    <>
      {/* Section 3 — Các đầu mục đã kiểm tra */}
      <section className="border-t border-[var(--admin-line)]/60 pt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
            Các đầu mục đã kiểm tra
          </h3>
          <button
            type="button"
            onClick={() => setShowTechnical(prev => !prev)}
            className="text-xs font-normal text-[var(--admin-muted)] hover:text-[var(--admin-ink)] underline-offset-4 hover:underline transition-colors"
            aria-expanded={showTechnical}
          >
            {showTechnical ? 'Ẩn chi tiết kỹ thuật' : 'Chi tiết kỹ thuật'}
          </button>
        </div>

        {steps.length === 0 ? (
          <p className="text-sm font-normal text-[var(--admin-muted)]">
            Chưa ghi nhận bước kiểm tra công cụ trong phiên này.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--admin-line)]/50">
            {steps.map(step => (
              <li
                key={step.toolName}
                className="py-2.5 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--admin-ink)]">{step.label}</p>
                  {step.resultSummary && (
                    <p className="text-xs font-normal text-[var(--admin-muted)] mt-0.5">
                      {step.resultSummary}
                    </p>
                  )}
                </div>
                <span className={`text-xs font-medium shrink-0 ${SEMANTIC_TEXT_CLASS[step.tone]}`}>
                  {step.statusLabel}
                </span>
              </li>
            ))}
          </ul>
        )}

        {showTechnical && (
          <div className="pt-2 pl-3 border-l border-[var(--admin-line)]/70 space-y-2">
            <p className="text-xs font-medium text-[var(--admin-muted)]">
              Nhật ký thực thi chi tiết ({technicalEvents.length} sự kiện)
            </p>
            {technicalEvents.length === 0 ? (
              <p className="text-xs font-normal text-[var(--admin-muted)]">
                Không có sự kiện kỹ thuật nào được ghi nhận.
              </p>
            ) : (
              <ol className="divide-y divide-[var(--admin-line)]/40 text-xs">
                {technicalEvents.map(ev => {
                  const isLlmSelection = ev.title.startsWith('Mô hình AI chọn công cụ');
                  const statusTone = ev.verifiedRead
                    ? 'good'
                    : ev.state === 'held'
                      ? 'bad'
                      : 'neutral';
                  return (
                    <li key={ev.order} className="py-2 space-y-0.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium text-[var(--admin-ink)]">
                          #{ev.order} · {ev.title}
                          {ev.attempt != null ? ` (Lần ${ev.attempt})` : ''}
                        </span>
                        <span className={`font-medium ${SEMANTIC_TEXT_CLASS[statusTone]}`}>
                          {isLlmSelection
                            ? 'LLM lựa chọn'
                            : ev.verifiedRead
                              ? 'Đã xác minh'
                              : ev.state === 'held'
                                ? 'Thất bại / Dừng'
                                : 'Đã ghi nhận'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[var(--admin-muted)]">
                        {ev.toolName && <span className="font-mono">{ev.toolName}</span>}
                        {ev.originalReasonCode && (
                          <span className="font-mono">code: {ev.originalReasonCode}</span>
                        )}
                        {ev.durationMs != null && <span>{ev.durationMs} ms</span>}
                        <span>{formatDate(ev.at)}</span>
                      </div>
                      {ev.reason && (
                        <p className="font-normal text-[var(--admin-muted)]">{ev.reason}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        )}
      </section>

      {/* Section 4 — Căn cứ nhập hàng */}
      <section className="border-t border-[var(--admin-line)]/60 pt-4 space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
          Căn cứ nhập hàng
        </h3>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-normal text-[var(--admin-muted)]">Chu kỳ lịch sử tiêu thụ</dt>
            <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{demandWindowText}</dd>
          </div>
          <div>
            <dt className="text-xs font-normal text-[var(--admin-muted)]">Yêu cầu nhập đang xử lý</dt>
            <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{openRequestsText}</dd>
          </div>
          <div>
            <dt className="text-xs font-normal text-[var(--admin-muted)]">Dự kiến còn hàng</dt>
            <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{projectedDaysText}</dd>
          </div>
          <div>
            <dt className="text-xs font-normal text-[var(--admin-muted)]">Quy cách đặt hàng</dt>
            <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{packRuleText}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-normal text-[var(--admin-muted)]">Đối chiếu hàng đang đặt</dt>
            <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{reconciliationText}</dd>
          </div>
        </dl>
        {run.replayCached && (
          <p className="text-xs font-normal text-[var(--admin-muted)]">
            Kết quả được hiển thị từ bằng chứng đã lưu của phiên trước.
          </p>
        )}
      </section>
    </>
  );
}

export interface AgentLogDetailModalProps {
  log: AgentLog;
  actionLabel: string;
  fallbackDescription: string;
  isAdmin: boolean;
  hasEvidenceSource: boolean;
  evidenceLoading: boolean;
  evidenceError: boolean;
  primaryRun: WorkflowRunEvidence | null;
  sessionRuns: WorkflowRunEvidence[];
  evidenceSummary?: WorkflowEvidenceSummary | null;
  onClose: () => void;
}

export const AgentLogDetailModal: React.FC<AgentLogDetailModalProps> = ({
  log,
  actionLabel,
  fallbackDescription,
  isAdmin,
  hasEvidenceSource,
  evidenceLoading,
  evidenceError,
  primaryRun,
  sessionRuns,
  evidenceSummary,
  onClose,
}) => {
  const isSessionLog = log.action === 'SCAN_INVENTORY_SESSION';
  const isRecoveryLog = log.action === 'AGENT_ALERT_RECOVERY';
  const isMultiRunSession = isSessionLog || isRecoveryLog;
  const effectivePrimaryRun = isRecoveryLog ? null : primaryRun;
  const itemName = isRecoveryLog
    ? null
    : log.ingredientName ||
      log.productName ||
      effectivePrimaryRun?.ingredients?.[0]?.name ||
      effectivePrimaryRun?.products?.[0]?.name ||
      null;

  const modalTitle = isSessionLog
    ? 'Chi tiết phiên kiểm tra tồn kho'
    : isRecoveryLog
      ? 'Chi tiết phiên phục hồi kiểm tra tồn kho'
      : itemName
        ? `Chi tiết phân tích — ${itemName}`
        : 'Chi tiết phân tích';

  const { status: businessStatus, tone: statusTone } = resolveLogBusinessStatus(log, effectivePrimaryRun);
  const stopConclusion = buildStopConclusion(log, effectivePrimaryRun, businessStatus);
  const cta = resolveDetailCta(log, effectivePrimaryRun, isAdmin);

  const triggerRaw =
    log.triggerType ||
    String(asRecord(log.output).triggerType || asRecord(log.input).triggerType || '');
  const triggerText = agentTriggerLabel(triggerRaw);
  const timeText = log.createdAt ? formatDate(log.createdAt) : '—';
  const stockText = formatAvailableStock(effectivePrimaryRun);

  const completenessNotice = evidenceSummary && (!evidenceSummary.complete || isRecoveryLog)
    ? (() => {
        const parts: string[] = [];
        if (evidenceSummary.expected !== null) parts.push(`mong đợi ${evidenceSummary.expected}`);
        parts.push(`tìm thấy ${evidenceSummary.found}`);
        parts.push(`hợp lệ ${evidenceSummary.verified}`);
        if (evidenceSummary.missing !== null && evidenceSummary.missing > 0) {
          parts.push(`không tìm thấy ${evidenceSummary.missing}`);
        }
        if (evidenceSummary.invalid > 0) {
          parts.push(`bị loại khi xác minh ${evidenceSummary.invalid}`);
        }
        return {
          complete: evidenceSummary.complete,
          summaryText: parts.join(' · '),
        };
      })()
    : null;

  return (
    <Modal isOpen={true} onClose={onClose} title={modalTitle} size="lg">
      <div className="space-y-4 text-sm text-[var(--admin-ink)]">
        {/* Section 1 — Tóm tắt & Trạng thái nghiệp vụ */}
        <section className="space-y-3">
          <p className={`text-sm font-semibold ${SEMANTIC_TEXT_CLASS[statusTone]}`}>
            {businessStatus.label}
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-normal text-[var(--admin-muted)]">Hoạt động</dt>
              <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{actionLabel}</dd>
            </div>
            <div>
              <dt className="text-xs font-normal text-[var(--admin-muted)]">Nguồn kích hoạt</dt>
              <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{triggerText}</dd>
            </div>
            <div>
              <dt className="text-xs font-normal text-[var(--admin-muted)]">Thời gian</dt>
              <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{timeText}</dd>
            </div>
            <div>
              <dt className="text-xs font-normal text-[var(--admin-muted)]">Tồn khả dụng</dt>
              <dd className="font-medium text-[var(--admin-ink)] mt-0.5">{stockText}</dd>
            </div>
          </dl>
        </section>

        {/* Section 2 — Kết luận & Nguyên nhân dừng */}
        {stopConclusion && (
          <section className="border-t border-[var(--admin-line)]/60 pt-4">
            <div className={`border-l-2 pl-3 space-y-1 ${SEMANTIC_BORDER_CLASS[stopConclusion.tone]}`}>
              <p className={`text-sm font-medium ${SEMANTIC_TEXT_CLASS[stopConclusion.tone]}`}>
                {stopConclusion.headline}
              </p>
              <p className="text-sm font-normal text-[var(--admin-muted)] leading-relaxed">
                {stopConclusion.explanation}
              </p>
            </div>
          </section>
        )}

        {/* Section 3 & 4 — Bằng chứng phiên */}
        {hasEvidenceSource ? (
          evidenceLoading ? (
            <section className="border-t border-[var(--admin-line)]/60 pt-4">
              <p className="text-sm font-normal text-[var(--admin-muted)]">
                Đang tải bằng chứng đã lưu…
              </p>
            </section>
          ) : isMultiRunSession && sessionRuns.length > 0 ? (
            <section className="border-t border-[var(--admin-line)]/60 pt-4 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                  {isRecoveryLog
                    ? `Kết quả phân tích hợp lệ trong phiên phục hồi (${sessionRuns.length})`
                    : `Mặt hàng trong phiên (${sessionRuns.length})`}
                </h3>
                {completenessNotice && (
                  <span
                    className={`text-xs font-medium ${
                      completenessNotice.complete
                        ? SEMANTIC_TEXT_CLASS.good
                        : SEMANTIC_TEXT_CLASS.warn
                    }`}
                  >
                    {completenessNotice.complete
                      ? 'Bằng chứng đầy đủ'
                      : 'Chưa đầy đủ bằng chứng'}
                    {' · '}
                    {completenessNotice.summaryText}
                  </span>
                )}
              </div>
              <div className="divide-y divide-[var(--admin-line)]/50">
                {sessionRuns.map(run => {
                  const runItemName =
                    [...run.ingredients, ...(run.products ?? [])]
                      .map(item => item.name || item.id)
                      .join(', ') || 'Mặt hàng';
                  const runStatus = resolveLogBusinessStatus(log, run);
                  return (
                    <details key={run.auditId} className="py-2.5" open={isRecoveryLog}>
                      <summary className="cursor-pointer flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span className="font-medium text-[var(--admin-ink)]">{runItemName}</span>
                        <span className={`text-xs font-medium ${SEMANTIC_TEXT_CLASS[runStatus.tone]}`}>
                          {runStatus.status.label}
                        </span>
                      </summary>
                      <div className="mt-3 space-y-4">
                        <RunEvidenceSections run={run} />
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>
          ) : effectivePrimaryRun ? (
            <RunEvidenceSections run={effectivePrimaryRun} />
          ) : (
            <section className="border-t border-[var(--admin-line)]/60 pt-4 space-y-1">
              <p className="text-sm font-normal text-[var(--admin-muted)]">
                {evidenceError
                  ? 'Không tải được bằng chứng hoặc không có quyền truy cập.'
                  : evidenceSummary && evidenceSummary.invalid > 0 && (evidenceSummary.missing ?? 0) === 0
                    ? `Tìm thấy ${evidenceSummary.found} bản ghi nhưng có ${evidenceSummary.invalid} bản ghi không vượt qua bước xác minh tính toàn vẹn hoặc liên kết. Không hiển thị dữ liệu chưa xác minh.`
                    : evidenceSummary && (evidenceSummary.missing ?? 0) > 0
                      ? `Chưa tìm thấy đầy đủ bản ghi bằng chứng đã lưu (${completenessNotice?.summaryText ?? `thiếu ${evidenceSummary.missing}`}). Không suy diễn nguyên nhân từ dữ liệu khác.`
                      : 'Chưa tìm thấy bằng chứng đã lưu cho đúng nhật ký này. Không suy diễn dữ liệu từ nhật ký khác.'}
              </p>
            </section>
          )
        ) : (
          !stopConclusion && (
            <section className="border-t border-[var(--admin-line)]/60 pt-4">
              <p className="text-sm font-normal text-[var(--admin-muted)] leading-relaxed">
                {fallbackDescription}
              </p>
            </section>
          )
        )}

        {/* Footer hành động */}
        <footer className="border-t border-[var(--admin-line)]/60 pt-4 flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Đóng lại
          </Button>
          {cta && (
            <Link to={cta.to}>
              <Button>{cta.label}</Button>
            </Link>
          )}
        </footer>
      </div>
    </Modal>
  );
};
