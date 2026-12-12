import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle
} from 'lucide-react';
import { agentLogsApi } from '../../api/agentLogs.api';
import { getErrorMessage } from '../../api/client';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { useToast } from '../../contexts/ToastContext';
import type {
  InventoryAnalysisEvidence,
  InventoryAnalysisPurpose,
  InventoryAnalysisSessionStatus,
  VerificationStatus
} from '../../types/inventory-analysis.types';

const VERIFICATION_BADGE: Record<VerificationStatus, { label: string; className: string }> = {
  VERIFIED: {
    label: 'Đã xác minh',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700'
  },
  PARTIAL: {
    label: 'Xác minh một phần',
    className: 'border-amber-200 bg-amber-50 text-amber-800'
  },
  UNVERIFIED: {
    label: 'Chưa xác minh',
    className: 'border-rose-200 bg-rose-50 text-rose-700'
  },
  STALE: {
    label: 'Dữ liệu đã cũ',
    className: 'border-orange-200 bg-orange-50 text-orange-800'
  }
};

const SEVERITY_BADGE: Record<string, string> = {
  CRITICAL: 'border-rose-300 bg-rose-100 text-rose-800',
  HIGH: 'border-amber-300 bg-amber-100 text-amber-800',
  MEDIUM: 'border-yellow-300 bg-yellow-50 text-yellow-800',
  LOW: 'border-slate-300 bg-slate-100 text-slate-700',
  INFO: 'border-blue-200 bg-blue-50 text-blue-700'
};

const PURPOSE_COPY: Record<InventoryAnalysisPurpose, { buttonLabel: string; modalTitle: string; subtitle: string }> = {
  PACKAGED_INVENTORY_ANALYSIS: {
    buttonLabel: 'Phân tích kho đóng gói',
    modalTitle: 'Phân tích kho sản phẩm đóng gói (Chỉ đọc)',
    subtitle: 'Đánh giá tồn khả dụng, khả năng bán, rủi ro thiếu hàng, hạn sử dụng và bằng chứng đã xác minh. Không tự tạo PR/PO.'
  },
  PREPARED_INVENTORY_ANALYSIS: {
    buttonLabel: 'Phân tích kho pha chế',
    modalTitle: 'Phân tích kho nguyên liệu & khả năng pha chế (Chỉ đọc)',
    subtitle: 'Đánh giá tồn nguyên liệu, công thức hiệu lực, số lượng có thể pha chế, sản phẩm bị ảnh hưởng (gồm sản phẩm lỗi công thức) và bằng chứng đã xác minh. Không tự tạo PR/PO.'
  }
};

const storageKeyFor = (purpose: InventoryAnalysisPurpose) => `inventory_analysis_session:${purpose}`;

function VerificationBadge({ status }: { status: VerificationStatus }) {
  const meta = VERIFICATION_BADGE[status] ?? VERIFICATION_BADGE.UNVERIFIED;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.className}`}>
      {status === 'VERIFIED' ? <ShieldCheck size={12} /> : status === 'UNVERIFIED' ? <XCircle size={12} /> : <ShieldAlert size={12} />}
      {meta.label}
    </span>
  );
}

function formatDateTime(value?: string | number | null): string {
  if (!value) return '—';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function EvidenceSummaryCard({ ev }: { ev: InventoryAnalysisEvidence }) {
  const m = ev.metrics;
  return (
    <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3 text-xs space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-[var(--admin-ink)]">{ev.itemName}</strong>
        <span className="font-mono text-[11px] text-[var(--admin-muted)]">{ev.evidenceRef}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[var(--admin-muted)]">
        {m.available !== undefined && <span>Khả dụng: <b className="text-[var(--admin-ink)]">{String(m.available)} {String(m.unit ?? m.baseUnit ?? '')}</b></span>}
        {m.physical !== undefined && <span>Vật lý: {String(m.physical)}</span>}
        {m.reserved !== undefined && <span>Giữ chỗ: {String(m.reserved)}</span>}
        {m.minThreshold !== undefined && <span>Ngưỡng: {String(m.minThreshold)}</span>}
        {Number(m.expiredQuantity ?? 0) > 0 && <span className="text-rose-600 font-semibold">Hết hạn: {String(m.expiredQuantity)}</span>}
        {Number(m.nearExpiryQuantity ?? 0) > 0 && <span className="text-amber-700 font-semibold">Cận hạn: {String(m.nearExpiryQuantity)}</span>}
        {m.coverageDays !== undefined && m.coverageDays !== null && <span>Đủ dùng ~{String(m.coverageDays)} ngày</span>}
        {m.method !== undefined && <span>Dự báo: {String(m.method)} ({String(m.confidence ?? 'LOW')})</span>}
        {m.saleUnavailableReason !== undefined && m.saleUnavailableReason !== null && (
          <span className="text-rose-600 font-semibold">Lý do không bán được: {String(m.saleUnavailableReason)}</span>
        )}
      </div>
      {Array.isArray(m.affectedProducts) && m.affectedProducts.length > 0 && (
        <div className="pt-1 border-t border-[var(--admin-line)]">
          <span className="font-semibold text-[var(--admin-ink)]">Sản phẩm pha chế bị ảnh hưởng: </span>
          {(m.affectedProducts as Array<{ productName: string; producibleServings: number; isLimitingIngredient?: boolean }>).map((p, idx) => (
            <span key={idx} className="inline-block mr-2">
              {p.productName} ({p.producibleServings} phần{p.isLimitingIngredient ? ' · giới hạn' : ''})
            </span>
          ))}
        </div>
      )}
      <div className="text-[10px] text-[var(--admin-muted)] font-mono truncate">
        Nguồn: {ev.sourceId} · Phiên bản: {ev.sourceVersion.slice(0, 12)} · Đọc lúc: {formatDateTime(ev.readAt)}
      </div>
    </div>
  );
}

export const InventoryAnalysisPanel: React.FC<{
  purpose: InventoryAnalysisPurpose;
  onComplete?: () => void;
}> = ({ purpose, onComplete }) => {
  const toast = useToast();
  const copy = PURPOSE_COPY[purpose];
  const [status, setStatus] = useState<InventoryAnalysisSessionStatus>({ running: false, session: null });
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastCompletedIdRef = useRef<string | null>(null);

  const fetchStatus = useCallback(async (sessionId?: string) => {
    try {
      const savedId = sessionId ?? (typeof window !== 'undefined' ? window.sessionStorage.getItem(storageKeyFor(purpose)) ?? undefined : undefined);
      const data = await agentLogsApi.getInventoryAnalysisStatus(savedId ? { sessionId: savedId } : { purpose });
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
      // Fallback to latest by purpose if stored sessionId was cleared
      if (sessionId) {
        try {
          const fallback = await agentLogsApi.getInventoryAnalysisStatus({ purpose });
          setStatus(fallback);
        } catch { /* Silent background recovery */ }
      }
    }
  }, [purpose, onComplete]);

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
  const progressPct = session && session.totalCount > 0
    ? Math.min(100, Math.round((session.checkedCount / session.totalCount) * 100))
    : status.running ? 15 : 0;

  return (
    <>
      <div className="inline-flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={status.running ? 'outline' : 'primary'}
          disabled={submitting}
          onClick={handleStartAnalysis}
          className="inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          {status.running ? <Clock size={14} className="animate-spin" /> : <Sparkles size={14} />}
          <span>{status.running ? 'Đang phân tích kho...' : copy.buttonLabel}</span>
        </Button>
        {session && !status.running && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--admin-line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
          >
            {result ? <VerificationBadge status={result.verificationStatus} /> : <span>Xem kết quả</span>}
          </button>
        )}
      </div>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={copy.modalTitle}
        size="lg"
      >
        <div className="space-y-4 text-sm text-[var(--admin-ink)]">
          <p className="text-xs text-[var(--admin-muted)]">{copy.subtitle}</p>

          {error && (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </div>
          )}

          {session && (
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">Phiên:</span>
                  <code className="text-xs">{session.analysisSessionId}</code>
                </div>
                <div className="flex items-center gap-2">
                  {result && <VerificationBadge status={result.verificationStatus} />}
                  <span className="text-xs text-[var(--admin-muted)]">
                    {status.running ? 'Đang chạy nền (có thể đóng hộp thoại)' : `Hoàn tất lúc ${formatDateTime(session.finishedAt)}`}
                  </span>
                </div>
              </div>

              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full transition-all ${status.running ? 'bg-blue-600' : session.failedCount > 0 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-lg border border-[var(--admin-line)] bg-white/80 dark:bg-slate-900/40 p-2">
                  <div className="text-[var(--admin-muted)]">Đã kiểm tra</div>
                  <div className="font-bold text-base">{session.checkedCount}/{session.totalCount}</div>
                </div>
                <div className="rounded-lg border border-[var(--admin-line)] bg-white/80 dark:bg-slate-900/40 p-2">
                  <div className="text-[var(--admin-muted)]">Đã phân tích</div>
                  <div className="font-bold text-base text-blue-700">{session.analyzedCount}</div>
                </div>
                <div className="rounded-lg border border-[var(--admin-line)] bg-white/80 dark:bg-slate-900/40 p-2">
                  <div className="text-[var(--admin-muted)]">An toàn (bỏ qua LLM)</div>
                  <div className="font-bold text-base text-emerald-700">{session.skippedSafeCount}</div>
                </div>
                <div className="rounded-lg border border-[var(--admin-line)] bg-white/80 dark:bg-slate-900/40 p-2">
                  <div className="text-[var(--admin-muted)]">Thất bại</div>
                  <div className={`font-bold text-base ${session.failedCount > 0 ? 'text-rose-600' : ''}`}>{session.failedCount}</div>
                </div>
              </div>

              {session.warning && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                  <span>{session.warning}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={submitting || status.running}
                    onClick={handleStartAnalysis}
                  >
                    <RefreshCw size={13} className="mr-1" />
                    Phân tích mới
                  </Button>
                  {session.failedCount > 0 && !status.running && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={retrying}
                      onClick={handleRetryFailed}
                    >
                      Thử lại mặt hàng thất bại ({session.failedCount})
                    </Button>
                  )}
                </div>
                <Link
                  to={`/admin/agent-logs?scanSessionId=${encodeURIComponent(session.analysisSessionId)}`}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  Xem nhật ký kiểm toán phiên →
                </Link>
              </div>
            </div>
          )}

          {result && (
            <div className="space-y-4">
              {result.findings.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800 text-xs">
                  <CheckCircle2 size={16} />
                  <span>Không ghi nhận rủi ro tồn kho hoặc lỗi công thức nào cần cảnh báo.</span>
                </div>
              ) : (
                <section className="space-y-2">
                  <h4 className="font-semibold text-sm">Nhận định & Rủi ro ({result.findings.length})</h4>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {result.findings.map(f => (
                      <div key={f.id} className="rounded-lg border border-[var(--admin-line)] p-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${SEVERITY_BADGE[f.severity] ?? ''}`}>
                              {f.ruleCode}
                            </span>
                            <strong className="text-xs">{f.titleVi}</strong>
                          </div>
                          <VerificationBadge status={f.verificationStatus} />
                        </div>
                        <p className="text-xs text-[var(--admin-muted)]">{f.detailVi}</p>
                        {f.verificationReasonVi && (
                          <p className="text-[11px] text-rose-700">Ghi chú kiểm chứng: {f.verificationReasonVi}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {result.recommendations.length > 0 && (
                <section className="space-y-2">
                  <h4 className="font-semibold text-sm">Đề xuất hướng xử lý kho ({result.recommendations.length})</h4>
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {result.recommendations.map(rec => (
                      <div key={rec.id} className="rounded-lg border border-[var(--admin-line)] p-3 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-xs">{rec.actionVi}</strong>
                          <VerificationBadge status={rec.verificationStatus} />
                        </div>
                        <p className="text-xs text-[var(--admin-muted)]">{rec.rationaleVi}</p>
                        {rec.verificationReasonVi && (
                          <p className="text-[11px] text-rose-700">{rec.verificationReasonVi}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {result.limitations.length > 0 && (
                <section className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-1 text-xs text-amber-900">
                  <strong className="block">Giới hạn dữ liệu & lưu ý</strong>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {result.limitations.map((lim, i) => <li key={i}>{lim}</li>)}
                  </ul>
                </section>
              )}

              {result.evidence.length > 0 && (
                <details className="rounded-lg border border-[var(--admin-line)] p-3">
                  <summary className="cursor-pointer text-xs font-semibold">
                    Bằng chứng đã xác minh từ Backend ({result.evidence.length}) · Audit: {result.auditRef}
                  </summary>
                  <div className="mt-3 space-y-2 max-h-64 overflow-y-auto pr-1">
                    {result.evidence.map(ev => <EvidenceSummaryCard key={ev.evidenceRef} ev={ev} />)}
                  </div>
                  <div className="mt-2 pt-2 border-t border-[var(--admin-line)] text-[11px] font-mono text-[var(--admin-muted)] space-y-0.5">
                    <div>analysisId: {result.analysisId}</div>
                    <div>graphId: {result.graphId}</div>
                    <div>checkpointRef: {result.checkpointRef}</div>
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
};
