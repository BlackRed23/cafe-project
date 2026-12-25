import React, { useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { ingredientsApi } from "../../api/ingredients.api";
import { agentLogsApi } from "../../api/agentLogs.api";
import { agentWorkspaceApi } from "../../api/agentWorkspace.api";
import type { WorkflowRunEvidence } from "../../features/agent/agentWorkspace.types";
import { WorkflowEvidenceDetail } from "../../features/agent/WorkflowEvidenceDetail";
import type { AgentLog } from "../../types/agentLog.types";
import type {
  Ingredient,
  WasteReason,
  ExpiryClassification,
} from "../../types/ingredient.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";
import { Loading } from "../../components/common/Loading";
import { Button } from "../../components/common/Button";
import { Input } from "../../components/common/Input";
import { Modal } from "../../components/common/Modal";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { ingredientPatch, ingredientError, availableStock } from "../../features/ingredients/ingredientFeedback";
import { knownAgentReasonText, purchasingConditionText, runStatusLabel } from "../../features/agent/agentWorkspace.presentation";
import "../../features/ingredients/ingredients.css";
import { lotExpiryDate, qualityLabels, lotError, lotImportExpiryError, minReceiptDay, receiptExpiry } from "../../features/inventory/lotFeedback";
import { useRef } from "react";
import { useToast } from "../../contexts/ToastContext";
import { useAuth } from "../../contexts/AuthContext";
import {
  Plus,
  Search,
  PackagePlus,
  Flame,
  Eye,
  Edit2,
  AlertTriangle,
  Boxes,
  DollarSign,
  Bot,
} from "lucide-react";

const WASTE_REASON_LABELS: Record<WasteReason, string> = {
  EXPIRED: "Hết hạn sử dụng",
  DAMAGED: "Hư hỏng / Đổ vỡ",
  STAFF_ERROR: "Pha chế sai / Thao tác lỗi",
  CUSTOMER_CANCELLED: "Khách hủy sau khi pha",
};

const INGREDIENTS_PAGE_SIZE = 50;
const PACKAGE_UNITS = ['c\u00e1i', 'ly', 'chai', 'lon', 'h\u1ed9p', 'g\u00f3i', 'bao', 'th\u00f9ng', 'vi\u00ean'] as const;
const UNIT_NAMES: Record<string, string> = { g: 'g (gram)', kg: 'kg (kilogram)', ml: 'ml (mililít)', l: 'l (lít)', piece: 'cái' };
const availableImportUnits=(base:string):string[]=>[...new Set([base,...(base==='g'?['kg']:base==='ml'?['l']:base==='kg'?['g']:base==='l'?['ml']:[]),...PACKAGE_UNITS.filter(unit=>base!=='piece'||unit!=='c\u00e1i')])];
const packagingConversion=(base:string,unit:string)=>base!==unit && PACKAGE_UNITS.some(x=>x===unit);

export const AdminIngredientsPage: React.FC = () => {
  const toast = useToast();
  const { isAdmin } = useAuth();
  const submitLock = useRef(false);
  const [formError, setFormError] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [confirmedWaste, setConfirmedWaste] = useState(false);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingIng, setEditingIng] = useState<Ingredient | null>(null);
  const [name, setName] = useState("");
  const [active, setActive] = useState(true);
  const [sku, setSku] = useState("");
  const [baseUnit, setBaseUnit] = useState("g");
  const [costPerBaseUnit, setCostPerBaseUnit] = useState("0");
  const [minThreshold, setMinThreshold] = useState("100");
  const [shelfLifeDays, setShelfLifeDays] = useState("180");
  const [expiryClassification, setExpiryClassification] = useState<ExpiryClassification | ''>('');
  const [submittingForm, setSubmittingForm] = useState(false);

  // Import Modal
  const [importTarget, setImportTarget] = useState<Ingredient | null>(null);
  const [importQty, setImportQty] = useState("");
  const [importUnit, setImportUnit] = useState("");
  const [packFactor, setPackFactor] = useState("");
  const [importCostMode, setImportCostMode] = useState<"unitCost" | "totalCost">("totalCost");
  const [importCostVal, setImportCostVal] = useState("");
  const [importBatchCode, setImportBatchCode] = useState("");
  const [importExpiry, setImportExpiry] = useState("");
  const [importNote, setImportNote] = useState("");
  const [submittingImport, setSubmittingImport] = useState(false);
  const importIntent = useRef<{ ingredientId: string; payload: import("../../types/ingredient.types").ImportIngredientPayload } | null>(null);
  const [importUncertain, setImportUncertain] = useState(false);

  // Waste Modal
  const [wasteTarget, setWasteTarget] = useState<Ingredient | null>(null);
  const [wasteQty, setWasteQty] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("EXPIRED");
  const [wasteBatchId, setWasteBatchId] = useState("");
  const [wasteNote, setWasteNote] = useState("");
  const [submittingWaste, setSubmittingWaste] = useState(false);

  // AI Agent Scan state
  const scanLock = useRef(false);
  const [isScanningAgent, setIsScanningAgent] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ id: string; name: string } | null>(null);
  const [historyResult, setHistoryResult] = useState<{ ingredientId: string; runs: WorkflowRunEvidence[]; error: boolean } | null>(null);
  const [historyAuditId, setHistoryAuditId] = useState("");
  useEffect(() => {
    if (!historyTarget || !isAdmin) return;
    let active = true;
    const ingredientId = historyTarget.id;
    agentWorkspaceApi.workflowRuns(ingredientId).then(data => {
      if (!active) return;
      const runs = data.runs.filter(run => run.ingredients.some(item => item.id === ingredientId));
      setHistoryResult({ ingredientId, runs, error: false });
      setHistoryAuditId(runs[0]?.auditId ?? "");
    }).catch(() => {
      if (active) setHistoryResult({ ingredientId, runs: [], error: true });
    });
    return () => { active = false; };
  }, [historyTarget, isAdmin]);
  const historyRun = historyResult?.ingredientId === historyTarget?.id
    ? historyResult?.runs.find(run => run.auditId === historyAuditId) : undefined;
  const [scanResults, setScanResults] = useState<AgentLog[]>([]);
  const [scanEvidence, setScanEvidence] = useState<{
    ingredientName: string;
    baseUnit?: string;
    forecast?: WorkflowRunEvidence['perception'][number];
    stockoutBeforeLeadTime?: boolean;
    sessionId?: string;
    status?: string;
    graphId?: string;
    reason?: string;
    checkpointDurable?: boolean;
    registeredBackendReads?: number;
    proposalId?: string;
    conditions?: string[];
    stock?: { stockBase: string; targetBase: string; shortageBase: string };
  } | null>(null);
  const [scanSummary, setScanSummary] = useState<{
    createdCount: number;
    duplicateCount: number;
    noSupplierCount: number;
    expiryWarningCount: number;
    failedCount: number;
  }>({
    createdCount: 0,
    duplicateCount: 0,
    noSupplierCount: 0,
    expiryWarningCount: 0,
    failedCount: 0,
  });

  const loadData = useCallback(() => {
    setIsLoading(true);
    setLoadError(null);
    return ingredientsApi.getIngredients({
      search: search.trim() || undefined,
      lowStock: onlyLowStock || undefined,
      includeInactive,
    }).then(data => { setIngredients(data); }).catch((err: unknown) => {
      setLoadError(ingredientError(err));
      toast.error(ingredientError(err));
    }).finally(() => { setIsLoading(false); });
  }, [search, onlyLowStock, includeInactive, toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadData(); }, 200);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleScanIngredients = useCallback(async (ingredient: Ingredient) => {
    if (!isAdmin || !ingredient.isActive || scanLock.current) return;
    scanLock.current = true;
    setIsScanningAgent(true);
    setScanModalOpen(false);
    setScanEvidence(null);
    toast.info("AI Agent đang quét kho nguyên liệu pha chế...");
    try {
      const res = await agentLogsApi.scanInventory({
        triggerType: "MANUAL_ADMIN_SCAN",
        scope: "INGREDIENT",
        ingredientIds: [ingredient.id],
      });

      if (res.cooldownRemainingSeconds) {
        toast.warning(`Vui lòng chờ ${res.cooldownRemainingSeconds}s trước khi quét lại.`);
        return;
      }

      if (res.activeScanSessionId) {
        toast.warning("AI Agent đang thực hiện phiên quét khác, vui lòng chờ hoàn tất.");
        return;
      }

      const graphLog = (res.results || []).find(log => log.action.startsWith("AGENT_LANGGRAPH_"));
      if (res.graph || graphLog || res.sessionStatus?.startsWith("GRAPH_")) {
        const reason = graphLog?.reason;
        setScanEvidence({
          ingredientName: ingredient.name,
          baseUnit: ingredient.baseUnit,
          sessionId: res.scanSessionId,
          status: res.sessionStatus,
          graphId: res.graph?.id,
          reason: reason && /^[A-Z0-9_]{1,100}$/.test(reason) ? reason : undefined,
          checkpointDurable: res.graph?.checkpointDurable,
          registeredBackendReads: res.graph?.registeredBackendReads,
          proposalId: res.graph?.proposalReference?.proposalId,
          conditions: [...new Set([
            ...(res.graph?.d4Recommendation?.reasons ?? []),
            ...(res.graph?.d4Recommendation?.reviewWarnings ?? [])
          ])].filter(code => /^[A-Z0-9_]{1,100}$/.test(code)),
          stock: res.graph?.d4Recommendation?.confirmed ?? undefined,
        });
        setScanResults(graphLog ? [graphLog] : []);
        setScanModalOpen(true);
        if (res.scanSessionId && res.graph?.id) {
          const graphId = res.graph.id;
          try {
            const evidence = await agentWorkspaceApi.workflowRuns(ingredient.id);
            const run = evidence.runs.find(item => item.graphId === graphId && item.scanSessionId === res.scanSessionId);
            const forecast = run?.perception.find(item => item.ingredientId === ingredient.id);
            if (forecast) setScanEvidence(current => current?.sessionId === res.scanSessionId && current
              ? { ...current, forecast, stockoutBeforeLeadTime: run?.stockoutBeforeLeadTime } : current);
          } catch { /* Keep the scan result; do not invent historical forecast data. */ }
        }
        if (res.sessionStatus === "GRAPH_READONLY_VERIFIED") {
          toast.success("Đã xác minh phiên phân tích chỉ đọc. Xem nhật ký AI Agent.");
        } else if (res.sessionStatus === "AWAITING_APPROVAL") {
          toast.info("Đề xuất đang chờ người quản lý xem xét.");
        } else if (reason === "PROVIDER_UNAVAILABLE") {
          toast.warning("Dịch vụ mô hình AI tạm thời không khả dụng. Chưa xác nhận được việc sử dụng công cụ.");
        } else {
          toast.info("Đã nhận trạng thái phiên phân tích. Xem nhật ký trước khi kết luận nghiệp vụ.");
        }
        await loadData();
        return;
      }
      if ((res.results || []).some(log => log.reason === "AI_DISABLED" || log.result === "SKIPPED_DISABLED")) {
        toast.warning("AI Agent đang tắt trong cài đặt hệ thống; chưa thực hiện phân tích.");
        return;
      }

      const results = (res.results || []).filter(
        (r) =>
          r.itemType === "INGREDIENT" ||
          String(r.action || "").startsWith("SCAN_INGREDIENT") ||
          Boolean(r.ingredientId)
      );
      setScanResults(results);

      const createdCount = results.filter((r) => r.result === "CREATED_PURCHASE_REQUEST").length;
      const duplicateCount = results.filter(
        (r) => r.result === "SKIPPED_DUPLICATE" || r.reason === "ACTIVE_PR_EXISTS"
      ).length;
      const noSupplierCount = results.filter(
        (r) =>
          r.result === "NO_SUPPLIER" ||
          r.reason === "NO_SUPPLIER" ||
          r.reason === "SUPPLIERS_INACTIVE"
      ).length;
      const expiryWarningCount = results.filter(
        (r) =>
          r.reason === "EXPIRED" ||
          r.reason === "CRITICAL_EXPIRY" ||
          r.reason === "NEAR_EXPIRY"
      ).length;
      const failedCount = results.filter(
        (r) => r.status === "FAILED" || r.result === "ERROR"
      ).length;

      setScanSummary({
        createdCount,
        duplicateCount,
        noSupplierCount,
        expiryWarningCount,
        failedCount,
      });

      const hasActionable =
        createdCount > 0 ||
        duplicateCount > 0 ||
        noSupplierCount > 0 ||
        expiryWarningCount > 0 ||
        failedCount > 0;

      if (res.agentWarning) {
        const warningLog = (res.results || []).find(log => log.action === "AGENT_SERVICE_UNAVAILABLE");
        toast.warning(knownAgentReasonText(warningLog?.reason) || "Chưa xác nhận được kết quả AI Agent. Kiểm tra nhật ký trước khi quét lại.");
      } else if (createdCount > 0) {
        toast.success(`AI Agent đã tạo ${createdCount} phiếu yêu cầu nhập nguyên liệu.`);
        setScanModalOpen(true);
      } else if (expiryWarningCount > 0) {
        toast.warning(`AI Agent phát hiện ${expiryWarningCount} lô nguyên liệu cận/hết hạn.`);
        setScanModalOpen(true);
      } else if (noSupplierCount > 0) {
        toast.warning("Có nguyên liệu sắp hết nhưng chưa gán nhà cung cấp hợp lệ.");
        setScanModalOpen(true);
      } else if (duplicateCount > 0) {
        toast.info("Nguyên liệu cần nhập đã có phiếu yêu cầu đang chờ duyệt.");
        setScanModalOpen(true);
      } else if (!hasActionable) {
        toast.success("AI Agent đã kiểm tra xong, tồn kho nguyên liệu đều ở mức an toàn.");
      } else {
        setScanModalOpen(true);
      }

      await loadData();
    } catch (err) {
      toast.error(ingredientError(err) || "AI Agent quét nguyên liệu thất bại.");
    } finally {
      scanLock.current = false;
      setIsScanningAgent(false);
      window.dispatchEvent(new CustomEvent("refresh-notifications"));
      window.dispatchEvent(new CustomEvent("agent-logs-updated"));
    }
  }, [isAdmin, loadData, toast]);

  const openCreateModal = () => {
    setFormError("");
    setActive(true);
    setEditingIng(null);
    setExpiryClassification('');
    setName("");
    setSku("");
    setBaseUnit("g");
    setCostPerBaseUnit("0");
    setMinThreshold("500");
    setShelfLifeDays("180");
    setFormOpen(true);
  };

  const openEditModal = useCallback((ing: Ingredient) => {
    setFormError("");
    setActive(ing.isActive);
    setEditingIng(ing);
    setExpiryClassification(ing.expiryClassification ?? '');
    setName(ing.name);
    setSku(ing.sku);
    setBaseUnit(ing.baseUnit);
    setCostPerBaseUnit(String(ing.costPerBaseUnit));
    setMinThreshold(String(ing.minThreshold));
    setShelfLifeDays(ing.shelfLifeDays ? String(ing.shelfLifeDays) : "");
    setFormOpen(true);
  }, []);

  const handleSaveIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || !isAdmin) return;
    setFormError("");
    if (!name.trim() || !baseUnit.trim() || !costPerBaseUnit.trim() || !Number.isFinite(Number(costPerBaseUnit)) || Number(costPerBaseUnit) < 0 || !Number.isFinite(Number(minThreshold)) || Number(minThreshold) < 0 || (shelfLifeDays && (!Number.isInteger(Number(shelfLifeDays)) || Number(shelfLifeDays) <= 0))) {
      setFormError("Kiểm tra tên, đơn vị, giá vốn và ngưỡng không âm; hạn bảo quản phải là số nguyên dương.");
      return;
    }
    submitLock.current = true;
    setSubmittingForm(true);
    try {
      const payload = {
        ...(expiryClassification ? { expiryClassification } : {}),
        isActive: active,
        name: name.trim(),
        sku: sku.trim() || undefined,
        baseUnit: baseUnit.trim() || "g",
        costPerBaseUnit: editingIng ? editingIng.costPerBaseUnit : Number(costPerBaseUnit),
        minThreshold: Number(minThreshold) || 0,
        shelfLifeDays: shelfLifeDays ? Number(shelfLifeDays) : null,
      };
      if (editingIng) {
        const saved = await ingredientsApi.updateIngredient(editingIng.id, ingredientPatch(editingIng, payload));
        setEditingIng(saved);
        toast.success("Cập nhật nguyên liệu thành công.");
      } else {
        await ingredientsApi.createIngredient(payload);
        toast.success("Tạo nguyên liệu mới thành công.");
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setFormError(ingredientError(err));
      toast.error(ingredientError(err));
    } finally {
      submitLock.current = false;
      setSubmittingForm(false);
    }
  };

  const openImportModal = useCallback((ing: Ingredient) => {
    if (!isAdmin || importIntent.current) return;
    setImportTarget(ing);
    setImportQty("");
    setImportUnit(ing.baseUnit);
    setPackFactor("");
    setImportCostMode("totalCost");
    setImportCostVal("");
    setImportBatchCode("");
    setImportExpiry('');
    setImportNote("");
  }, [isAdmin]);

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !importTarget || submitLock.current) return;
    const expiryError = lotImportExpiryError(importTarget, importExpiry);
    if (!importIntent.current && expiryError) { toast.error(expiryError); return; }
    const qty = Number(importQty);
    const cost = Number(importCostVal);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Số lượng nhập phải lớn hơn 0.");
      return;
    }
    if (!importCostVal.trim() || !Number.isFinite(cost) || cost < 0) {
      toast.error("Vui lòng nhập chi phí hợp lệ.");
      return;
    }

    const chosenUnit=importUnit||importTarget.baseUnit;
    const packaged=packagingConversion(importTarget.baseUnit,chosenUnit);
    const factor=Number(packFactor);
    if(packaged && (!packFactor.trim()||!Number.isFinite(factor)||factor<=0)){toast.error("Vui lòng nhập quy cách cho 1 "+chosenUnit+".");return;}
    const unrounded=qty*factor;
    if(packaged&&(!Number.isFinite(unrounded)||unrounded<=0||unrounded>99999999999.999||Math.abs(unrounded*1000-Math.round(unrounded*1000))>0.0001)){toast.error("Số lượng quy đổi không hợp lệ hoặc vượt 3 chữ số thập phân.");return;}
    const baseQuantity=packaged?Math.round(unrounded*1000)/1000:qty;
    const conversionNote=packaged?"Quy cách: 1 "+chosenUnit+" = "+factor+" "+importTarget.baseUnit+"; "+qty+" "+chosenUnit+" = "+baseQuantity+" "+importTarget.baseUnit+".":"";
    const fullNote=[conversionNote,importNote.trim()].filter(Boolean).join(" | ");
    if(fullNote.length>1000){toast.error("Ghi chú và quy cách vượt 1000 ký tự.");return;}
    const convertedCost=packaged&&importCostMode==="unitCost"?Number((cost*qty).toFixed(2)):cost;
    if(!Number.isFinite(convertedCost)||convertedCost<0){toast.error("Chi phí quy đổi không hợp lệ.");return;}
    submitLock.current = true;
    setSubmittingImport(true);
    try {
      const payload = {
        requestId: crypto.randomUUID(),
        quantity: packaged?baseQuantity:qty,
        unit: packaged?importTarget.baseUnit:chosenUnit,
        ...(packaged?{totalCost:convertedCost}:importCostMode==="totalCost"?{totalCost:cost}:{unitCost:cost}),
        batchCode: importBatchCode.trim() || undefined,
        expirationDate: importExpiry ? receiptExpiry(importExpiry) : undefined,
        note: fullNote || undefined,
      };
      importIntent.current ??= { ingredientId: importTarget.id, payload };
      const res = await ingredientsApi.importStock(importIntent.current.ingredientId, importIntent.current.payload);
      if (!res.batch?.id) throw new Error('Unconfirmed inventory receipt');
      importIntent.current = null;
      setImportUncertain(false);
      toast.success(res.replayed ? "Phiếu đã được ghi nhận. Không nhập kho lần nữa." :
        `Đã nhập kho ${res.batch.importedQuantityBase.toLocaleString("vi-VN")} ${importTarget.baseUnit}. Đã cập nhật giá vốn cho ${res.recalculatedProductCount} món.`
      );
      setImportTarget(null);
      await loadData();
    } catch (err) {
      toast.error(lotError(err));
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (!status || status >= 500 || status === 408 || status === 429) {
        setImportUncertain(true);
      } else {
        importIntent.current = null;
        setImportUncertain(false);
      }
    } finally {
      submitLock.current = false;
      setSubmittingImport(false);
    }
  };

  const openWasteModal = useCallback((ing: Ingredient) => {
    setConfirmedWaste(false);
    setWasteTarget(ing);
    setWasteQty("");
    setWasteReason("EXPIRED");
    setWasteBatchId("");
    setWasteNote("");
  }, []);

  const handleWasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wasteTarget || submitLock.current || !confirmedWaste) return;
    const qty = Number(wasteQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Số lượng hao hụt phải lớn hơn 0.");
      return;
    }
    const selectedBatch = wasteTarget.batches?.find(batch => batch.id === wasteBatchId);
    if (qty > availableStock(wasteTarget) || (selectedBatch && qty > selectedBatch.quantityRemaining)) {
      toast.error("Số lượng vượt tồn khả dụng hoặc lô đã chọn. Tải lại tồn trước khi thử lại."); return;
    }
    submitLock.current = true;
    setSubmittingWaste(true);
    try {
      const res = await ingredientsApi.recordWaste(wasteTarget.id, {
        quantity: qty,
        unit: wasteTarget.baseUnit,
        wasteReason,
        batchId: wasteBatchId || undefined,
        note: wasteNote.trim() || undefined,
      });
      toast.success(
        `Đã ghi nhận hao hụt ${res.wastedQuantityBase} ${wasteTarget.baseUnit} (Chi phí: ${formatCurrency(res.totalWasteCost)}).`
      );
      setWasteTarget(null);
      await loadData();
    } catch (err) {
      toast.error(ingredientError(err) || "Ghi nhận hao hụt thất bại.");
    } finally {
      submitLock.current = false;
      setSubmittingWaste(false);
    }
  };

  // Render one page only, then keep the rows stable while editing a separate form.
  const pageCount = Math.max(1, Math.ceil(ingredients.length / INGREDIENTS_PAGE_SIZE));
  const displayedPage = Math.min(currentPage, pageCount);
  const pageIngredients = React.useMemo(
    () => ingredients.slice((displayedPage - 1) * INGREDIENTS_PAGE_SIZE, displayedPage * INGREDIENTS_PAGE_SIZE),
    [ingredients, displayedPage]
  );
  const ingredientRows = React.useMemo(() => pageIngredients.map((ing) => (
                  <tr key={ing.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-800">{ing.name}</p>
                      <span className="text-xs text-slate-400 font-mono">
                        {ing.sku} • ĐV chuẩn: {ing.baseUnit}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-semibold text-slate-700">
                      {ing.quantity.toLocaleString("vi-VN")} {ing.baseUnit}
                    </td>
                    <td className="py-3.5 px-4 text-right text-amber-700 font-medium">
                      {ing.reserved.toLocaleString("vi-VN")} {ing.baseUnit}
                    </td>
                    <td className="ingredients-available py-3.5 px-4 text-right font-bold text-slate-900">
                      {availableStock(ing).toLocaleString("vi-VN")} {ing.baseUnit}
                    </td>
                    <td className="py-3.5 px-4 text-right font-semibold text-amber-800">
                      {ing.costPerBaseUnit.toLocaleString("vi-VN", {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 4,
                      })}
                      đ / {ing.baseUnit}
                    </td>
                    <td className="py-3.5 px-4 text-right font-bold text-emerald-700">
                      {ing.stockValid === false && !ing.lotQuantity ? "—" : formatCurrency(ing.stockValue)}
                      {ing.stockValid === false && <p className="text-xs font-medium text-[var(--admin-ink)]">
                        Cần đối chiếu · Tồn tổng {ing.quantity.toLocaleString("vi-VN")} · Tồn lô {ing.lotQuantity?.toLocaleString("vi-VN")} · Giữ chỗ {ing.reserved.toLocaleString("vi-VN")} {ing.baseUnit}
                      </p>}
                    </td>
                    <td className="py-3.5 px-4 text-center">
                      {ing.status === "OUT_OF_STOCK" ? (
                        <span className="ingredients-status ingredients-status-danger px-2.5 py-1 rounded-full text-xs font-bold">
                          Hết hàng
                        </span>
                      ) : ing.status === "LOW_STOCK" ? (
                        <span className="ingredients-status ingredients-status-warning px-2.5 py-1 rounded-full text-xs font-bold">
                          Sắp hết (&le; {ing.minThreshold})
                        </span>
                      ) : (
                        <span className="ingredients-status ingredients-status-success px-2.5 py-1 rounded-full text-xs font-bold">
                          Đủ hàng
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {isAdmin && <button
                          onClick={() => openImportModal(ing)}
                          title="Nhập kho có giá vốn"
                          className="ingredients-row-action ingredients-import px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
                        >
                          <PackagePlus size={14} /> Nhập
                        </button>}
                        <button
                          onClick={() => openWasteModal(ing)}
                          title="Ghi nhận hao hụt"
                          className="ingredients-row-action ingredients-waste px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
                        >
                          <Flame size={14} /> Hao hụt
                        </button>
                        {isAdmin && ing.isActive && (
                          <button
                            type="button"
                            disabled={isScanningAgent}
                            onClick={() => void handleScanIngredients(ing)}
                            aria-label={`Quét AI nguyên liệu ${ing.name}`}
                            title="Quét nguyên liệu bằng AI Agent"
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--admin-line)] bg-[var(--admin-soft)] px-2.5 py-1.5 text-xs font-semibold text-[var(--admin-ink)] transition-colors hover:border-[var(--admin-accent)] hover:bg-[var(--admin-panel)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--admin-accent)] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
                          >
                            <Bot size={14} /> Quét AI
                          </button>
                        )}
                        {isAdmin && (
                          <button type="button"
                            onClick={() => { setHistoryResult(null); setHistoryAuditId(""); setHistoryTarget({ id: ing.id, name: ing.name }); }}
                            aria-label={`Xem kết quả quét AI đã lưu của ${ing.name}`}
                            title="Xem lại kết quả phân tích đã lưu"
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--admin-line)] px-2.5 py-1.5 text-xs font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">
                            <Eye size={14} /> Kết quả AI
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            onClick={() => openEditModal(ing)}
                            aria-label={`Sửa nguyên liệu ${ing.name}`}
                            title="Sửa nguyên liệu"
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                          >
                            <Edit2 size={15} />
                          </button>
                        )}
                        <Link
                          to={`/admin/ingredients/${ing.id}`}
                          aria-label={`Chi tiết lô và lịch sử ${ing.name}`}
                          title="Chi tiết lô & lịch sử"
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-amber-800"
                        >
                          <Eye size={15} />
                        </Link>
                      </div>
                    </td>
                  </tr>
                )),
    [pageIngredients, isAdmin, isScanningAgent, openImportModal, openWasteModal, handleScanIngredients, openEditModal]
  );

  const previewFactor = !importTarget || importUnit === importTarget.baseUnit ? 1
    : packagingConversion(importTarget.baseUnit, importUnit) ? Number(packFactor)
    : importUnit === "kg" || importUnit === "l" ? 1000 : 0.001;
  const previewQty = Number(importQty) * previewFactor;
  const previewTotal = Number(importCostVal) * (importCostMode === "unitCost" ? Number(importQty) : 1);
  const previewAverage = importTarget && previewQty > 0 && importCostVal.trim() && previewTotal >= 0
    ? (importTarget.quantity * importTarget.costPerBaseUnit + previewTotal) / (importTarget.quantity + previewQty)
    : null;

  const totalInventoryValue = ingredients.reduce((s, i) => s + i.stockValue, 0);
  const lowStockCount = ingredients.filter(
    (i) => i.status === "LOW_STOCK" || i.status === "OUT_OF_STOCK"
  ).length;

  return (
    <div className="inventory-workspace ingredients-workspace flex flex-col gap-5">
      {/* Header */}
      <div className="inventory-heading ingredients-heading flex flex-col gap-4">
        <div>
          <h1>Nguyên liệu & Giá vốn</h1>
        </div>
        {isAdmin && (
          <div className="ingredients-actions flex flex-wrap items-center gap-2">
            <Button
              onClick={openCreateModal}
              className="ingredients-create-action flex items-center gap-1.5"
            >
              <Plus size={16} /> Thêm nguyên liệu
            </Button>
          </div>
        )}
      </div>

      {/* Summary cards */}
      <div className="ingredient-summary ingredients-summary grid sm:grid-cols-3 gap-0" aria-label="Tóm tắt danh sách đang hiển thị">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm flex items-center gap-4">
          <div className="p-3 rounded-xl bg-amber-100 text-amber-800">
            <Boxes size={22} />
          </div>
          <div>
            <span className="text-xs font-bold uppercase text-slate-400">
              Nguyên liệu đang hiển thị
            </span>
            <p className="text-2xl font-black text-slate-800 font-serif">
              {ingredients.length}
            </p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm flex items-center gap-4">
          <div className="p-3 rounded-xl bg-emerald-100 text-emerald-700">
            <DollarSign size={22} />
          </div>
          <div>
            <span className="text-xs font-bold uppercase text-slate-400">
              Giá trị tồn theo lô đang hiển thị
            </span>
            <p className="text-2xl font-black text-emerald-700 font-serif">
              {formatCurrency(totalInventoryValue)}
              {ingredients.some(i => i.stockValid === false) && <span className="block text-sm font-normal text-[var(--admin-ink)]">Có chênh lệch cần đối chiếu. Chỉ tính phần tồn có lô.</span>}
            </p>
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm flex items-center gap-4">
          <div className="p-3 rounded-xl bg-rose-100 text-rose-700">
            <AlertTriangle size={22} />
          </div>
          <div>
            <span className="text-xs font-bold uppercase text-slate-400">
              Sắp hết / Hết hàng
            </span>
            <p className="text-2xl font-black text-rose-600 font-serif">
              {lowStockCount}
            </p>
          </div>
        </div>
      </div>

      <section className="ingredients-records" aria-labelledby="ingredients-records-title">
        <div className="ingredients-records-heading">
          <h2 id="ingredients-records-title">Danh sách nguyên liệu</h2>
          <p>Theo dõi tồn kho, giá vốn và trạng thái nhập hàng.</p>
        </div>
      {/* Filters */}
      <div className="inventory-filters ingredients-toolbar flex flex-wrap items-end justify-between gap-4">
        <div className="ingredients-search relative flex-1 min-w-0">
          <Search
            size={16}
            className="ingredients-search-icon"
          />
          <Input
            type="text"
            label="Tìm nguyên liệu"
            aria-label="Tìm nguyên liệu"
            placeholder="Tìm theo tên hoặc mã SKU nguyên liệu..."
            value={search}
            onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
          />
        </div>
      <label className="ingredients-low-stock inline-flex items-center gap-2 text-sm font-medium cursor-pointer"><input type="checkbox" className="ingredients-stock-checkbox" checked={includeInactive} onChange={e => { setIncludeInactive(e.target.checked); setCurrentPage(1); }} />Hiện cả nguyên liệu ngừng hoạt động</label>
        <label className="ingredients-low-stock inline-flex items-center gap-2 text-sm font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={onlyLowStock}
            onChange={(e) => { setOnlyLowStock(e.target.checked); setCurrentPage(1); }}
            className="ingredients-stock-checkbox"
          />
          Chỉ hiện nguyên liệu chạm ngưỡng thấp
        </label>
      </div>

      {/* Table */}
      <div className="ds-table ingredients-table overflow-hidden" aria-busy={isLoading}>
        {isLoading ? (
          <div className="py-16">
            <Loading message="Đang tải danh sách nguyên liệu..." />
          </div>
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => void loadData()} />
        ) : ingredients.length === 0 ? (
          <EmptyState title="Chưa có nguyên liệu nào phù hợp." description="Thử đổi từ khóa hoặc bỏ bộ lọc ngưỡng thấp." />
        ) : (
          <div className="ingredients-table-scroll overflow-x-auto" role="region" aria-label="Tồn kho nguyên liệu" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Tồn kho, giá vốn và thao tác nguyên liệu</caption>
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-100 text-[11px] font-bold uppercase text-slate-400 tracking-wider">
                  <th scope="col" className="py-3.5 px-4">Nguyên liệu</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Tồn thực tế</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Đang giữ</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Khả dụng</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Giá vốn / ĐV chuẩn</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Giá trị tồn</th>
                  <th scope="col" className="py-3.5 px-4 text-center">Trạng thái</th>
                  <th scope="col" className="py-3.5 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ingredientRows}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {!isLoading && !loadError && ingredients.length > 0 && (
        <nav aria-label="Phân trang danh sách nguyên liệu" className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ing-line)] bg-[var(--ing-paper)] px-4 py-3">
          <p className="text-xs text-[var(--ing-muted)]">
            Hiển thị {(displayedPage - 1) * INGREDIENTS_PAGE_SIZE + 1}–{Math.min(displayedPage * INGREDIENTS_PAGE_SIZE, ingredients.length)} / {ingredients.length} nguyên liệu
          </p>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--ing-ink)]">
            <button type="button" onClick={() => setCurrentPage(page => Math.max(1, page - 1))} disabled={displayedPage <= 1}
              className="rounded-md border border-[var(--ing-line)] bg-[var(--ing-soft)] px-3 py-2 font-semibold transition-colors hover:bg-[var(--ing-paper)] disabled:cursor-not-allowed disabled:opacity-50">
              Trang trước
            </button>
            <span aria-live="polite" className="tabular-nums">Trang {displayedPage} / {pageCount}</span>
            <button type="button" onClick={() => setCurrentPage(page => Math.min(pageCount, page + 1))} disabled={displayedPage >= pageCount}
              className="rounded-md border border-[var(--ing-line)] bg-[var(--ing-soft)] px-3 py-2 font-semibold transition-colors hover:bg-[var(--ing-paper)] disabled:cursor-not-allowed disabled:opacity-50">
              Trang tiếp
            </button>
          </div>
        </nav>
      )}
      <p className="ingredients-table-hint">Cuộn ngang để xem đầy đủ tồn kho và thao tác.</p>
      </section>

      <Link to="/admin/ingredient-batches" className="text-sm underline">Quản lý lô, cách ly, thu hồi & truy xuất →</Link>
      {/* Create / Edit Modal */}
      <Modal
        isOpen={formOpen}
        onClose={() => { if (!submittingForm) setFormOpen(false); }}
        title={editingIng ? "Cập nhật nguyên liệu" : "Thêm nguyên liệu mới"}
      >
        <form onSubmit={handleSaveIngredient} className="ingredient-dialog space-y-4">
          {formError && <p role="alert" className="ingredient-error">{formError}</p>}
          <label className="ingredient-confirm"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />Đang hoạt động</label>
          {editingIng && <p className="text-xs">Phiên bản {editingIng.rowVersion}. Đơn vị đã sử dụng được máy chủ bảo vệ.</p>}
          <Input
            label="Tên nguyên liệu"
            placeholder="VD: Cà phê hạt Arabica Cầu Đất..."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Mã SKU (để trống tự tạo)"
              placeholder="ING-ARABICA"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            />
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Đơn vị chuẩn
              </label>
              <select
                value={baseUnit}
                disabled={!!editingIng && (editingIng.quantity !== 0 || editingIng.reserved !== 0 || !!editingIng.batches?.length)}
                onChange={(e) => setBaseUnit(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
              >
                <option value="g">g (gram)</option>
                <option value="ml">ml (mililít)</option>
                <option value="piece">cái</option>
                {editingIng && !["g", "ml", "piece"].includes(editingIng.baseUnit) && (
                  <option value={editingIng.baseUnit} disabled>{editingIng.baseUnit} (dữ liệu cũ)</option>
                )}
              </select>
              <p className="mt-1 text-xs text-[var(--ing-muted)]">Bao, chai, thùng là đơn vị mua; khai báo quy cách quy đổi thực tế khi nhập hàng.</p>
            </div>
          </div>
          <label className="block text-sm">Có bắt buộc theo dõi hạn sử dụng?
            <select className="w-full border rounded-lg p-2.5 mt-1" value={expiryClassification} onChange={e => setExpiryClassification(e.target.value as ExpiryClassification | '')}>
              <option value="" disabled={!!editingIng?.expiryClassification}>{editingIng ? "Chưa phân loại — giữ nguyên dữ liệu cũ" : "Chưa chọn — vui lòng chọn Có hoặc Không"}</option>
              <option value="PERISHABLE">Có — bắt buộc nhập ngày hết hạn</option>
              <option value="NON_PERISHABLE">Không — không bắt buộc nhập ngày hết hạn</option>
            </select>
          </label>
          <p className="text-xs leading-relaxed text-[var(--ing-muted)]">Thời hạn bảo quản chỉ để tham khảo. Hạn sử dụng được nhập riêng cho từng lô.</p>
          <div className="grid grid-cols-3 gap-3">
            <Input
              label={`Giá vốn / 1 ${baseUnit} (đ)`}
              type="number"
              step="0.0001"
              value={costPerBaseUnit}
              disabled={!!editingIng}
              required
              onChange={(e) => setCostPerBaseUnit(e.target.value)}
            />
            <Input
              label={`Ngưỡng tối thiểu (${baseUnit})`}
              type="number"
              value={minThreshold}
              onChange={(e) => setMinThreshold(e.target.value)}
            />
            <Input
              label="Hạn bảo quản (ngày)"
              type="number"
              value={shelfLifeDays}
              onChange={(e) => setShelfLifeDays(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button type="button" variant="outline" disabled={submittingForm} onClick={() => setFormOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" isLoading={submittingForm}>
              Lưu nguyên liệu
            </Button>
          </div>
        </form>
      </Modal>

      {/* Import Modal */}
      <Modal
        isOpen={isAdmin && !!importTarget}
        onClose={() => { if (!submittingImport && !importIntent.current) setImportTarget(null); }}
        size="lg"
        title={`Nhập kho nguyên liệu: ${importTarget?.name ?? ""}`}
      >
        {isAdmin && importTarget && (
          <form onSubmit={handleImportSubmit} className="ingredient-dialog space-y-4">
            <p className="text-sm leading-relaxed">
              Hạn dùng: {importTarget.expiryClassification === "PERISHABLE" ? "Có — bắt buộc nhập ngày hết hạn." :
                importTarget.expiryClassification === "NON_PERISHABLE" ? "Không — không bắt buộc nhập ngày hết hạn." :
                  "Chưa phân loại — cần xác định chính sách trước khi nhập."}
              {importTarget.shelfLifeDays ? " Đã lưu hạn bảo quản " + importTarget.shelfLifeDays + " ngày." : ""}
              {" "}Nếu chưa rõ kết quả nhập, hãy thử lại bằng mã yêu cầu cũ.
            </p>
            {importUncertain && <p role="status" className="ingredient-error">Chưa rõ kết quả nhập kho. Mã yêu cầu và nội dung đã khóa; thử lại cùng mã, không tạo lần nhập mới.</p>}
            <fieldset className="space-y-4" disabled={submittingImport || importUncertain}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Số lượng nhập"
                type="number"
                step="0.001"
                placeholder="VD: 1000 hoặc 1"
                value={importQty}
                onChange={(e) => setImportQty(e.target.value)}
              />
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Đơn vị nhập
                </label>
                <select
                  value={importUnit}
                  onChange={(e) => { setImportUnit(e.target.value); setPackFactor(""); }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                >
                  {availableImportUnits(importTarget.baseUnit).map(unit=><option key={unit} value={unit}>{UNIT_NAMES[unit]??unit}</option>)}
                </select>
              </div>
            </div>

            {packagingConversion(importTarget.baseUnit,importUnit) && (
              <div className="rounded-md border border-[var(--ing-line)] bg-[var(--ing-soft)] p-3">
                <label className="block text-sm font-medium">Quy cách: 1 {importUnit} = bao nhiêu {importTarget.baseUnit}?
                  <input type="number" min="0.001" step="0.001" required value={packFactor} onChange={e=>setPackFactor(e.target.value)} className="mt-2 w-full rounded-md border border-[var(--ing-line)] bg-[var(--ing-paper)] px-3 py-2.5 text-[var(--ing-ink)]" />
                </label>
                <p className="mt-2 text-xs leading-relaxed text-[var(--ing-muted)]">Phải nhập tỷ lệ quy đổi theo quy cách thực tế. {Number(packFactor)>0&&Number(importQty)>0&&"Quy đổi: "+importQty+" "+importUnit+" = "+(Number(importQty)*Number(packFactor)).toLocaleString("vi-VN",{maximumFractionDigits:3})+" "+importTarget.baseUnit+"."}</p>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Cách tính giá nhập
                </label>
                <select
                  value={importCostMode}
                  onChange={(e) =>
                    setImportCostMode(e.target.value as "unitCost" | "totalCost")
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="totalCost">Nhập tổng tiền lô hàng (VND)</option>
                  <option value="unitCost">Nhập đơn giá / 1 {importUnit}</option>
                </select>
              </div>
              <Input
                label={
                  importCostMode === "totalCost"
                    ? "Tổng tiền lô nhập (VND)"
                    : `Đơn giá / 1 ${importUnit} (VND)`
                }
                type="number"
                step={importCostMode === "unitCost" ? "0.0001" : "0.01"}
                required min="0"
                placeholder="VD: 350000"
                error={importCostVal && (!Number.isFinite(Number(importCostVal)) || Number(importCostVal) < 0) ? "Chi phí phải là số không âm." : undefined}
                value={importCostVal}
                onChange={(e) => setImportCostVal(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Mã lô (tùy chọn)"
                placeholder="Tự sinh nếu để trống"
                maxLength={100} value={importBatchCode}
                onChange={(e) => setImportBatchCode(e.target.value)}
              />
              <Input
                label={importTarget.expiryClassification === 'PERISHABLE' ? 'Hạn sử dụng (bắt buộc)' : 'Hạn sử dụng (tùy chọn)'}
                required={importTarget.expiryClassification === 'PERISHABLE'}
                type="date" min={minReceiptDay()}
                value={importExpiry}
                error={!importUncertain ? lotImportExpiryError(importTarget, importExpiry) || undefined : undefined}
                onChange={(e) => setImportExpiry(e.target.value)}
              />
            </div>

            <Input
              label="Ghi chú nhập kho"
              placeholder="VD: Nhập lô mới từ NCC..."
              value={importNote}
              onChange={(e) => setImportNote(e.target.value)}
            />
            </fieldset>
            {previewAverage !== null && Number.isFinite(previewAverage) && (
              <p className="text-sm">
                Tổng chi phí dự kiến {previewTotal.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} đ · Giá vốn dự kiến{" "}
                {previewAverage.toLocaleString("vi-VN", { maximumFractionDigits: 4 })} đ/{importTarget.baseUnit}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                disabled={submittingImport || importUncertain} onClick={() => setImportTarget(null)}
              >
                Hủy
              </Button>
              <Button type="submit" isLoading={submittingImport}>
                {importUncertain ? "Thử lại cùng mã nhập kho" : "Xác nhận nhập kho"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Waste Modal */}
      <Modal
        isOpen={!!wasteTarget}
        onClose={() => { if (!submittingWaste) setWasteTarget(null); }}
        title={`Ghi nhận hao hụt: ${wasteTarget?.name ?? ""}`}
      >
        {wasteTarget && (
          <form onSubmit={handleWasteSubmit} className="ingredient-dialog space-y-4">
            <label className="ingredient-confirm"><input type="checkbox" checked={confirmedWaste} onChange={e => setConfirmedWaste(e.target.checked)} />Tôi xác nhận hao hụt thực tế; sẽ trừ tồn và ghi sổ.</label>
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
              Khả dụng hiện tại:{" "}
              <b>
                {wasteTarget.availableQuantity.toLocaleString("vi-VN")}{" "}
                {wasteTarget.baseUnit}
              </b>{" "}
              Ưu tiên lô có hạn sử dụng gần nhất khi không chọn lô.
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label={`Số lượng hao hụt (${wasteTarget.baseUnit})`}
                type="number"
                step="0.001"
                value={wasteQty}
                onChange={(e) => setWasteQty(e.target.value)}
              />
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Lý do hao hụt
                </label>
                <select
                  value={wasteReason}
                  onChange={(e) => setWasteReason(e.target.value as WasteReason)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                >
                  {(Object.keys(WASTE_REASON_LABELS) as WasteReason[]).map((r) => (
                    <option key={r} value={r}>
                      {WASTE_REASON_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {wasteTarget.batches && wasteTarget.batches.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Chọn lô (để trống để xuất theo FEFO)
                </label>
                <select
                  value={wasteBatchId}
                  onChange={(e) => setWasteBatchId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm"
                >
                  <option value="">Tự động xuất theo FEFO</option>
                  {wasteTarget.batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchCode} — Còn {b.quantityRemaining} {wasteTarget.baseUnit} (HSD:{" "}
                      {b.expirationDate ? lotExpiryDate(b.expirationDate) : wasteTarget.expiryClassification === "NON_PERISHABLE" ? "Không có hạn dùng" : "Chưa xác định"})
                      {" · "}{qualityLabels[b.qualityStatus ?? "UNKNOWN"] ?? "Chưa xác minh"}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <Input
              label="Ghi chú chi tiết"
              placeholder="VD: Đổ hỏng khi pha ca sáng..."
              value={wasteNote}
              onChange={(e) => setWasteNote(e.target.value)}
            />

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                disabled={submittingWaste} onClick={() => setWasteTarget(null)}
              >
                Hủy
              </Button>
              <Button
                type="submit"
                isLoading={submittingWaste}
                disabled={!confirmedWaste || submittingWaste}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                Xác nhận trừ hao hụt
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal isOpen={!!historyTarget && isAdmin} onClose={() => setHistoryTarget(null)}
        title={`Kết quả AI đã lưu — ${historyTarget?.name ?? ""}`} size="lg">
        <div className="space-y-3 text-sm">
          <p>Chọn phiên phân tích để xem lại kết quả tại thời điểm quét. Thao tác này không chạy AI lần nữa và không thay đổi tồn kho.</p>
          {historyResult?.ingredientId !== historyTarget?.id ? <p role="status">Đang tải kết quả đã lưu…</p> :
            historyResult?.error ? <p role="alert">Không tải được kết quả. Kiểm tra kết nối hoặc quyền truy cập rồi mở lại.</p> :
            historyResult?.runs.length ? <>
              <label className="block font-semibold" htmlFor="ingredient-ai-history">Phiên phân tích (tối đa 30 phiên gần nhất của tài khoản này)</label>
              <select id="ingredient-ai-history" value={historyAuditId} onChange={event => setHistoryAuditId(event.target.value)}
                className="w-full rounded-md border border-[var(--admin-line)] bg-[var(--admin-panel)] p-2 text-[var(--admin-ink)]">
                {historyResult.runs.map(run => <option key={run.auditId} value={run.auditId}>{formatDate(run.recordedAt)} · {runStatusLabel(run.status)}</option>)}
              </select>
              {historyRun && <div className="agent-workspace"><WorkflowEvidenceDetail run={historyRun} /></div>}
            </> : <p>Chưa tìm thấy phiên phân tích đã lưu có thể đối chiếu cho nguyên liệu này.</p>}
        </div>
      </Modal>
      {/* AI Agent Scan Result Modal */}
      <Modal
        isOpen={scanModalOpen}
        onClose={() => setScanModalOpen(false)}
        title="Kết quả AI Agent quét kho nguyên liệu"
        size="lg"
      >
        <div className="space-y-4 text-sm">
          {scanEvidence ? (
            <div className="space-y-2 rounded-xl border border-slate-200 p-4">
              <p className="font-bold">{scanEvidence.ingredientName}</p>
              <p className="font-semibold">{scanEvidence.status === "GRAPH_READONLY_HELD" || scanEvidence.status === "HELD_POLICY" ? "Agent đã dừng trước khi ra quyết định mua; xem kết quả bên dưới." : runStatusLabel(scanEvidence.status ?? null)}</p>
              {scanEvidence.stock && <div className="space-y-1">
                <p>Tồn có thể sử dụng: <b>{scanEvidence.stock.stockBase} {scanEvidence.baseUnit}</b></p>
                <p>Mức tồn kho cần duy trì: <b>{scanEvidence.stock.targetBase} {scanEvidence.baseUnit}</b></p>
                <p>Thiếu hụt trước khi đối chiếu hàng đang đặt: <b>{scanEvidence.stock.shortageBase} {scanEvidence.baseUnit}</b></p>
                <p>Thời gian còn đủ dùng ước tính: <b>{scanEvidence.forecast?.projectedDaysRemaining == null ? "Chưa có dữ liệu đã lưu" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(scanEvidence.forecast.projectedDaysRemaining) + " ngày"}</b></p>
                {scanEvidence.forecast?.forecastConfidence === "LOW" && <p className="font-medium">Lịch sử tiêu hao còn ít, dự báo có độ tin cậy thấp; chưa thể xác nhận đủ hàng cho một số ngày cụ thể.</p>}
                {scanEvidence.stockoutBeforeLeadTime && <p className="font-medium">Có nguy cơ hết hàng trước thời điểm giao dự kiến.</p>}
                <p className="text-xs">Mức tồn mục tiêu là lượng cần duy trì theo ngưỡng tối thiểu và chính sách dự trữ, không phải lượng được phép mua ngay.</p>
              </div>}
              {!!scanEvidence.conditions?.length && <div className="space-y-1">
                <p className="font-semibold">AI Agent phát hiện và hướng xử lý cho người quản lý</p>
                <ul className="list-disc space-y-1 pl-5">{scanEvidence.conditions.map(code => <li key={code}>{purchasingConditionText(code)}</li>)}</ul>
                <p className="font-medium">Xem bằng chứng phân tích và đối chiếu yêu cầu nhập hàng trước khi quyết định.</p>
              </div>}
              {!scanEvidence.conditions?.length && scanEvidence.reason && <p>Lý do: {knownAgentReasonText(scanEvidence.reason) || "Xem Nhật ký AI Agent để kiểm tra nguyên nhân và bằng chứng."}</p>}
              {scanEvidence.proposalId && <p>AI Agent đã tạo đề xuất nhập nguyên liệu dựa trên nhu cầu hiện tại. Đề xuất đang chờ người quản lý phê duyệt.</p>}
              <details className="space-y-1"><summary className="cursor-pointer font-semibold">Xem mã và bằng chứng kỹ thuật</summary>
                <p>Phiên quét: {scanEvidence.sessionId || "Chưa ghi nhận"}</p>
                <p className="break-all">Mã phiên phân tích: {scanEvidence.graphId || "Chưa ghi nhận"}</p>
                <p>Lưu tiến trình: {scanEvidence.checkpointDurable === true ? "Đã xác nhận lưu" : "Chưa xác nhận"}</p>
                <p>Lượt truy vấn công cụ đã xác minh: {scanEvidence.registeredBackendReads ?? "Chưa ghi nhận"}</p>
              </details>
              <p className="text-xs text-slate-500">Kết quả phân tích không đồng nghĩa với việc đã phê duyệt hoặc tạo yêu cầu mua hàng.</p>
            </div>
          ) : <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50">
              <span className="text-xs font-bold uppercase text-emerald-700">Tạo phiếu nhập</span>
              <p className="text-xl font-black text-emerald-800 mt-1">{scanSummary.createdCount}</p>
            </div>
            <div className="p-3 rounded-xl border border-amber-200 bg-amber-50">
              <span className="text-xs font-bold uppercase text-amber-700">Lô cận/hết hạn</span>
              <p className="text-xl font-black text-amber-800 mt-1">{scanSummary.expiryWarningCount}</p>
            </div>
            <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50">
              <span className="text-xs font-bold uppercase text-indigo-700">Đã có PR chờ</span>
              <p className="text-xl font-black text-indigo-800 mt-1">{scanSummary.duplicateCount}</p>
            </div>
            <div className="p-3 rounded-xl border border-rose-200 bg-rose-50">
              <span className="text-xs font-bold uppercase text-rose-700">Thiếu NCC / Lỗi</span>
              <p className="text-xl font-black text-rose-800 mt-1">
                {scanSummary.noSupplierCount + scanSummary.failedCount}
              </p>
            </div>
          </div>}

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {scanResults
              .filter((r) => r.reason !== "STOCK_OK" && r.result !== "STOCK_OK")
              .map((log) => (
                <div key={log.id} className="p-3 space-y-1 hover:bg-slate-50">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      {log.ingredientName || log.productName || "Nguyên liệu"}
                    </span>
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                        log.result === "CREATED_PURCHASE_REQUEST"
                          ? "bg-emerald-100 text-emerald-800"
                          : log.result === "WARNING"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {log.result === "CREATED_PURCHASE_REQUEST"
                        ? "Đã tạo PR"
                        : log.result === "WARNING"
                        ? "Cảnh báo HSD"
                        : log.reason === "ACTIVE_PR_EXISTS"
                        ? "Đã có PR"
                        : log.reason === "NO_SUPPLIER" || log.reason === "SUPPLIERS_INACTIVE"
                        ? "Thiếu NCC"
                        : log.status === "FAILED" ? "Chưa hoàn tất"
                        : log.status === "SKIPPED" ? "Cần xem xét"
                        : log.status === "RUNNING" ? "Đang xử lý"
                        : log.status === "SUCCESS" ? "Đã ghi nhận" : "Chưa xác định"}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{log.action.startsWith("AGENT_LANGGRAPH_") ? knownAgentReasonText(log.reason) || "Cần xem kết quả phân tích trong nhật ký." : log.message || knownAgentReasonText(log.reason) || "Chưa có nội dung xử lý được xác minh."}</p>
                  {log.purchaseRequestId && (
                    <Link
                      to={`/admin/purchase-requests/${log.purchaseRequestId}`}
                      className="inline-block text-xs font-bold text-amber-800 hover:underline"
                    >
                      Xem phiếu yêu cầu nhập #{log.purchaseRequestId.slice(-8).toUpperCase()} →
                    </Link>
                  )}
                </div>
              ))}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            {scanEvidence?.proposalId && (() => {
              const createdPrId = scanResults.find((log) => log.purchaseRequestId)?.purchaseRequestId;
              const proposalTarget = createdPrId
                ? `/admin/purchase-requests/${encodeURIComponent(createdPrId)}`
                : scanEvidence.graphId
                  ? `/admin/agent-logs?tab=trace&proposalGraph=${encodeURIComponent(scanEvidence.graphId)}`
                  : scanEvidence.sessionId
                    ? `/admin/agent-logs?scanSessionId=${encodeURIComponent(scanEvidence.sessionId)}`
                    : "/admin/agent-logs?tab=trace";
              return <Link to={proposalTarget}><Button variant="outline">Xem đề xuất</Button></Link>;
            })()}
            <Link to={scanEvidence?.sessionId ? `/admin/agent-logs?scanSessionId=${encodeURIComponent(scanEvidence.sessionId)}` : "/admin/agent-logs"}>
              <Button variant="outline">Xem bằng chứng phân tích</Button>
            </Link>
            <Link to="/admin/purchase-requests">
              <Button className="bg-amber-800 hover:bg-amber-900 text-white">
                Quản lý Yêu cầu nhập hàng
              </Button>
            </Link>
            <Button variant="outline" onClick={() => setScanModalOpen(false)}>
              Đóng
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
