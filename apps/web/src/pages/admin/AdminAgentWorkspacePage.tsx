import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, BookOpen, ClipboardList, Clock3, Database,
  RefreshCw, Sparkles } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { agentWorkspaceApi } from '../../api/agentWorkspace.api';
import { purchaseRequestsApi } from '../../api/purchaseRequests.api';
import type { PurchaseRequest } from '../../types/purchaseRequest.types';
import type { AgentAuditEvent, AgentRunSummary, AuditPage, WorkflowRunEvidence } from '../../features/agent/agentWorkspace.types';
import { auditActionText, auditReasonText, auditStatusConflict, auditStatusForDisplay } from '../../features/agent/agentWorkspace.presentation';
import { AgentStatusPill } from '../../features/agent/AgentStatusPill';
import { GraphPurchasingPanel } from '../../features/agent/GraphPurchasingPanel';
import { AgentDemandAnalysisPanel } from '../../features/agent/AgentDemandAnalysisPanel';
import '../../features/agent/agent-workspace.css';

const dateText = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Chưa được ghi nhận';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
};
const safeError = (error: unknown) => {
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 401) return 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.';
  if (status === 403) return 'Bạn không có quyền truy cập dữ liệu này (403).';
  if (status === 404) return 'Không tìm thấy dữ liệu trong phạm vi quyền truy cập.';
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

const quantityText = (value: string, unit: string) => Number.isFinite(Number(value)) && value.trim() !== ''
  ? `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(value))} ${unit === 'piece' ? 'cái' : unit}`
  : 'Chưa có số liệu';

export function WorkflowEvidenceDetail({ run, showAuditLink = true }: { run: WorkflowRunEvidence; showAuditLink?: boolean }) {
  const phases: Array<[string, boolean]> = [
    ['Nhận thức dữ liệu tồn kho', run.inventoryVerified === true || run.perception.length > 0 && run.events.some(e => e.title === 'Nhận thức' && e.state === 'verified')],
    ['Lập kế hoạch truy vấn', run.planVerified || run.llmReadVerified],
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
  const stockRows = [
    ...run.perception.map(p => ({ id: p.ingredientId, name: ingredientName(p.ingredientId), physical: p.physicalQuantity,
      reserved: p.reservedQuantity, available: p.availableQuantity, threshold: p.thresholdQuantity, unit: p.baseUnit })),
    ...(run.productEvidence ?? []).map(p => ({ id: p.productId,
      name: run.products?.find(item => item.id === p.productId)?.name || 'Sản phẩm đóng gói',
      physical: String(p.physical), reserved: String(p.reserved), available: String(p.usable),
      threshold: String(p.minThreshold), unit: p.unit }))
  ];
  const itemNames = [...run.ingredients, ...(run.products ?? [])].map(item => item.name || 'Mặt hàng').join(', ');
  const completionReason = run.completion?.reason || run.reason;
  return <div className="agent-run-summary agent-workflow-evidence">
    <div className="agent-record-head"><strong>{itemNames || 'Kết quả kiểm tra mặt hàng'}</strong>
      {run.inventoryObservationOnly ? <span className="agent-status" data-tone={run.inventoryVerified ? 'good' : 'warn'}>
        {run.inventoryVerified ? 'Đã kiểm tra tồn kho' : 'Chưa kiểm tra đầy đủ'}</span> : <AgentStatusPill status={run.status} />}</div>
    <p className="agent-intro">{dateText(run.recordedAt)} · Số liệu tại thời điểm phân tích, không phải tồn kho hiện tại.</p>
    {stockRows.map(row => {
      const available = Number(row.available), threshold = Number(row.threshold);
      const known = run.inventoryVerified && Number.isFinite(available) && Number.isFinite(threshold) &&
        row.available.trim() !== '' && row.threshold.trim() !== '';
      const shortage = known ? Math.max(0, threshold - available) : null;
      return <div key={row.id} className="agent-stock-result">
        {stockRows.length > 1 && <strong>{row.name}</strong>}
        <dl className="agent-facts">
          <div><dt>Tồn thực tế</dt><dd>{quantityText(row.physical, row.unit)}</dd></div>
          <div><dt>Đang giữ chỗ</dt><dd>{quantityText(row.reserved, row.unit)}</dd></div>
          <div><dt>Có thể sử dụng</dt><dd>{quantityText(row.available, row.unit)}</dd></div>
          <div><dt>Ngưỡng tối thiểu</dt><dd>{quantityText(row.threshold, row.unit)}</dd></div>
        </dl>
        {shortage !== null && <p className="agent-stock-conclusion" data-low={shortage > 0}>
          {shortage > 0 ? `Thiếu ${quantityText(String(shortage), row.unit)} so với ngưỡng tối thiểu.` :
            'Tồn khả dụng không thấp hơn ngưỡng tối thiểu.'}</p>}
      </div>;
    })}
    {decisionLabel && <p className="font-semibold">{decisionLabel}</p>}
    {completionReason && <div className="agent-outcome" data-held={run.completion?.state === 'held'}>
      <strong>{run.completion?.state === 'held' ? 'Việc cần xử lý' : 'Kết quả phân tích'}</strong>
      <p>{completionReason}</p>
      {run.completion?.reasonCode && ['DRAFT_SUPPLIER_MISSING', 'DRAFT_SUPPLIER_TERMS_INVALID', 'NO_SUPPLIER', 'NO_SUPPLIERS_MAPPED'].includes(run.completion.reasonCode) &&
        <Link className="agent-text-link" to="/admin/suppliers">Kiểm tra nhà cung cấp <ArrowRight size={15} /></Link>}
      <Link className="agent-text-link" to="/admin/purchase-requests">Xem yêu cầu nhập hàng đã tạo <ArrowRight size={15} /></Link>
    </div>}
    {run.replayCached && <p className="agent-warning">Phiên này sử dụng lại bằng chứng đã lưu, không xác nhận có lời gọi công cụ mới.</p>}
    {forecast && <div className="space-y-2">
      <h3 className="agent-subheading">Thời gian sử dụng ước tính</h3>
      <p>{forecast.projectedDaysRemaining == null ? 'Chưa đủ số liệu để ước tính thời gian sử dụng.' : quantityText(String(forecast.projectedDaysRemaining), 'ngày')}</p>
      {forecast.forecastConfidence === 'LOW' && <p className="agent-warning">Độ tin cậy thấp{forecast.observedConsumptionMovements !== undefined && forecast.demandWindowDays !== undefined ? `: chỉ ghi nhận ${forecast.observedConsumptionMovements} giao dịch tiêu hao trong ${forecast.demandWindowDays} ngày` : ''}. Không thể cam kết đủ nguyên liệu cho một kỳ dự trữ cụ thể.</p>}
      {run.stockoutBeforeLeadTime && <p className="agent-warning">Có nguy cơ hết nguyên liệu trước ngày giao hàng dự kiến. Người quản lý cần xác nhận thời điểm giao thực tế hoặc tìm phương án cung ứng kịp thời.</p>}
    </div>}
    {run.recommendation ? <>
      <h3 className="agent-subheading">Đánh giá nhu cầu mua hàng</h3>
      <p>{run.recommendation.status === 'HOLD' ? 'Chưa đủ điều kiện để tiến hành mua hàng.' : run.recommendation.status === 'NO_PURCHASE_NEEDED' ? 'Chưa cần mua bổ sung theo kết quả đánh giá.' : 'Có phương án bổ sung để người quản lý xem xét.'}</p>
      {run.recommendation.confirmed && recommendationUnit && <dl className="agent-facts">
        <div><dt>Mức tồn cần duy trì</dt><dd>{quantityText(run.recommendation.confirmed.targetBase, recommendationUnit)}</dd></div>
        <div><dt>Thiếu trước khi đối chiếu hàng đang đặt</dt><dd>{quantityText(run.recommendation.confirmed.shortageBase, recommendationUnit)}</dd></div>
        {run.recommendation.status !== 'HOLD' && <div><dt>Lượng mua tham chiếu (chưa phê duyệt)</dt><dd>{run.recommendation.confirmed.purchaseBase === null ? 'Chưa tính được số lượng mua theo điều kiện cung cấp' : quantityText(run.recommendation.confirmed.purchaseBase, recommendationUnit)}</dd></div>}
      </dl>}
      {run.recommendation.status === 'HOLD' && run.recommendation.reasons.length > 0 && <div className="space-y-1">
        <h3 className="agent-subheading">Người quản lý cần xác nhận</h3>
        <ul className="agent-workflow-findings">{run.recommendation.reasons.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
        <p className="agent-footnote">Agent đã phân tích dữ liệu. Chưa đủ bằng chứng để xác định lượng đặt cuối cùng; không phải tất cả các mục trên đều là lỗi hệ thống.</p>
      </div>}
    </> : !completionReason && <p className="agent-intro">Phiên này chưa có kết quả lập kế hoạch nhập hàng được ghi nhận.</p>}
    {run.reconciliation && (() => {
      const rec = run.reconciliation;
      const unit = run.perception.find(p => p.ingredientId === rec.ingredientId)?.baseUnit ?? '';
      const amount = (v: string | null, missing: string) => v === null || !unit ? missing : quantityText(v, unit);
      const decision = { ADMIN_REVIEW: 'Cần kiểm tra chứng từ trước khi điều chỉnh', INCREASE: 'Xem xét tăng lượng đặt', DECREASE: 'Xem xét giảm lượng đặt', KEEP: 'Giữ lượng đặt hiện có' }[rec.decision];
      return <section className="space-y-2">
        <h3 className="agent-subheading">Đối chiếu yêu cầu nhập hàng hiện có</h3>
        <p>{decision}. Đây là kết quả tại thời điểm phân tích, không tự sửa yêu cầu nhập.</p>
        <dl className="agent-facts">
          <div><dt>Nhu cầu trước đối chiếu</dt><dd>{amount(rec.grossDemandBase, 'Chưa tính được nhu cầu bổ sung')}</dd></div>
          <div><dt>Hàng còn phải nhận theo chứng từ</dt><dd>{amount(rec.outstandingBase, 'Chưa đối chiếu được số lượng hàng đang đặt')}</dd></div>
          <div><dt>Lượng cần điều chỉnh</dt><dd>{amount(rec.deltaBase, 'Chưa tính được chênh lệch với yêu cầu hiện có')}</dd></div>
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
      <p>Lưu tiến trình (checkpoint): {run.checkpointDurable ? 'Đã ghi nhận lưu bền vững' : 'Chưa có bản lưu tiến trình được xác nhận'}</p>
      <p>Nhật ký kiểm toán (audit): {run.auditRecorded ? 'Đã ghi nhận bước lưu nhật ký' : 'Chưa có bản ghi nhật ký của bước xử lý'}</p>
    </details>
    {showAuditLink && <Link className="agent-text-link" to={'/admin/agent-logs?scanSessionId=' + encodeURIComponent(run.scanSessionId)}>Đối chiếu nhật ký phiên <ArrowRight size={15} /></Link>}
  </div>;
}


const purchaseStatus: Record<string, string> = {
  PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', SENT: 'Đã đặt / đang chờ nhận',
  RECEIVED: 'Đã nhận hàng', COMPLETED: 'Hoàn tất', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy'
};
const openPurchase = (pr: PurchaseRequest) => ['PENDING', 'APPROVED', 'SENT'].includes(pr.status);
const requestTime = (pr: PurchaseRequest) => Date.parse(pr.createdAt || pr.created_at || '') || 0;
const requestName = (pr: PurchaseRequest) => pr.items?.map(item => item.productName).filter(Boolean).join(', ') ||
  pr.product?.name || 'Mặt hàng chưa có tên';
const scopeName = (log: AgentAuditEvent) => log.scanSummary?.scope === 'PRODUCT' ? 'Kho sản phẩm đóng gói' :
  log.scanSummary?.scope === 'INGREDIENT' ? 'Kho nguyên liệu' :
  log.scanSummary?.scope === 'ALL' ? 'Hai loại kho' : 'Phiên quét tồn kho';

function ActivityStatus({ log }: { log: AgentAuditEvent }) {
  if (auditStatusConflict(log)) return <span className="agent-status" data-tone="warn">Cần đối chiếu</span>;
  if (log.scanSummary) {
    const summary = log.scanSummary;
    const held = summary.failed > 0 || (summary.blocked ?? 0) > 0 || log.status === 'SKIPPED' || log.status === 'FAILED';
    return <span className="agent-status" data-tone={held ? 'warn' : log.status === 'SUCCESS' ? 'good' : 'neutral'}>
      {log.status === 'RUNNING' ? 'Đang kiểm tra' : held ? 'Cần xử lý thêm' : log.status === 'SUCCESS' ? 'Đã kiểm tra kho' : 'Chưa xác nhận'}
    </span>;
  }
  if (log.action === 'AGENT_PENDING_PR_HELD') return <span className="agent-status" data-tone="warn">Chưa tạo yêu cầu</span>;
  if (log.action === 'AGENT_PENDING_PR_CREATED' && log.status === 'SUCCESS' && log.purchaseRequestId)
    return <span className="agent-status" data-tone="good">Đã tạo yêu cầu</span>;
  if (log.reason === 'INVENTORY_OBSERVATION_VERIFIED' && log.status === 'SUCCESS')
    return <span className="agent-status" data-tone="good">Đã kiểm tra kho</span>;
  return <AgentStatusPill status={auditStatusForDisplay(log)} type="audit" />;
}

function AgentTechnicalPanel({ selectedId, selectedGraph, selectRun, selectGraph }: {
  selectedId: string; selectedGraph: string; selectRun: (id: string) => void; selectGraph: (id: string) => void;
}) {
  const [input, setInput] = useState(selectedId);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ id: string; revision: number; run: AgentRunSummary | null; error?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const matched = result?.id === selectedId && result.revision === revision ? result : null;
  const run = matched?.run;
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    agentWorkspaceApi.runSummary(selectedId).then(run => {
      if (active) setResult({ id: selectedId, revision, run });
    }).catch(failure => {
      if (active) setResult({ id: selectedId, revision, run: null, error: safeError(failure) });
    });
    return () => { active = false; };
  }, [selectedId, revision]);
  return <div className="agent-technical-content">
    <Section eyebrow="TRA CỨU" title="Chi tiết lần thực thi">
      <form className="agent-run-form" onSubmit={event => {
        event.preventDefault();
        const id = input.trim();
        if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) { setError('Vui lòng nhập mã thực thi hợp lệ.'); return; }
        setError(''); selectRun(id); setRevision(value => value + 1);
      }}>
        <label htmlFor="agent-run-id">Mã lần thực thi (AgentExecution)</label>
        <div className="agent-input-row"><input id="agent-run-id" value={input} onChange={event => setInput(event.target.value)}
          maxLength={120} placeholder="Nhập mã để đối chiếu" autoComplete="off" />
          <button type="submit" disabled={!input.trim()}>Tra cứu</button></div>
      </form>
      {(error || matched?.error) && <p className="agent-error" role="alert">{error || matched?.error}</p>}
      {selectedId && !matched && <p className="agent-loading" role="status">Đang tải kết quả thực thi...</p>}
      {run && <div className="agent-run-summary">
        <div className="agent-record-head"><strong>Trạng thái lần thực thi</strong><AgentStatusPill status={run.status} /></div>
        <p>{run.messageVi}</p>
        <dl className="agent-facts"><div><dt>Bắt đầu</dt><dd>{dateText(run.startedAt)}</dd></div>
          <div><dt>Kết thúc</dt><dd>{dateText(run.completedAt)}</dd></div></dl>
        {run.selectedTools.length > 0 && <div className="agent-table-scroll"><table className="agent-table">
          <thead><tr><th>Bước</th><th>Công cụ</th><th>Kết quả</th></tr></thead>
          <tbody>{run.selectedTools.map((tool, index) => <tr key={index}><td>{tool.stepNo}</td>
            <td><code>{tool.name}</code></td><td><AgentStatusPill type="tool" status={tool.status}/></td></tr>)}</tbody>
        </table></div>}
        <p className="agent-footnote">Thông tin này chỉ phản ánh các bước đã lưu; không xác nhận đã mua hàng.</p>
      </div>}
    </Section>
    <p className="agent-intro">Đề xuất theo quy trình cũ chỉ dùng khi cần đối chiếu. Yêu cầu nhập do Agent tạo hiện được hiển thị ở phần Tổng quan.</p>
    <GraphPurchasingPanel selectedId={selectedGraph} select={selectGraph}/>
  </div>;
}

export const AdminAgentWorkspacePage: React.FC = () => {
  const { isAdmin, isStaff } = useAuth();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('runId') || '';
  const selectedGraph = params.get('proposalGraph') || '';
  const requestedView = params.get('view');
  const view = requestedView === 'history' || (isAdmin && (selectedId || selectedGraph) && requestedView !== 'overview') ? 'history' :
    isAdmin && requestedView === 'analysis' ? 'analysis' : 'overview';
  const [auditPage, setAuditPage] = useState(1);
  const [auditRefresh, setAuditRefresh] = useState(0);
  const [auditResult, setAuditResult] = useState<{ page: number; revision: number; value: AuditPage | null; error: string | null } | null>(null);
  const [purchaseRefresh, setPurchaseRefresh] = useState(0);
  const [purchasingResult, setPurchasingResult] = useState<{ revision: number; value: PurchaseRequest[]; error: string | null } | null>(null);
  const [purchaseFilter, setPurchaseFilter] = useState<'OPEN' | 'PENDING' | 'ALL'>('OPEN');
  const [requestPage, setRequestPage] = useState(1);
  const matchedAudit = auditResult?.page === auditPage && auditResult.revision === auditRefresh ? auditResult : null;
  const audit = matchedAudit?.value || null;
  const auditLoading = (isAdmin || isStaff) && !matchedAudit;
  const auditError = matchedAudit?.error || null;
  const matchedPurchasing = purchasingResult?.revision === purchaseRefresh ? purchasingResult : null;
  const requests = matchedPurchasing?.value ?? [];
  const purchasingLoading = (isAdmin || isStaff) && !matchedPurchasing;
  const purchasingError = matchedPurchasing?.error || null;
  const latestScan = auditPage === 1 ? audit?.logs.find(log => log.action === 'SCAN_INVENTORY_SESSION') : undefined;
  const scan = latestScan?.scanSummary;
  const canView = isAdmin || isStaff;
  const filteredRequests = requests.filter(pr => purchaseFilter === 'ALL' ||
    (purchaseFilter === 'PENDING' ? pr.status === 'PENDING' : openPurchase(pr)));
  const maxRequestPage = Math.max(1, Math.ceil(filteredRequests.length / 6));
  const safeRequestPage = Math.min(requestPage, maxRequestPage);
  const visibleRequests = filteredRequests.slice((safeRequestPage - 1) * 6, safeRequestPage * 6);

  useEffect(() => {
    let active = true;
    if (!canView || view === 'analysis') return;
    agentWorkspaceApi.auditPage(auditPage, true).then(page => {
      if (active) setAuditResult({ page: auditPage, revision: auditRefresh, value: page, error: null });
    }).catch(error => {
      if (active) setAuditResult({ page: auditPage, revision: auditRefresh, value: null, error: safeError(error) });
    });
    return () => { active = false; };
  }, [canView, view, auditPage, auditRefresh]);
  useEffect(() => {
    let active = true;
    if (!canView || view !== 'overview') return;
    purchaseRequestsApi.getPurchaseRequests().then(data => {
      if (active) setPurchasingResult({ revision: purchaseRefresh,
        value: data.filter(pr => pr.aiGenerated === true).sort((a, b) =>
          Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || requestTime(b) - requestTime(a)), error: null });
    }).catch(error => {
      if (active) setPurchasingResult({ revision: purchaseRefresh, value: [], error: safeError(error) });
    });
    return () => { active = false; };
  }, [canView, view, purchaseRefresh]);
  const changeView = (nextView: 'overview' | 'analysis' | 'history') => {
    const next = new URLSearchParams(params);
    next.set('view', nextView);
    next.delete('runId');
    next.delete('proposalGraph');
    setAuditPage(1);
    if (nextView === 'overview') { setAuditRefresh(value => value + 1); setPurchaseRefresh(value => value + 1); }
    setParams(next);
  };
  const refresh = () => {
    setAuditPage(1);
    setAuditRefresh(value => value + 1);
    setPurchaseRefresh(value => value + 1);
  };
  const selectTechnical = (key: 'runId' | 'proposalGraph', id: string) => {
    const next = new URLSearchParams(params);
    next.set('view', 'history');
    next.set(key, id);
    setParams(next);
  };

  if (!canView) return <p className="agent-error">Bạn không có quyền truy cập trang Giám sát AI Agent.</p>;
  return <div className="agent-workspace agent-operational">
    <header className="agent-overview-header">
      <div><span className="agent-kicker"><Sparkles size={15} aria-hidden="true"/> HỖ TRỢ QUẢN LÝ KHO</span>
        <h1>Giám sát AI Agent</h1>
        <p>Theo dõi kết quả quét tồn kho, phân tích nhu cầu nhập hàng và những việc cần xử lý.</p></div>
      <div className="agent-overview-actions">
        <Link className="agent-primary-link" to="/admin/inventory"><Database size={16}/> Mở kho hàng</Link>
        <Link className="agent-secondary-link" to="/admin/purchase-requests"><ClipboardList size={16}/> Quản lý mua hàng</Link>
      </div>
    </header>
    <nav className="agent-view-nav" aria-label="Chức năng giám sát AI Agent">
      <button type="button" className="agent-outline" aria-pressed={view === 'overview'} onClick={() => changeView('overview')}>Tổng quan</button>
      {isAdmin && <button type="button" className="agent-outline" aria-pressed={view === 'analysis'} onClick={() => changeView('analysis')}>Phân tích nhu cầu</button>}
      <button type="button" className="agent-outline" aria-pressed={view === 'history'} onClick={() => changeView('history')}>Lịch sử hoạt động</button>
    </nav>
    {view === 'overview' && <>
      <div className="agent-overview-toolbar"><p className="agent-intro">Tổng hợp theo dữ liệu được phép xem. Yêu cầu nhập chưa phải đơn hàng đã đặt.</p>
        <button type="button" className="agent-outline" disabled={auditLoading || purchasingLoading} onClick={refresh}><RefreshCw size={15}/> Làm mới</button></div>
      <div className="agent-stat-grid" aria-label="Tổng quan nghiệp vụ">
        <div className="agent-stat"><span>Yêu cầu chờ duyệt</span><strong>{purchasingLoading || purchasingError ? '—' : requests.filter(pr => pr.status === 'PENDING').length}</strong><small>Cần quản lý xem xét</small></div>
        <div className="agent-stat"><span>Đã duyệt / đang nhập</span><strong>{purchasingLoading || purchasingError ? '—' : requests.filter(pr => ['APPROVED','SENT'].includes(pr.status)).length}</strong><small>Tiếp tục quy trình mua hàng</small></div>
        <div className="agent-stat"><span>Đã tạo trong lần quét gần nhất</span><strong>{scan?.created ?? '—'}</strong><small>Chỉ tính yêu cầu đã ghi nhận</small></div>
        <div className="agent-stat"><span>Chưa lập được yêu cầu</span><strong>{scan?.blocked ?? '—'}</strong><small>Trong lần quét gần nhất</small></div>
      </div>
      <Section eyebrow="KẾT QUẢ GẦN NHẤT" title="Lần kiểm tra tồn kho gần đây">
        {auditLoading ? <p className="agent-loading" role="status">Đang tải kết quả quét...</p> : auditError ?
          <p className="agent-error" role="alert">{auditError}</p> : latestScan ? <div className="agent-latest-scan">
            <div><div className="agent-record-head"><strong>{scopeName(latestScan)}</strong><ActivityStatus log={latestScan}/></div>
              <p className="agent-intro">{dateText(latestScan.createdAt)}</p>
              <p>{auditReasonText(latestScan)}</p>
              {!scan && <p className="agent-footnote">Phiên này chưa lưu số liệu tổng hợp. Xem chi tiết để biết kết quả từng mặt hàng.</p>}
            </div>
            {latestScan.scanSessionId ? <Link className="agent-secondary-link" to={'/admin/agent-logs?scanSessionId=' + encodeURIComponent(latestScan.scanSessionId)}>Xem kết quả từng mặt hàng <ArrowRight size={15}/></Link> :
              <Link className="agent-secondary-link" to="/admin/agent-logs">Xem nhật ký <ArrowRight size={15}/></Link>}
          </div> : <p className="agent-intro">Chưa thấy phiên quét trong các hoạt động gần nhất. Mở Kho hàng để kiểm tra cả hai loại kho.</p>}
      </Section>
      <Section eyebrow="YÊU CẦU NHẬP HÀNG" title="Yêu cầu nhập do AI Agent tạo">
        <div className="agent-overview-toolbar">
          <p className="agent-intro">Các yêu cầu đã lưu, ưu tiên yêu cầu đang chờ duyệt.</p>
          <label className="agent-inline-filter">Trạng thái
            <select value={purchaseFilter} onChange={event => { setPurchaseFilter(event.target.value as typeof purchaseFilter); setRequestPage(1); }}>
              <option value="OPEN">Đang xử lý</option><option value="PENDING">Chờ duyệt</option><option value="ALL">Tất cả</option>
            </select>
          </label>
        </div>
        {purchasingLoading ? <p className="agent-loading" role="status">Đang tải yêu cầu nhập...</p> : purchasingError ?
          <p className="agent-error" role="alert">{purchasingError}</p> : !visibleRequests.length ?
          <p className="agent-unavailable">Không có yêu cầu nhập do AI tạo phù hợp với bộ lọc.</p> :
          <div className="agent-table-scroll"><table className="agent-table agent-business-table">
            <thead><tr><th>Mặt hàng / yêu cầu</th><th>Số lượng đề nghị</th>{isAdmin && <th>Nhà cung cấp</th>}<th>Trạng thái</th><th>Thao tác</th></tr></thead>
            <tbody>{visibleRequests.map(pr => <tr key={pr.id}>
              <td><strong>{requestName(pr)}</strong><small>{pr.requestNumber || 'Yêu cầu nhập'} · {dateText(pr.createdAt || pr.created_at)}</small></td>
              <td>{pr.items?.length ? pr.items.map(item => <div key={item.id}>{pr.items!.length > 1 && <span>{item.productName}: </span>}
                {quantityText(String(item.quantity), (item.ingredientId ? item.purchaseUnit || item.inventoryUnit : item.inventoryUnit) || '')}</div>) : 'Xem chi tiết'}</td>
              {isAdmin && <td>{pr.supplier?.name || 'Chưa có thông tin'}</td>}
              <td><span className="agent-status" data-tone={pr.status === 'PENDING' ? 'warn' : ['APPROVED','SENT','RECEIVED','COMPLETED'].includes(pr.status) ? 'good' : 'neutral'}>{purchaseStatus[pr.status] || 'Cần xem chi tiết'}</span></td>
              <td><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(pr.id)}>{isAdmin && pr.status === 'PENDING' ? 'Xem để duyệt' : 'Xem chi tiết'} <ArrowRight size={14}/></Link></td>
            </tr>)}</tbody>
          </table></div>}
        {maxRequestPage > 1 && <nav className="agent-pager" aria-label="Phân trang yêu cầu nhập"><button type="button" className="agent-outline" disabled={safeRequestPage <= 1} onClick={() => setRequestPage(safeRequestPage - 1)}>Trang trước</button>
          <span>{safeRequestPage} / {maxRequestPage}</span><button type="button" className="agent-outline" disabled={safeRequestPage >= maxRequestPage} onClick={() => setRequestPage(safeRequestPage + 1)}>Trang sau</button></nav>}
        <Link className="agent-text-link" to="/admin/purchase-requests">Mở toàn bộ yêu cầu nhập hàng <ArrowRight size={15}/></Link>
      </Section>
      <div className="agent-next-actions">
        {isAdmin && <button type="button" className="agent-outline" onClick={() => changeView('analysis')}><Sparkles size={16}/> Phân tích nhu cầu nhập</button>}
        <button type="button" className="agent-outline" onClick={() => changeView('history')}><BookOpen size={16}/> Xem lịch sử hoạt động</button>
        <Link className="agent-secondary-link" to="/admin/inventory"><Database size={16}/> Kiểm tra tồn kho hiện tại</Link>
      </div>
    </>}
    {view === 'analysis' && isAdmin && <AgentDemandAnalysisPanel/>}
    {view === 'history' && <Section eyebrow="LỊCH SỬ" title="Hoạt động của AI Agent" id="agent-history">
      <div className="agent-history-head"><p>Gom nhật ký theo lần quét để tránh lặp. Mở từng phiên để kiểm tra lý do và kết quả chi tiết.</p>
        <div className="agent-next-actions"><Link className="agent-secondary-link" to="/admin/agent-logs">Nhật ký chi tiết</Link>
          <button type="button" className="agent-outline" onClick={() => setAuditRefresh(value => value + 1)} disabled={auditLoading}><RefreshCw size={15}/> Tải lại</button></div></div>
      {auditLoading ? <p className="agent-loading" role="status">Đang tải lịch sử...</p> : auditError ?
        <p className="agent-error" role="alert">{auditError}</p> : !audit?.logs.length ?
        <p className="agent-unavailable">Chưa có hoạt động được ghi nhận.</p> :
        <div className="agent-table-scroll"><table className="agent-table agent-business-table">
          <thead><tr><th>Thời gian</th><th>Hoạt động / mặt hàng</th><th>Kết quả</th><th>Nội dung xử lý</th><th>Chi tiết</th></tr></thead>
          <tbody>{audit.logs.map(log => <tr key={log.id}>
            <td><Clock3 size={13} aria-hidden="true"/> {dateText(log.createdAt)}</td>
            <td><strong>{auditActionText(log)}</strong><small>{log.action === 'SCAN_INVENTORY_SESSION' ? scopeName(log) : log.itemName || (log.itemType === 'PRODUCT' ? 'Sản phẩm đóng gói' : log.itemType === 'INGREDIENT' ? 'Nguyên liệu' : '')}</small></td>
            <td><ActivityStatus log={log}/></td>
            <td>{auditReasonText(log)}{auditStatusConflict(log) && <small>Trạng thái và kết quả chưa khớp.</small>}</td>
            <td>{log.purchaseRequestId ? <Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(log.purchaseRequestId)}>Xem yêu cầu</Link> :
              <Link className="agent-row-link" to={log.scanSessionId ? '/admin/agent-logs?scanSessionId=' + encodeURIComponent(log.scanSessionId) : '/admin/agent-logs'}>Xem nhật ký</Link>}</td>
          </tr>)}</tbody>
        </table></div>}
      <nav className="agent-pager" aria-label="Phân trang nhật ký">
        <button type="button" className="agent-outline" onClick={() => setAuditPage(p => Math.max(1, p - 1))} disabled={auditLoading || auditPage === 1}>Trang trước</button>
        <span>Trang {audit?.pagination?.page ?? auditPage}{audit?.pagination ? ' / ' + audit.pagination.totalPages : ''}</span>
        <button type="button" className="agent-outline" onClick={() => setAuditPage(p => p + 1)}
          disabled={auditLoading || !audit || (audit.pagination ? audit.pagination.page >= audit.pagination.totalPages : audit.logs.length < 12)}>Trang sau</button>
      </nav>
    </Section>}
    {view === 'history' && isAdmin && (selectedId || selectedGraph) &&
      <AgentTechnicalPanel selectedId={selectedId} selectedGraph={selectedGraph}
        selectRun={id => selectTechnical('runId', id)} selectGraph={id => selectTechnical('proposalGraph', id)}/>}
  </div>;
};
