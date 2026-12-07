import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, ArrowRight } from 'lucide-react';
import { agentWorkspaceApi } from '../../api/agentWorkspace.api';
import { productsApi } from '../../api/products.api';
import type { DemandAnalysis, DemandAnalysisKind } from './agentWorkspace.types';

type Item = { id: string; name: string; sku?: string };
const amount = (n: number | null, unit = '') => n === null || !Number.isFinite(n)
  ? '—' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(n) + (unit ? ' ' + unit : '');
const dateLabel = (value: string) => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const forecastReason: Record<DemandAnalysis['forecast']['validationStatus'], string> = {
  VALIDATED_ON_OBSERVED_USAGE: 'Đã chọn cửa sổ dự báo có sai số trung bình nhỏ nhất trên các ngày đối chiếu chung.',
  INSUFFICIENT_DATA: 'Chưa đủ ngày có số liệu tiêu hao liên tục để so sánh độ chính xác của các mô hình 7, 14 và 30 ngày.',
  ANOMALY_REVIEW_REQUIRED: 'Lịch sử có ngày tiêu hao tăng bất thường. Cần kiểm tra giao dịch trước khi sử dụng dự báo.',
  HISTORY_UNVERIFIED: 'Có giao dịch tiêu hao chưa đối chiếu được với đơn bán đã hoàn tất. Chưa sử dụng lịch sử này để dự báo.',
  HISTORY_TRUNCATED: 'Lịch sử tiêu hao vượt giới hạn dữ liệu có thể đọc đầy đủ. Chưa sử dụng kết quả dự báo.'
};
const requestStatus = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', SENT: 'Chờ nhận hàng' };

function ConsumptionChart({ data }: { data: DemandAnalysis }) {
  const [days, setDays] = useState<7 | 14 | 30>(7);
  const rows = data.daily.slice(-days);
  const max = Math.max(1, ...rows.map(row => row.quantity ?? 0));
  return <section className="agent-demand-section">
    <div className="agent-overview-toolbar">
      <h3 className="agent-subheading">Tiêu hao theo ngày</h3>
      <div className="agent-demand-periods" aria-label="Khoảng thời gian">
        {([7,14,30] as const).map(n => <button key={n} type="button" className="agent-outline"
          aria-pressed={n === days} onClick={() => setDays(n)}>{n} ngày</button>)}
      </div>
    </div>
    <p className="agent-intro">Số lượng tiêu hao đã ghi nhận từ đơn bán và pha chế hoàn tất, không bao gồm giữ chỗ hoặc nhập kho. Không tính ngày hôm nay chưa kết thúc.</p>
    <div className="agent-demand-chart" role="group" aria-label={'Biểu đồ tiêu hao ' + days + ' ngày'}>
      <div className="agent-demand-axis"><span>{amount(max, data.unit)}</span><span>0</span></div>
      <div className="agent-demand-bars" style={{ gridTemplateColumns: 'repeat(' + days + ', minmax(24px,1fr))' }}>
        {rows.map(row => <div key={row.day} className="agent-demand-day">
          <div className="agent-demand-track" title={row.day + ': ' + (row.quantity === null ? 'Chưa có dữ liệu tiêu hao' : amount(row.quantity, data.unit))}>
            {row.quantity === null ? <span className="agent-demand-missing" aria-label="Không có số liệu">–</span> :
              <div className="agent-demand-bar" style={{ height: Math.max(1, row.quantity / max * 100) + '%' }}
                aria-label={row.day + ': ' + amount(row.quantity, data.unit)} />}
          </div>
          <span className="agent-demand-date">{row.day.slice(8)}/{row.day.slice(5,7)}</span>
        </div>)}
      </div>
    </div>
    <p className="agent-footnote">{rows.filter(r => r.quantity !== null).length}/{days} ngày có số liệu. Dấu “–” là ngày chưa có đủ bằng chứng tiêu hao, không phải ngày bán bằng 0.</p>
    <details className="agent-workflow-refs"><summary>Xem số liệu từng ngày</summary>
      <div className="agent-table-scroll"><table className="agent-table"><thead><tr><th>Ngày</th><th>Tiêu hao ({data.unit})</th><th>Giao dịch đã ghi nhận</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.day}><td>{row.day.split('-').reverse().join('/')}</td>
          <td>{row.quantity === null ? 'Chưa có số liệu' : amount(row.quantity)}</td><td>{row.quantity === null ? '—' : row.movementCount}</td></tr>)}</tbody>
      </table></div>
    </details>
  </section>;
}

export function AgentDemandAnalysisPanel() {
  const [kind, setKind] = useState<DemandAnalysisKind>('INGREDIENT');
  const [selectedItemId, setItemId] = useState('');
  const [revision, setRevision] = useState(0);
  const [catalog, setCatalog] = useState<{ kind: DemandAnalysisKind; items: Item[]; error?: string } | null>(null);
  const [result, setResult] = useState<{ kind: DemandAnalysisKind; id: string; revision: number; data?: DemandAnalysis; error?: string } | null>(null);
  const items = catalog?.kind === kind ? catalog.items : [];
  const itemId = items.some(item => item.id === selectedItemId) ? selectedItemId : items[0]?.id ?? '';
  const selected = result?.kind === kind && result.id === itemId && result.revision === revision ? result : null;
  const data = selected?.data;
  useEffect(() => {
    let active = true;
    const load = kind === 'INGREDIENT' ? agentWorkspaceApi.workflowIngredients() :
      productsApi.getProducts().then(rows => rows.filter(row => row.requiresRecipe === false &&
        (row.isActive ?? row.is_active) === true && !row.deletedAt && !row.pendingDeleteUntil));
    load.then(rows => { if (active) setCatalog({ kind, items: rows }); })
      .catch(() => { if (active) setCatalog({ kind, items: [], error: 'Không tải được danh sách mặt hàng. Vui lòng kiểm tra kết nối.' }); });
    return () => { active = false; };
  }, [kind, revision]);
  useEffect(() => {
    if (!itemId) return;
    let active = true;
    agentWorkspaceApi.demandAnalysis(kind, itemId).then(data => {
      if (active) setResult({ kind, id: itemId, revision, data });
    }).catch(failure => {
      const status = (failure as { response?: { status?: number } })?.response?.status;
      const error = status === 404 ? 'Mặt hàng không còn hoạt động hoặc chưa có kho sản phẩm.' :
        status === 403 ? 'Bạn không có quyền xem phân tích nhu cầu.' :
        status === 409 ? 'Dữ liệu lô hoặc số tồn không hợp lệ; cần kiểm tra kho.' :
        'Không tải được số liệu tiêu hao và tồn kho. Vui lòng tải lại dữ liệu.';
      if (active) setResult({ kind, id: itemId, revision, error });
    });
    return () => { active = false; };
  }, [kind, itemId, revision]);
  const f = data?.forecast;
  return <section className="agent-panel" aria-label="Phân tích nhu cầu nhập hàng">
    <div className="agent-section-head"><h2>Phân tích nhu cầu nhập hàng</h2></div>
    <p className="agent-intro">Theo dõi lượng hàng đã sử dụng, tồn khả dụng và nhu cầu bổ sung của từng mặt hàng.</p>
    <div className="agent-demand-controls">
      <label>Loại kho<select value={kind} onChange={event => { setKind(event.target.value as DemandAnalysisKind); setItemId(''); }}>
        <option value="INGREDIENT">Kho nguyên liệu</option><option value="PRODUCT">Kho sản phẩm đóng gói</option>
      </select></label>
      <label>Mặt hàng<select value={itemId} disabled={catalog?.kind !== kind} onChange={event => setItemId(event.target.value)}>
        {!items.length && <option value="">{catalog?.kind !== kind ? 'Đang tải danh sách…' : 'Không có mặt hàng'}</option>}
        {items.map(item => <option key={item.id} value={item.id}>{item.name}{item.sku ? ' · ' + item.sku : ''}</option>)}
      </select></label>
      <button type="button" className="agent-outline" disabled={catalog?.kind !== kind || (!!itemId && !selected)} onClick={() => setRevision(n => n + 1)}><RefreshCw size={15}/> Tải lại số liệu</button>
    </div>
    {catalog?.kind === kind && catalog.error && <p className="agent-error" role="alert">{catalog.error}</p>}
    {catalog?.kind === kind && !catalog.error && !items.length && <p className="agent-intro">Không có mặt hàng đang hoạt động thuộc loại kho này.</p>}
    {itemId && !selected && <p className="agent-loading" role="status">Đang đọc tồn kho và lịch sử tiêu hao…</p>}
    {selected?.error && <p className="agent-error" role="alert">{selected.error}</p>}
    {data && f && <div className="agent-demand-content">
      <div className="agent-record-head"><strong>{data.name} · {data.sku}</strong><small>Số liệu lúc {dateLabel(data.asOf)}</small></div>
      <div className="agent-stat-grid">
        <div className="agent-stat"><span>Tồn khả dụng</span><strong>{amount(data.stock.available, data.unit)}</strong><small>Thực tế {amount(data.stock.physical, data.unit)} · Giữ chỗ {amount(data.stock.reserved, data.unit)}</small></div>
        <div className="agent-stat"><span>Ngưỡng tồn tối thiểu</span><strong>{amount(data.stock.threshold, data.unit)}</strong><small>Thiếu theo ngưỡng: {amount(data.stock.shortage, data.unit)}</small></div>
        <div className="agent-stat"><span>Dự báo tiêu hao mỗi ngày</span><strong className={f.dailyRate === null ? 'agent-demand-no-estimate' : undefined}>{f.dailyRate === null ? 'Chưa dự báo' : amount(f.dailyRate, data.unit)}</strong><small>{f.selectedWindowDays ? 'Trung bình ' + f.selectedWindowDays + ' ngày' : 'Chưa đủ dữ liệu tiêu hao'}</small></div>
        <div className="agent-stat"><span>Thời gian còn đủ dùng</span><strong className={data.coverageDays === null ? 'agent-demand-no-estimate' : undefined}>{data.coverageDays === null ? 'Chưa ước tính' : amount(data.coverageDays, 'ngày')}</strong><small>{data.coverageDays === null ? 'Cần mức dự báo phù hợp' : 'Nếu mức tiêu hao không đổi'}</small></div>
      </div>
      <section className="agent-outcome" data-held={data.warnings.length > 0 || data.stock.shortage === null}>
        <h3 className="agent-subheading">Đánh giá nhu cầu bổ sung</h3>
        <p>{data.stock.shortage === null ? 'Chưa tính được lượng thiếu: cần kiểm tra số tồn hoặc thiết lập ngưỡng tối thiểu.' :
          data.stock.shortage > 0 ? 'Cần bổ sung ' + amount(data.stock.shortage, data.unit) + ' để đạt ngưỡng tối thiểu.' :
          'Tồn khả dụng hiện không thấp hơn ngưỡng tối thiểu.'}</p>
        <p>Hàng đã xác nhận giao, chưa nhận: <strong>{amount(data.inboundConfirmed, data.unit)}</strong>. Chưa tính vào tồn khả dụng.</p>
        {data.otherOpenOrders && <p>Có đơn mua khác chưa nhận đủ hoặc chưa xác nhận giao hàng. Cần đối chiếu trước khi bổ sung.</p>}
        {data.requests.length > 0 ? <p>Có yêu cầu nhập đang xử lý. Kiểm tra các yêu cầu bên dưới để tránh đặt trùng.</p> :
          <p>Chưa có yêu cầu nhập đang xử lý cho mặt hàng này. Lượng thiếu theo ngưỡng không phải số lượng đặt cuối cùng.</p>}
        {data.warnings.map(warning => <p key={warning} className="agent-warning">{warning}</p>)}
        <Link className="agent-text-link" to="/admin/inventory">Đối chiếu kho hàng <ArrowRight size={15}/></Link>
        <Link className="agent-text-link" to="/admin/purchase-requests">Kiểm tra yêu cầu nhập <ArrowRight size={15}/></Link>
      </section>
      {data.requests.length > 0 && <section className="agent-demand-section"><h3 className="agent-subheading">Yêu cầu nhập và lý do đã ghi nhận</h3>
        {data.requestsTruncated && <p className="agent-warning">Danh sách còn bản ghi khác; xem đầy đủ tại Quản lý mua hàng.</p>}
        {data.requests.map(pr => <div key={pr.id} className="agent-stock-result">
          <div className="agent-record-head"><Link className="agent-row-link" to={'/admin/purchase-requests/' + encodeURIComponent(pr.id)}>{pr.requestNumber} <ArrowRight size={14}/></Link>
            <span>{requestStatus[pr.status]} · {pr.aiGenerated ? 'Do Agent tạo' : 'Yêu cầu thủ công'}</span></div>
          <p className="agent-footnote">{pr.aiGenerated ? 'Nội dung giải thích tại thời điểm lập yêu cầu (không phải số tồn hiện tại).' : 'Ghi chú của yêu cầu nhập.'}</p>
          <p>{pr.notes || 'Yêu cầu chưa có ghi chú lý do lập.'}</p>
        </div>)}
      </section>}
      <ConsumptionChart key={data.id} data={data}/>
      <section className="agent-demand-section">
        <h3 className="agent-subheading">Mức tiêu hao trong 7, 14 và 30 ngày</h3>
        <div className="agent-table-scroll"><table className="agent-table agent-demand-table">
          <thead><tr><th>Thời gian</th><th>Đã sử dụng</th><th>Ngày có số liệu</th><th>Trung bình mỗi ngày</th></tr></thead>
          <tbody>{f.candidates.map(c => <tr key={c.windowDays}>
            <td><strong>{c.windowDays} ngày</strong>{f.selectedWindowDays === c.windowDays && <small>Dùng để dự báo</small>}</td>
            <td>{c.observedDays ? amount(c.observedQuantity, data.unit) : 'Chưa có số liệu'}</td>
            <td>{c.observedDays}/{c.windowDays}</td>
            <td>{c.dailyRate !== null ? amount(c.dailyRate, data.unit) : c.referenceDailyRate !== null ?
              <>{amount(c.referenceDailyRate, data.unit)}<small>Chỉ tham khảo</small></> : 'Chưa tính được'}</td>
          </tr>)}</tbody>
        </table></div>
        <p className={f.selectedWindowDays ? 'agent-intro' : 'agent-warning'}>{forecastReason[f.validationStatus]}</p>
        <details className="agent-workflow-refs">
          <summary>Chi tiết độ chính xác dự báo</summary>
          <p className="agent-footnote">Dự báo một ngày tiếp theo; {f.commonOrigins} ngày đối chiếu chung trong {f.historyDays} ngày lịch sử. Số liệu đến {dateLabel(f.cutoffAt)}.</p>
          <div className="agent-table-scroll"><table className="agent-table agent-demand-table">
            <thead><tr><th>Khoảng thời gian</th><th>Sai số trung bình (MAE)</th><th>Sai số tỷ lệ (WAPE)</th><th>Độ lệch (Bias)</th></tr></thead>
            <tbody>{f.candidates.map(c => <tr key={c.windowDays}><td>{c.windowDays} ngày</td>
              <td>{amount(c.metrics.mae, data.unit)}</td><td>{amount(c.metrics.wape, '%')}</td><td>{amount(c.metrics.bias, data.unit)}</td>
            </tr>)}</tbody>
          </table></div>
          <p className="agent-footnote">Dấu “—” là chưa đủ mẫu để tính chỉ số. Mức trung bình tham khảo không phải dự báo đã được đánh giá.</p>
        </details>
      </section>
    </div>}
  </section>;
}
