import { schedulePageLoad } from "../../utils/schedulePageLoad";
import { isAxiosError } from "axios";
import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AdminPurchasingWorkspace } from "./AdminPurchasingWorkspace";
import { Eye, FileSpreadsheet, MailWarning, Plus, X } from "lucide-react";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import { ingredientsApi } from "../../api/ingredients.api";
import { suppliersApi } from "../../api/suppliers.api";
import { purchasingApi } from "../../api/purchasing.api";
import { AgentPurchaseScanPanel } from "../../features/agent/AgentPurchaseScanPanel";
import "../../features/agent/agent-workspace.css";
import type { PurchaseRequest } from "../../types/purchaseRequest.types";
import { formatDate } from "../../utils/formatDate";
import { Badge } from "../../components/common/Badge";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { DataTable } from "../../components/admin/DataTable";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";

const paymentStatusLabel = (status?: string) => (status === "PAID" ? "Đã thanh toán" : "Chưa thanh toán");
const hasAgentOrigin = (pr: PurchaseRequest) => Boolean(pr.agentOrigins?.length);
const isAggregatedRequest = (pr: PurchaseRequest) => Boolean(pr.sourceRequestIds?.length || pr.agentOrigins?.some(origin => origin.sourceType === 'INHERITED'));
const paymentStatusClassName = (status?: string) =>
  status === "PAID"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-amber-200 bg-amber-50 text-amber-700";

const FILTER_OPTIONS = [
  { label: "Tất cả", value: "ALL" },
  { label: "Chờ duyệt", value: "PENDING" },
  { label: "Đã duyệt", value: "APPROVED" },
  { label: "Đã gửi mail", value: "SENT" },
  { label: "Đã từ chối", value: "REJECTED" },
  { label: "Đã tổng hợp", value: "MERGED" },
];

export const AdminPurchaseRequestsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'reconciliation' ? 'reconciliation' : params.get('tab') === 'orders' || params.has('po') ? 'orders' : 'requests';
  const [locked, setLocked] = useState(false);
  return <div className="flex flex-col gap-5">
    <nav aria-label="Quản lý mua hàng" className="flex flex-wrap gap-2 border-b border-[var(--admin-line)] pb-3">
      {([{id:'requests',label:'Yêu cầu mua hàng'},{id:'orders',label:'Đơn mua hàng'},{id:'reconciliation',label:'Đối soát mua hàng'}] as const).map(t =>
        <button key={t.id} type="button" aria-pressed={tab===t.id} disabled={locked && tab!==t.id}
          className={`rounded-md border px-4 py-2.5 text-sm font-semibold disabled:opacity-50 ${tab===t.id?'border-[var(--admin-primary)] bg-[var(--admin-primary)] text-[var(--admin-on-primary)]':'border-[var(--admin-line)] text-[var(--admin-ink)]'}`}
          onClick={()=>setParams(old=>{const next=new URLSearchParams(old);next.set('tab',t.id);if(t.id==='requests')next.delete('po');return next;})}>{t.label}</button>)}
    </nav>
    {tab==='requests'?<LegacyAdminPurchaseRequestsPage/>:<AdminPurchasingWorkspace view={tab} onLockChange={setLocked}/>}
  </div>;
};

const LegacyAdminPurchaseRequestsPage: React.FC = () => {
  const navigate = useNavigate();
  const { isStaff, isAdmin } = useAuth();
  const [showAgent, setShowAgent] = useState(false);
  const [purchaseRequests, setPurchaseRequests] = useState<PurchaseRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isFormLoading, setIsFormLoading] = useState(false);
  const [products, setProducts] = useState<Awaited<ReturnType<typeof ingredientsApi.getIngredients>>>([]);
  const [suppliers, setSuppliers] = useState<Awaited<ReturnType<typeof suppliersApi.getSuppliers>>>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [eligibility, setEligibility] = useState<Awaited<ReturnType<typeof purchasingApi.eligibleSuppliers>> | null>(null);
  const [eligibilityIngredient, setEligibilityIngredient] = useState("");
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const createIntent = useRef<Parameters<typeof purchaseRequestsApi.createPurchaseRequest>[0] | null>(null);
  const holdIntent = useRef<Parameters<typeof purchasingApi.sourcingHold>[0] | null>(null);
  const submitLock = useRef(false);
  const waitingForSupplier = isStaff || (eligibilityIngredient === selectedProductId && eligibility?.status === 'NEEDS_SUPPLIER');
  const [note, setNote] = useState("");
  const toast = useToast();
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  const [mergeReason, setMergeReason] = useState("");
  const [mergeBusy, setMergeBusy] = useState(false);
  type MergePayload = Parameters<typeof purchaseRequestsApi.aggregate>[0];
  const [mergeIntent, setMergeIntent] = useState<MergePayload | null>(null);
  const [legacyMerge, setLegacyMerge] = useState<MergePayload | null>(null);
  const mergeLock = useRef(false);
  const selectedRequests = purchaseRequests.filter(pr => mergeIds.includes(pr.id));
  const mergeSupplier = selectedRequests[0]?.supplierId;
  const mergePreview = selectedRequests.flatMap(pr => pr.items ?? []);
  const mergeLines = [...mergePreview.reduce((map, item) => {
    const key = `${item.ingredientId ?? item.inventoryId ?? item.id}:${item.unitPrice}`;
    const previous = map.get(key);
    map.set(key, { name: item.productName, quantity: (previous?.quantity ?? 0) + item.quantity,
      unit: item.ingredientId ? item.purchaseUnit : item.inventoryUnit, price: item.unitPrice ?? 0 });
    return map;
  }, new Map<string, { name: string; quantity: number; unit?: string | null; price: number }>()).values()];
  const submitMerge = async () => {
    if (mergeLock.current || mergeBusy || mergeIds.length < 2 || !mergeReason.trim()) return;
    if (!window.confirm("Tạo PR tổng hợp chờ duyệt? Các PR nguồn sẽ không thể đặt hàng riêng.")) return;
    const payload = mergeIntent ?? legacyMerge ?? { requestId: crypto.randomUUID(), purchaseRequestIds: mergeIds, reason: mergeReason.trim() };
    mergeLock.current = true;
    setMergeIntent(payload);
    setMergeBusy(true);
    try {
      const result = await purchaseRequestsApi.aggregate(payload);
      if (!result.purchaseRequestId) throw new Error("Nhóm cũ chưa được hợp nhất.");
      setMergeIntent(null);
      setLegacyMerge(null);
      setMergeIds([]);
      setMergeReason("");
      toast.success("Đã tạo PR tổng hợp chờ ADMIN duyệt.");
      navigate(`/admin/purchase-requests/${result.purchaseRequestId}`);
    } catch (err) {
      const response = isAxiosError<{message?: string}>(err) ? err.response : undefined;
      if (response?.status && response.status < 500 && response.status !== 408) setMergeIntent(null);
      toast.error(response?.data?.message ?? "Chưa xác nhận kết quả tổng hợp. Thử lại với cùng yêu cầu.");
    } finally { mergeLock.current = false; setMergeBusy(false); }
  };

  const fetchPRs = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const data = await purchaseRequestsApi.getPurchaseRequests();
      const sorted = data.sort((a, b) => {
        const t1 = a.createdAt || a.created_at || "";
        const t2 = b.createdAt || b.created_at || "";
        return new Date(t2).getTime() - new Date(t1).getTime();
      });
      setPurchaseRequests(sorted);
    } catch {
      setError("Không thể tải danh sách yêu cầu mua hàng.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const cleanup = schedulePageLoad(fetchPRs);
    const handlePrUpdated = () => { void fetchPRs(); };
    window.addEventListener("purchase-requests-updated", handlePrUpdated);
    return () => {
      cleanup?.();
      window.removeEventListener("purchase-requests-updated", handlePrUpdated);
    };
  }, []);

  const handleOpenModal = async () => {
    setIsModalOpen(true);
    setIsFormLoading(true);
    try {
      const [ingRes, suppRes] = await Promise.all([
        ingredientsApi.getIngredients(),
        isAdmin ? suppliersApi.getSuppliers() : Promise.resolve([]),
      ]);
      setProducts(ingRes.filter(ingredient => ingredient.isActive));
      setSuppliers(suppRes);
    } catch {
      toast.error("Không thể tải danh sách nguyên liệu hoặc nhà cung cấp.");
    } finally {
      setIsFormLoading(false);
    }
  };

  const handleCloseModal = () => {
    if (uncertainCreate) return;
    setIsModalOpen(false);
    setSelectedProductId("");
    setSelectedSupplierId("");
    setQuantity("");
    setUnitPrice("");
    setEligibility(null);
    setEligibilityIngredient("");
    createIntent.current = null;
    holdIntent.current = null;
    setNote("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || isFormLoading) return;
    if (!selectedProductId) return toast.error("Vui lòng chọn nguyên liệu.");
    if (!quantity) return toast.error("Vui lòng nhập số lượng đề xuất.");

    const qty = Number(quantity);
    if (!Number.isSafeInteger(qty) || qty <= 0) return toast.error("Số lượng đề xuất phải là số nguyên dương.");
    if (waitingForSupplier || holdIntent.current) {
      if (!note.trim()) return toast.error('Vui lòng nhập lý do cần mua hàng.');
      if (!window.confirm(uncertainCreate ? 'Xác minh lại yêu cầu trước đó?' : 'Lưu nhu cầu mua hàng và chờ bổ sung nhà cung cấp?')) return;
      const body = holdIntent.current ?? {requestId:crypto.randomUUID(),ingredientId:selectedProductId,quantity:qty,reason:note.trim()};
      holdIntent.current=body;
      submitLock.current=true;
      setIsFormLoading(true);
      try {
        await purchasingApi.sourcingHold(body);
        holdIntent.current=null;
        setUncertainCreate(false);
        setIsModalOpen(false);
        setSelectedProductId('');setSelectedSupplierId('');setQuantity('');setUnitPrice('');setNote('');setEligibility(null);setEligibilityIngredient('');
        setStatusFilter('PENDING');
        toast.success('Đã ghi nhận yêu cầu mua hàng đang chờ nhà cung cấp.');
        void fetchPRs();
      } catch(err) {
        const response=isAxiosError<{message?:string}>(err)?err.response:undefined;
        const unknown=!response?.status || response.status>=500 || response.status===408;
        setUncertainCreate(unknown);
        if(!unknown)holdIntent.current=null;
        toast.error(unknown?'Chưa xác định kết quả. Vui lòng xác minh lại yêu cầu trước.':response?.data?.message || 'Không thể lưu yêu cầu chờ nhà cung cấp.');
      } finally {submitLock.current=false;setIsFormLoading(false);}
      return;
    }
    if (!selectedSupplierId) return toast.error("Vui lòng chọn nhà cung cấp.");
    const price = Number(unitPrice);
    if (unitPrice.trim() && (!Number.isFinite(price) || price < 0)) return toast.error("Đơn giá phải không âm.");
    if (eligibilityIngredient !== selectedProductId || !eligibility?.eligible.some(s=>s.supplierId===selectedSupplierId))
      return toast.error("Nhà cung cấp chưa được xác minh hợp lệ cho nguyên liệu này. Hãy chọn lại.");
    if (!window.confirm(uncertainCreate
      ? 'Xác minh lại yêu cầu trước đó?'
      : 'Xác nhận tạo yêu cầu mua hàng chờ quản lý phê duyệt?')) return;

    submitLock.current=true;
    setIsFormLoading(true);
    toast.info("Đang tạo yêu cầu nhập nguyên liệu...");

    try {
      const payload = createIntent.current ?? {
        supplierId: selectedSupplierId,
        demandSourceKey: `manual-pr:${crypto.randomUUID()}`,
        notes: note,
        items: [{ ingredientId: selectedProductId, quantity: qty, ...(unitPrice.trim()?{unitPrice:price}:{}) }],
      };
      createIntent.current=payload;
      const newPr = await purchaseRequestsApi.createPurchaseRequest(payload);

      createIntent.current=null;
      setUncertainCreate(false);
      toast.success("Đã tạo yêu cầu mua hàng. Đang chờ phê duyệt.");
      setStatusFilter(newPr.status || "PENDING");
      setIsModalOpen(false);
      setSelectedProductId('');setSelectedSupplierId('');setQuantity('');setUnitPrice('');setNote('');setEligibility(null);setEligibilityIngredient('');
      fetchPRs();
    } catch (err) {
      const response = isAxiosError<{ message?: string }>(err) ? err.response : undefined;
      if (!response?.status || response.status >= 500 || response.status === 408) setUncertainCreate(true);
      else {createIntent.current=null;setUncertainCreate(false);}
      const msg = response?.data?.message || (err instanceof Error ? err.message : undefined) || "Không thể tạo yêu cầu nhập hàng, vui lòng thử lại.";
      toast.error(msg);
    } finally {
      submitLock.current=false;
      setIsFormLoading(false);
    }
  };

  const filteredPRs = purchaseRequests.filter((pr) => {
    const matchesStatus = statusFilter === "ALL" || pr.status === statusFilter;
    const matchesSearch =
      (pr.product?.name || "").toLowerCase().includes(search.toLowerCase()) ||
      pr.items?.some(item => item.productName.toLowerCase().includes(search.toLowerCase())) ||
      (pr.requestNumber || pr.id).toLowerCase().includes(search.toLowerCase()) ||
      pr.id.toLowerCase().includes(search.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const pendingCount = purchaseRequests.filter((pr) => pr.status === "PENDING").length;

  if (isLoading && !showAgent) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loading message="Đang tải danh sách yêu cầu nhập hàng..." />
      </div>
    );
  }

  const columns = [
    ...(isAdmin ? [{
      header: "Tổng hợp",
      render: (pr: PurchaseRequest) => pr.status === "PENDING" && pr.legacyAggregation ?
        <button type="button" className="text-xs underline" disabled={mergeBusy || !!mergeIntent || mergeIds.length > 0}
          onClick={() => { const legacy = pr.legacyAggregation!; setLegacyMerge(legacy);
            setMergeIds(legacy.purchaseRequestIds); setMergeReason(legacy.reason); }}>Hợp nhất nhóm cũ</button>
        : pr.status === "PENDING" && pr.supplierId && !pr.sourceRequestIds?.length ?
        <input type="checkbox" aria-label={`Chọn PR ${pr.requestNumber ?? pr.id}`} checked={mergeIds.includes(pr.id)}
          disabled={mergeBusy || !!mergeIntent || !!legacyMerge || (!!mergeSupplier && pr.supplierId !== mergeSupplier)}
          onChange={e => setMergeIds(old => e.target.checked ? [...old, pr.id] : old.filter(id => id !== pr.id))}/> : null
    }] : []),
    {
      header: "Mã yêu cầu",
      render: (pr: PurchaseRequest) => (
        <span className="font-mono text-xs font-bold text-slate-800">#{pr.id.slice(-8).toUpperCase()}</span>
      ),
    },
    {
      header: "Mặt hàng đề xuất",
      render: (pr: PurchaseRequest) => {
        const isPending = pr.status === "PENDING";
        const isPendingDelete = pr.items?.some((item) => !!item.productPendingDelete);
        return (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              {isPending && <MailWarning className="flex-shrink-0 animate-bounce text-amber-700" size={13} />}
              <span className={`font-semibold ${isPending ? "text-amber-900" : "text-slate-800"}`}>
                {pr.items?.map(item => item.productName).filter(Boolean).join(", ") || pr.product?.name || "Chưa có tên mặt hàng"}
              </span>
            </div>
            {isPendingDelete && (
              <span className="w-fit rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                Mặt hàng đã ngừng
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: "Nhà cung cấp",
      render: (pr: PurchaseRequest) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-slate-600">{pr.supplier?.name || "Chưa gán"}</span>
          {pr.supplier?.status === 'INACTIVE' && (
            <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded w-fit">Ngừng hoạt động</span>
          )}
        </div>
      ),
    },
    {
      header: "SL đề xuất",
      render: (pr: PurchaseRequest) => {
        const qty = pr.suggestedQuantity ?? pr.suggested_quantity ?? 0;
        const purchaseQty = pr.purchaseQuantity;
        const purchaseUnit = pr.purchaseUnit;
        const convertedQty = pr.convertedQuantity ?? qty;
        const invUnit = pr.inventoryUnit ?? pr.conversionTargetUnit;

        if (purchaseQty && purchaseUnit && invUnit) {
          return (
            <div className="flex flex-col gap-0.5">
              <span className="font-bold text-amber-800">
                {purchaseQty} {purchaseUnit}
              </span>
              <span className="text-[11px] font-medium text-slate-500">
                = {convertedQty} {invUnit}
              </span>
            </div>
          );
        }

        return (
          <div className="flex flex-col gap-0.5">
            <span className="font-bold text-amber-800">
              {qty}
              {invUnit ? ` ${invUnit}` : ""}
            </span>
            {pr.conversionMissing && (
              <span className="text-[11px] font-medium text-amber-700">Chưa có quy cách nhập hàng</span>
            )}
          </div>
        );
      },
    },
    {
      header: "Trạng thái",
      render: (pr: PurchaseRequest) => {
        const proposal = pr.status !== "REJECTED" && pr.reconciliationProposal && !pr.reconciliationProposal.isStale
          ? pr.reconciliationProposal
          : null;
        const proposalMeta = proposal
          ? proposal.decision === "CANCEL"
            ? { label: "Đề xuất hủy yêu cầu", cls: "border-rose-300 bg-rose-50 text-rose-700" }
            : proposal.decision === "DECREASE"
              ? { label: "Đề xuất giảm lượng nhập", cls: "border-amber-300 bg-amber-50 text-amber-800" }
              : proposal.decision === "INCREASE"
                ? { label: "Đề xuất tăng lượng nhập", cls: "border-orange-300 bg-orange-50 text-orange-800" }
                : proposal.decision === "KEEP"
                  ? { label: "Giữ nguyên yêu cầu", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" }
                  : { label: "Cần đối soát yêu cầu", cls: "border-amber-300 bg-amber-50 text-amber-800" }
          : null;
        return (
          <div className="flex flex-col gap-1">
            <div><Badge status={pr.status} /></div>
            {proposalMeta && (
              <span
                title={proposal?.reason}
                className={`inline-flex w-fit rounded-full border px-2 py-0.5 text-[11px] font-semibold ${proposalMeta.cls}`}
              >
                {proposalMeta.label}
              </span>
            )}
            {pr.mergedRequestId && <button type="button" className="block text-left text-xs underline" onClick={() => navigate(`/admin/purchase-requests/${pr.mergedRequestId}`)}>Xem PR tổng hợp</button>}
            {!!pr.sourceRequestIds?.length && <p className="text-xs">Tổng hợp từ {pr.sourceRequestIds.length} PR</p>}
          </div>
        );
      },
    },
    {
      header: "Người lập phiếu",
      render: (pr: PurchaseRequest) => {
        if (isAggregatedRequest(pr)) return <span className="font-medium text-[var(--admin-ink)]">Yêu cầu tổng hợp</span>;
        if (hasAgentOrigin(pr)) {
          return <div className="flex flex-col gap-0.5">
            <span className="font-semibold text-[var(--admin-ink)]">AI Agent — {pr.aiGenerated ? "Tự động" : "Theo yêu cầu"}</span>
            {pr.requester?.name && <small className="text-xs text-[var(--admin-muted)]">{pr.requester.name}</small>}
          </div>;
        }
        if (pr.aiGenerated === true) {
          return <span className="font-medium text-[var(--admin-ink)]">AI Agent — Chưa xác minh nguồn</span>;
        }
        if (pr.aiGenerated === false && pr.items?.length && pr.items.every(item => item.originStatus === 'MANUAL')) {
          const name = pr.requester?.name?.trim();
          return <div className="flex flex-col gap-0.5">
            <span className="font-medium text-[var(--admin-ink)]">{name || (isAdmin ? "Chưa có tên người tạo" : "Thủ công")}</span>
            {(name || isAdmin) && <small className="text-xs text-[var(--admin-muted)]">Thủ công</small>}
          </div>;
        }
        return <span className="text-xs text-[var(--admin-muted)]">Chưa xác minh nguồn</span>;
      },
    },
    {
      header: "Thanh toán",
      render: (pr: PurchaseRequest) => (
        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-bold ${paymentStatusClassName(pr.paymentStatus)}`}>
          {paymentStatusLabel(pr.paymentStatus)}
        </span>
      ),
    },
    {
      header: "Ngày tạo",
      render: (pr: PurchaseRequest) => {
        const dateStr = pr.createdAt || pr.created_at || "";
        return <span className="text-xs text-slate-500">{dateStr ? formatDate(dateStr) : ""}</span>;
      },
    },
    {
      header: "Chi tiết",
      className: "text-right",
      render: (pr: PurchaseRequest) => (
        <button
          onClick={() => navigate(`/admin/purchase-requests/${pr.id}`)}
          className="rounded-lg p-1.5 text-slate-400 transition-all hover:bg-amber-50 hover:text-amber-800"
          title="Xem chi tiết"
        >
          <Eye size={15} />
        </button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && mergeIds.length > 0 && <section className="rounded-xl border p-4 space-y-3">
        <h3 className="font-semibold">Tổng hợp {mergeIds.length} PR — {selectedRequests[0]?.supplier?.name}</h3>
        <p className="text-sm">Xem trước nhu cầu; backend sẽ kiểm tra lại quy cách, giá và điều kiện mua.</p>
        {mergeLines.map((line, index) => <p key={index} className="text-sm">{line.name}: {line.quantity} {line.unit} × {line.price.toLocaleString("vi-VN")} đ</p>)}
        <p className="font-semibold">Tổng dự kiến: {mergeLines.reduce((sum, line) => sum + line.quantity * line.price, 0).toLocaleString("vi-VN")} đ</p>
        <textarea className="w-full rounded-lg border p-2" placeholder="Lý do tổng hợp" value={mergeReason} disabled={mergeBusy || !!mergeIntent || !!legacyMerge} onChange={e => setMergeReason(e.target.value)}/>
        <button type="button" className="rounded-lg border px-4 py-2" disabled={mergeBusy || !!mergeIntent} onClick={() => {setMergeIds([]);setLegacyMerge(null);setMergeReason("");}}>Bỏ chọn</button>
        <button type="button" className="rounded-lg bg-amber-800 px-4 py-2 text-white disabled:opacity-50" disabled={mergeBusy || mergeIds.length < 2 || !mergeReason.trim()} onClick={() => void submitMerge()}>{mergeBusy ? "Đang xử lý..." : mergeIntent ? "Xác minh lại" : "Tạo PR tổng hợp"}</button>
      </section>}
      {isAdmin && <div className="flex flex-wrap items-center gap-3">
        <button type="button" aria-pressed={!showAgent} className="rounded-xl border px-4 py-2 text-sm font-semibold" onClick={() => { setShowAgent(false); void fetchPRs(); }}>Yêu cầu nhập hàng</button>
        <button type="button" aria-pressed={showAgent} className="rounded-xl border px-4 py-2 text-sm font-semibold" onClick={() => { setShowAgent(true); setStatusFilter("ALL"); setSearch(""); }}>Đề xuất nhập hàng từ AI</button>
      </div>}
      {showAgent && isAdmin ? <div className="agent-workspace agent-operational space-y-4">
        <AgentPurchaseScanPanel aiProposal onComplete={() => void fetchPRs()} />
        <section className="agent-panel">
          <div className="agent-record-head"><h2>Yêu cầu nhập do AI Agent tạo</h2><button type="button" className="agent-outline" onClick={() => void fetchPRs()}>Tải lại</button></div>
          <p className="agent-intro">Danh sách chứng từ đã lưu, không phải dự báo hoặc đề xuất tham khảo.</p>
          {isLoading ? <Loading message="Đang tải yêu cầu nhập..." /> : error ? <p role="alert">{error}</p> : <DataTable columns={columns} data={filteredPRs.filter(pr => hasAgentOrigin(pr) || pr.aiGenerated === true)} searchPlaceholder="Tìm mặt hàng hoặc mã yêu cầu..." searchValue={search} onSearchChange={setSearch}/>}
        </section>
      </div> : <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm">
            <FileSpreadsheet size={14} className="text-amber-700" />
            <span className="font-semibold text-slate-700">{purchaseRequests.length} yêu cầu tổng</span>
          </div>
          {pendingCount > 0 && (
            <div className="flex animate-pulse items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm shadow-sm">
              <MailWarning size={14} className="text-amber-700" />
              <span className="font-semibold text-amber-800">{pendingCount} chờ phê duyệt</span>
            </div>
          )}
        </div>

        {(isAdmin || isStaff) && (
          <button
            onClick={handleOpenModal}
            className="flex items-center gap-2 rounded-xl bg-amber-800 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-amber-900"
          >
            <Plus size={16} />
            {isStaff ? 'Đề nghị nhập hàng khi chưa có nhà cung cấp' : 'Tạo yêu cầu nhập hàng'}
          </button>
        )}
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-800">{error}</div>}

      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            onClick={() => setStatusFilter(opt.value)}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-all duration-200 ${statusFilter === opt.value
              ? "bg-amber-800 text-white shadow-sm"
              : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              }`}
          >
            {opt.label}
            {opt.value === "PENDING" && pendingCount > 0 && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${statusFilter === "PENDING" ? "bg-white/30 text-white" : "bg-amber-100 text-amber-800"
                  }`}
              >
                {pendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {purchaseRequests.length === 0 ? (
        <EmptyState
          title="Không có yêu cầu nhập hàng"
          description="Chưa có yêu cầu nhập hàng. ADMIN có thể tạo thủ công hoặc xem đề xuất AI."
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredPRs}
          searchPlaceholder="Tìm theo tên mặt hàng..."
          searchValue={search}
          onSearchChange={setSearch}
        />
      )}
      </>}



      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 p-4">
              <h3 className="font-bold text-slate-800">Tạo yêu cầu nhập nguyên liệu</h3>
              <button onClick={handleCloseModal} className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600">
                <X size={20} />
              </button>
            </div>

            <div className="overflow-y-auto p-4">
              <form id="create-pr-form" onSubmit={handleSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-slate-700">
                    Nguyên liệu <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedProductId}
                    onChange={(e) => {
                      const newProductId = e.target.value;
                      setSelectedProductId(newProductId);
                      setSelectedSupplierId("");
                      setEligibility(null);
                      setEligibilityIngredient("");
                      if(newProductId && isAdmin) purchasingApi.eligibleSuppliers(newProductId)
                        .then(data=>{setEligibility(data);setEligibilityIngredient(newProductId);})
                        .catch(()=>toast.error("Không kiểm tra được nhà cung cấp. Vui lòng thử lại."));
                    }}
                    disabled={isFormLoading||uncertainCreate}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  >
                    <option value="">-- Chọn nguyên liệu --</option>
                    {products.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name} ({product.baseUnit || product.unit || ""})
                      </option>
                    ))}
                  </select>
                </div>

                {!isStaff&&!waitingForSupplier&&<div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-slate-700">
                    Nhà cung cấp <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={selectedSupplierId}
                    onChange={(e) => setSelectedSupplierId(e.target.value)}
                    disabled={isFormLoading||uncertainCreate||!eligibility}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  >
                    <option value="">-- Chọn nhà cung cấp --</option>
                    {suppliers.filter(supplier => eligibilityIngredient===selectedProductId &&
                      eligibility?.eligible.some(e=>e.supplierId===supplier.id)).map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                  </select>
                </div>}
                {waitingForSupplier&&<p className="rounded-lg border border-[var(--admin-line)] p-3 text-sm text-[var(--admin-ink)]">{isStaff?'Hệ thống sẽ kiểm tra nguyên liệu chưa có nhà cung cấp phù hợp trước khi lưu đề nghị.':'Chưa có nhà cung cấp phù hợp. Có thể lưu yêu cầu và bổ sung nhà cung cấp sau.'}</p>}

                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-slate-700">
                    Số lượng đề xuất <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    disabled={isFormLoading||uncertainCreate}
                    placeholder="Nhập số lượng"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
                {!waitingForSupplier&&<div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-slate-700">Đơn giá theo đơn vị mua (VND, nếu có)</label>
                  <input type="number" min="0" step="0.01" value={unitPrice} onChange={e=>setUnitPrice(e.target.value)}
                    disabled={isFormLoading||uncertainCreate} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm"/>
                </div>}
                {uncertainCreate&&<p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">Chưa xác định kết quả lưu yêu cầu. Vui lòng giữ nguyên thông tin và xác minh lại để tránh tạo trùng.</p>}

                <div className="flex flex-col gap-1.5">
                  <label className="text-sm font-semibold text-slate-700">{waitingForSupplier?'Lý do cần mua hàng (bắt buộc)':'Ghi chú'}</label>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    disabled={isFormLoading||uncertainCreate}
                    placeholder="Nhập ghi chú nếu có"
                    rows={3}
                    className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                  />
                </div>
              </form>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 bg-slate-50 p-4">
              <button
                type="button"
                onClick={handleCloseModal}
                disabled={isFormLoading||uncertainCreate}
                className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-200"
              >
                Hủy
              </button>
              <button
                type="submit"
                form="create-pr-form"
                disabled={isFormLoading}
                className="rounded-xl bg-amber-800 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-amber-900 disabled:opacity-50"
              >
                {isFormLoading ? "Đang xử lý..." : uncertainCreate ? "Xác minh lại yêu cầu" : waitingForSupplier ? "Lưu yêu cầu chờ nhà cung cấp" : "Tạo yêu cầu"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
