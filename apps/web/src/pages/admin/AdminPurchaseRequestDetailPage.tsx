import { schedulePageLoad } from "../../utils/schedulePageLoad";
type SuggestedSupplier = { supplierId: string; supplierName?: string; isPreferred?: boolean; leadTimeDays?: number; moq?: number; purchasePrice?: number };

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Ban, CheckCircle, Mail, Sparkles, PackageCheck, Send, X } from "lucide-react";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import { purchasingApi } from "../../api/purchasing.api";
import { agentWorkspaceApi } from "../../api/agentWorkspace.api";
import type { WorkflowRunEvidence } from "../../features/agent/agentWorkspace.types";
import { WorkflowEvidenceDetail } from "./AdminAgentWorkspacePage";
import { suppliersApi } from "../../api/suppliers.api";
import type { PurchaseRequest, PurchaseRequestEmailPreview } from "../../types/purchaseRequest.types";
import { formatDate } from "../../utils/formatDate";
import { Loading } from "../../components/common/Loading";
import { Button } from "../../components/common/Button";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { Modal } from "../../components/common/Modal";
import { getErrorMessage } from "../../api/client";
import { useToast } from "../../contexts/ToastContext";
import { systemSettingsApi } from "../../api/systemSettings.api";
import { useAuth } from "../../contexts/AuthContext";

type EmailModalMode = "edit" | "manual";

const normalizeEmailPreview = (
  pr: PurchaseRequest,
  preview: PurchaseRequestEmailPreview | null
): PurchaseRequestEmailPreview => ({
  to: pr.emailDraft?.to ?? preview?.to ?? preview?.emailTo ?? pr.emailTo ?? pr.supplierEmail ?? pr.supplier?.email,
  subject: pr.emailDraft?.subject ?? preview?.subject ?? preview?.emailSubject ?? pr.emailSubject,
  body: pr.emailDraft?.body ?? preview?.body ?? preview?.emailBody ?? pr.emailBody ?? pr.emailContent ?? pr.email_content,
  canSend: preview?.canSend,
  emailStatus:
    pr.emailDraft?.status ??
    preview?.emailStatus ??
    pr.emailStatus ??
    (pr.status === "SENT" || pr.emailSentAt || pr.sentAt ? "Đã gửi" : "Chưa gửi"),
  retryCount: preview?.retryCount ?? pr.retryCount,
  lastEmailError: preview?.lastEmailError ?? pr.lastEmailError,
  sentAt: preview?.sentAt ?? preview?.emailSentAt ?? pr.sentAt ?? pr.emailSentAt,
});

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
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-amber-200 bg-amber-50 text-amber-700";

const buildManualEmailSubject = (pr: PurchaseRequest, storeName: string): string => {
  if ((pr.items?.length ?? 0) > 1) return `Yêu cầu báo giá/đặt hàng sản phẩm cho ${storeName}`;
  return `Yêu cầu báo giá/đặt hàng ${getPrimaryProductName(pr)} - ${getQuantityDisplay(pr)}`;
};

const buildManualEmailItemsList = (pr: PurchaseRequest): string => {
  if (!pr.items?.length) return `- ${getPrimaryProductName(pr)}: ${getQuantityDisplay(pr)}`;

  return pr.items
    .map((item) => {
      const inventoryUnit = item.inventoryUnit ?? item.conversionTargetUnit;
      if (item.purchaseQuantity && item.purchaseUnit && item.conversionQuantity && item.conversionTargetUnit) {
        return [
          `- ${item.productName}: ${item.purchaseQuantity} ${item.purchaseUnit} = ${item.convertedQuantity ?? item.quantity} ${inventoryUnit ?? item.conversionTargetUnit}`,
          `  Quy cách: 1 ${item.purchaseUnit} = ${item.conversionQuantity} ${item.conversionTargetUnit}`,
        ].join("\n");
      }

      return `- ${item.productName}: ${item.quantity}${inventoryUnit ? ` ${inventoryUnit}` : ""}`;
    })
    .join("\n");
};

const buildManualEmailBody = (pr: PurchaseRequest, storeName: string): string => {
  const supplierName = pr.supplier?.name || "nhà cung cấp";

  return `Kính gửi ${supplierName},

${storeName} đang có nhu cầu đặt hàng/báo giá cho các sản phẩm sau:

${buildManualEmailItemsList(pr)}

Vui lòng hỗ trợ xác nhận:
- Khả năng cung ứng
- Đơn giá hiện tại
- Thời gian giao hàng dự kiến
- Điều kiện thanh toán nếu có

Nếu có thay đổi về quy cách đóng gói, số lượng tối thiểu hoặc thời gian giao hàng, vui lòng phản hồi lại để chúng tôi xác nhận trước khi đặt hàng chính thức.

Trân trọng,
${storeName}`;
};

export const AdminPurchaseRequestDetailPage: React.FC = () => <LegacyAdminPurchaseRequestDetailPage />;

const LegacyAdminPurchaseRequestDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { isStaff, isAdmin } = useAuth();
  const globalToast = useToast();
  const [pr, setPr] = useState<PurchaseRequest | null>(null);
  const [showAiEvidence, setShowAiEvidence] = useState(false);
  const [aiEvidence, setAiEvidence] = useState<{ prId: string; run: WorkflowRunEvidence | null; error: boolean } | null>(null);
  useEffect(() => {
    if (!showAiEvidence || !isAdmin || !id) return;
    let active = true;
    agentWorkspaceApi.workflowRuns().then(data => {
      if (active) setAiEvidence({ prId: id, run: data.runs.find(run =>
        run.reconciliation?.purchaseRequestIds.includes(id)) ?? null, error: false });
    }).catch(() => { if (active) setAiEvidence({ prId: id, run: null, error: true }); });
    return () => { active = false; };
  }, [showAiEvidence, isAdmin, id]);
  const [emailPreview, setEmailPreview] = useState<PurchaseRequestEmailPreview | null>(null);
  const [manualEmailDraft, setManualEmailDraft] = useState<PurchaseRequestEmailPreview | null>(null);
  const [storeName, setStoreName] = useState("Cafe Admin");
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
  const [isRejecting, setIsRejecting] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [emailModalMode, setEmailModalMode] = useState<EmailModalMode>("edit");
  const [editEmailTo, setEditEmailTo] = useState("");
  const [editEmailSubject, setEditEmailSubject] = useState("");
  const [editEmailBody, setEditEmailBody] = useState("");
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [suggestedSuppliers, setSuggestedSuppliers] = useState<SuggestedSupplier[]>([]);
  const [supplierCheck, setSupplierCheck] = useState<"unchecked" | "checking" | "valid" | "invalid">("unchecked");
  const [supplierConfirm, setSupplierConfirm] = useState(false);
  const [poConfirmOpen, setPoConfirmOpen] = useState(false);
  const [poBusy, setPoBusy] = useState(false);
  const [poUnknown, setPoUnknown] = useState(false);
  const [poError, setPoError] = useState("");
  const [createdPo, setCreatedPo] = useState<{ id: string; code: string } | null>(null);
  const poIntent = useRef<Parameters<typeof purchasingApi.createOrder>[0] | null>(null);
  const poWriteLock = useRef(false);

  const fetchEmailPreview = useCallback(
    async (request: PurchaseRequest) => {
      if (!id || (request.status !== "APPROVED" && request.status !== "SENT")) {
        setEmailPreview(null);
        return;
      }

      try {
        const preview = await purchaseRequestsApi.getEmailPreview(id);
        setEmailPreview(normalizeEmailPreview(request, preview));
      } catch {
        setEmailPreview(normalizeEmailPreview(request, null));
      }
    },
    [id]
  );

  const fetchPR = useCallback(async () => {
    if (!id) return;

    try {
      setIsLoading(true);
      const data = await purchaseRequestsApi.getPurchaseRequestById(id);
      setPr(data);
      await fetchEmailPreview(data);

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
      setEmailPreview(null);
    } finally {
      setIsLoading(false);
    }
  }, [fetchEmailPreview, id, globalToast, isStaff]);

  useEffect(() => {
    const cancelLoad = schedulePageLoad(fetchPR);
    if (!isStaff) {
      systemSettingsApi.getSetting('store.name').then(setting => {
        if (setting && setting.value) {
          setStoreName(setting.value);
        }
      }).catch(console.error);
    }
    return cancelLoad;
  }, [fetchPR, isStaff]);

  const emailDraft = useMemo(() => {
    if (!pr) return null;
    return manualEmailDraft ?? normalizeEmailPreview(pr, emailPreview);
  }, [emailPreview, manualEmailDraft, pr]);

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
      await fetchEmailPreview(updated);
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
    setPoError("");
    const supplierId = pr.supplierId ?? pr.supplier?.id;
    const items = pr.items ?? [];
    const ingredientIds = [...new Set(items.map(item => item.ingredientId).filter((key): key is string => !!key))];
    if (!supplierId || pr.supplier?.status === "INACTIVE" || !items.length ||
        items.some(item => !item.ingredientId)) {
      setSupplierCheck("invalid");
      setPoError("Yêu cầu chưa có nhà cung cấp hợp lệ hoặc có mặt hàng không thuộc kho nguyên liệu. Không thể tạo đơn mua bằng quy trình này.");
      return;
    }
    try {
      const reports = await Promise.all(ingredientIds.map(ingredientId => purchasingApi.eligibleSuppliers(ingredientId)));
      const eligible = reports.every(result => result.createPOAllowed &&
        result.eligible.some(entry => entry.supplierId === supplierId));
      setSupplierCheck(eligible ? "valid" : "invalid");
      if (!eligible) setPoError("Nhà cung cấp không còn hợp lệ hoặc thiếu quy cách nhập cho nguyên liệu. Hãy xử lý trước khi tạo đơn mua.");
    } catch {
      setSupplierCheck("invalid");
      setPoError("Không thể kiểm tra nhà cung cấp. Chưa tạo đơn mua; vui lòng thử lại khi kết nối ổn định.");
    }
  };

  const createPurchaseOrder = async () => {
    if (!id || !pr || !isAdmin || pr.status !== "APPROVED" ||
        supplierCheck !== "valid" || !supplierConfirm || createdPo || poWriteLock.current) return;
    if (poUnknown && !window.confirm(
      "Kết quả trước chưa xác định. Chỉ kiểm tra lại bằng đúng mã yêu cầu cũ, không tạo mã mới. Tiếp tục?"
    )) return;
    poWriteLock.current = true;
    setPoBusy(true);
    setPoError("");
    const body = poIntent.current ?? {
      requestId: crypto.randomUUID(), purchaseRequestId: id, currency: "VND" as const
    };
    poIntent.current = body;
    try {
      const current = await purchaseRequestsApi.getPurchaseRequestById(id);
      if (current.status !== "APPROVED" ||
          (current.supplierId ?? current.supplier?.id) !== (pr.supplierId ?? pr.supplier?.id)) {
        setPr(current);
        setSupplierCheck("unchecked");
        setSupplierConfirm(false);
        setPoUnknown(false);
        poIntent.current = null;
        setPoError("Yêu cầu hoặc nhà cung cấp đã thay đổi. Kiểm tra lại trước khi lập đơn mua.");
        return;
      }
      const response = await purchasingApi.createOrder(body);
      setCreatedPo({ id: response.order.id, code: response.order.code });
      setPoUnknown(false);
      poIntent.current = null;
      setPoConfirmOpen(false);
      globalToast.success("Đã tạo đơn mua. Mở đơn để tiếp tục quản lý giao hàng và nhập kho.");
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      const ambiguous = !status || status === 408 || status >= 500;
      setPoUnknown(ambiguous);
      if (!ambiguous) poIntent.current = null;
      setPoError(ambiguous
        ? "Chưa xác minh được kết quả tạo đơn mua. Không tạo mã mới; hãy đối soát chứng từ, hoặc xác minh lại với cùng mã yêu cầu."
        : status === 409
          ? "Yêu cầu không đủ điều kiện hoặc đã có đơn mua đang xử lý. Không tạo trùng; hãy đối chiếu tại Đơn mua & nhập hàng."
          : "Không thể tạo đơn mua. Kiểm tra trạng thái yêu cầu và nhà cung cấp rồi thử lại.");
      setPoConfirmOpen(false);
    } finally {
      setPoBusy(false);
      poWriteLock.current = false;
    }
  };
  const openReceiveModal = () => {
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

    for (const item of pr?.items || []) {
       if (receivedQuantities[item.id] > 0) {
          const itemBatches = receivedBatches[item.id] || [];
          const totalBatchQty = itemBatches.reduce((acc, b) => acc + (b.quantity || 0), 0);
          if (totalBatchQty !== receivedQuantities[item.id]) {
             globalToast.error(`Tổng số lượng các lô của sản phẩm "${item.productName}" phải bằng đúng số lượng nhận (${receivedQuantities[item.id]}).`);
             return;
          }
          for (const b of itemBatches) {
             if (!b.expirationDate) {
                 globalToast.error(`Vui lòng nhập Hạn sử dụng cho tất cả các lô của "${item.productName}".`);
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
      const items = pr?.items?.map((item) => ({
        purchaseRequestItemId: item.id,
        receivedQuantity: receivedQuantities[item.id] || 0,
        batches: (receivedBatches[item.id] || []).map((b) => ({
            batchCode: b.batchCode.trim() || undefined,
            expirationDate: new Date(b.expirationDate).toISOString(),
            quantity: b.quantity
        }))
      })).filter((item) => item.receivedQuantity > 0) || [];

      if (items.length === 0) {
        globalToast.error("Chưa có sản phẩm nào được nhập số lượng.");
        setIsReceiving(false);
        return;
      }

      const res = await purchaseRequestsApi.receivePurchaseRequest(id!, {
        notes: "Admin nhận hàng",
        items
      });
      
      const productName = pr ? getPrimaryProductName(pr) : "Sản phẩm";

      if (res.purchaseRequest.status === "RECEIVED") {
         globalToast.success("Nhận hàng thành công. Tồn kho đã được cập nhật.");
         globalToast.success("Đã nhận đủ hàng", `Đã cập nhật tồn kho cho sản phẩm ${productName}.`, `/admin/purchase-requests/${id}`);
      } else {
         globalToast.success("Đã nhận một phần. Tồn kho đã cộng.");
         globalToast.success("Đã nhận một phần", `Tồn kho đã cộng cho sản phẩm ${productName}.`, `/admin/purchase-requests/${id}`);
      }

      globalToast.success("Đã nhận hàng và cập nhật tồn kho. Trạng thái thanh toán: Chưa thanh toán.");

      if (!res.isStockSafe) {
         globalToast.warning("Tồn kho vẫn thấp", `Sản phẩm ${productName} vẫn dưới ngưỡng an toàn.`, `/admin/purchase-requests/${id}`);
      }

      fetchPR();
      setShowConfirmReceive(false);
    } catch (err) {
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
      const updated = await purchaseRequestsApi.rejectPurchaseRequest(id, { reason: rejectReason.trim() });
      setPr(updated);
      setShowRejectModal(false);
      setRejectReason("");
      setEmailPreview(null);
      globalToast.success(isPending ? "Từ chối yêu cầu thành công." : "Huỷ yêu cầu thành công.");
    } catch (err) {
      globalToast.error(getErrorMessage(err) || (isPending ? "Không thể từ chối yêu cầu, vui lòng thử lại." : "Không thể huỷ yêu cầu, vui lòng thử lại."));
    } finally {
      setIsRejecting(false);
    }
  };

  const openEmailModal = (mode: EmailModalMode = "edit") => {
    if (!pr) return;

    setEmailModalMode(mode);
    setEditEmailTo(emailDraft?.to || pr.supplier?.email || "");
    setEditEmailSubject(emailDraft?.subject?.trim() || buildManualEmailSubject(pr, storeName));
    setEditEmailBody(emailDraft?.body?.trim() || buildManualEmailBody(pr, storeName));
    setShowEmailModal(true);
  };

  const handleEmailModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !pr) return;

    if (!editEmailTo.trim()) {
      globalToast.error("Vui lòng nhập email người nhận.");
      return;
    }
    if (!editEmailSubject.trim()) {
      globalToast.error("Vui lòng nhập tiêu đề email.");
      return;
    }
    if (!editEmailBody.trim()) {
      globalToast.error("Vui lòng nhập nội dung email.");
      return;
    }

    if (!canSendEmail) {
      setManualEmailDraft({
        to: editEmailTo.trim(),
        subject: editEmailSubject.trim(),
        body: editEmailBody.trim(),
        emailStatus: emailDraft?.emailStatus || "Chưa gửi",
      });
      setShowEmailModal(false);
      globalToast.info("Đã lưu tạm nội dung email trên màn hình. Chỉ yêu cầu đã duyệt và chưa gửi mới được gửi email.");
      return;
    }

    setIsSendingEmail(true);
    globalToast.info("Đang gửi email đặt hàng...");

    try {
      const updated = await purchaseRequestsApi.sendEmail(id, {
        to: editEmailTo.trim(),
        subject: editEmailSubject.trim(),
        body: editEmailBody.trim(),
      });
      setPr((current) =>
        current
          ? {
              ...current,
              ...updated,
              supplier: updated.supplier ?? current.supplier,
              items: updated.items ?? current.items,
              product: updated.product ?? current.product,
              emailDraft: {
                to: editEmailTo.trim(),
                subject: editEmailSubject.trim(),
                body: editEmailBody.trim(),
                status: "Đã gửi",
              },
            }
          : updated
      );
      setManualEmailDraft(null);
      setShowEmailModal(false);
      globalToast.success("Gửi email đặt hàng thành công.");
      await fetchEmailPreview(updated);
    } catch (err) {
      globalToast.error(getErrorMessage(err) || "Không thể gửi email đặt hàng, vui lòng thử lại.");
    } finally {
      setIsSendingEmail(false);
    }
  };

  if (isLoading) return <Loading message="Đang tải chi tiết yêu cầu..." />;

  if (!pr) {
    return (
      <div className="mx-auto my-12 max-w-xl rounded-xl border border-slate-200 bg-slate-50 p-8 text-center">
        
        <p className="font-semibold text-slate-700">Yêu cầu không tồn tại.</p>
        <Link to="/admin/purchase-requests" className="mt-4 inline-block">
          <Button variant="outline">Quay lại danh sách</Button>
        </Link>
      </div>
    );
  }

  const isPending = pr.status === "PENDING";
  const isApproved = pr.status === "APPROVED";
  const isRejected = pr.status === "REJECTED";
  const isSent = pr.status === "SENT" || emailDraft?.emailStatus === "SENT" || emailDraft?.emailStatus === "Đã gửi";
  const hasUsableEmailDraft = Boolean(emailDraft?.subject?.trim()) && Boolean(emailDraft?.body?.trim());
  const canSendEmail = isApproved && !isSent && pr.supplier?.status !== "INACTIVE";
  const canEditEmailDraft = hasUsableEmailDraft;
  const canInputManualEmail = !hasUsableEmailDraft && !isRejected && !isSent;
  const canShowEmailBlock =
    canEditEmailDraft ||
    canInputManualEmail ||
    Boolean(emailDraft?.to || emailDraft?.subject || emailDraft?.body || emailDraft?.emailStatus);
  const createdDate = pr.createdAt || pr.created_at || "";
  const aiReasonText = pr.agentExplanation || pr.displayReasoning || pr.aiReason || pr.ai_reason || pr.reason || "AI Agent đề xuất nhập hàng dựa trên hao hụt kho.";
  const suggestedQty = pr.suggestedQuantity ?? pr.suggested_quantity ?? 0;
  const invUnit = pr.inventoryUnit ?? pr.conversionTargetUnit;
  const hasPurchaseConversion = Boolean(pr.purchaseQuantity && pr.purchaseUnit && invUnit);
  const paymentStatus = pr.paymentStatus ?? "UNPAID";
  const isReceivedForPayment = pr.status === "RECEIVED" || pr.status === "COMPLETED";
  const canMarkPaid = !isStaff && isReceivedForPayment && paymentStatus === "UNPAID";

  const supplierEmail = pr.supplier?.email?.trim() || "";
  const isSupplierEmailEmpty = !supplierEmail;
  const isSupplierEmailInvalid = !isSupplierEmailEmpty && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supplierEmail);
  const hasEmailError = isSupplierEmailEmpty || isSupplierEmailInvalid;
  const emailErrorMessage = isSupplierEmailEmpty 
    ? "Nhà cung cấp chưa có email. Vui lòng cập nhật email nhà cung cấp trước khi gửi." 
    : "Email nhà cung cấp không hợp lệ.";

  const isPendingDelete = pr.items?.some(item => !!item.productPendingDelete);

  const isReceiveFormValid = pr?.items?.every(item => {
    const remaining = (item.quantity || 0) - (item.quantityReceived || 0);
    if (remaining <= 0) return true;
    
    const totalReceivedInput = receivedQuantities[item.id] || 0;
    if (totalReceivedInput <= 0) return false;
    
    const batches = receivedBatches[item.id] || [];
    const sumBatches = batches.reduce((sum, b) => sum + (b.quantity || 0), 0);
    
    if (sumBatches !== totalReceivedInput) return false;
    
    const hasInvalidBatches = batches.some(b => !b.expirationDate || (b.quantity || 0) <= 0);
    if (hasInvalidBatches) return false;
    
    return true;
  }) ?? false;

  return (
    <div className="flex flex-col gap-6">
      

      <Link
        to="/admin/purchase-requests"
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft size={16} /> Quay lại danh sách yêu cầu
      </Link>

      <div className="flex flex-col gap-6 rounded-3xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-black text-slate-800">Yêu cầu nhập hàng #{pr.id.slice(-8).toUpperCase()}</h3>
            <span className="mt-1 block text-xs text-slate-400">
              Ngày đề xuất: {createdDate ? formatDate(createdDate) : ""}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {isPendingDelete && (
              <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700">
                Sản phẩm chờ xoá
              </span>
            )}
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold shadow-sm ${
              pr.status === "COMPLETED" ? "bg-emerald-100 text-emerald-800 border border-emerald-200" :
              pr.status === "RECEIVED" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" :
              pr.status === "REJECTED" || (pr.status as string) === "CANCELLED" ? "bg-rose-50 text-rose-700 border border-rose-200" :
              pr.status === "SENT" ? ((pr.items?.[0]?.quantityReceived || 0) > 0 ? "bg-indigo-50 text-indigo-700 border border-indigo-200" : "bg-blue-50 text-blue-700 border border-blue-200") :
              pr.status === "APPROVED" ? "bg-indigo-50 text-indigo-700 border border-indigo-200" :
              "bg-amber-100 text-amber-800 border border-amber-200"
            }`}>
              {pr.status === "COMPLETED" ? "Hoàn thành" : 
               pr.status === "RECEIVED" ? "Đã nhận hàng" : 
               pr.status === "REJECTED" || (pr.status as string) === "CANCELLED" ? "Đã huỷ/Từ chối" :
               pr.status === "SENT" ? ((pr.items?.[0]?.quantityReceived || 0) > 0 ? "Đã nhận một phần" : "Đã gửi email") : 
               pr.status === "APPROVED" ? "Đã duyệt" : 
               "Chờ duyệt"}
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${getPaymentStatusClassName(paymentStatus)}`}>
              {getPaymentStatusLabel(paymentStatus)}
            </span>
            {isSent && pr.status !== "RECEIVED" && pr.status !== "COMPLETED" && !isPendingDelete && (
                <Button onClick={openReceiveModal} className="border-none bg-emerald-600 text-white hover:bg-emerald-700">
                  <PackageCheck size={14} className="mr-1.5" /> Đã nhận hàng
                </Button>
            )}
          </div>
        </div>

        {isPendingDelete && (
          <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700 w-full mb-4">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="block mb-1 text-base font-bold">Sản phẩm đang chờ xoá</span>
              <span className="block mb-2">Không thể tiếp tục xử lý yêu cầu nhập hàng vì sản phẩm đang chờ xoá. Vui lòng khôi phục sản phẩm hoặc huỷ/từ chối yêu cầu này.</span>
              <Link to="/admin/products" className="underline font-bold hover:text-rose-800">
                Khôi phục sản phẩm hoặc huỷ yêu cầu nhập hàng.
              </Link>
            </div>
          </div>
        )}
      </div>

      {isAdmin && (isPending || isApproved || createdPo) && (
        <section aria-label="Quy trình duyệt và đặt mua" className="space-y-4 border-y border-[var(--admin-line)] py-5">
          <div>
            <h3 className="text-lg font-semibold text-[var(--admin-ink)]">Từ yêu cầu đến đơn mua</h3>
            <p className="mt-1 text-sm text-[var(--admin-muted)]">
              Thực hiện ba bước ngay tại đây. Duyệt yêu cầu không tự đặt hàng, không gửi email và không tăng tồn kho.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {([
              { step: "01", title: "ADMIN duyệt yêu cầu", done: !isPending, active: isPending },
              { step: "02", title: "Xác nhận nhà cung cấp", done: supplierCheck === "valid" && supplierConfirm, active: isApproved && !createdPo },
              { step: "03", title: "Tạo đơn mua", done: !!createdPo, active: isApproved && !createdPo },
            ] as const).map(step => (
              <div key={step.step} className="flex items-start gap-3 border-t border-[var(--admin-line)] pt-3">
                <span className="text-sm font-semibold text-[var(--admin-accent)]">{step.step}</span>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-[var(--admin-ink)]">{step.title}</div>
                  <div className="text-xs text-[var(--admin-muted)]">
                    {step.done ? "Đã hoàn thành" : step.active ? "Đang thực hiện" : "Chưa đến bước"}
                  </div>
                </div>
              </div>
            ))}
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
                    Theo quy tắc hiện tại, nhà cung cấp được chọn trước khi duyệt PR. Bước này kiểm tra và xác nhận lại; không tự đổi nhà cung cấp sau phê duyệt.
                  </p>
                </div>
                <button type="button" onClick={() => { void checkApprovedSupplier(); }}
                  disabled={supplierCheck === "checking" || poBusy || poUnknown}
                  className="rounded-md border border-[var(--admin-line)] px-4 py-2 text-sm font-semibold text-[var(--admin-ink)] transition-colors hover:bg-[var(--admin-soft)] disabled:opacity-50">
                  {supplierCheck === "checking" ? "Đang kiểm tra..." : supplierCheck === "valid" ? "Kiểm tra lại" : "Bước 2 · Kiểm tra nhà cung cấp"}
                </button>
              </div>
              {supplierCheck === "valid" && (
                <label className="flex cursor-pointer items-start gap-3 text-sm text-[var(--admin-ink)]">
                  <input type="checkbox" checked={supplierConfirm} onChange={event => setSupplierConfirm(event.target.checked)}
                    disabled={poBusy || poUnknown} className="mt-1 accent-[var(--admin-primary)]" />
                  Tôi xác nhận chọn nhà cung cấp trên cho đơn mua này; đã đối chiếu nguyên liệu và quy cách nhập.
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
                  disabled={supplierCheck !== "valid" || !supplierConfirm || poBusy || isPendingDelete}
                  onClick={() => setPoConfirmOpen(true)}
                  className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] disabled:cursor-not-allowed disabled:opacity-50">
                  Bước 3 · Xem lại và tạo đơn mua
                </button>
              )}
            </div>
          )}
          {createdPo && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--admin-line)] pt-3">
              <p className="text-sm font-semibold text-[var(--admin-ink)]">
                Đã tạo đơn mua {createdPo.code}. Chưa nhận hàng vào kho.
              </p>
              <Link to={"/admin/purchasing?po=" + encodeURIComponent(createdPo.id)}
                className="rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]">
                Xem đơn mua và tiếp tục nhận hàng
              </Link>
            </div>
          )}
        </section>
      )}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="flex flex-col gap-6 rounded-3xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8">
          <div className="grid grid-cols-2 gap-4 text-center sm:grid-cols-3">
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Nguyên liệu đề xuất</span>
            <strong className="mt-1 block truncate text-sm text-slate-800">{getPrimaryProductName(pr)}</strong>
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

          <div className="col-span-2 rounded-xl border border-slate-100 bg-slate-50 p-4 sm:col-span-1">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Nhà cung cấp đề xuất</span>
            <strong className="mt-1 block truncate text-sm text-slate-800">{pr.supplier?.name || "Chưa chọn"}</strong>
          </div>
        </div>

        {pr.items && pr.items.length > 0 && (
          <div className="overflow-hidden rounded-2xl border border-slate-100">
            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Danh sách nguyên liệu đặt nhập</h4>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left">
                    <th className="px-5 py-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">Nguyên liệu</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-400">SL đề xuất</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-400">Đơn giá</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold uppercase tracking-wider text-slate-400">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  {pr.items.map((item) => {
                    const hasConv = Boolean(item.purchaseQuantity && item.purchaseUnit && item.inventoryUnit);
                    const itemInvUnit = item.inventoryUnit ?? item.conversionTargetUnit;
                    return (
                      <tr key={item.id} className="border-b border-slate-50 transition-colors hover:bg-slate-50/60">
                        <td className="px-5 py-3">
                          <span className="font-semibold text-slate-800">{item.productName}</span>
                          {item.productSku && <span className="ml-2 font-mono text-[11px] text-slate-400">{item.productSku}</span>}
                        </td>
                        <td className="px-5 py-3 text-right">
                          {hasConv ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="font-bold text-amber-800">
                                {item.purchaseQuantity} {item.purchaseUnit}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                = {item.convertedQuantity ?? item.quantity} {itemInvUnit}
                              </span>
                            </div>
                          ) : (
                            <span className="font-bold text-amber-800">
                              {item.quantity}
                              {itemInvUnit ? ` ${itemInvUnit}` : ""}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right text-slate-600">
                          {item.unitPrice != null ? `${item.unitPrice.toLocaleString("vi-VN")} đ` : "-"}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-slate-800">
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
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
              <h4 className="text-sm font-bold text-slate-800">Thanh toán nhà cung cấp</h4>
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
            <Sparkles size={14} className="text-[var(--admin-accent)]" /> Giải thích lý do từ AI Agent
          </h4>
          <p className="whitespace-pre-line break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-[var(--admin-ink)]">{aiReasonText}</p>
          {isAdmin && pr.items?.some(item => !!item.ingredientId) && <div className="space-y-2">
            <p className="text-xs">Nội dung trên là giải thích tại thời điểm lập yêu cầu. Kiểm tra phân tích mới nhất có liên kết với yêu cầu này trước khi điều chỉnh.</p>
            <Button variant="outline" onClick={() => { setAiEvidence(null); setShowAiEvidence(true); }}>
              <Sparkles size={14} className="mr-1.5" /> Xem đề xuất AI Agent
            </Button>
          </div>}
          <Modal isOpen={showAiEvidence && isAdmin} onClose={() => setShowAiEvidence(false)} title="Đề xuất và bằng chứng đối chiếu của AI Agent" size="lg">
            {aiEvidence?.prId !== id ? <p>Đang tải bằng chứng đã lưu…</p> :
              aiEvidence?.run ? <div className="agent-workspace"><WorkflowEvidenceDetail run={aiEvidence.run} /></div> :
              <div className="space-y-3"><p>{aiEvidence?.error ? "Không tải được bằng chứng hoặc không có quyền truy cập." : "Chưa có phiên phân tích trong 30 bản ghi gần nhất liên kết với yêu cầu nhập hàng này."}</p>
                <Link to="/admin/agent"><Button variant="outline">Mở Trung tâm AI Agent để phân tích</Button></Link></div>}
          </Modal>
        </div>



        {pr.supplier?.status === 'INACTIVE' && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 mb-2 flex items-start gap-3 mt-4">
            <Ban className="text-rose-500 shrink-0 mt-0.5" size={20} />
            <div>
              <h4 className="font-bold text-rose-800 text-sm">Nhà cung cấp đã ngừng hoạt động</h4>
              <p className="text-rose-700 text-sm mt-1">
                Nhà cung cấp của yêu cầu này hiện đã bị tắt. Mở lại nhà cung cấp, đổi nhà cung cấp hoặc từ chối yêu cầu này.
              </p>
            </div>
          </div>
        )}

        {pr.supplier?.status === 'INACTIVE' && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 mb-2 mt-2">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="text-blue-600" size={18} />
              <h4 className="font-bold text-blue-900 text-sm">AI Agent đề xuất nhà cung cấp thay thế</h4>
            </div>
            
            {suggestedSuppliers.length > 0 ? (
              <div className="space-y-3">
                {suggestedSuppliers.map((sp, idx: number) => (
                  <div key={idx} className="flex items-center justify-between bg-white border border-blue-100 rounded-lg p-3">
                    <div>
                      <strong className="block text-sm text-slate-800 flex items-center gap-2">
                        {sp.supplierName}
                        {sp.isPreferred && <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-[10px] font-bold rounded uppercase">Ưu tiên</span>}
                      </strong>
                      <div className="flex items-center gap-4 mt-1 text-xs text-slate-500">
                        {sp.purchasePrice !== undefined && sp.purchasePrice > 0 && <span>Giá nhập: <strong className="text-slate-700">{sp.purchasePrice.toLocaleString()}đ</strong></span>}
                        {sp.leadTimeDays !== undefined && sp.leadTimeDays > 0 && <span>Giao hàng: <strong className="text-slate-700">{sp.leadTimeDays} ngày</strong></span>}
                        {sp.moq !== undefined && sp.moq > 0 && <span>MOQ: <strong className="text-slate-700">{sp.moq}</strong></span>}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-slate-400 block mb-1">Đổi nhà cung cấp chưa hỗ trợ tự động</span>
                    </div>
                  </div>
                ))}
                <p className="text-xs text-blue-800 mt-2 bg-blue-100/50 p-2 rounded">
                  Chức năng đổi nhà cung cấp trực tiếp chưa được bật. Admin có thể huỷ yêu cầu cũ và tạo yêu cầu mới với nhà cung cấp đang hoạt động ở mục Quản lý tồn kho.
                </p>
              </div>
            ) : (
              <p className="text-sm text-blue-800">
                Không có nhà cung cấp đang hoạt động thay thế. Vui lòng mở lại nhà cung cấp hiện tại hoặc gán thêm nhà cung cấp mới cho sản phẩm này.
              </p>
            )}
          </div>
        )}
        </div>

        <div className="flex flex-col gap-6 rounded-3xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8 lg:sticky lg:top-6">
          {canShowEmailBlock && (
          <div className="overflow-hidden rounded-2xl border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
              <h4 className="flex items-center gap-2 text-sm font-bold text-slate-800">
                <Mail size={16} className="text-amber-800" /> {hasUsableEmailDraft ? "Email đặt hàng do Agent đề xuất" : "Email đặt hàng"}
              </h4>
              {!isStaff && (canEditEmailDraft || canInputManualEmail) && (
                <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                  {canEditEmailDraft ? (
                    <>
                      {isPendingDelete ? (
                        <Button
                          variant="outline"
                          disabled
                          title="Không thể gửi email vì sản phẩm đang chờ xoá."
                          className="flex-1 sm:flex-none opacity-50 cursor-not-allowed bg-rose-100 text-rose-800 border-rose-200"
                        >
                          Gửi email (Chờ xoá)
                        </Button>
                      ) : pr.supplier?.status === "INACTIVE" ? (
                        <Button
                          variant="primary"
                          disabled
                          title="Không thể gửi email vì nhà cung cấp đang bị tắt."
                          className="flex-1 sm:flex-none opacity-50 cursor-not-allowed"
                        >
                          Gửi email (Đã tắt)
                        </Button>
                      ) : hasEmailError ? (
                        <Button
                          variant="primary"
                          disabled
                          title={emailErrorMessage}
                          className="flex-1 sm:flex-none opacity-50 cursor-not-allowed bg-rose-100 text-rose-800 border-rose-200"
                        >
                          Gửi email (Lỗi Email)
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          onClick={() => openEmailModal(canEditEmailDraft ? "edit" : "manual")}
                          className="flex-1 sm:flex-none"
                        >
                          {canEditEmailDraft ? "Xem & Gửi email" : "Gửi email cho nhà cung cấp"}
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => openEmailModal("manual")}>
                      Nhập email thủ công
                    </Button>
                  )}
                </div>
              )}
              {isSent && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                  Đã gửi email
                </span>
              )}
              {hasEmailError && (
                 <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700 mt-2 w-full">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <span className="block mb-1">{emailErrorMessage}</span>
                      <Link to="/admin/suppliers" className="underline font-bold hover:text-rose-800">Cập nhật email nhà cung cấp tại đây</Link>
                    </div>
                 </div>
              )}
            </div>

            <div className="grid gap-4 p-5 text-sm">
              {hasUsableEmailDraft && emailDraft ? (
                <>
                  <EmailField label="Người nhận" value={emailDraft.to || "Nhà cung cấp chưa có email."} />
                  <EmailField label="Tiêu đề" value={emailDraft.subject || "Chưa có email đề xuất."} />
                  <EmailField label="Trạng thái email" value={emailDraft.emailStatus || "Chưa gửi"} />
                  {emailDraft.sentAt && <EmailField label="Thời gian gửi" value={formatDate(emailDraft.sentAt)} />}
                  {emailDraft.lastEmailError && <EmailField label="Lỗi gửi gần nhất" value={emailDraft.lastEmailError} />}
                  {isPending && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">
                      Cần duyệt yêu cầu trước khi gửi email cho nhà cung cấp.
                    </div>
                  )}
                  <div>
                    <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-400">
                      Nội dung email
                    </span>
                    <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-700">
                      {emailDraft.body}
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                  Chưa có email đề xuất. Admin có thể nhập email thủ công trước khi gửi.
                </div>
              )}
            </div>
          </div>
        )}

        {!isStaff && (isPending || isApproved || isSent) && (
          <div className="flex flex-col gap-3">
            <Button onClick={() => setShowRejectModal(true)} variant="outline" className="w-full justify-center border-rose-200 text-rose-600 hover:bg-rose-50">
              <Ban size={14} className="mr-1.5" /> {isPending ? "Từ chối yêu cầu" : "Huỷ yêu cầu"}
            </Button>
          </div>
        )}
        </div>
      </div>

      {showConfirmReceive && (
        <Modal isOpen={true} onClose={() => setShowConfirmReceive(false)} title="Xác nhận đã nhận hàng" size="md">
          <form onSubmit={handleReceive} className="space-y-4">
            {pr?.items?.map(item => {
              const total = item.quantity || 0;
              const received = item.quantityReceived || 0;
              const remaining = total - received;
              const invUnit = item.inventoryUnit ?? item.conversionTargetUnit ?? "Đơn vị";

              return (
                <div key={item.id} className="mb-4">
                  <div className="bg-white p-3 rounded-lg border border-slate-200 text-sm mb-3">
                    <div className="grid grid-cols-[130px_1fr] gap-y-2 items-center">
                      <span className="text-slate-500">Sản phẩm:</span>
                      <span className="font-medium">{item.productName || "Sản phẩm"}</span>
                      
                      <span className="text-slate-500">Nhà cung cấp:</span>
                      <span className="font-medium">{pr?.supplier?.name}</span>
                      
                      <span className="text-slate-500">Yêu cầu nhập:</span>
                      <span className="font-medium">{(pr?.purchaseQuantity ?? item.purchaseQuantity) || (pr?.suggestedQuantity ?? total)} {(pr?.purchaseUnit ?? item.purchaseUnit) || invUnit}</span>

                      {Boolean(item.purchaseQuantity && item.purchaseUnit && item.inventoryUnit) && (
                        <>
                          <span className="text-slate-500">Quy cách:</span>
                          <span className="font-medium">1 {item.purchaseUnit} = {item.conversionQuantity} {invUnit}</span>
                        </>
                      )}
                      
                      <span className="text-slate-500">Tổng cần nhập kho:</span>
                      <span className="font-medium">{total} {invUnit}</span>

                      <span className="text-slate-500">Đã nhận:</span>
                      <span className="font-medium text-emerald-600">{received} {invUnit}</span>

                      <span className="text-slate-500">Còn lại:</span>
                      <span className="font-medium text-amber-600">{remaining} {invUnit}</span>
                    </div>
                  </div>

                  {remaining > 0 ? (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-slate-700">Tổng số lượng thực nhận ({invUnit})</label>
                      <input
                        type="number"
                        min="1"
                        max={remaining}
                        value={receivedQuantities[item.id] === undefined ? "" : receivedQuantities[item.id]}
                        onChange={(e) => setReceivedQuantities({ ...receivedQuantities, [item.id]: parseInt(e.target.value) || 0 })}
                        className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20 mb-3"
                        required
                      />

                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <div className="mb-2 flex items-center justify-between">
                          <label className="text-xs font-bold uppercase text-slate-500">Chi tiết Lô hàng</label>
                          <button
                            type="button"
                            className="text-xs font-bold text-amber-700 hover:text-amber-900 underline"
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
                           <div key={batch.id} className="flex gap-2 items-start mb-2 bg-white p-2 rounded border border-slate-100">
                              <div className="flex-1">
                                <label className="block text-[10px] text-slate-400 font-semibold mb-1">Mã lô (Tùy chọn)</label>
                                <input
                                   type="text"
                                   value={batch.batchCode}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].batchCode = e.target.value;
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   placeholder="Để trống để tự động sinh mã (BATCH_YYMMDD_XXX)"
                                   className="block w-full rounded border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              <div className="flex-1">
                                <label className="block text-[10px] text-slate-400 font-semibold mb-1">Hạn sử dụng (*)</label>
                                <input
                                   type="date"
                                   required
                                   value={batch.expirationDate}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].expirationDate = e.target.value;
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="block w-full rounded border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              <div className="w-20">
                                <label className="block text-[10px] text-slate-400 font-semibold mb-1">SL (*)</label>
                                <input
                                   type="number"
                                   required
                                   min="1"
                                   value={batch.quantity}
                                   onChange={(e) => {
                                      const newB = [...receivedBatches[item.id]];
                                      newB[idx].quantity = parseInt(e.target.value) || 0;
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="block w-full rounded border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-amber-700"
                                />
                              </div>
                              {receivedBatches[item.id].length > 1 && (
                                <button
                                   type="button"
                                   onClick={() => {
                                      const newB = receivedBatches[item.id].filter((_, i) => i !== idx);
                                      setReceivedBatches({ ...receivedBatches, [item.id]: newB });
                                   }}
                                   className="mt-4 p-1 text-rose-500 hover:bg-rose-50 rounded"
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
                           if (totalReceivedInput > 0 && sumBatches !== totalReceivedInput) {
                             return (
                               <div className="mt-3 text-xs text-rose-600 font-medium bg-rose-50 p-2 rounded border border-rose-200">
                                 Tổng số lượng các lô ({sumBatches}) chưa khớp với tổng thực nhận ({totalReceivedInput}). Vui lòng kiểm tra lại.
                               </div>
                             );
                           }
                           return null;
                        })()}
                      </div>
                    </div>
                  ) : (
                    <div className="p-2 bg-emerald-50 text-emerald-700 text-sm rounded-lg border border-emerald-200">
                      Sản phẩm này đã được nhận đủ.
                    </div>
                  )}
                </div>
              );
            })}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="outline" onClick={() => setShowConfirmReceive(false)}>
                Hủy
              </Button>
              <Button 
                type="submit" 
                variant="primary" 
                className={`text-white border-none ${(!isReceiveFormValid || isReceiving) ? 'bg-emerald-600/60 cursor-not-allowed hover:bg-emerald-600/60' : 'bg-emerald-600 hover:bg-emerald-700'}`} 
                isLoading={isReceiving}
                disabled={!isReceiveFormValid || isReceiving}
              >
                Xác nhận nhận hàng
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {showConfirmPayment && (
        <Modal isOpen={true} onClose={() => setShowConfirmPayment(false)} title="Đánh dấu đã thanh toán" size="sm">
          <form onSubmit={handleMarkPaid} className="space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
              Xác nhận đã thanh toán cho nhà cung cấp sau khi nhận hàng.
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Ghi chú thanh toán</label>
              <textarea
                rows={3}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Ví dụ: Đã thanh toán tiền mặt"
                className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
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
              <p><strong>Nguyên liệu:</strong> {pr.items?.map(item => item.productName + " (" + item.quantity + ")").join(", ") || "Không có"}</p>
            </div>
            <p className="text-xs leading-relaxed text-[var(--admin-muted)]">
              Thao tác này chỉ tạo chứng từ đơn mua. Chưa gửi đơn cho nhà cung cấp và chưa nhập hàng vào kho.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={poBusy} onClick={() => setPoConfirmOpen(false)}
                className="rounded-md border border-[var(--admin-line)] px-4 py-2.5 font-semibold hover:bg-[var(--admin-soft)] disabled:opacity-50">
                Quay lại
              </button>
              <button type="button" disabled={poBusy || supplierCheck !== "valid" || !supplierConfirm}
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
              <label className="mb-1.5 block text-sm font-medium text-slate-700">{isPending ? "Lý do từ chối" : "Lý do huỷ"}</label>
              <textarea
                rows={3}
                placeholder="Vd: Không cần nhập thêm vì còn hàng trong kho phụ..."
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
                required
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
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

      {showEmailModal && (
        <Modal
          isOpen={true}
          onClose={() => setShowEmailModal(false)}
          title={emailModalMode === "manual" ? "Nhập email thủ công" : "Kiểm tra email đặt hàng"}
          size="lg"
        >
          <form onSubmit={handleEmailModalSubmit} className="space-y-4">
            {isSent ? (
              <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-900">
                Email này đã được gửi, chỉ có thể xem lại.
              </div>
            ) : !canSendEmail && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                Chỉ yêu cầu đã duyệt và chưa gửi mới được gửi email cho nhà cung cấp.
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Người nhận</label>
              <input
                type="email"
                value={editEmailTo}
                onChange={(e) => setEditEmailTo(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
                placeholder="supplier@example.com"
                required
                readOnly={isSent}
                disabled={isSent}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Tiêu đề</label>
              <input
                type="text"
                value={editEmailSubject}
                onChange={(e) => setEditEmailSubject(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
                required
                readOnly={isSent}
                disabled={isSent}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Nội dung</label>
              <textarea
                rows={12}
                value={editEmailBody}
                onChange={(e) => setEditEmailBody(e.target.value)}
                className="block w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-mono text-sm leading-relaxed outline-none focus:border-amber-700 focus:ring-2 focus:ring-amber-700/20"
                required
                readOnly={isSent}
                disabled={isSent}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="outline" onClick={() => setShowEmailModal(false)}>
                Đóng
              </Button>
              {!isSent && (
                <Button type="submit" isLoading={isSendingEmail}>
                  {canSendEmail ? (
                    <>
                      <Send size={14} className="mr-1.5" /> Xác nhận gửi
                    </>
                  ) : (
                    "Lưu tạm trên màn hình"
                  )}
                </Button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

const PaymentField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-400">{label}</span>
    <span className="break-words font-semibold text-slate-800">{value}</span>
  </div>
);

const EmailField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-400">{label}</span>
    <span className="break-words font-semibold text-slate-800">{value}</span>
  </div>
);
