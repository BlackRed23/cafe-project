import { lotImportExpiryError, minReceiptDay, receiptExpiry } from '../../features/inventory/lotFeedback';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { purchasingApi } from '../../api/purchasing.api';
import { ingredientsApi } from '../../api/ingredients.api';
import type { Ingredient } from '../../types/ingredient.types';
import type { PurchasingOrder, PurchasingOrderSummary, PurchasingOrderItem, PurchasingReceiptContext, PurchasingReceipt, PurchasingDiscrepancy, PurchasingInvoice } from '../../types/purchasing.types';
import '../../features/purchasing/purchasing-workspace.css';

type BatchDraft={batchCode:string;expirationDate:string;quantity:string};
type ReceiptDraft={id:string;qty:string;batches:BatchDraft[]};
type Pending={label:string;body:unknown;orderId?:string;run:()=>Promise<unknown>};
const uuid=()=>crypto.randomUUID();
const positiveInt=(s:string)=>/^\d+$/.test(s)&&Number.isSafeInteger(Number(s))&&Number(s)>0;
const outcome=(e:unknown)=> (e as {response?:{status?:number;data?:{message?:string}}})?.response;
function explanation(e:unknown):string{
  const code=outcome(e)?.status;
  const message=outcome(e)?.data?.message;
  if((code===400||code===409)&&message)return message;
  if(code===400)return 'Dữ liệu không hợp lệ. Kiểm tra số lượng, đơn vị, hạn dùng và lý do.';
  if(code===401)return 'Phiên đăng nhập đã hết hạn.';
  if(code===403)return 'Bạn không có quyền thực hiện nghiệp vụ này.';
  if(code===404)return 'Không tìm thấy chứng từ hoặc mặt hàng.';
  if(code===409)return 'Dữ liệu hoặc trạng thái đơn mua đã thay đổi. Hãy tải lại và đối chiếu trước khi gửi yêu cầu mới.';
  return 'Chưa xác định được kết quả xử lý. Không gửi lại bằng mã yêu cầu mới.';
}
const status=(text:string)=>({CREATED:'Đã lập đơn — chưa gửi đặt hàng',SANDBOX_SENT:'Đã ghi nhận gửi thử — chưa đặt hàng thật',SMTP_SUBMITTED:'Máy chủ thư đã tiếp nhận — chờ nhà cung cấp phản hồi',DISPATCH_UNKNOWN:'Chưa rõ kết quả gửi',CONFIRMED:'Đã xác nhận giao hàng',PARTIALLY_RECEIVED:'Nhận một phần',RECEIVED:'Đã nhận đủ hàng',COMPLETED:'Hoàn tất',CANCELLED:'Đã hủy',REJECTED:'Đã từ chối',CANCELLATION_PENDING:'Đang chờ xử lý đề nghị hủy',MATCHED:'Khớp',DISPUTED:'Có chênh lệch',HELD:'Đang giữ để xử lý',UNSETTLED:'Chưa đối soát công nợ',PENDING_POLICY_REVIEW:'Chờ xem xét điều kiện xử lý'} as Record<string,string>)[text]??'Cần xem chi tiết';
const discrepancyLabel=(value:string)=>({OVER_DELIVERY:'Giao vượt số lượng',WRONG_INGREDIENT:'Giao sai mặt hàng',DAMAGED:'Hàng hư hỏng',SHELF_LIFE:'Hạn sử dụng không đạt'} as Record<string,string>)[value]??'Sai lệch khác';
const businessDate=(value:string)=>new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
function PurchaseProgress({order}:{order:PurchasingOrder}) {
  const submitted = ['SMTP_SUBMITTED','CONFIRMED','PARTIALLY_RECEIVED','RECEIVED','COMPLETED'].includes(order.status);
  const confirmed = ['CONFIRMED','PARTIALLY_RECEIVED','RECEIVED','COMPLETED'].includes(order.status);
  const received = ['RECEIVED','COMPLETED'].includes(order.status);
  const stopped = ['CANCELLED','REJECTED','CANCELLATION_PENDING','DISPATCH_UNKNOWN','SANDBOX_SENT'].includes(order.status);
  const steps = [
    {title:'Duyệt yêu cầu nhập hàng',done:true},
    {title:'Xác nhận nhà cung cấp',done:true},
    {title:'Lập đơn mua',done:true},
    {title:'Đặt hàng',done:submitted},
    {title:'Xác nhận giao hàng',done:confirmed},
    {title:'Nhận hàng và nhập kho',done:received},
  ];
  const current = steps.findIndex(step=>!step.done);
  return <ol aria-label="Tiến độ đơn mua" className="space-y-0 py-3">
    {steps.map((step,index)=>{
      const active = !stopped && index===current;
      return <li key={step.title} aria-current={active?'step':undefined} className="relative flex gap-3 pb-5 last:pb-0">
        {index<steps.length-1&&<span aria-hidden="true" className={`absolute left-[15px] top-8 h-[calc(100%-32px)] w-0.5 ${step.done?'bg-emerald-500':'bg-slate-300'}`}/>}
        <span className={`z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${step.done?'bg-emerald-600 text-white':active?'bg-[var(--admin-primary)] text-[var(--admin-on-primary)]':'bg-slate-100 text-slate-500'}`}>{step.done?'✓':index+1}</span>
        <div><strong>{step.title}</strong><p className="text-xs text-[var(--admin-muted)]">{step.done?'Đã hoàn thành':index===5&&order.status==='PARTIALLY_RECEIVED'?'Đã nhận một phần':active?'Đang thực hiện':'Chưa xác nhận hoàn thành'}</p></div>
      </li>;
    })}
  </ol>;
}
const eventDetails=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const detailText=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():null;
function purchaseHistoryText(event:PurchasingOrder['events'][number]){
  const data=eventDetails(event.details);
  switch(event.type){
    case 'CREATED':return {title:'Đã lập đơn mua',description:'Đơn mua được lập từ yêu cầu nhập đã duyệt. Chưa gửi đặt hàng và chưa nhập kho.'};
    case 'PO_EMAIL_RECIPIENT_UPDATED':return {title:'Đã cập nhật email người nhận',description:'Địa chỉ nhận thư của đơn mua chưa gửi đã được cập nhật.'};
    case 'PO_EMAIL_DRAFT_UPDATED':return {title:'Đã chỉnh sửa nội dung email đặt hàng',description:'Đã lưu bản nháp email. Thao tác này không gửi thư hoặc thay đổi giá trị đơn mua.'};
    case 'SMTP_SUBMISSION_RESERVED':return {title:'Bắt đầu gửi email đặt hàng',description:'Hệ thống đã ghi nhận lần gửi để tránh gửi trùng. Xem kết quả gửi ở sự kiện tiếp theo.'};
    case 'SMTP_SUBMISSION_RESULT':return data.providerStatus==='SMTP_ACCEPTED'
      ?{title:'Máy chủ thư đã tiếp nhận email',description:'Email đã được máy chủ gửi thư tiếp nhận. Chưa xác nhận nhà cung cấp đã đọc hoặc đồng ý giao hàng.'}
      :{title:'Chưa xác nhận được kết quả gửi email',description:'Cần kiểm tra lại kết quả gửi; không gửi thêm một email đặt hàng khi chưa rõ.'};
    case 'MANUAL_CONFIRM':return {title:'Quản lý xác nhận nhà cung cấp đồng ý giao hàng',description:'Đã ghi nhận phản hồi do người quản lý cung cấp. Đây chưa phải là xác nhận hàng đã về kho.'};
    case 'MANUAL_REJECT':return {title:'Đã ghi nhận từ chối đơn mua',description:'Đơn mua được ghi nhận từ chối theo thông tin người quản lý cung cấp.'};
    case 'DISPATCH':return {title:'Ghi nhận gửi thử hoặc chưa rõ kết quả',description:'Hoạt động này không chứng minh đã liên hệ nhà cung cấp thật.'};
    case 'SUPPLIER_RESELECT':return {title:'Đã chọn nhà cung cấp thay thế',description:'Đã lưu việc thay đổi nhà cung cấp cho yêu cầu nhập hàng.'};
    case 'CANCEL':return {title:'Đã hủy đơn mua chưa gửi',description:'Đã lưu quyết định hủy đơn mua.'};
    case 'CANCELLATION_REQUESTED':return {title:'Đã đề nghị hủy phần đơn còn lại',description:'Đề nghị đang chờ xử lý. Chưa xác nhận kết thúc cam kết mua hàng.'};
    case 'CANCELLATION_RESOLUTION_EVIDENCE':return {title:'Đã bổ sung thông tin xử lý hủy đơn',description:'Đã lưu thông tin đối chiếu. Chưa quyết định hủy phần hàng còn lại.'};
    default:return {title:'Hoạt động khác của đơn mua',description:'Có bản ghi đã lưu; xem thông tin đối chiếu nếu cần.'};
  }
}
function PurchaseOrderHistory({order}:{order:PurchasingOrder}){
  const entries=[
    ...order.events.map(event=>({kind:'event' as const,date:event.createdAt,key:'event-'+event.id,event})),
    ...order.receipts.map((receipt,index)=>({kind:'receipt' as const,date:receipt.receivedAt,key:'receipt-'+receipt.id,receipt,index}))
  ].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  return <section className="pur-history" aria-label="Lịch sử xử lý đơn mua">
    <h2>Lịch sử xử lý đơn mua</h2>
    <p>Theo dõi những việc đã thực hiện, thời điểm ghi nhận và thông tin đối chiếu. Đây là lịch sử của đơn mua, không phải một bước phê duyệt bổ sung.</p>
    {!entries.length?<p>Chưa có lịch sử xử lý.</p>:<ol className="pur-history-list">
      {entries.map(entry=>{
        if(entry.kind==='receipt')return <li key={entry.key}><details>
          <summary><span className="pur-history-title">Đã ghi nhận nhập kho lần {entry.index+1}</span><time dateTime={entry.date}>{businessDate(entry.date)}</time></summary>
          <p>Phiếu nhập đã được lưu cho đơn mua này.</p>
          {entry.receipt.supplierInvoiceNo&&<p>Số hóa đơn nhà cung cấp: {entry.receipt.supplierInvoiceNo}</p>}
          <details className="pur-history-technical"><summary>Thông tin đối chiếu phiếu nhập</summary><p>Mã phiếu nhập: {entry.receipt.id}</p></details>
        </details></li>;
        const {event}=entry;
        const text=purchaseHistoryText(event);
        const data=eventDetails(event.details);
        const snapshot=eventDetails(data.emailSnapshot);
        const reference=detailText(data.evidenceReference)??detailText(data.supplierEvidenceReference)??detailText(data.suppliedEvidenceReference);
        const reason=detailText(data.reason);
        return <li key={entry.key}><details>
          <summary><span className="pur-history-title">{text.title}</span><time dateTime={entry.date}>{businessDate(entry.date)}</time></summary>
          <p>{text.description}</p>
          {event.type==='CREATED'&&detailText(data.approvedAt)&&<p>Yêu cầu được duyệt lúc: {businessDate(String(data.approvedAt))}</p>}
          {(event.type==='PO_EMAIL_DRAFT_UPDATED'||event.type==='PO_EMAIL_RECIPIENT_UPDATED')&&<>
            {detailText(data.recipient)&&<p>Email người nhận: {String(data.recipient)}</p>}
            {detailText(data.subject)&&<p>Tiêu đề đã lưu: {String(data.subject)}</p>}
          </>}
          {event.type==='SMTP_SUBMISSION_RESERVED'&&<>
            <p>Người gửi: {detailText(snapshot.from)??'Chưa có dữ liệu lịch sử'}</p>
            {detailText(snapshot.replyTo)&&<p>Phản hồi về: {String(snapshot.replyTo)}</p>}
            {detailText(snapshot.to)&&<p>Người nhận: {String(snapshot.to)}</p>}
            {detailText(snapshot.subject)&&<p>Tiêu đề: {String(snapshot.subject)}</p>}
            {detailText(snapshot.provider)&&<p>Cấu hình gửi: {String(snapshot.provider)}{typeof snapshot.configurationVersion==='number'?` (v${snapshot.configurationVersion})`:''}</p>}
          </>}
          {reason&&<p>Ghi chú: {reason}</p>}
          {reference&&<p>Thông tin phản hồi hoặc tài liệu đối chiếu: {reference}</p>}
          <details className="pur-history-technical"><summary>Thông tin đối chiếu kỹ thuật</summary>
            <p>Mã sự kiện: {event.type}</p><p>Mã bản ghi: {event.id}</p><p>Mã người thực hiện: {event.actorId}</p>
            <pre>{JSON.stringify(event.details,null,2)}</pre>
          </details>
        </details></li>;
      })}
    </ol>}
    <div className="pur-audit">
      <div><h3>Phiếu nhập kho ({order.receipts.length})</h3><p>{order.receipts.length?'Xem các lần nhập kho trong lịch sử phía trên.':'Chưa có phiếu nhập kho.'}</p></div>
      <div><h3>Sai lệch giao hàng ({order.discrepancies.length})</h3>{order.discrepancies.length?order.discrepancies.map(x=><p key={x.id}>{discrepancyLabel(x.category)} · {status(x.status)} · {x.reason}</p>):<p>Chưa ghi nhận sai lệch.</p>}</div>
      <div><h3>Trả hàng ({order.supplierReturns.length})</h3>{order.supplierReturns.length?order.supplierReturns.map(x=><details key={x.id}><summary>Đã ghi nhận trả {Number(x.quantity).toLocaleString('vi-VN')} đơn vị kho</summary><p>Mã lô nguồn: {x.batchId}. Chưa đối soát công nợ.</p></details>):<p>Chưa ghi nhận trả hàng.</p>}</div>
      <div><h3>Đối soát hóa đơn ({order.invoices.length})</h3>{order.invoices.length?order.invoices.map(x=><p key={x.id}>{x.invoiceNumber} · {status(x.status)} · Chưa xác nhận thanh toán bằng kết quả đối soát này.</p>):<p>Chưa đối soát hóa đơn.</p>}</div>
    </div>
  </section>;
}
export function AdminPurchasingWorkspace({view='orders',onLockChange}:{view?:'orders'|'reconciliation';onLockChange?:(locked:boolean)=>void}){
  const {isAdmin,isStaff}=useAuth();
  const toast=useToast();
  const [params,setParams]=useSearchParams();
  const [orderId,setOrderId]=useState(params.get('po')??'');
  const [orders,setOrders]=useState<PurchasingOrderSummary[]>([]);
  const [listLoading,setListLoading]=useState(true);
  const [listError,setListError]=useState('');
  const [order,setOrder]=useState<PurchasingOrder|null>(null);
  const [staffOrder,setStaffOrder]=useState<PurchasingReceiptContext|null>(null);
  const [ingredients,setIngredients]=useState<Ingredient[]>([]);
  const [reason,setReason]=useState('');
  const [evidence,setEvidence]=useState('');
  const defaultTab = view==='reconciliation'?(isAdmin?'invoice':'discrepancy'):(isAdmin?'po':'receipt');
  const [tab,setTab]=useState<'po'|'receipt'|'discrepancy'|'return'|'invoice'>(defaultTab);
  const [tabContext,setTabContext]=useState({view,isAdmin});
  if(tabContext.view!==view||tabContext.isAdmin!==isAdmin){
    setTabContext({view,isAdmin});setTab(defaultTab);
  }
  const [receiptDraft,setReceiptDraft]=useState<Record<string,ReceiptDraft>>({});
  const [invoiceNo,setInvoiceNo]=useState('');
  const [receiptNote,setReceiptNote]=useState('');
  const [discrepancyItem,setDiscrepancyItem]=useState('');
  const [category,setCategory]=useState<PurchasingDiscrepancy['category']>('DAMAGED');
  const [observed,setObserved]=useState('1');
  const [accepted,setAccepted]=useState('0');
  const [observedIngredient,setObservedIngredient]=useState('');
  const [returnReceipt,setReturnReceipt]=useState('');
  const [returnBatch,setReturnBatch]=useState('');
  const [returnQty,setReturnQty]=useState('1');
  const [invoiceDraft,setInvoiceDraft]=useState<Record<string,{quantity:string;unitPrice:string;total:string}>>({});
  const [pending,setPending]=useState<Pending|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const [reconciled,setReconciled]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [result,setResult]=useState('');
  const guard=useRef(false);
  const loadedPoRef=useRef<string|null>(null);
  const poParam=params.get('po');
  const refreshOrders=async()=>{
    setListLoading(true);setListError('');
    try{setOrders(await purchasingApi.listOrders());}catch{setListError('Không thể tải danh sách đơn mua. Vui lòng thử lại.');}finally{setListLoading(false);}
  };
  useEffect(()=>{let active=true;void Promise.resolve().then(()=>{if(active)return refreshOrders();});return()=>{active=false;};},[isAdmin,isStaff]);
  useEffect(()=>{onLockChange?.(busy||!!pending);},[busy,pending,onLockChange]);
  useEffect(()=>{
    let alive=true;
    ingredientsApi.getIngredients().then(v=>{if(alive)setIngredients(v.filter(i=>i.isActive));}).catch(()=>{});
    return()=>{alive=false;};
  },[]);
  const loadOrder=async(id=orderId)=>{
    if((!isAdmin&&!isStaff)||!id.trim())return;
    setBusy(true);
    try{
      const data=await (isAdmin ? purchasingApi.getOrder(id.trim()) : purchasingApi.getReceiptContext(id.trim()));
      const loadedId='id' in data ? data.id : data.orderId;
      if('id' in data){setOrder(data);setStaffOrder(null);}
      else{setOrder(null);setStaffOrder(data);}
      loadedPoRef.current=loadedId;
      setOrderId(loadedId);
      setParams(old=>{const next=new URLSearchParams(old);next.set('po',loadedId);return next;},{replace:true});setError('');
      if(pending&&uncertain){
        const requestId=(pending.body as {requestId?:string}).requestId;
        const proven=!!requestId && ('id' in data
          ? data.events.some(x=>(x as typeof x&{requestId?:string}).requestId===requestId) ||
            data.discrepancies.some(x=>(x as typeof x&{requestId?:string}).requestId===requestId) ||
            data.supplierReturns.some(x=>(x as typeof x&{requestId?:string}).requestId===requestId) ||
            data.invoices.some(x=>(x as typeof x&{requestId?:string}).requestId===requestId) ||
            data.receipts.some(x=>(x as typeof x&{idempotencyKey?:string}).idempotencyKey===requestId)
          : (data.receiptRequestIds??[]).includes(requestId) ||
            (data.discrepancyRequestIds??[]).includes(requestId));
        if(proven){setPending(null);setUncertain(false);setResult('Đã tìm thấy chứng cứ yêu cầu trước trong chứng từ máy chủ.');}
        else {
          const hasProof='id' in data || (Array.isArray(data.receiptRequestIds)&&Array.isArray(data.discrepancyRequestIds));
          setReconciled(hasProof);
          setError(hasProof?'Chưa tìm được bằng chứng của mã yêu cầu trong chứng từ. Không được tạo mã mới; chỉ thử lại đúng payload cũ sau khi kiểm tra.':'Thiếu chứng cứ requestId để xác định kết quả. Không tự thử lại; cần ADMIN đối soát trước.');
        }
      }else{setReceiptDraft({});setInvoiceDraft({});setReason('');setEvidence('');setPending(null);setUncertain(false);}
      setConfirmed(false);
    }catch(e){setError(explanation(e));}finally{setBusy(false);}
  };
  const loadOrderRef=useRef(loadOrder);
  useEffect(()=>{loadOrderRef.current=loadOrder;});
  useEffect(()=>{if(!poParam||loadedPoRef.current===poParam)return;let active=true;void Promise.resolve().then(()=>{if(active)return loadOrderRef.current(poParam);});return()=>{active=false;};},[poParam]);
  async function execute(p:Pending){
    if(guard.current)return;
    guard.current=true;setBusy(true);setPending(p);setReconciled(false);setError('');setResult('');
    try{
      const response=await p.run() as Record<string,unknown>;
      const nextOrder=(response.order??((response.items&&response.events)?response:null)) as PurchasingOrder|null;
      if(nextOrder?.id && isAdmin){loadedPoRef.current=nextOrder.id;setOrder(nextOrder);setOrderId(nextOrder.id);setParams(old=>{const next=new URLSearchParams(old);next.set('po',nextOrder.id);return next;},{replace:true});}
      else if(p.orderId && isAdmin){try{setOrder(await purchasingApi.getOrder(p.orderId));}catch{/* Keep confirmed outcome */}}
      else if(p.orderId && isStaff){try{setStaffOrder(await purchasingApi.getReceiptContext(p.orderId));}catch{setError('Đã ghi nhận kết quả; cần tải lại chứng từ để đối chiếu.');}}
      const extra=response.reconciliation as {status?:string}|undefined;
      if(extra?.status==='DISPUTED')setResult('Đã đối soát hóa đơn. Có chênh lệch cần xử lý. Không phê duyệt thanh toán.');
      else if(response.discrepancy)setResult('Đã ghi nhận sai lệch giao hàng (HELD). Hàng chưa được tự động nhập kho.');
      else if(response.supplierReturn)setResult('Đã ghi nhận trả hàng. Công nợ nhà cung cấp: UNSETTLED, chưa có xác nhận hoàn tiền.');
      else if(response.externalDelivery)setResult('Đã ghi nhận thao tác gửi thử nghiệm; chưa xác minh nhà cung cấp đã nhận đơn.');
      else if(response.externalConfirmation)setResult('Đã ghi nhận xác nhận do ADMIN cung cấp; chưa xác minh độc lập từ nhà cung cấp.');
      else if(response.remainingCancellation)setResult('Yêu cầu hủy được lưu nhưng đang BLOCKED_POLICY, chưa kết thúc nghĩa vụ mua hàng.');
      else if(p.label==='Nhập hàng'){setReceiptDraft({});setReceiptNote('');setInvoiceNo('');setResult((response.replayed?'Phiếu đã được ghi nhận, không nhập trùng.':nextOrder?.status==='PARTIALLY_RECEIVED'?'Đã nhận một phần hàng. Đơn vẫn còn số lượng chưa nhận.':'Đã ghi nhận phiếu nhập hàng.')+(response.isStockSafe===false?' Tồn khả dụng còn thấp hoặc cần đối soát.':''));}
      else if(p.label==='Tạo PO')setResult('Đã tạo đơn đặt hàng từ yêu cầu được duyệt.');
      else if(p.label==='Đối soát hóa đơn')setResult('Đã đối soát hóa đơn. Chưa cấp quyền thanh toán.');
      else setResult(`Đã ghi nhận: ${p.label}.`);
      toast.success('Máy chủ đã xác nhận thao tác mua hàng.');
      void refreshOrders();
      setPending(null);setUncertain(false);setReconciled(false);setConfirmed(false);
    }catch(e){
      const message=explanation(e);setError(message);toast.error(message);
      const code=outcome(e)?.status;
      const retryable=!code || code>=500 || code===408 || (p.label==='Nhập hàng' && code===429);
      setUncertain(retryable);
      if(!retryable)setPending(null);
    }finally{guard.current=false;setBusy(false);}
  }
  const run=(p:Pending)=>{
    if(!confirmed){setError('Bạn phải đánh dấu xác nhận trước khi thực hiện.');return;}
    if(pending){setError('Còn yêu cầu chưa được xác minh kết quả. Tải lại chứng từ trước khi tạo thao tác mới.');return;}
    void execute(p);
  };
  const poAction=(label:string,fn:(id:string,requestId:string)=>Promise<unknown>)=>{
    if(!order)return;
    const id=order.id,requestId=uuid();
    run({label,orderId:id,body:{requestId,reason,evidence},run:()=>fn(id,requestId)});
  };
  const receiptOrder=isAdmin?order:(staffOrder?{
    id:staffOrder.orderId,status:staffOrder.status,
    items:staffOrder.items.map(i=>({
      id:i.purchaseOrderItemId,ingredientId:i.ingredientId,expiryPolicy:i,
      quantityOrdered:i.quantityOrdered,quantityReceived:i.quantityReceived,unit:i.unit,conversionToBase:i.conversionToBase,
    })),
  }:null);
  const staffPackagedBlocked=!isAdmin&&(receiptOrder?.items.some(item=>!item.ingredientId)??false);
  const manual=isAdmin&&order?.status==='CREATED';
  const canConfirmDelivery=manual||(isAdmin&&order?.status==='SMTP_SUBMITTED');
  const canRejectOrder=!!order&&['CREATED','SANDBOX_SENT','DISPATCH_UNKNOWN','SMTP_SUBMITTED','CONFIRMED'].includes(order.status)&&order.items.every(i=>i.quantityReceived===0);
  const canCancelOrder=order?.status==='CREATED';
  const canRequestCancellation=!!order&&['SANDBOX_SENT','DISPATCH_UNKNOWN','SMTP_SUBMITTED','CONFIRMED','PARTIALLY_RECEIVED'].includes(order.status);
  const hasDeliveryAction=canConfirmDelivery||canRejectOrder||canCancelOrder||canRequestCancellation;
  const canReceiveOrder=!!receiptOrder&&!staffPackagedBlocked&&['CONFIRMED','PARTIALLY_RECEIVED'].includes(receiptOrder.status)&&receiptOrder.items.some(i=>i.quantityOrdered>i.quantityReceived);
  const itemName=(item:Pick<PurchasingOrderItem,'ingredientId'|'requestItem'>)=>
    item.requestItem?.ingredient?.name??item.requestItem?.product?.name??item.requestItem?.inventory?.product.name??
    ingredients.find(v=>v.id===item.ingredientId)?.name??item.ingredientId??'Sản phẩm đóng gói';
  const remaining=(item:{quantityOrdered:number;quantityReceived:number})=>item.quantityOrdered-item.quantityReceived;
  const addLine=(id:string)=>setReceiptDraft(old=>({...old,[id]:{
    id,qty:old[id]?.qty??'',batches:[...(old[id]?.batches??[]),{batchCode:'',expirationDate:'',quantity:''}],
  }}));
  const updateLine=(id:string,index:number,patch:Partial<BatchDraft>)=>setReceiptDraft(old=>{
    const oldLine=old[id];if(!oldLine)return old;
    return {...old,[id]:{...oldLine,batches:oldLine.batches.map((v,i)=>i===index?{...v,...patch}:v)}};
  });
  function submitReceipt(){
    if(!receiptOrder)return;
    if(!canReceiveOrder)return setError('Đơn mua chưa đủ điều kiện nhận hàng.');
    const items:PurchasingReceipt['items']=[];
    for(const [id,line] of Object.entries(receiptDraft)){
      if(!line.qty.trim()&&!line.batches.some(b=>b.quantity.trim()))continue;
      const item=receiptOrder.items.find(i=>i.id===id);
      if(new Set(line.batches.map(b=>b.batchCode.trim())).size!==line.batches.length)
        return setError('Mã lô trùng trên cùng dòng nhận hàng.');
      if(!item||!positiveInt(line.qty)||Number(line.qty)>remaining(item)||

        !line.batches.length||line.batches.some(b=>!b.batchCode.trim()||(!item.ingredientId&&!b.expirationDate)||lotImportExpiryError("expiryPolicy" in item?item.expiryPolicy:item.requestItem?.ingredient??{},b.expirationDate)||!positiveInt(b.quantity))||
        line.batches.reduce((s,b)=>s+Number(b.quantity),0)!==Number(line.qty)){
        setError('Tổng lô phải bằng lượng nhận, là số nguyên dương và không vượt PO còn lại. Kiểm tra mã lô và hạn dùng theo loại hàng.');return;
      }
      items.push({purchaseOrderItemId:id,receivedQuantity:Number(line.qty),
        batches:line.batches.map(b=>({batchCode:b.batchCode.trim(),expirationDate:b.expirationDate?new Date(receiptExpiry(b.expirationDate)).toISOString():undefined,
          quantity:Number(b.quantity)}))});
    }
    if(!items.length){setError('Chọn ít nhất một mặt hàng và lô thực nhận.');return;}
    const id=receiptOrder.id,body:PurchasingReceipt={requestId:uuid(),items,
      ...(invoiceNo.trim()?{supplierInvoiceNo:invoiceNo.trim()}:{}),...(receiptNote.trim()?{note:receiptNote.trim()}: {})};
    run({label:'Nhập hàng',orderId:id,body,run:()=>purchasingApi.receipt(id,body)});
  }
  function submitInvoice(){
    if(!order||!invoiceNo.trim())return setError('Nhập mã hóa đơn.');
    const items:PurchasingInvoice['items']=[];
    for(const item of order.items){
      const d=invoiceDraft[item.id]??{quantity:String(item.quantityReceived),unitPrice:String(item.unitPrice),total:String(item.quantityReceived*Number(item.unitPrice))};
      if(!positiveInt(d.quantity)||![d.unitPrice,d.total].every(v=>v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=0)){
        setError('Số lượng hóa đơn phải nguyên dương; đơn giá và thành tiền không âm.');return;
      }
      items.push({purchaseOrderItemId:item.id,...(item.ingredientId?{ingredientId:item.ingredientId}:{}),quantity:Number(d.quantity),
        unit:item.unit,unitPrice:Number(d.unitPrice),total:Number(d.total)});
    }
    const id=order.id,body:PurchasingInvoice={requestId:uuid(),invoiceNumber:invoiceNo.trim(),currency:order.currency,items};
    run({label:'Đối soát hóa đơn',orderId:id,body,run:()=>purchasingApi.invoice(id,body)});
  }
  return <div className="purchasing-workspace">
    <header className="pur-header"><div><h1>{view==='orders'?'Đơn mua hàng':'Đối soát mua hàng'}</h1><p>{view==='orders'?'Theo dõi đơn đã lập, xác nhận và nhận hàng theo lô.':'Kiểm tra thực nhận, sai lệch, trả hàng và hóa đơn.'}</p></div><button disabled={busy||!!pending||listLoading} onClick={()=>void refreshOrders()}>Tải lại danh sách</button></header>
    <section className="pur-panel"><h2>Danh sách đơn mua</h2>
      {listError?<p role="alert">{listError}</p>:listLoading?<p role="status">Đang tải đơn mua...</p>:orders.length===0?<p>Chưa có đơn mua hàng.</p>:<div className="pur-scroll"><table><thead><tr><th>Mã đơn</th>{isAdmin&&<th>Nhà cung cấp</th>}<th>Ngày lập</th><th>Trạng thái</th>{isAdmin&&view==='reconciliation'&&<><th>Phiếu nhận</th><th>Sai lệch đã ghi</th><th>Hóa đơn gần nhất</th></>}<th>Thao tác</th></tr></thead><tbody>{orders.map(row=><tr key={row.id}><td>{row.code}</td>{isAdmin&&<td>{row.supplierName}</td>}<td>{new Date(row.createdAt).toLocaleDateString('vi-VN')}</td><td>{status(row.status)}</td>{isAdmin&&view==='reconciliation'&&<><td>{row._count?.receipts??0}</td><td>{row._count?.discrepancies??0}</td><td>{row.invoices?.[0]?status(row.invoices[0].status):'Chưa đối soát'}</td></>}<td><button disabled={busy||!!pending} onClick={()=>void loadOrder(row.id)}>{order?.id===row.id||staffOrder?.orderId===row.id?'Đang xem':'Xem chi tiết'}</button></td></tr>)}</tbody></table></div>}
    </section>
    {error&&<p role="alert" className="pur-warning">{error}</p>}{result&&<p role="status" className="pur-success">{result}</p>}
    {pending&&<section className="pur-warning"><strong>{uncertain?'Kết quả chưa rõ':'Yêu cầu đang xử lý'}</strong><p>{pending.label}: giữ nguyên requestId và payload. Không tự động thử lại.</p><p>Tải lại PO để kiểm tra trạng thái và sự kiện trước khi quyết định. Không dùng mã mới cho cùng hành động.</p>
      {(isAdmin||isStaff)&&pending.orderId&&<button disabled={busy} onClick={()=>void loadOrder(pending.orderId)}>Tải chứng từ để đối chiếu (không gửi lại)</button>}
      {uncertain&&reconciled&&<button disabled={busy||!confirmed} onClick={()=>void execute(pending)}>Xác nhận thử lại cùng requestId / payload</button>}
      {uncertain&&!pending.orderId&&<button disabled={busy||!confirmed} onClick={()=>{
        if(window.confirm('Không có API truy vấn danh sách PO để chứng minh yêu cầu cũ. Chỉ thử lại chính xác cùng requestId và nội dung ban đầu?'))void execute(pending);
      }}>Thử lại an toàn cùng mã yêu cầu cũ</button>}
      {!uncertain&&<button disabled={busy} onClick={()=>setPending(null)}>Đóng cảnh báo</button>}
    </section>}
    {(isStaff||isAdmin)&&receiptOrder&&(!!pending||view==='reconciliation'||(tab==='po'?hasDeliveryAction:canReceiveOrder))&&<label className="pur-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/> Tôi đã kiểm tra thông tin đơn mua trước khi thực hiện.</label>}
    <div>
      {receiptOrder&&<section className="pur-panel"><h2>Chi tiết đơn mua đã chọn</h2>
        <button disabled={busy} onClick={()=>void loadOrder()}>Tải lại chi tiết</button>
        {isStaff&&<p className="pur-warning">STAFF chỉ được xem thông tin phục vụ kiểm nhận. Giá mua, hóa đơn, dữ liệu nhà cung cấp và lịch sử điều phối không được cung cấp.</p>}
        {isAdmin&&order&&<div className="pur-summary"><strong>{order.code}</strong><span>{status(order.status)}</span><p>{order.supplierName} · {order.currency} · {order.recipientEmail||'Không có email'}</p><p><Link to={'/admin/purchase-requests/'+encodeURIComponent(order.purchaseRequestId)}>Xem yêu cầu mua hàng gốc</Link></p>
          <div className="pur-scroll"><table><thead><tr><th>Mặt hàng</th><th>Đặt</th><th>Đã nhận</th><th>Còn lại</th><th>Quy cách</th><th>Đơn giá</th></tr></thead><tbody>
            {order.items.map(i=><tr key={i.id}><td>{itemName(i)}</td><td>{i.quantityOrdered} {i.unit}</td><td>{i.quantityReceived}</td><td>{remaining(i)}</td><td>1 {i.unit} = {i.conversionToBase} {i.requestItem?.ingredient?.baseUnit??i.requestItem?.inventory?.unit??''}</td><td>{Number(i.unitPrice).toLocaleString('vi-VN')} đ</td></tr>)}
          </tbody></table></div>
        </div>}
        {isStaff&&staffOrder&&<div className="pur-summary"><strong>Mã PO: {staffOrder.orderId}</strong><span>{status(staffOrder.status)}</span><div className="pur-scroll"><table><thead><tr><th>Nguyên liệu</th><th>Đặt</th><th>Đã nhận</th><th>Còn lại</th><th>Đơn vị</th></tr></thead><tbody>{staffOrder.items.map(i=><tr key={i.purchaseOrderItemId}><td>{ingredients.find(v=>v.id===i.ingredientId)?.name||i.ingredientId}</td><td>{i.quantityOrdered}</td><td>{i.quantityReceived}</td><td>{i.remainingQuantity}</td><td>{i.unit}</td></tr>)}</tbody></table></div></div>}
      </section>}
    </div>
    {receiptOrder&&<section className="pur-panel">
      <nav className="pur-tabs" aria-label="Nghiệp vụ đơn mua">{(['po','receipt','discrepancy','return','invoice'] as const).filter(t=>view==='orders'?t==='po'&&isAdmin||t==='receipt':t==='discrepancy'||isAdmin&&(t==='return'||t==='invoice')).map(t=>
        <button key={t} className={tab===t?'active':''} onClick={()=>{setTab(t);if(!pending){setConfirmed(false);setReason('');setEvidence('');}}}>{({po:'Đặt hàng & giao hàng',receipt:'Nhận hàng & nhập kho',discrepancy:'Sai lệch',return:'Trả hàng',invoice:'Hóa đơn'})[t]}</button>)}</nav>
      {tab==='po'&&isAdmin&&order&&<div className="pur-form"><h2>Tiến độ đặt hàng và giao hàng</h2>
        <PurchaseProgress order={order}/>
        {order.status==='CREATED'&&<p className="pur-warning">Đơn mua mới được lập, chưa gửi đặt hàng. <Link to={'/admin/purchase-requests/'+encodeURIComponent(order.purchaseRequestId)} className="underline font-semibold">Xem và gửi email đặt hàng</Link> hoặc nhập thủ công nếu đã đặt bên ngoài.</p>}
        {['SANDBOX_SENT','DISPATCH_UNKNOWN'].includes(order.status)&&<p className="pur-warning">Chưa có kết quả gửi email thật được xác nhận. Kiểm tra trạng thái email tại đơn mua; không gửi lại hoặc xác nhận giao hàng khi chưa rõ kết quả.</p>}
        {order.status==='SMTP_SUBMITTED'&&<p>Máy chủ gửi thư đã tiếp nhận email. Chỉ xác nhận giao hàng sau khi nhà cung cấp phản hồi đồng ý cung ứng.</p>}
        {['RECEIVED','COMPLETED'].includes(order.status)&&<p className="pur-success">Đã nhận đủ hàng theo đơn mua. Xem lịch sử nhập kho và đối soát hóa đơn nếu cần. Không cần xác nhận giao hàng lại.</p>}
        {['CONFIRMED','PARTIALLY_RECEIVED'].includes(order.status)&&<p className="pur-success">Đã xác nhận nhà cung cấp đồng ý giao hàng. Chuyển sang Nhận hàng &amp; nhập kho để ghi nhận lượng thực nhận.</p>}
        {['CANCELLED','REJECTED','CANCELLATION_PENDING'].includes(order.status)&&<p className="pur-warning">{status(order.status)}. Xem lịch sử để biết lý do.</p>}
        {hasDeliveryAction&&<div className="pur-form">
          <p>Ghi lại lý do xử lý và thông tin phản hồi thực tế của nhà cung cấp để đối chiếu khi cần. Xác nhận giao hàng không làm tăng tồn kho.</p>
          <label>Ghi chú xử lý<input value={reason} maxLength={1000} disabled={busy||!!pending} placeholder="Ví dụ: Nhà cung cấp đồng ý giao đủ hàng" onChange={e=>setReason(e.target.value)}/></label>
          {(canConfirmDelivery||canRejectOrder||canRequestCancellation)&&<label>Phản hồi hoặc tài liệu của nhà cung cấp
            <input value={evidence} maxLength={1000} disabled={busy||!!pending} placeholder="Ví dụ: email phản hồi, tin nhắn xác nhận, số chứng từ" onChange={e=>setEvidence(e.target.value)}/>
            <small>Nhập thủ công chỉ cần ghi chú. Phản hồi bắt buộc khi xác nhận qua email hoặc từ chối giao hàng, có thể bổ sung khi đề nghị hủy. Không phải tải tệp hay nhập mã kỹ thuật.</small>
          </label>}
          <div className="pur-actions">
            {canConfirmDelivery&&<button disabled={!reason.trim()||(!manual&&!evidence.trim())||busy||!!pending} onClick={()=>poAction(manual?'Xác nhận đặt hàng thủ công':'Xác nhận giao hàng',(id,requestId)=>purchasingApi.decision(id,'confirm',{requestId,reason:reason.trim(),evidenceReference:manual?reason.trim():evidence.trim()}))}>{manual?'Nhập thủ công':'Xác nhận nhà cung cấp đồng ý giao hàng'}</button>}
            {canRejectOrder&&<button disabled={!reason.trim()||!evidence.trim()||busy||!!pending} onClick={()=>poAction('Từ chối đơn mua',(id,requestId)=>purchasingApi.decision(id,'reject',{requestId,reason:reason.trim(),evidenceReference:evidence.trim()}))}>Ghi nhận từ chối đơn mua</button>}
            {canCancelOrder&&<button disabled={!reason.trim()||busy||!!pending} onClick={()=>poAction('Hủy đơn mua mới',(id,requestId)=>purchasingApi.cancellation(id,'cancel',{requestId,reason:reason.trim()}))}>Hủy đơn chưa gửi</button>}
            {canRequestCancellation&&<button disabled={!reason.trim()||busy||!!pending} onClick={()=>poAction('Đề nghị hủy phần đơn còn lại',(id,requestId)=>purchasingApi.cancellation(id,'request-cancel',{requestId,reason:reason.trim(),...(evidence.trim()?{supplierEvidenceReference:evidence.trim()}: {})}))}>Đề nghị hủy phần đơn còn lại</button>}
          </div>
        </div>}
      </div>}
      {tab==='receipt'&&<div className="pur-form"><h2>Nhận hàng theo lô</h2><p>Chỉ nhập kho hàng thực nhận đạt yêu cầu. Có thể nhận từng đợt, không nhập quá số lượng còn lại của đơn mua.</p>
        {staffPackagedBlocked&&<p className="pur-warning">Liên hệ quản lý để nhận hàng theo đơn mua sản phẩm đóng gói.</p>}
        {!canReceiveOrder&&!staffPackagedBlocked&&<p className={['RECEIVED','COMPLETED'].includes(receiptOrder.status)?'pur-success':'pur-warning'}>{['RECEIVED','COMPLETED'].includes(receiptOrder.status)?'Đã nhận đủ hàng. Không cần lập thêm phiếu nhập.':'Đơn mua chưa đủ điều kiện nhận thêm hàng. Xem trạng thái đặt hàng và giao hàng.'}</p>}
        {canReceiveOrder&&<fieldset disabled={busy||!!pending} className="space-y-4">{receiptOrder.items.filter(i=>remaining(i)>0).map(i=><fieldset key={i.id}><legend>{itemName(i)} · Còn {remaining(i)} {i.unit}</legend>
          <label>Lượng thực nhận<input type="number" step="1" min="1" max={remaining(i)} value={receiptDraft[i.id]?.qty??''} onChange={e=>setReceiptDraft(old=>({...old,[i.id]:{id:i.id,qty:e.target.value,batches:old[i.id]?.batches??[]}}))}/></label>
          <p className="text-sm">Quy đổi {Number(i.conversionToBase).toLocaleString('vi-VN',{maximumFractionDigits:6})} đơn vị cơ sở/{i.unit}
            {isAdmin&&'unitPrice' in i&&'currency' in i&&typeof i.currency==='string'&&<> · Đơn giá PO {Number(i.unitPrice).toLocaleString('vi-VN')} {i.currency}/{i.unit} · Tổng chi phí dự kiến {(Number(receiptDraft[i.id]?.qty||0)*Number(i.unitPrice)).toLocaleString('vi-VN',{maximumFractionDigits:2})} {i.currency}</>}</p>
          {(receiptDraft[i.id]?.batches??[]).map((b,j)=><div className="pur-batch" key={j}><label>Mã lô<input maxLength={100} value={b.batchCode} onChange={e=>updateLine(i.id,j,{batchCode:e.target.value})}/></label><label>Hạn sử dụng<input type="date" min={minReceiptDay()} value={b.expirationDate} onChange={e=>updateLine(i.id,j,{expirationDate:e.target.value})}/>{!pending&&<small role="alert">{lotImportExpiryError("expiryPolicy" in i?i.expiryPolicy:i.requestItem?.ingredient??{},b.expirationDate)}</small>}</label><label>Số lượng ({i.unit})<input type="number" min="1" step="1" value={b.quantity} onChange={e=>updateLine(i.id,j,{quantity:e.target.value})}/></label><button type="button" onClick={()=>setReceiptDraft(old=>({...old,[i.id]:{...old[i.id],batches:old[i.id].batches.filter((_,index)=>index!==j)}}))}>Bỏ lô</button></div>)}
          <button type="button" onClick={()=>addLine(i.id)}>+ Thêm lô</button>
        </fieldset>)}
        <label>Số hóa đơn NCC (nếu có)<input maxLength={1000} value={invoiceNo} onChange={e=>setInvoiceNo(e.target.value)}/></label><label>Ghi chú nhập kho<input maxLength={1000} value={receiptNote} onChange={e=>setReceiptNote(e.target.value)}/></label>
        <div className="pur-actions justify-end">
          <button type="button" onClick={()=>{setReceiptDraft({});setReceiptNote('');setInvoiceNo('');setError('');}}>Hủy</button>
          <button type="button" onClick={submitReceipt}>{busy?'Đang nhập kho…':'Xác nhận nhập kho'}</button>
        </div></fieldset>}
      </div>}
      {tab==='discrepancy'&&<div className="pur-form"><h2>05 · Sai lệch giao hàng</h2><p>Ghi nhận HELD; không tự động cộng hàng từ chối vào tồn khả dụng.</p>
        <label>Mặt hàng PO<select value={discrepancyItem} onChange={e=>setDiscrepancyItem(e.target.value)}><option value="">Chọn dòng PO</option>{receiptOrder.items.map(i=><option key={i.id} value={i.id}>{i.ingredientId} · còn {remaining(i)}</option>)}</select></label>
        <label>Loại sai lệch<select value={category} onChange={e=>{setCategory(e.target.value as typeof category);if(e.target.value!=='OVER_DELIVERY')setAccepted('0');}}><option value="OVER_DELIVERY">Giao vượt</option><option value="WRONG_INGREDIENT">Sai nguyên liệu</option><option value="DAMAGED">Hàng hỏng</option><option value="SHELF_LIFE">Hạn dùng không đạt</option></select></label>
        {category==='WRONG_INGREDIENT'&&<label>Nguyên liệu thực nhận<select value={observedIngredient} onChange={e=>setObservedIngredient(e.target.value)}><option value="">Chọn nguyên liệu sai khác</option>{ingredients.map(i=><option value={i.id} key={i.id}>{i.name}</option>)}</select></label>}
        <label>Lượng quan sát<input type="number" step="1" min="1" value={observed} onChange={e=>setObserved(e.target.value)}/></label>
        {category==='OVER_DELIVERY'&&<label>Lượng chấp nhận (không vượt phần còn lại)<input type="number" min="0" step="1" value={accepted} onChange={e=>setAccepted(e.target.value)}/></label>}
        <p>Lượng giữ/từ chối dự kiến: {Number(observed)-Number(accepted)}. Chỉ ghi nhận chứng cứ, không nhập kho.</p>
        <label>Lý do<input value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={busy||!!pending||!['CONFIRMED','PARTIALLY_RECEIVED'].includes(receiptOrder.status)} onClick={()=>{
          const item=receiptOrder.items.find(x=>x.id===discrepancyItem);
          if(!item||!positiveInt(observed)||!Number.isInteger(Number(accepted))||Number(accepted)<0||
            Number(accepted)>Number(observed)||Number(accepted)>remaining(item)||!reason.trim()||
            (category!=='OVER_DELIVERY'&&Number(accepted)!==0)|| (category==='OVER_DELIVERY'&&Number(observed)<=remaining(item))||
            (category==='WRONG_INGREDIENT'&&(!observedIngredient||observedIngredient===item.ingredientId))){
            setError('Chênh lệch chưa hợp lệ: kiểm tra lượng giữ, phần còn lại và nguyên liệu thực nhận.');return;
          }
          const id=receiptOrder.id,body:PurchasingDiscrepancy={requestId:uuid(),purchaseOrderItemId:discrepancyItem,category,
            observedQuantity:Number(observed),acceptedQuantity:Number(accepted),rejectedQuantity:Number(observed)-Number(accepted),
            reason:reason.trim(),...(category==='WRONG_INGREDIENT'?{observedIngredientId:observedIngredient}:{})};
          run({label:'Ghi nhận sai lệch',orderId:id,body,run:()=>purchasingApi.discrepancy(id,body)});
        }}>Ghi nhận sai lệch (HELD)</button>
      </div>}
      {tab==='return'&&isAdmin&&order&&<div className="pur-form"><h2>06 · Trả nhà cung cấp</h2><p>Chỉ trả lô có chứng từ nhập và tồn vật lý hợp lệ. Backend tạo RETURN_OUT; công nợ vẫn UNSETTLED.</p>
        <label>Phiếu nhận hàng<select value={returnReceipt} onChange={e=>setReturnReceipt(e.target.value)}><option value="">Chọn phiếu nhận</option>{order.receipts.map(r=><option value={r.id} key={r.id}>{r.id} · {new Date(r.receivedAt).toLocaleDateString('vi-VN')}</option>)}</select></label>
        <label>ID lô nguồn (đối chiếu từ lịch sử lô)<input value={returnBatch} onChange={e=>setReturnBatch(e.target.value)}/></label><label>Số lượng trả<input type="number" min="0.001" step="0.001" value={returnQty} onChange={e=>setReturnQty(e.target.value)}/></label>
        <label>Lý do<input value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <button disabled={busy||!!pending} onClick={()=>{
          if(!returnReceipt||!returnBatch.trim()||!reason.trim()||!Number.isFinite(Number(returnQty))||Number(returnQty)<=0||
            Math.abs(Number(returnQty)*1000-Math.round(Number(returnQty)*1000))>.00001){setError('Chọn chứng từ nhận, ID lô, số lượng tối đa 3 số thập phân và lý do.');return;}
          const id=order.id,body={requestId:uuid(),goodsReceiptId:returnReceipt,batchId:returnBatch.trim(),quantity:Number(returnQty),reason:reason.trim()};
          run({label:'Trả NCC',orderId:id,body,run:()=>purchasingApi.supplierReturn(id,body)});
        }}>Ghi nhận trả hàng (UNSETTLED)</button>
      </div>}
      {tab==='invoice'&&isAdmin&&order&&<div className="pur-form"><h2>07 · Đối soát hóa đơn</h2><p>So sánh theo PO và số lượng đã nhận. Đối soát KHÔNG có nghĩa đã thanh toán.</p>
        <label>Số hóa đơn<input value={invoiceNo} onChange={e=>setInvoiceNo(e.target.value)}/></label><p>Tiền tệ: {order.currency}</p>
        {order.items.map(i=>{const d=invoiceDraft[i.id]??{quantity:String(i.quantityReceived),unitPrice:String(i.unitPrice),total:String(i.quantityReceived*Number(i.unitPrice))};
          return <fieldset key={i.id}><legend>{itemName(i)} · PO: {i.quantityOrdered} {i.unit} · Đã nhận: {i.quantityReceived} · Giá PO: {i.unitPrice}</legend>
            <div className="pur-batch">{(['quantity','unitPrice','total'] as const).map(field=><label key={field}>{({quantity:'Lượng hóa đơn',unitPrice:'Đơn giá hóa đơn',total:'Tổng hóa đơn'})[field]}<input type="number" min="0" step={field==='quantity'?'1':'0.01'} value={d[field]} onChange={e=>setInvoiceDraft(old=>({...old,[i.id]:{...d,[field]:e.target.value}}))}/></label>)}</div>
          </fieldset>;})}
        <button disabled={busy||!!pending} onClick={submitInvoice}>Đối soát hóa đơn (không thanh toán)</button>
      </div>}
      {isAdmin&&order&&<PurchaseOrderHistory order={order}/>}
    </section>}
  </div>;
}
