import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Sparkles } from 'lucide-react';
import { agentLogsApi } from '../../api/agentLogs.api';
import type { ScanInventoryResponse } from '../../types/agentLog.types';
import { knownAgentReasonText } from './agentWorkspace.presentation';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';

type Summary = NonNullable<ScanInventoryResponse['scanSummary']>;
type Item = Summary['items'][number];
type Scope = 'INGREDIENT' | 'PRODUCT';
const scopeName = (scope: Summary['scope']) => scope === 'PRODUCT' ? 'Kho sản phẩm đóng gói' :
  scope === 'INGREDIENT' ? 'Kho nguyên liệu' : 'Toàn bộ kho';
const quantity = (value: string | number | undefined, unit: string) =>
  value !== undefined && String(value).trim() && Number.isFinite(Number(value))
    ? Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 3 }) + ' ' + unit
    : 'Chưa có số liệu tồn kho';
const requestStatus = (status: string) => ({
  PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', SENT: 'Đang chờ nhận hàng',
  RECEIVED: 'Đã nhận hàng', COMPLETED: 'Hoàn tất', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy'
}[status] ?? 'Xem trạng thái yêu cầu');
function itemResult(item: Item) {
  if (item.excluded) return {
    label: 'Đã loại khỏi tổng hợp', tone: 'neutral',
    reason: item.reason || 'Đã được ADMIN loại khỏi phiên tổng hợp.'
  };
  if (!item.verified || !item.stock) return {
    label: 'Chưa kiểm tra được tồn kho', tone: 'warn',
    reason: knownAgentReasonText(item.reasonCode) || item.reason ||
      'Phiên quét chưa trả về số tồn khả dụng và ngưỡng tối thiểu của mặt hàng này.'
  };
  const purchase = item.purchase;
  if (purchase?.state === 'CREATED' && (purchase.request || purchase.optimizedRequests?.length)) return {
    label: 'Đã tạo yêu cầu nhập', tone: 'good', reason: 'Yêu cầu đã gom theo nhà cung cấp, chờ người quản lý duyệt.'
  };
  if (purchase?.state === 'EXISTS') return {
    label: 'Đề xuất rà soát yêu cầu đang mở', tone: 'neutral', reason: purchase.reason || 'Cần đối chiếu lượng còn thiếu với yêu cầu đang xử lý; không tự tạo yêu cầu trùng.'
  };
  if (purchase?.state === 'NOT_NEEDED') return {
    label: 'Chưa cần nhập', tone: 'good', reason: 'Tồn khả dụng không thấp hơn ngưỡng tối thiểu.'
  };
  if (purchase?.state === 'UNCONFIRMED' || purchase?.state === 'CREATED') return {
    label: 'Chưa rõ kết quả lập yêu cầu', tone: 'warn',
    reason: 'Chưa nhận được mã yêu cầu nhập đã lưu. Kiểm tra danh sách yêu cầu và nhật ký trước khi quét lại.'
  };
  return { label: purchase?.state === 'BLOCKED' ? 'Chưa thể lập yêu cầu nhập' : 'Chưa có kết quả lập yêu cầu',
    tone: 'warn', reason: knownAgentReasonText(purchase?.reasonCode) || purchase?.reason ||
      'Phiên này chưa ghi nhận kết quả kiểm tra điều kiện nhập và lập yêu cầu.' };
}

const SESSION_STORAGE_KEY = 'cafe.agent.scanSessionId';
const ACTIVE_PHASES = new Set(['QUEUED', 'RUNNING', 'AGGREGATING']);

/** Same authenticated scan operation as the inventory page. No local PR creation. */
export function AgentPurchaseScanPanel({ onComplete, fixedScope, compact = false, disabled = false, aiProposal = false }: { onComplete: () => void; fixedScope?: Scope; compact?: boolean; disabled?: boolean; aiProposal?: boolean }) {
  const [selectedScope, setScope] = useState<Scope>('INGREDIENT');
  const scope = fixedScope ?? selectedScope;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanInventoryResponse | null>(null);
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const lock = useRef(false);
  const sessionId = useRef<string | undefined>(aiProposal ? (window.sessionStorage.getItem(SESSION_STORAGE_KEY) || undefined) : undefined);
  const notified = useRef<string | undefined>(undefined);
  const completeRef = useRef(onComplete);
  useEffect(() => { completeRef.current = onComplete; }, [onComplete]);
  const [progress, setProgress] = useState<import('../../types/agentLog.types').PurchaseScanStatus['session']>(null);
  const [proposalStatus, setProposalStatus] = useState<{ running: boolean; until: number } | null>(null);
  const [proposalStatusUnavailable, setProposalStatusUnavailable] = useState(false);
  const [pollingActive, setPollingActive] = useState(aiProposal);
  const [now, setNow] = useState(Date.now);
  const remaining = Math.max(0, Math.ceil(((proposalStatus?.until ?? 0) - now) / 1000));
  const hasCooldown = remaining > 0;
  const proposalDisabled = aiProposal && (!proposalStatus || proposalStatus.running || remaining > 0);
  useEffect(() => {
    if (!aiProposal) return;
    let live = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const status = await agentLogsApi.getAiPurchaseProposalStatus(sessionId.current);
        if (live) {
          setNow(Date.now());
          setProposalStatus({ running: status.running, until: Date.now() + status.cooldownRemainingSeconds * 1000 });
          setProposalStatusUnavailable(false);
          const session = status.session;
          setProgress(session);
          if (session && ACTIVE_PHASES.has(session.phase)) {
            sessionId.current = session.id;
            window.sessionStorage.setItem(SESSION_STORAGE_KEY, session.id);
            setNotice('AI Agent đang xử lý phiên quét tồn kho.');
            setPollingActive(true);
          } else {
            window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
            setPollingActive(false);
            if (session) {
              setResult(session.result ?? null);
              setNotice(session.warning ?? '');
              if (notified.current !== session.id) {
                notified.current = session.id;
                completeRef.current();
                window.dispatchEvent(new CustomEvent('refresh-notifications'));
                window.dispatchEvent(new CustomEvent('agent-logs-updated'));
              }
              sessionId.current = undefined;
            }
          }
        }
      } catch {
        if (live) { setProposalStatus(null); setProposalStatusUnavailable(true); }
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    const poll = pollingActive ? window.setInterval(() => void refresh(), 3000) : undefined;
    const timer = (pollingActive || hasCooldown) ? window.setInterval(() => setNow(Date.now()), 1000) : undefined;
    return () => { live = false; if (poll) window.clearInterval(poll); if (timer) window.clearInterval(timer); };
  }, [aiProposal, pollingActive, hasCooldown]);
  const summary = result?.scanSummary;
  const items = summary?.items ?? [];
  const shortages = items.filter(item => item.verified && item.stock && Number(item.stock.shortage) > 0);
  const needsAttention = items.filter(item => !item.verified || !item.stock || item.purchase?.state !== 'NOT_NEEDED');
  const adjustmentCount = items.filter(item => item.purchase?.state === 'EXISTS').length;
  const scan = async () => {
    if (lock.current || disabled || proposalDisabled) return;
    lock.current = true;
    if (compact) setResultOpen(true);
    setBusy(true); setNotice(''); setResult(null); setShowAll(false);
    try {
      if (aiProposal) {
        const status = await agentLogsApi.proposePurchases();
        sessionId.current = status.session?.id;
        if (status.session?.id) window.sessionStorage.setItem(SESSION_STORAGE_KEY, status.session.id);
        notified.current = undefined;
        setProgress(status.session);
        setProposalStatus({ running: status.running, until: Date.now() + status.cooldownRemainingSeconds * 1000 });
        setPollingActive(true);
        return;
      }
      const response = await agentLogsApi.scanInventory({
        scope, inventoryObservationOnly: true, triggerType: 'MANUAL_ADMIN_SCAN'
      });
      setResult(response);
      if (response.cooldownRemainingSeconds) {
        if (aiProposal) { setNow(Date.now()); setProposalStatus({ running: false, until: Date.now() + response.cooldownRemainingSeconds * 1000 }); }
        if (!response.scanSummary) setNotice(response.agentWarning || 'Có thể quét lại sau ' + response.cooldownRemainingSeconds + ' giây.');
      } else if (response.activeScanSessionId) {
        if (aiProposal) setProposalStatus({ running: true, until: 0 });
        setNotice('Đang có phiên quét tồn kho khác. Kiểm tra nhật ký để theo dõi kết quả.');
      } else if (!response.scanSummary) {
        setNotice(response.agentWarning || 'Chưa nhận được kết quả kiểm tra tồn kho. Xem nhật ký và yêu cầu đã lưu trước khi thử lại.');
      }
    } catch {
      if (aiProposal) setProposalStatus(null);
      setNotice('Không nhận được kết quả quét từ hệ thống. Kiểm tra nhật ký và yêu cầu nhập đã lưu trước khi quét lại.');
    } finally {
      setBusy(false); lock.current = false;
      if (!aiProposal) onComplete();
      window.dispatchEvent(new CustomEvent('refresh-notifications'));
      window.dispatchEvent(new CustomEvent('agent-logs-updated'));
    }
  };
  const handleBlockedAction = async (action: 'retry' | 'exclude') => {
    if (!progress?.id || busy) return;
    setBusy(true); setNotice('');
    try {
      const status = action === 'retry'
        ? await agentLogsApi.retryFailedPurchaseScan(progress.id)
        : await agentLogsApi.excludeFailedPurchaseScan(progress.id);
      sessionId.current = status.session?.id;
      if (status.session?.id) window.sessionStorage.setItem(SESSION_STORAGE_KEY, status.session.id);
      notified.current = undefined;
      setResult(null);
      setProgress(status.session);
      setProposalStatus({ running: status.running, until: Date.now() + status.cooldownRemainingSeconds * 1000 });
      setPollingActive(true);
    } catch {
      setNotice('Không thể thực hiện thao tác trên phiên quét. Vui lòng thử lại.');
    } finally {
      setBusy(false);
    }
  };
  const scanResults = <>
    {busy && <p className="agent-loading" role="status">Đang lọc tồn kho, ưu tiên mặt hàng hết hoặc sắp hết và đối chiếu yêu cầu nhập đang mở. Không bắt đầu lần quét khác.</p>}
    {aiProposal && progress && <p role="status">Đã xử lý {progress.completed}/{progress.total ?? '...'} mặt hàng — xác minh {progress.verified}, lỗi {progress.failed}</p>}
    {aiProposal && progress?.phase === 'BLOCKED' && !proposalStatus?.running && <div className="flex flex-wrap gap-2 mt-2">
      <Button type="button" size="sm" disabled={busy} onClick={() => void handleBlockedAction('retry')}>Thử lại mặt hàng lỗi</Button>
      <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleBlockedAction('exclude')}>Loại mặt hàng lỗi, tổng hợp phần còn lại</Button>
    </div>}
    {notice && <p className="agent-warning" role="status">{notice}</p>}
    {aiProposal && !summary && progress && progress.items.length > 0 && <div className="agent-table-scroll mt-3"><table className="agent-table agent-business-table">
      <thead><tr><th>Mặt hàng</th><th>Trạng thái và lý do</th></tr></thead>
      <tbody>{progress.items.map(item => {
        const outcome = itemResult(item);
        return <tr key={item.kind + item.id}>
          <td><strong>{item.name}</strong><small>{item.kind === 'INGREDIENT' ? 'Nguyên liệu' : 'Sản phẩm đóng gói'}</small></td>
          <td><span className="agent-status" data-tone={outcome.tone}>{outcome.label}</span><small>{outcome.reason}</small></td>
        </tr>;
      })}</tbody>
    </table></div>}
    {summary && <div className="space-y-3 mt-4">
      <h3 className="agent-subheading">Kết quả lần quét: {scopeName(summary.scope)}</h3>
      <div className="agent-stat-grid">
        {[
          ['AI đã kiểm tra', summary.verified + '/' + summary.total],
          ...(summary.skippedSafe !== undefined ? [['Tồn an toàn, bỏ qua AI', summary.skippedSafe]] : []),
          ['Thiếu so với ngưỡng', shortages.length],
          ['Yêu cầu mới đã tạo', summary.purchaseRequestsCreated ?? '—'],
          ...(aiProposal ? [['Mặt hàng cần đối chiếu PR/PO', adjustmentCount]] : []),
          ['Chưa kiểm tra được tồn', summary.failed]
        ].map(([label, value]) => <div key={label} className="agent-stat"><span>{label}</span><strong>{value}</strong></div>)}
      </div>
      <p className="agent-intro">Số lượng dưới ngưỡng là lượng thiếu tại thời điểm quét, không phải số lượng đặt hàng. MILP xét nhu cầu, quy cách, MOQ, phí vận chuyển, hiệu lực báo giá và yêu cầu đang xử lý; một mặt hàng có thể được phân bổ cho nhiều nhà cung cấp.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)}/> Hiển thị tất cả mặt hàng đã phân tích</label>
      {!(showAll ? items : needsAttention).length ? <p>Không có mặt hàng cần xử lý trong kết quả trả về.</p> :
        <div className="agent-table-scroll"><table className="agent-table agent-business-table">
          <thead><tr><th>Mặt hàng</th><th>Tồn khả dụng / ngưỡng</th><th>Lượng thiếu</th><th>Kết quả lập yêu cầu và việc cần làm</th></tr></thead>
          <tbody>{(showAll ? items : needsAttention).map(item => {
            const stock = item.verified ? item.stock : undefined;
            const outcome = itemResult(item);
            const requests = item.purchase?.optimizedRequests ?? (item.purchase?.request ? [item.purchase.request] : []);
            const review = aiProposal ? item.purchase?.review : undefined;
            const reconciliation = review?.reconciliation;
            const unit = review?.baseUnit ?? stock?.unit ?? '';
            const reviewQuantity = (value: string | null | undefined) => value == null ? 'Chưa đủ dữ liệu' : quantity(value, unit);
            const adjustmentText = (scenario: NonNullable<typeof reconciliation>['timely']) => {
              if (scenario.direction === 'REVIEW' || scenario.deltaBase == null) return 'Cần ADMIN đối chiếu thêm';
              if (scenario.direction === 'KEEP') return 'Giữ nguyên';
              return (scenario.direction === 'INCREASE' ? 'Tăng nhu cầu ' : 'Giảm nhu cầu ') + quantity(Math.abs(Number(scenario.deltaBase)), unit);
            };
            return <tr key={item.kind + item.id}>
              <td><strong>{item.name}</strong><small>{item.kind === 'INGREDIENT' ? 'Nguyên liệu' : 'Sản phẩm đóng gói'}</small></td>
              <td>{stock ? quantity(stock.available, stock.unit) + ' / ' + quantity(stock.threshold, stock.unit) : 'Chưa đọc được số tồn và ngưỡng'}</td>
              <td>{stock ? quantity(stock.shortage, stock.unit) : 'Chưa tính được lượng thiếu'}</td>
              <td><span className="agent-status" data-tone={outcome.tone}>{outcome.label}</span><small>{outcome.reason}</small>
                {review && reconciliation && <div className="space-y-1 mt-2">
                  <small><strong>Nhu cầu nhập tính lại:</strong> {reviewQuantity(review.grossDemandBase)}</small>
                  <small><strong>PR chưa có PO:</strong> {reviewQuantity(reconciliation.plannedBase)}{reconciliation.plannedBasis === 'CURRENT_PACK_ESTIMATE' ? ' (quy đổi ước tính)' : ''}</small>
                  <small><strong>PO chưa nhận:</strong> {reviewQuantity(reconciliation.inboundBase)}{reconciliation.inboundEvidence === 'UNCONFIRMED' ? ' (chưa đủ xác nhận giao hàng)' : ''}</small>
                  <small><strong>Nhu cầu nếu PO về kịp:</strong> {reviewQuantity(reconciliation.timelyNeedBase)}</small>
                  <small><strong>{reconciliation.inboundEvidence === 'NONE' ? 'Đề xuất' : 'Nếu PO về kịp và đủ HSD'}:</strong> {adjustmentText(reconciliation.timely)}</small>
                  {reconciliation.inboundEvidence !== 'NONE' && <small><strong>Nếu PO không về kịp:</strong> {adjustmentText(reconciliation.late)}</small>}
                  <small>ADMIN xem xét quy cách mua và quyết định điều chỉnh; hệ thống chưa thay đổi PR/PO.</small>
                </div>}
                {requests.map(request => <div key={request.purchaseRequestId}><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(request.purchaseRequestId)}>{request.requestNumber} · {requestStatus(request.requestStatus)}</Link><small>Nhà cung cấp: {request.supplierName}</small></div>)}
                {item.purchase?.requests?.map(pr => <small key={pr.id}><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(pr.id)}>{pr.requestNumber} · {requestStatus(pr.status)}</Link></small>)}
              </td>
            </tr>;
          })}</tbody>
        </table></div>}
    </div>}
    <Link className="agent-text-link" to={result?.scanSessionId ? '/admin/agent-logs?scanSessionId=' + encodeURIComponent(result.scanSessionId) : '/admin/agent-logs'}>Xem nhật ký quét kho</Link>
  </>;
  if (compact) return <>
    <Button type="button" size="sm" className="min-h-10 whitespace-nowrap"
      aria-busy={busy} disabled={disabled || busy || proposalDisabled} onClick={() => void scan()}>
      {busy ? 'Đang quét…' : 'Quét kho'}
    </Button>
    <Modal isOpen={resultOpen} onClose={() => setResultOpen(false)} title="Kết quả quét kho" size="xl">
      <div className="space-y-3">{scanResults}</div>
    </Modal>
  </>;
  return <section className="agent-panel" aria-label="Quét kho và đề xuất nhập hàng">
    <div className="agent-section-head"><h2>Quét kho và đề xuất nhập hàng</h2></div>
    <p className="agent-intro">Backend lọc tồn kho trước khi gọi AI. Chỉ phân tích hàng hết, dưới hoặc gần ngưỡng, có rủi ro hạn sử dụng, dữ liệu bất thường hoặc yêu cầu nhập đang mở. Yêu cầu đủ điều kiện chờ ADMIN duyệt.</p>
    <div className="flex flex-wrap items-center gap-3">
      {!aiProposal && !fixedScope && <label className="agent-inline-filter">Loại kho
        <select value={scope} disabled={busy} onChange={event => setScope(event.target.value === 'PRODUCT' ? 'PRODUCT' : 'INGREDIENT')}>
          <option value="INGREDIENT">Kho nguyên liệu</option>
          <option value="PRODUCT">Kho sản phẩm đóng gói</option>
        </select>
      </label>}
      <button type="button" className="agent-outline" disabled={busy || disabled || proposalDisabled} onClick={() => void scan()}>
        {busy ? <RefreshCw size={15}/> : <Sparkles size={15}/>} {busy ? 'Đang quét kho…' : aiProposal ? 'Bắt đầu đề xuất nhập hàng từ AI' : 'Quét kho và lập yêu cầu nhập'}
      </button>
      {aiProposal && <span role="status" className="text-sm">{busy || proposalStatus?.running ? 'Đang phân tích; lần đề xuất tiếp theo cách khi kết thúc 5 phút.' : remaining > 0 ? `Có thể đề xuất lại sau ${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}` : proposalStatusUnavailable ? 'Không lấy được trạng thái Agent. Hệ thống đang tự động thử kết nối lại.' : !proposalStatus ? 'Đang kiểm tra trạng thái hệ thống…' : 'Sẵn sàng phân tích mặt hàng cần chú ý (giới hạn 5 phút sau mỗi lần quét)'}</span>}
    </div>
    {scanResults}
  </section>;
}
