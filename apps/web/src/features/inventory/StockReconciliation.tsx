import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { inventoryApi } from '../../api/inventory.api';
import { ingredientsApi } from '../../api/ingredients.api';
import { getErrorMessage } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import type { Ingredient } from '../../types/ingredient.types';
import type { Inventory, InventoryTransaction, StockReconcileInput } from '../../types/inventory.types';
import { eligibleAdjustmentBatches } from './eligibleAdjustmentBatches';
import './stock-reconciliation.css';

const fmt = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const status = (error: unknown) => (error as { response?: { status?: number } })?.response?.status;
const isUncertain = (error: unknown) => !status(error) || status(error) === 408 || status(error)! >= 500;

export function StockReconciliation() {
  const { isAdmin } = useAuth();
  const [kind, setKind] = useState<'INGREDIENT' | 'PRODUCT'>('INGREDIENT');
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [products, setProducts] = useState<Inventory[]>([]);
  const [history, setHistory] = useState<InventoryTransaction[]>([]);
  const [itemId, setItemId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [ingredient, setIngredient] = useState<Ingredient | null>(null);
  const [product, setProduct] = useState<Inventory | null>(null);
  const [actual, setActual] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<StockReconcileInput | null>(null);
  const lock = useRef(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([ingredientsApi.getIngredients(), inventoryApi.getInventories()])
      .then(([i, p]) => { if (active) { setIngredients(i.filter(row => row.isActive)); setProducts(p.filter(row => row.replenishmentEligible !== false && row.productIsActive !== false)); } })
      .catch(e => { if (active) { setIngredients([]); setProducts([]); setError(getErrorMessage(e)); } })
      .finally(() => { if (active) setLoading(false); });
    inventoryApi.getInventoryTransactions().then(rows => {
      if (active) { setHistory(rows.filter(row => row.type === 'ADJUST' || row.type === 'ADJUSTMENT')); setHistoryError(''); }
    }).catch(() => { if (active) { setHistory([]); setHistoryError('Không tải được lịch sử điều chỉnh.'); } });
    return () => { active = false; };
  }, [refreshKey]);

  useEffect(() => {
    if (!itemId) return;
    let active = true;
    const request = kind === 'INGREDIENT'
      ? ingredientsApi.getIngredientById(itemId).then(value => { if (active) setIngredient(value); })
      : inventoryApi.getInventoryById(itemId).then(value => { if (active) setProduct(value); });
    request.catch(e => { if (active) setError(getErrorMessage(e)); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [kind, itemId, refreshKey]);

  function resetSelection(nextKind: typeof kind, nextId = '') {
    setKind(nextKind); setItemId(nextId); setBatchId(''); setIngredient(null); setProduct(null);
    setActual(''); setReason(''); setConfirmed(false); setError(''); setMessage(''); setDetailLoading(!!nextId);
  }
  const batches = kind === 'INGREDIENT'
    ? (ingredient?.batches ?? []).filter(b => b.qualityStatus === 'AVAILABLE' &&
        (!b.expirationDate || Date.parse(b.expirationDate) > now))
        .map(b => ({ id: b.id, code: b.batchCode, quantity: Number(b.quantityRemaining) }))
    : product ? eligibleAdjustmentBatches(product, now).map(b => ({ id: b.id, code: b.batchCode, quantity: b.quantity })) : [];
  const batch = batches.find(b => b.id === batchId);
  const unit = kind === 'INGREDIENT' ? ingredient?.baseUnit : product?.unit;
  const value = Number(actual);
  const valid = actual.trim() !== '' && Number.isFinite(value) && value >= 0 &&
    (kind === 'PRODUCT' ? Number.isInteger(value) && value <= 2147483647
      : value <= 99999999999.999 && Math.abs(value * 1000 - Math.round(value * 1000)) < 0.0001);
  const difference = batch && valid ? Math.round((value - batch.quantity) * 1000) / 1000 : null;
  const disabled = busy || !!pending;
  const canSubmit = isAdmin && !detailLoading && !!batch && valid && difference !== 0 &&
    !!reason.trim() && confirmed && (kind === 'INGREDIENT' ? ingredient?.rowVersion != null : !!product?.updatedAt);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current || !isAdmin || (!pending && !canSubmit)) return;
    let input = pending;
    if (!input && batch) {
      const fields = { requestId: crypto.randomUUID(), itemId, batchId, expectedQuantity: batch.quantity,
        actualQuantity: value, reason: reason.trim() };
      if (kind === 'INGREDIENT' && ingredient) input = { ...fields, kind, expectedRowVersion: ingredient.rowVersion };
      if (kind === 'PRODUCT' && product?.updatedAt) input = { ...fields, kind, expectedUpdatedAt: product.updatedAt };
    }
    if (!input) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await inventoryApi.reconcileStock(input);
      setPending(null); setConfirmed(false); setActual(''); setReason(''); setBatchId('');
      setMessage(result.replayed ? 'Yêu cầu đã được ghi nhận trước đó, không điều chỉnh trùng.' : 'Đã xác nhận và cập nhật tồn kho. Giao dịch điều chỉnh đã được lưu.');
      setDetailLoading(true); setLoading(true); setRefreshKey(key => key + 1);
    } catch (e) {
      if (isUncertain(e)) {
        setPending(input); setError('Chưa xác nhận được kết quả. Thử lại cùng yêu cầu để tránh ghi trùng.');
      } else {
        setPending(null); setConfirmed(false); setError(getErrorMessage(e));
        if (status(e) === 409) { setBatchId(''); setActual(''); setDetailLoading(true); setRefreshKey(key => key + 1); }
      }
    } finally { lock.current = false; setBusy(false); }
  }

  return <section className="stock-reconcile">
    <header><h1>Đối chiếu tồn kho</h1><p>So sánh số lượng thực đếm với tồn kho hệ thống và xác nhận điều chỉnh theo từng lô.</p></header>
    {error && <p role="alert" className="sr-alert">{error}</p>}
    {message && <p role="status" className="sr-message">{message}</p>}
    {!isAdmin && <p className="sr-alert">Chỉ ADMIN được xác nhận điều chỉnh. Nhân viên có thể xem tồn và đối chiếu số lượng.</p>}
    <div className="sr-grid">
      <article className="sr-panel">
        <h2>Đối chiếu hàng hóa</h2>
        <form onSubmit={submit} className="sr-form">
          <label>Loại hàng<select value={kind} disabled={disabled} onChange={e => resetSelection(e.target.value as typeof kind)}>
            <option value="INGREDIENT">Nguyên liệu pha chế</option><option value="PRODUCT">Sản phẩm đóng gói</option>
          </select></label>
          <label>Hàng hóa<select value={itemId} disabled={disabled || loading} onChange={e => resetSelection(kind, e.target.value)} required>
            <option value="">{loading ? 'Đang tải...' : 'Chọn hàng hóa'}</option>
            {kind === 'INGREDIENT' ? ingredients.map(row => <option key={row.id} value={row.id}>{row.name} · {row.sku}</option>)
              : products.map(row => <option key={row.id} value={row.id}>{row.productName ?? row.product?.name}</option>)}
          </select></label>
          <label>Lô hàng<select value={batchId} disabled={disabled || detailLoading || !itemId} required onChange={e => {
            setBatchId(e.target.value); setActual(''); setConfirmed(false);
          }}><option value="">{detailLoading ? 'Đang tải lô...' : 'Chọn lô hàng'}</option>
            {batches.map(row => <option key={row.id} value={row.id}>{row.code} · {fmt(row.quantity)} {unit}</option>)}
          </select></label>
          {itemId && !detailLoading && !batches.length && <p>Không có lô khả dụng để điều chỉnh. Lô hết hạn hoặc bị cách ly cần xử lý tại quản lý lô.</p>}
          <label>Số lượng thực tế {unit ? '(' + unit + ')' : ''}<input type="number" min="0" step={kind === 'INGREDIENT' ? '0.001' : '1'} value={actual} disabled={disabled || !batch} required onChange={e => { setActual(e.target.value); setConfirmed(false); }}/></label>
          <label>Lý do chênh lệch<textarea required maxLength={1000} value={reason} disabled={disabled} onChange={e => { setReason(e.target.value); setConfirmed(false); }} placeholder="Ví dụ: hao hụt thực tế sau khi kiểm đếm"/></label>
          {isAdmin && <label className="sr-confirm"><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e => setConfirmed(e.target.checked)}/> Tôi xác nhận số lượng thực tế và lý do điều chỉnh.</label>}
          {isAdmin && <button className="sr-primary" type="submit" disabled={busy || (!pending && !canSubmit)}>{busy ? 'Đang xác nhận...' : pending ? 'Xác minh lại yêu cầu' : 'Xác nhận điều chỉnh'}</button>}
        </form>
      </article>
      <article className="sr-panel">
        <h2>Kết quả đối chiếu</h2>
        <div className="sr-metrics">
          <div><span>Tồn lô hệ thống</span><strong>{batch ? fmt(batch.quantity) : '—'} {unit}</strong></div>
          <div><span>Số lượng thực tế</span><strong>{valid ? fmt(value) : '—'} {unit}</strong></div>
          <div><span>Chênh lệch</span><strong className={difference && difference < 0 ? 'sr-negative' : ''}>{difference === null ? '—' : (difference > 0 ? '+' : '') + fmt(difference)} {unit}</strong></div>
          <div><span>Tồn tổng dự kiến</span><strong>{difference === null ? '—' : fmt((kind === 'INGREDIENT' ? ingredient?.quantity ?? 0 : product?.quantity ?? 0) + difference)} {unit}</strong></div>
        </div>
        <p>{difference === null ? 'Chọn hàng hóa, lô và nhập số lượng thực tế.' : difference === 0 ? 'Số liệu khớp, không cần điều chỉnh.' : difference < 0 ? 'Tồn thực tế thấp hơn tồn hệ thống.' : 'Tồn thực tế cao hơn tồn hệ thống.'}</p>
        <p>Số liệu chỉ cập nhật sau khi ADMIN xác nhận thành công. Hệ thống kiểm tra tồn giữ chỗ và biến động trước khi ghi sổ.</p>
        <Link to="/admin/inventory?tab=stocktake-history">Xử lý phiên kiểm kê trước đây</Link>
      </article>
    </div>
    <article className="sr-panel"><div className="sr-heading"><h2>Lịch sử điều chỉnh tồn kho</h2><Link to="/admin/inventory/transactions">Xem toàn bộ lịch sử kho</Link></div>
      {historyError && <p role="alert">{historyError}</p>}
      {!historyError && !history.length && <p>{loading ? 'Đang tải lịch sử...' : 'Chưa có giao dịch điều chỉnh.'}</p>}
      {!!history.length && <div className="sr-scroll"><table><thead><tr><th>Thời gian</th><th>Hàng hóa</th><th>Lô</th><th>Chênh lệch</th><th>Lý do</th><th>Người thực hiện</th></tr></thead>
        <tbody>{history.slice(0, 10).map(row => <tr key={row.id}><td>{row.createdAt ? new Date(row.createdAt).toLocaleString('vi-VN') : '—'}</td><td>{row.productName}</td><td>{row.batchCode ?? '—'}</td><td>{row.quantityChange == null ? '—' : fmt(row.quantityChange)} {row.unit}</td><td>{row.note ?? '—'}</td><td>{row.user?.name ?? '—'}</td></tr>)}</tbody></table></div>}
    </article>
  </section>;
}
