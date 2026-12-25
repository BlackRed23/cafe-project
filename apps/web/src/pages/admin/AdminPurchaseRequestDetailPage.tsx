import { lotImportExpiryError, minReceiptDay, receiptExpiry } from '../../features/inventory/lotFeedback';
import { schedulePageLoad } from "../../utils/schedulePageLoad";
type SuggestedSupplier = { supplierId: string; supplierName?: string; isPreferred?: boolean; leadTimeDays?: number; moq?: number; purchasePrice?: number };

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Ban, CheckCircle, Mail, Sparkles, PackageCheck, X } from "lucide-react";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import { purchasingApi } from "../../api/purchasing.api";
import { agentWorkspaceApi } from "../../api/agentWorkspace.api";
import type { WorkflowRunEvidence } from "../../features/agent/agentWorkspace.types";
import { WorkflowEvidenceDetail } from "../../features/agent/WorkflowEvidenceDetail";
import { suppliersApi } from "../../api/suppliers.api";
import type { PurchaseRequest } from "../../types/purchaseRequest.types";
import type { PurchasingOrder, PurchasingOrderSummary, PurchasingOrderPreview, PurchasingOrderEmailPreview, PurchasingReceipt } from "../../types/purchasing.types";
import { formatDate } from "../../utils/formatDate";
import { Loading } from "../../components/common/Loading";
import { Button } from "../../components/common/Button";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { Modal } from "../../components/common/Modal";
import { getErrorMessage } from "../../api/client";
import { useToast } from "../../contexts/ToastContext";
import { useAuth } from "../../contexts/AuthContext";

const getPrimaryProductName = (pr: PurchaseRequest): string =>
  pr.product?.name || pr.items?.[0]?.productName || "sản phẩm";

const getQuantityDisplay = (pr: PurchaseRequest): string => {
  const suggestedQty = pr.suggestedQuantity ?? pr.suggested_quantity ?? pr.items?.[0]?.quantity ?? 0;
  const purchaseQty = pr.purchaseQuantity ?? pr.items?.[0]?.purchaseQuantity;
  const purchaseUnit = pr.purchaseUnit ?? pr.items?.[0]?.purchaseUnit;
  const convertedQty = pr.convertedQuantity ?? pr.items?.[0]?.convertedQuantity ?? suggestedQty;
  const inventoryUnit =
    pr.inventoryUnit ?? pr.conversionTargetUnit ?? pr.items?.[0]?.inventoryUnit ?? pr.items?.[0]?.conversionTargetUnit;

  if (purchaseQty && purchaseUnit && inventoryUnit) {
    return `${purchaseQty} ${purchaseUnit} = ${convertedQty} ${inventoryUnit}`;
  }

  return `${suggestedQty}${inventoryUnit ? ` ${inventoryUnit}` : ""}`;
};

const getPaymentStatusLabel = (status?: string) => (status === "PAID" ? "Đã thanh toán" : "Chưa thanh toán");
const getPaymentStatusClassName = (status?: string) =>
  status === "PAID"
    ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
    : "border-amber-500/30 bg-amber-500/15 text-amber-300";


function PurchaseSupplierSelection({request,action,onSaved}:{request:PurchaseRequest;action:'assign-supplier'|'select-supplier';onSaved:()=>Promise<void>}) {
  const toast=useToast();
  const [options,setOptions]=useState<Awaited<ReturnType<typeof purchasingApi.eligibleSuppliers>>['eligible']|null>(null);
  const [supplier,setSupplier]=useState('');
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [unknown,setUnknown]=useState(false);
  const [error,setError]=useState('');
  const intent=useRef<Parameters<typeof purchasingApi.supplierAction>[2]|null>(null);
  const lock=useRef(false);
  const check=async()=>{
    setBusy(true);setError('');setOptions(null);setSupplier('');
    try {
      const items=request.items??[];
      if(!items.length||items.some(item=>!item.ingredientId))throw new Error('Không có đủ thông tin nguyên liệu.');
      const ids=[...new Set(items.map(item=>item.ingredientId!))];
      const reports=await Promise.all(ids.map(id=>purchasingApi.eligibleSuppliers(id)));
      setOptions(reports[0].eligible.filter(s=>s.supplierId!==request.supplierId&&reports.every(r=>r.eligible.some(x=>x.supplierId===s.supplierId))));
    }catch{setError('Không kiểm tra được danh sách nhà cung cấp. Vui lòng thử lại.');}finally{setBusy(false);}
  };
  const save=async()=>{
    if(lock.current||!supplier||!reason.trim())return;
    if(!window.confirm(unknown?'Xác minh lại lựa chọn trước đó?':'Xác nhận lưu nhà cung cấp cho yêu cầu này?'))return;
    lock.current=true;setBusy(true);setError('');
    const body=intent.current??{requestId:crypto.randomUUID(),supplierId:supplier,reason:reason.trim()};intent.current=body;
    try{await purchasingApi.supplierAction(request.id,action,body);intent.current=null;setUnknown(false);toast.success('Đã cập nhật nhà cung cấp.');await onSaved();}
    catch(err){const code=(err as {response?:{status?:number}}).response?.status;const ambiguous=!code||code>=500||code===408;setUnknown(ambiguous);if(!ambiguous)intent.current=null;setError(ambiguous?'Chưa xác định kết quả. Vui lòng xác minh lại lựa chọn trước đó.':getErrorMessage(err)||'Không thể cập nhật nhà cung cấp.');}
    finally{lock.current=false;setBusy(false);}
  };
  return <section className="space-y-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 text-sm">
    <h3 className="font-semibold">{action==='assign-supplier'?'Bổ sung nhà cung cấp':'Chọn nhà cung cấp thay thế'}</h3>
    <p>Nguyên liệu cần mua: {request.items?.map(item=>`${item.productName} (${item.quantity} ${item.purchaseUnit??item.inventoryUnit??''})`).join(', ')}.</p>
    <Button disabled={busy||unknown} onClick={()=>void check()}>Kiểm tra nhà cung cấp phù hợp</Button>
    {options!==null&&(options.length===0?<p>Chưa có nhà cung cấp phù hợp. Vui lòng bổ sung thông tin tại danh mục nhà cung cấp.</p>:<div className="grid gap-3">
      <label>Nhà cung cấp<select className="mt-1 block w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] p-2" disabled={busy||unknown} value={supplier} onChange={e=>setSupplier(e.target.value)}><option value="">Chọn nhà cung cấp</option>{options.map(s=><option key={s.supplierId} value={s.supplierId}>{s.supplierName}</option>)}</select></label>
      <label>Lý do lựa chọn<input className="mt-1 block w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] p-2" maxLength={1000} disabled={busy||unknown} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <Button disabled={busy||!supplier||!reason.trim()} onClick={()=>void save()}>{unknown?'Xác minh lại lựa chọn':'Lưu nhà cung cấp'}</Button>
    </div>)}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

export const AdminPurchaseRequestDetailPage: React.FC = () => <LegacyAdminPurchaseRequestDetailPage />;

const LegacyAdminPurchaseRequestDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { isStaff, isAdmin } = useAuth();
  const globalToast = useToast();
  const [pr, setPr] = useState<PurchaseRequest | null>(null);
  const [showAiEvidence, setShowAiEvidence] = useState(false);
  const [aiEvidence, setAiEvidence] = useState<{
    prId: string;
    auditIdsKey: string;
    runsByAuditId: Record<string, WorkflowRunEvidence>;
    error: boolean;
  } | null>(null);
  const agentOrigins = pr?.agentOrigins ?? [];
  const originAuditIdsKey = [...new Set(agentOrigins.map(origin => origin.auditId).filter(Boolean))].sort().join(',');
  const resolvedAiEvidence = !id
    ? null
    : !originAuditIdsKey
      ? { prId: id, auditIdsKey: '', runsByAuditId: {} as Record<string, WorkflowRunEvidence>, error: false }
      : aiEvidence && aiEvidence.prId === id && aiEvidence.auditIdsKey === originAuditIdsKey
        ? aiEvidence
        : null;
  useEffect(() => {
    if (!showAiEvidence || !isAdmin || !id || !originAuditIdsKey) return;
    const auditIds = originAuditIdsKey.split(',');
    let active = true;
    const allowedAuditIds = new Set(auditIds);
    agentWorkspaceApi.workflowRuns(undefined, { auditIds, purchaseRequestId: id }).then(data => {
      if (!active) return;
      const runsByAuditId: Record<string, WorkflowRunEvidence> = {};
      for (const run of data.runs) {
        if (allowedAuditIds.has(run.auditId)) {
          runsByAuditId[run.auditId] = run;
        }
      }
      setAiEvidence({ prId: id, auditIdsKey: originAuditIdsKey, runsByAuditId, error: false });
    }).catch(() => {
      if (active) setAiEvidence({ prId: id, auditIdsKey: originAuditIdsKey, runsByAuditId: {}, error: true });
    });
    return () => { active = false; };
  }, [showAiEvidence, isAdmin, id, originAuditIdsKey]);
  const [isLoading, setIsLoading] = useState(true);
  const [showConfirmApprove, setShowConfirmApprove] = useState(false);
  const [showConfirmReceive, setShowConfirmReceive] = useState(false);
  const [receivedQuantities, setReceivedQuantities] = useState<Record<string, number>>({});
  const [receivedBatches, setReceivedBatches] = useState<Record<string, { id: string; batchCode: string; expirationDate: string; quantity: number }[]>>({});
  const [isReceiving, setIsReceiving] = useState(false);
  const [showConfirmPayment, setShowConfirmPayment] = useState(false);
  const [paymentNote, setPaymentNote] = useState("");
  const [isMarkingPaid, setIsMarkingPaid] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectProposalRef, setRejectProposalRef] = useState<{ proposalId: string; expectedStateVersion: string } | null>(null);
  const [isRejecting, setIsRejecting] = useState(false);
  const [suggestedSuppliers, setSuggestedSuppliers] = useState<SuggestedSupplier[]>([]);
  const [supplierCheck, setSupplierCheck] = useState<"unchecked" | "checking" | "valid" | "invalid">("unchecked");
  const [supplierConfirm, setSupplierConfirm] = useState(false);
  const [poPreview, setPoPreview] = useState<PurchasingOrderPreview | null>(null);
  const [poConfirmOpen, setPoConfirmOpen] = useState(false);
  const [poBusy, setPoBusy] = useState(false);
  const [poUnknown, setPoUnknown] = useState(false);
  const [poError, setPoError] = useState("");
  const [createdPo, setCreatedPo] = useState<Pick<PurchasingOrderSummary, "id" | "code" | "status" | "items"> | null>(null);
  const [latestOrder, setLatestOrder] = useState<PurchasingOrderSummary | null>(null);
  const [ordersChecked, setOrdersChecked] = useState(false);
  const poIntent = useRef<Parameters<typeof purchasingApi.createOrder>[0] | null>(null);
  const poWriteLock = useRef(false);

  const updatePoEmailStatus = useCallback((preview: PurchasingOrderEmailPreview) => {
    setCreatedPo(current => current?.id === preview.orderId && current.status !== preview.status ? { ...current, status: preview.status } : current);
  }, []);

  const fetchPR = useCallback(async () => {
    if (!id) return;

    try {
      setIsLoading(true);
      const data = await purchaseRequestsApi.getPurchaseRequestById(id);
      setPr(data);
      if (isAdmin) {
        setOrdersChecked(false);
        try {
          const orders = await purchasingApi.listOrders();
          const related = orders.filter(order => order.purchaseRequestId === data.id);
          setLatestOrder(related[0] ?? null);
          const activeOrder = related.find(order => !['CANCELLED','REJECTED'].includes(order.status));
          setCreatedPo(activeOrder ?? null);
          setOrdersChecked(true);
        } catch {
          setLatestOrder(null);
          setCreatedPo(null);
        }
      }

      const primaryItemId = data.items?.[0]?.ingredientId || data.items?.[0]?.productId;
      if (!isStaff && data.supplier?.status === 'INACTIVE' && primaryItemId) {
        try {
          const [supplierProducts, activeSuppliers] = await Promise.all([
            suppliersApi.getSupplierProducts(),
            suppliersApi.getSuppliers(),
          ]);
          const altSp = supplierProducts.filter((sp) => (sp.ingredientId === primaryItemId || sp.productId === primaryItemId) && sp.supplierId !== data.supplier?.id);
          const activeAltSp = altSp.filter((sp) => {
            const sup = activeSuppliers.find(s => s.id === sp.supplierId);
            return sup?.status === 'ACTIVE';
          });
          const mappedAlt = activeAltSp.map((sp) => {
            const sup = activeSuppliers.find(s => s.id === sp.supplierId);
            return {
              supplierId: sp.supplierId,
              supplierName: sup?.name,
              isPreferred: sp.isPreferred,
              leadTimeDays: sp.leadTimeDays ?? sp.leadTime,
              moq: sp.minOrderQuantity,
              purchasePrice: sp.price ?? sp.importPrice
            };
          }).sort((a, b) => {
            if (a.isPreferred && !b.isPreferred) return -1;
            if (!a.isPreferred && b.isPreferred) return 1;
            if (a.leadTimeDays !== b.leadTimeDays) return Number(a.leadTimeDays) - Number(b.leadTimeDays);
            return Number(a.purchasePrice) - Number(b.purchasePrice);
          });
          setSuggestedSuppliers(mappedAlt);
        } catch {
          // Ignore error silently
        }
      }
    } catch {
      globalToast.error("Không thể tải chi tiết yêu cầu.");
      setPr(null);
    } finally {
      setIsLoading(false);
    }
  }, [id, globalToast, isStaff, isAdmin]);

  useEffect(() => schedulePageLoad(fetchPR), [fetchPR]);

  const handleApprove = async () => {
    if (!id) return;

    setIsApproving(true);
    globalToast.info("Đang duyệt yêu cầu...");

    try {
      const updated = await purchaseRequestsApi.approvePurchaseRequest(id);
      setPr(updated);
      setSupplierCheck("unchecked");
      setSupplierConfirm(false);
      globalToast.success("Đã duyệt yêu cầu. Tiếp theo: xác nhận nhà cung cấp rồi tạo đơn mua ngay tại trang này.");
    } catch (err) {
      globalToast.error(getErrorMessage(err) || "Không thể duyệt yêu cầu, vui lòng thử lại.");
    } finally {
      setIsApproving(false);
      setShowConfirmApprove(false);
    }
  };

  // Current Backend requires an eligible supplier before PR approval. This
  // confirms that supplier; it does not silently reassign one after approval.
  const checkApprovedSupplier = async () => {
    if (!isAdmin || !pr || pr.status !== "APPROVED") return;
    setSupplierCheck("checking");
    setSupplierConfirm(false);
    setPoPreview(null);
    setPoError("");
    try {
      const report = await purchasingApi.checkCreateOrder(pr.id);
      setSupplierCheck(report.createPOAllowed ? "valid" : "invalid");
      setPoPreview(report.createPOAllowed ? report : null);
      if (!report.createPOAllowed) setPoError("Chưa nhận được xác nhận điều kiện tạo đơn mua từ hệ thống.");
    } catch (error) {
      setSupplierCheck("invalid");
      const status = (error as { response?: { status?: number } }).response?.status;
      setPoError(status && status >= 400 && status < 500 && status !== 408
        ? getErrorMessage(error)
        : "Không thể kiểm tra điều kiện tạo đơn mua do lỗi kết nối hoặc hệ thống. Chưa tạo đơn mua.");
    }
  };

  const createPurchaseOrder = async () => {
    if (!id || !pr || !isAdmin || pr.status !== "APPROVED" ||
        supplierCheck !== "valid" || !supplierConfirm || !poPreview || createdPo || poWriteLock.current) return;
    if (poUnknown && !window.confirm(
      "Kết quả trước chưa xác định. Chỉ kiểm tra lại bằng đúng mã yêu cầu cũ, không tạo mã mới. Tiếp tục?"
    )) return;
    poWriteLock.current = true;
    setPoBusy(true);
    setPoError("");
    const body = poIntent.current ?? {
      requestId: crypto.randomUUID(), purchaseRequestId: id, currency: "VND" as const, previewHash: poPreview.previewHash
    };
    poIntent.current = body;
    try {
      const current = await purchaseRequestsApi.getPurchaseRequestById(id);
      if (current.status !== "APPROVED" ||
          (current.supplierId ?? current.supplier?.id) !== (pr.supplierId ?? pr.supplier?.id)) {
        setPr(current);
        setSupplierCheck("unchecked");
        setSupplierConfirm(false);
        setPoPreview(null);
        setPoUnknown(false);
        poIntent.current = null;
        setPoError("Yêu cầu hoặc nhà cung cấp đã thay đổi. Kiểm tra lại trước khi lập đơn mua.");
        return;
      }
      const response = await purchasingApi.createOrder(body);
      setCreatedPo(response.order);
      setPoUnknown(false);
      poIntent.current = null;
      setPoConfirmOpen(false);
      globalToast.success("Đã tạo đơn mua từ yêu cầu đã duyệt. Chưa đặt hàng hoặc nhập kho.");
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      const ambiguous = !status || status === 408 || status >= 500;
      setPoUnknown(ambiguous);
      if (!ambiguous) poIntent.current = null;
      setPoError(ambiguous
        ? "Chưa xác minh được kết quả tạo đơn mua. Không tạo mã mới; hãy đối soát chứng từ, hoặc xác minh lại với cùng mã yêu cầu."
        : getErrorMessage(error));
      if (!ambiguous) {
        setSupplierCheck("invalid");
        setSupplierConfirm(false);
        setPoPreview(null);
      }
      setPoConfirmOpen(false);
    } finally {
      setPoBusy(false);
      poWriteLock.current = false;
    }
  };
  const directReceipt = useRef<Parameters<typeof purchaseRequestsApi.receivePurchaseRequest>[1] | null>(null);
  const [retryReceipt, setRetryReceipt] = useState(false);
  const [directNote, setDirectNote] = useState("");
  const [receiptPrices, setReceiptPrices] = useState<Record<string, string>>({});
  const openReceiveModal = () => {
    if (directReceipt.current) return;
    setReceiptPrices({});
    setDirectNote("");
    const initQty: Record<string, number> = {};
    const initBatches: Record<string, { id: string; batchCode: string; expirationDate: string; quantity: number }[]> = {};
    pr?.items?.forEach(item => {
      const remaining = (item.quantity || 0) - (item.quantityReceived || 0);
      const qty = remaining > 0 ? remaining : 0;
      initQty[item.id] = qty;
      initBatches[item.id] = [{ id: Math.random().toString(), batchCode: "", expirationDate: "", quantity: qty }];
    });
    setReceivedQuantities(initQty);
    setReceivedBatches(initBatches);
    setShowConfirmReceive(true);
  };

  const handleReceive = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();

    if (!directReceipt.current) for (const item of pr?.items || []) {
       if (receivedQuantities[item.id] > 0) {
          if (!(Number(receiptPrices[item.id]) > 0) || !Number.isFinite(Number(receiptPrices[item.id]))) {
            globalToast.error("Nhập đơn giá thực nhận hợp lệ."); return;
          }
          const itemBatches = receivedBatches[item.id] || [];
          const totalBatchQty = itemBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);
          if (totalBatchQty !== receivedQuantities[item.id]) {
             globalToast.error(`Tổng số lượng các lô của sản phẩm "${item.productName}" phải bằng đúng số lượng nhận (${receivedQuantities[item.id]}).`);
             return;
          }
          for (const b of itemBatches) {
             if ((!item.ingredientId && !b.expirationDate) || lotImportExpiryError(item, b.expirationDate)) {
                 globalToast.error(`Kiểm tra phân loại và hạn sử dụng của "${item.productName}".`);
                 return;
             }
             if (b.quantity <= 0) {
                 globalToast.error(`Số lượng mỗi lô phải lớn hơn 0.`);
                 return;
             }
          }
       }
    }

    setIsReceiving(true);
    try {
      const items = pr?.items?.filter(item => receivedQuantities[item.id] > 0).map((item) => ({
        purchaseRequestItemId: item.id,
        receivedQuantity: receivedQuantities[item.id] || 0,
        unitPrice: Number(receiptPrices[item.id]),
        batches: (receivedBatches[item.id] || []).map((b) => ({
            batchCode: b.batchCode.trim() || undefined,
            expirationDate: b.expirationDate ? new Date(receiptExpiry(b.expirationDate)).toISOString() : undefined,
            quantity: b.quantity
        }))
      })) || [];

      if (items.length === 0) {
        globalToast.error("Chưa có sản phẩm nào được nhập số lượng.");
        setIsReceiving(false);
        return;
      }

      directReceipt.current ??= { idempotencyKey: crypto.randomUUID(), note: directNote.trim() || undefined, items };
      const res = await purchaseRequestsApi.receivePurchaseRequest(id!, directReceipt.current);
      directReceipt.current = null;
      setRetryReceipt(false);
      const productName = pr ? getPrimaryProductName(pr) : "Sản phẩm";
      globalToast.success(["RECEIVED", "COMPLETED"].includes(res.purchaseRequest.status)
        ? "Đã nhận đủ hàng và cập nhật tồn kho." : "Đã nhận một phần và cập nhật tồn kho.");

      if (!res.isStockSafe) {
         globalToast.warning("Tồn kho vẫn thấp", `Sản phẩm ${productName} vẫn dưới ngưỡng an toàn.`, `/admin/purchase-requests/${id}`);
      }

      fetchPR();
      setShowConfirmReceive(false);
    } catch (err) {
      const status = (err as { response?: { status?: number } }).response?.status;
      if (status && status < 500 && status !== 408 && status !== 429) directReceipt.current = null;
      setRetryReceipt(!!directReceipt.current);
      globalToast.error(getErrorMessage(err) || "Không thể nhận hàng.");
    } finally {
      setIsReceiving(false);
    }
  };

  const handleMarkPaid = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!id) return;

    setIsMarkingPaid(true);
    try {
      const updated = await purchaseRequestsApi.markPurchaseRequestPaid(id, {
        paymentNote: paymentNote.trim() || undefined
      });
      setPr(updated);
      setPaymentNote("");
      setShowConfirmPayment(false);
      globalToast.success("Đã ghi nhận thanh toán nhà cung cấp.");
    } catch (err) {
      globalToast.error(getErrorMessage(err) || "Không thể ghi nhận thanh toán nhà cung cấp.");
    } finally {
      setIsMarkingPaid(false);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !rejectReason.trim()) return;

    setIsRejecting(true);

    try {
      const updated = await purchaseRequestsApi.rejectPurchaseRequest(id, {
        reason: rejectReason.trim(),
        ...(rejectProposalRef ? {
          proposalId: rejectProposalRef.proposalId,
          expectedStateVersion: rejectProposalRef.expectedStateVersion
        } : {})
      });
      setPr(updated);
      setShowRejectModal(false);
      setRejectReason("");
      setRejectProposalRef(null);
      window.dispatchEvent(new CustomEvent("admin:notifications-refresh"));
      globalToast.success(rejectProposalRef
        ? "Đã xác nhận hủy yêu cầu theo đề xuất đối soát AI Agent."
        : isPending ? "Từ chối yêu cầu thành công." : "Huỷ yêu cầu thành công.");
    } catch (err) {
      const code = (err as { response?: { data?: { code?: string } } })?.response?.data?.code;
      if (code === "PR_RECONCILIATION_STALE") {
        setShowRejectModal(false);
        setRejectProposalRef(null);
        void fetchPR();
      }
      globalToast.error(getErrorMessage(err) || (isPending ? "Không thể từ chối yêu cầu, vui lòng thử lại." : "Không thể huỷ yêu cầu, vui lòng thử lại."));
    } finally {
      setIsRejecting(false);
    }
  };

  if (isLoading) return <Loading message="Đang tải chi tiết yêu cầu..." />;

  if (!pr) {
    return (
      <div className="mx-auto my-12 max-w-xl rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-8 text-center">
        
        <p className="font-semibold text-[var(--admin-ink)]">Yêu cầu không tồn tại.</p>
        <Link to="/admin/purchase-requests" className="mt-4 inline-block">
          <Button variant="outline">Quay lại danh sách</Button>
        </Link>
      </div>
    );
  }

  const isPending = pr.status === "PENDING";
  const isApproved = pr.status === "APPROVED";
  // Historical PRs may have been sent before the PO workflow was introduced.
  const isSent = pr.status === "SENT" || Boolean(pr.emailSentAt || pr.sentAt) ||
    pr.emailStatus === "SENT" || pr.emailStatus === "Đã gửi";
  const historicalEmailBody = (pr.emailContent ?? pr.email_content)?.trim();
  const hasEmailHistory = isSent || Boolean(historicalEmailBody || pr.lastEmailError || pr.retryCount);
  const createdDate = pr.createdAt || pr.created_at || "";
  const aiReasonText = pr.agentExplanation || pr.displayReasoning || pr.aiReason || pr.ai_reason || pr.reason || "AI Agent đề xuất nhập hàng dựa trên hao hụt kho.";
  const suggestedQty = pr.suggestedQuantity ?? pr.suggested_quantity ?? 0;
  const invUnit = pr.inventoryUnit ?? pr.conversionTargetUnit;
  const hasPurchaseConversion = Boolean(pr.purchaseQuantity && pr.purchaseUnit && invUnit);
  const paymentStatus = pr.paymentStatus ?? "UNPAID";
  const isReceivedForPayment = pr.status === "RECEIVED" || pr.status === "COMPLETED";
  const canMarkPaid = !isStaff && isReceivedForPayment && paymentStatus === "UNPAID";

  const isPendingDelete = pr.items?.some(item => !!item.productPendingDelete);

  const isReceiveFormValid = pr.items?.some(item => receivedQuantities[item.id] > 0) &&
    pr.items.every(item => {
      const qty = receivedQuantities[item.id] ?? 0;
      if (qty === 0) return true;
      const rows = receivedBatches[item.id] ?? [];
      const codes = rows.map(row => row.batchCode.trim()).filter(Boolean);
      return Number.isSafeInteger(qty) && qty > 0 && qty <= item.quantity - (item.quantityReceived ?? 0) &&
        Number(receiptPrices[item.id]) > 0 && Number.isFinite(Number(receiptPrices[item.id])) &&
        new Set(codes).size === codes.length &&
        rows.every(row => (item.ingredientId || row.expirationDate) && !lotImportExpiryError(item, row.expirationDate) &&
          Number.isSafeInteger(row.quantity) && row.quantity > 0) &&
        rows.reduce((sum, row) => sum + row.quantity, 0) === qty;
    });

  return (
    <div className="flex flex-col gap-6">
      

      <Link
        to="/admin/purchase-requests"
        className="inline-flex items-center gap-1.5 text-sm text-[var(--admin-muted)] hover:text-[var(--admin-ink)]"
      >
        <ArrowLeft size={16} /> Quay lại danh sách yêu cầu
      </Link>

      <div className="flex flex-col gap-6 rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--admin-line)] pb-4">
          <div>
            <h3 className="text-lg font-black text-[var(--admin-ink)]">Yêu cầu nhập hàng #{pr.id.slice(-8).toUpperCase()}</h3>
            <span className="mt-1 block text-xs text-[var(--admin-muted)]">
              Ngày đề xuất: {createdDate ? formatDate(createdDate) : ""}
            </span>
            {isAdmin && <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-[var(--admin-muted)]">Người lập phiếu</dt>
              <dd>{pr.aiGenerated ? "AI Agent" : pr.requester?.name || "—"}</dd>
              <dt className="text-[var(--admin-muted)]">Người duyệt</dt>
              <dd>{pr.approver?.name || "—"}</dd>
            </dl>}
          </div>
          <div className="flex items-center gap-3">
            {isPendingDelete && (
              <span className="rounded-full border border-rose-500/30 bg-rose-500/15 px-3 py-1 text-xs font-bold text-rose-300">
                Sản phẩm chờ xoá
              </span>
            )}
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold shadow-sm ${
              pr.status === "COMPLETED" ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30" :
              pr.status === "RECEIVED" ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30" :
              pr.status === "REJECTED" || (pr.status as string) === "CANCELLED" ? "bg-rose-500/15 text-rose-300 border border-rose-500/30" :
              pr.status === "SENT" ? ((pr.items?.[0]?.quantityReceived || 0) > 0 ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30" : "bg-blue-500/15 text-blue-300 border border-blue-500/30") :
              pr.status === "APPROVED" ? "bg-indigo-500/15 text-indigo-300 border border-indigo-500/30" :
              "bg-amber-500/15 text-amber-300 border border-amber-500/30"
            }`}>
              {pr.status === "COMPLETED" ? "Hoàn thành" : 
               pr.status === "RECEIVED" ? "Đã nhận hàng" : 
               pr.status === "MERGED" ? "Đã tổng hợp" :
               pr.status === "REJECTED" || (pr.status as string) === "CANCELLED" ? "Đã huỷ/Từ chối" :
               pr.status === "SENT" ? ((pr.items?.[0]?.quantityReceived || 0) > 0 ? "Đã nhận một phần" : "Đã đặt hàng") :
               pr.status === "APPROVED" ? "Đã duyệt" : 
               "Chờ duyệt"}
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${getPaymentStatusClassName(paymentStatus)}`}>
              {getPaymentStatusLabel(paymentStatus)}
            </span>
            {isAdmin && ordersChecked && !latestOrder && !createdPo && isSent && pr.status !== "RECEIVED" && pr.status !== "COMPLETED" && !isPendingDelete && (
                <Button onClick={openReceiveModal} className="border-none bg-emerald-600 text-white hover:bg-emerald-700">
                  <PackageCheck size={14} className="mr-1.5" /> Đã nhận hàng
                </Button>
            )}
          </div>
        </div>

        {pr.mergedRequestId && <p className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3 text-sm text-[var(--admin-ink)]">PR nguồn đã được tổng hợp. <Link className="underline font-semibold" to={`/admin/purchase-requests/${pr.mergedRequestId}`}>Xem chứng từ tổng hợp</Link></p>}
        {!!pr.sourceRequestIds?.length && <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3 text-sm text-[var(--admin-ink)]"><p className="font-semibold">PR nguồn</p>{pr.sourceRequestIds.map(id => <Link className="block underline" key={id} to={`/admin/purchase-requests/${id}`}>#{id.slice(-8).toUpperCase()}</Link>)}</div>}
        {isPendingDelete && (
          <div className="flex items-start gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm font-medium text-rose-300 w-full mb-4">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="block mb-1 text-base font-bold">Sản phẩm đang chờ xoá</span>
              <span className="block mb-2">Không thể tiếp tục xử lý yêu cầu nhập hàng vì sản phẩm đang chờ xoá. Vui lòng khôi phục sản phẩm hoặc huỷ/từ chối yêu cầu này.</span>
              <Link to="/admin/products" className="underline font-bold hover:text-rose-200">
                Khôi phục sản phẩm hoặc huỷ yêu cầu nhập hàng.
              </Link>
            </div>
          </div>
        )}
      </div>

      {isAdmin && pr.reconciliationProposal && ["PENDING", "APPROVED", "SENT"].includes(pr.status) && (() => {
        const proposal = pr.reconciliationProposal!;
        const unit = proposal.baseUnit ? ` ${proposal.baseUnit}` : "";
        const decisionLabel = proposal.decision === "CANCEL"
          ? "Đề xuất hủy yêu cầu"
          : proposal.decision === "DECREASE"
            ? "Đề xuất giảm lượng nhập"
            : proposal.decision === "INCREASE"
              ? "Đề xuất tăng lượng nhập"
              : proposal.decision === "KEEP"
                ? "Giữ nguyên yêu cầu"
                : "Cần đối soát yêu cầu";
        const badgeCls = proposal.isStale
          ? "border-amber-500/30 bg-amber-500/15 text-amber-300"
          : proposal.decision === "CANCEL"
            ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
            : proposal.decision === "KEEP"
              ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
              : "border-amber-500/30 bg-amber-500/15 text-amber-300";
        const canConfirmCancel = isPending && !proposal.isStale && proposal.decision === "CANCEL" && proposal.canCancelEntirePr && !createdPo;
        return (
          <section aria-label="Kết quả đối soát nhu cầu từ AI Agent" className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-[var(--admin-primary)]" />
                <h3 className="text-base font-semibold text-[var(--admin-ink)]">Đối soát nhu cầu từ AI Agent</h3>
              </div>
              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeCls}`}>
                {proposal.isStale ? "Đề xuất đã lỗi thời" : decisionLabel}
              </span>
            </div>
            {proposal.isStale ? (
              <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
                Đề xuất đối soát trước đó đã lỗi thời do tồn kho, PR hoặc PO vừa thay đổi. Không thể xác nhận theo đề xuất cũ; cần đánh giá lại.
              </p>
            ) : (
              <p className="text-sm text-[var(--admin-ink)] leading-relaxed">{proposal.reason}</p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
              <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                <p className="text-[var(--admin-muted)]">Tồn khả dụng</p>
                <p className="mt-0.5 font-semibold text-[var(--admin-ink)]">{proposal.availableStock}{unit}</p>
              </div>
              <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                <p className="text-[var(--admin-muted)]">Ngưỡng tối thiểu</p>
                <p className="mt-0.5 font-semibold text-[var(--admin-ink)]">{proposal.minThreshold}{unit}</p>
              </div>
              <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                <p className="text-[var(--admin-muted)]">Nhu cầu tính lại</p>
                <p className="mt-0.5 font-semibold text-[var(--admin-ink)]">{proposal.recalculatedDemandBase !== null ? `${proposal.recalculatedDemandBase}${unit}` : "Chưa xác minh"}</p>
              </div>
              <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                <p className="text-[var(--admin-muted)]">SL PR hiện tại</p>
                <p className="mt-0.5 font-semibold text-[var(--admin-ink)]">{proposal.currentPrQuantityBase !== null ? `${proposal.currentPrQuantityBase}${unit}` : "Chưa xác minh"}</p>
              </div>
              <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                <p className="text-[var(--admin-muted)]">SL đề xuất</p>
                <p className="mt-0.5 font-semibold text-[var(--admin-ink)]">{proposal.recommendedQuantityBase !== null ? `${proposal.recommendedQuantityBase}${unit}` : "Cần đối soát"}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--admin-muted)]">
              <span>Đánh giá lúc: {formatDate(proposal.evaluatedAt)}</span>
              {canConfirmCancel && (
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => {
                    setRejectProposalRef({ proposalId: proposal.proposalId, expectedStateVersion: proposal.stateVersion });
                    setRejectReason(`Xác nhận hủy yêu cầu theo đề xuất đối soát AI Agent: tồn khả dụng ${proposal.availableStock}${unit}, ngưỡng ${proposal.minThreshold}${unit}, nhu cầu tính lại bằng 0${unit}.`);
                    setShowRejectModal(true);
                  }}
                >
                  <Ban size={14} className="mr-1.5" /> Xác nhận hủy yêu cầu theo đề xuất
                </Button>
              )}
            </div>
          </section>
        );
      })()}

      {isAdmin && !isPendingDelete && (pr.supplierHoldReason === 'NO_ELIGIBLE_SUPPLIER' && isPending && !pr.supplierId || isApproved && ordersChecked && !createdPo && latestOrder && ['CANCELLED','REJECTED'].includes(latestOrder.status)) && (
        <PurchaseSupplierSelection key={pr.id} request={pr} action={isPending?'assign-supplier':'select-supplier'} onSaved={async()=>{setSupplierCheck('unchecked');setSupplierConfirm(false);await fetchPR();}} />
      )}
      {isAdmin && (isPending || isApproved || createdPo) && (
        <section aria-label="Quy trình duyệt và đặt mua" className="space-y-4 border-y border-[var(--admin-line)] py-5">
          <div>
            <h3 className="text-lg font-semibold text-[var(--admin-ink)]">Duyệt yêu cầu và lập đơn mua</h3>
            <p className="mt-1 text-sm text-[var(--admin-muted)]">
              Duyệt và lập đơn mua chưa phải đặt hàng. Gửi email hoặc chọn Nhập thủ công nếu đã đặt bên ngoài. Xác nhận đặt hàng trước khi nhập kho.
            </p>
          </div>
          {isPending && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[var(--admin-muted)]">
                Kiểm tra số lượng, đơn giá và nhà cung cấp trước khi duyệt yêu cầu.
              </p>
              <button type="button"
                disabled={isPendingDelete || pr.supplier?.status === "INACTIVE" || !pr.supplier || isApproving}
                onClick={() => setShowConfirmApprove(true)}
                className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] disabled:cursor-not-allowed disabled:opacity-50">
                Bước 1 · Duyệt yêu cầu
              </button>
            </div>
          )}
          {isApproved && !createdPo && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">Nhà cung cấp đã chọn cho yêu cầu</p>
                  <p className="mt-1 text-base font-semibold text-[var(--admin-ink)]">{pr.supplier?.name || "Chưa có nhà cung cấp"}</p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--admin-muted)]">
                    Kiểm tra lại nhà cung cấp, mặt hàng và quy cách nhập trước khi lập đơn mua. Không thay đổi nhà cung cấp đã được duyệt.
                  </p>
                </div>
                <button type="button" onClick={() => { void checkApprovedSupplier(); }}
                  disabled={supplierCheck === "checking" || poBusy || poUnknown}
                  className="rounded-md border border-[var(--admin-line)] px-4 py-2 text-sm font-semibold text-[var(--admin-ink)] transition-colors hover:bg-[var(--admin-soft)] disabled:opacity-50">
                  {supplierCheck === "checking" ? "Đang kiểm tra..." : supplierCheck === "valid" ? "Kiểm tra lại" : "Bước 2 · Kiểm tra điều kiện đặt mua"}
                </button>
              </div>
              {supplierCheck === "valid" && poPreview && (
                <div className="space-y-2 rounded-lg border border-[var(--admin-line)] p-3 text-sm">
                  <p className="font-semibold text-[var(--admin-ink)]">Điều kiện đặt mua hợp lệ</p>
                  {poPreview.items.map(item => <div key={item.purchaseRequestItemId} className="border-t border-[var(--admin-line)] pt-2">
                    <p>{item.name} — {item.quantityOrdered} {item.unit}</p>
                    <p className="text-[var(--admin-muted)]">Quy cách: 1 {item.unit} = {item.conversionToBase} {item.baseUnit}. Nhập về kho: {item.baseQuantity} {item.baseUnit}.</p>
                    <p>Đơn giá: {Number(item.unitPrice).toLocaleString("vi-VN")} đ/{item.unit} · Thành tiền: {Number(item.total).toLocaleString("vi-VN")} đ</p>
                  </div>)}
                  <p className="font-semibold">Tổng tiền: {Number(poPreview.total).toLocaleString("vi-VN")} đ</p>
                </div>
              )}
              {supplierCheck === "valid" && poPreview && (
                <label className="flex cursor-pointer items-start gap-3 text-sm text-[var(--admin-ink)]">
                  <input type="checkbox" checked={supplierConfirm} onChange={event => setSupplierConfirm(event.target.checked)}
                    disabled={poBusy || poUnknown} className="mt-1 accent-[var(--admin-primary)]" />
                  Tôi đã đối chiếu nhà cung cấp, mặt hàng và quy cách nhập cho đơn mua này.
                </label>
              )}
              {poError && <p role="alert" className="border-l-2 border-red-500 px-3 py-2 text-sm text-[var(--admin-ink)]">{poError}</p>}
              {poUnknown ? (
                <div className="space-y-2">
                  <p className="text-sm text-[var(--admin-muted)]">
                    Kiểm tra các đơn mua đã có trước khi xác minh lại. Lần xác minh sẽ giữ nguyên mã và nội dung yêu cầu cũ.
                  </p>
                  <button type="button" disabled={poBusy} onClick={() => { void createPurchaseOrder(); }}
                    className="rounded-md border border-[var(--admin-line)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] disabled:opacity-50">
                    Xác minh lại bằng mã yêu cầu cũ
                  </button>
                </div>
              ) : (
                <button type="button"
              disabled={!ordersChecked || supplierCheck !== "valid" || !supplierConfirm || !poPreview || poBusy || isPendingDelete}
                  onClick={() => setPoConfirmOpen(true)}
                  className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] disabled:cursor-not-allowed disabled:opacity-50">
                  Bước 3 · Xem lại và tạo đơn mua
                </button>
              )}
            </div>
          )}
          {createdPo && (
            <div className="space-y-3 border-t border-[var(--admin-line)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-semibold text-[var(--admin-ink)]">
                Đơn mua {createdPo.code}
              </p>
              <Link to={"/admin/purchasing?po=" + encodeURIComponent(createdPo.id)}
                className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]">
                Xem đơn mua
              </Link>
              </div>
              <PurchaseOrderFulfillmentPanel key={createdPo.id} order={createdPo} requestId={pr.id} disabled={!!isPendingDelete} onSaved={fetchPR} />
            </div>
          )}
        </section>
      )}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex flex-col gap-6 rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-6 shadow-sm sm:p-8">
          <div className="grid grid-cols-2 gap-4 text-center sm:grid-cols-3">
          <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">Mặt hàng đề xuất</span>
            <strong className="mt-1 block truncate text-sm text-[var(--admin-ink)]">{getPrimaryProductName(pr)}</strong>
          </div>

          <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4 transition-colors duration-200 hover:border-[var(--admin-accent)] hover:bg-[var(--admin-panel)] motion-reduce:transition-none">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--admin-accent)]">
              Số lượng đề xuất nhập
            </span>
            {hasPurchaseConversion ? (
              <>
                <strong className="mt-0.5 block text-lg font-semibold text-[var(--admin-ink)]">
                  {pr.purchaseQuantity} {pr.purchaseUnit}
                </strong>
                <span className="mt-0.5 block text-xs font-medium text-[var(--admin-muted)]">
                  = {pr.convertedQuantity ?? suggestedQty} {invUnit}
                </span>
              </>
            ) : (
              <strong className="mt-0.5 block text-lg font-semibold text-[var(--admin-ink)]">{getQuantityDisplay(pr)}</strong>
            )}
          </div>

          <div className="col-span-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4 sm:col-span-1">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">Nhà cung cấp đề xuất</span>
            <strong className="mt-1 block truncate text-sm text-[var(--admin-ink)]">{pr.supplier?.name || "Chưa chọn"}</strong>
          </div>
        </div>

        {pr.items && pr.items.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-[var(--admin-line)]">
            <div className="border-b border-[var(--admin-line)] bg-[var(--admin-soft)] px-5 py-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)]">Danh sách mặt hàng đặt nhập</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--admin-line)] text-left">
                    <th className="px-5 py-3 text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">Mặt hàng</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">SL đề xuất</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">Đơn giá</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {pr.items.map((item) => {
                    const hasConv = Boolean(item.purchaseQuantity && item.purchaseUnit && item.inventoryUnit);
                    const itemInvUnit = item.inventoryUnit ?? item.conversionTargetUnit;
                    return (
                      <tr key={item.id} className="border-b border-[var(--admin-line)] transition-colors hover:bg-white/[0.04]">
                        <td className="px-5 py-3">
                          <span className="font-semibold text-[var(--admin-ink)]">{item.productName}</span>
                          {item.productSku && <span className="ml-2 font-mono text-[11px] text-[var(--admin-muted)]">{item.productSku}</span>}
                        </td>
                        <td className="px-5 py-3 text-right">
                          {hasConv ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="font-bold text-amber-400">
                                {item.purchaseQuantity} {item.purchaseUnit}
                              </span>
                              <span className="text-[11px] text-[var(--admin-muted)]">
                                = {item.convertedQuantity ?? item.quantity} {itemInvUnit}
                              </span>
                            </div>
                          ) : (
                            <span className="font-bold text-amber-400">
                              {item.quantity}
                              {itemInvUnit ? ` ${itemInvUnit}` : ""}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right text-[var(--admin-muted)]">
                          {item.unitPrice != null ? `${item.unitPrice.toLocaleString("vi-VN")} đ` : "-"}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-[var(--admin-ink)]">
                          {item.subtotal != null
                            ? `${item.subtotal.toLocaleString("vi-VN")} đ`
                            : item.unitPrice != null
                            ? `${(item.quantity * item.unitPrice).toLocaleString("vi-VN")} đ`
                            : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div>
          <div className="overflow-hidden rounded-2xl border border-[var(--admin-line)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--admin-line)] bg-[var(--admin-soft)] px-5 py-3">
              <h4 className="text-sm font-bold text-[var(--admin-ink)]">Thanh toán nhà cung cấp</h4>
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${getPaymentStatusClassName(paymentStatus)}`}>
                {getPaymentStatusLabel(paymentStatus)}
              </span>
            </div>
            <div className="grid gap-3 p-5 text-sm">
              <PaymentField label="Trạng thái thanh toán" value={getPaymentStatusLabel(paymentStatus)} />
              {pr.paidAt && <PaymentField label="Ngày thanh toán" value={formatDate(pr.paidAt)} />}
              {pr.paymentNote && <PaymentField label="Ghi chú" value={pr.paymentNote} />}
              {canMarkPaid && (
                <div className="pt-1">
                  <Button onClick={() => setShowConfirmPayment(true)} className="border-none bg-emerald-600 text-white hover:bg-emerald-700">
                    <CheckCircle size={14} className="mr-1.5" /> Đánh dấu đã thanh toán
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-5 transition-colors duration-200 hover:border-[var(--admin-accent)] hover:bg-[var(--admin-panel)] motion-reduce:transition-none">
          <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--admin-accent)]">
            Căn cứ đề xuất nhập hàng
          </h4>
          <p className="whitespace-pre-line break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-[var(--admin-ink)]">{aiReasonText}</p>
          {(() => {
            const hasOrigins = agentOrigins.length > 0;
            const hasUnavailable = Boolean(pr.items?.some(item => item.originStatus === 'UNAVAILABLE'));
            const itemNameById = new Map((pr.items ?? []).map(item => [item.id, item.productName || item.productSku || item.id]));
            const uniqueAuditIds = [...new Set(agentOrigins.map(origin => origin.auditId))];
            if (!isAdmin || (!hasOrigins && !pr.aiGenerated && !hasUnavailable)) return null;
            return (
              <div className="space-y-3 pt-1">
                {hasOrigins ? (
                  <div className="space-y-2 rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] p-3 text-xs text-[var(--admin-ink)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--admin-ink)]">
                        Nguồn phân tích AI Agent đã xác minh ({agentOrigins.length})
                      </span>
                      {agentOrigins.some(origin => origin.sourceType === 'INHERITED') && (
                        <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-[var(--admin-ink)]">
                          Bao gồm nguồn kế thừa từ PR tổng hợp
                        </span>
                      )}
                    </div>
                    <div className="space-y-2">
                      {agentOrigins.map(origin => (
                        <div key={`${origin.lineItemId}:${origin.sourceItemId}:${origin.auditId}`} className="rounded-md border border-[var(--admin-line)] bg-[var(--admin-soft)] p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[var(--admin-ink)]">
                              {itemNameById.get(origin.lineItemId) ?? origin.lineItemId}
                            </span>
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium text-[var(--admin-ink)] ${origin.sourceType === 'INHERITED' ? 'border-amber-500/30 bg-amber-500/15' : 'border-emerald-500/30 bg-emerald-500/15'}`}>
                              {origin.sourceType === 'INHERITED' ? 'Kế thừa từ PR nguồn' : 'Nguồn trực tiếp'}
                            </span>
                          </div>
                          {origin.analyzedAt && (
                            <div className="mt-1.5 text-xs text-[var(--admin-muted)]">Thời điểm phân tích: <span className="text-[var(--admin-ink)]">{formatDate(origin.analyzedAt)}</span></div>
                          )}
                          <details className="mt-1.5 text-xs text-[var(--admin-muted)]">
                            <summary className="cursor-pointer text-[var(--admin-ink)]">Thông tin truy vết kỹ thuật</summary>
                            <div className="mt-1 grid gap-1 font-mono text-[11px]">
                            <div>Phiên phân tích: <span className="break-all text-[var(--admin-ink)]">{origin.graphId}</span></div>
                            <div>Nhật ký nguồn: <span className="break-all text-[var(--admin-ink)]">{origin.auditId}</span></div>
                            {origin.actionGraphId && (
                              <div>Phiên hành động: <span className="break-all text-[var(--admin-ink)]">{origin.actionGraphId}</span></div>
                            )}
                            {origin.sourceType === 'INHERITED' && (
                              <div>Chi tiết nguồn: <span className="break-all text-[var(--admin-ink)]">{origin.sourceItemId}</span></div>
                            )}
                            </div>
                          </details>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--admin-muted)]">
                    Chưa xác minh được nhật ký phân tích nguồn cho yêu cầu lịch sử này.
                  </p>
                )}
                <Button variant="outline" onClick={() => { setAiEvidence(null); setShowAiEvidence(true); }}>
                  Xem dữ liệu và quá trình phân tích
                </Button>
                <Modal isOpen={showAiEvidence && isAdmin} onClose={() => setShowAiEvidence(false)} title="Truy vết nguồn phân tích của AI Agent" size="lg">
                  {!hasOrigins ? (
                    <div className="space-y-3">
                      <p>Yêu cầu nhập hàng này chưa có nhật ký phân tích nguồn đã được hệ thống xác minh.</p>
                      <Link to="/admin/agent-logs?tab=trace"><Button variant="outline">Xem kết quả tại Nhật ký AI Agent</Button></Link>
                    </div>
                  ) : !resolvedAiEvidence ? (
                    <p>Đang tải dữ liệu phiên phân tích theo nhật ký nguồn…</p>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2 rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3 text-xs">
                        <div className="font-semibold text-[var(--admin-ink)]">Danh sách nguồn đã xác minh</div>
                        {agentOrigins.map(origin => (
                          <div key={`modal:${origin.lineItemId}:${origin.sourceItemId}:${origin.auditId}`} className="rounded border border-[var(--admin-line)] bg-[var(--admin-panel)] p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[var(--admin-ink)]">
                                {itemNameById.get(origin.lineItemId) ?? origin.lineItemId}
                              </span>
                              <span className="text-[11px] font-medium text-[var(--admin-muted)]">
                                {origin.sourceType === 'INHERITED' ? `Kế thừa (mục nguồn: ${origin.sourceItemId})` : 'Trực tiếp'}
                              </span>
                            </div>
                            <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[var(--admin-muted)]">
                              <div>Phiên phân tích: <span className="break-all text-[var(--admin-ink)]">{origin.graphId}</span></div>
                              <div>Nhật ký nguồn: <span className="break-all text-[var(--admin-ink)]">{origin.auditId}</span></div>
                              {origin.actionGraphId && <div>Phiên hành động: <span className="break-all text-[var(--admin-ink)]">{origin.actionGraphId}</span></div>}
                              {origin.analyzedAt && <div className="font-sans">Thời điểm phân tích: <span className="text-[var(--admin-ink)]">{formatDate(origin.analyzedAt)}</span></div>}
                            </div>
                          </div>
                        ))}
                      </div>
                      {resolvedAiEvidence.error && (
                        <p className="text-sm text-rose-400">Không tải được chi tiết phiên phân tích hoặc tài khoản hiện tại không có quyền truy cập nhật ký này.</p>
                      )}
                      {uniqueAuditIds.map(auditId => {
                        const run = resolvedAiEvidence.runsByAuditId[auditId];
                        if (!run) return null;
                        return (
                          <div key={`run:${auditId}`} className="agent-workspace">
                            <WorkflowEvidenceDetail run={run} />
                          </div>
                        );
                      })}
                      {!resolvedAiEvidence.error && uniqueAuditIds.some(auditId => !resolvedAiEvidence.runsByAuditId[auditId]) && (
                        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-[var(--admin-ink)]">
                          <p>Chưa tải được chi tiết một số phiên phân tích nguồn. Thông tin truy vết ở trên đã được máy chủ xác minh; không suy diễn kết quả công cụ khi chưa có dữ liệu.</p>
                          <Link to="/admin/agent-logs?tab=trace"><Button variant="outline">Xem kết quả tại Nhật ký AI Agent</Button></Link>
                        </div>
                      )}
                    </div>
                  )}
                </Modal>
              </div>
            );
          })()}
        </div>



        {pr.supplier?.status === 'INACTIVE' && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 mb-2 flex items-start gap-3 mt-4">
            <Ban className="text-rose-400 shrink-0 mt-0.5" size={20} />
            <div>
              <h4 className="font-bold text-rose-300 text-sm">Nhà cung cấp đã ngừng hoạt động</h4>
              <p className="text-rose-300 text-sm mt-1">
                Nhà cung cấp của yêu cầu này hiện đã bị tắt. Mở lại nhà cung cấp, đổi nhà cung cấp hoặc từ chối yêu cầu này.
              </p>
            </div>
          </div>
        )}

        {pr.supplier?.status === 'INACTIVE' && (
          <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 mb-2 mt-2">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="text-blue-400" size={18} />
              <h4 className="font-bold text-blue-300 text-sm">AI Agent đề xuất nhà cung cấp thay thế</h4>
            </div>
            
            {suggestedSuppliers.length > 0 ? (
              <div className="space-y-3">
                {suggestedSuppliers.map((sp, idx: number) => (
                  <div key={idx} className="flex items-center justify-between bg-[var(--admin-panel)] border border-[var(--admin-line)] rounded-lg p-3">
                    <div>
                      <strong className="block text-sm text-[var(--admin-ink)] flex items-center gap-2">
                        {sp.supplierName}
                        {sp.isPreferred && <span className="px-1.5 py-0.5 border border-blue-500/30 bg-blue-500/15 text-blue-300 text-[10px] font-bold rounded uppercase">Ưu tiên</span>}
                      </strong>
                      <div className="flex items-center gap-4 mt-1 text-xs text-[var(--admin-muted)]">
                        {sp.purchasePrice !== undefined && sp.purchasePrice > 0 && <span>Giá nhập: <strong className="text-[var(--admin-ink)]">{sp.purchasePrice.toLocaleString()}đ</strong></span>}
                        {sp.leadTimeDays !== undefined && sp.leadTimeDays > 0 && <span>Giao hàng: <strong className="text-[var(--admin-ink)]">{sp.leadTimeDays} ngày</strong></span>}
                        {sp.moq !== undefined && sp.moq > 0 && <span>MOQ: <strong className="text-[var(--admin-ink)]">{sp.moq}</strong></span>}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-[var(--admin-muted)] block mb-1">Đổi nhà cung cấp chưa hỗ trợ tự động</span>
                    </div>
                  </div>
                ))}
                <p className="text-xs text-blue-300 mt-2 bg-blue-500/10 border border-blue-500/30 p-2 rounded">
                  Chức năng đổi nhà cung cấp trực tiếp chưa được bật. Admin có thể huỷ yêu cầu cũ và tạo yêu cầu mới với nhà cung cấp đang hoạt động ở mục Quản lý tồn kho.
                </p>
              </div>
            ) : (
              <p className="text-sm text-blue-300">
                Không có nhà cung cấp đang hoạt động thay thế. Vui lòng mở lại nhà cung cấp hiện tại hoặc gán thêm nhà cung cấp mới cho sản phẩm này.
              </p>
            )}
          </div>
        )}
        </div>

        <div className="flex flex-col gap-6 rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-6 shadow-sm sm:p-8 lg:sticky lg:top-6">
          <div className="overflow-hidden rounded-2xl border border-[var(--admin-line)]">
            <div className="flex items-center gap-2 border-b border-[var(--admin-line)] bg-[var(--admin-soft)] px-5 py-3">
              <Mail size={16} className="text-[var(--admin-accent)]" />
              <h4 className="text-sm font-semibold text-[var(--admin-ink)]">Email đặt hàng</h4>
            </div>
            <div className="space-y-3 p-5 text-sm text-[var(--admin-ink)]">
              {isAdmin && createdPo ? (
                <PurchaseOrderEmailPanel key={createdPo.id} orderId={createdPo.id} onStatus={updatePoEmailStatus} />
              ) : isAdmin ? (
                <p>Tạo đơn mua trước để xem và gửi email đặt hàng cho nhà cung cấp.</p>
              ) : <p>Quản lý chịu trách nhiệm gửi email đặt hàng từ đơn mua.</p>}
              {!createdPo && hasEmailHistory && <div className="space-y-3 border-t border-[var(--admin-line)] pt-3">
                <h5 className="font-semibold">Dữ liệu email PR đã lưu (chỉ tra cứu)</h5>
                <EmailField label="Trạng thái email PR" value={isSent ? "Đã ghi nhận gửi" : pr.lastEmailError ? "Gửi lỗi" : "Chưa gửi"} />
                {(pr.sentAt || pr.emailSentAt) && <EmailField label="Thời gian gửi" value={formatDate((pr.sentAt || pr.emailSentAt)!)} />}
                {pr.lastEmailError && <EmailField label="Lỗi gửi gần nhất" value={pr.lastEmailError} />}
                {historicalEmailBody && <div>
                  <span className="mb-1.5 block text-xs font-semibold text-[var(--admin-muted)]">Nội dung đã lưu</span>
                  <div className="whitespace-pre-wrap break-words rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4 text-xs leading-relaxed">{historicalEmailBody}</div>
                </div>}
              </div>}
            </div>
          </div>

        {!isStaff && (isPending || isApproved || isSent) && (
          <div className="flex flex-col gap-3">
            <Button onClick={() => { setRejectProposalRef(null); setShowRejectModal(true); }} variant="outline" className="w-full justify-center border-rose-500/30 text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/50">
              <Ban size={14} className="mr-1.5" /> {isPending ? "Từ chối yêu cầu" : "Huỷ yêu cầu"}
            </Button>
          </div>
        )}
        </div>
      </div>

      {showConfirmReceive && (
        <Modal isOpen={true} onClose={() => !isReceiving && !retryReceipt && setShowConfirmReceive(false)} title="Xác nhận nhập kho" size="lg">
          <form onSubmit={handleReceive} className="space-y-4">
            {retryReceipt && <p role="status">Chưa rõ kết quả. Thử lại cùng mã phiếu để tránh nhập trùng.</p>}
            <fieldset disabled={isReceiving || retryReceipt} className="min-w-0">
            {pr?.items?.map(item => {
              const total = item.quantity || 0;
              const received = item.quantityReceived || 0;
              const remaining = total - received;
              const invUnit = item.inventoryUnit ?? item.conversionTargetUnit ?? "Đơn vị";
              const receiptUnit = item.ingredientId ? item.purchaseUnit || invUnit : invUnit;

              return (
                <div key={item.id} className="mb-4">
                  <div className="bg-[var(--admin-panel)] p-3 rounded-lg border border-[var(--admin-line)] text-sm mb-3">
                    <div className="grid grid-cols-[130px_1fr] gap-y-2 items-center">
                      <span className="text-[var(--admin-muted)]">Sản phẩm:</span>
                      <span className="font-medium">{item.productName || "Sản phẩm"}</span>
                      
                      <span className="text-[var(--admin-muted)]">Nhà cung cấp:</span>
                      <span className="font-medium">{pr?.supplier?.name}</span>
                      
                      <span className="text-[var(--admin-muted)]">Yêu cầu nhập:</span>
                      <span className="font-medium">{(pr?.purchaseQuantity ?? item.purchaseQuantity) || (pr?.suggestedQuantity ?? total)} {(pr?.purchaseUnit ?? item.purchaseUnit) || invUnit}</span>

                      {Boolean(item.purchaseQuantity && item.purchaseUnit && item.inventoryUnit) && (
                        <>
                          <span className="text-[var(--admin-muted)]">Quy cách:</span>
                          <span className="font-medium">1 {item.purchaseUnit} = {item.conversionQuantity} {invUnit}</span>
                        </>
                      )}
                      
                      <span className="text-[var(--admin-muted)]">Số lượng đặt:</span>
                      <span className="font-medium">{total} {receiptUnit}</span>

                      <span className="text-[var(--admin-muted)]">Đã nhận:</span>
                      <span className="font-medium text-emerald-600">{received} {receiptUnit}</span>

                      <span className="text-[var(--admin-muted)]">Còn lại:</span>
                      <span className="font-medium text-amber-600">{remaining} {receiptUnit}</span>
                    </div>
                  </div>

                  {remaining > 0 ? (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-[var(--admin-ink)]">Thực nhận ({receiptUnit}) · Nhập 0 để bỏ qua</label>
                      <input
                        type="number"
                        min="0" step="1"
                        max={remaining}
                        value={receivedQuantities[item.id] === undefined ? "" : receivedQuantities[item.id]}
                        onChange={(e) => setReceivedQuantities({ ...receivedQuantities, [item.id]: Number(e.target.value) })}
                        className="block w-full bg-[var(--admin-panel)] text-[var(--admin-ink)] rounded-lg border border-[var(--admin-line)] px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20 mb-3"
                        required
                      />

                      <fieldset disabled={!receivedQuantities[item.id]} className="min-w-0">
                      <label className="mb-3 block text-sm">Đơn giá thực nhận (đ/{receiptUnit})
                        <input type="number" min="0.01" max="9999999999.99" step="0.01" required={receivedQuantities[item.id] > 0}
                          className="mt-1 block w-full rounded-lg border bg-[var(--admin-panel)] p-2"
                          value={receiptPrices[item.id] ?? ""} disabled={isReceiving}
                          onChange={e => setReceiptPrices({ ...receiptPrices, [item.id]: e.target.value })} />
                      </label>
                      <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3">
                        <div className="mb-2 flex items-center justify-between">
                          <label className="text-xs font-bold uppercase text-[var(--admin-muted)]">Chi tiết Lô hàng</label>
                          <button
                            type="button"
                            className="text-xs font-bold text-amber-400 hover:text-amber-300 underline"
                            onClick={() => {
                                const currentBatches = receivedBatches[item.id] || [];
                                setReceivedBatches({
                                    ...receivedBatches,
                                    [item.id]: [...currentBatches, { id: Math.random().toString(), batchCode: "", expirationDate: "", quantity: 1 }]
                                });
                            }}
                          >
                            + Thêm lô
                          </button>
                        </div>
                        
                        {(receivedBatches[item.id] || []).map((batch, idx) => (
                           <div key={batch.id} className="grid grid-cols-1 gap-2 items-start mb-2 sm:grid-cols-[1fr_1fr_5rem_auto] bg-[var(--admin-panel)] p-2 rounded border border-[var(--admin-line)]">
                              <div className="flex-1">
                                <label className="block text-xs text-[var(--admin-muted)] font-semibold mb-1">Mã lô (Tùy chọn)</label>
                                <input
                                   type="text" maxLength={100}
                                   value={batch.batchCode}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].batchCode = e.target.value;
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   placeholder="Để trống để tự động sinh mã (BATCH_YYMMDD_XXX)"
                                   className="block w-full bg-[var(--admin-panel)] text-[var(--admin-ink)] rounded border border-[var(--admin-line)] px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              <div className="flex-1">
                                <label className="block text-xs text-[var(--admin-muted)] font-semibold mb-1">Hạn sử dụng {(!item.ingredientId || item.expiryClassification === "PERISHABLE") && "(*)"}</label>
                                <input
                                   type="date" min={minReceiptDay()}
                                   required={!item.ingredientId || item.expiryClassification === "PERISHABLE"}
                                   value={batch.expirationDate}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].expirationDate = e.target.value;
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="block w-full bg-[var(--admin-panel)] text-[var(--admin-ink)] rounded border border-[var(--admin-line)] px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              <div className="w-20">
                                <label className="block text-xs text-[var(--admin-muted)] font-semibold mb-1">SL (*)</label>
                                <input
                                   type="number"
                                   required
                                   min="1"
                                   value={batch.quantity}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].quantity = Number(e.target.value);
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="block w-full bg-[var(--admin-panel)] text-[var(--admin-ink)] rounded border border-[var(--admin-line)] px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              {receivedBatches[item.id].length > 1 && (
                                <button
                                   type="button"
                                   onClick={() => {
                                      const newB = receivedBatches[item.id].filter((_, i) => i !== idx);
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="mt-4 p-1 text-rose-400 hover:bg-rose-500/10 rounded"
                                >
                                   <X size={14} />
                                </button>
                              )}
                           </div>
                        ))}
                        
                        {(() => {
                           const totalReceivedInput = receivedQuantities[item.id] || 0;
                           const batches = receivedBatches[item.id] || [];
                           const sumBatches = batches.reduce((sum, b) => sum + (b.quantity || 0), 0);
                           const codes = batches.map(b => b.batchCode.trim()).filter(Boolean);
                           if (new Set(codes).size !== codes.length) return <p role="alert">Mã lô trùng trên cùng dòng nhận hàng.</p>;
                           if (totalReceivedInput > 0 && sumBatches !== totalReceivedInput) {
                             return (
                               <div className="mt-3 text-xs text-rose-300 font-medium bg-rose-500/10 p-2 rounded border border-rose-500/30">
                                 Tổng số lượng các lô ({sumBatches}) chưa khớp với tổng thực nhận ({totalReceivedInput}). Vui lòng kiểm tra lại.
                               </div>
                             );
                           }
                           return null;
                        })()}
                      </div>
                      </fieldset>
                    </div>
                  ) : (
                    <div className="p-2 bg-emerald-500/10 text-emerald-300 text-sm rounded-lg border border-emerald-500/30">
                      Sản phẩm này đã được nhận đủ.
                    </div>
                  )}
                </div>
              );
            })}

            <label className="block text-sm">Ghi chú nhập kho
              <textarea rows={2} maxLength={1000} className="mt-1 w-full rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] p-2" value={directNote} onChange={e => setDirectNote(e.target.value)} />
            </label>
            </fieldset>
            <div className="flex justify-end gap-2 border-t border-[var(--admin-line)] pt-3">
              <Button type="button" variant="outline" disabled={isReceiving || retryReceipt} onClick={() => setShowConfirmReceive(false)}>
                Hủy
              </Button>
              <Button 
                type="submit" 
                variant="primary" 
                className={`text-white border-none ${(!isReceiveFormValid || isReceiving) ? 'bg-emerald-600/60 cursor-not-allowed hover:bg-emerald-600/60' : 'bg-emerald-600 hover:bg-emerald-700'}`} 
                isLoading={isReceiving}
                disabled={(!retryReceipt && !isReceiveFormValid) || isReceiving}
              >
                {retryReceipt ? "Thử lại cùng mã nhập kho" : "Xác nhận nhập kho"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {showConfirmPayment && (
        <Modal isOpen={true} onClose={() => setShowConfirmPayment(false)} title="Đánh dấu đã thanh toán" size="sm">
          <form onSubmit={handleMarkPaid} className="space-y-4">
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-300">
              Xác nhận đã thanh toán cho nhà cung cấp sau khi nhận hàng.
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--admin-ink)]">Ghi chú thanh toán</label>
              <textarea
                rows={3}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Ví dụ: Đã thanh toán tiền mặt"
                className="block w-full rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--admin-line)] pt-3">
              <Button type="button" variant="outline" onClick={() => setShowConfirmPayment(false)}>
                Hủy
              </Button>
              <Button type="submit" variant="primary" className="bg-emerald-600 hover:bg-emerald-700 text-white border-none" isLoading={isMarkingPaid}>
                Xác nhận đã thanh toán
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {poConfirmOpen && (
        <Modal isOpen={true} onClose={() => { if (!poBusy) setPoConfirmOpen(false); }}
          title="Xác nhận tạo đơn mua" size="md">
          <div className="space-y-4 text-sm text-[var(--admin-ink)]">
            <p>Vui lòng kiểm tra thông tin trước khi tạo đơn mua từ yêu cầu đã được ADMIN phê duyệt.</p>
            <div className="space-y-2 border-y border-[var(--admin-line)] py-3">
              <p><strong>Yêu cầu:</strong> {pr.id.slice(-8).toUpperCase()}</p>
              <p><strong>Nhà cung cấp:</strong> {pr.supplier?.name || "Chưa xác định"}</p>
              <p><strong>Đơn vị tiền:</strong> VND</p>
              {poPreview?.items.map(item => <div key={item.purchaseRequestItemId} className="border-t border-[var(--admin-line)] pt-2">
                <p><strong>{item.name}</strong>: {item.quantityOrdered} {item.unit} = {item.baseQuantity} {item.baseUnit}</p>
                <p>Đơn giá: {Number(item.unitPrice).toLocaleString("vi-VN")} đ/{item.unit} · Thành tiền: {Number(item.total).toLocaleString("vi-VN")} đ</p>
              </div>)}
              {poPreview && <p><strong>Tổng tiền:</strong> {Number(poPreview.total).toLocaleString("vi-VN")} đ</p>}
            </div>
            <p className="text-xs leading-relaxed text-[var(--admin-muted)]">
              Thao tác này chỉ tạo chứng từ đơn mua. Chưa gửi đơn cho nhà cung cấp và chưa nhập hàng vào kho.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={poBusy} onClick={() => setPoConfirmOpen(false)}
                className="rounded-md border border-[var(--admin-line)] px-4 py-2.5 font-semibold hover:bg-[var(--admin-soft)] disabled:opacity-50">
                Quay lại
              </button>
              <button type="button" disabled={poBusy || supplierCheck !== "valid" || !supplierConfirm || !poPreview}
                onClick={() => { void createPurchaseOrder(); }}
                className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 font-semibold text-[var(--admin-on-primary)] disabled:opacity-50">
                {poBusy ? "Đang tạo..." : "Xác nhận tạo đơn mua"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <ConfirmDialog
        isOpen={showConfirmApprove}
        onClose={() => setShowConfirmApprove(false)}
        onConfirm={handleApprove}
        title="Duyệt yêu cầu nhập hàng"
        message="Duyệt nhu cầu mua hàng. Sau khi duyệt, xác nhận nhà cung cấp rồi tạo đơn mua ngay tại trang này. Bước duyệt chưa gửi đơn hoặc tăng tồn kho."
        confirmText="Duyệt yêu cầu"
        cancelText="Hủy"
        type="info"
        isLoading={isApproving}
      />

      {showRejectModal && (
        <Modal isOpen={true} onClose={() => setShowRejectModal(false)} title={isPending ? "Lý do từ chối yêu cầu nhập hàng" : "Lý do huỷ yêu cầu nhập hàng"} size="sm">
          <form onSubmit={handleReject} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--admin-ink)]">{isPending ? "Lý do từ chối" : "Lý do huỷ"}</label>
              <textarea
                rows={3}
                placeholder="Vd: Không cần nhập thêm vì còn hàng trong kho phụ..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="block w-full rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
                required
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--admin-line)] pt-3">
              <Button type="button" variant="outline" onClick={() => setShowRejectModal(false)}>
                Hủy
              </Button>
              <Button type="submit" variant="danger" isLoading={isRejecting}>
                {isPending ? "Xác nhận từ chối" : "Xác nhận huỷ"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

    </div>
  );
};

const PaymentField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)]">{label}</span>
    <span className="break-words font-semibold text-[var(--admin-ink)]">{value}</span>
  </div>
);

const EmailField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)]">{label}</span>
    <span className="break-words font-semibold text-[var(--admin-ink)]">{value}</span>
  </div>
);

type ReceiptBatchDraft = { key: string; batchCode: string; expiry: string; quantity: string };
const emptyReceiptBatch = (): ReceiptBatchDraft => ({ key: crypto.randomUUID(), batchCode: "", expiry: "", quantity: "" });
type FulfillmentIntent =
  | { action: "confirm"; body: Parameters<typeof purchasingApi.decision>[2] }
  | { action: "receive"; body: PurchasingReceipt };

function PurchaseOrderFulfillmentPanel({ order, requestId, disabled, onSaved }: {
  order: Pick<PurchasingOrderSummary, "id" | "code" | "status" | "items">; requestId: string; disabled: boolean; onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const [action, setAction] = useState<"confirm" | "receive" | null>(null);
  const [detail, setDetail] = useState<PurchasingOrder | null>(null);
  const [batches, setBatches] = useState<Record<string, ReceiptBatchDraft[]>>({});
  const [evidence, setEvidence] = useState("");
  const [note, setNote] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<FulfillmentIntent | null>(null);
  const lock = useRef(false);
  const manual = order.status === "CREATED";
  const readyToConfirm = manual || order.status === "SMTP_SUBMITTED";
  const readyToReceive = ["CONFIRMED", "PARTIALLY_RECEIVED"].includes(order.status);
  const finished = ["RECEIVED", "COMPLETED"].includes(order.status);
  const remaining = (item: { quantityOrdered: number; quantityReceived: number }) =>
    Math.max(0, item.quantityOrdered - item.quantityReceived);
  const nameOf = (item: PurchasingOrder["items"][number]) =>
    item.requestItem?.ingredient?.name || item.requestItem?.product?.name ||
    item.requestItem?.inventory?.product.name || "Mặt hàng";
  const openAction = async (next: "confirm" | "receive") => {
    if (lock.current || pending || disabled) return;
    lock.current = true;
    setAction(next); setBusy(true); setError(""); setDetail(null);
    setVerified(false); setEvidence(""); setNote(""); setBatches({});
    try {
      const current = await purchasingApi.getOrder(order.id);
      if (current.id !== order.id || current.purchaseRequestId !== requestId || !current.items.length)
        throw new Error("Đơn mua không khớp yêu cầu nhập hàng.");
      if (next === "confirm") {
        if (!readyToConfirm || current.status !== order.status)
          throw new Error("Trạng thái đơn mua đã thay đổi. Tải lại trang để kiểm tra.");
      } else {
        const context = await purchasingApi.getReceiptContext(order.id);
        if (context.orderId !== order.id || !context.canReceive || context.status !== current.status ||
            context.items.length !== current.items.length ||
            context.items.some(item => !current.items.some(line =>
              line.id === item.purchaseOrderItemId && line.quantityOrdered === item.quantityOrdered &&
              line.quantityReceived === item.quantityReceived && line.unit === item.unit &&
              Number(line.conversionToBase) === Number(item.conversionToBase))))
          throw new Error("Đơn mua chưa đủ điều kiện nhận hàng hoặc số lượng đã thay đổi. Tải lại trang để kiểm tra.");
        setBatches(Object.fromEntries(current.items.filter(item => remaining(item) > 0)
          .map(item => [item.id, [emptyReceiptBatch()]])));
      }
      setDetail(current);
    } catch (failure) {
      setError(getErrorMessage(failure));
    } finally { setBusy(false); lock.current = false; }
  };
  const changeBatch = (id: string, key: string, patch: Partial<ReceiptBatchDraft>) =>
    setBatches(current => ({ ...current, [id]: (current[id] ?? []).map(row => row.key === key ? { ...row, ...patch } : row) }));
  const perform = async (intent: FulfillmentIntent) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setPending(intent);
    try {
      if (intent.action === "confirm") {
        const result = await purchasingApi.decision(order.id, "confirm", intent.body);
        if (result.order.id !== order.id || !["CONFIRMED", "PARTIALLY_RECEIVED", "RECEIVED", "COMPLETED"].includes(result.order.status))
          throw new Error("Chưa xác nhận được trạng thái giao hàng.");
        toast.success("Đã ghi nhận nhà cung cấp đồng ý giao hàng. Chưa tăng tồn kho.");
      } else {
        const result = await purchasingApi.receipt(order.id, intent.body);
        if (!("order" in result) || result.order.id !== order.id ||
            !["PARTIALLY_RECEIVED", "RECEIVED", "COMPLETED"].includes(result.order.status))
          throw new Error("Chưa xác nhận được kết quả nhập kho.");
        if (!result.isStockSafe) toast.warning("Tồn khả dụng còn thấp hoặc cần đối soát.");
        toast.success(result.replayed ? "Phiếu đã được ghi nhận. Không nhập kho lần nữa." : result.order.status === "PARTIALLY_RECEIVED" ?
          "Đã nhập một phần số lượng thực nhận vào kho." : "Đã nhận đủ hàng và cập nhật tồn kho.");
      }
      setPending(null); setAction(null);
      await onSaved();
    } catch (failure) {
      const status = (failure as { response?: { status?: number } })?.response?.status;
      let uncertain = !status || status === 408 || status >= 500 || (intent.action === "receive" && status === 429);
      if (intent.action === "receive") {
        try {
          const context = await purchasingApi.getReceiptContext(order.id);
          if (context.orderId !== order.id || !Array.isArray(context.receiptRequestIds))
            throw new Error("Không thể đối chiếu phiếu nhập.");
          if (context.receiptRequestIds.includes(intent.body.requestId)) {
            toast.success("Đã tìm thấy phiếu nhập đã lưu. Không nhập lại lần nữa.");
            setPending(null); setAction(null); await onSaved(); return;
          }
        } catch { uncertain = true; }
      }
      if (!uncertain) setPending(null);
      setError(uncertain ?
        "Chưa xác định được kết quả. Xác minh lại bằng đúng mã lần xác nhận này, không tạo phiếu nhập khác." :
        getErrorMessage(failure));
    } finally { setBusy(false); lock.current = false; }
  };
  const submit = () => {
    if (!detail || lock.current || disabled) return;
    if (pending) { void perform(pending); return; }
    if (action === "confirm") {
      if (!evidence.trim()) { setError("Nhập thông tin phản hồi thực tế của nhà cung cấp."); return; }
      void perform({ action: "confirm", body: { requestId: crypto.randomUUID(),
        reason: "Nhà cung cấp đồng ý giao hàng", evidenceReference: evidence.trim() } });
      return;
    }
    if (action !== "receive" || !verified) return;
    const items: PurchasingReceipt["items"] = [];
    for (const item of detail.items) {
      const rows = (batches[item.id] ?? []).filter(row => row.batchCode.trim() || row.expiry || row.quantity.trim());
      if (!rows.length) continue;
      for (const row of rows) {
        const issue = !item.ingredientId && !row.expiry ? "Sản phẩm đóng gói cần hạn sử dụng." :
          lotImportExpiryError(item.requestItem?.ingredient ?? {}, row.expiry);
        if (issue) { setError(nameOf(item) + ": " + issue); return; }
      }
      const converted = rows.map(row => ({ batchCode: row.batchCode.trim(), quantity: Number(row.quantity),
        expirationDate: row.expiry ? new Date(receiptExpiry(row.expiry)).toISOString() : undefined }));
      if (converted.some(row => !row.batchCode || !Number.isSafeInteger(row.quantity) || row.quantity <= 0)) {
        setError(nameOf(item) + ": nhập mã lô, số lượng nguyên dương và hạn sử dụng còn hiệu lực."); return;
      }
      const quantity = converted.reduce((sum, row) => sum + row.quantity, 0);
      if (!Number.isSafeInteger(quantity) || quantity > remaining(item)) {
        setError(nameOf(item) + ": số lượng thực nhận vượt phần còn lại của đơn mua."); return;
      }
      if (new Set(converted.map(row => row.batchCode)).size !== converted.length) {
        setError(nameOf(item) + ": mã lô bị trùng trong lần nhập này."); return;
      }
      items.push({ purchaseOrderItemId: item.id, receivedQuantity: quantity,
        batches: converted });
    }
    if (!items.length) { setError("Nhập ít nhất một lô hàng thực nhận."); return; }
    void perform({ action: "receive", body: { requestId: crypto.randomUUID(), items,
      ...(note.trim() ? { note: note.trim() } : {}) } });
  };
  const field = "mt-1 block w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm text-[var(--admin-ink)]";
  return <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="max-w-2xl space-y-1">
        <h4 className="font-semibold">{finished ? "Đã nhận đủ hàng" : readyToReceive ? "Sẵn sàng nhận hàng" :
          manual ? "Đặt hàng ngoài hệ thống" : readyToConfirm ? "Chờ nhà cung cấp xác nhận giao hàng" : "Chưa đủ điều kiện nhận hàng"}</h4>
        <p className="text-[var(--admin-muted)]">{disabled ? "Mặt hàng đang chờ xóa. Không thể tiếp tục nhập kho." :
          finished ? "Đã ghi nhận đủ số lượng theo đơn mua." :
          readyToReceive ? "Kiểm tra hàng thực tế, nhập số lượng theo lô và hạn sử dụng. Chỉ cộng kho khi xác nhận." :
          manual ? "Nếu đã đặt với nhà cung cấp, nhập ghi chú để xác nhận." : readyToConfirm ? "Chỉ xác nhận sau khi nhà cung cấp phản hồi đồng ý giao hàng." :
          "Cần gửi email đặt hàng và xác nhận phản hồi của nhà cung cấp trước khi nhập kho."}</p>
      </div>
      {!finished && <div className="flex flex-wrap gap-2">
        {!readyToReceive && <Button type="button" disabled={!readyToConfirm || disabled || busy || !!pending}
          onClick={() => void openAction("confirm")}>{manual ? "Nhập thủ công" : "Xác nhận giao hàng"}</Button>}
        <Button type="button" variant={readyToReceive ? "primary" : "outline"}
          disabled={!readyToReceive || disabled || busy || !!pending}
          onClick={() => void openAction("receive")}><PackageCheck size={16} className="mr-2" />Nhận hàng</Button>
      </div>}
    </div>
    <Modal isOpen={action !== null} onClose={() => { if (!lock.current && !pending) setAction(null); }}
      title={action === "confirm" ? "Xác nhận đặt hàng" : "Xác nhận nhập hàng theo đơn mua"}
      size={action === "receive" ? "xl" : "md"}>
      <div className="space-y-4 text-sm text-[var(--admin-ink)]">
        {busy && !detail && <Loading message="Đang tải thông tin đơn mua..." />}
        {detail && <>
          <EmailField label="Nhà cung cấp" value={detail.supplierName} />
          <EmailField label="Đơn mua" value={detail.code} />
          {action === "confirm" ? <>
            <p>Chỉ xác nhận khi nhà cung cấp đã phản hồi đồng ý cung ứng. Thao tác này chưa nhập kho.</p>
            <label className="block font-semibold">Ghi chú xác nhận đặt hàng
              <textarea rows={4} className={field} maxLength={1000} disabled={busy || !!pending}
                placeholder="Nhập phản hồi thực tế, số lượng và thời gian giao dự kiến..."
                value={evidence} onChange={e => setEvidence(e.target.value)} />
            </label>
          </> : <>
            <p>Chỉ ghi nhận hàng đã kiểm tra chất lượng. Có thể nhập từng đợt, không nhập vượt số lượng đã đặt.</p>
            {detail.items.filter(item => remaining(item) > 0).map(item => {
              const rows = batches[item.id] ?? [];
              const received = rows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0);
              const baseUnit = item.requestItem?.ingredient?.baseUnit ?? item.requestItem?.inventory?.unit ?? item.unit;
              return <fieldset key={item.id} className="space-y-3 rounded-lg border border-[var(--admin-line)] p-4">
                <legend className="px-2 font-semibold">{nameOf(item)}</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  <EmailField label="Đã đặt" value={item.quantityOrdered + " " + item.unit} />
                  <EmailField label="Đã nhận" value={item.quantityReceived + " " + item.unit} />
                  <EmailField label="Còn lại" value={remaining(item) + " " + item.unit} />
                </div>
                <p>Quy cách: 1 {item.unit} = {Number(item.conversionToBase).toLocaleString("vi-VN")} {baseUnit}</p>
                <p>Đơn giá PO {Number(item.unitPrice).toLocaleString("vi-VN")} {item.currency}/{item.unit} · Tổng chi phí dự kiến {(received * Number(item.unitPrice)).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} {item.currency}</p>
                {rows.map(row => <div key={row.key} className="grid items-end gap-2 rounded-md border border-[var(--admin-line)] p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <label>Mã lô<input className={field} value={row.batchCode} maxLength={100} disabled={busy || !!pending}
                    onChange={e => changeBatch(item.id, row.key, { batchCode: e.target.value })} /></label>
                  <label>Hạn sử dụng<input type="date" min={minReceiptDay()} className={field} value={row.expiry} disabled={busy || !!pending}
                    onChange={e => changeBatch(item.id, row.key, { expiry: e.target.value })} />
                    {!pending && <small role="alert">{lotImportExpiryError(item.requestItem?.ingredient ?? {}, row.expiry)}</small>}</label>
                  <label>Số lượng ({item.unit})<input type="number" min="1" max={remaining(item)} step="1" className={field}
                    value={row.quantity} disabled={busy || !!pending}
                    onChange={e => changeBatch(item.id, row.key, { quantity: e.target.value })} /></label>
                  <Button type="button" size="sm" variant="outline" disabled={busy || !!pending}
                    onClick={() => setBatches(current => ({ ...current, [item.id]: (current[item.id] ?? []).filter(batch => batch.key !== row.key) }))}>Bỏ lô</Button>
                </div>)}
                <Button type="button" size="sm" variant="outline" disabled={busy || !!pending}
                  onClick={() => setBatches(current => ({ ...current, [item.id]: [...(current[item.id] ?? []), emptyReceiptBatch()] }))}>+ Thêm lô</Button>
                <p className="font-semibold">Thực nhận lần này: {received.toLocaleString("vi-VN")} {item.unit}
                  {" ("}{(received * Number(item.conversionToBase)).toLocaleString("vi-VN", { maximumFractionDigits: 3 })} {baseUnit}{")"}</p>
              </fieldset>;
            })}
            <label>Ghi chú nhận hàng (nếu có)<textarea rows={2} className={field} maxLength={1000}
              value={note} disabled={busy || !!pending} onChange={e => setNote(e.target.value)} /></label>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={verified}
              disabled={busy || !!pending} onChange={e => setVerified(e.target.checked)} />
              Tôi đã kiểm tra hàng thực nhận, chất lượng, số lượng và hạn sử dụng. Xác nhận cộng lượng thực nhận vào kho.</label>
          </>}
        </>}
        {error && <p role="alert" className="rounded-md border border-[var(--admin-line)] p-3 text-rose-600">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--admin-line)] pt-3">
          <Button type="button" variant="outline" disabled={busy || !!pending} onClick={() => setAction(null)}>Đóng</Button>
          <Button type="button" isLoading={busy} disabled={!detail || busy || disabled ||
            (!pending && (action === "confirm" ? !evidence.trim() : !verified))}
            onClick={submit}>{pending ? "Xác minh lại kết quả" : action === "confirm" ? "Xác nhận đặt hàng" : "Xác nhận nhập kho"}</Button>
        </div>
      </div>
    </Modal>
  </div>;
}

function PurchaseOrderEmailPanel({ orderId, onStatus }: { orderId: string; onStatus: (preview: PurchasingOrderEmailPreview) => void }) {
  const toast = useToast();
  const [preview, setPreview] = useState<PurchasingOrderEmailPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [sending, setSending] = useState(false);
  const [editingRecipient, setEditingRecipient] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");
  const [supplierUpdateConfirmed, setSupplierUpdateConfirmed] = useState(false);
  const [savingRecipient, setSavingRecipient] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [stalePreview, setStalePreview] = useState(false);
  const [error, setError] = useState("");
  const epochRef = useRef({ value: 0 });
  const sendLock = useRef(false);
  const saveLock = useRef(false);
  const load = useCallback(async () => {
    const epoch = epochRef.current;
    const current = ++epoch.value;
    setLoading(true);
    setConfirmed(false);
    setEditingRecipient(false);
    setSupplierUpdateConfirmed(false);
    setStalePreview(false);
    setError("");
    try {
      const result = await purchasingApi.getEmailPreview(orderId);
      if (result.orderId !== orderId || !result.previewHash || !result.emailState)
        throw new Error("Chưa nhận được đầy đủ nội dung email của đơn mua.");
      if (current === epoch.value) { setPreview(result); onStatus(result); }
    } catch (failure) {
      if (current === epoch.value) {
        setPreview(null);
        setError(getErrorMessage(failure));
      }
    } finally {
      if (current === epoch.value) setLoading(false);
    }
  }, [orderId, onStatus]);
  useEffect(() => {
    const epoch = epochRef.current;
    const cancel = schedulePageLoad(load);
    return () => { cancel(); epoch.value++; };
  }, [load]);
  const send = async () => {
    if (!preview?.canSend || !confirmed || uncertain || stalePreview || sendLock.current || loading || editingRecipient || saveLock.current) return;
    sendLock.current = true;
    setSending(true);
    setError("");
    try {
      const result = await purchasingApi.sendEmail(orderId, {
        requestId: crypto.randomUUID(), previewHash: preview.previewHash, confirm: true
      });
      if (result.order.id !== orderId || result.externalDelivery !== "SMTP_ACCEPTED_NOT_DELIVERY_VERIFIED") {
        setUncertain(true);
        toast.warning("Chưa xác nhận được kết quả gửi email. Không gửi lại; hãy đối soát.");
      } else {
        toast.success("Máy chủ gửi thư đã tiếp nhận email. Chờ nhà cung cấp phản hồi.");
      }
      await load();
    } catch (failure) {
      const response = (failure as { response?: { status?: number; data?: { code?: string; message?: string } } })?.response;
      const status = response?.status;
      const code = response?.data?.code;
      if (!status || status >= 500 || status === 408) {
        setUncertain(true);
        setError("Chưa xác nhận được kết quả gửi email. Hãy kiểm tra lại trạng thái, không gửi lần nữa.");
      } else if (code === "PO_EMAIL_PREVIEW_STALE") {
        setStalePreview(true);
        setError(getErrorMessage(failure) || "Nội dung hoặc địa chỉ người gửi email đã thay đổi. Hãy tải lại bản xem trước và xác nhận lại trước khi gửi.");
      } else {
        const message = getErrorMessage(failure);
        await load();
        setError(message);
      }
    } finally {
      setConfirmed(false);
      setSending(false);
      sendLock.current = false;
    }
  };
  const saveRecipient = async () => {
    if (!preview?.canEditRecipient || saveLock.current || sendLock.current || loading || uncertain) return;
    const email = recipient.trim();
    if (!emailSubject.trim() || !emailBody.trim()) {
      setError("Vui lòng nhập tiêu đề và nội dung email.");
      return;
    }
    const changed = email !== preview.to;
    if (changed && (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) || email.length > 254 ||
        /(?:^|\.)(?:invalid|test|example|localhost)$|(?:^|\.)example\.(?:com|net|org)$/i.test(email.split("@").pop() || ""))) {
      setError("Nhập địa chỉ email nhận thư hợp lệ, không dùng địa chỉ mẫu.");
      return;
    }
    if (changed && !supplierUpdateConfirmed) {
      setError("Vui lòng xác nhận địa chỉ nhận thư mới.");
      return;
    }
    saveLock.current = true;
    setSavingRecipient(true);
    setError("");
    setConfirmed(false);
    try {
      const result = await purchasingApi.updateEmailRecipient(orderId, {
        requestId: crypto.randomUUID(), recipientRevision: preview.recipientRevision, email,
        confirmSupplierEmailUpdate: changed && supplierUpdateConfirmed, subject: emailSubject.trim(), body: emailBody
      });
      if (result.orderId !== orderId || result.to !== email || result.subject !== emailSubject.trim() ||
          result.body !== emailBody || !result.previewHash) {
        throw new Error("Chưa xác nhận được email mới đã lưu. Hãy kiểm tra lại.");
      }
      setPreview(result);
      onStatus(result);
      setEditingRecipient(false);
      setSupplierUpdateConfirmed(false);
      toast.success("Đã lưu nội dung email đặt hàng.");
    } catch (failure) {
      const message = getErrorMessage(failure);
      await load();
      setError(message);
    } finally {
      setSavingRecipient(false);
      saveLock.current = false;
    }
  };
  const statusLabel = preview ? ({
    NOT_SENT: "Chưa gửi email",
    SMTP_ACCEPTED: "Máy chủ gửi thư đã tiếp nhận",
    SUBMISSION_RESERVED: "Đang chờ xác nhận kết quả gửi",
    UNKNOWN: "Chưa xác định được kết quả gửi",
  }[preview.emailState]) : "Chưa tải trạng thái email";
  const isHistoricalEmail = !!preview && preview.emailState !== "NOT_SENT";
  const senderDisplay = preview?.from ?? (isHistoricalEmail ? "Chưa có dữ liệu lịch sử" : "Chưa có email cửa hàng hợp lệ");
  const replyToDisplay = preview?.replyTo ?? (isHistoricalEmail ? "Chưa có dữ liệu lịch sử" : "Chưa có email cửa hàng hợp lệ");
  const canSend = !!preview?.canSend && !loading && !sending && !uncertain && !stalePreview && !editingRecipient && !savingRecipient;
  return <div className="space-y-3">
    <EmailField label="Trạng thái email đơn mua" value={loading ? "Đang tải..." : statusLabel} />
    {preview && <>
      <EmailField label="Người gửi" value={senderDisplay} />
      <EmailField label="Người nhận" value={preview.to || "Chưa có email nhà cung cấp"} />
      <EmailField label="Phản hồi về" value={replyToDisplay} />
      {preview.lastAttemptAt && <EmailField label="Lần gửi gần nhất" value={formatDate(preview.lastAttemptAt)} />}
      {preview.blockedReason && <p role="status" className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3 text-xs leading-relaxed">{preview.blockedReason}</p>}
    </>}
    {uncertain && <p role="alert" className="text-sm text-amber-600">Chưa xác nhận được kết quả gửi. Không gửi lại email khi chưa đối soát.</p>}
    {error && !open && <p role="alert" className="text-sm text-rose-600">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" disabled={!preview || loading || sending} onClick={() => { setConfirmed(false); setOpen(true); }}><Mail size={15} className="mr-2" /> Xem email đặt hàng</Button>
      <Button type="button" variant="outline" isLoading={loading} disabled={sending} onClick={() => void load()}>Kiểm tra lại</Button>
    </div>
    <Modal isOpen={open} onClose={() => { if (!sendLock.current && !saveLock.current) { setOpen(false); setConfirmed(false); setEditingRecipient(false); } }} title="Email đặt hàng từ đơn mua" size="xl">
      <div className="space-y-4 text-sm text-[var(--admin-ink)]">
        {loading && <Loading message="Đang đối chiếu email đơn mua..." />}
        {preview && <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section className="min-w-0 space-y-4 rounded-lg border border-[var(--admin-line)] p-4">
          <h3 className="font-semibold">Nội dung đặt hàng</h3>
          <EmailField label="Đơn mua" value={preview.code} />
          <EmailField label="Người gửi" value={senderDisplay} />
          <EmailField label="Phản hồi về" value={replyToDisplay} />
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <EmailField label="Người nhận" value={preview.to || "Chưa có địa chỉ email hợp lệ"} />
              {preview.canEditRecipient && !editingRecipient && <Button type="button" variant="outline" disabled={loading || sending || savingRecipient || uncertain} onClick={() => {
                setRecipient(preview.to);
                setEmailSubject(preview.subject);
                setEmailBody(preview.body);
                setConfirmed(false);
                setSupplierUpdateConfirmed(false);
                setError("");
                setEditingRecipient(true);
              }}>Sửa email</Button>}
            </div>
            {editingRecipient && <div className="space-y-3 rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3">
              <label htmlFor="po-email-recipient" className="block font-semibold">Email người nhận</label>
              <input id="po-email-recipient" type="email" autoComplete="email" maxLength={254} value={recipient} disabled={savingRecipient} onChange={e => { setRecipient(e.target.value); setSupplierUpdateConfirmed(false); }} className="w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-[var(--admin-ink)]" />
              {recipient.trim() !== preview.to && <label className="flex items-start gap-2"><input type="checkbox" checked={supplierUpdateConfirmed} disabled={savingRecipient} onChange={e => setSupplierUpdateConfirmed(e.target.checked)} className="mt-1 accent-[var(--admin-primary)]" /> Tôi xác nhận cập nhật địa chỉ mới cho nhà cung cấp và đơn mua này.</label>}
              <label htmlFor="po-email-subject" className="block font-semibold">Tiêu đề</label>
              <input id="po-email-subject" value={emailSubject} maxLength={250} disabled={savingRecipient} onChange={e => setEmailSubject(e.target.value)} className="w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-[var(--admin-ink)]" />
              <label htmlFor="po-email-body" className="block font-semibold">Nội dung email</label>
              <textarea id="po-email-body" rows={16} value={emailBody} maxLength={20000} disabled={savingRecipient} onChange={e => setEmailBody(e.target.value)} className="w-full resize-y rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 leading-relaxed text-[var(--admin-ink)]" />
              <p className="text-xs leading-relaxed">Nội dung thư được chỉnh sửa riêng; số lượng và giá trị chứng từ đã duyệt không thay đổi. Kiểm tra kỹ thông tin trước khi gửi.</p>
              <details className="text-xs"><summary className="cursor-pointer font-semibold">Đối chiếu nội dung gốc từ đơn mua</summary><p className="mt-2 whitespace-pre-wrap">{preview.defaultBody}</p></details>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" disabled={savingRecipient} onClick={() => { setEmailSubject(preview.defaultSubject); setEmailBody(preview.defaultBody); }}>Khôi phục mẫu</Button>
                <Button type="button" variant="outline" disabled={savingRecipient} onClick={() => { setEditingRecipient(false); setError(""); }}>Hủy sửa</Button>
                <Button type="button" isLoading={savingRecipient} disabled={!emailSubject.trim() || !emailBody.trim() || (recipient.trim() !== preview.to && !supplierUpdateConfirmed) || savingRecipient} onClick={() => void saveRecipient()}>Lưu email</Button>
              </div>
            </div>}
          </div>
          {!editingRecipient && <><EmailField label="Tiêu đề" value={preview.subject} />
          <div>
            <p className="mb-2 text-xs font-semibold text-[var(--admin-muted)]">Nội dung email</p>
            <div className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-4 leading-relaxed">{preview.body}</div>
          </div>
          </>}
          {preview.contentSource === "LEGACY_PREVIEW" && <p className="text-xs text-[var(--admin-muted)]">Email cũ chưa lưu bản nội dung gửi đầy đủ; nội dung đang hiển thị chỉ để tham khảo.</p>}
          </section>
          <section className="min-w-0 space-y-4 rounded-lg border border-[var(--admin-line)] p-4">
          <h3 className="font-semibold">Kiểm tra và gửi email</h3>
          <EmailField label="Người gửi" value={senderDisplay} />
          <EmailField label="Phản hồi về" value={replyToDisplay} />
          <EmailField label="Người nhận đã lưu" value={preview.to || "Chưa có email nhà cung cấp"} />
          <EmailField label="Trạng thái" value={statusLabel} />
          <EmailField label="Dịch vụ gửi email" value={preview.smtpEnabled ? "Đã bật chức năng gửi" : "Chưa bật chức năng gửi"} />
          {preview.blockedReason && <p className="rounded-lg border border-[var(--admin-line)] p-3">{preview.blockedReason}</p>}
          {stalePreview && <p role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-300">Bản xem trước đã cũ do cấu hình email cửa hàng hoặc nội dung đơn mua vừa thay đổi. Nhấn &quot;Tải lại bản xem trước&quot; và xác nhận lại trước khi gửi.</p>}
          {canSend && <p className="text-sm font-semibold">Đủ điều kiện gửi. Xác nhận nội dung để tiếp tục.</p>}
          {canSend && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 accent-[var(--admin-primary)]" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Tôi đã kiểm tra địa chỉ email, mặt hàng, số lượng và giá trị đơn mua. Xác nhận gửi email thật tới nhà cung cấp.</label>}
          </section>
        </div>}
        {uncertain && <p role="alert" className="text-amber-600">Chưa xác nhận được kết quả gửi. Không gửi lại; hãy kiểm tra trạng thái.</p>}
        {error && <p role="alert" className="text-rose-600">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--admin-line)] pt-3">
          <Button type="button" variant="outline" disabled={sending || savingRecipient} onClick={() => { setOpen(false); setEditingRecipient(false); }}>Đóng</Button>
          <Button type="button" variant={stalePreview ? "primary" : "outline"} disabled={sending || loading || savingRecipient || editingRecipient} onClick={() => void load()}>{stalePreview ? "Tải lại bản xem trước" : "Kiểm tra lại"}</Button>
          <Button type="button" isLoading={sending} disabled={!canSend || !confirmed} onClick={() => void send()}>Gửi email</Button>
        </div>
        <p className="text-xs text-[var(--admin-muted)]">Gửi email không phải xác nhận giao hàng và không làm tăng tồn kho.</p>
      </div>
    </Modal>
  </div>;
}
