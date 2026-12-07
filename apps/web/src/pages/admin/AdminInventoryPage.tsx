import { schedulePageLoad } from "../../utils/schedulePageLoad";
import { AdjustmentBatchSelect } from "../../features/inventory/AdjustmentBatchSelect";
import { eligibleAdjustmentBatches } from "../../features/inventory/eligibleAdjustmentBatches";
import React, { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { StockReconciliation } from "../../features/inventory/StockReconciliation";
import { AdminStocktakesPage } from "./AdminStocktakesPage";
import { inventoryApi } from "../../api/inventory.api";
import { ingredientsApi } from "../../api/ingredients.api";
import type { Ingredient } from "../../types/ingredient.types";
import { suppliersApi } from "../../api/suppliers.api";
import { agentLogsApi } from "../../api/agentLogs.api";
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

const stockNumber = (value: number) => Number.isFinite(value)
  ? value.toLocaleString("vi-VN", { maximumFractionDigits: 3 }) : "—";

const ingredientStockStatus = (ingredient: Ingredient) => {
  const { availableQuantity, minThreshold } = ingredient;
  if (!Number.isFinite(availableQuantity) || !Number.isFinite(minThreshold)) return "UNKNOWN";
  if (availableQuantity <= 0) return "OUT_OF_STOCK";
  if (availableQuantity < minThreshold) return "LOW_STOCK";
  if (availableQuantity === minThreshold) return "AT_THRESHOLD";
  return "IN_STOCK";
};
const ingredientNeedsStock = (ingredient: Ingredient) =>
  ["OUT_OF_STOCK", "LOW_STOCK"].includes(ingredientStockStatus(ingredient));

const ingredientExpiry = (ingredient: Ingredient, now: number) => {
  const batches = (ingredient.batches ?? []).filter(batch => Number(batch.quantityRemaining) > 0);
  const withExpiry = batches.flatMap(batch => {
    if (!batch.expirationDate) return [];
    const time = Date.parse(batch.expirationDate);
    return Number.isFinite(time) ? [{ batch, time }] : [];
  });
  const expired = withExpiry.filter(({time}) => time <= now);
  const soon = withExpiry.filter(({batch, time}) => time > now && time <= now + 7 * 86400000 &&
    Number(batch.usableQuantity) > 0);
  return { count: batches.length, expired: expired.length, soon: soon.length,
    nextExpiry: soon.length ? Math.min(...soon.map(({time}) => time)) : null };
};

export const AdminInventoryPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const selectTab = (value: string) => {
    const next = new URLSearchParams();
    if (value !== "inventory") next.set("tab", value);
    setParams(next);
  };
  return <div className="space-y-5">
    <nav aria-label="Nghiệp vụ kho" className="flex flex-wrap gap-2 border-b border-[var(--admin-line)] pb-3">
      {[["inventory", "Tồn kho"], ["reconcile", "Đối chiếu tồn kho"], ["stocktake-history", "Phiên kiểm kê trước đây"]].map(([value, label]) =>
        <button key={value} type="button" aria-pressed={value === (tab || "inventory")} onClick={() => selectTab(value)}
          className={value === (tab || "inventory") ? "rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]" : "rounded-md px-4 py-2.5 text-sm font-semibold text-[var(--admin-muted)] hover:bg-[var(--admin-soft)]"}>{label}</button>)}
    </nav>
    {tab === "reconcile" ? <StockReconciliation /> : tab === "stocktake-history" ? <AdminStocktakesPage /> : <LegacyAdminInventoryPage />}
  </div>;
};

const LegacyAdminInventoryPage: React.FC = () => {
  const navigate = useNavigate();
  const { isAdmin, isStaff } = useAuth();
  const [inventories, setInventories] = useState<Inventory[]>([]);
  const [inventoryGroup, setInventoryGroup] = useState<"PACKAGED" | "INGREDIENT">("PACKAGED");
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [ingredientLoading, setIngredientLoading] = useState(true);
  const [ingredientError, setIngredientError] = useState<string | null>(null);
  const [ingredientRefreshKey, setIngredientRefreshKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [activeInventoryTab, setActiveInventoryTab] = useState<InventoryTab>("ALL");

  const [selectedInventory, setSelectedInventory] = useState<Inventory | null>(null);
  const [modalType, setModalType] = useState<"import" | "adjust" | "threshold" | "create_pr" | null>(null);
  const [prQuantity, setPrQuantity] = useState<number>(0);
  const [prSupplierId, setPrSupplierId] = useState<string>("");
  const [inputValue, setInputValue] = useState<number>(0);
  const [inputNote, setInputNote] = useState("");
  const [adjustmentBatchId, setAdjustmentBatchId] = useState("");
  const [batchCode, setBatchCode] = useState("");
  const [expirationDate, setExpirationDate] = useState("");
  const [importMode, setImportMode] = useState<"internal" | "supplier">("internal");
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [thresholdSuggestion, setThresholdSuggestion] = useState<Awaited<ReturnType<typeof inventoryApi.getThresholdSuggestion>> | null>(null);
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [isScanningInventory, setIsScanningInventory] = useState(false);

  const globalToast = useToast();

  const [scanResultModalOpen, setScanResultModalOpen] = useState(false);
  const [scanSummary, setScanSummary] = useState<import("../../types/agentLog.types").ScanInventoryResponse["scanSummary"]>();



  const handleScanInventory = async () => {
    if (!isAdmin || isScanningInventory) return;
    setIsScanningInventory(true);
    setScanResultModalOpen(false);
    setScanSummary(undefined);
    globalToast.info("AI Agent đang quét tồn kho...");
    try {
      const res = await agentLogsApi.scanInventory({
        scope: inventoryGroup === "PACKAGED" ? "PRODUCT" : "INGREDIENT",
        createPendingPurchaseRequests: true, triggerType: "MANUAL_ADMIN_SCAN"
      });

      if (res.cooldownRemainingSeconds) {
        globalToast.warning(`Vui lòng chờ ${res.cooldownRemainingSeconds}s trước khi quét lại.`);
        return;
      }

      if (res.activeScanSessionId) {
        globalToast.warning(`AI Agent đang quét tồn kho, vui lòng chờ hoàn tất.`);
        return;
      }

      setScanSummary(res.scanSummary);
      if (res.scanSummary && res.scanSummary.failed === 0 && !res.scanSummary.purchaseBlocked) {
        globalToast.success(`Đã kiểm tra ${res.scanSummary.verified}/${res.scanSummary.total} mặt hàng, tạo ${res.scanSummary.purchaseRequestsCreated ?? 0} yêu cầu nhập hàng.`);
      } else if (res.scanSummary) {
        globalToast.warning(`Đã kiểm tra ${res.scanSummary.verified}/${res.scanSummary.total} mặt hàng, tạo ${res.scanSummary.purchaseRequestsCreated ?? 0} yêu cầu nhập. Xem các mặt hàng chưa xử lý được trong kết quả.`);
      } else {
        globalToast.warning(res.agentWarning || "Một số mặt hàng chưa kiểm tra được tồn kho. Xem chi tiết kết quả.");
      }
      setScanResultModalOpen(true);
      if (inventoryGroup === "INGREDIENT") setIngredientRefreshKey(value => value + 1);
      else void fetchInventories();
    } catch {
      globalToast.error("AI Agent quét tồn kho thất bại. Vui lòng kiểm tra Nhật ký Agent.");
    } finally {
      setIsScanningInventory(false);
      window.dispatchEvent(new CustomEvent("refresh-notifications"));
      window.dispatchEvent(new CustomEvent("agent-logs-updated"));
    }
  };

  const fetchInventories = async () => {
    try {
      setIsLoading(true);
      const data = await inventoryApi.getInventories();
      setInventories(data);
    } catch {
      setError("Không thể tải thông tin tồn kho.");
    } finally {
      setIsLoading(false);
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
    return schedulePageLoad(fetchInventories);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadIngredients = async () => {
      setIngredientLoading(true);
      setIngredientError(null);
      try {
        const data = await ingredientsApi.getIngredients();
        if (!cancelled) setIngredients(data.filter(row => row.isActive));
      } catch (error) {
        if (!cancelled) {
          setIngredients([]);
          setIngredientError(getErrorMessage(error) || "Không thể tải tồn kho nguyên liệu. Vui lòng tải lại.");
        }
      } finally {
        if (!cancelled) setIngredientLoading(false);
      }
    };
    const cancelScheduled = schedulePageLoad(loadIngredients);
    return () => { cancelled = true; cancelScheduled(); };
  }, [ingredientRefreshKey]);

  const getInventoryStatus = (availableStock: number, threshold?: number, recommendedThreshold?: number): "OUT_OF_STOCK" | "LOW_STOCK" | "AT_THRESHOLD" | "WARNING" | "IN_STOCK" | "OK" | "NEED_RESTOCK" => {
    const min = threshold || 0;

    if (availableStock <= 0) return "OUT_OF_STOCK";
    if (availableStock < min) return "LOW_STOCK";
    if (availableStock === min) return "AT_THRESHOLD";
    if (recommendedThreshold && availableStock <= recommendedThreshold) return "WARNING";
    return "IN_STOCK";
  };

  const getInventoryStatusView = (inventory: Inventory) => {
    const availableStock = Number(
      inventory.availableStock ?? inventory.quantity ?? 0
    );

    const minThreshold = Number(inventory.minThreshold ?? inventory.min_threshold ?? 0);

    if (availableStock <= 0) {
      return {
        label: "Hết hàng",
        className: "border-red-200 bg-red-50 text-red-700",
      };
    }

    if (availableStock < minThreshold) {
      return {
        label: "Cần nhập hàng",
        className: "border-rose-200 bg-rose-50 text-rose-700",
      };
    }

    if (availableStock === minThreshold) {
      return {
        label: "Chạm ngưỡng",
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
    setSelectedInventory(inv);
    setModalType(type);
    setInputValue(type === "threshold" ? (inv.minThreshold ?? inv.min_threshold ?? 0) : type === "adjust" ? inv.quantity : 0);
    setInputNote("");
    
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



  const handleCloseModal = () => {
    setSelectedInventory(null);
    setModalType(null);
    setAdjustmentBatchId("");
    setInputValue(0);
    setInputNote("");
    setBatchCode("");
    setExpirationDate("");
    setPrQuantity(0);
    setPrSupplierId("");
    setImportMode("internal");
    setThresholdSuggestion(null);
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

    if (modalType === "import" && inputValue <= 0) {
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

    setModalLoading(true);

    try {
      if (modalType === "import") {
        const supplierProduct = supplierProducts.find(sp => sp.productId === selectedInventory.productId);
        const hasSupplierConversion = Boolean(
          supplierProduct?.purchaseUnit &&
          supplierProduct?.conversionQuantity &&
          supplierProduct?.conversionTargetUnit
        );
        const conversionWarning = hasSupplierConversion && supplierProduct?.conversionTargetUnit !== selectedInventory.product?.unit;
        const isSupplierMode = importMode === "supplier" && hasSupplierConversion && !conversionWarning;
        const finalQuantity = isSupplierMode ? inputValue * (supplierProduct!.conversionQuantity || 1) : inputValue;

        if (inputValue <= 0) {
          globalToast.error(isSupplierMode ? "Số lượng nhập theo NCC phải lớn hơn 0" : "Số lượng nhập thêm phải lớn hơn 0");
          setModalLoading(false);
          return;
        }

        if (!expirationDate) {
          globalToast.error("Vui lòng nhập ngày hết hạn");
          setModalLoading(false);
          return;
        }

        const res = await inventoryApi.importInventory({
          productId: selectedInventory.productId,
          quantity: finalQuantity,
          note: inputNote.trim() || undefined,
          batchCode: batchCode.trim() || undefined,
          expirationDate,
        });
        const minThreshold = res.minThreshold ?? res.min_threshold ?? 0;
        const warning = res.warnings?.[0]?.message;

        let successMessage = "Nhập kho thành công.";
        if (isSupplierMode) {
          successMessage = `Đã nhập ${inputValue} ${supplierProduct!.purchaseUnit}, quy đổi thành ${finalQuantity} ${selectedInventory.product?.unit || "đơn vị"}.`;
        } else if (res.message) {
          successMessage = res.message;
        }

        if (res.quantity <= minThreshold) {
          globalToast.warning(warning || "Nhập kho thành công nhưng số lượng sau nhập vẫn thấp hơn ngưỡng tối thiểu.");
        } else {
          globalToast.success(successMessage);
        }
      } else if (modalType === "adjust") {
        const batch = eligibleAdjustmentBatches(selectedInventory).find(item => item.id === adjustmentBatchId);
        if (!batch) throw new Error("Vui lòng chọn lô còn hạn để điều chỉnh.");
        if (!Number.isInteger(inputValue) || inputValue < 0) throw new Error("Số lượng thực tế của lô phải là số nguyên không âm.");
        const diff = inputValue - batch.quantity;
        if (diff === 0) {
          globalToast.success("Điều chỉnh tồn kho thành công.");
          handleCloseModal();
          setModalLoading(false);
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
      await fetchInventories();
      handleCloseModal();
      window.dispatchEvent(new CustomEvent("refresh-notifications"));
    } catch (err) {
      const msg = getErrorMessage(err);
      if (modalType === "import") {
        globalToast.error(msg || "Không thể nhập kho, vui lòng thử lại.");
      } else if (modalType === "adjust") {
        globalToast.error(msg || "Không thể điều chỉnh tồn kho, vui lòng thử lại.");
      } else {
        globalToast.error(msg || "Không thể cập nhật ngưỡng, vui lòng thử lại.");
      }
    } finally {
      setModalLoading(false);
    }
  };

  if (isLoading && inventoryGroup === "PACKAGED") {
    return (
      <div className="flex items-center justify-center py-24">
        <Loading message="Đang tải danh sách tồn kho..." />
      </div>
    );
  }

  const filteredInventories = inventories.filter((inv) => {
    const matchesSearch = (inv.product?.name || "").toLowerCase().includes(search.toLowerCase());
    const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);

    if (activeInventoryTab === "LOW_STOCK") {
      return matchesSearch && (status === "OUT_OF_STOCK" || status === "LOW_STOCK");
    }
    if (activeInventoryTab === "WARNING") {
      return matchesSearch && (status === "AT_THRESHOLD" || status === "WARNING");
    }
    if (activeInventoryTab === "EXPIRING_SOON") {
      const hasExpiringBatch = inv.batches?.some((b) => {
          const startOfToday = new Date();
          startOfToday.setHours(0, 0, 0, 0);
          const expDate = new Date(b.expirationDate);
          const daysLeft = Math.ceil((expDate.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24));
          return daysLeft <= 7 && b.quantity > 0;
      });
      return matchesSearch && hasExpiringBatch;
    }
    return matchesSearch;
  });

  // Count stats
  const lowCount = inventories.filter((inv) => {
    const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "OUT_OF_STOCK" || status === "LOW_STOCK";
  }).length;
  
  const warnCount = inventories.filter((inv) => {
    const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "AT_THRESHOLD" || status === "WARNING";
  }).length;

  const expiringCount = inventories.filter((inv) => {
    return inv.batches?.some((b) => {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const expDate = new Date(b.expirationDate);
        const daysLeft = Math.ceil((expDate.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24));
        return daysLeft <= 7 && b.quantity > 0;
    });
  }).length;

  const columns = [
    {
      header: "Sản phẩm",
      render: (inv: Inventory) => {
        const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
        const available = inv.availableStock ?? inv.quantity;
        const status = getInventoryStatus(available, threshold);
        const isLow = status === "OUT_OF_STOCK" || status === "LOW_STOCK";
        
        const expiringBatches = (inv.batches || []).filter((b) => {
            const startOfToday = new Date();
            startOfToday.setHours(0, 0, 0, 0);
            const expDate = new Date(b.expirationDate);
            const daysLeft = Math.ceil((expDate.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24));
            return daysLeft <= 7 && b.quantity > 0;
        });

        return (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              {isLow && <AlertCircle className="text-rose-500 flex-shrink-0 animate-pulse" size={15} />}
              <span className={`font-semibold ${isLow ? "text-rose-700" : "text-slate-800"}`}>
                {inv.product?.name || "Sản phẩm không tên"}
              </span>
              <span className="text-xs text-slate-500">{inv.product?.sku || inv.sku}</span>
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
        const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
        const available = inv.availableStock ?? inv.quantity;
        const reserved = inv.reservedStock ?? 0;
        const isLow = available < threshold;
        return (
          <div className="flex flex-col">
            <span className={`font-bold ${isLow ? "text-rose-600" : "text-emerald-700"} text-[15px]`}>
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
          {inv.minThreshold ?? inv.min_threshold ?? 0}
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
        const threshold = inv.minThreshold ?? inv.min_threshold ?? 0;
        const available = inv.availableStock ?? inv.quantity;
        const safetyStock = inv.safetyStock ?? 0;
        const warningThreshold = threshold + safetyStock;
        
        const shouldShowPRBtn = available <= warningThreshold;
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
                {inv.hasOpenPurchaseRequest && (
                  <Link
                    to={`/admin/purchase-requests/${inv.openPurchaseRequestId}`}
                    className={`${actionBtnClass} border-amber-200 bg-amber-50 text-amber-700`}
                  >
                    Đã có yêu cầu
                  </Link>
                )}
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
          </div>
        );
      },
    },
  ];

  const now = Date.now();
  const ingredientRows = ingredients.map(ingredient => ({
    ...ingredient, expiry: ingredientExpiry(ingredient, now),
  }));
  const ingredientLowCount = ingredientRows.filter(ingredientNeedsStock).length;
  const ingredientWarnCount = ingredientRows.filter(row => ingredientStockStatus(row) === "AT_THRESHOLD").length;
  const ingredientExpiringCount = ingredientRows.filter(row => row.expiry.soon > 0 || row.expiry.expired > 0).length;
  const filterLowCount = inventoryGroup === "PACKAGED" ? lowCount : ingredientLowCount;
  const filterWarnCount = inventoryGroup === "PACKAGED" ? warnCount : ingredientWarnCount;
  const filterExpiringCount = inventoryGroup === "PACKAGED" ? expiringCount : ingredientExpiringCount;
  const filteredIngredients = ingredientRows.filter(row => {
    if (!`${row.name} ${row.sku}`.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"))) return false;
    if (activeInventoryTab === "LOW_STOCK") return ingredientNeedsStock(row);
    if (activeInventoryTab === "WARNING") return ingredientStockStatus(row) === "AT_THRESHOLD";
    if (activeInventoryTab === "EXPIRING_SOON") return row.expiry.soon > 0 || row.expiry.expired > 0;
    return true;
  });
  const ingredientColumns = [
    {
      header: "Nguyên liệu",
      render: (row: typeof ingredientRows[number]) => (
        <div className="flex flex-col gap-1">
          <span className={`font-semibold ${ingredientNeedsStock(row) ? "text-rose-600" : "text-[var(--admin-ink)]"}`}>{row.name}</span>
          <span className="text-xs text-[var(--admin-muted)]">{row.sku}</span>
          {row.category?.name && <span className="text-xs text-[var(--admin-muted)]">{row.category.name}</span>}
        </div>
      ),
    },
    {
      header: "Tồn kho",
      render: (row: typeof ingredientRows[number]) => (
        <div className="flex flex-col gap-1 tabular-nums">
          <span className="font-bold text-[var(--admin-ink)]">{stockNumber(row.availableQuantity)} {row.baseUnit} <span className="text-xs font-normal text-[var(--admin-muted)]">khả dụng</span></span>
          <span className="text-xs text-[var(--admin-muted)]">Thực tế: {stockNumber(row.physicalQuantity ?? row.quantity)} {row.baseUnit}</span>
          <span className="text-xs text-[var(--admin-muted)]">Giữ chỗ: {stockNumber(row.reserved)} {row.baseUnit}</span>
        </div>
      ),
    },
    {
      header: "Ngưỡng tối thiểu",
      render: (row: typeof ingredientRows[number]) => (
        <div className="flex flex-col gap-1 tabular-nums">
          <span>{stockNumber(row.minThreshold)} {row.baseUnit}</span>
          {Number.isFinite(row.availableQuantity) && row.availableQuantity < row.minThreshold &&
            <span className="text-xs font-semibold text-rose-600">Thiếu {stockNumber(row.minThreshold - row.availableQuantity)} {row.baseUnit}</span>}
        </div>
      ),
    },
    {
      header: "Lô & hạn sử dụng",
      render: (row: typeof ingredientRows[number]) => (
        <div className="flex flex-col gap-1 text-xs">
          <span>{row.batches ? row.expiry.count + " lô còn hàng" : "Chưa có dữ liệu lô"}</span>
          {row.expiry.expired > 0 && <span className="text-rose-600">{row.expiry.expired} lô hết hạn</span>}
          {row.expiry.soon > 0 && <span className="text-amber-600">{row.expiry.soon} lô sắp hết hạn{row.expiry.nextExpiry !== null ? " · " + new Date(row.expiry.nextExpiry).toLocaleDateString("vi-VN", {timeZone:"Asia/Ho_Chi_Minh"}) : ""}</span>}
        </div>
      ),
    },
    {
      header: "Trạng thái",
      render: (row: typeof ingredientRows[number]) => {
        const status = ingredientStockStatus(row);
        const label = { OUT_OF_STOCK: "Hết tồn khả dụng", LOW_STOCK: "Cần nhập hàng", AT_THRESHOLD: "Chạm ngưỡng", IN_STOCK: "Đủ tồn theo ngưỡng", UNKNOWN: "Chưa có số liệu" }[status];
        const tone = status === "IN_STOCK" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : status === "AT_THRESHOLD" || status === "UNKNOWN" ? "border-amber-200 bg-amber-50 text-amber-700" : "border-rose-200 bg-rose-50 text-rose-700";
        return <span className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${tone}`}>{label}</span>;
      },
    },
    {
      header: "Thao tác",
      className: "text-right",
      render: (row: typeof ingredientRows[number]) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Link to={`/admin/ingredients/${encodeURIComponent(row.id)}`} className="inline-flex min-h-9 items-center rounded-md border border-[var(--admin-line)] px-3 text-xs font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">Chi tiết</Link>
          <Link to={`/admin/ingredient-batches?ingredientId=${encodeURIComponent(row.id)}`} className="inline-flex min-h-9 items-center rounded-md border border-[var(--admin-line)] px-3 text-xs font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">Xem lô</Link>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="flex flex-col gap-6">
        <div role="tablist" aria-label="Loại kho hàng" className="flex flex-wrap gap-2 border-b border-[var(--admin-line)] pb-3">
          {([
            { key: "PACKAGED", label: "Kho sản phẩm đóng gói" },
            { key: "INGREDIENT", label: "Kho nguyên liệu" },
          ] as const).map(group => (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={inventoryGroup === group.key}
              onClick={() => {
                setInventoryGroup(group.key);
                setSearch("");
                setActiveInventoryTab("ALL");
              }}
              className={inventoryGroup === group.key
                ? "rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]"
                : "rounded-md px-4 py-2.5 text-sm font-semibold text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]"}
            >
              {group.label}{group.key === "PACKAGED" ? " (" + inventories.length + ")" : ingredientLoading || ingredientError ? "" : " (" + ingredients.length + ")"}
            </button>
          ))}
        </div>
        {/* Summary Filter Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[var(--admin-line)]">
          <button
            type="button"
            onClick={() => setActiveInventoryTab("ALL")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "ALL"
              ? "border-[var(--admin-primary)] text-[var(--admin-ink)] bg-[var(--admin-soft)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
              }`}
          >
            <Package size={16} />
            <span>{inventoryGroup === "PACKAGED" ? "Tất cả sản phẩm (" + inventories.length + ")" : "Tất cả nguyên liệu" + (ingredientLoading || ingredientError ? "" : " (" + ingredients.length + ")")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveInventoryTab("LOW_STOCK")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "LOW_STOCK"
              ? "border-[var(--admin-primary)] text-[var(--admin-ink)] bg-[var(--admin-soft)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "LOW_STOCK" ? "text-rose-600" : "text-rose-500"} />
            <span>Cần nhập hàng {filterLowCount > 0 && `(${filterLowCount})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveInventoryTab("WARNING")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "WARNING"
              ? "border-[var(--admin-primary)] text-[var(--admin-ink)] bg-[var(--admin-soft)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "WARNING" ? "text-amber-600" : "text-amber-500"} />
            <span>Cảnh báo ngưỡng {filterWarnCount > 0 && `(${filterWarnCount})`}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveInventoryTab("EXPIRING_SOON")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "EXPIRING_SOON"
              ? "border-[var(--admin-primary)] text-[var(--admin-ink)] bg-[var(--admin-soft)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "EXPIRING_SOON" ? "text-orange-600" : "text-orange-500"} />
            <span>Cận / hết hạn {filterExpiringCount > 0 && `(${filterExpiringCount})`}</span>
          </button>

          <div className="flex flex-wrap items-center gap-3 ml-auto py-2 sm:py-0 pr-2">
            {!isStaff && (
              <>
                {isAdmin && (
                  <Button type="button" disabled={isScanningInventory}
                    onClick={() => void handleScanInventory()}>
                    {isScanningInventory ? "Đang quét..." : inventoryGroup === "PACKAGED" ? "Quét kho sản phẩm" : "Quét kho nguyên liệu"}
                  </Button>
                )}
                <Link
                  to="/admin/agent-logs"
                  className="text-sm font-semibold text-[var(--admin-ink)] hover:text-[var(--admin-primary)] hover:underline whitespace-nowrap"
                >
                  Xem Nhật ký Agent
                </Link>
              </>
            )}
          </div>
        </div>

        {inventoryGroup === "PACKAGED" && (
          <>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Info size={16} className="text-amber-700 flex-shrink-0" />
            <span>
              <strong>Kho Thành Phẩm Đóng Gói:</strong> Quản lý tồn kho theo lô cho cà phê hạt, cà phê bột, cà phê hòa tan và cà phê lon. Các món thuộc nhóm <strong>Thức uống pha chế</strong> tự động kiểm tra và trừ kho theo công thức (BOM) từ nguyên liệu gốc.
            </span>
          </div>
          <button
            type="button"
            onClick={() => { setInventoryGroup("INGREDIENT"); setSearch(""); setActiveInventoryTab("ALL"); }}
            className="font-semibold text-amber-800 hover:text-amber-950 underline whitespace-nowrap"
          >
            Xem kho nguyên liệu &rarr;
          </button>
        </div>

        {error && (
          <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium rounded-xl">
            {error}
          </div>
        )}

        {inventories.length === 0 ? (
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

        {inventoryGroup === "INGREDIENT" && (
          <section className="space-y-4" aria-label="Kho nguyên liệu">
            <div className="flex flex-wrap items-start justify-between gap-3 border-l-2 border-[var(--admin-primary)] px-4 py-3">
              <div className="max-w-3xl space-y-2">
                <h2 className="text-lg font-semibold text-[var(--admin-ink)]">Kho nguyên liệu pha chế</h2>
                <p className="text-sm leading-relaxed text-[var(--admin-muted)]">
                  Theo dõi từng nguyên liệu đang sử dụng, tồn thực tế, lượng giữ chỗ, tồn khả dụng và lô hàng.
                  Tồn khả dụng lấy từ máy chủ, đã loại trừ lượng không đủ điều kiện sử dụng và lượng giữ chỗ.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link to="/admin/ingredients" className="inline-flex min-h-10 items-center rounded-md border border-[var(--admin-line)] px-3 text-sm font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">Nguyên liệu &amp; Giá vốn</Link>
                <Button type="button" variant="outline" disabled={ingredientLoading} onClick={() => setIngredientRefreshKey(value => value + 1)}>Tải lại</Button>
              </div>
            </div>
            {ingredientError && <p role="alert" className="border-l-2 border-red-500 px-3 py-2 text-sm text-[var(--admin-ink)]">{ingredientError}</p>}
            {ingredientLoading ? (
              <Loading message="Đang tải tồn kho nguyên liệu..." />
            ) : !ingredientError && ingredients.length === 0 ? (
              <EmptyState title="Chưa có nguyên liệu đang sử dụng" description="Thêm hoặc kích hoạt nguyên liệu ở trang Nguyên liệu & Giá vốn." />
            ) : !ingredientError && (
              <DataTable key={`ingredients-${activeInventoryTab}`} columns={ingredientColumns} data={filteredIngredients}
                caption="Danh sách tồn kho nguyên liệu" searchPlaceholder="Tìm tên hoặc SKU nguyên liệu..."
                searchValue={search} onSearchChange={setSearch} />
            )}
          </section>
        )}

        {/* Dynamic Inventory Form Modal */}
        {modalType && selectedInventory && (
          <Modal
            isOpen={true}
            onClose={handleCloseModal}
            title={
              modalType === "import"
                ? `Nhập thêm kho: ${selectedInventory.product?.name}`
                : modalType === "adjust"
                  ? `Điều chỉnh số lượng: ${selectedInventory.product?.name}`
                  : modalType === "threshold"
                    ? `Cập nhật ngưỡng tối thiểu: ${selectedInventory.product?.name}`
                    : `Tạo yêu cầu nhập hàng: ${selectedInventory.product?.name}`
            }
            size={modalType === "threshold" ? "md" : "sm"}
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
                    <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 text-sm flex items-center justify-between">
                      <span className="text-slate-600 font-medium">Đơn vị tồn kho nội bộ:</span>
                      <span className="font-bold text-slate-800">{inventoryUnit}</span>
                    </div>

                    {hasSupplierConversion && (
                      <div className="space-y-2 border-b border-slate-100 pb-4">
                        <label className="block text-sm font-semibold text-slate-800 mb-1">Nhập theo</label>
                        <div className="flex gap-3">
                          <button
                            type="button"
                            onClick={() => setImportMode("internal")}
                            className={`flex-1 py-2 px-3 border rounded-lg text-sm font-medium transition-colors ${importMode === "internal" ? "border-amber-500 bg-amber-50 text-amber-800" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
                          >
                            Đơn vị tồn kho nội bộ
                          </button>
                          <button
                            type="button"
                            onClick={() => setImportMode("supplier")}
                            disabled={conversionWarning}
                            className={`flex-1 py-2 px-3 border rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${importMode === "supplier" ? "border-amber-500 bg-amber-50 text-amber-800" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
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
                          <div className="text-xs font-medium text-emerald-700 bg-emerald-50 px-3 py-2 rounded-lg border border-emerald-100 flex items-center gap-2">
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
                        value={inputValue}
                        onChange={(e) => setInputValue(Number(e.target.value))}
                        required
                      />

                      {isSupplierMode && inputValue > 0 ? (
                        <p className="text-sm font-bold text-emerald-700 mt-2 bg-emerald-50 px-3 py-2 rounded border border-emerald-100">
                          Số lượng sẽ cộng vào kho: {inputValue * supplierProduct!.conversionQuantity!} {inventoryUnit}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-500 mt-1.5 italic">
                          Số lượng này sẽ được cộng trực tiếp vào tồn kho nội bộ.
                        </p>
                      )}
                    </div>

                    <div>
                      <Input
                        label="Mã lô (Tùy chọn, để trống sẽ tự sinh)"
                        value={batchCode}
                        onChange={(e) => setBatchCode(e.target.value)}
                      />
                    </div>
                    <div>
                      <Input
                        label="Ngày hết hạn"
                        type="date"
                        value={expirationDate}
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

              <div className="pt-3 border-t border-slate-100 flex justify-end gap-2.5">
                <Button type="button" variant="outline" onClick={handleCloseModal}>
                  Hủy
                </Button>
                <Button type="submit" isLoading={modalLoading} className={modalType === "create_pr" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}>
                  {modalType === "create_pr" ? "Xác nhận tạo yêu cầu" : "Xác nhận"}
                </Button>
              </div>
            </form>
          </Modal>
        )}

        {scanResultModalOpen && (
          <Modal
            isOpen={true}
            onClose={() => setScanResultModalOpen(false)}
            title="Kết quả quét tồn kho bằng AI Agent"
            size="xl"
          >
            <div className="space-y-4">
              {scanSummary ? (
                <div className="space-y-3 rounded-xl border border-[var(--admin-line)] p-4 text-sm">
                  <p className="font-semibold">{scanSummary.scope === "INGREDIENT" ? "Kho nguyên liệu" : scanSummary.scope === "PRODUCT" ? "Kho sản phẩm đóng gói" : "Toàn bộ kho"}</p>
                  <p>Đã kiểm tra: {scanSummary.verified}/{scanSummary.total} mặt hàng · Chưa kiểm tra được: {scanSummary.failed}</p>
                  <p>Cần bổ sung theo ngưỡng: {scanSummary.items.filter(row => row.verified && row.stock && Number(row.stock.shortage) > 0).length} · Đã tạo yêu cầu nhập: {scanSummary.purchaseRequestsCreated ?? 0}</p>
                  <div className="max-h-[55vh] space-y-3 overflow-y-auto">
                    {[...scanSummary.items].sort((a, b) => Number(Boolean(b.stock && Number(b.stock.shortage) > 0)) - Number(Boolean(a.stock && Number(a.stock.shortage) > 0))).map(row => {
                      const stock = row.verified ? row.stock : undefined;
                      const format = (value: string) => Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 4 });
                      const shortage = stock && Number(stock.shortage) > 0;
                      return <div key={row.kind + row.id} className="space-y-2 rounded-lg border border-[var(--admin-line)] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold">{row.name}</p>
                          <span className={stock && !shortage && Number(stock.available) > 0 ? "text-emerald-600 dark:text-emerald-300" : "text-amber-600 dark:text-amber-300"}>
                            {!stock ? "Chưa kiểm tra được" : Number(stock.available) === 0 ? "Hết tồn khả dụng" : shortage ? "Dưới ngưỡng tồn" : Number(stock.available) === Number(stock.threshold) ? "Bằng ngưỡng tối thiểu" : "Đủ tồn theo ngưỡng"}
                          </span>
                        </div>
                        {stock ? <>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
                            <div><p className="text-xs text-[var(--admin-muted)]">Tồn thực tế</p><b>{format(stock.physical)} {stock.unit}</b></div>
                            <div><p className="text-xs text-[var(--admin-muted)]">Giữ chỗ</p><b>{format(stock.reserved)} {stock.unit}</b></div>
                            <div><p className="text-xs text-[var(--admin-muted)]">Có thể sử dụng</p><b>{format(stock.available)} {stock.unit}</b></div>
                            <div><p className="text-xs text-[var(--admin-muted)]">Ngưỡng tối thiểu</p><b>{format(stock.threshold)} {stock.unit}</b></div>
                          </div>
                          {shortage && <p className="font-medium">Thiếu {format(stock.shortage)} {stock.unit} so với ngưỡng tối thiểu.</p>}
                          <p className="text-xs text-[var(--admin-muted)]">Số lô: {stock.batchCount} · Hết hạn: {format(stock.expired)} {stock.unit}{stock.qualityHold && Number(stock.qualityHold) > 0 ? ` · Chờ kiểm tra chất lượng: ${format(stock.qualityHold)} ${stock.unit}` : ""}{stock.nearExpiry ? " · Có lô sắp hết hạn" : ""}</p>
                          {stock.supplierCount !== undefined && <p>Nhà cung cấp liên kết: {stock.supplierCount} (chưa kiểm tra điều kiện đặt hàng).</p>}
                          {stock.openPurchaseRequestCount !== undefined && <p>Yêu cầu nhập đang xử lý ghi nhận: {stock.openPurchaseRequestCount}.</p>}
                          {row.purchase?.request ? <div className="rounded-lg border border-[var(--admin-line)] p-3 space-y-1">
                            <p className="font-medium">{row.purchase.state === "CREATED" ? "Đã tạo yêu cầu nhập — chờ duyệt" : "Đã có yêu cầu nhập"}</p>
                            <Link className="underline font-semibold" to={`/admin/purchase-requests/${row.purchase.request.purchaseRequestId}`}>{row.purchase.request.requestNumber}</Link>
                            <p>Nhà cung cấp: {row.purchase.request.supplierName}</p>
                            <p>Số lượng yêu cầu: {row.purchase.request.quantity} · Tổng giá trị: {format(String(row.purchase.request.quantity * Number(row.purchase.request.unitPrice)))} đ</p>
                          </div> : row.purchase?.state === "EXISTS" ? <div className="space-y-1">
                            <p>{row.purchase.reason}</p>
                            {row.purchase.requests?.map(request => <p key={request.id}>
                              <Link className="underline" to={`/admin/purchase-requests/${request.id}`}>{request.requestNumber}</Link>
                              {" · "}{({ PENDING: "Chờ duyệt", APPROVED: "Đã duyệt", SENT: "Đã đặt hàng" } as Record<string, string>)[request.status] ?? request.status}
                            </p>)}
                          </div> : shortage && <p><b>{row.purchase?.state === "UNCONFIRMED" ? "Chưa xác nhận được kết quả:" : "Chưa tạo yêu cầu nhập:"}</b> {row.purchase?.reason ?? "Phiên này chưa thực hiện lập yêu cầu nhập."}</p>}
                        </> : <p>{row.reason || "Chưa có số liệu tồn kho đã được kiểm tra cho mặt hàng này."}</p>}
                        {row.attempts === 2 && <p className="text-xs text-[var(--admin-muted)]">Đã thử lại sau lỗi kết nối AI.</p>}
                      </div>;
                    })}
                  </div>
                  <p className="text-xs text-[var(--admin-muted)]">Lượng thiếu so với ngưỡng không phải số lượng đặt hàng. Yêu cầu mới chỉ chờ quản lý duyệt, chưa đặt hàng hay tăng tồn kho.</p>
                </div>
              ) : (
                <p className="rounded-xl border border-[var(--admin-line)] p-4 text-sm">Chưa nhận được kết quả kiểm tra tồn kho. Xem Nhật ký Agent để biết nguyên nhân.</p>
              )}

              <div className="pt-3 flex justify-between items-center border-t border-slate-100">
                <Link to="/admin/agent-logs" className="text-sm font-medium text-indigo-600 hover:text-indigo-800 hover:underline">
                  Xem Nhật ký Agent chi tiết
                </Link>
                <Button type="button" onClick={() => setScanResultModalOpen(false)}>
                  Đóng
                </Button>
              </div>
            </div>
          </Modal>
        )}
      </div>

    </>
  );
};
