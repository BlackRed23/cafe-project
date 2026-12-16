import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentLogsApi } from '../../api/agentLogs.api';
import { getErrorMessage } from '../../api/client';
import { Button } from '../../components/common/Button';
import { useToast } from '../../contexts/ToastContext';
import type {
  InventoryAnalysisEvidence,
  InventoryAnalysisFinding,
  InventoryAnalysisPurpose,
  InventoryAnalysisRecommendation,
  InventoryAnalysisResult,
  InventoryAnalysisRuleCode,
  InventoryAnalysisSessionStatus,
  VerificationStatus,
} from '../../types/inventory-analysis.types';

type SemanticTone = 'good' | 'warn' | 'bad' | 'neutral';

const SEMANTIC_TEXT: Record<SemanticTone, string> = {
  good: 'text-[light-dark(#246345,#9cdbb2)]',
  warn: 'text-[light-dark(#9a4c1f,#f1c387)]',
  bad: 'text-[light-dark(#a12536,#f39ca8)]',
  neutral: 'text-[var(--admin-muted)]',
};

const VERIFICATION_SUMMARY_VI: Record<VerificationStatus, { label: string; tone: SemanticTone }> = {
  VERIFIED: { label: 'Đã đối chiếu dữ liệu', tone: 'good' },
  PARTIAL: { label: 'Đối chiếu một phần', tone: 'warn' },
  UNVERIFIED: { label: 'Chưa xác minh dữ liệu', tone: 'bad' },
  STALE: { label: 'Dữ liệu đã cũ', tone: 'warn' },
};

const VERIFICATION_TRIGGER_VI: Record<VerificationStatus, { label: string; tone: SemanticTone }> = {
  VERIFIED: { label: 'Xem kết quả · Đã đối chiếu', tone: 'good' },
  PARTIAL: { label: 'Xem kết quả · Một phần', tone: 'warn' },
  UNVERIFIED: { label: 'Xem kết quả · Chưa xác minh', tone: 'bad' },
  STALE: { label: 'Xem kết quả · Dữ liệu cũ', tone: 'warn' },
};

const PURPOSE_COPY: Record<
  InventoryAnalysisPurpose,
  { buttonLabel: string; modalTitle: string }
> = {
  PACKAGED_INVENTORY_ANALYSIS: {
    buttonLabel: 'Phân tích kho đóng gói',
    modalTitle: 'Kết quả phân tích kho đóng gói',
  },
  PREPARED_INVENTORY_ANALYSIS: {
    buttonLabel: 'Phân tích kho pha chế',
    modalTitle: 'Kết quả phân tích kho pha chế',
  },
};

const RULE_PRIORITY: Record<InventoryAnalysisRuleCode, number> = {
  OUT_OF_STOCK: 0,
  EXPIRED_STOCK: 1,
  INVENTORY_DISCREPANCY: 2,
  NEAR_EXPIRY: 3,
  BELOW_THRESHOLD: 4,
  STOCKOUT_RISK: 5,
  NEAR_THRESHOLD: 6,
  RECIPE_INVALID: 7,
  RECIPE_MISSING: 8,
  LIMITING_INGREDIENT: 9,
  AFFECTED_PREPARED_PRODUCT: 10,
  QUALITY_HOLD: 11,
  UNKNOWN_EXPIRY: 12,
  DATA_STALE: 13,
  SAFE_STOCK: 14,
};

const storageKeyFor = (purpose: InventoryAnalysisPurpose) =>
  `inventory_analysis_session:${purpose}`;

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function formatNumberVi(value: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);
}

function formatDateTime(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

function isAtExactThreshold(metrics?: Record<string, unknown> | null): boolean {
  if (!metrics) return false;
  const available = toFiniteNumber(
    metrics.available !== undefined && metrics.available !== null
      ? metrics.available
      : metrics.usable
  );
  const minThreshold = toFiniteNumber(metrics.minThreshold);
  return available !== null && minThreshold !== null && available === minThreshold;
}

function normalizeThresholdCopy(
  text: string,
  stockMetrics?: Record<string, unknown> | null
): string {
  if (!text) return text;
  if (!text.includes('đã xuống dưới ngưỡng cảnh báo')) return text;

  if (isAtExactThreshold(stockMetrics)) {
    return text.replaceAll('đã xuống dưới ngưỡng cảnh báo', 'đã chạm ngưỡng cảnh báo');
  }

  const match = text.match(
    /Tồn khả dụng\s*\(([\d.,]+)[^)]*\)\s*đã xuống dưới ngưỡng cảnh báo\s*\(([\d.,]+)[^)]*\)/i
  );
  if (match) {
    const lhs = Number(match[1].replace(',', '.'));
    const rhs = Number(match[2].replace(',', '.'));
    if (Number.isFinite(lhs) && Number.isFinite(rhs) && lhs === rhs) {
      return text.replaceAll('đã xuống dưới ngưỡng cảnh báo', 'đã chạm ngưỡng cảnh báo');
    }
  }

  return text;
}

function ruleCodeToBusinessStatus(
  ruleCode: InventoryAnalysisRuleCode,
  stockMetrics?: Record<string, unknown> | null
): { label: string; tone: SemanticTone; priority: number } {
  const priority = RULE_PRIORITY[ruleCode] ?? 99;
  switch (ruleCode) {
    case 'OUT_OF_STOCK':
      return { label: 'Hết hàng', tone: 'bad', priority };
    case 'EXPIRED_STOCK':
      return { label: 'Có lô hết hạn', tone: 'bad', priority };
    case 'INVENTORY_DISCREPANCY':
      return { label: 'Sai lệch số liệu', tone: 'bad', priority };
    case 'RECIPE_INVALID':
      return { label: 'Lỗi công thức', tone: 'bad', priority };
    case 'RECIPE_MISSING':
      return { label: 'Thiếu công thức', tone: 'bad', priority };
    case 'NEAR_EXPIRY':
      return { label: 'Sắp hết hạn', tone: 'warn', priority };
    case 'BELOW_THRESHOLD':
      return {
        label: isAtExactThreshold(stockMetrics) ? 'Chạm ngưỡng' : 'Cần bổ sung',
        tone: 'warn',
        priority,
      };
    case 'STOCKOUT_RISK':
      return { label: 'Nguy cơ hết hàng', tone: 'warn', priority };
    case 'NEAR_THRESHOLD':
      return { label: 'Sắp chạm ngưỡng', tone: 'warn', priority };
    case 'LIMITING_INGREDIENT':
      return { label: 'Nguyên liệu giới hạn', tone: 'warn', priority };
    case 'AFFECTED_PREPARED_PRODUCT':
      return { label: 'Ảnh hưởng pha chế', tone: 'warn', priority };
    case 'QUALITY_HOLD':
      return { label: 'Tạm giữ kiểm tra', tone: 'warn', priority };
    case 'UNKNOWN_EXPIRY':
      return { label: 'Chưa rõ hạn dùng', tone: 'warn', priority };
    case 'DATA_STALE':
      return { label: 'Dữ liệu cũ', tone: 'warn', priority };
    case 'SAFE_STOCK':
      return { label: 'Ổn định', tone: 'good', priority };
    default:
      return { label: 'Cần theo dõi', tone: 'warn', priority };
  }
}

function buildCompactStockLine(stockMetrics?: Record<string, unknown> | null): string | null {
  if (!stockMetrics) return null;
  const unit = String(stockMetrics.unit ?? stockMetrics.baseUnit ?? '').trim();
  const suffix = unit ? ` ${unit}` : '';
  const parts: string[] = [];

  const available = toFiniteNumber(
    stockMetrics.available !== undefined && stockMetrics.available !== null
      ? stockMetrics.available
      : stockMetrics.usable
  );
  const minThreshold = toFiniteNumber(stockMetrics.minThreshold);
  const expiredQty = toFiniteNumber(stockMetrics.expiredQuantity);
  const nearExpiryQty = toFiniteNumber(stockMetrics.nearExpiryQuantity);
  const coverageDays = toFiniteNumber(stockMetrics.coverageDays);

  if (available !== null) {
    parts.push(`Khả dụng ${formatNumberVi(available)}${suffix}`);
  }
  if (minThreshold !== null) {
    parts.push(`Ngưỡng tối thiểu ${formatNumberVi(minThreshold)}${suffix}`);
  }
  if (expiredQty !== null && expiredQty > 0) {
    parts.push(`Hết hạn ${formatNumberVi(expiredQty)}${suffix}`);
  }
  if (nearExpiryQty !== null && nearExpiryQty > 0) {
    parts.push(`Cận hạn ${formatNumberVi(nearExpiryQty)}${suffix}`);
  }
  if (coverageDays !== null) {
    parts.push(`Đủ dùng ~${formatNumberVi(coverageDays)} ngày`);
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

export interface PairedInventoryRow {
  key: string;
  itemName: string;
  priority: number;
  statuses: Array<{ ruleCode: InventoryAnalysisRuleCode; label: string; tone: SemanticTone }>;
  stockLine: string | null;
  extraNotes: string[];
  verificationNotes: string[];
  recommendations: Array<{
    id: string;
    actionVi: string;
    rationaleVi: string;
    verificationReasonVi?: string;
    priority: number;
  }>;
}

function buildPairedInventoryRows(result: InventoryAnalysisResult): {
  rows: PairedInventoryRow[];
  generalRecommendations: InventoryAnalysisRecommendation[];
} {
  const stockByItem = new Map<string, Record<string, unknown>>();
  for (const ev of result.evidence) {
    if (
      (ev.kind === 'PACKAGED_STOCK' || ev.kind === 'INGREDIENT_STOCK') &&
      ev.itemId &&
      !stockByItem.has(ev.itemId)
    ) {
      stockByItem.set(ev.itemId, ev.metrics);
    }
  }

  const groupMap = new Map<
    string,
    {
      key: string;
      itemId: string;
      itemName: string;
      findings: InventoryAnalysisFinding[];
      recommendations: InventoryAnalysisRecommendation[];
    }
  >();

  const keyFor = (itemId?: string, itemName?: string): string | null => {
    const cleanId = itemId?.trim();
    if (cleanId) return `id:${cleanId}`;
    const cleanName = itemName?.trim().toLowerCase();
    if (cleanName) return `name:${cleanName}`;
    return null;
  };

  for (const finding of result.findings) {
    const key = keyFor(finding.itemId, finding.itemName) ?? `finding:${finding.id}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.findings.push(finding);
    } else {
      groupMap.set(key, {
        key,
        itemId: finding.itemId,
        itemName: finding.itemName || finding.titleVi,
        findings: [finding],
        recommendations: [],
      });
    }
  }

  const generalRecommendations: InventoryAnalysisRecommendation[] = [];
  for (const rec of result.recommendations) {
    const key = keyFor(rec.itemId, rec.itemName);
    if (!key) {
      generalRecommendations.push(rec);
      continue;
    }
    const existing = groupMap.get(key);
    if (existing) {
      existing.recommendations.push(rec);
    } else if (rec.itemName?.trim()) {
      groupMap.set(key, {
        key,
        itemId: rec.itemId,
        itemName: rec.itemName,
        findings: [],
        recommendations: [rec],
      });
    } else {
      generalRecommendations.push(rec);
    }
  }

  const rows: PairedInventoryRow[] = [];
  for (const group of groupMap.values()) {
    const stockMetrics = group.itemId ? stockByItem.get(group.itemId) : undefined;
    const sortedFindings = [...group.findings].sort(
      (a, b) => (RULE_PRIORITY[a.ruleCode] ?? 99) - (RULE_PRIORITY[b.ruleCode] ?? 99)
    );

    const seenLabels = new Set<string>();
    const statuses: PairedInventoryRow['statuses'] = [];
    for (const f of sortedFindings) {
      const mapped = ruleCodeToBusinessStatus(f.ruleCode, stockMetrics);
      if (!seenLabels.has(mapped.label)) {
        seenLabels.add(mapped.label);
        statuses.push({ ruleCode: f.ruleCode, label: mapped.label, tone: mapped.tone });
      }
    }

    const stockLine = buildCompactStockLine(stockMetrics);
    const extraNotes: string[] = [];
    const verificationNotes: string[] = [];

    for (const f of sortedFindings) {
      const needsExtraDetail =
        !stockLine ||
        ['RECIPE_INVALID', 'RECIPE_MISSING', 'AFFECTED_PREPARED_PRODUCT', 'INVENTORY_DISCREPANCY'].includes(
          f.ruleCode
        );
      if (needsExtraDetail && f.detailVi) {
        const cleanedDetail = normalizeThresholdCopy(f.detailVi, stockMetrics);
        if (!extraNotes.includes(cleanedDetail)) {
          extraNotes.push(cleanedDetail);
        }
      }
      if (f.verificationReasonVi && !verificationNotes.includes(f.verificationReasonVi)) {
        verificationNotes.push(f.verificationReasonVi);
      }
    }

    const recommendations = [...group.recommendations]
      .map(rec => ({
        id: rec.id,
        actionVi: rec.actionVi,
        rationaleVi: normalizeThresholdCopy(rec.rationaleVi, stockMetrics),
        verificationReasonVi: rec.verificationReasonVi,
        priority: RULE_PRIORITY[rec.ruleCode] ?? 99,
      }))
      .sort((a, b) => a.priority - b.priority);

    const bestFindingPriority =
      sortedFindings.length > 0 ? (RULE_PRIORITY[sortedFindings[0].ruleCode] ?? 99) : 99;
    const bestRecPriority = recommendations.length > 0 ? recommendations[0].priority : 99;
    const priority = Math.min(bestFindingPriority, bestRecPriority);

    rows.push({
      key: group.key,
      itemName: group.itemName,
      priority,
      statuses,
      stockLine,
      extraNotes,
      verificationNotes,
      recommendations,
    });
  }

  rows.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.itemName.localeCompare(b.itemName, 'vi');
  });

  return { rows, generalRecommendations };
}

function stripTechnicalLimitationCodes(raw: string): string {
  return raw
    .replace(
      /\s*\([^)]*(?:INSUFFICIENT_DATA|BUSINESS_DAY_SMA|số ngày quan sát|OBSERVED|VALIDATION_STATUS|SPARSE_HISTORY)[^)]*\)/gi,
      ''
    )
    .replace(/\s+\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function deduplicateLimitations(limitations: string[]): string[] {
  const grouped = new Map<string, { reason: string; items: string[] }>();
  const standalone: string[] = [];

  for (const raw of limitations) {
    const cleaned = stripTechnicalLimitationCodes(raw);
    if (!cleaned) continue;

    const colonIndex = cleaned.indexOf(':');
    if (colonIndex > 0 && colonIndex < 80) {
      const itemName = cleaned.slice(0, colonIndex).trim();
      const reason = cleaned.slice(colonIndex + 1).trim();
      if (itemName && reason) {
        const normalizedReason = reason.replace(/\.$/, '').toLowerCase();
        const existing = grouped.get(normalizedReason);
        if (existing) {
          if (!existing.items.includes(itemName)) {
            existing.items.push(itemName);
          }
        } else {
          grouped.set(normalizedReason, { reason, items: [itemName] });
        }
        continue;
      }
    }

    if (!standalone.includes(cleaned)) {
      standalone.push(cleaned);
    }
  }

  const output: string[] = [];
  for (const entry of grouped.values()) {
    if (entry.items.length > 1) {
      output.push(`${entry.items.length} mặt hàng (${entry.items.join(', ')}): ${entry.reason}`);
    } else {
      output.push(`${entry.items[0]}: ${entry.reason}`);
    }
  }
  return [...output, ...standalone];
}

function TechnicalEvidenceRow({ ev }: { ev: InventoryAnalysisEvidence }) {
  const m = ev.metrics;
  const available =
    m.available !== undefined && m.available !== null ? m.available : m.usable;
  const unit = String(m.unit ?? m.baseUnit ?? '').trim();

  return (
    <div className="py-2.5 border-b border-[var(--admin-line)]/40 last:border-b-0 space-y-1 text-[11px] font-mono">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-[var(--admin-ink)]">{ev.itemName}</span>
        <span className="text-[var(--admin-muted)]">
          {ev.evidenceRef} · {ev.kind}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[var(--admin-muted)]">
        {available !== undefined && available !== null && (
          <span>
            Khả dụng: <strong className="font-medium text-[var(--admin-ink)]">{String(available)}{unit ? ` ${unit}` : ''}</strong>
          </span>
        )}
        {m.physical !== undefined && m.physical !== null && (
          <span>Vật lý: {String(m.physical)}</span>
        )}
        {m.reserved !== undefined && m.reserved !== null && (
          <span>Giữ chỗ: {String(m.reserved)}</span>
        )}
        {m.minThreshold !== undefined && m.minThreshold !== null && (
          <span>Ngưỡng: {String(m.minThreshold)}</span>
        )}
        {toFiniteNumber(m.expiredQuantity) !== null && Number(m.expiredQuantity) > 0 && (
          <span className={SEMANTIC_TEXT.bad}>Hết hạn: {String(m.expiredQuantity)}</span>
        )}
        {toFiniteNumber(m.nearExpiryQuantity) !== null && Number(m.nearExpiryQuantity) > 0 && (
          <span className={SEMANTIC_TEXT.warn}>Cận hạn: {String(m.nearExpiryQuantity)}</span>
        )}
        {m.coverageDays !== undefined && m.coverageDays !== null && (
          <span>Đủ dùng ~{String(m.coverageDays)} ngày</span>
        )}
        {m.method !== undefined && m.method !== null && (
          <span>
            Dự báo: {String(m.method)} ({String(m.confidence ?? 'LOW')})
          </span>
        )}
        {m.validationStatus !== undefined && m.validationStatus !== null && (
          <span>Trạng thái dự báo: {String(m.validationStatus)}</span>
        )}
        {m.saleUnavailableReason !== undefined && m.saleUnavailableReason !== null && (
          <span className={SEMANTIC_TEXT.bad}>
            Lý do không bán được: {String(m.saleUnavailableReason)}
          </span>
        )}
      </div>
      {Array.isArray(m.affectedProducts) && m.affectedProducts.length > 0 && (
        <div className="text-[var(--admin-muted)]">
          <span className="text-[var(--admin-ink)]">Sản phẩm pha chế bị ảnh hưởng: </span>
          {(
            m.affectedProducts as Array<{
              productName: string;
              producibleServings: number;
              isLimitingIngredient?: boolean;
            }>
          ).map((p, idx) => (
            <span key={idx} className="inline-block mr-2">
              {p.productName} ({p.producibleServings} phần
              {p.isLimitingIngredient ? ' · giới hạn' : ''})
            </span>
          ))}
        </div>
      )}
      <div className="text-[10px] text-[var(--admin-muted)] break-all">
        Nguồn: {ev.sourceId} · Phiên bản: {ev.sourceVersion.slice(0, 12)} · Đọc lúc:{' '}
        {formatDateTime(ev.readAt)}
      </div>
    </div>
  );
}

export interface InventoryAnalysisModalViewProps {
  purpose: InventoryAnalysisPurpose;
  status: InventoryAnalysisSessionStatus;
  error: string | null;
  submitting: boolean;
  retrying: boolean;
  showTechnical: boolean;
  onToggleTechnical: () => void;
  onClose: () => void;
  onStartAnalysis: () => void;
  onRetryFailed: () => void;
  titleId: string;
}

export const InventoryAnalysisModalView: React.FC<InventoryAnalysisModalViewProps> = ({
  purpose,
  status,
  error,
  submitting,
  retrying,
  showTechnical,
  onToggleTechnical,
  onClose,
  onStartAnalysis,
  onRetryFailed,
  titleId,
}) => {
  const copy = PURPOSE_COPY[purpose];
  const session = status.session;
  const result = session?.result;

  const progressPct =
    session && session.totalCount > 0
      ? Math.min(100, Math.round((session.checkedCount / session.totalCount) * 100))
      : status.running
        ? 15
        : 0;

  const verificationMeta = result
    ? VERIFICATION_SUMMARY_VI[result.verificationStatus] ?? VERIFICATION_SUMMARY_VI.UNVERIFIED
    : null;

  const { rows, generalRecommendations } = useMemo(
    () => (result ? buildPairedInventoryRows(result) : { rows: [], generalRecommendations: [] }),
    [result]
  );

  const groupedLimitations = useMemo(
    () => (result ? deduplicateLimitations(result.limitations) : []),
    [result]
  );

  const riskyCount = useMemo(() => {
    if (!session) return null;
    if (!result) return session.analyzedCount;
    const uniqueRiskyItems = new Set(
      result.findings.map(f => f.itemId || f.itemName || f.id).filter(Boolean)
    );
    return uniqueRiskyItems.size;
  }, [session, result]);

  const headerSubtitleParts = [
    'Chế độ chỉ đọc',
    'Không tự tạo phiếu nhập',
    status.running
      ? 'Đang phân tích nền (có thể đóng hộp thoại)'
      : session?.finishedAt
        ? `Hoàn tất ${formatDateTime(session.finishedAt)}`
        : session
          ? `Trạng thái ${session.phase}`
          : 'Sẵn sàng phân tích',
    verificationMeta?.label ?? null,
  ].filter(Boolean);

  const technicalCount = result ? result.evidence.length : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative flex w-full max-w-5xl max-h-[90dvh] flex-col overflow-hidden rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] shadow-2xl">
        {/* Phần 1a — Header cố định */}
        <header className="shrink-0 flex items-start justify-between gap-4 border-b border-[var(--admin-line)]/70 px-6 py-4">
          <div className="min-w-0 space-y-1">
            <h2 id={titleId} className="text-base sm:text-lg font-semibold text-[var(--admin-ink)]">
              {copy.modalTitle}
            </h2>
            <p className="text-xs font-normal text-[var(--admin-muted)]">
              {headerSubtitleParts.join(' · ')}
            </p>
          </div>
          <button
            type="button"
            aria-label="Đóng hộp thoại"
            onClick={onClose}
            className="shrink-0 -mr-1 -mt-1 flex h-9 w-9 items-center justify-center rounded-md text-xl leading-none text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]"
          >
            ×
          </button>
        </header>

        {/* Thân modal — Vùng cuộn duy nhất */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 text-sm">
          {error && (
            <div
              role="alert"
              className={`pb-4 mb-4 border-b border-[var(--admin-line)]/60 text-xs font-normal ${SEMANTIC_TEXT.bad}`}
            >
              {error}
            </div>
          )}

          {/* Phần 1b — Lưới 4 chỉ số tổng quan */}
          {session && (
            <section className="pb-5 border-b border-[var(--admin-line)]/60 space-y-3">
              {status.running && (
                <div className="w-full h-1 rounded-full bg-[var(--admin-line)]/50 overflow-hidden">
                  <div
                    className="h-full bg-[var(--admin-accent)] transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
                <div>
                  <div className="text-xs font-normal text-[var(--admin-muted)]">Đã kiểm tra</div>
                  <div className="mt-0.5 text-xl font-semibold text-[var(--admin-ink)] tabular-nums">
                    {session.checkedCount}/{session.totalCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-normal text-[var(--admin-muted)]">Có rủi ro</div>
                  <div
                    className={`mt-0.5 text-xl font-semibold tabular-nums ${
                      riskyCount !== null && riskyCount > 0
                        ? SEMANTIC_TEXT.warn
                        : 'text-[var(--admin-ink)]'
                    }`}
                  >
                    {riskyCount !== null ? riskyCount : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-normal text-[var(--admin-muted)]">Ổn định</div>
                  <div className={`mt-0.5 text-xl font-semibold tabular-nums ${SEMANTIC_TEXT.good}`}>
                    {session.skippedSafeCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-normal text-[var(--admin-muted)]">Lỗi kiểm tra</div>
                  <div
                    className={`mt-0.5 text-xl font-semibold tabular-nums ${
                      session.failedCount > 0 ? SEMANTIC_TEXT.bad : 'text-[var(--admin-ink)]'
                    }`}
                  >
                    {session.failedCount}
                  </div>
                </div>
              </div>

              {session.warning && (
                <p className={`pt-1 text-xs font-normal ${SEMANTIC_TEXT.warn}`}>
                  {session.warning}
                </p>
              )}
            </section>
          )}

          {/* Phần 2 — Nội dung chính 2 cột: Tình trạng tồn kho & Hướng xử lý đề xuất */}
          {result && (
            <section className="pt-5 pb-5 border-b border-[var(--admin-line)]/60">
              {rows.length === 0 && generalRecommendations.length === 0 ? (
                <p className={`text-sm font-medium ${SEMANTIC_TEXT.good}`}>
                  Không ghi nhận rủi ro tồn kho hoặc lỗi công thức nào cần cảnh báo.
                </p>
              ) : (
                <div>
                  <div className="hidden md:grid md:grid-cols-2 md:gap-8 pb-2.5 border-b border-[var(--admin-line)]/60">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                      Tình trạng tồn kho
                    </h3>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                      Hướng xử lý đề xuất
                    </h3>
                  </div>

                  {rows.map(row => (
                    <div
                      key={row.key}
                      className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-8 py-4 border-b border-[var(--admin-line)]/50 last:border-b-0"
                    >
                      {/* Cột trái: Tình trạng tồn kho */}
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <span className="text-sm font-medium text-[var(--admin-ink)]">
                            {row.itemName}
                          </span>
                          {row.statuses.length > 0 && (
                            <span className="text-xs font-medium">
                              {row.statuses.map((st, idx) => (
                                <React.Fragment key={st.ruleCode}>
                                  {idx > 0 && (
                                    <span className="text-[var(--admin-muted)]"> · </span>
                                  )}
                                  <span className={SEMANTIC_TEXT[st.tone]}>{st.label}</span>
                                </React.Fragment>
                              ))}
                            </span>
                          )}
                        </div>

                        {row.stockLine && (
                          <p className="text-xs font-normal text-[var(--admin-muted)]">
                            {row.stockLine}
                          </p>
                        )}

                        {row.extraNotes.map((note, idx) => (
                          <p
                            key={idx}
                            className="text-xs font-normal text-[var(--admin-muted)] leading-relaxed"
                          >
                            {note}
                          </p>
                        ))}

                        {row.verificationNotes.map((note, idx) => (
                          <p key={idx} className={`text-xs font-normal ${SEMANTIC_TEXT.bad}`}>
                            Ghi chú kiểm chứng: {note}
                          </p>
                        ))}
                      </div>

                      {/* Cột phải: Hướng xử lý đề xuất */}
                      <div className="space-y-2.5 min-w-0">
                        <div className="md:hidden text-[11px] font-medium uppercase tracking-wide text-[var(--admin-muted)]">
                          Hướng xử lý đề xuất
                        </div>
                        {row.recommendations.length > 0 ? (
                          row.recommendations.map(rec => (
                            <div key={rec.id} className="space-y-0.5">
                              <p className="text-sm font-medium text-[var(--admin-ink)] leading-snug">
                                {rec.actionVi}
                              </p>
                              <p className="text-xs font-normal text-[var(--admin-muted)] leading-relaxed">
                                {rec.rationaleVi}
                              </p>
                              {rec.verificationReasonVi && (
                                <p className={`text-xs font-normal ${SEMANTIC_TEXT.bad}`}>
                                  {rec.verificationReasonVi}
                                </p>
                              )}
                            </div>
                          ))
                        ) : (
                          <p className="text-xs font-normal text-[var(--admin-muted)]">
                            Tiếp tục theo dõi tồn kho và lịch sử tiêu thụ của mặt hàng này.
                          </p>
                        )}
                      </div>
                    </div>
                  ))}

                  {generalRecommendations.length > 0 && (
                    <div className="pt-4 mt-2 border-t border-[var(--admin-line)]/50 space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                        Khuyến nghị chung
                      </h4>
                      <div className="space-y-2.5">
                        {generalRecommendations.map(rec => (
                          <div key={rec.id} className="space-y-0.5">
                            <p className="text-sm font-medium text-[var(--admin-ink)]">
                              {rec.actionVi}
                            </p>
                            <p className="text-xs font-normal text-[var(--admin-muted)]">
                              {normalizeThresholdCopy(rec.rationaleVi)}
                            </p>
                            {rec.verificationReasonVi && (
                              <p className={`text-xs font-normal ${SEMANTIC_TEXT.bad}`}>
                                {rec.verificationReasonVi}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Phần 3 — Lưu ý về dữ liệu dự báo */}
          {result && groupedLimitations.length > 0 && (
            <section className="pt-5 pb-5 border-b border-[var(--admin-line)]/60 space-y-2">
              <h3 className={`text-sm font-medium ${SEMANTIC_TEXT.warn}`}>
                Lưu ý về dữ liệu dự báo
              </h3>
              <ul className="max-w-3xl space-y-1.5 text-xs font-normal text-[var(--admin-muted)] leading-relaxed">
                {groupedLimitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Phần 4 — Chi tiết kỹ thuật & Bằng chứng đối chiếu (thu gọn mặc định) */}
          {(session || result) && (
            <section className="pt-5">
              <div className="flex items-center justify-between gap-4">
                <h3 className="text-xs font-semibold text-[var(--admin-muted)]">
                  Chi tiết kỹ thuật &amp; Bằng chứng đối chiếu ({technicalCount})
                </h3>
                <button
                  type="button"
                  onClick={onToggleTechnical}
                  aria-expanded={showTechnical}
                  className="text-xs font-medium text-[var(--admin-muted)] hover:text-[var(--admin-ink)] underline-offset-4 hover:underline transition-colors"
                >
                  {showTechnical ? 'Ẩn' : 'Xem'}
                </button>
              </div>

              {showTechnical && (
                <div className="mt-3 pl-3 space-y-4 text-[11px] font-mono text-[var(--admin-muted)]">
                  {/* Metadata phiên & kiểm toán */}
                  <div className="pb-3 border-b border-[var(--admin-line)]/40 space-y-1">
                    {session && (
                      <div>
                        Phiên: <span className="text-[var(--admin-ink)]">{session.analysisSessionId}</span>
                      </div>
                    )}
                    {result && (
                      <>
                        <div>
                          analysisId: <span className="text-[var(--admin-ink)]">{result.analysisId}</span>
                        </div>
                        <div>
                          Audit ID: <span className="text-[var(--admin-ink)]">{result.auditRef}</span>
                        </div>
                        <div>
                          graphId: <span className="text-[var(--admin-ink)]">{result.graphId}</span>
                        </div>
                        <div>
                          checkpointRef:{' '}
                          <span className="text-[var(--admin-ink)]">{result.checkpointRef}</span>
                        </div>
                        <div>
                          Trạng thái xác minh:{' '}
                          <span className="text-[var(--admin-ink)]">{result.verificationStatus}</span>
                        </div>
                      </>
                    )}
                    {session && (
                      <div>
                        An toàn (bỏ qua LLM):{' '}
                        <span className="text-[var(--admin-ink)]">{session.skippedSafeCount}</span>
                      </div>
                    )}
                  </div>

                  {/* Mã quy tắc & trạng thái xác minh từng phát hiện */}
                  {result && result.findings.length > 0 && (
                    <div className="pb-3 border-b border-[var(--admin-line)]/40 space-y-1.5">
                      <div className="text-[var(--admin-ink)] font-medium">
                        Mã phát hiện gốc ({result.findings.length})
                      </div>
                      {result.findings.map(f => (
                        <div key={f.id} className="leading-relaxed">
                          <span className="text-[var(--admin-ink)]">{f.ruleCode}</span> [{f.severity}] ·{' '}
                          {f.itemName} · {f.verificationStatus}
                          {f.evidenceRefs.length > 0 ? ` · ${f.evidenceRefs.join(', ')}` : ''}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Nguyên văn giới hạn dữ liệu từ Backend */}
                  {result && result.limitations.length > 0 && (
                    <div className="pb-3 border-b border-[var(--admin-line)]/40 space-y-1">
                      <div className="text-[var(--admin-ink)] font-medium">
                        Giới hạn dữ liệu gốc ({result.limitations.length})
                      </div>
                      {result.limitations.map((lim, idx) => (
                        <div key={idx} className="leading-relaxed">
                          {lim}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Toàn bộ danh sách bằng chứng */}
                  {result && result.evidence.length > 0 && (
                    <div>
                      <div className="text-[var(--admin-ink)] font-medium mb-1">
                        Bằng chứng xác minh từ Backend ({result.evidence.length})
                      </div>
                      {result.evidence.map(ev => (
                        <TechnicalEvidenceRow key={ev.evidenceRef} ev={ev} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Phần 5 — Footer cố định */}
        <footer className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--admin-line)]/70 px-6 py-4">
          <div>
            {session && (
              <Link
                to={`/admin/agent-logs?scanSessionId=${encodeURIComponent(session.analysisSessionId)}`}
                className="text-xs font-normal text-[var(--admin-muted)] hover:text-[var(--admin-ink)] underline-offset-4 hover:underline transition-colors"
              >
                Xem nhật ký phiên
              </Link>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {session && session.failedCount > 0 && !status.running && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={retrying}
                onClick={onRetryFailed}
              >
                Thử lại mặt hàng thất bại ({session.failedCount})
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              Đóng lại
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={submitting || status.running}
              onClick={onStartAnalysis}
            >
              Phân tích mới
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
};

export const InventoryAnalysisPanel: React.FC<{
  purpose: InventoryAnalysisPurpose;
  onComplete?: () => void;
}> = ({ purpose, onComplete }) => {
  const toast = useToast();
  const copy = PURPOSE_COPY[purpose];
  const titleId = useId();
  const [status, setStatus] = useState<InventoryAnalysisSessionStatus>({
    running: false,
    session: null,
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [showTechnical, setShowTechnical] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastCompletedIdRef = useRef<string | null>(null);

  const fetchStatus = useCallback(
    async (sessionId?: string) => {
      try {
        const savedId =
          sessionId ??
          (typeof window !== 'undefined'
            ? (window.sessionStorage.getItem(storageKeyFor(purpose)) ?? undefined)
            : undefined);
        const data = await agentLogsApi.getInventoryAnalysisStatus(
          savedId ? { sessionId: savedId } : { purpose }
        );
        setStatus(data);
        if (data.session?.analysisSessionId && typeof window !== 'undefined') {
          window.sessionStorage.setItem(storageKeyFor(purpose), data.session.analysisSessionId);
        }
        if (data.session && !data.running && ['COMPLETED', 'PARTIAL'].includes(data.session.phase)) {
          if (lastCompletedIdRef.current !== data.session.analysisSessionId) {
            lastCompletedIdRef.current = data.session.analysisSessionId;
            onComplete?.();
          }
        }
      } catch {
        if (sessionId) {
          try {
            const fallback = await agentLogsApi.getInventoryAnalysisStatus({ purpose });
            setStatus(fallback);
          } catch {
            /* Silent background recovery */
          }
        }
      }
    },
    [purpose, onComplete]
  );

  // Recover active or latest session automatically on mount / tab switch / reload
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchStatus]);

  // Poll while session is active in background (even if modal is closed!)
  useEffect(() => {
    if (!status.running) return;
    const timer = window.setInterval(() => {
      void fetchStatus(status.session?.analysisSessionId);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [status.running, status.session?.analysisSessionId, fetchStatus]);

  // Lock body scroll and support Escape key while modal is open
  useEffect(() => {
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [modalOpen]);

  const handleStartAnalysis = async () => {
    if (submitting || status.running) {
      setModalOpen(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    setModalOpen(true);
    try {
      const data = await agentLogsApi.startInventoryAnalysis(purpose);
      setStatus(data);
      if (data.session?.analysisSessionId && typeof window !== 'undefined') {
        window.sessionStorage.setItem(storageKeyFor(purpose), data.session.analysisSessionId);
      }
      toast.info(`Đã khởi chạy phiên ${copy.buttonLabel.toLowerCase()} ở chế độ nền.`);
    } catch (err) {
      const msg = getErrorMessage(err) || 'Không thể khởi chạy phiên phân tích kho.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryFailed = async () => {
    const sessionId = status.session?.analysisSessionId;
    if (!sessionId || retrying || status.running) return;
    setRetrying(true);
    setError(null);
    try {
      const data = await agentLogsApi.retryFailedInventoryAnalysis(sessionId);
      setStatus(data);
      toast.info('Đã đưa các mặt hàng thất bại vào hàng đợi phân tích lại.');
    } catch (err) {
      const msg = getErrorMessage(err) || 'Không thể thử lại mặt hàng thất bại.';
      setError(msg);
      toast.error(msg);
    } finally {
      setRetrying(false);
    }
  };

  const session = status.session;
  const result = session?.result;
  const triggerMeta = result
    ? VERIFICATION_TRIGGER_VI[result.verificationStatus] ?? VERIFICATION_TRIGGER_VI.UNVERIFIED
    : null;

  return (
    <>
      <div className="inline-flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={status.running ? 'outline' : 'primary'}
          disabled={submitting}
          onClick={handleStartAnalysis}
          className="whitespace-nowrap"
        >
          {status.running ? 'Đang phân tích kho...' : copy.buttonLabel}
        </Button>
        {session && !status.running && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className={`rounded-md border border-[var(--admin-line)] px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--admin-soft)] ${
              triggerMeta ? SEMANTIC_TEXT[triggerMeta.tone] : 'text-[var(--admin-ink)]'
            }`}
          >
            {triggerMeta ? triggerMeta.label : 'Xem kết quả'}
          </button>
        )}
      </div>

      {modalOpen && (
        <InventoryAnalysisModalView
          purpose={purpose}
          status={status}
          error={error}
          submitting={submitting}
          retrying={retrying}
          showTechnical={showTechnical}
          onToggleTechnical={() => setShowTechnical(prev => !prev)}
          onClose={() => setModalOpen(false)}
          onStartAnalysis={handleStartAnalysis}
          onRetryFailed={handleRetryFailed}
          titleId={titleId}
        />
      )}
    </>
  );
};
