import { schedulePageLoad } from "../../utils/schedulePageLoad";
import { AdjustmentBatchSelect } from "../../features/inventory/AdjustmentBatchSelect";
import { eligibleAdjustmentBatches } from "../../features/inventory/eligibleAdjustmentBatches";
import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { inventoryApi } from "../../api/inventory.api";
import { productsApi } from "../../api/products.api";
import type { Product } from "../../types/product.types";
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
type PackagedScanRow = {
  productId: string; name: string; physical?: number; reserved?: number; available?: number;
  minThreshold?: number | null; status: "WARNING" | "NORMAL" | "ERROR"; reason?: string;
};
type PackagedScanReport = {
  status: "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED";
  total: number; scanned: number; attempted: number; rows: PackagedScanRow[];
  failures: PackagedScanRow[]; classifications: string[]; scanSessionId?: string;
};
const PRODUCT_SCAN_BATCH_SIZE = 4;

export const AdminInventoryPage: React.FC = () => <LegacyAdminInventoryPage />;

const LegacyAdminInventoryPage: React.FC = () => {
  const navigate = useNavigate();
  const { isAdmin, isStaff } = useAuth();
  const [inventories, setInventories] = useState<Inventory[]>([]);
  const [inventoryGroup, setInventoryGroup] = useState<"PACKAGED" | "PREPARED">("PACKAGED");
  const [preparedProducts, setPreparedProducts] = useState<Product[]>([]);
  const [preparedLoading, setPreparedLoading] = useState(false);
  const [preparedError, setPreparedError] = useState<string | null>(null);
  const [preparedRefreshKey, setPreparedRefreshKey] = useState(0);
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
  const [productScan, setProductScan] = useState<import("../../types/agentLog.types").ScanInventoryResponse["productGraph"]>(null);
  const [productScanSessionId, setProductScanSessionId] = useState<string | null>(null);
  const [fullProductScan, setFullProductScan] = useState<PackagedScanReport | null>(null);
  const [isFullProductScanRunning, setIsFullProductScanRunning] = useState(false);



  const handleScanInventory = async (productId: string) => {
    if (!isAdmin || !inventories.some(inv => inv.productId === productId)) return;
    setIsScanningInventory(true);
    setScanResultModalOpen(false);
    setProductScan(null);
    globalToast.info("AI Agent đang quét tồn kho...");
    try {
      const res = await agentLogsApi.scanInventory({
        scope: "PRODUCT", productIds: [productId], triggerType: "MANUAL_ADMIN_SCAN"
      });

      if (res.cooldownRemainingSeconds) {
        globalToast.warning(`Vui lòng chờ ${res.cooldownRemainingSeconds}s trước khi quét lại.`);
        return;
      }

      if (res.activeScanSessionId) {
        globalToast.warning(`AI Agent đang quét tồn kho, vui lòng chờ hoàn tất.`);
        return;
      }

      setProductScan(res.productGraph ?? null);
      setProductScanSessionId(res.scanSessionId ?? null);
      if (res.productGraph?.checkpointDurable && res.productGraph.auditDurable &&
          res.productGraph.products.some(row => row.productId === productId)) {
        globalToast.info("AI Agent đã phân tích kho sản phẩm; cần xem quyết định và bằng chứng.");
      } else {
        globalToast.warning("Chưa xác minh được phân tích kho sản phẩm. Xem nhật ký Agent.");
      }
      setScanResultModalOpen(true);
      await fetchInventories();
    } catch {
      globalToast.error("AI Agent quét tồn kho thất bại. Vui lòng kiểm tra Nhật ký Agent.");
    } finally {
      setIsScanningInventory(false);
      window.dispatchEvent(new CustomEvent("refresh-notifications"));
      window.dispatchEvent(new CustomEvent("agent-logs-updated"));
    }
  };

  const scanAllPackagedProducts = async (retryFailures = false) => {
    if (!isAdmin || isFullProductScanRunning) return;
    setIsFullProductScanRunning(true);
    setIsScanningInventory(true);
    globalToast.info(retryFailures ? "AI Agent đang quét lại sản phẩm lỗi..." : "AI Agent đang quét toàn bộ kho đóng gói...");
    try {
      let total: number;
      let rows: PackagedScanRow[];
      let failures: PackagedScanRow[];
      let targets: Array<{ productId: string; name: string }>;
      let attempted: number;
      let classifications: string[];

      if (retryFailures && fullProductScan) {
        total = fullProductScan.total;
        rows = [...fullProductScan.rows];
        failures = [...fullProductScan.failures];
        targets = failures.map(({ productId, name }) => ({ productId, name }));
        const retryIds = new Set(targets.map(row => row.productId));
        failures = failures.filter(row => !retryIds.has(row.productId));
        attempted = fullProductScan.attempted;
        classifications = [...fullProductScan.classifications];
      } else {
        const [products, stock] = await Promise.all([
          productsApi.getProducts({ includeInactive: true }), inventoryApi.getInventories()
        ]);
        const packaged = products.filter(product => product.isActive === true && product.requiresRecipe === false);
        const stockByProduct = new Map(stock.map(item => [item.productId, item]));
        total = packaged.length;
        rows = [];
        failures = [];
        targets = [];
        attempted = 0;
        classifications = [];
        for (const product of packaged) {
          if (!stockByProduct.has(product.id)) {
            failures.push({ productId: product.id, name: product.name, status: "ERROR", reason: "Không có bản ghi tồn kho cho sản phẩm đóng gói đang bán." });
          } else {
            targets.push({ productId: product.id, name: product.name });
          }
        }
      }

      let report: PackagedScanReport = { status: "RUNNING", total, scanned: rows.length, attempted,
        rows, failures, classifications, scanSessionId: fullProductScan?.scanSessionId };
      setFullProductScan(report);
      if (targets.length === 0) {
        const status = failures.length ? "FAILED" : "COMPLETED";
        setFullProductScan({ ...report, status });
        if (status === "COMPLETED") globalToast.success("Không còn sản phẩm cần quét; danh sách đóng gói đã được đối chiếu.");
        else globalToast.warning(`Quét chưa đầy đủ: ${failures.length} sản phẩm thiếu dữ liệu.`);
        return;
      }

      for (let start = 0; start < targets.length; start += PRODUCT_SCAN_BATCH_SIZE) {
        const batch = targets.slice(start, start + PRODUCT_SCAN_BATCH_SIZE);
        const batchIds = batch.map(item => item.productId);
        try {
          const response = await agentLogsApi.scanInventory({ scope: "PRODUCT", productIds: batchIds,
            scanBatch: true, triggerType: "MANUAL_ADMIN_SCAN" });
          const graph = response.productGraph;
          const evidence = graph?.products ?? [];
          const evidenceById = new Map(evidence.map(row => [row.productId, row]));
          const graphFailures = new Map((graph?.failures ?? []).map(item => [item.productId, item.reason]));
          const audited = !!graph?.auditDurable && graph.registeredBackendReads >= evidence.length;

          for (const target of batch) {
            const row = evidenceById.get(target.productId);
            if (!row || !audited) {
              failures.push({ productId: target.productId, name: target.name, status: "ERROR",
                reason: graphFailures.get(target.productId) ?? response.agentWarning ?? "Không xác minh đủ dữ liệu hoặc nhật ký Agent." });
              continue;
            }
            if (row.available !== row.physical - row.reserved || !Number.isFinite(row.minThreshold)) {
              failures.push({ productId: target.productId, name: target.name, status: "ERROR",
                reason: "Dữ liệu tồn hoặc ngưỡng không đầy đủ/không nhất quán." });
              continue;
            }
            rows = [...rows.filter(existing => existing.productId !== target.productId), {
              productId: row.productId, name: target.name, physical: row.physical, reserved: row.reserved,
              available: row.available, minThreshold: row.minThreshold,
              status: row.available <= row.minThreshold ? "WARNING" : "NORMAL"
            }];
          }
          classifications = [...new Set([...classifications, ...(graph?.classifications ?? [])])];
          attempted += batch.length;
          report = { ...report, scanned: rows.length, attempted, rows: [...rows], failures: [...failures],
            classifications, scanSessionId: response.scanSessionId ?? report.scanSessionId };
          setFullProductScan(report);
        } catch (error) {
          const reason = getErrorMessage(error);
          failures.push(...batch.map(target => ({ productId: target.productId, name: target.name, status: "ERROR" as const, reason })));
          attempted += batch.length;
          report = { ...report, scanned: rows.length, attempted, rows: [...rows], failures: [...failures] };
          setFullProductScan(report);
        }
      }

      const complete = rows.length === total && failures.length === 0;
      const finalStatus = complete ? "COMPLETED" : rows.length ? "PARTIAL" : "FAILED";
      setFullProductScan({ ...report, status: finalStatus, scanned: rows.length, attempted,
        rows: [...rows], failures: [...failures], classifications });
      if (complete) globalToast.success(`Đã quét đủ ${rows.length}/${total} sản phẩm đóng gói.`);
      else globalToast.warning(`Quét ${rows.length}/${total}; còn ${failures.length} sản phẩm lỗi hoặc thiếu dữ liệu.`);
    } catch (error) {
      globalToast.error(getErrorMessage(error));
      setFullProductScan(previous => previous ? { ...previous, status: "FAILED" } : null);
    } finally {
      setIsFullProductScanRunning(false);
      setIsScanningInventory(false);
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
    if (inventoryGroup !== "PREPARED") return;
    let cancelled = false;
    productsApi.getProducts({ includeInactive: true })
      .then(all => {
        if (!cancelled) setPreparedProducts(all.filter(product => product.requiresRecipe === true));
      })
      .catch(() => {
        if (!cancelled) setPreparedError("Không thể tải danh sách món pha chế. Vui lòng thử lại.");
      })
      .finally(() => {
        if (!cancelled) setPreparedLoading(false);
      });
    return () => { cancelled = true; };
  }, [inventoryGroup, preparedRefreshKey]);

  const getInventoryStatus = (availableStock: number, threshold?: number | null, recommendedThreshold?: number): "OUT_OF_STOCK" | "LOW_STOCK" | "AT_THRESHOLD" | "WARNING" | "IN_STOCK" | "MISSING_THRESHOLD" => {
    if (threshold === undefined || threshold === null || !Number.isFinite(threshold)) return "MISSING_THRESHOLD";

    if (availableStock <= 0) return "OUT_OF_STOCK";
    if (availableStock < threshold) return "LOW_STOCK";
    if (availableStock === threshold) return "AT_THRESHOLD";
    if (recommendedThreshold && availableStock <= recommendedThreshold) return "WARNING";
    return "IN_STOCK";
  };

  const getInventoryStatusView = (inventory: Inventory) => {
    const availableStock = Number(
      inventory.availableStock ?? inventory.quantity ?? 0
    );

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
    const threshold = inv.minThreshold ?? inv.min_threshold;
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
    const threshold = inv.minThreshold ?? inv.min_threshold;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "OUT_OF_STOCK" || status === "LOW_STOCK";
  }).length;
  
  const warnCount = inventories.filter((inv) => {
    const threshold = inv.minThreshold ?? inv.min_threshold;
    const available = inv.availableStock ?? inv.quantity;
    const status = getInventoryStatus(available, threshold);
    return status === "AT_THRESHOLD" || status === "WARNING";
  }).length;

  const missingThresholdCount = inventories.filter(inv => inv.minThreshold == null && inv.min_threshold == null).length;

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
        const threshold = inv.minThreshold ?? inv.min_threshold;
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
        const threshold = inv.minThreshold ?? inv.min_threshold;
        const available = inv.availableStock ?? inv.quantity;
        const reserved = inv.reservedStock ?? 0;
        const isLow = threshold !== null && threshold !== undefined && available < threshold;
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
        const threshold = inv.minThreshold ?? inv.min_threshold;
        const available = inv.availableStock ?? inv.quantity;
        const safetyStock = inv.safetyStock ?? 0;
        const warningThreshold = threshold === null || threshold === undefined ? null : threshold + safetyStock;
        
        const shouldShowPRBtn = warningThreshold !== null && available <= warningThreshold;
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
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => void handleScanInventory(inv.productId)}
                    disabled={isScanningInventory}
                    aria-label={`Quét AI sản phẩm ${inv.product?.name ?? inv.productId}`}
                    className={`${actionBtnClass} border-Brown-600 bg-Brown-600 text-white hover:bg-Brown-700 disabled:opacity-60`}
                  >
                    {isScanningInventory ? "Đang quét..." : "Quét AI"}
                  </button>
                )}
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

  const filteredPreparedProducts = preparedProducts.filter(product =>
    (product.name + " " + (product.sku ?? "")).toLocaleLowerCase("vi")
      .includes(search.trim().toLocaleLowerCase("vi"))
  );
  const preparedColumns = [
    {
      header: "Sản phẩm pha chế",
      render: (product: Product) => (
        <div className="flex flex-col gap-1">
          <span className="font-semibold text-[var(--admin-ink)]">{product.name}</span>
          <span className="text-xs text-[var(--admin-muted)]">{product.sku || "Chưa có SKU"}</span>
        </div>
      ),
    },
    {
      header: "Đơn vị bán",
      render: (product: Product) => <span className="text-[var(--admin-ink)]">{product.unit}</span>,
    },
    {
      header: "Nguồn tồn",
      render: () => (
        <span className="text-xs leading-relaxed text-[var(--admin-muted)]">
          Nguyên liệu theo công thức · không ghi tồn thành phẩm riêng
        </span>
      ),
    },
    {
      header: "Trạng thái",
      render: (product: Product) => (
        <span className="text-sm text-[var(--admin-ink)]">
          {product.pendingDeleteUntil ? "Chờ xóa" : product.isActive === false ? "Ngừng bán" : "Đang bán"}
        </span>
      ),
    },
    {
      header: "Thao tác",
      render: (product: Product) => (
        <Link
          to={isStaff ? "/admin/recipes" : "/admin/products/" + product.id + "/edit"}
          className="inline-flex min-h-9 items-center rounded-md border border-[var(--admin-line)] px-3 text-sm font-semibold text-[var(--admin-ink)] transition-colors hover:bg-[var(--admin-soft)]"
        >
          {isStaff ? "Xem công thức" : "Quản lý công thức"}
        </Link>
      ),
    },
  ];

  return (
    <>
      <div className="flex flex-col gap-6">
        <div role="tablist" aria-label="Loại kho sản phẩm" className="flex flex-wrap gap-2 border-b border-[var(--admin-line)] pb-3">
          {([
            { key: "PACKAGED", label: "Sản phẩm đóng gói" },
            { key: "PREPARED", label: "Sản phẩm pha chế" },
          ] as const).map(group => (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={inventoryGroup === group.key}
              onClick={() => {
                setInventoryGroup(group.key);
                if (group.key === "PREPARED") {
                  setPreparedLoading(true);
                  setPreparedError(null);
                }
                setSearch("");
                setActiveInventoryTab("ALL");
              }}
              className={inventoryGroup === group.key
                ? "rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]"
                : "rounded-md px-4 py-2.5 text-sm font-semibold text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]"}
            >
              {group.label}{group.key === "PACKAGED" ? " (" + inventories.length + ")" : preparedLoading ? "" : " (" + preparedProducts.length + ")"}
            </button>
          ))}
        </div>
        {inventoryGroup === "PACKAGED" && (
          <>
        {/* Summary Filter Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200">
          <button
            onClick={() => setActiveInventoryTab("ALL")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "ALL"
              ? "border-amber-600 text-amber-700 bg-amber-50/50"
              : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
          >
            <Package size={16} />
            <span>Tất cả sản phẩm ({inventories.length})</span>
          </button>

          <button
            onClick={() => setActiveInventoryTab("LOW_STOCK")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "LOW_STOCK"
              ? "border-rose-600 text-rose-700 bg-rose-50/50"
              : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "LOW_STOCK" ? "text-rose-600" : "text-rose-500"} />
            <span>Cần nhập hàng {lowCount > 0 && `(${lowCount})`}</span>
          </button>

          <button
            onClick={() => setActiveInventoryTab("WARNING")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "WARNING"
              ? "border-amber-600 text-amber-700 bg-amber-50/50"
              : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "WARNING" ? "text-amber-600" : "text-amber-500"} />
            <span>Cảnh báo ngưỡng {warnCount > 0 && `(${warnCount})`}</span>
          </button>

          <button
            onClick={() => setActiveInventoryTab("EXPIRING_SOON")}
            className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeInventoryTab === "EXPIRING_SOON"
              ? "border-orange-600 text-orange-700 bg-orange-50/50"
              : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50"
              }`}
          >
            <AlertCircle size={16} className={activeInventoryTab === "EXPIRING_SOON" ? "text-orange-600" : "text-orange-500"} />
            <span>Sắp hết hạn {expiringCount > 0 && `(${expiringCount})`}</span>
          </button>

          <div className="flex flex-wrap items-center gap-3 ml-auto py-2 sm:py-0 pr-2">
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

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <Info size={16} className="text-amber-700 flex-shrink-0" />
            <span>
              <strong>Kho Thành Phẩm Đóng Gói:</strong> Quản lý tồn kho theo lô cho cà phê hạt, cà phê bột, cà phê hòa tan và cà phê lon. Các món thuộc nhóm <strong>Thức uống pha chế</strong> tự động kiểm tra và trừ kho theo công thức (BOM) từ nguyên liệu gốc.
            </span>
          </div>
          <Link
            to="/admin/ingredients"
            className="font-semibold text-amber-800 hover:text-amber-950 underline whitespace-nowrap"
          >
            Quản lý Kho Nguyên liệu &amp; Công thức (FEFO) &rarr;
          </Link>
          {missingThresholdCount > 0 && <span role="status" className="font-semibold text-rose-800">
            {missingThresholdCount} sản phẩm thiếu cấu hình ngưỡng tồn.
          </span>}
        </div>

        {isAdmin && (
          <section className="space-y-3 rounded-xl border border-[var(--admin-line)] p-4" aria-label="Quét toàn bộ kho đóng gói">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-[var(--admin-ink)]">AI đối chiếu toàn bộ kho đóng gói</h2>
                <p className="text-sm text-[var(--admin-muted)]">Nút này gọi POST <code>/agent/scan-inventory</code> theo batch tối đa {PRODUCT_SCAN_BATCH_SIZE}: <code>scope=PRODUCT</code>, <code>scanBatch=true</code>, <code>triggerType=MANUAL_ADMIN_SCAN</code>. Kết quả hiện tại ở đây và trong <Link className="font-semibold underline" to="/admin/agent-logs">Nhật ký Agent</Link>. Chỉ đọc dữ liệu tồn/ngưỡng; không nhập kho hoặc tạo yêu cầu nhập.</p>
              </div>
              <button type="button" onClick={() => void scanAllPackagedProducts()} disabled={isFullProductScanRunning}
                className="min-h-10 rounded-md bg-Brown-600 px-4 text-sm font-semibold text-white disabled:opacity-60">
                {isFullProductScanRunning ? "Đang quét..." : "Quét toàn bộ"}
              </button>
            </div>
            {fullProductScan && (
              <div role="status" aria-live="polite" className="space-y-3 text-sm">
                <p>Trạng thái: <strong>{fullProductScan.status}</strong> · Đã xử lý {fullProductScan.attempted}/{fullProductScan.total} · Đối chiếu được {fullProductScan.scanned}/{fullProductScan.total} · Cảnh báo {fullProductScan.rows.filter(row => row.status === "WARNING").length} · Bình thường {fullProductScan.rows.filter(row => row.status === "NORMAL").length} · Lỗi/thiếu dữ liệu {fullProductScan.failures.length}</p>
                {fullProductScan.rows.length > 0 && <ul className="grid gap-1 sm:grid-cols-2">
                  {fullProductScan.rows.map(row => <li key={row.productId}>
                    {row.name}: {row.status === "WARNING" ? "Cảnh báo" : "Bình thường"} · khả dụng {row.available} · ngưỡng {row.minThreshold}
                  </li>)}
                </ul>}
                {fullProductScan.failures.length > 0 && <div className="space-y-2">
                  <ul className="list-inside list-disc text-rose-700">
                    {fullProductScan.failures.map(row => <li key={row.productId}>{row.name}: {row.reason}</li>)}
                  </ul>
                  <button type="button" onClick={() => void scanAllPackagedProducts(true)} disabled={isFullProductScanRunning}
                    className="min-h-9 rounded-md border border-rose-300 px-3 font-semibold text-rose-800 disabled:opacity-60">
                    Chạy lại sản phẩm lỗi
                  </button>
                </div>}
              </div>
            )}
          </section>
        )}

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

        {inventoryGroup === "PREPARED" && (
          <section className="space-y-4" aria-label="Kho sản phẩm pha chế">
            <div className="flex flex-wrap items-start justify-between gap-3 border-l-2 border-[var(--admin-primary)] px-4 py-3">
              <div className="max-w-3xl space-y-2">
                <h2 className="text-lg font-semibold text-[var(--admin-ink)]">Sản phẩm pha chế · theo dõi nguyên liệu</h2>
                <p className="text-sm leading-relaxed text-[var(--admin-muted)]">
                  Sản phẩm pha chế không có tồn thành phẩm độc lập trong kho này.
                  Việc kiểm tra khả năng pha chế và tiêu hao sử dụng công thức cùng các lô nguyên liệu (FEFO).
                  Để nhập hàng hoặc xem hạn sử dụng, hãy đến kho nguyên liệu.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link to="/admin/ingredients" className="inline-flex min-h-10 items-center rounded-md border border-[var(--admin-line)] px-3 text-sm font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">
                  Kho nguyên liệu
                </Link>
                <button type="button" onClick={() => {
                  setPreparedLoading(true);
                  setPreparedError(null);
                  setPreparedRefreshKey(value => value + 1);
                }}
                  disabled={preparedLoading}
                  className="min-h-10 rounded-md border border-[var(--admin-line)] px-3 text-sm font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] disabled:opacity-60">
                  Tải lại
                </button>
              </div>
            </div>
            {preparedError && <p role="alert" className="border-l-2 border-red-500 px-3 py-2 text-sm text-[var(--admin-ink)]">{preparedError}</p>}
            {preparedLoading ? (
              <Loading message="Đang tải danh sách món pha chế..." />
            ) : !preparedError && preparedProducts.length === 0 ? (
              <EmptyState title="Chưa có sản phẩm pha chế" description="Chưa có sản phẩm nào được phân loại cần công thức pha chế." />
            ) : !preparedError && (
              <DataTable
                key="prepared-products"
                columns={preparedColumns}
                data={filteredPreparedProducts}
                caption="Danh sách món pha chế · tồn nguyên liệu theo công thức"
                searchPlaceholder="Tìm tên hoặc SKU món pha chế..."
                searchValue={search}
                onSearchChange={setSearch}
              />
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
              {productScan ? (
                <div className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm">
                  <p>Phiên quét: {productScanSessionId ?? "Chưa xác minh"}</p>
                  <p>Product Graph: {productScan.id}</p>
                  {productScan.products.map(row => (
                    <p key={row.productId}>Sản phẩm {row.productId}: tồn {row.physical}, giữ {row.reserved}, khả dụng {row.available}, ngưỡng {row.minThreshold}.</p>
                  ))}
                  <p>Phân loại: {productScan.classifications.join(", ") || "Chưa có cảnh báo"}</p>
                  <p>Backend reads: {productScan.registeredBackendReads}; phân tích: {productScan.evaluated ? "có" : "chưa xác minh"}; LLM tool: {productScan.llmSelected ? "có" : "chưa chạy theo chính sách"}.</p>
                  <p>Checkpoint: {productScan.checkpointDurable ? "bền vững" : "chưa xác minh"}; audit: {productScan.auditDurable ? "đã ghi" : "chưa xác minh"}.</p>
                  <p>Kết quả chỉ đọc; không tự tạo yêu cầu mua hàng.</p>
                </div>
              ) : (
                <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Chưa có bằng chứng Product Graph được xác minh cho phiên quét này. Xem Nhật ký Agent.</p>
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
