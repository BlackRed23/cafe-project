import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { WorkflowRunEvidence } from './agentWorkspace.types';
import { AgentStatusPill } from './AgentStatusPill';
import './agent-workspace.css';

const dateText = (value?: string | null): string => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Chưa được ghi nhận';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
};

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
