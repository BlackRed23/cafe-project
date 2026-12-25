import { schedulePageLoad } from "../../utils/schedulePageLoad";
import { AdjustmentBatchSelect } from "../../features/inventory/AdjustmentBatchSelect";
import { eligibleAdjustmentBatches } from "../../features/inventory/eligibleAdjustmentBatches";
import { lotNeedsExpiryAttention, lotImportExpiryError, minReceiptDay, receiptExpiry } from "../../features/inventory/lotFeedback";
import React, { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { inventoryApi } from "../../api/inventory.api";
import { ingredientsApi } from "../../api/ingredients.api";
import type { Ingredient } from "../../types/ingredient.types";
import { InventoryAnalysisPanel } from "../../features/inventory/InventoryAnalysisPanel";
import { StockReconciliation } from "../../features/inventory/StockReconciliation";
import { AdminStocktakesPage } from "./AdminStocktakesPage";
import "../../features/agent/agent-workspace.css";
import { suppliersApi } from "../../api/suppliers.api";
import type { Inventory } from "../../types/inventory.types";
import type { SupplierProduct } from "../../types/supplier.types";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { Modal } from "../../components/common/Modal";
import { Input } from "../../components/common/Input";
import { DataTable } from "../../components/admin/DataTable";
import { AlertCircle, PlusCircle, Sliders, Settings, Package, Info } from "lucide-react";
import { getErrorMessage } from "../../api/client";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";

type InventoryTab = "ALL" | "LOW_STOCK" | "WARNING" | "EXPIRING_SOON";

type ImportIntentRecord = {
  userId: string;
  inventoryId: string;
  productName: string;
  unit: string;
  hadUnknownAttempt: boolean;
  status: "SUBMITTING" | "UNKNOWN" | "CONFLICT";
  formSnapshot: {
    inputValue: number;
    inputNote: string;
    batchCode: string;
    expirationDate: string;
    receiptCost: string;
    costMode: "unitCost" | "totalCost";
    importMode: "internal" | "supplier";
  };
  supplierSummary: {
    purchaseQuantity: number;
    purchaseUnit: string;
    finalQuantity: number;
    inventoryUnit: string;
  } | null;
  payload: Parameters<typeof inventoryApi.importInventory>[0];
};

const getImportStorageKey = (uid: string) => `cafe.inventory.import-intent.v1:${uid}`;

const loadPersistedImportIntent = (uid: string, isStaffRole: boolean): { record: ImportIntentRecord | null; degraded: boolean } => {
  if (!uid || isStaffRole || typeof window === "undefined") return { record: null, degraded: false };
  try {
    const raw = window.sessionStorage.getItem(getImportStorageKey(uid));
    if (!raw) return { record: null, degraded: false };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      window.sessionStorage.removeItem(getImportStorageKey(uid));
      return { record: null, degraded: false };
    }
    const candidate = parsed as Partial<ImportIntentRecord>;
    if (
      candidate.userId !== uid ||
      !candidate.payload ||
      typeof candidate.payload.requestId !== "string" ||
      !candidate.payload.requestId.trim() ||
      typeof candidate.payload.productId !== "string" ||
      typeof candidate.payload.expirationDate !== "string" ||
      typeof candidate.inventoryId !== "string" ||
      !candidate.formSnapshot
    ) {
      window.sessionStorage.removeItem(getImportStorageKey(uid));
      return { record: null, degraded: false };
    }
    const restoredStatus: "UNKNOWN" | "CONFLICT" = candidate.status === "CONFLICT" ? "CONFLICT" : "UNKNOWN";
    const record: ImportIntentRecord = {
      userId: uid,
      inventoryId: candidate.inventoryId,
      productName: typeof candidate.productName === "string" && candidate.productName ? candidate.productName : "Sản phẩm",
      unit: typeof candidate.unit === "string" && candidate.unit ? candidate.unit : "đơn vị",
      hadUnknownAttempt: true,
      status: restoredStatus,
      formSnapshot: {
        inputValue: Number(candidate.formSnapshot.inputValue) || 0,
        inputNote: typeof candidate.formSnapshot.inputNote === "string" ? candidate.formSnapshot.inputNote : "",
        batchCode: typeof candidate.formSnapshot.batchCode === "string" ? candidate.formSnapshot.batchCode : "",
        expirationDate: typeof candidate.formSnapshot.expirationDate === "string" ? candidate.formSnapshot.expirationDate : "",
        receiptCost: typeof candidate.formSnapshot.receiptCost === "string" ? candidate.formSnapshot.receiptCost : "",
        costMode: candidate.formSnapshot.costMode === "unitCost" ? "unitCost" : "totalCost",
        importMode: candidate.formSnapshot.importMode === "supplier" ? "supplier" : "internal",
      },
      supplierSummary: candidate.supplierSummary ?? null,
      payload: candidate.payload,
    };
    window.sessionStorage.setItem(getImportStorageKey(uid), JSON.stringify(record));
    return { record, degraded: false };
  } catch {
    return { record: null, degraded: true };
  }
};

export const AdminInventoryPage: React.FC = () => {
  const { user } = useAuth();
  return <LegacyAdminInventoryPage key={user?.id ?? "guest"} />;
};

const LegacyAdminInventoryPage: React.FC = () => {
  const navigate = useNavigate();
  const { user, isAdmin, isStaff } = useAuth();
  const currentUserId = user?.id ?? "";
  const [initialRestored] = useState(() => loadPersistedImportIntent(currentUserId, isStaff));
  const [inventories, setInventories] = useState<Inventory[]>([]);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const inventoryGroup = tab === "prepared" || tab === "ingredients"
    ? "PREPARED"
    : tab === "reconcile"
      ? "RECONCILE"
      : tab === "stocktake-history"
        ? "HISTORY"
        : "PACKAGED";
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [preparedLoading, setPreparedLoading] = useState(true);
  const [preparedError, setPreparedError] = useState<string | null>(null);
  const [preparedRefreshKey, setPreparedRefreshKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [activeInventoryTab, setActiveInventoryTab] = useState<InventoryTab>("ALL");

  const [selectedInventory, setSelectedInventory] = useState<Inventory | null>(() =>
    initialRestored.record
      ? {
          id: initialRestored.record.inventoryId,
          productId: initialRestored.record.payload.productId,
          quantity: 0,
          unit: initialRestored.record.unit,
          product: {
            id: initialRestored.record.payload.productId,
            name: initialRestored.record.productName,
            unit: initialRestored.record.unit,
          },
        }
      : null
  );
  const [modalType, setModalType] = useState<"import" | "adjust" | "threshold" | "create_pr" | null>(() =>
    initialRestored.record ? "import" : null
  );
  const [prQuantity, setPrQuantity] = useState<number>(0);
  const [prSupplierId, setPrSupplierId] = useState<string>("");
  const [inputValue, setInputValue] = useState<number>(() => initialRestored.record?.formSnapshot.inputValue ?? 0);
  const [inputNote, setInputNote] = useState(() => initialRestored.record?.formSnapshot.inputNote ?? "");
  const [adjustmentBatchId, setAdjustmentBatchId] = useState("");
  const [batchCode, setBatchCode] = useState(() => initialRestored.record?.formSnapshot.batchCode ?? "");
  const [expirationDate, setExpirationDate] = useState(() => initialRestored.record?.formSnapshot.expirationDate ?? "");
  const [receiptCost, setReceiptCost] = useState(() => initialRestored.record?.formSnapshot.receiptCost ?? "");
  const [costMode, setCostMode] = useState<"unitCost" | "totalCost">(() => initialRestored.record?.formSnapshot.costMode ?? "totalCost");
  const [importUncertain, setImportUncertain] = useState(() => Boolean(initialRestored.record));
  const [activeImportRequestId, setActiveImportRequestId] = useState(() => initialRestored.record?.payload.requestId ?? "");
  const [importStatus, setImportStatus] = useState<"IDLE" | "SUBMITTING" | "UNKNOWN" | "CONFLICT">(() =>
    initialRestored.record ? initialRestored.record.status : "IDLE"
  );
  const [importPersistenceDegraded, setImportPersistenceDegraded] = useState(() => initialRestored.degraded);
  const [reconcileHint, setReconcileHint] = useState<string | null>(() =>
    initialRestored.record
      ? "Đã khôi phục giao dịch nhập kho chưa xác định kết quả từ phiên trước. Hệ thống không tự gửi lại; vui lòng đối soát hoặc thử lại cùng mã yêu cầu."
      : null
  );
  const [verifiedNotCommittedRequestId, setVerifiedNotCommittedRequestId] = useState<string | null>(null);
  const importLock = React.useRef(false);
  const importIntent = React.useRef<ImportIntentRecord | null>(initialRestored.record);
  const [importMode, setImportMode] = useState<"internal" | "supplier">(() => initialRestored.record?.formSnapshot.importMode ?? "internal");
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [thresholdSuggestion, setThresholdSuggestion] = useState<Awaited<ReturnType<typeof inventoryApi.getThresholdSuggestion>> | null>(null);
  const [isSuggesting, setIsSuggesting] = useState(false);

  const globalToast = useToast();



  const persistImportIntent = (record: ImportIntentRecord) => {
    if (!record.userId) return;
    try {
      window.sessionStorage.setItem(getImportStorageKey(record.userId), JSON.stringify(record));
      setImportPersistenceDegraded(false);
    } catch {
      setImportPersistenceDegraded(true);
    }
  };

  const clearPersistedImportIntent = (uid: string) => {
    if (!uid) return;
    try {
      window.sessionStorage.removeItem(getImportStorageKey(uid));
    } catch {
      /* Ignore storage removal errors */
    }
  };

  const clearActiveImportIntent = (uid = importIntent.current?.userId || currentUserId) => {
    clearPersistedImportIntent(uid);
    importIntent.current = null;
    setImportUncertain(false);
    setActiveImportRequestId("");
    setImportStatus("IDLE");
    setReconcileHint(null);
    setVerifiedNotCommittedRequestId(null);
  };

  const fetchInventories = async (options?: { silent?: boolean; throwOnError?: boolean }) => {
    try {
      if (!options?.silent) setIsLoading(true);
      const data = await inventoryApi.getInventories();
      setInventories(data);
      const pending = importIntent.current;
      if (pending) {
        const matched = data.find(
          (inv) => inv.id === pending.inventoryId || inv.inventoryId === pending.inventoryId || inv.productId === pending.payload.productId
        );
        if (matched) setSelectedInventory(matched);
      } else {
        setSelectedInventory((prev) => {
          if (!prev) return null;
          return data.find((inv) => inv.id === prev.id || inv.productId === prev.productId) ?? prev;
        });
      }
      if (!options?.silent) setError(null);
      return data;
    } catch (err) {
      if (!options?.silent) setError("Không thể tải thông tin tồn kho.");
      if (options?.throwOnError) throw err;
      return null;
    } finally {
      if (!options?.silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    const fetchSupplierProducts = async () => {
      try {
        if (!isStaff) {
          const data = await suppliersApi.getSupplierProducts();
          setSupplierProducts(data);
        }
      } catch { /* Supplier options are optional on this screen. */ }
    };
    void fetchSupplierProducts();
  }, [isStaff]);

  useEffect(() => {
    const cleanup = schedulePageLoad(() => { void fetchInventories(); });
    const handleInventoryUpdated = () => {
      void fetchInventories({ silent: true });
      setPreparedRefreshKey((prev) => prev + 1);
    };
    window.addEventListener("inventory-updated", handleInventoryUpdated);
    return () => {
      cleanup?.();
      window.removeEventListener("inventory-updated", handleInventoryUpdated);
    };
  }, []);

  useEffect(() => {
    if (inventoryGroup !== "PREPARED") return;
    let cancelled = false;
    ingredientsApi.getIngredients()
      .then(rows => {
        if (!Array.isArray(rows)) throw new Error("Invalid inventory response");
        if (!cancelled) setIngredients(rows.filter(row => row.isActive));
      })
      .catch(() => { if (!cancelled) { setIngredients([]); setPreparedError("Không thể tải tồn kho nguyên liệu. Vui lòng thử lại."); } })
      .finally(() => { if (!cancelled) setPreparedLoading(false); });
    return () => { cancelled = true; };
  }, [inventoryGroup, preparedRefreshKey]);

  const getInventoryStatus = (availableStock: number, threshold?: number | null): "OUT_OF_STOCK" | "LOW_STOCK" | "WARNING" | "IN_STOCK" | "MISSING_THRESHOLD" => {
    if (threshold === undefined || threshold === null || !Number.isFinite(threshold)) return "MISSING_THRESHOLD";

    if (availableStock <= 0) return "OUT_OF_STOCK";
    if (availableStock <= threshold) return "LOW_STOCK";
    if (availableStock <= threshold * 1.5) return "WARNING";
    return "IN_STOCK";
  };

  const isDiscontinued = (inv: Inventory) =>
    inv.replenishmentEligible === false || inv.businessStatus === "DISCONTINUED" ||
    inv.productIsActive === false || inv.product?.isActive === false;

  const getInventoryStatusView = (inventory: Inventory) => {
    const availableStock = Number(
      inventory.availableStock ?? inventory.quantity ?? 0
    );

    if (isDiscontinued(inventory)) {
      if (availableStock <= 0) {
        return {
          label: "Hết tồn khả dụng",
          className: "border-slate-300 bg-slate-100 text-slate-600",
        };
      }
      return {
        label: "Còn tồn kho",
        className: "border-slate-300 bg-slate-50 text-slate-700",
      };
    }

    const minThreshold = inventory.minThreshold ?? inventory.min_threshold;

    if (minThreshold === undefined || minThreshold === null) {
      return { label: "Thiếu ngưỡng", className: "border-slate-300 bg-slate-100 text-slate-700" };
    }

    if (availableStock <= 0) {
      return {
        label: "Hết hàng",
        className: "border-red-200 bg-red-50 text-red-700",
      };
    }

    if (availableStock <= minThreshold) {
      return {
        label: "Cần nhập hàng",
        className: "border-rose-200 bg-rose-50 text-rose-700",
      };
    }

    if (availableStock <= minThreshold * 1.5) {
      return {
        label: "Sắp hết",
        className: "border-amber-200 bg-amber-50 text-amber-700",
      };
    }

    return {
      label: "Bình thường",
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  };

  const getThresholdWarning = () => {
    if (modalType !== "threshold" || !thresholdSuggestion) return null;

    if (inputValue < thresholdSuggestion.leadTimeDemand) {
      return {
        type: "strong",
        message: "Ngưỡng này quá thấp so với tốc độ bán và thời gian nhập hàng.",
      };
    }

    if (inputValue < thresholdSuggestion.recommendedThreshold) {
      return {
        type: "warning",
        message: "Ngưỡng thấp hơn đề xuất, có nguy cơ thiếu hàng trong thời gian chờ nhập.",
      };
    }

    if (inputValue > thresholdSuggestion.recommendedThreshold * 3) {
      return {
        type: "warning",
        message: "Ngưỡng này cao bất thường, có thể gây tồn kho quá nhiều.",
      };
    }

    return null;
  };

  const handleOpenModal = async (inv: Inventory, type: "import" | "adjust" | "threshold" | "create_pr") => {
    if (importLock.current) return;
    if (importIntent.current && importIntent.current.userId === currentUserId) {
      const matched = inventories.find(
        (item) => item.id === importIntent.current?.inventoryId || item.productId === importIntent.current?.payload.productId
      );
      setSelectedInventory(matched ?? inv);
      setModalType("import");
      setImportUncertain(true);
      setActiveImportRequestId(importIntent.current.payload.requestId);
      setInputValue(importIntent.current.formSnapshot.inputValue);
      setInputNote(importIntent.current.formSnapshot.inputNote);
      setBatchCode(importIntent.current.formSnapshot.batchCode);
      setExpirationDate(importIntent.current.formSnapshot.expirationDate);
      setReceiptCost(importIntent.current.formSnapshot.receiptCost);
      setCostMode(importIntent.current.formSnapshot.costMode);
      setImportMode(importIntent.current.formSnapshot.importMode);
      if (type !== "import" || inv.productId !== importIntent.current.payload.productId) {
        globalToast.warning("Đang có giao dịch nhập kho chưa xác định kết quả. Vui lòng hoàn tất đối soát trước khi mở thao tác mới.");
      }
      return;
    }
    setSelectedInventory(inv);
    setModalType(type);
    setInputValue(type === "threshold" ? (inv.minThreshold ?? inv.min_threshold ?? 0) : type === "adjust" ? inv.quantity : 0);
    setInputNote("");
    if (type === "import") {
      setBatchCode("");
      setExpirationDate("");
      setReceiptCost("");
      setCostMode("totalCost");
      setImportMode("internal");
      setReconcileHint(null);
      setVerifiedNotCommittedRequestId(null);
    }
    
    if (type === "create_pr") {
      const sps = supplierProducts.filter(sp => sp.productId === inv.productId);
      if (sps.length > 0) {
        setPrSupplierId(sps[0].supplierId);
      } else {
        setPrSupplierId("");
      }
      
      const available = inv.availableStock ?? inv.quantity;
      const minThreshold = inv.minThreshold ?? inv.min_threshold ?? 0;
      const moq = sps[0]?.minOrderQuantity ?? 1;
      const suggestedQuantity = Math.max(minThreshold - available, moq);
      setPrQuantity(suggestedQuantity);
    }
    if (type === "threshold") {
      setIsSuggesting(true);
      setThresholdSuggestion(null);
      try {
        const suggestion = await inventoryApi.getThresholdSuggestion(inv.inventoryId ?? inv.id);
        setThresholdSuggestion(suggestion);
      } catch {
        console.error("Failed to load suggestion");
      } finally {
        setIsSuggesting(false);
      }
    }
  };



  const forceCloseAndResetModal = () => {
    clearActiveImportIntent();
    setSelectedInventory(null);
    setModalType(null);
    setAdjustmentBatchId("");
    setInputValue(0);
    setInputNote("");
    setBatchCode("");
    setExpirationDate("");
    setReceiptCost("");
    setCostMode("totalCost");
    setPrQuantity(0);
    setPrSupplierId("");
    setImportMode("internal");
    setThresholdSuggestion(null);
  };

  const handleCloseModal = () => {
    if (importLock.current) return;
    if (modalType === "import" && (importUncertain || importIntent.current)) return;
    forceCloseAndResetModal();
  };

  const handleReconcilePendingImport = async () => {
    const pending = importIntent.current;
    if (!pending || importLock.current) return;
    importLock.current = true;
    setModalLoading(true);
    try {
      const [latestInventories, transactions] = await Promise.all([
        fetchInventories({ silent: true, throwOnError: true }),
        inventoryApi.getInventoryTransactions(),
      ]);
      const matchedTx = transactions.find(
        (tx) =>
          tx.referenceType === "InventoryImport" &&
          tx.referenceId === pending.payload.requestId &&
          (tx.productId === pending.payload.productId || tx.product_id === pending.payload.productId)
      );
      if (matchedTx) {
        clearActiveImportIntent(pending.userId);
        setSelectedInventory(null);
        setModalType(null);
        setInputValue(0);
        setInputNote("");
        setBatchCode("");
        setExpirationDate("");
        setReceiptCost("");
        setCostMode("totalCost");
        setImportMode("internal");
        window.dispatchEvent(new CustomEvent("refresh-notifications"));
        window.dispatchEvent(new CustomEvent("inventory-updated"));
        globalToast.success(
          `Đối soát xác nhận phiếu nhập (mã ${pending.payload.requestId.slice(0, 8)}...${matchedTx.batchCode ? `, lô ${matchedTx.batchCode}` : ""}) đã được ghi nhận. Không gửi lại để tránh trùng.`
        );
        return;
      }

      const refreshedTarget = latestInventories?.find(
        (inv) => inv.id === pending.inventoryId || inv.productId === pending.payload.productId
      );
      const requestedBatchCode = pending.payload.batchCode?.trim();
      const conflictingBatch = requestedBatchCode
        ? refreshedTarget?.batches?.find((b) => b.batchCode === requestedBatchCode)
        : undefined;

      if (conflictingBatch) {
        const nextConflictRecord: NonNullable<typeof importIntent.current> = {
          ...pending,
          status: "CONFLICT",
        };
        importIntent.current = nextConflictRecord;
        persistImportIntent(nextConflictRecord);
        setImportStatus("CONFLICT");
        setVerifiedNotCommittedRequestId(pending.payload.requestId);
        setReconcileHint(
          `Lịch sử kho không có giao dịch mang mã yêu cầu ${pending.payload.requestId}, nhưng mã lô "${requestedBatchCode}" đã tồn tại ở giao dịch khác (tồn lô: ${conflictingBatch.quantity}). Giao dịch đang giữ chưa được ghi nhận; bạn có thể mở khóa để đổi mã lô và tạo mã yêu cầu mới.`
        );
        globalToast.warning("Đối soát phát hiện mã lô bị trùng với giao dịch khác và mã yêu cầu này chưa được ghi nhận.");
        return;
      }

      setVerifiedNotCommittedRequestId(pending.payload.requestId);
      if (pending.status === "CONFLICT") {
        setReconcileHint(
          `Lịch sử giao dịch kho đã tải thành công (${transactions.length} bản ghi) và xác nhận mã yêu cầu ${pending.payload.requestId} không được ghi nhận cho phiếu này (xung đột HTTP 409). Bạn có thể bấm mở phiên mới bên dưới để chỉnh sửa dữ liệu.`
        );
      } else {
        setReconcileHint(
          `Đã đối soát ${transactions.length} bản ghi lịch sử giao dịch kho: chưa thấy mã yêu cầu ${pending.payload.requestId} được ghi nhận. Phiên vẫn được giữ nguyên; bạn có thể bấm "Thử lại cùng mã nhập kho" để hoàn tất an toàn hoặc xác nhận hủy để tạo mã mới.`
        );
      }
      globalToast.info("Đã đối soát lịch sử giao dịch kho: chưa thấy giao dịch này được ghi nhận.");
    } catch (err) {
      setVerifiedNotCommittedRequestId(null);
      setReconcileHint("Không thể tải lịch sử giao dịch kho để xác minh. Hệ thống tiếp tục giữ nguyên mã yêu cầu để bảo vệ dữ liệu.");
      globalToast.error(getErrorMessage(err) || "Chưa tải được lịch sử giao dịch kho để đối soát.");
    } finally {
      importLock.current = false;
      setModalLoading(false);
    }
  };

  const handleReleaseVerifiedNotCommitted = () => {
    const pending = importIntent.current;
    if (!pending || importLock.current) return;
    if (verifiedNotCommittedRequestId !== pending.payload.requestId) return;
    clearActiveImportIntent(pending.userId);
    globalToast.info("Đã kết thúc mã yêu cầu cũ sau khi đối soát lịch sử xác nhận chưa ghi nhận. Bạn có thể sửa dữ liệu và gửi với mã mới.");
  };

  const handleSaveSuggestedThreshold = async () => {
    if (!selectedInventory || !thresholdSuggestion) return;

    setModalLoading(true);
    try {
      await inventoryApi.updateInventory(selectedInventory.productId, {
        minThreshold: thresholdSuggestion.recommendedThreshold,
      });
      globalToast.success("Đã lưu ngưỡng đề xuất.");
      await fetchInventories();
      handleCloseModal();
    } catch (err) {
      globalToast.error(getErrorMessage(err) || "Không thể lưu ngưỡng đề xuất.");
    } finally {
      setModalLoading(false);
    }
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInventory) return;

    if (modalType === "import" && !importIntent.current && inputValue <= 0) {
      globalToast.error("Số lượng nhập thêm phải lớn hơn 0");
      return;
    }
    if (modalType === "adjust" && inputValue < 0) {
      globalToast.error("Số lượng thực tế không được âm");
      return;
    }
    if (modalType === "threshold" && inputValue < 0) {
      globalToast.error("Ngưỡng không được âm");
      return;
    }

    if (modalType === "create_pr") {
      if (!prSupplierId) {
        globalToast.error("Vui lòng chọn nhà cung cấp");
        return;
      }
      if (prQuantity <= 0) {
        globalToast.error("Số lượng đề xuất phải lớn hơn 0");
        return;
      }
      setModalLoading(true);
      globalToast.info("Đang tạo yêu cầu nhập hàng...");
      try {
        const response = await purchaseRequestsApi.createPurchaseRequest({
          supplierId: prSupplierId,
          notes: inputNote.trim() || undefined,
          items: [{
            inventoryId: selectedInventory.inventoryId ?? selectedInventory.id,
            quantity: prQuantity
          }]
        });
        
        const createdRequest = response;
        const createdRequestId = createdRequest?.id;

        if (createdRequestId) {
          globalToast.success("Tạo yêu cầu nhập hàng thành công. Đang chuyển đến chi tiết yêu cầu...");
          handleCloseModal();
          navigate(`/admin/purchase-requests/${createdRequestId}`);
        } else {
          globalToast.success("Tạo yêu cầu nhập hàng thành công.");
          handleCloseModal();
          await fetchInventories();
          navigate("/admin/purchase-requests");
        }
        window.dispatchEvent(new CustomEvent("refresh-notifications"));
      } catch (err) {
        globalToast.info(getErrorMessage(err) || "Không thể tạo yêu cầu nhập hàng, vui lòng thử lại.", "error");
      } finally {
        setModalLoading(false);
      }
      return;
    }

    if (modalType === "import") {
      if (importLock.current) return;
      importLock.current = true;
      setModalLoading(true);
      try {
        const wasRetry = Boolean(importIntent.current);
        let currentRecord = importIntent.current;

        if (currentRecord && currentRecord.userId && currentUserId && currentRecord.userId !== currentUserId) {
          importIntent.current = null;
          setImportUncertain(false);
          setActiveImportRequestId("");
          setImportStatus("IDLE");
          globalToast.error("Phiên tài khoản đã thay đổi. Không sử dụng lại mã yêu cầu của tài khoản khác.");
          return;
        }

        if (currentRecord && currentRecord.status === "CONFLICT") {
          globalToast.warning("Giao dịch đang ở trạng thái xung đột (HTTP 409). Vui lòng bấm Đối soát lịch sử giao dịch kho thay vì gửi lặp.");
          return;
        }

        if (!currentRecord) {
          const supplierProduct = supplierProducts.find((sp) => sp.productId === selectedInventory.productId);
          const hasSupplierConversion = Boolean(
            supplierProduct?.purchaseUnit &&
            supplierProduct?.conversionQuantity &&
            supplierProduct?.conversionTargetUnit
          );
          const inventoryUnit = selectedInventory.unit || selectedInventory.product?.unit || "đơn vị";
          const conversionWarning = hasSupplierConversion && supplierProduct?.conversionTargetUnit !== inventoryUnit;
          const isSupplierMode = importMode === "supplier" && hasSupplierConversion && !conversionWarning;
          if (importMode === "supplier" && !isSupplierMode) {
            globalToast.error("Quy cách nhập đã thay đổi. Chọn lại đơn vị nhập kho.");
            return;
          }
          const finalQuantity = isSupplierMode ? inputValue * supplierProduct!.conversionQuantity! : inputValue;

          if (!Number.isSafeInteger(finalQuantity) || finalQuantity <= 0 || finalQuantity > 2147483647) {
            globalToast.error("Số lượng tồn sau quy đổi phải là số nguyên dương.");
            return;
          }
          const expiryError = lotImportExpiryError({}, expirationDate);
          if (!expirationDate || expiryError) {
            globalToast.error(expiryError || "Vui lòng nhập ngày hết hạn");
            return;
          }
          const numericCost = Number(receiptCost);
          if (!receiptCost.trim() || !Number.isFinite(numericCost) || numericCost < 0) {
            globalToast.error("Vui lòng nhập chi phí hợp lệ.");
            return;
          }
          if (costMode === "unitCost" && !/^\d{1,14}(?:\.\d{1,4})?$/.test(String(numericCost))) {
            globalToast.error("Đơn giá tối đa 14 chữ số nguyên và 4 chữ số thập phân.");
            return;
          }
          if (costMode === "totalCost" && !/^\d{1,12}(?:\.\d{1,2})?$/.test(String(numericCost))) {
            globalToast.error("Tổng tiền tối đa 12 chữ số nguyên và 2 chữ số thập phân.");
            return;
          }

          const generatedRequestId = crypto.randomUUID();
          const frozenPayload: Parameters<typeof inventoryApi.importInventory>[0] = {
            productId: selectedInventory.productId,
            requestId: generatedRequestId,
            ...(isSupplierMode ? { purchaseQuantity: inputValue, supplierId: supplierProduct!.supplierId } : { quantity: finalQuantity }),
            ...(costMode === "unitCost" ? { unitCost: numericCost } : { totalCost: numericCost }),
            note: inputNote.trim() || undefined,
            batchCode: batchCode.trim() || undefined,
            expirationDate: receiptExpiry(expirationDate),
          };
          currentRecord = {
            userId: currentUserId,
            inventoryId: selectedInventory.inventoryId ?? selectedInventory.id,
            productName: selectedInventory.product?.name || selectedInventory.productName || "Sản phẩm",
            unit: inventoryUnit,
            hadUnknownAttempt: false,
            status: "SUBMITTING",
            formSnapshot: {
              inputValue,
              inputNote,
              batchCode,
              expirationDate,
              receiptCost,
              costMode,
              importMode,
            },
            supplierSummary: isSupplierMode
              ? {
                  purchaseQuantity: inputValue,
                  purchaseUnit: supplierProduct!.purchaseUnit!,
                  finalQuantity,
                  inventoryUnit,
                }
              : null,
            payload: frozenPayload,
          };
          importIntent.current = currentRecord;
          setActiveImportRequestId(generatedRequestId);
          setImportStatus("SUBMITTING");
          setReconcileHint(null);
          setVerifiedNotCommittedRequestId(null);
          persistImportIntent(currentRecord);
        } else {
          setImportStatus("SUBMITTING");
          setVerifiedNotCommittedRequestId(null);
        }

        const res = await inventoryApi.importInventory(currentRecord.payload);
        const minThreshold = res.minThreshold ?? res.min_threshold ?? 0;
        const warning = res.warnings?.[0]?.message;
        const frozenSummary = currentRecord.supplierSummary;

        // CONFIRMED_SUCCESS: release intent and close modal immediately before refreshing UI
        forceCloseAndResetModal();
        setInventories((prev) =>
          prev.map((item) =>
            item.id === res.inventory.id || item.productId === res.inventory.productId
              ? { ...item, ...res.inventory, product: res.inventory.product ?? item.product }
              : item
          )
        );

        let successMessage = "Đã xác nhận phiếu nhập kho.";
        if (frozenSummary) {
          successMessage = `Đã nhập ${frozenSummary.purchaseQuantity} ${frozenSummary.purchaseUnit}, quy đổi thành ${frozenSummary.finalQuantity} ${frozenSummary.inventoryUnit}.`;
        } else if (res.message) {
          successMessage = res.message;
        }

        if (wasRetry) {
          globalToast.success("Đã xác nhận phiếu nhập kho theo mã yêu cầu cũ.");
          if (warning) globalToast.warning(warning);
        } else if (res.quantity <= minThreshold) {
          globalToast.warning(warning || "Nhập kho thành công nhưng số lượng sau nhập vẫn thấp hơn ngưỡng tối thiểu.");
        } else {
          globalToast.success(successMessage);
        }

        window.dispatchEvent(new CustomEvent("refresh-notifications"));
        window.dispatchEvent(new CustomEvent("inventory-updated"));
        try {
          await fetchInventories({ silent: true, throwOnError: true });
        } catch {
          globalToast.warning("Nhập kho đã thành công nhưng chưa tải lại được danh sách mới nhất. Vui lòng tải lại trang.");
        }
      } catch (err) {
        const msg = getErrorMessage(err);
        const status = (err as { response?: { status?: number } })?.response?.status;
        const active = importIntent.current;
        const isFirstAttemptDefiniteNotCommitted =
          Boolean(active && !active.hadUnknownAttempt) &&
          typeof status === "number" &&
          status >= 400 &&
          status < 500 &&
          status !== 408 &&
          status !== 409 &&
          status !== 429;

        if (isFirstAttemptDefiniteNotCommitted && active) {
          // CONFIRMED_NOT_COMMITTED on first attempt only
          clearActiveImportIntent(active.userId);
        } else if (active) {
          // UNKNOWN or HTTP 409 (or 4xx after a prior UNKNOWN attempt — H09/RID-09)
          const nextStatus: "UNKNOWN" | "CONFLICT" = status === 409 ? "CONFLICT" : "UNKNOWN";
          const updatedRecord: NonNullable<typeof importIntent.current> = {
            ...active,
            hadUnknownAttempt: true,
            status: nextStatus,
          };
          importIntent.current = updatedRecord;
          persistImportIntent(updatedRecord);
          setActiveImportRequestId(updatedRecord.payload.requestId);
          setImportStatus(nextStatus);
          setImportUncertain(true);
          if (status === 409) {
            setReconcileHint(
              "Máy chủ trả về xung đột (HTTP 409 — mã yêu cầu hoặc mã lô bị xung đột). Hệ thống giữ nguyên thông tin và tạm khóa gửi lặp; hãy bấm \"Đối soát lịch sử giao dịch kho\" để xác minh kết quả thực tế."
            );
          } else if (active.hadUnknownAttempt && status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
            setReconcileHint(
              `Lần gửi lại nhận mã HTTP ${status}, nhưng giao dịch trước đó đã ở trạng thái chưa rõ kết quả nên lỗi này không chứng minh lần đầu chưa ghi nhận. Hãy bấm "Đối soát lịch sử giao dịch kho" để kiểm tra.`
            );
          }
        }
        globalToast.error(msg || "Không thể nhập kho, vui lòng thử lại.");
      } finally {
        importLock.current = false;
        setModalLoading(false);
      }
      return;
    }

    setModalLoading(true);
    try {
      if (modalType === "adjust") {
        const batch = eligibleAdjustmentBatches(selectedInventory).find(item => item.id === adjustmentBatchId);
        if (!batch) throw new Error("Vui lòng chọn lô còn hạn để điều chỉnh.");
        if (!Number.isInteger(inputValue) || inputValue < 0) throw new Error("Số lượng thực tế của lô phải là số nguyên không âm.");
        const diff = inputValue - batch.quantity;
        if (diff === 0) {
          globalToast.success("Điều chỉnh tồn kho thành công.");
          handleCloseModal();
          return;
        }
        const res = await inventoryApi.adjustInventory({
          productId: selectedInventory.productId,
          quantity: diff, batchId: adjustmentBatchId,
          note: inputNote.trim() || undefined,
        });
        const minThreshold = res.minThreshold ?? res.min_threshold ?? 0;
        const warning = res.warnings?.[0]?.message;
        if (res.quantity <= minThreshold) {
          globalToast.warning(warning || "Điều chỉnh thành công. Số lượng sau điều chỉnh thấp hơn ngưỡng, cần nhập hàng.");
        } else {
          globalToast.success(res.message || "Điều chỉnh tồn kho thành công.");
        }
      } else if (modalType === "threshold") {
        const res = await inventoryApi.updateInventory(selectedInventory.productId, {
          minThreshold: inputValue,
        });
        if (res.warnings?.length) {
          globalToast.warning(res.warnings[0].message || "Đã cập nhật ngưỡng tồn kho.");
        } else {
          globalToast.success(res.message || "Cập nhật ngưỡng tồn kho thành công.");
        }
      }
      handleCloseModal();
      window.dispatchEvent(new CustomEvent("refresh-notifications"));
      await fetchInventories({ silent: true });
    } catch (err) {
      const msg = getErrorMessage(err);
      if (modalType === "adjust") {
        globalToast.error(msg || "Không thể điều chỉnh tồn kho, vui lòng thử lại.");
      } else {
        globalToast.error(msg || "Không thể cập nhật ngưỡng, vui lòng thử lại.");
      }
    } finally {
      setModalLoading(false);
    }
  };

  const filteredInventories = inventories.filter((inv) => {
    const query = search.toLowerCase();
    const matchesSearch =
      (inv.product?.name || "").toLowerCase().includes(query) ||
      (inv.product?.sku || inv.sku || "").toLowerCase().includes(query);
    const discontinued = isDiscontinued(inv);
    const threshold = inv.minThreshold ?? inv.min_threshold;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);

    if (activeInventoryTab === "LOW_STOCK") {
      return matchesSearch && !discontinued && (status === "OUT_OF_STOCK" || status === "LOW_STOCK");
    }
    if (activeInventoryTab === "WARNING") {
      return matchesSearch && !discontinued && status === "WARNING";
    }
    if (activeInventoryTab === "EXPIRING_SOON") {
      const hasExpiringBatch = inv.batches?.some((b) => {
          return b.quantity > 0 && lotNeedsExpiryAttention(b);
      });
      return matchesSearch && hasExpiringBatch;
    }
    return matchesSearch;
  });

  // Count stats (exclude discontinued products from automatic replenishment alerts)
  const lowCount = inventories.filter((inv) => {
    if (isDiscontinued(inv)) return false;
    const threshold = inv.minThreshold ?? inv.min_threshold;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "OUT_OF_STOCK" || status === "LOW_STOCK";
  }).length;
  
  const warnCount = inventories.filter((inv) => {
    if (isDiscontinued(inv)) return false;
    const threshold = inv.minThreshold ?? inv.min_threshold;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "WARNING";
  }).length;

  const missingThresholdCount = inventories.filter(inv => !isDiscontinued(inv) && inv.minThreshold == null && inv.min_threshold == null).length;

  const expiringCount = inventories.filter((inv) => {
    return inv.batches?.some((b) => {
        return b.quantity > 0 && lotNeedsExpiryAttention(b);
    });
  }).length;

  const columns = [
    {
      header: "Sản phẩm",
      render: (inv: Inventory) => {
        const discontinued = isDiscontinued(inv);
        const threshold = inv.minThreshold ?? inv.min_threshold;
        const available = inv.availableStock ?? inv.quantity;
        const status = getInventoryStatus(available, threshold);
        const isLow = !discontinued && (status === "OUT_OF_STOCK" || status === "LOW_STOCK");
        
        const expiringBatches = (inv.batches || []).filter((b) => {
            return b.quantity > 0 && lotNeedsExpiryAttention(b);
        });

        return (
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              {isLow && <AlertCircle className="text-rose-500 flex-shrink-0 animate-pulse" size={15} />}
              <span className={`font-semibold ${isLow ? "text-rose-700" : "text-slate-800"}`}>
                {inv.product?.name || "Sản phẩm không tên"}
              </span>
              <span className="text-xs text-slate-500">{inv.product?.sku || inv.sku}</span>
              {discontinued && (
                <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                  Ngừng bán
                </span>
              )}
            </div>
            {expiringBatches.length > 0 && (
              <span className="bg-orange-100 text-orange-700 text-[10px] font-bold px-1.5 py-0.5 rounded w-fit">
                {expiringBatches.length} lô cận/hết hạn
              </span>
            )}
          </div>
        );
      },
    },
    {
      header: "Tồn kho",
      render: (inv: Inventory) => {
        const discontinued = isDiscontinued(inv);
        const threshold = inv.minThreshold ?? inv.min_threshold;
        const available = inv.availableStock ?? inv.quantity;
        const reserved = inv.reservedStock ?? 0;
        const isLow = !discontinued && threshold !== null && threshold !== undefined && available < threshold;
        return (
          <div className="flex flex-col">
            <span className={`font-bold ${isLow ? "text-rose-600" : discontinued ? "text-slate-700" : "text-emerald-700"} text-[15px]`}>
              {available}{" "}
              <span className="text-xs text-slate-500 font-normal">
                khả dụng ({inv.product?.unit || inv.unit || "đơn vị"})
              </span>
            </span>
            <span className="text-xs text-slate-500 mt-1 font-medium bg-slate-100 px-1.5 py-0.5 rounded w-fit">
              Tổng: {inv.quantity} | Giữ: {reserved}
            </span>
          </div>
        );
      },
    },
    {
      header: "Ngưỡng tối thiểu",
      render: (inv: Inventory) => (
        <span className="font-medium text-slate-500 text-sm">
          {inv.minThreshold ?? inv.min_threshold ?? "Chưa cấu hình"}
        </span>
      ),
    },
    {
      header: "Hàng an toàn",
      render: (inv: Inventory) => (
        <span 
          className="font-medium text-slate-500 text-sm cursor-help" 
          title="Hàng an toàn = lượng dự phòng để tránh thiếu hàng trong thời gian chờ nhập."
        >
          {inv.safetyStock !== undefined && inv.safetyStock !== null ? inv.safetyStock : "—"}
        </span>
      ),
    },
    {
      header: "Trạng thái",
      render: (inv: Inventory) => {
        const statusView = getInventoryStatusView(inv);
        return (
          <span
            className={`inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold ${statusView.className}`}
          >
            {statusView.label}
          </span>
        );
      },
    },
    {
      header: "Thao tác",
      className: "text-right",
      render: (inv: Inventory) => {
        const discontinued = isDiscontinued(inv);
        const threshold = inv.minThreshold ?? inv.min_threshold;
        const available = inv.availableStock ?? inv.quantity;
        const safetyStock = inv.safetyStock ?? 0;
        const warningThreshold = threshold === null || threshold === undefined ? null : threshold + safetyStock;
        
        const shouldShowPRBtn = !discontinued && warningThreshold !== null && available <= warningThreshold;
        const hasSupplier = supplierProducts.some(sp => sp.productId === inv.productId);

        const actionBtnClass = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap";

        return (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/admin/inventory/${inv.id}`);
              }}
              className={`${actionBtnClass} border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
            >
              Chi tiết
            </button>
            {!isStaff && (
              <>
                {shouldShowPRBtn && !inv.hasOpenPurchaseRequest && (
                  hasSupplier ? (
                    <button
                      onClick={() => handleOpenModal(inv, "create_pr")}
                      className={`${actionBtnClass} border-amber-600 bg-amber-600 text-white hover:bg-amber-700`}
                    >
                      <PlusCircle size={13} /> Tạo YC nhập
                    </button>
                  ) : (
                    <span className={`${actionBtnClass} bg-slate-100 text-slate-600 border-slate-200`}>
                      Thiếu NCC
                    </span>
                  )
                )}
                {inv.hasOpenPurchaseRequest && (() => {
                  const state = inv.openPurchaseRequestReconciliationState;
                  const meta = state === "ANALYZING"
                    ? { label: "Đang đánh giá nhu cầu", cls: "border-sky-200 bg-sky-50 text-sky-700" }
                    : state === "CANCEL"
                      ? { label: "Đề xuất hủy yêu cầu", cls: "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100" }
                      : state === "DECREASE"
                        ? { label: "Đề xuất giảm lượng nhập", cls: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" }
                        : state === "INCREASE"
                          ? { label: "Đề xuất tăng lượng nhập", cls: "border-orange-300 bg-orange-50 text-orange-800 hover:bg-orange-100" }
                          : state === "KEEP"
                            ? { label: "Giữ nguyên yêu cầu", cls: "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" }
                            : state === "REVIEW"
                              ? { label: "Cần đối soát yêu cầu", cls: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100" }
                              : { label: "Đã có yêu cầu", cls: "border-amber-200 bg-amber-50 text-amber-700" };
                  return (
                    <Link
                      to={`/admin/purchase-requests/${inv.openPurchaseRequestId}`}
                      title={inv.openPurchaseRequestProposal?.reason || meta.label}
                      className={`${actionBtnClass} ${meta.cls}`}
                    >
                      {meta.label}
                    </Link>
                  );
                })()}
                {!discontinued && (
                  <>
                    <button
                      onClick={() => handleOpenModal(inv, "import")}
                      className={`${actionBtnClass} border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
                    >
                      <PlusCircle size={13} /> Nhập kho
                    </button>
                    <button
                      onClick={() => handleOpenModal(inv, "adjust")}
                      className={`${actionBtnClass} border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
                    >
                      <Sliders size={13} /> Điều chỉnh
                    </button>
                    <button
                      onClick={() => handleOpenModal(inv, "threshold")}
                      className={`${actionBtnClass} border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
                    >
                      <Settings size={13} /> Ngưỡng
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        );
      },
    },
  ];

  const formatIngredientQuantity = (value: number | null | undefined, unit: string) =>
    typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("vi-VN", { maximumFractionDigits: 3 }) + " " + unit : "Chưa có số liệu";
  const ingredientStatus = (row: Ingredient) => {
    if (typeof row.availableQuantity !== "number" || !Number.isFinite(row.availableQuantity)) return "UNKNOWN";
    if (row.availableQuantity <= 0) return "OUT_OF_STOCK";
    if (typeof row.minThreshold !== "number" || !Number.isFinite(row.minThreshold)) return "MISSING_THRESHOLD";
    if (row.availableQuantity <= row.minThreshold) return "LOW_STOCK";
    if (row.availableQuantity <= row.minThreshold * 1.5) return "WARNING";
    return "IN_STOCK";
  };
  const ingredientLow = (row: Ingredient) => ["OUT_OF_STOCK", "LOW_STOCK"].includes(ingredientStatus(row));
  const ingredientWarning = (row: Ingredient) => ["WARNING", "MISSING_THRESHOLD", "UNKNOWN"].includes(ingredientStatus(row));
  const ingredientExpiring = (row: Ingredient) => row.batches?.some(batch =>
    Number(batch.quantityRemaining) > 0 && lotNeedsExpiryAttention(batch)) ?? false;
  const filteredIngredients = ingredients.filter(row =>
    (row.name + " " + row.sku).toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi")) &&
    (activeInventoryTab === "ALL" || (activeInventoryTab === "LOW_STOCK" && ingredientLow(row)) ||
      (activeInventoryTab === "WARNING" && ingredientWarning(row)) ||
      (activeInventoryTab === "EXPIRING_SOON" && ingredientExpiring(row)))
  );
  const ingredientColumns = [
    { header: "Nguyên liệu", render: (row: Ingredient) => <div className="flex flex-col gap-1"><strong>{row.name}</strong><span className="text-xs text-[var(--admin-muted)]">{row.sku}</span></div> },
    { header: "Tồn vật lý", render: (row: Ingredient) => formatIngredientQuantity(row.physicalQuantity ?? row.quantity, row.baseUnit) },
    { header: "Giữ chỗ", render: (row: Ingredient) => formatIngredientQuantity(row.reserved, row.baseUnit) },
    { header: "Khả dụng", render: (row: Ingredient) => <strong>{formatIngredientQuantity(row.availableQuantity, row.baseUnit)}</strong> },
    { header: "Ngưỡng tối thiểu", render: (row: Ingredient) => formatIngredientQuantity(row.minThreshold, row.baseUnit) },
    { header: "Số lô", render: (row: Ingredient) => row.batches?.filter(batch => Number(batch.quantityRemaining) > 0).length ?? "—" },
    { header: "Trạng thái", render: (row: Ingredient) => {
      const status = ingredientStatus(row);
      const label = { OUT_OF_STOCK: "Hết tồn khả dụng", LOW_STOCK: "Cần nhập hàng", WARNING: "Sắp hết", IN_STOCK: "Đủ tồn", MISSING_THRESHOLD: "Thiếu ngưỡng", UNKNOWN: "Chưa có số tồn" }[status];
      return <span className={"inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold " + (ingredientLow(row) ? "border-rose-200 bg-rose-50 text-rose-700" : ingredientWarning(row) ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-700")}>{label}</span>;
    } },
    { header: "Thao tác", render: (row: Ingredient) => <Link className="inline-flex min-h-9 items-center rounded-md border border-[var(--admin-line)] px-3 text-sm font-semibold" to={"/admin/ingredients/" + row.id}>Chi tiết</Link> },
  ];

  const renderStockFilters = (prepared: boolean) => ([
    { key: "ALL", label: prepared ? "Tất cả nguyên liệu" : "Tất cả sản phẩm", count: prepared ? ingredients.length : inventories.length, Icon: Package, iconColor: "text-[var(--admin-accent)]" },
    { key: "LOW_STOCK", label: "Cần nhập hàng", count: prepared ? ingredients.filter(ingredientLow).length : lowCount, Icon: AlertCircle, iconColor: "text-rose-500" },
    { key: "WARNING", label: "Cảnh báo ngưỡng", count: prepared ? ingredients.filter(ingredientWarning).length : warnCount, Icon: AlertCircle, iconColor: "text-amber-500" },
    { key: "EXPIRING_SOON", label: prepared ? "Cận / hết hạn" : "Sắp hết hạn", count: prepared ? ingredients.filter(ingredientExpiring).length : expiringCount, Icon: AlertCircle, iconColor: "text-orange-500" },
  ] as const).map(({ key, label, count, Icon, iconColor }) => (
    <button key={key} type="button" aria-pressed={activeInventoryTab === key} onClick={() => setActiveInventoryTab(key)}
      className={"inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors " +
        (activeInventoryTab === key
          ? "border-[var(--admin-primary)] bg-[var(--admin-soft)] text-[var(--admin-primary)]"
          : "border-transparent text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]")}>
      <Icon size={15} aria-hidden="true" className={iconColor + " shrink-0"} />
      <span>{label} ({count})</span>
    </button>
  ));

  return (
    <>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--admin-line)] pb-3">
          <div role="tablist" aria-label="Loại kho sản phẩm" className="flex flex-wrap items-center gap-2">
          {([
            { key: "PACKAGED", label: "Kho sản phẩm đóng gói" },
            { key: "PREPARED", label: "Sản phẩm pha chế" },
          ] as const).map(group => (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={inventoryGroup === group.key}
              onClick={() => {
                if (group.key === "PACKAGED") void fetchInventories();
                if (group.key === "PREPARED") {
                  setPreparedLoading(true);
                  setPreparedError(null);
                  setPreparedRefreshKey(value => value + 1);
                }
                setParams(group.key === "PREPARED" ? { tab: "prepared" } : {});
                setSearch("");
                setActiveInventoryTab("ALL");
              }}
              className={"inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-md px-4 py-2.5 text-sm font-semibold transition-colors " + (inventoryGroup === group.key
                ? "bg-[var(--admin-primary)] text-[var(--admin-on-primary)]"
                : "text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]")}
            >
              {group.label}
            </button>
          ))}
          </div>
          <div className="ml-auto flex items-center">
            <Link to="/admin/inventory?tab=reconcile" className="rounded-md border border-[var(--admin-line)] px-3 py-2 text-sm font-semibold">Đối chiếu tồn kho</Link>
          </div>
        </div>
        {inventoryGroup === "PACKAGED" && (
          <>
        {/* Summary Filter Tabs */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--admin-line)]">
          {renderStockFilters(false)}

          <div className="flex flex-wrap items-center gap-3 ml-auto py-2 sm:py-0 pr-2">
            {isAdmin && <InventoryAnalysisPanel purpose="PACKAGED_INVENTORY_ANALYSIS" onComplete={() => { void fetchInventories(); }} />}
            {!isStaff && (
              <>
                <Link
                  to="/admin/agent-logs"
                  className="text-sm font-semibold text-Brown-600 hover:text-Brown-800 hover:underline whitespace-nowrap"
                >
                  Xem Nhật ký Agent
                </Link>
              </>
            )}
          </div>
        </div>

        {missingThresholdCount > 0 && (
          <p role="status" className="text-sm font-semibold text-rose-600">
            {missingThresholdCount} sản phẩm thiếu cấu hình ngưỡng tồn.
          </p>
        )}

        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium rounded-xl">
            {error}
          </div>
        )}

        {isLoading ? (
          <Loading message="Đang tải danh sách tồn kho..." />
        ) : inventories.length === 0 ? (
          <EmptyState title="Kho trống" description="Không tìm thấy bản ghi sản phẩm tồn kho nào." />
        ) : (
          <DataTable
            columns={columns}
            data={filteredInventories}
            searchPlaceholder="Tìm theo tên sản phẩm tồn kho..."
            searchValue={search}
            onSearchChange={setSearch}
          />
        )}

          </>
        )}

        {inventoryGroup === "PREPARED" && (
          <section className="space-y-4" aria-label="Kho nguyên liệu pha chế">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--admin-line)]">
              {renderStockFilters(true)}
              <div className="ml-auto flex flex-wrap items-center gap-3 py-2 sm:py-0 pr-2">
                {isAdmin && <InventoryAnalysisPanel purpose="PREPARED_INVENTORY_ANALYSIS" onComplete={() => { setPreparedLoading(true); setPreparedError(null); setPreparedRefreshKey(value => value + 1); }} />}
                {isAdmin && <Link to="/admin/agent-logs" className="text-sm font-semibold text-Brown-600 hover:text-Brown-800 hover:underline whitespace-nowrap">Xem Nhật ký Agent</Link>}
              </div>
            </div>
            {preparedError && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              <span>{preparedError}</span><Button type="button" size="sm" variant="outline" onClick={() => { setPreparedLoading(true); setPreparedError(null); setPreparedRefreshKey(value => value + 1); }}>Tải lại</Button>
            </div>}
            {preparedLoading ? <Loading message="Đang tải tồn kho nguyên liệu..." /> : !preparedError && <DataTable key="prepared-ingredients" columns={ingredientColumns} data={filteredIngredients} searchPlaceholder="Tìm tên hoặc SKU nguyên liệu..." searchValue={search} onSearchChange={setSearch} />}
          </section>
        )}
        {inventoryGroup === "RECONCILE" && <StockReconciliation />}
        {inventoryGroup === "HISTORY" && <AdminStocktakesPage />}

        {/* Dynamic Inventory Form Modal */}
        {modalType && selectedInventory && (
          <Modal
            isOpen={true}
            onClose={() => { if (!importLock.current && !(modalType === "import" && (importUncertain || importIntent.current))) handleCloseModal(); }}
            title={
              modalType === "import"
                ? `Nhập kho: ${selectedInventory.product?.name}`
                : modalType === "adjust"
                  ? `Điều chỉnh số lượng: ${selectedInventory.product?.name}`
                  : modalType === "threshold"
                    ? `Cập nhật ngưỡng tối thiểu: ${selectedInventory.product?.name}`
                    : `Tạo yêu cầu nhập hàng: ${selectedInventory.product?.name}`
            }
            size={modalType === "import" ? "lg" : modalType === "threshold" ? "md" : "sm"}
          >
            <form onSubmit={handleModalSubmit} className="space-y-4">
              {modalType === "threshold" && (
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 mb-4 space-y-3 text-sm text-slate-700 relative overflow-hidden">
                  {isSuggesting && (
                    <div className="absolute inset-0 bg-white/50 backdrop-blur-sm flex items-center justify-center z-10">
                      <Loading message="Đang tính toán..." />
                    </div>
                  )}
                  <div className="pb-3 border-b border-slate-200">
                    <p className="text-xs text-slate-500 italic">
                      Hệ thống tự tính dựa trên lịch sử bán gần đây và thời gian chờ nhập hàng.
                    </p>
                  </div>
                  <div className="flex justify-between items-center bg-white p-2 rounded border border-slate-100">
                    <span className="text-slate-500">Tồn kho thật:</span>
                    <span className="font-semibold text-slate-900">{selectedInventory.quantity}</span>
                  </div>
                  <div className="flex justify-between items-center bg-white p-2 rounded border border-slate-100">
                    <span className="text-slate-500">Đang giữ cho đơn hàng:</span>
                    <span className="font-semibold text-orange-600">{selectedInventory.reservedStock ?? 0}</span>
                  </div>
                  <div className="flex justify-between items-center bg-white p-2 rounded border border-slate-100 shadow-sm">
                    <span className="font-medium text-slate-700">Tồn kho khả dụng:</span>
                    <span className="font-bold text-emerald-700 text-lg">{selectedInventory.availableStock ?? selectedInventory.quantity}</span>
                  </div>
                  <div className="flex justify-between items-center bg-white p-2 rounded border border-slate-100">
                    <span className="text-slate-500">Ngưỡng hiện tại:</span>
                    <span className="font-semibold text-slate-900">{selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0}</span>
                  </div>
                  {thresholdSuggestion && (
                    <div className="flex justify-between items-center bg-amber-50 p-2 rounded border border-amber-100 mt-2">
                      <span className="text-amber-800 font-medium text-xs">Hàng an toàn (dự phòng):</span>
                      <span className="font-bold text-amber-700">{thresholdSuggestion.safetyStock ?? 0}</span>
                    </div>
                  )}
                  <div className="flex flex-col pt-3 mt-3 border-t border-slate-200 gap-2">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold text-emerald-700">Ngưỡng đề xuất:</span>
                      <span className="font-bold text-lg text-emerald-700">{thresholdSuggestion?.recommendedThreshold ?? 0}</span>
                    </div>
                    {thresholdSuggestion?.explanation && (
                      <div className="text-xs text-slate-600 bg-white p-2.5 rounded-lg border border-slate-200 my-2 leading-relaxed">
                        <Info size={14} className="inline mr-1 text-blue-500 mb-0.5" />
                        {thresholdSuggestion.explanation}
                      </div>
                    )}

                    {thresholdSuggestion && (
                      <div className="flex flex-col gap-2">
                        {thresholdSuggestion.recommendedThreshold > (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0) && (
                          <p className="text-xs text-amber-600 font-medium">
                            Hệ thống đề xuất tăng ngưỡng để tránh thiếu hàng.
                          </p>
                        )}
                        {thresholdSuggestion.recommendedThreshold === (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0) && (
                          <p className="text-xs text-emerald-600 font-medium">
                            Ngưỡng hiện tại đã bằng ngưỡng đề xuất.
                          </p>
                        )}
                        {thresholdSuggestion.recommendedThreshold < (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0) && (
                          <p className="text-xs text-blue-600 font-medium">
                            Ngưỡng hiện tại đang an toàn hơn ngưỡng đề xuất.
                          </p>
                        )}

                        <div className="flex justify-end mt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant={thresholdSuggestion.recommendedThreshold === (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0) ? "outline" : "primary"}
                            className={`h-8 text-xs ${thresholdSuggestion.recommendedThreshold === (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0) ? "border-slate-300 text-slate-600 hover:bg-slate-50" : "bg-emerald-600 hover:bg-emerald-700 text-white border-transparent"}`}
                            onClick={handleSaveSuggestedThreshold}
                            disabled={isSuggesting || !thresholdSuggestion || thresholdSuggestion.recommendedThreshold === (selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0)}
                          >
                            Lưu ngưỡng đề xuất
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {modalType === "create_pr" && (
                <div className="space-y-4">
                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 text-sm">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-slate-500">Tồn kho khả dụng:</span>
                      <span className="font-semibold text-slate-800">{selectedInventory.availableStock ?? selectedInventory.quantity}</span>
                    </div>
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-slate-500">Ngưỡng tối thiểu:</span>
                      <span className="font-semibold text-slate-800">{selectedInventory.minThreshold ?? selectedInventory.min_threshold ?? 0}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500">Hàng an toàn:</span>
                      <span className="font-semibold text-slate-800">{selectedInventory.safetyStock ?? "—"}</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">Nhà cung cấp</label>
                    <select
                      value={prSupplierId}
                      onChange={(e) => setPrSupplierId(e.target.value)}
                      className="block w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                      required
                    >
                      <option value="">-- Chọn nhà cung cấp --</option>
                      {supplierProducts.filter(sp => sp.productId === selectedInventory.productId).map(sp => (
                        <option key={sp.supplierId} value={sp.supplierId}>
                          {sp.supplier?.name || "Nhà cung cấp"}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <Input
                      label={`Số lượng đề xuất nhập hàng (${selectedInventory.unit || selectedInventory.product?.unit || "đơn vị"})`}
                      type="number"
                      value={prQuantity || ""}
                      onChange={(e) => setPrQuantity(parseInt(e.target.value) || 0)}
                      required
                      min={1}
                    />
                  </div>
                </div>
              )}

              <fieldset className="min-w-0 space-y-4" disabled={modalType === "import" && (modalLoading || importUncertain)}>
              {modalType === "import" ? (() => {
                const supplierProduct = supplierProducts.find(sp => sp.productId === selectedInventory.productId);
                const hasSupplierConversion = Boolean(
                  supplierProduct?.purchaseUnit &&
                  supplierProduct?.conversionQuantity &&
                  supplierProduct?.conversionTargetUnit
                );
                // Lấy unit theo mức ưu tiên: selectedInventory.unit -> selectedInventory.product.unit -> inv.unit -> "đơn vị"
                const inventoryUnit = selectedInventory.unit || selectedInventory.product?.unit || "đơn vị";
                const conversionWarning = hasSupplierConversion && supplierProduct?.conversionTargetUnit !== inventoryUnit;
                const isSupplierMode = importMode === "supplier" && hasSupplierConversion && !conversionWarning;

                return (
                  <div className="space-y-4">
                    <div className="bg-[var(--admin-soft)] p-3 rounded-lg border border-[var(--admin-line)] text-sm flex items-center justify-between">
                      <span className="text-[var(--admin-muted)] font-medium">Đơn vị tồn kho nội bộ:</span>
                      <span className="font-bold text-[var(--admin-ink)]">{inventoryUnit}</span>
                    </div>

                    {hasSupplierConversion && (
                      <div className="space-y-2 border-b border-slate-100 pb-4">
                        <label className="block text-sm font-semibold text-[var(--admin-ink)] mb-1">Nhập theo</label>
                        <div className="flex gap-3">
                          <button
                            type="button"
                            onClick={() => setImportMode("internal")}
                            className={`flex-1 py-2 px-3 border rounded-lg text-sm font-medium transition-colors ${importMode === "internal" ? "border-[var(--admin-primary)] bg-[var(--admin-primary)] text-[var(--admin-on-primary)]" : "border-[var(--admin-line)] text-[var(--admin-muted)] hover:bg-[var(--admin-soft)]"}`}
                          >
                            Đơn vị tồn kho nội bộ
                          </button>
                          <button
                            type="button"
                            onClick={() => setImportMode("supplier")}
                            disabled={conversionWarning}
                            className={`flex-1 py-2 px-3 border rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${importMode === "supplier" ? "border-[var(--admin-primary)] bg-[var(--admin-primary)] text-[var(--admin-on-primary)]" : "border-[var(--admin-line)] text-[var(--admin-muted)] hover:bg-[var(--admin-soft)]"}`}
                          >
                            Quy cách nhà cung cấp
                          </button>
                        </div>

                        {conversionWarning && (
                          <div className="flex items-start gap-1.5 mt-2 text-xs text-rose-600 bg-rose-50 p-2 rounded border border-rose-100">
                            <AlertCircle size={14} className="shrink-0 mt-0.5" />
                            <span>Quy cách nhà cung cấp chưa khớp đơn vị tồn kho nội bộ, vui lòng kiểm tra lại.</span>
                          </div>
                        )}

                        {!conversionWarning && isSupplierMode && (
                          <div className="text-xs font-medium text-[var(--admin-ink)] bg-[var(--admin-soft)] px-3 py-2 rounded-lg border border-[var(--admin-line)] flex items-center gap-2">
                            <Info size={14} />
                            Quy đổi: 1 {supplierProduct!.purchaseUnit} = {supplierProduct!.conversionQuantity} {supplierProduct!.conversionTargetUnit}
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <Input
                        label={isSupplierMode ? `Số lượng nhập theo NCC (${supplierProduct!.purchaseUnit})` : `Số lượng nhập thêm (${inventoryUnit})`}
                        type="number"
                        min={isSupplierMode ? 0 : 1} step={isSupplierMode ? "any" : "1"}
                        error={inputValue < 0 ? "Số lượng nhập phải lớn hơn 0." : undefined}
                        value={inputValue}
                        onChange={(e) => setInputValue(Number(e.target.value))}
                        required
                      />

                      {isSupplierMode && inputValue > 0 ? (
                        <p className="text-sm font-bold text-[var(--admin-ink)] mt-2 bg-[var(--admin-soft)] px-3 py-2 rounded border border-[var(--admin-line)]">
                          Số lượng sẽ cộng vào kho: {inputValue * supplierProduct!.conversionQuantity!} {inventoryUnit}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-500 mt-1.5 italic">
                          Số lượng này sẽ được cộng trực tiếp vào tồn kho nội bộ.
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="text-sm font-medium">Cách tính chi phí
                        <select className="mt-1 block w-full rounded-lg border bg-transparent p-2" value={costMode}
                          onChange={e => setCostMode(e.target.value === "unitCost" ? "unitCost" : "totalCost")}>
                          <option value="totalCost">Tổng chi phí</option>
                          <option value="unitCost">Đơn giá nhập</option>
                        </select>
                      </label>
                      <Input label={costMode === "totalCost" ? "Tổng chi phí (đ)" : 'Đơn giá (đ/' + (isSupplierMode ? supplierProduct!.purchaseUnit : inventoryUnit) + ')'}
                        type="number" min="0" step={costMode === "totalCost" ? "0.01" : "0.0001"}
                        error={receiptCost && (!Number.isFinite(Number(receiptCost)) || Number(receiptCost) < 0) ? "Chi phí phải là số không âm." : undefined}
                        required value={receiptCost} onChange={e => setReceiptCost(e.target.value)} />
                    </div>
                    <div>
                      <Input
                        label="Mã lô (Tùy chọn, để trống sẽ tự sinh)"
                        maxLength={100} value={batchCode}
                        onChange={(e) => setBatchCode(e.target.value)}
                      />
                    </div>
                    <div>
                      <Input
                        label="Hạn sử dụng (bắt buộc)"
                        type="date" min={minReceiptDay()}
                        value={expirationDate}
                        error={importUncertain ? undefined : lotImportExpiryError({}, expirationDate) || undefined}
                        onChange={(e) => setExpirationDate(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                );
              })() : modalType !== "create_pr" && (
                <div>
                  {modalType === "adjust" && <AdjustmentBatchSelect inventory={selectedInventory} value={adjustmentBatchId} onChange={id => { setAdjustmentBatchId(id); setInputValue(selectedInventory.batches?.find(batch => batch.id === id)?.quantity ?? 0); }} />}
                  <Input
                    label={
                      modalType === "threshold"
                        ? "Ngưỡng tối thiểu mới"
                        : "Số lượng thực tế của lô sau kiểm kê"
                    }
                    type="number"
                    value={inputValue}
                    onChange={(e) => setInputValue(Number(e.target.value))}
                    required
                  />
                  {modalType === "threshold" && thresholdSuggestion && (
                    <div className="mt-1">
                      {getThresholdWarning() && (
                        <p className="text-xs text-amber-600 flex items-center gap-1 mt-1">
                          <AlertCircle size={12} /> {getThresholdWarning()?.message}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {modalType !== "threshold" && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Lý do / Ghi chú
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Vd: Nhập lô hàng định kỳ..."
                    value={inputNote}
                    onChange={(e) => setInputNote(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 resize-none"
                  />
                </div>
              )}

              </fieldset>
              {modalType === "import" && importUncertain && (
                <div role="status" className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                  <p className="font-semibold">
                    {importStatus === "CONFLICT"
                      ? "Giao dịch nhập kho gặp xung đột (HTTP 409). Mã yêu cầu và dữ liệu đã được giữ lại để đối soát, không tự động gửi lặp."
                      : "Chưa rõ kết quả nhập kho từ máy chủ. Mã yêu cầu và dữ liệu đã khóa để tránh cộng tồn hai lần."}
                  </p>
                  {activeImportRequestId && (
                    <p>
                      Mã yêu cầu đang chờ: <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">{activeImportRequestId}</code>
                    </p>
                  )}
                  {importPersistenceDegraded && (
                    <p className="text-rose-700 font-medium">
                      Lưu ý: Trình duyệt đang chặn bộ nhớ phiên (sessionStorage), nên mã yêu cầu này chỉ được giữ trong phiên hiện tại và không tự khôi phục nếu tải lại trang (F5).
                    </p>
                  )}
                  {reconcileHint && (
                    <p className="rounded-lg border border-amber-300 bg-white/80 p-2 text-amber-950">
                      {reconcileHint}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="button" size="sm" variant="outline" disabled={modalLoading} onClick={handleReconcilePendingImport}>
                      Đối soát lịch sử giao dịch kho
                    </Button>
                    {activeImportRequestId && verifiedNotCommittedRequestId === activeImportRequestId && (
                      <Button type="button" size="sm" variant="outline" disabled={modalLoading} onClick={handleReleaseVerifiedNotCommitted}>
                        Xác nhận chưa ghi nhận — sửa dữ liệu &amp; tạo mã mới
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                {modalType === "import" && receiptCost && inputValue > 0 && Number.isFinite(Number(receiptCost)) && Number(receiptCost) >= 0 && (
                  <span className="mr-auto text-sm">Tổng chi phí dự kiến {Number(Number(receiptCost) * (costMode === "unitCost" ? inputValue : 1)).toLocaleString("vi-VN", { maximumFractionDigits: 2 })} đ</span>
                )}
                <Button type="button" variant="outline" disabled={modalLoading || (modalType === "import" && importUncertain)} onClick={handleCloseModal}>
                  Hủy
                </Button>
                <Button
                  type="submit"
                  isLoading={modalLoading}
                  disabled={modalLoading || (modalType === "import" && importStatus === "CONFLICT")}
                  className={modalType === "create_pr" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}
                >
                  {modalType === "create_pr"
                    ? "Xác nhận tạo yêu cầu"
                    : modalType === "import" && importUncertain
                      ? importStatus === "CONFLICT"
                        ? "Đang khóa gửi lại (cần đối soát 409)"
                        : "Thử lại cùng mã nhập kho"
                      : modalType === "import"
                        ? "Xác nhận nhập kho"
                        : "Xác nhận"}
                </Button>
              </div>
            </form>
          </Modal>
        )}

      </div>

    </>
  );
};
