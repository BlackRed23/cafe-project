import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, BookOpen, ClipboardList, Clock3, Database,
  ExternalLink, LockKeyhole, RefreshCw, ShieldCheck, Sparkles, Workflow } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { agentWorkspaceApi } from '../../api/agentWorkspace.api';
import { purchaseRequestsApi } from '../../api/purchaseRequests.api';
import type { PurchaseRequest } from '../../types/purchaseRequest.types';
import type { AgentRunSummary, AuditPage, WorkflowEvidencePage, WorkflowRunEvidence, WorkflowVerificationReceipt } from '../../features/agent/agentWorkspace.types';
import { AGENT_PHASES, EMPTY_EVIDENCE, phaseEvidence, auditActionText, auditReasonText, auditResultText, auditStatusConflict, auditStatusForDisplay } from '../../features/agent/agentWorkspace.presentation';
import { AgentStatusPill } from '../../features/agent/AgentStatusPill';
import { GraphPurchasingPanel } from '../../features/agent/GraphPurchasingPanel';
import '../../features/agent/agent-workspace.css';

const dateText = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Chưa được ghi nhận';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
};
const safeError = (error: unknown) => {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 401) return 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.';
  if (status === 403) return 'Bạn không có quyền truy cập dữ liệu này (403).';
  if (status === 404) return 'Không tìm thấy run thuộc phạm vi quyền truy cập (404).';
  // Do not render raw backend stack traces, internal responses or error payloads.
  if (error instanceof Error && error.message.startsWith('Mã run')) return error.message;
  if (error instanceof Error && /cấu trúc|xác minh|không hợp lệ/.test(error.message)) return error.message;
  return 'Không tải được dữ liệu. Vui lòng thử lại hoặc kiểm tra quyền truy cập.';
};

const Section: React.FC<{ title: string; eyebrow: string; children: React.ReactNode; id?: string }> =
  ({ title, eyebrow, children, id }) => (
    <section id={id} className="agent-panel" aria-label={title}>
      <div className="agent-section-head"><span className="agent-eyebrow">{eyebrow}</span><h2>{title}</h2></div>
      {children}
    </section>
  );

const Unavailable: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <p className="agent-unavailable"><Database size={15} aria-hidden="true" /> {children || EMPTY_EVIDENCE}</p>
);

const quantityText = (value: string, unit: string) => `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 6 }).format(Number(value))} ${unit === 'piece' ? 'cái' : unit}`;
const verificationMessage = (receipt: WorkflowVerificationReceipt): string => {
  switch (receipt.state) {
    case 'MODE_UNAVAILABLE': return 'Agent chưa được cấu hình để kiểm chứng luồng phân tích chỉ đọc. Chưa thực hiện tác vụ.';
    case 'DISABLED': return 'AI Agent đang tắt trong cài đặt hệ thống.';
    case 'BUSY': return 'Đang có phiên kiểm tra khác. Hãy xem nhật ký trước khi bắt đầu phiên mới.';
    case 'COOLDOWN': return `Chưa thể kiểm tra lại${receipt.cooldownRemainingSeconds ? ` trong ${receipt.cooldownRemainingSeconds} giây` : ' ngay'}.`;
    case 'RECORDED': return 'Đã nhận mã phiên phân tích. Đối chiếu với bằng chứng đã lưu bên dưới để xác định các bước thực sự chạy.';
    case 'NO_EVIDENCE': return 'Chưa có bằng chứng phiên phân tích. Hãy xem nhật ký để xác định nguyên nhân.';
    default: return 'Chưa xác nhận được kết quả. Không tự động thử lại; hãy làm mới nhật ký để đối chiếu.';
  }
};

export function WorkflowEvidenceDetail({ run, showAuditLink = true }: { run: WorkflowRunEvidence; showAuditLink?: boolean }) {
  const phases: Array<[string, boolean]> = [
    ['Nhận thức dữ liệu tồn kho', run.perception.length > 0 && run.events.some(e => e.title === 'Nhận thức' && e.state === 'verified')],
    ['Lập kế hoạch truy vấn', run.planVerified],
    ['Mô hình AI lựa chọn công cụ', !!run.selectedTool],
    ['Công cụ được chọn đã trả dữ liệu hợp lệ', run.llmReadVerified],
    ['Thực thi công cụ và quan sát kết quả', run.registeredReads > 0],
    ['Đánh giá dữ liệu nghiệp vụ', run.evaluated],
    ['Ghi nhận quyết định', run.decisionRecorded],
    ['Lưu tiến trình và nhật ký', run.auditRecorded && run.checkpointDurable],
  ];
  const ingredientName = (id: string) => run.ingredients.find(item => item.id === id)?.name || 'Nguyên liệu thuộc phiên phân tích';
  const recommendationUnit = run.perception.length === 1 ? run.perception[0].baseUnit : '';
  const forecast = run.perception.length === 1 ? run.perception[0] : null;
  const decisionLabel = run.recommendation?.status === 'HOLD' ? 'Cần xác nhận trước khi đặt thêm hàng'
    : run.recommendation?.status === 'NO_PURCHASE_NEEDED' ? 'Chưa cần nhập thêm'
    : run.recommendation?.status === 'REVIEW_CANDIDATE' ? 'Có phương án bổ sung cần xem xét' : null;
  return <div className="agent-run-summary agent-workflow-evidence">
    <div className="agent-record-head"><strong>{run.ingredients.map(item => item.name || 'Nguyên liệu').join(', ')}</strong><AgentStatusPill status={run.status} /></div>
    <p className="agent-intro">{dateText(run.recordedAt)} · {run.readOnly ? 'Phân tích chỉ đọc' : 'Luồng đề xuất mua hàng'}. Đây là dữ liệu ghi nhận tại thời điểm thực hiện, không phải số tồn kho hiện tại.</p>
    {decisionLabel ? <p className="font-semibold">{decisionLabel}</p> : run.reason && <p className="agent-warning" role="status">{run.reason}</p>}
    {run.replayCached && <p className="agent-warning">Phiên này sử dụng lại bằng chứng đã lưu, không xác nhận có lời gọi công cụ mới.</p>}
    {forecast && <div className="space-y-2">
      <h3 className="agent-subheading">Còn đủ dùng trong bao lâu?</h3>
      <dl className="agent-facts">
        <div><dt>Còn có thể sử dụng</dt><dd>{quantityText(forecast.availableQuantity, forecast.baseUnit)}</dd></div>
        <div><dt>Thời gian sử dụng ước tính</dt><dd>{forecast.projectedDaysRemaining == null ? 'Chưa xác định' : quantityText(String(forecast.projectedDaysRemaining), 'ngày')}</dd></div>
      </dl>
      {forecast.forecastConfidence === 'LOW' && <p className="agent-warning">Độ tin cậy thấp{forecast.observedConsumptionMovements !== undefined && forecast.demandWindowDays !== undefined ? `: chỉ ghi nhận ${forecast.observedConsumptionMovements} giao dịch tiêu hao trong ${forecast.demandWindowDays} ngày` : ''}. Không thể cam kết đủ nguyên liệu cho một kỳ dự trữ cụ thể.</p>}
      {run.stockoutBeforeLeadTime && <p className="agent-warning">Có nguy cơ hết nguyên liệu trước ngày giao hàng dự kiến. Người quản lý cần xác nhận thời điểm giao thực tế hoặc tìm phương án cung ứng kịp thời.</p>}
    </div>}
    <h3 className="agent-subheading">AI Agent đã đánh giá nhu cầu</h3>
    {run.recommendation ? <>
      <p>{run.recommendation.status === 'HOLD' ? 'Chưa đủ điều kiện để tiến hành mua hàng.' : run.recommendation.status === 'NO_PURCHASE_NEEDED' ? 'Chưa cần mua bổ sung theo kết quả đánh giá.' : 'Có phương án bổ sung để người quản lý xem xét.'}</p>
      {run.recommendation.confirmed && recommendationUnit && <dl className="agent-facts">
        <div><dt>Mức tồn cần duy trì</dt><dd>{quantityText(run.recommendation.confirmed.targetBase, recommendationUnit)}</dd></div>
        <div><dt>Thiếu trước khi đối chiếu hàng đang đặt</dt><dd>{quantityText(run.recommendation.confirmed.shortageBase, recommendationUnit)}</dd></div>
        {run.recommendation.status !== 'HOLD' && <div><dt>Lượng mua tham chiếu (chưa phê duyệt)</dt><dd>{run.recommendation.confirmed.purchaseBase === null ? 'Chưa xác định' : quantityText(run.recommendation.confirmed.purchaseBase, recommendationUnit)}</dd></div>}
      </dl>}
      {run.recommendation.status === 'HOLD' && run.recommendation.reasons.length > 0 && <div className="space-y-1">
        <h3 className="agent-subheading">Người quản lý cần xác nhận</h3>
        <ul className="agent-workflow-findings">{run.recommendation.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
        <p className="agent-footnote">Agent đã phân tích dữ liệu. Chưa đủ bằng chứng để xác định lượng đặt cuối cùng; không phải tất cả các mục trên đều là lỗi hệ thống.</p>
      </div>}
    </> : <Unavailable>Chưa có kết quả đánh giá nghiệp vụ được xác minh cho phiên này.</Unavailable>}
    {run.reconciliation && (() => {
      const rec = run.reconciliation;
      const unit = run.perception.find(p => p.ingredientId === rec.ingredientId)?.baseUnit ?? '';
      const amount = (v: string | null) => v === null || !unit ? 'Chưa xác minh' : quantityText(v, unit);
      const decision = { ADMIN_REVIEW: 'Cần kiểm tra chứng từ trước khi điều chỉnh', INCREASE: 'Xem xét tăng lượng đặt', DECREASE: 'Xem xét giảm lượng đặt', KEEP: 'Giữ lượng đặt hiện có' }[rec.decision];
      return <section className="space-y-2">
        <h3 className="agent-subheading">Đối chiếu yêu cầu nhập hàng hiện có</h3>
        <p>{decision}. Đây là kết quả tại thời điểm phân tích, không tự sửa yêu cầu nhập.</p>
        <dl className="agent-facts">
          <div><dt>Nhu cầu trước đối chiếu</dt><dd>{amount(rec.grossDemandBase)}</dd></div>
          <div><dt>Hàng chưa nhận đã xác minh</dt><dd>{amount(rec.outstandingBase)}</dd></div>
          <div><dt>Lượng cần điều chỉnh</dt><dd>{amount(rec.deltaBase)}</dd></div>
        </dl>
        <p>Bằng chứng đối chiếu: {rec.evidenceComplete ? 'Đầy đủ theo kết quả kiểm tra' : 'Chưa đầy đủ — không suy diễn số lượng còn thiếu'}.</p>
        {rec.reasons.length > 0 && <ul className="agent-workflow-findings">{rec.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>}
        {rec.purchaseRequestIds.map(id => {
          const status = run.perception.find(p => p.ingredientId === rec.ingredientId)?.outstandingPurchaseRequests?.find(pr => pr.id === id)?.status;
          const label = status ? { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', SENT: 'Đã gửi' }[status] : 'Chưa có trạng thái đã lưu';
          return <Link key={id} className="agent-text-link" to={'/admin/purchase-requests/' + encodeURIComponent(id)}>Xem yêu cầu nhập #{id.slice(-8).toUpperCase()} · {label} <ArrowRight size={15} /></Link>;
        })}
      </section>;
    })()}
    <details className="agent-workflow-refs"><summary>Xem chi tiết kỹ thuật và bằng chứng thực thi ({run.registeredReads} lượt truy vấn hợp lệ)</summary>
      <h3 className="agent-subheading">Bằng chứng theo từng bước</h3>
      <div className="agent-workflow-checklist">{phases.map(([label, confirmed]) => <div key={label}>
        <span>{label}</span><span className="agent-status" data-tone={confirmed ? 'good' : 'neutral'}>{confirmed ? 'Có bằng chứng' : 'Chưa có bằng chứng'}</span>
      </div>)}</div>
      <p className="agent-footnote">Bằng chứng thực thi không đồng nghĩa nghiệp vụ đã được phê duyệt.</p>
      {run.perception.map(p => <div key={p.ingredientId}>
        <h3 className="agent-subheading">Dữ liệu nguồn: {ingredientName(p.ingredientId)}</h3>
        <dl className="agent-facts">
          <div><dt>Tồn thực tế</dt><dd>{quantityText(p.physicalQuantity, p.baseUnit)}</dd></div>
          <div><dt>Đang giữ chỗ</dt><dd>{quantityText(p.reservedQuantity, p.baseUnit)}</dd></div>
          <div><dt>Ngưỡng tồn tối thiểu</dt><dd>{quantityText(p.thresholdQuantity, p.baseUnit)}</dd></div>
        </dl>
      </div>)}
      {run.findings.length > 0 && <ul className="agent-workflow-findings">{run.findings.map((finding, i) => <li key={i}>{finding}</li>)}</ul>}
      <h3 className="agent-subheading">Thứ tự thực thi thực tế</h3>
      <p className="agent-intro">{run.selectedTool ? `Mô hình AI chọn: ${run.selectedTool}.` : 'Chưa ghi nhận lựa chọn công cụ hợp lệ từ mô hình AI.'}</p>
      <ol className="agent-timeline">{run.events.map(event => <li key={event.order}>
        <span className="agent-phase-index">{event.order}</span>
        <div><div className="agent-phase-title"><strong>{event.title}</strong><span>{dateText(event.at)}</span></div>
          <p>{event.description}</p>
          {event.tool && <p>Công cụ: {event.tool}{event.attempt !== null ? ` · Lần ${event.attempt}` : ''}{event.durationMs !== null ? ` · ${event.durationMs} ms` : ''}</p>}
          {event.plannedTools.length > 0 && <p>Kế hoạch: {event.plannedTools.join(' → ')}</p>}
          {event.reason && <p>{event.reason}</p>}
        </div><span className="agent-status" data-tone={event.state === 'verified' ? 'good' : event.state === 'held' ? 'warn' : 'neutral'}>{event.state === 'verified' ? 'Đã kiểm tra' : event.state === 'held' ? 'Cần xem xét' : 'Đã ghi nhận'}</span>
      </li>)}</ol>
      <p>Mã phiên phân tích: <code>{run.graphId}</code></p><p>Mã phiên quét: <code>{run.scanSessionId}</code></p><p>Mã nhật ký: <code>{run.auditId}</code></p>
      <p>Lưu tiến trình (checkpoint): {run.checkpointDurable ? 'Đã ghi nhận lưu bền vững' : 'Chưa xác minh lưu bền vững'}</p>
      <p>Nhật ký kiểm toán (audit): {run.auditRecorded ? 'Đã ghi nhận bước lưu nhật ký' : 'Chưa xác minh bước lưu nhật ký'}</p>
    </details>
    {showAuditLink && <Link className="agent-text-link" to={'/admin/agent-logs?scanSessionId=' + encodeURIComponent(run.scanSessionId)}>Đối chiếu nhật ký phiên <ArrowRight size={15} /></Link>}
  </div>;
}

function WorkflowEvidencePanel() {
  const [ingredients, setIngredients] = useState<Array<{ id: string; name: string; sku: string }>>([]);
  const [ingredientId, setIngredientId] = useState('');
  const [ingredientError, setIngredientError] = useState(false);
  const [page, setPage] = useState<WorkflowEvidencePage | null>(null);
  const [selectedAuditId, setSelectedAuditId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<WorkflowVerificationReceipt | null>(null);
  const lock = useRef(false);
  const selectedRun = page?.runs.find(run => run.auditId === selectedAuditId) ?? null;
  const load = async (target?: WorkflowVerificationReceipt | null, latest = false) => {
    setLoading(true); setLoadError(null);
    try {
      const data = await agentWorkspaceApi.workflowRuns();
      setPage(data);
      setSelectedAuditId(old => target?.state === 'RECORDED' ?
        data.runs.find(run => run.graphId === target.graphId && (!target.scanSessionId || run.scanSessionId === target.scanSessionId))?.auditId ?? '' :
        data.runs.some(run => run.auditId === old) ? old : latest ? data.runs[0]?.auditId ?? '' : '');
    } catch { setLoadError('Không tải được bằng chứng phiên phân tích. Hãy làm mới để đối chiếu.'); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    void load(null, true);
    agentWorkspaceApi.workflowIngredients().then(setIngredients).catch(() => setIngredientError(true));
  }, []);
  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ingredientId || lock.current || !ingredients.some(item => item.id === ingredientId)) return;
    lock.current = true; setBusy(true); setReceipt(null); setSelectedAuditId('');
    try {
      const result = await agentWorkspaceApi.verifyWorkflow(ingredientId);
      setReceipt(result);
      await load(result);
    } catch { setReceipt({ state: 'UNCONFIRMED' }); await load(null); }
    finally { lock.current = false; setBusy(false); }
  };
  return <Section eyebrow="KIỂM CHỨNG THỰC THI" title="Theo dõi luồng phân tích của AI Agent" id="workflow-verification">
    <p className="agent-intro">Chọn một nguyên liệu để kiểm tra bằng quy trình Agent thực tế. Phiên kiểm chứng chỉ đọc dữ liệu, không tự tạo đơn mua hoặc phê duyệt nhập hàng.</p>
    <form className="agent-run-form agent-workflow-form" onSubmit={start}>
      <label htmlFor="verification-ingredient">Nguyên liệu cần phân tích</label>
      <div className="agent-input-row"><select id="verification-ingredient" value={ingredientId} disabled={busy} onChange={e => setIngredientId(e.target.value)}>
        <option value="">Chọn nguyên liệu đang hoạt động</option>{ingredients.map(item => <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ''}</option>)}
      </select><button type="submit" disabled={!ingredientId || busy || loading}>{busy ? 'Đang phân tích…' : 'Bắt đầu phân tích'}</button></div>
      {ingredientError && <p className="agent-error">Chưa tải được danh sách nguyên liệu. Hãy kiểm tra kết nối và tải lại trang.</p>}
      <Link className="agent-text-link" to="/admin/ingredients">Xem kho và chuẩn bị dữ liệu nguyên liệu <ArrowRight size={15} /></Link>
    </form>
    {busy && <p className="agent-loading" role="status">Đang thực hiện phiên phân tích. Không hiển thị bước thành công cho tới khi nhận bằng chứng đã lưu.</p>}
    {receipt && <p className={receipt.state === 'RECORDED' ? 'agent-intro' : 'agent-warning'} role="status">{verificationMessage(receipt)}</p>}
    {receipt?.scanSessionId && receipt.state !== 'RECORDED' && <Link className="agent-text-link" to={'/admin/agent-logs?scanSessionId=' + encodeURIComponent(receipt.scanSessionId)}>Xem nhật ký phiên vừa yêu cầu</Link>}
    <div className="agent-record-head"><label htmlFor="workflow-audit-select"><strong>Phiên phân tích đã lưu</strong></label>
      <button type="button" className="agent-outline" disabled={busy || loading} onClick={() => void load(receipt)}><RefreshCw size={15} /> Làm mới bằng chứng</button></div>
    {loadError && <p className="agent-error" role="alert">{loadError}</p>}
    {loading && <p className="agent-loading" role="status">Đang tải nhật ký thực thi…</p>}
    {page && !loading && <><select id="workflow-audit-select" className="agent-workflow-select" disabled={busy} value={selectedAuditId} onChange={e => setSelectedAuditId(e.target.value)}>
      <option value="">Chọn phiên cần đối chiếu</option>{page.runs.map(run => <option key={run.auditId} value={run.auditId}>{dateText(run.recordedAt)} · {run.ingredients.map(item => item.name || 'Nguyên liệu').join(', ')} · {run.scanSessionId}</option>)}
    </select><p className="agent-footnote">Tối đa 30 bản ghi gần nhất thuộc tài khoản đang đăng nhập.{page.omitted > 0 ? ` Có ${page.omitted} bản ghi chưa đủ điều kiện đối chiếu phiên; xem nhật ký chi tiết.` : ''}</p></>}
    {selectedRun && !busy && !loading && !loadError ? <WorkflowEvidenceDetail run={selectedRun} /> : !busy && !loading && !loadError && <Unavailable>{receipt?.state === 'RECORDED' ? 'Chưa chọn được bằng chứng của phiên vừa thực hiện. Làm mới hoặc chọn đúng phiên để đối chiếu.' : 'Chưa chọn phiên có bằng chứng thực thi. Không tự dựng kết quả.'}</Unavailable>}
  </Section>;
}

export const AdminAgentWorkspacePage: React.FC = () => {
  const { isAdmin, isStaff } = useAuth();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('runId') || '';
  const selectedGraph = params.get('proposalGraph') || '';
  const [runInput, setRunInput] = useState(selectedId);
  const [runResult, setRunResult] = useState<{
    id: string; revision: number; value: AgentRunSummary | null; error: string | null
  } | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [runRefresh, setRunRefresh] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditRefresh, setAuditRefresh] = useState(0);
  const [auditResult, setAuditResult] = useState<{
    page: number; revision: number; value: AuditPage | null; error: string | null
  } | null>(null);
  const [purchasingResult, setPurchasingResult] = useState<{
    value: PurchaseRequest[]; error: string | null
  } | null>(null);

  const matchedRun = runResult?.id === selectedId && runResult.revision === runRefresh ? runResult : null;
  const run = isAdmin ? matchedRun?.value || null : null;
  const runLoading = isAdmin && Boolean(selectedId) && !matchedRun;
  const runError = inputError || matchedRun?.error || null;
  const matchedAudit = auditResult?.page === auditPage && auditResult.revision === auditRefresh ? auditResult : null;
  const audit = matchedAudit?.value || null;
  const auditLoading = (isAdmin || isStaff) && !matchedAudit;
  const auditError = matchedAudit?.error || null;
  const requests = purchasingResult?.value || [];
  const purchasingLoading = (isAdmin || isStaff) && !purchasingResult;
  const purchasingError = purchasingResult?.error || null;

  useEffect(() => {
    let alive = true;
    if (!isAdmin || !selectedId) return;
    agentWorkspaceApi.runSummary(selectedId).then(data => {
      if (alive) setRunResult({ id: selectedId, revision: runRefresh, value: data, error: null });
    }).catch(error => {
      if (alive) setRunResult({ id: selectedId, revision: runRefresh, value: null, error: safeError(error) });
    });
    return () => { alive = false; };
  }, [isAdmin, selectedId, runRefresh]);
  useEffect(() => {
    let alive = true;
    if (!isAdmin && !isStaff) return;
    agentWorkspaceApi.auditPage(auditPage).then(page => {
      if (alive) setAuditResult({ page: auditPage, revision: auditRefresh, value: page, error: null });
    }).catch(error => {
      if (alive) setAuditResult({ page: auditPage, revision: auditRefresh, value: null, error: safeError(error) });
    });
    return () => { alive = false; };
  }, [isAdmin, isStaff, auditPage, auditRefresh]);
  useEffect(() => {
    let alive = true;
    if (!isAdmin && !isStaff) return;
    purchaseRequestsApi.getPurchaseRequests().then(data => {
      if (alive) setPurchasingResult({ value: data.filter(request => request.aiGenerated === true).slice(0, 8), error: null });
    }).catch(error => { if (alive) setPurchasingResult({ value: [], error: safeError(error) }); });
    return () => { alive = false; };
  }, [isAdmin, isStaff]);

  const findRun = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const id = runInput.trim();
    if (id && !/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
      setInputError('Mã run không hợp lệ. Chỉ sử dụng chữ, số, dấu gạch ngang hoặc gạch dưới.');
      return;
    }
    setInputError(null);
    const next = new URLSearchParams(params);
    if (id) next.set('runId', id); else next.delete('runId');
    setParams(next);
    if (id === selectedId) setRunRefresh(value => value + 1);
  };

  return (
    <div className="agent-workspace">
      <header className="agent-hero">
        <div className="agent-hero-content">
          <span className="agent-kicker"><Sparkles size={15} aria-hidden="true" /> AGENT OPERATIONS / 01</span>
          <h1>Trung tâm AI Agent</h1>
          <p>Quan sát các quyết định có bằng chứng, nhận diện trạng thái cần xem xét và điều hướng đến đúng nghiệp vụ.</p>
          <div className="agent-hero-links">
            <Link to="/admin/agent-logs"><BookOpen size={16} aria-hidden="true" /> Nhật ký chi tiết</Link>
            <Link to="/admin/ingredients"><Database size={16} aria-hidden="true" /> Kho nguyên liệu</Link>
            <Link to="/admin/purchase-requests"><ClipboardList size={16} aria-hidden="true" /> Yêu cầu nhập hàng</Link>
          </div>
        </div>
        <div className="agent-hero-mark" aria-hidden="true"><Workflow size={66} strokeWidth={1} /><span>Evidence first.</span></div>
      </header>

      {isAdmin && <WorkflowEvidencePanel />}

      {isAdmin && <GraphPurchasingPanel selectedId={selectedGraph} select={graphId => {
        const next = new URLSearchParams(params);
        next.set('proposalGraph', graphId);
        setParams(next);
      }} />}

      <details className="agent-panel agent-legacy-details"><summary>Tra cứu thực thi theo mã và thông tin bổ sung</summary>
      <div className="agent-stat-grid" aria-label="Tổng quan khả năng">
        <div className="agent-stat"><span>QUYỀN HIỆN TẠI</span><strong>{isAdmin ? 'ADMIN' : isStaff ? 'STAFF' : 'Không xác định'}</strong><small>Backend kiểm tra quyền độc lập</small></div>
        <div className="agent-stat"><span>RUN ĐƯỢC CHỌN</span><strong>{run ? 'Đã xác minh' : runLoading ? 'Đang tải' : 'Chưa xác minh'}</strong><small>{selectedId ? 'Tra cứu theo mã run' : 'Chưa có API danh sách run'}</small></div>
        <div className="agent-stat"><span>TRẠNG THÁI</span><strong>{run ? <AgentStatusPill status={run.status} /> : 'Chưa có dữ liệu'}</strong><small>Chỉ phản ánh trạng thái Backend</small></div>
        <div className="agent-stat"><span>HÀNH ĐỘNG</span><strong>{run?.blocked ? 'Chờ xem xét' : 'Chỉ đọc'}</strong><small>Không tự động cấp quyền phê duyệt</small></div>
      </div>

      <div className="agent-main-grid">
        <div className="agent-main-column">
          <Section eyebrow="01 / AGENT WORKSPACE" title="Theo dõi lần thực thi">
            {isAdmin ? (
              <form className="agent-run-form" onSubmit={findRun}>
                <label htmlFor="agent-run-id">Mã run do Backend cung cấp</label>
                <div className="agent-input-row">
                  <input id="agent-run-id" value={runInput} onChange={e => { setRunInput(e.target.value); setInputError(null); }} maxLength={120}
                    placeholder="Nhập mã AgentExecution" autoComplete="off" aria-describedby="agent-run-help" />
                  <button type="submit">Tra cứu</button>
                  <button type="button" className="agent-outline" aria-label="Tải lại run"
                    disabled={!selectedId || runLoading} onClick={() => setRunRefresh(n => n + 1)}><RefreshCw size={17} /></button>
                </div>
                <p id="agent-run-help" className="agent-footnote">Chỉ run thuộc chính tài khoản ADMIN đăng nhập mới được xem. Chưa có API danh sách/current run.</p>
              </form>
            ) : <Unavailable>STAFF có quyền xem nhật ký, nhưng API tóm tắt run chỉ dành cho ADMIN.</Unavailable>}
            {runLoading && <p className="agent-loading" role="status">Đang lấy trạng thái run từ Backend…</p>}
            {runError && <p className="agent-error" role="alert"><AlertCircle size={16} />{runError}</p>}
            {run && !runLoading && (
              <div className="agent-run-summary">
                <div className="agent-record-head"><code>{run.runId}</code><AgentStatusPill status={run.status} /></div>
                <dl className="agent-facts">
                  <div><dt>Yêu cầu người dùng</dt><dd>Không được API cung cấp</dd></div>
                  <div><dt>Giai đoạn hiện tại</dt><dd>Chưa được Backend công bố</dd></div>
                  <div><dt>Bắt đầu</dt><dd>{dateText(run.startedAt)}</dd></div>
                  <div><dt>Kết thúc</dt><dd>{dateText(run.completedAt)}</dd></div>
                  <div><dt>Kết quả trạng thái</dt><dd>{run.messageVi}</dd></div>
                  <div><dt>Kết quả nghiệp vụ</dt><dd>Chưa có chứng cứ kết quả nghiệp vụ từ API</dd></div>
                </dl>
                {(run.blocked || run.warnings.length > 0) && <p className="agent-warning" role="status">
                  <AlertCircle size={16} /> {run.blocked ? 'HOLD: cần người có thẩm quyền xem xét qua quy trình Backend.' :
                    'Cảnh báo: Agent đã sử dụng cơ chế dự phòng.'}
                </p>}
                <p className="agent-footnote">Hành động tiếp theo: {run.blocked ? 'Xem xét bằng quy trình hiện có; không thể phê duyệt tại màn hình này.' :
                  'Đối chiếu nhật ký và nghiệp vụ liên quan. API này không cung cấp hành động thực thi.'}</p>
              </div>
            )}
            {!run && !runLoading && !runError && isAdmin && <Unavailable>Chọn mã AgentExecution hợp lệ để xem trạng thái được xác minh. Không tự tạo dữ liệu run.</Unavailable>}
            <div className="agent-composer">
              <label htmlFor="agent-request">Yêu cầu bằng ngôn ngữ tự nhiên</label>
              <textarea id="agent-request" placeholder="Chưa khả dụng: không có endpoint hội thoại đã xác minh." disabled rows={2} />
              <button disabled title="Chưa có API yêu cầu bằng ngôn ngữ tự nhiên">Gửi yêu cầu · Chưa tích hợp</button>
            </div>
          </Section>

          <Section eyebrow="02 / EXECUTION TRACE" title="Dòng thời gian xử lý" id="agent-timeline">
            <p className="agent-intro">Các pha bên dưới là khung quy trình, không phải bằng chứng đã chạy. Chỉ lời gọi công cụ được Backend xác nhận mới được hiển thị.</p>
            <ol className="agent-timeline">
              {AGENT_PHASES.map(([code, title], i) => (
                <li key={code}>
                  <span className="agent-phase-index" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  <div><div className="agent-phase-title"><strong>{code}</strong><span>{title}</span></div>
                    <p>{phaseEvidence(run, code)}</p>
                    {code === 'ACT' && run && run.selectedTools.length > 0 && <a href="#agent-tools">Xem trạng thái công cụ</a>}
                  </div><span className="agent-phase-state">Chưa xác định kết quả pha</span>
                </li>
              ))}
            </ol>
            <div className="agent-sec"><ShieldCheck size={19} aria-hidden="true" /><span><strong>SEC · Kiểm tra quyền và chính sách</strong> — trạng thái phê duyệt: {run?.approval.state === 'PENDING_HUMAN' ? 'Cần người có thẩm quyền' : 'Chưa có quyết định được ghi nhận'}.</span></div>
          </Section>

          <Section eyebrow="03 / ACT • OBS • ANM • REP" title="Chứng cứ thực thi và phân tích" id="agent-tools">
            <h3 className="agent-subheading">ACT · Lời gọi công cụ</h3>
            {run?.selectedTools.length ? (
              <div className="agent-table-scroll"><table className="agent-table"><caption className="sr-only">Các lời gọi công cụ đã được Backend công bố</caption>
                <thead><tr><th scope="col">Bước</th><th scope="col">Công cụ</th><th scope="col">Trạng thái</th><th scope="col">Thử lại / lý do</th></tr></thead>
                <tbody>{run.selectedTools.map((tool, index) =>
                  <tr key={index}><td>{tool.stepNo}</td><td><code>{tool.name}</code></td><td><AgentStatusPill type="tool" status={tool.status} /></td><td>Chưa được lưu công khai</td></tr>)}</tbody>
              </table></div>
            ) : <Unavailable>Không có lời gọi công cụ công khai cho run đã chọn.</Unavailable>}
            <p className="agent-footnote">Thời điểm, dependency, phân loại lỗi, nguyên nhân retry và audit ID theo từng attempt chưa được endpoint này cung cấp. Không hiển thị payload hoặc stack trace.</p>
            <div className="agent-evidence-grid">
              <div><h3>OBS · Quan sát nguồn</h3><Unavailable>Chưa có thông tin nguồn tồn kho, tính mới hoặc chất lượng dữ liệu được chứng thực.</Unavailable></div>
              <div><h3>ANM · Cảnh báo bất thường</h3><Unavailable>Chưa có mã bất thường và mức nghiêm trọng cho run qua API hiện tại.</Unavailable></div>
              <div><h3>REP · Lập lại kế hoạch</h3><Unavailable>Chưa có kế hoạch gốc, thay đổi giả định, phiên bản nguồn hoặc kế hoạch đề xuất.</Unavailable></div>
              <div><h3>EXP · Lý do quyết định</h3><Unavailable>Chưa có reason codes và evidence provenance; không suy diễn từ status.</Unavailable></div>
            </div>
            {run?.dataQualityStatus === 'NOT_RECORDED' && <p className="agent-warning"><AlertCircle size={16} />Chất lượng dữ liệu chưa được lưu trong bản tóm tắt.</p>}
          </Section>
        </div>

        <div className="agent-side-column">
          <Section eyebrow="04 / ROLE & SAFETY" title="Quyền và bước tiếp theo">
            <div className="agent-policy"><LockKeyhole size={21} aria-hidden="true" /><div>
              <strong>{isAdmin ? 'Quyền ADMIN' : 'Quyền STAFF'}</strong>
              <p>{isAdmin ? 'Có thể tra cứu run do mình kích hoạt; phê duyệt phải thông qua Backend riêng.' :
                'Chỉ xem nhật ký và yêu cầu mua hàng được Backend cho phép. Không có quyền xem run summary.'}</p>
            </div></div>
            <p className="agent-intro">Phiên kiểm chứng ở trên chỉ đọc dữ liệu. Không tự phê duyệt, tạo đơn mua hay liên hệ nhà cung cấp.</p>
            <Link className="agent-text-link" to="/admin/purchase-requests">Đến quy trình yêu cầu nhập <ArrowRight size={15} /></Link>
          </Section>
          <Section eyebrow="05 / PURCHASING" title="Yêu cầu nhập hàng do AI tạo">
            {purchasingLoading ? <p className="agent-loading" role="status">Đang tải yêu cầu nhập…</p> :
              purchasingError ? <p className="agent-error" role="alert">{purchasingError}</p> :
              requests.length ? <ul className="agent-pr-list">{requests.map(pr => (
                <li key={pr.id}><Link to={'/admin/purchase-requests/' + encodeURIComponent(pr.id)}>
                  <strong>{pr.requestNumber || 'Yêu cầu ' + pr.id.slice(0, 8)}</strong><ExternalLink size={14} />
                </Link><span>Trạng thái Backend: {pr.status}</span>
                  <small>{pr.status === 'PENDING' ? 'Đề xuất đang chờ xét, chưa được phê duyệt.' : 'Kiểm tra chi tiết để xác nhận quyền và nghiệp vụ.'}</small>
                </li>
              ))}</ul> : <Unavailable>Chưa có yêu cầu được đánh dấu aiGenerated từ API.</Unavailable>}
            <p className="agent-footnote">Thiếu hụt định lượng, hàng đang về và bằng chứng xác minh nhà cung cấp chưa có trong bản tóm tắt run; xem dữ liệu nghiệp vụ tại trang nhập hàng.</p>
            <Link className="agent-text-link" to="/admin/purchasing">Đơn mua & đối soát <ArrowRight size={15} /></Link>
          </Section>
          <Section eyebrow="06 / CONTEXT" title="Đối chiếu tồn kho">
            <div className="agent-crosslinks">
              <Link to="/admin/ingredients">Nguyên liệu và mức tồn <ArrowRight size={15} /></Link>
              <Link to="/admin/ingredient-batches">Lô nguyên liệu <ArrowRight size={15} /></Link>
              <Link to="/admin/stocktakes">Phiên kiểm kê <ArrowRight size={15} /></Link>
            </div>
            <p className="agent-footnote">Đây là đường dẫn tới trang nghiệp vụ có thật, không phải dữ liệu tồn kho trực tiếp của run Agent.</p>
          </Section>
        </div>
      </div>
      </details>

      <Section eyebrow="07 / AUDIT & HISTORY" title="Nhật ký Agent được cấp quyền" id="agent-history">
        <div className="agent-history-head"><p>Nhật ký được trình bày bằng tiếng Việt từ dữ liệu Backend đã ghi nhận; nội dung không thay thế bằng chứng xác nhận nghiệp vụ.</p>
          <button type="button" className="agent-outline" onClick={() => setAuditRefresh(n => n + 1)} disabled={auditLoading}>
            <RefreshCw size={15} aria-hidden="true" /> Làm mới</button></div>
        {auditLoading ? <p className="agent-loading" role="status">Đang lấy nhật ký…</p> :
          auditError ? <p className="agent-error" role="alert"><AlertCircle size={16} />{auditError}</p> :
          !audit?.logs.length ? <Unavailable>Không có nhật ký phù hợp hoặc Backend trả về danh sách trống.</Unavailable> :
          <div className="agent-table-scroll"><table className="agent-table"><caption className="sr-only">Nhật ký theo quyền của tài khoản hiện tại</caption>
            <thead><tr><th scope="col">Thời gian</th><th scope="col">Hành động</th><th scope="col">Kết quả</th><th scope="col">Lý do / Yêu cầu nhập</th></tr></thead>
            <tbody>{audit.logs.map(log => <tr key={log.id}>
              <td><Clock3 size={13} aria-hidden="true" /> {dateText(log.createdAt)}</td>
              <td>
                <span className="font-semibold text-[var(--admin-ink)]">{auditActionText(log)}</span>

              </td>
              <td>
                {auditStatusConflict(log) ? (
                  <span className="agent-status" data-tone="warn" role="status">Cần đối chiếu</span>
                ) : <AgentStatusPill status={auditStatusForDisplay(log)} type="audit" />}
                {auditStatusConflict(log) && <small>Trạng thái Backend không thống nhất với kết quả; không kết luận tác vụ đã thành công.</small>}
                {auditResultText(log) && <small>{auditResultText(log)}</small>}

              </td>
              <td>
                <p className="leading-relaxed text-[var(--admin-ink)]">{auditReasonText(log)}</p>

                {log.purchaseRequestId &&
                  <Link className="mt-2 inline-flex" to={'/admin/purchase-requests/' + encodeURIComponent(log.purchaseRequestId)}>Xem yêu cầu nhập hàng</Link>}
              </td>
            </tr>)}</tbody>
          </table></div>}
        <nav className="agent-pager" aria-label="Phân trang nhật ký">
          <button type="button" className="agent-outline" onClick={() => setAuditPage(p => Math.max(1, p - 1))}
            disabled={auditLoading || auditPage === 1}>Trang trước</button>
          <span>Trang {auditPage}{audit?.pagination ? ' / ' + audit.pagination.totalPages : ''}</span>
          <button type="button" className="agent-outline" onClick={() => setAuditPage(p => p + 1)}
            disabled={auditLoading || !audit || (audit.pagination ? auditPage >= audit.pagination.totalPages : audit.logs.length < 12)}>Trang sau</button>
        </nav>
        <p className="agent-footnote">Xem bằng chứng theo từng phiên ở phần kiểm chứng thực thi phía trên. Nhật ký này chỉ hiển thị dữ liệu theo phạm vi được Backend cho phép.</p>
      </Section>
    </div>
  );
};
