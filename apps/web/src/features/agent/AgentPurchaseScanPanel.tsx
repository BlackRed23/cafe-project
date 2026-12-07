import { useRef, useState } from 'react';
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
  if (!item.verified || !item.stock) return {
    label: 'Chưa kiểm tra được tồn kho', tone: 'warn',
    reason: knownAgentReasonText(item.reasonCode) || item.reason ||
      'Phiên quét chưa trả về số tồn khả dụng và ngưỡng tối thiểu của mặt hàng này.'
  };
  const purchase = item.purchase;
  if (purchase?.state === 'CREATED' && purchase.request) return {
    label: 'Đã tạo yêu cầu nhập', tone: 'good', reason: 'Yêu cầu mới chờ người quản lý duyệt.'
  };
  if (purchase?.state === 'EXISTS') return {
    label: 'Đã có yêu cầu nhập', tone: 'neutral', reason: purchase.reason || 'Không lập thêm yêu cầu trùng.'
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

/** Same authenticated scan operation as the inventory page. No local PR creation. */
export function AgentPurchaseScanPanel({ onComplete, fixedScope, compact = false, disabled = false }: { onComplete: () => void; fixedScope?: Scope; compact?: boolean; disabled?: boolean }) {
  const [selectedScope, setScope] = useState<Scope>('INGREDIENT');
  const scope = fixedScope ?? selectedScope;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanInventoryResponse | null>(null);
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const lock = useRef(false);
  const summary = result?.scanSummary;
  const items = summary?.items ?? [];
  const shortages = items.filter(item => item.verified && item.stock && Number(item.stock.shortage) > 0);
  const needsAttention = items.filter(item => !item.verified || !item.stock || item.purchase?.state !== 'NOT_NEEDED');
  const scan = async () => {
    if (lock.current || disabled) return;
    lock.current = true;
    if (compact) setResultOpen(true);
    setBusy(true); setNotice(''); setResult(null); setShowAll(false);
    try {
      const response = await agentLogsApi.scanInventory({
        scope, createPendingPurchaseRequests: true, triggerType: 'MANUAL_ADMIN_SCAN'
      });
      setResult(response);
      if (response.cooldownRemainingSeconds) {
        setNotice('Có thể quét lại sau ' + response.cooldownRemainingSeconds + ' giây.');
      } else if (response.activeScanSessionId) {
        setNotice('Đang có phiên quét tồn kho khác. Kiểm tra nhật ký để theo dõi kết quả.');
      } else if (!response.scanSummary) {
        setNotice(response.agentWarning || 'Chưa nhận được kết quả kiểm tra tồn kho. Xem nhật ký và yêu cầu đã lưu trước khi thử lại.');
      }
    } catch {
      setNotice('Không nhận được kết quả quét từ hệ thống. Kiểm tra nhật ký và yêu cầu nhập đã lưu trước khi quét lại.');
    } finally {
      setBusy(false); lock.current = false;
      onComplete();
      window.dispatchEvent(new CustomEvent('refresh-notifications'));
      window.dispatchEvent(new CustomEvent('agent-logs-updated'));
    }
  };
  const scanResults = <>
    {busy && <p className="agent-loading" role="status">Đang kiểm tra từng mặt hàng và điều kiện lập yêu cầu nhập. Không bắt đầu lần quét khác.</p>}
    {notice && <p className="agent-warning" role="status">{notice}</p>}
    {summary && <div className="space-y-3 mt-4">
      <h3 className="agent-subheading">Kết quả lần quét: {scopeName(summary.scope)}</h3>
      <div className="agent-stat-grid">
        {[
          ['Đã kiểm tra tồn kho', summary.verified + '/' + summary.total],
          ['Thiếu so với ngưỡng', shortages.length],
          ['Yêu cầu mới đã tạo', summary.purchaseRequestsCreated ?? '—'],
          ['Chưa kiểm tra được tồn', summary.failed]
        ].map(([label, value]) => <div key={label} className="agent-stat"><span>{label}</span><strong>{value}</strong></div>)}
      </div>
      <p className="agent-intro">Số lượng dưới ngưỡng là lượng thiếu tại thời điểm quét, không phải số lượng đặt hàng. Số lượng mua còn phụ thuộc quy cách, đơn tối thiểu và yêu cầu đang xử lý.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)}/> Hiển thị cả mặt hàng đủ tồn</label>
      {!(showAll ? items : needsAttention).length ? <p>Không có mặt hàng cần xử lý trong kết quả trả về.</p> :
        <div className="agent-table-scroll"><table className="agent-table agent-business-table">
          <thead><tr><th>Mặt hàng</th><th>Tồn khả dụng / ngưỡng</th><th>Lượng thiếu</th><th>Kết quả lập yêu cầu và việc cần làm</th></tr></thead>
          <tbody>{(showAll ? items : needsAttention).map(item => {
            const stock = item.verified ? item.stock : undefined;
            const outcome = itemResult(item);
            const request = item.purchase?.request;
            return <tr key={item.kind + item.id}>
              <td><strong>{item.name}</strong><small>{item.kind === 'INGREDIENT' ? 'Nguyên liệu' : 'Sản phẩm đóng gói'}</small></td>
              <td>{stock ? quantity(stock.available, stock.unit) + ' / ' + quantity(stock.threshold, stock.unit) : 'Chưa đọc được số tồn và ngưỡng'}</td>
              <td>{stock ? quantity(stock.shortage, stock.unit) : 'Chưa tính được lượng thiếu'}</td>
              <td><span className="agent-status" data-tone={outcome.tone}>{outcome.label}</span><small>{outcome.reason}</small>
                {request && <><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(request.purchaseRequestId)}>{request.requestNumber} · {requestStatus(request.requestStatus)}</Link><small>Nhà cung cấp: {request.supplierName}</small></>}
                {item.purchase?.requests?.map(pr => <small key={pr.id}><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(pr.id)}>{pr.requestNumber} · {requestStatus(pr.status)}</Link></small>)}
              </td>
            </tr>;
          })}</tbody>
        </table></div>}
    </div>}
    <Link className="agent-text-link" to={result?.scanSessionId ? '/admin/agent-logs?scanSessionId=' + encodeURIComponent(result.scanSessionId) : '/admin/agent-logs'}>Xem nhật ký quét kho</Link>
  </>;
  if (compact) return <>
    <Button type="button" size="sm" className="gap-1.5 whitespace-nowrap" isLoading={busy}
      disabled={disabled} onClick={() => void scan()}>
      {!busy && <Sparkles size={15} aria-hidden="true" />} {busy ? 'Đang quét…' : 'Quét kho'}
    </Button>
    <Modal isOpen={resultOpen} onClose={() => setResultOpen(false)} title="Kết quả quét kho" size="xl">
      <div className="space-y-3">{scanResults}</div>
    </Modal>
  </>;
  return <section className="agent-panel" aria-label="Quét kho và đề xuất nhập hàng">
    <div className="agent-section-head"><h2>Quét kho và đề xuất nhập hàng</h2></div>
    <p className="agent-intro">Chọn loại kho cần kiểm tra. Agent đối chiếu tồn khả dụng, ngưỡng tối thiểu và điều kiện nhập hàng. Nếu đủ điều kiện, hệ thống lập yêu cầu nhập chờ duyệt; không tự đặt hàng hay cộng tồn kho.</p>
    <div className="flex flex-wrap items-center gap-3">
      {!fixedScope && <label className="agent-inline-filter">Loại kho
        <select value={scope} disabled={busy} onChange={event => setScope(event.target.value === 'PRODUCT' ? 'PRODUCT' : 'INGREDIENT')}>
          <option value="INGREDIENT">Kho nguyên liệu</option>
          <option value="PRODUCT">Kho sản phẩm đóng gói</option>
        </select>
      </label>}
      <button type="button" className="agent-outline" disabled={busy || disabled} onClick={() => void scan()}>
        {busy ? <RefreshCw size={15}/> : <Sparkles size={15}/>} {busy ? 'Đang quét kho…' : 'Quét kho và lập yêu cầu nhập'}
      </button>
    </div>
    {scanResults}
  </section>;
}
