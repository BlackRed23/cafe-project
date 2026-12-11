import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ingredientsApi } from '../../api/ingredients.api';
import { usersApi } from '../../api/users.api';
import { stocktakesApi } from '../../api/stocktakes.api';
import type { Ingredient } from '../../types/ingredient.types';
import type { User } from '../../types/auth.types';
import type { StocktakeCount, StocktakeData, CountReasonCategory, StocktakeList, StocktakeView } from '../../types/stocktake.types';
import { countReasons } from '../../types/stocktake.types';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { labels, mayApprove, stocktakeError, errorCode, uncertainError, countIsSaved } from '../../features/stocktake/stocktakeFeedback';
import '../../features/stocktake/stocktakes.css';

type Intent = { kind:'COUNT'; sessionId:string; body:StocktakeCount } |
  { kind:'SUBMIT'|'APPROVE'; sessionId:string; requestId:string } |
  { kind:'REJECT'|'REOPEN'; sessionId:string; body:{requestId:string;reason:string} };
const UUID = () => crypto.randomUUID();
const reasonLabels:Record<CountReasonCategory,string> = {
  COUNTED:'Kiểm đếm thực tế', DAMAGED:'Hư hỏng', VERIFIED_WASTE:'Hao hụt đã ghi nhận',
  WRONG_LOT:'Sai lô', EXPIRED:'Hết hạn', UNEXPLAINED:'Chưa giải thích được',
};

export function AdminStocktakesPage() {
  const { user, isAdmin }=useAuth();
  const toast=useToast();
  const [params,setParams]=useSearchParams();
  const [ingredients,setIngredients]=useState<Ingredient[]>([]);
  const [counters,setCounters]=useState<User[]>([]);
  const [lookup,setLookup]=useState(params.get('id')??'');
  const [data,setData]=useState<StocktakeData|null>(null);
  const [drafts,setDrafts]=useState<Record<string,{qty:string;reason:string;category:CountReasonCategory}>>({});
  const [decisionReason,setDecisionReason]=useState('');
  const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [uncertain,setUncertain]=useState(false);
  const [conflict,setConflict]=useState(false);
  const [retryVerified,setRetryVerified]=useState(false);
  const [intent,setIntent]=useState<Intent|null>(null);
  const [listing,setListing]=useState<StocktakeList|null>(null);
  const [view,setView]=useState<StocktakeView>('ALL');
  const [search,setSearch]=useState('');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(1);
  const [listLoading,setListLoading]=useState(true);
  const [listError,setListError]=useState('');
  const [listRevision,setListRevision]=useState(0);
  const inFlight=useRef(false);

  useEffect(()=>{
    let active=true;
    stocktakesApi.list({view,q:query,page}).then(result=>{
      if(active){setListing(result);setListError('');}
    }).catch(()=>{if(active){setListing(null);setListError('Không tải được danh sách phiên kiểm kê. Vui lòng thử lại.');}})
      .finally(()=>{if(active)setListLoading(false);});
    return ()=>{active=false;};
  },[view,query,page,listRevision]);

  function reloadList() {
    setListLoading(true);
    setListRevision(value=>value+1);
  }

  const loadSession=useCallback(async (id:string) => {
    const result=await stocktakesApi.get(id);
    setData(result);
    setLookup(id);
    setParams(previous=>{const next=new URLSearchParams(previous);next.set('id',id);return next;}, {replace:true});
    return result;
  },[setParams]);
  useEffect(()=>{
    let active=true;
    ingredientsApi.getIngredients().then(v=>{if(active)setIngredients(v.filter(i=>i.isActive));})
      .catch(()=>{if(active)setError('Không tải được danh sách nguyên liệu.');});
    if(isAdmin) usersApi.getUsers().then(v=>{if(active)setCounters(v.filter(u=>
      ['ADMIN','STAFF'].includes(u.role) && u.isActive!==false && u.is_active!==false));})
      .catch(()=>{if(active)setError('Không tải được tên người kiểm đếm.');});
    const id=params.get('id');
    if(id){stocktakesApi.get(id).then(v=>{if(active)setData(v);})
      .catch(e=>{if(active)setError(stocktakeError(e));})
      .finally(()=>{if(active)setLoading(false);});}
    return ()=>{active=false;};
    // Initial session URL only; explicit refresh controls subsequent loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[isAdmin]);

  async function perform(action:Intent) {
    if(inFlight.current)return;
    inFlight.current=true;setBusy(true);setError('');setIntent(action);setRetryVerified(false);
    try {
      let result:StocktakeData;
      if(action.kind==='COUNT')result=await stocktakesApi.save(action.sessionId,action.body);
      else if(action.kind==='SUBMIT')result=await stocktakesApi.submit(action.sessionId,action.requestId);
      else if(action.kind==='APPROVE')result=await stocktakesApi.approve(action.sessionId,action.requestId);
      else if(action.kind==='REJECT')result=await stocktakesApi.reject(action.sessionId,action.body);
      else if(action.kind==='REOPEN')result=await stocktakesApi.reopen(action.sessionId,action.body);
      else throw new Error('Unsupported stocktake action');
      setData(result);
      setLookup(result.session.id);
      setParams(previous=>{const next=new URLSearchParams(previous);next.set('id',result.session.id);return next;},{replace:true});
      setIntent(null);setUncertain(false);setConflict(false);setConfirm(false);setRetryVerified(false);
      reloadList();
      if(action.kind==='COUNT') {
        setDrafts(old=>{const next={...old};delete next[action.body.batchId];return next;});
        toast.success(action.body.actualQty===0?'Đã ghi nhận số lượng thực đếm bằng 0.':'Đã lưu số lượng kiểm đếm cho lô.');
      } else if(result.session.status==='NEEDS_INVESTIGATION') toast.warning('Phiên kiểm kê cần được điều tra thêm. Tồn kho chưa được điều chỉnh.');
      else if(action.kind==='SUBMIT')toast.success('Phiên kiểm kê đã được gửi phê duyệt.');
      else if(action.kind==='APPROVE' && result.session.status==='COMPLETED') toast.success('Đã phê duyệt và hoàn tất phiên kiểm kê.');
      else if(action.kind==='REJECT')toast.success('Đã từ chối phiên kiểm kê. Tồn kho không thay đổi.');
      else if(action.kind==='REOPEN')toast.success('Đã mở lại phiên để kiểm đếm; lịch sử được giữ nguyên.');
    } catch(e) {
      setError(stocktakeError(e));toast.error(stocktakeError(e));
      if(errorCode(e)===409){setConflict(true);setUncertain(false);setRetryVerified(false);}
      else if(uncertainError(e))setUncertain(true);
      else {setIntent(null);setUncertain(false);}
    } finally {inFlight.current=false;setBusy(false);}
  }
  async function refresh(id=lookup.trim()) {
    if(!id||busy||loading)return;
    if(intent && id!==intent.sessionId)return;
    setLoading(true);
    try {
      const previousId=data?.session.id;
      const fresh=await loadSession(id);setError('');
      if(previousId!==fresh.session.id && !intent){setDrafts({});setDecisionReason('');setConfirm(false);}
      if(uncertain && intent){
        let confirmed=false;
        if(intent.kind==='COUNT')confirmed=fresh.entries.some(e=>e.batchId===intent.body.batchId &&
          countIsSaved(e.observedQty) && e.revision>intent.body.expectedRevision &&
          e.observedQty===String(intent.body.actualQty) && e.reason===intent.body.reason &&
          e.reasonCategory===intent.body.reasonCategory);
        else confirmed=({SUBMIT:['PENDING_APPROVAL','NEEDS_INVESTIGATION'],APPROVE:['COMPLETED','NEEDS_INVESTIGATION'],REJECT:['REJECTED'],REOPEN:['DRAFT']} as Record<string,string[]>)[intent.kind]?.includes(fresh.session.status)??false;
        if(confirmed){setIntent(null);setUncertain(false);setConfirm(false);setRetryVerified(false);toast.info('Đã tìm thấy kết quả ghi nhận trong dữ liệu máy chủ.');}
        else {
          const safe=intent.kind==='COUNT' ?
            fresh.session.status==='DRAFT' &&
            fresh.entries.find(e=>e.batchId===intent.body.batchId)?.revision===intent.body.expectedRevision &&
            fresh.current.some(c=>c.batches.some(b=>b.id===intent.body.batchId)&&c.cursor===intent.body.expectedCursor) :
            intent.kind==='SUBMIT' ? fresh.session.status==='DRAFT' :
            intent.kind==='APPROVE' ? fresh.session.status==='PENDING_APPROVAL' :
            intent.kind==='REJECT' ? ['DRAFT','PENDING_APPROVAL','NEEDS_INVESTIGATION'].includes(fresh.session.status) :
            intent.kind==='REOPEN' ? fresh.session.status==='NEEDS_INVESTIGATION' : false;
          setRetryVerified(safe);
          setError(safe ? 'Chưa có bằng chứng yêu cầu được áp dụng; có thể xác nhận thử lại cùng mã sau khi đối chiếu.' :
            'Không thể xác minh phiên bản cũ còn hợp lệ. Không thử lại; lưu số đo riêng và kiểm kê lại theo phiên bản mới.');
        }
      } else if(!uncertain){setConflict(false);setIntent(null);setConfirm(false);setRetryVerified(false);}
      reloadList();
    } catch(e){setError(stocktakeError(e));} finally{setLoading(false);}
  }
  const canCount=!!data && data.session.status==='DRAFT' && data.session.assignedCounterId===user?.id;
  const canSubmit=canCount && data!.uncounted===0 && data!.untrackedBatches.length===0;
  const canApprove=!!data && mayApprove(data,user?.id??'',isAdmin);
  const canDecide=!!data && isAdmin && ['DRAFT','PENDING_APPROVAL','NEEDS_INVESTIGATION'].includes(data.session.status);
  const canReopen=!!data && isAdmin && data.session.status==='NEEDS_INVESTIGATION';
  function saveCount(batchId:string,ingredientId:string,revision:number) {
    if(!data||!canCount||intent)return;
    const draft=drafts[batchId];
    const qty=Number(draft?.qty);
    const cursor=data.current.find(c=>c.ingredientId===ingredientId)?.cursor;
    if(!draft || draft.qty.trim()==='' || !Number.isFinite(qty) || qty<0 || Math.abs(qty*1000-Math.round(qty*1000))>0.00001 || !draft.reason.trim() || !cursor){
      setError('Nhập số lượng kiểm đếm không âm, tối đa 3 chữ số thập phân, và lý do.');return;
    }
    void perform({kind:'COUNT',sessionId:data.session.id,body:{requestId:UUID(),batchId,expectedCursor:cursor,expectedRevision:revision,
      actualQty:qty,reason:draft.reason.trim(),reasonCategory:draft.category}});
  }
  const begin=(action:Intent)=>{if(!confirm){setError('Hãy xác nhận thao tác trước khi gửi máy chủ.');return;}void perform(action);};

  return <div className="stocktake-workspace">
    <header className="stk-heading"><div><span className="stk-eyebrow">VẬN HÀNH / KHO HÀNG</span><h1>Phiên kiểm kê trước đây</h1><p>Tra cứu lịch sử và hoàn tất hoặc đóng các phiên đã mở. Phiên mới đã được thay bằng Đối chiếu tồn kho.</p></div><Link to="/admin/inventory?tab=reconcile">Đối chiếu tồn kho</Link></header>
    {error && <p className="stk-alert" role="alert">{error}</p>}
    {uncertain && <p className="stk-alert" role="status">Chưa xác định kết quả. Tải phiên để đối soát; nếu phải thử lại, giữ nguyên requestId và payload. Không tự động ghi lặp.</p>}
    {conflict && <p className="stk-alert" role="status">Phiên bản hoặc cursor đã thay đổi. Dữ liệu nhập vẫn được giữ. Tải phiên mới và xác nhận lại trước khi đếm lại.</p>}
    <div className="stk-legacy-list">
      <section className="stk-panel stk-list"><div className="stk-section-label">02 / THEO DÕI</div><div className="stk-row"><h2>Danh sách phiên kiểm kê</h2><button type="button" onClick={reloadList} disabled={listLoading}>Làm mới</button></div>
        <div className="stk-overview">
          {(['DRAFT','PENDING_APPROVAL','NEEDS_INVESTIGATION','COMPLETED'] as const).map(status=><div key={status} data-status={status}><small>{labels[status]}</small><strong>{listing?.summary[status]??'—'}</strong></div>)}
        </div>
        <div className="stk-tabs" aria-label="Lọc phiên kiểm kê">
          {([['ALL','Tất cả phiên'],['ACTIVE','Chờ xử lý'],['HISTORY','Lịch sử']] as const).map(([value,label])=><button key={value} type="button" aria-pressed={view===value} onClick={()=>{if(view!==value){setListLoading(true);setView(value);setPage(1);}}}>{label}</button>)}
        </div>
        <form className="stk-search" onSubmit={e=>{e.preventDefault();if(query!==search.trim()||page!==1){setListLoading(true);setQuery(search.trim());setPage(1);}}}><input aria-label="Tìm phiên kiểm kê" placeholder="Tìm mã phiên, người kiểm đếm..." value={search} maxLength={120} onChange={e=>setSearch(e.target.value)}/><button type="submit">Tìm kiếm</button></form>
        {listError && <p className="stk-alert" role="alert">{listError}</p>}
        {listLoading ? <p role="status" className="stk-empty">Đang tải danh sách phiên...</p> : listing && <>
          {listing.items.length===0 ? <p className="stk-empty">Không có phiên kiểm kê phù hợp.</p> : <div className="stk-scroll stk-list-scroll"><table><thead><tr><th>Phiên / Người đếm</th><th>Phạm vi</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>
            {listing.items.map(item=><tr key={item.id} data-selected={data?.session.id===item.id}><td><strong title={item.code}>{item.code}</strong><small>{item.assignedCounterName??'Chưa xác định'}</small><small>{new Date(item.updatedAt).toLocaleDateString('vi-VN')}</small></td><td>{item.scopeCount} nguyên liệu</td><td><span className="stk-status" data-status={item.status}>{labels[item.status]}</span></td><td><button type="button" disabled={busy||loading||(!!intent&&intent.sessionId!==item.id)} onClick={()=>void refresh(item.id)}>Mở phiên</button></td></tr>)}
          </tbody></table></div>}
          <div className="stk-pagination"><small>{listing.total} phiên · Trang {listing.page}/{Math.max(1,Math.ceil(listing.total/listing.pageSize))}</small><button type="button" disabled={listing.page<=1} onClick={()=>{setListLoading(true);setPage(listing.page-1);}}>Trước</button><button type="button" disabled={listing.page*listing.pageSize>=listing.total} onClick={()=>{setListLoading(true);setPage(listing.page+1);}}>Sau</button></div>
        </>}
        <details className="stk-lookup"><summary>Tra cứu bằng ID phiên / đối soát</summary><div className="stk-form"><label>ID phiên<input value={lookup} disabled={busy||loading||!!intent} onChange={e=>setLookup(e.target.value)}/></label><button disabled={!lookup.trim()||busy||loading} onClick={()=>void refresh()}>{loading?'Đang tải…':'Tải phiên / đối soát'}</button></div></details>
      </section>
    </div>
    {data && <section className="stk-panel"><div className="stk-row"><h2>Chi tiết phiên kiểm kê</h2><button disabled={busy||loading} onClick={()=>void refresh(data.session.id)}>Đối soát dữ liệu</button></div><div className="stk-metrics"><div><small>Trạng thái</small><strong>{labels[data.session.status]}</strong></div><div><small>Đã đếm</small><strong>{data.counted}</strong></div><div><small>Chưa đếm</small><strong>{data.uncounted}</strong></div><div><small>Lô mới</small><strong>{data.untrackedBatches.length}</strong></div></div>
          <p>Mã: {data.session.code}</p><p>Người đếm: {counters.find(u=>u.id===data.session.assignedCounterId)?.name||listing?.items.find(item=>item.id===data.session.id)?.assignedCounterName||(data.session.assignedCounterId===user?.id?user?.name:'Chưa xác định')}</p><p>Nguyên liệu: {data.session.scope.map(id=>ingredients.find(i=>i.id===id)?.name||id).join(', ')}</p><p>Cập nhật: {new Date(data.session.updatedAt).toLocaleString('vi-VN')}</p>
          {data.session.investigationReason && <p className="stk-alert">Lý do cần điều tra: {data.session.investigationReason}</p>}
          {data.session.rejectedReason && <p>Đã từ chối: {data.session.rejectedReason}</p>}
      </section>}
    {data && <section className="stk-panel"><div className="stk-row"><h2>Phiếu đếm từng lô</h2><span>{labels[data.session.status]}</span></div>
      {data.untrackedBatches.length>0 && <p className="stk-alert">Có {data.untrackedBatches.length} lô nhập sau khi mở phiên; cần bổ sung số đếm từng lô trước khi nộp.</p>}
      {data.session.scope.map(ingredientId=><div key={ingredientId} className="stk-group"><h3>{ingredients.find(i=>i.id===ingredientId)?.name||ingredientId}</h3>
        <div className="stk-scroll"><table><thead><tr><th>Lô / chất lượng</th><th>Tồn mở phiên</th><th>Tồn hiện tại</th><th>Đã đếm</th><th>Chênh lệch</th><th>Thao tác</th></tr></thead><tbody>
          {[...data.entries.filter(e=>e.ingredientId===ingredientId),...data.untrackedBatches.filter(e=>e.ingredientId===ingredientId).map(e=>({
            id:e.batchId,ingredientId:e.ingredientId,batchId:e.batchId,openingQty:'0',openingCursor:'0',openingQualityStatus:'—',openingExpirationDate:null,presentAtOpen:false,
            expectedAtCount:null,observedQty:null,varianceQty:null,observedCursor:null,countedAt:null,countedById:null,reason:null,reasonCategory:null,revision:0,history:[],
          } as const))].map(entry=>{
            const batch=data.current.find(c=>c.ingredientId===ingredientId)?.batches.find(b=>b.id===entry.batchId);
            const draft=drafts[entry.batchId]??{qty:entry.observedQty??'',reason:entry.reason??'',category:entry.reasonCategory??'COUNTED' as CountReasonCategory};
            return <tr key={entry.batchId}><td><strong>{batch?.batchCode||entry.batchId}</strong><small>{batch?.qualityStatus||entry.openingQualityStatus} · {batch?.expirationDate?'HSD '+new Date(batch.expirationDate).toLocaleDateString('vi-VN'):'Không có HSD'} · {batch?.usable?'Khả dụng':'Không khả dụng'}</small></td>
              <td>{entry.openingQty}</td><td>{batch?.quantityRemaining??'—'}</td><td>{entry.observedQty===null?'Chưa đếm':entry.observedQty}</td><td>{entry.varianceQty??'—'}</td><td>{canCount && <div className="stk-cell">
                <input aria-label="Số lượng thực đếm" type="number" min="0" step=".001" value={draft.qty} disabled={busy||!!intent} onChange={e=>setDrafts(old=>({...old,[entry.batchId]:{...draft,qty:e.target.value}}))}/>
                <select aria-label="Nguyên nhân" value={draft.category} disabled={busy||!!intent} onChange={e=>setDrafts(old=>({...old,[entry.batchId]:{...draft,category:e.target.value as CountReasonCategory}}))}>{countReasons.map(r=><option key={r} value={r}>{reasonLabels[r]}</option>)}</select>
                <input aria-label="Lý do kiểm đếm" placeholder="Bằng chứng / lý do" value={draft.reason} disabled={busy||!!intent} onChange={e=>setDrafts(old=>({...old,[entry.batchId]:{...draft,reason:e.target.value}}))}/>
                <button disabled={busy||!!intent} onClick={()=>saveCount(entry.batchId,ingredientId,entry.revision)}>Lưu số đếm</button>
              </div>}</td></tr>;
          })}</tbody></table></div>
          {data.entries.filter(e=>e.ingredientId===ingredientId&&e.history.length>0).map(e=><details key={e.id}><summary>Lịch sử lô #{e.batchId} — {e.history.length} lần ghi</summary>{e.history.map(h=><p key={h.id}>Revision {h.revision}: {h.previousQty??'Chưa đếm'} → {h.newQty} · {h.reason} · {h.actorId} · {new Date(h.createdAt).toLocaleString('vi-VN')}</p>)}</details>)}
        </div>)}
      <div className="stk-actions">
        {(canCount||canDecide) && <label className="stk-confirm"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> Tôi đã đối chiếu và xác nhận kết quả trước khi xử lý.</label>}
        {canCount && <button disabled={busy||!!intent||!canSubmit||!confirm} onClick={()=>begin({kind:'SUBMIT',sessionId:data.session.id,requestId:UUID()})}>Gửi phê duyệt</button>}
        {canCount && !canSubmit && <p>Vẫn còn lô chưa kiểm đếm. Vui lòng hoàn tất trước khi gửi duyệt.</p>}
        {canApprove && <button disabled={busy||!!intent||!confirm} onClick={()=>begin({kind:'APPROVE',sessionId:data.session.id,requestId:UUID()})}>ADMIN phê duyệt</button>}
        {isAdmin && data.session.assignedCounterId===user?.id && data.session.status==='PENDING_APPROVAL' && <p>Bạn không thể tự phê duyệt phiên kiểm kê do mình phụ trách.</p>}
        {canDecide && <label>Lý do đóng phiên hoặc yêu cầu kiểm đếm lại<input maxLength={1000} value={decisionReason} disabled={busy||!!intent} onChange={e=>setDecisionReason(e.target.value)}/></label>}
        {canDecide && <button disabled={busy||!!intent||!confirm||!decisionReason.trim()} onClick={()=>begin({kind:'REJECT',sessionId:data.session.id,body:{requestId:UUID(),reason:decisionReason.trim()}})}>Đóng phiên, không điều chỉnh kho</button>}
        {canReopen && <button disabled={busy||!!intent||!confirm||!decisionReason.trim()} onClick={()=>begin({kind:'REOPEN',sessionId:data.session.id,body:{requestId:UUID(),reason:decisionReason.trim()}})}>Yêu cầu đếm lại</button>}
      </div>
    </section>}
    {intent && <section className="stk-panel"><h2>Yêu cầu đang đối soát</h2><p>Loại: {intent.kind} · Không tạo mã mới khi chưa biết kết quả.</p>
      <button disabled={busy} onClick={()=>void refresh()}>Đọc trạng thái từ máy chủ</button>
      {uncertain && !conflict && <button disabled={busy||!confirm||!retryVerified} onClick={()=>void perform(intent)}>Xác nhận thử lại cùng yêu cầu cũ</button>}
      {conflict && <p>Không gửi lại khi đang xung đột. Sau khi tải lại, nhập số đếm mới và xác nhận bằng yêu cầu mới.</p>}
    </section>}
  </div>;
}
