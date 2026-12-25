import { schedulePageLoad } from "../../utils/schedulePageLoad";
import React, { useState, useEffect, useRef } from "react";
import { suppliersApi } from "../../api/suppliers.api";
import { ingredientsApi } from "../../api/ingredients.api";
import { productsApi } from "../../api/products.api";
import { inventoryApi } from "../../api/inventory.api";
import { getErrorMessage } from "../../api/client";
import { SupplierSupplyEvidencePanel } from "../../features/agent/SupplierSupplyEvidencePanel";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import type { Supplier, SupplierProduct, SupplierTermsSuggestion } from "../../types/supplier.types";
import type { Product } from "../../types/product.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { Modal } from "../../components/common/Modal";
import { Input } from "../../components/common/Input";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { DataTable } from "../../components/admin/DataTable";
import { useToast } from "../../contexts/ToastContext";
import { Plus, Edit2, Trash2, Link2, Truck, Coffee, AlertTriangle, Ban, CheckCircle } from "lucide-react";
import { ALLOWED_PRODUCT_UNITS } from "../../constants/units";

// ─── Helpers ────────────────────────────────────────────────────────────────

// Canonical quantity is entered in the selected item's actual stock unit.
const supplierOrderUnits = [...ALLOWED_PRODUCT_UNITS, "g", "ml", "lít", "piece", "lon", "cái"];
const unitLabel = (unit: string) => unit === "piece" ? "cái" : unit;
const stockQuantity = (value: number) => value.toLocaleString("vi-VN", { maximumFractionDigits: 3 });
const measurementUnits: Record<string, { group: string; factor: number }> = {
  g: { group: "mass", factor: 1 }, gram: { group: "mass", factor: 1 }, kg: { group: "mass", factor: 1000 },
  ml: { group: "volume", factor: 1 }, "lít": { group: "volume", factor: 1000 }
};
const fixedConversion = (from: string, to: string) => {
  if (!from || !to) return undefined;
  if (from === to) return 1;
  const source = measurementUnits[from], target = measurementUnits[to];
  return source && target && source.group === target.group ? source.factor / target.factor : undefined;
};

const validatePack = (purchaseUnit: string, rawQuantity: string, baseUnit: string, isProduct: boolean): string | null => {
  if (!baseUnit) return "Vui lòng chọn mặt hàng có đơn vị tồn kho.";
  if (!purchaseUnit || !rawQuantity.trim()) return "Vui lòng chọn đơn vị đặt hàng và nhập số lượng trong mỗi đơn vị.";
  const quantity = Number(rawQuantity);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 99999999999 ||
      (isProduct || baseUnit === "piece" ? !Number.isInteger(quantity) : Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 1e-6)) {
    return isProduct || baseUnit === "piece" ? "Số lượng trong mỗi đơn vị phải là số nguyên dương." : "Số lượng phải lớn hơn 0 và có tối đa 3 chữ số thập phân.";
  }
  const from = measurementUnits[purchaseUnit], to = measurementUnits[baseUnit];
  if (purchaseUnit === baseUnit && quantity !== 1) return "Khi mua theo chính đơn vị tồn kho, số lượng quy đổi phải bằng 1.";
  if (from && to && (from.group !== to.group || quantity !== from.factor / to.factor))
    return "Số lượng không đúng quy đổi chuẩn giữa hai đơn vị đo.";
  if (!isProduct && from && !to) return "Đơn vị đặt hàng không phù hợp với đơn vị tồn kho.";
  return null;
};
// ─── Component ──────────────────────────────────────────────────────────────

export const AdminSuppliersPage: React.FC = () => {
  const toast = useToast();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [products, setProducts] = useState<Array<Pick<Product, "id" | "name" | "sku" | "unit"> & { price: number; kind: "INGREDIENT" | "PRODUCT" }>>([]);
  const [purchaseRequests, setPurchaseRequests] = useState<Awaited<ReturnType<typeof purchaseRequestsApi.getPurchaseRequests>>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchSup, setSearchSup] = useState("");
  const [searchProd, setSearchProd] = useState("");
  const [activeTab, setActiveTab] = useState<"ACTIVE" | "INACTIVE">("ACTIVE");

  // Supplier modal states
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [shippingFee, setShippingFee] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [modalLoading, setModalLoading] = useState(false);
  const [rightColumnMode, setRightColumnMode] = useState<"LIST" | "ADD" | "EDIT">("LIST");
  const [editingSupplierProductId, setEditingSupplierProductId] = useState<string | null>(null);
  const [supplyEvidenceTarget, setSupplyEvidenceTarget] = useState<SupplierProduct | null>(null);

  // Link product modal states
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [linkSupplierId, setLinkSupplierId] = useState("");
  const [linkProductId, setLinkProductId] = useState("");
  const [importPrice, setImportPrice] = useState(0);
  const [minOrderQty, setMinOrderQty] = useState(1);
  const [leadTime, setLeadTime] = useState<number | null>(null);
  const [preferred, setPreferred] = useState(false);
  const [termsSubmitted, setTermsSubmitted] = useState(false);
  const [purchaseUnit, setPurchaseUnit] = useState("");
  const [conversionQtyStr, setConversionQtyStr] = useState("");
  const [packMode, setPackMode] = useState<"STANDARD" | "PACKAGE">("STANDARD");
  const [packContentUnit, setPackContentUnit] = useState("");
  const [linkLoading, setLinkLoading] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState<SupplierTermsSuggestion["suggestion"]>();
  const suggestionSequence = useRef(0);
  const selectedItem = products.find(p => p.id === linkProductId);
  const conversionTargetUnit = selectedItem?.unit ?? "";
  const stockUnitOptions = [...new Set([...supplierOrderUnits, conversionTargetUnit].filter(Boolean))]
    .filter(unit => {
      const factor = fixedConversion(unit, conversionTargetUnit);
      return factor !== undefined && (selectedItem?.kind !== "PRODUCT" || Number.isInteger(factor));
    });
  const orderUnitOptions = packMode === "STANDARD" ? stockUnitOptions :
    [...new Set(supplierOrderUnits)].filter(unit => !measurementUnits[unit] && unit !== conversionTargetUnit &&
      !(conversionTargetUnit === "piece" && unit === "cái") && !(conversionTargetUnit === "cái" && unit === "piece"));
  const contentUnit = packContentUnit || conversionTargetUnit;
  const contentFactor = fixedConversion(contentUnit, conversionTargetUnit);
  const baseQuantity = packMode === "STANDARD" ? fixedConversion(purchaseUnit, conversionTargetUnit) :
    conversionQtyStr.trim() && contentFactor !== undefined ? Number(conversionQtyStr) * contentFactor : undefined;
  const normalizedQuantity = baseQuantity === undefined ? "" : String(baseQuantity);
  const packError = validatePack(purchaseUnit, normalizedQuantity, conversionTargetUnit, selectedItem?.kind === "PRODUCT");
  const resetPack = () => { suggestionSequence.current++; setSuggesting(false); setSuggestion(undefined); setPurchaseUnit(""); setConversionQtyStr(""); setPackMode("STANDARD"); setPackContentUnit(""); setTermsSubmitted(false); };
  const selectLinkProduct = (id: string) => {
    setLinkProductId(id);
    resetPack();
    setImportPrice(0);
    setMinOrderQty(0);
    setLeadTime(null);
    setPreferred(false);
    const unit = products.find(p => p.id === id)?.unit;
    if (unit) setPurchaseUnit(unit);
  };
  const conversionPayload = () => ({
    purchaseUnit, conversionQuantity: Number(normalizedQuantity), conversionTargetUnit, termsBasis: "PURCHASE_UNIT" as const
  });
  const priceError = !Number.isFinite(importPrice) || importPrice <= 0 || importPrice > 9999999999.99 ? "Nhập giá lớn hơn 0 và tối đa 9.999.999.999,99 đ." : undefined;
  const moqError = !Number.isSafeInteger(minOrderQty) || minOrderQty <= 0 || minOrderQty > 2147483647 ? "MOQ phải là số nguyên từ 1 đến 2.147.483.647." : undefined;
  const leadTimeError = leadTime === null ? "Vui lòng nhập thời gian giao hàng dự kiến (số ngày)." :
    !Number.isSafeInteger(leadTime) || leadTime < 0 || leadTime > 365 ? "Thời gian giao hàng phải là số nguyên từ 0 đến 365 ngày." : undefined;
  const checkPack = () => {
    setTermsSubmitted(true);
    const message = packError || priceError || moqError || leadTimeError;
    if (!message) return true;
    toast.error("Kiểm tra điều kiện nhập", message);
    return false;
  };
  const suggestionSupplierId = isLinkModalOpen ? linkSupplierId : selectedSupplier?.id;
  const suggestTerms = async () => {
    if (!suggestionSupplierId || !selectedItem || suggesting) return;
    const sequence = ++suggestionSequence.current;
    setSuggesting(true);
    setSuggestion(undefined);
    try {
      const result = await suppliersApi.suggestTerms(suggestionSupplierId, selectedItem.id);
      if (sequence !== suggestionSequence.current) return;
      if (result.state !== "SUGGESTED" || !result.suggestion || result.baseUnit !== selectedItem.unit) {
        toast.warning("Chưa có gợi ý", result.state === "NO_EVIDENCE" ? "Chưa có dữ liệu cung cấp hợp lệ hoặc lịch sử nhận hàng. Vui lòng nhập theo báo giá nhà cung cấp." : result.state === "DISABLED" ? "AI Agent đang tắt." : "Chưa nhận được gợi ý hợp lệ từ AI Agent.");
        return;
      }
      setSuggestion(result.suggestion);
    } catch (error) {
      if (sequence === suggestionSequence.current) toast.error("Không lấy được gợi ý", getErrorMessage(error));
    } finally {
      if (sequence === suggestionSequence.current) setSuggesting(false);
    }
  };

  // Confirm delete states
  const [deleteType, setDeleteType] = useState<"link" | "supplier_deactivate" | "supplier_activate" | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchData = async () => {
    try {
      setIsLoading(true);
      const [sups, prodLinks, ings, prs, packaged, inventories] = await Promise.all([
        suppliersApi.getSuppliers(),
        suppliersApi.getSupplierProducts().catch(() => [] as SupplierProduct[]),
        ingredientsApi.getIngredients().catch(() => []),
        purchaseRequestsApi.getPurchaseRequests().catch(() => []),
        productsApi.getProducts().catch(() => [] as Product[]),
        inventoryApi.getInventories(),
      ]);
      setSuppliers(sups);
      setSupplierProducts(prodLinks);
      const stockUnits = new Map(inventories.map(row => [row.productId, row.unit]));
      setProducts([
        ...ings.filter(ing => ing.isActive !== false).map(ing => ({
          id: ing.id, name: ing.name, sku: ing.sku, unit: ing.baseUnit,
          price: ing.costPerBaseUnit, kind: "INGREDIENT" as const
        })),
        ...packaged.filter(p => p.requiresRecipe === false && p.isActive !== false && !p.deletedAt &&
          !p.pendingDeleteUntil && stockUnits.get(p.id))
          .map(p => ({ id: p.id, name: p.name + " (đóng gói)", sku: p.sku,
            unit: stockUnits.get(p.id)!, price: p.costPrice ?? 0, kind: "PRODUCT" as const }))
      ]);
      setPurchaseRequests(prs);
    } catch {
      setError("Không thể tải thông tin nhà cung cấp.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    return schedulePageLoad(fetchData);
  }, []);

  const handleOpenSupplierModal = (sup?: Supplier) => {
    setRightColumnMode("LIST");
    setEditingSupplierProductId(null);
    if (sup) {
      setSelectedSupplier(sup);
      setName(sup.name);
      setEmail(sup.email ?? "");
      setPhone(sup.phone || "");
      setAddress(sup.address || "");
      setShippingFee(sup.shippingFee == null ? "" : String(sup.shippingFee));
      setPaymentTerms(sup.paymentTerms ?? "");
    } else {
      setSelectedSupplier(null);
      setName("");
      setEmail("");
      setPhone("");
      setAddress("");
      setShippingFee("");
      setPaymentTerms("");
    }
    setLinkProductId("");
    setImportPrice(0);
    setMinOrderQty(0);
    setLeadTime(null);
    resetPack();
    setIsSupplierModalOpen(true);
  };

  const handleCloseSupplierModal = () => {
    setIsSupplierModalOpen(false);
    setSelectedSupplier(null);
  };

  const handleSupplierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalLoading || linkLoading || rightColumnMode !== "LIST") return;
    const fee = shippingFee.trim() === "" ? null : Number(shippingFee);
    if (fee !== null && (!Number.isSafeInteger(fee) || fee < 0 || fee > 99999999999999)) {
      toast.error("Chi phí không hợp lệ", "Vui lòng nhập số tiền nguyên không âm trong giới hạn cho phép.");
      return;
    }

    setModalLoading(true);
    const payload = { name: name.trim(), email: email.trim(), phone: phone.trim(), address: address.trim(),
      shippingFee: fee, paymentTerms: paymentTerms.trim() || null };

    try {
      if (selectedSupplier) {
        await suppliersApi.updateSupplier(selectedSupplier.id, payload);
        toast.success("Cập nhật thành công", `Nhà cung cấp "${payload.name}" đã được cập nhật.`);
      } else {
        await suppliersApi.createSupplier(payload);
        toast.success("Tạo thành công", `Nhà cung cấp "${payload.name}" đã được thêm mới.`);
      }

      await fetchData();
      handleCloseSupplierModal();
    } catch (error) {
      toast.error("Thao tác thất bại", getErrorMessage(error));
    } finally {
      setModalLoading(false);
    }
  };

  const handleInlineLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier || !linkProductId) return;

    if (linkLoading || modalLoading || !checkPack()) return;
    setLinkLoading(true);

    const payload = {
      supplierId: selectedSupplier.id,
      productId: linkProductId,
      price: importPrice,
      minOrderQuantity: minOrderQty,
      leadTimeDays: leadTime!,
      isPreferred: preferred,
      ...conversionPayload(),
    };

    try {
      if (rightColumnMode === "EDIT" && editingSupplierProductId) {
        await suppliersApi.updateSupplierProduct(editingSupplierProductId, payload);
        toast.success("Cập nhật thành công", "Điều kiện cung cấp đã được lưu.");
      } else {
        const mapping = await suppliersApi.createSupplierProduct(payload);
        setSupplyEvidenceTarget(mapping);
        toast.success("Gán thành công", "Đã lưu điều kiện mua. Bạn có thể xác nhận cung ứng sau.");
      }
      await fetchData();
      setRightColumnMode("LIST");
      setEditingSupplierProductId(null);
    } catch (error) {
      toast.error("Thao tác thất bại", getErrorMessage(error));
    } finally {
      setLinkLoading(false);
    }
  };

  const handleOpenLinkModal = (supplierId: string) => {
    setLinkSupplierId(supplierId);
    setLinkProductId("");
    setImportPrice(0);
    setMinOrderQty(0);
    setLeadTime(null);
    setPreferred(false);
    resetPack();
    setIsLinkModalOpen(true);
  };

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkProductId) return;

    if (linkLoading || modalLoading || !checkPack()) return;
    setLinkLoading(true);

    const payload = {
      supplierId: linkSupplierId,
      productId: linkProductId,
      price: importPrice,
      minOrderQuantity: minOrderQty,
      leadTimeDays: leadTime!,
      isPreferred: preferred,
      ...conversionPayload(),
    };

    try {
      const mapping = await suppliersApi.createSupplierProduct(payload);
      toast.success("Gán thành công", "Đã lưu điều kiện mua. Bạn có thể xác nhận cung ứng sau.");
      await fetchData();
      setIsLinkModalOpen(false);
      setSupplyEvidenceTarget(mapping);
    } catch (error) {
      toast.error("Gán thất bại", getErrorMessage(error));
    } finally {
      setLinkLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) return;
    setIsDeleting(true);
    try {
      if (deleteType === "link") {
        await suppliersApi.deleteSupplierProduct(deleteId);
        toast.success("Gỡ liên kết thành công", "Đã gỡ sản phẩm khỏi nhà cung cấp.");
      }
      await fetchData();
      setDeleteId(null);
      setDeleteType(null);
    } catch {
      toast.error("Thao tác thất bại", "Lỗi khi thực hiện xóa.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleMakeInactive = async () => {
      if (!deleteId) return;
      setIsDeleting(true);
      try {
          await suppliersApi.updateSupplier(deleteId, { status: "INACTIVE" });
          toast.success("Thành công", "Đã ngừng hoạt động nhà cung cấp.");
          await fetchData();
          setDeleteId(null);
          setDeleteType(null);
      } catch {
          toast.error("Thất bại", "Lỗi khi cập nhật trạng thái.");
      } finally {
          setIsDeleting(false);
      }
  };

  const handleMakeActive = async () => {
      if (!deleteId) return;
      setIsDeleting(true);
      try {
          await suppliersApi.updateSupplier(deleteId, { status: "ACTIVE" });
          toast.success("Thành công", "Đã mở hoạt động nhà cung cấp.");
          await fetchData();
          setDeleteId(null);
          setDeleteType(null);
      } catch {
          toast.error("Thất bại", "Lỗi khi cập nhật trạng thái.");
      } finally {
          setIsDeleting(false);
      }
  };

  if (isLoading) {
    return <Loading message="Đang tải danh sách nhà cung cấp..." />;
  }

  const filteredSuppliers = suppliers.filter((sup) => {
    const matchesSearch = sup.name.toLowerCase().includes(searchSup.toLowerCase());
    const matchesTab = activeTab === 'ACTIVE' ? sup.status !== 'INACTIVE' : sup.status === 'INACTIVE';
    return matchesSearch && matchesTab;
  });

  const filteredSupplierProducts = supplierProducts.filter((sp) => {
    const sName = suppliers.find((s) => s.id === (sp.supplierId || sp.supplier_id))?.name || "";
    const pName = products.find((p) => p.id === (sp.productId || sp.product_id))?.name || "";
    return sName.toLowerCase().includes(searchProd.toLowerCase()) || pName.toLowerCase().includes(searchProd.toLowerCase());
  });

  const pricingUnit = unitLabel(purchaseUnit);
  const conversionFields = (
    <fieldset disabled={linkLoading || modalLoading} className="min-w-0 space-y-4">
      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">
          Mặt hàng cung ứng <span className="text-rose-500">*</span>
        </label>
        <select aria-label="Mặt hàng cung ứng" disabled={!isLinkModalOpen && rightColumnMode === "EDIT"}
          value={linkProductId}
          onChange={(e) => selectLinkProduct(e.target.value)}
          className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700"
          required
        >
          <option value="">Chọn mặt hàng</option>
          {(['INGREDIENT', 'PRODUCT'] as const).map(kind => <optgroup key={kind} label={kind === 'INGREDIENT' ? 'Nguyên liệu' : 'Sản phẩm đóng gói'}>
            {products.filter(p => p.kind === kind).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </optgroup>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>Đơn vị tồn kho <b>{conversionTargetUnit ? unitLabel(conversionTargetUnit) : "—"}</b></span>
        <Button type="button" variant="outline" size="sm" disabled={!selectedItem || !suggestionSupplierId} isLoading={suggesting} onClick={suggestTerms}>Tham khảo điều kiện đã lưu</Button>
      </div>
      {suggestion && <div className="space-y-2 text-sm">
        <p><b>{suggestion.source === "SAVED_MAPPING" ? "Điều kiện đã lưu" : "Đơn mua đã nhận hàng"}</b> · {new Date(suggestion.capturedAt).toLocaleDateString("vi-VN")}</p>
        <p>Nguồn: {suggestion.reference}</p>
        <p>1 {suggestion.purchaseUnit} = {stockQuantity(suggestion.conversionQuantity)} {unitLabel(suggestion.conversionTargetUnit)} · {formatCurrency(suggestion.price)}/{suggestion.purchaseUnit}</p>
        <p>Số lượng đặt tối thiểu: {suggestion.minOrderQuantity == null ? "Chưa có dữ liệu" : suggestion.minOrderQuantity + " " + unitLabel(suggestion.purchaseUnit)} · Giao hàng: {suggestion.leadTimeDays === null ? "Chưa có dữ liệu" : suggestion.leadTimeDays + " ngày"}</p>
        <p>Thông tin tham khảo, cần kiểm tra với nhà cung cấp trước khi lưu.</p>
        <Button type="button" size="sm" onClick={() => {
          setPackMode(fixedConversion(suggestion.purchaseUnit, conversionTargetUnit) === undefined ? "PACKAGE" : "STANDARD");
          setPurchaseUnit(suggestion.purchaseUnit); setPackContentUnit(conversionTargetUnit);
          setConversionQtyStr(String(suggestion.conversionQuantity)); setImportPrice(suggestion.price);
          setMinOrderQty(suggestion.minOrderQuantity ?? 0); setLeadTime(suggestion.leadTimeDays ?? null); setSuggestion(undefined);
        }}>Áp dụng gợi ý</Button>
      </div>}
      <h4 className="text-sm font-semibold">Quy cách đặt hàng</h4>
      <div className="grid grid-cols-2 gap-2">
        {(["STANDARD", "PACKAGE"] as const).map(mode => (
          <button key={mode} type="button" disabled={!selectedItem}
            onClick={() => {
              if (mode === packMode) return;
              setImportPrice(0); setMinOrderQty(0);
              setPackMode(mode); setConversionQtyStr(""); setPackContentUnit("");
              setPurchaseUnit(mode === "STANDARD" ? conversionTargetUnit : "");
            }}
            className={`rounded-lg border px-3 py-2 text-xs text-left ${packMode === mode ? "border-[var(--admin-ink)] font-semibold" : "border-[var(--admin-line)]"}`}>
            {mode === "STANDARD" ? "Theo đơn vị đo" : "Theo bao bì"}
          </button>
        ))}
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">Đơn vị đặt hàng</label>
        <select value={purchaseUnit} disabled={!selectedItem}
          onChange={e => {
            const next = e.target.value;
            setImportPrice(0); setMinOrderQty(0);
            setPurchaseUnit(next);
            setConversionQtyStr("");
          }}
          className="block w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700">
          <option value="">Chọn đơn vị đặt hàng</option>
          {orderUnitOptions.map(unit => <option key={unit} value={unit}>{unitLabel(unit)}</option>)}
        </select>
      </div>
      {packMode === "PACKAGE" && <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">Một {purchaseUnit ? unitLabel(purchaseUnit) : "bao bì"} chứa bao nhiêu?</label>
        <div className="flex items-stretch gap-2">
          <input type="number" min={selectedItem?.kind === "PRODUCT" || conversionTargetUnit === "piece" ? "1" : "0.001"}
            step={selectedItem?.kind === "PRODUCT" || conversionTargetUnit === "piece" ? "1" : "0.001"}
            value={conversionQtyStr} disabled={!selectedItem || !purchaseUnit}
            onChange={e => { setImportPrice(0); setMinOrderQty(0); setConversionQtyStr(e.target.value); }}
            placeholder="Nhập số lượng"
            className="min-w-0 flex-1 px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700"/>
          <select aria-label="Đơn vị lượng chứa trong bao bì" value={contentUnit}
            disabled={!selectedItem || !purchaseUnit} onChange={e => { setImportPrice(0); setMinOrderQty(0); setPackContentUnit(e.target.value); setConversionQtyStr(""); }}
            className="rounded-lg border border-[var(--admin-line)] px-2 text-sm">
            {stockUnitOptions.map(unit => <option key={unit} value={unit}>{unitLabel(unit)}</option>)}
          </select>
        </div>
      </div>}
      {selectedItem && packError && (purchaseUnit || conversionQtyStr || rightColumnMode === "EDIT") && (
        <p className="flex items-start gap-2 text-xs text-amber-600"><AlertTriangle size={14} className="shrink-0"/>{packError}</p>
      )}
      <h4 className="text-sm font-semibold">Điều kiện mua hàng</h4>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={`Giá nhập theo đơn vị đặt hàng (đ${pricingUnit ? "/" + pricingUnit : ""})`}
          type="number" disabled={!!packError}
          value={importPrice || ""}
          onChange={(e) => setImportPrice(Number(e.target.value))}
          error={termsSubmitted ? priceError : undefined}
          min="0.01"
          step="0.01"
          required
        />
        <Input
          label={`Số lượng đặt tối thiểu (${pricingUnit ? pricingUnit : "đơn vị đặt hàng"})`}
          type="number" disabled={!!packError}
          value={minOrderQty || ""}
          onChange={(e) => setMinOrderQty(Number(e.target.value))}
          error={termsSubmitted ? moqError : undefined}
          min="1"
          step="1"
          required
        />
        <Input
          label="Thời gian giao hàng dự kiến (ngày)"
          type="number"
          value={leadTime ?? ""}
          onChange={(e) => setLeadTime(e.target.value === "" ? null : Number(e.target.value))}
          error={termsSubmitted ? leadTimeError : undefined}
          onInvalid={(e) => { if (leadTimeError) { e.preventDefault(); setTermsSubmitted(true); toast.error("Kiểm tra điều kiện nhập", leadTimeError); } }}
          max="365" placeholder="Nhập số ngày (0 nếu giao trong ngày)"
          min="0"
          step="1"
          required
        />
        <label className="flex items-center gap-2 text-sm sm:self-center"><input type="checkbox" checked={preferred} onChange={e => setPreferred(e.target.checked)} /> Nhà cung cấp ưu tiên cho mặt hàng này</label>
      </div>
      {!packError && <div className="space-y-1 border-t border-[var(--admin-line)] pt-3 text-sm" aria-live="polite">
        <p className="font-semibold">1 {pricingUnit} = {stockQuantity(Number(normalizedQuantity))} {unitLabel(conversionTargetUnit)}</p>
        <p>Giá quy đổi {priceError ? "—" : (importPrice / Number(normalizedQuantity)).toLocaleString("vi-VN", {
          maximumFractionDigits: selectedItem?.kind === "PRODUCT" ? 2 : 4
        }) + " đ/" + unitLabel(conversionTargetUnit)}</p>
        <p>Lượng nhập tối thiểu {moqError ? "—" : stockQuantity(minOrderQty * Number(normalizedQuantity)) + " " + unitLabel(conversionTargetUnit)}</p>
      </div>}
    </fieldset>
  );


  const supplierColumns = [
    {
      header: "Nhà cung cấp",
      render: (sup: Supplier) => (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Truck className="text-slate-400" size={16} />
            <span className="font-semibold text-slate-800">{sup.name}</span>
          </div>
          {sup.status === 'INACTIVE' ? (
             <span className="w-fit px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-bold uppercase">Ngưng hoạt động</span>
          ) : (
             <span className="w-fit px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 text-[10px] font-bold uppercase">Đang hoạt động</span>
          )}
        </div>
      ),
    },
    {
      header: "Email",
      render: (sup: Supplier) => <span className="text-slate-600 font-medium">{sup.email}</span>,
    },
    {
      header: "Số điện thoại",
      render: (sup: Supplier) => <span className="text-slate-500">{sup.phone || "—"}</span>,
    },
    {
      header: "Địa chỉ",
      render: (sup: Supplier) => <span className="text-slate-500 block max-w-xs truncate">{sup.address || "—"}</span>,
    },
    {
      header: "Hành động",
      className: "text-right",
      render: (sup: Supplier) => (
        <div className="flex items-center justify-end gap-2">
          <Button
            onClick={() => handleOpenLinkModal(sup.id)}
            variant="outline"
            size="sm"
            className="flex items-center gap-1 hover:border-amber-800 hover:text-amber-800 hover:bg-amber-50/20"
          >
            <Link2 size={12} /> Gán sản phẩm
          </Button>
          <button
            onClick={() => handleOpenSupplierModal(sup)}
            className="p-1.5 text-slate-400 hover:text-amber-800 hover:bg-slate-100 rounded-lg"
            title="Sửa"
          >
            <Edit2 size={15} />
          </button>
          {sup.status !== "INACTIVE" && (
            <button
              onClick={() => {
                setDeleteType("supplier_deactivate");
                setDeleteId(sup.id);
              }}
              className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg"
              title="Ngừng hoạt động"
            >
              <Ban size={15} />
            </button>
          )}
          {sup.status === "INACTIVE" && (
            <button
              onClick={() => {
                setDeleteType("supplier_activate");
                setDeleteId(sup.id);
              }}
              className="p-1.5 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg"
              title="Mở hoạt động"
            >
              <CheckCircle size={15} />
            </button>
          )}
        </div>
      ),
    },
  ];

  const supplierProductColumns = [
    {
      header: "Nhà cung cấp",
      render: (sp: SupplierProduct) => {
        const sName = suppliers.find((s) => s.id === (sp.supplierId || sp.supplier_id))?.name || "N/A";
        return <span className="font-bold text-slate-700">{sName}</span>;
      },
    },
    {
      header: "Trạng thái NCC",
      render: (sp: SupplierProduct) => {
        const sup = suppliers.find((s) => s.id === (sp.supplierId || sp.supplier_id));
        if (!sup) return null;
        const isInactive = sup.status === 'INACTIVE';
        return (
          <>
            {isInactive ? (
              <>
                <span className="w-fit px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 text-[10px] font-bold uppercase">Đã tắt</span>
                <div className="text-xs text-rose-600 mt-0.5">Agent không chọn</div>
              </>
            ) : (
              <span className="w-fit px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 text-[10px] font-bold uppercase">Đang hoạt động</span>
            )}
          </>
        );
      },
    },
    {
      header: "Mặt hàng cung ứng",
      render: (sp: SupplierProduct) => {
        const pName =
          sp.productName ||
          products.find((p) => p.id === (sp.productId || sp.product_id))?.name ||
          "N/A";
        return <span className="font-semibold text-slate-800">{pName}</span>;
      },
    },
    {
      header: "Giá nhập đề xuất",
      render: (sp: SupplierProduct) => {
        const priceVal = sp.importPrice ?? sp.import_price ?? 0;
        return <span className="font-bold text-amber-800">{formatCurrency(priceVal)}</span>;
      },
    },
    {
      header: "MOQ",
      render: (sp: SupplierProduct) => <span>{sp.minOrderQuantity ?? sp.min_order_quantity ?? 0}</span>,
    },
    {
      header: "Thời gian giao hàng",
      render: (sp: SupplierProduct) => <span>{(sp.leadTime ?? sp.lead_time) == null ? "Chưa xác nhận" : (sp.leadTime ?? sp.lead_time) + " ngày"}</span>,
    },
    {
      header: "Quy cách nhập",
      render: (sp: SupplierProduct) => {
        const unit = sp.purchaseUnit ?? sp.purchase_unit;
        const qty = sp.conversionQuantity ?? sp.conversion_quantity;
        const target = sp.conversionTargetUnit ?? sp.conversion_target_unit;
        return unit && qty && target ? (
          <span className="font-semibold text-slate-700">
            Quy cách: 1 {unit} = {qty} {target}
          </span>
        ) : (
          <span className="text-xs text-slate-500">Chưa có quy cách từ nhà cung cấp</span>
        );
      },
    },
    {
      header: "Gỡ bỏ",
      className: "text-right",
      render: (sp: SupplierProduct) => (
        <button
          onClick={() => {
            setDeleteType("link");
            setDeleteId(sp.id);
          }}
          className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded"
        >
          <Trash2 size={14} />
        </button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium rounded-xl">
          {error}
        </div>
      )}

      {/* Suppliers Section */}
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <h3 className="text-base font-extrabold text-slate-800">Danh mục đối tác nhà cung cấp</h3>
          <Button onClick={() => handleOpenSupplierModal()} className="flex items-center gap-1.5">
            <Plus size={16} /> Thêm nhà cung cấp
          </Button>
        </div>

        <div className="flex gap-4 border-b border-slate-200">
          <button
            className={`pb-2 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'ACTIVE' ? 'border-amber-700 text-amber-800' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            onClick={() => setActiveTab('ACTIVE')}
          >
            Đang hoạt động
          </button>
          <button
            className={`pb-2 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'INACTIVE' ? 'border-amber-700 text-amber-800' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            onClick={() => setActiveTab('INACTIVE')}
          >
            Đã tắt / Ngừng hoạt động
          </button>
        </div>

        {suppliers.length === 0 ? (
          <EmptyState title="Không có nhà cung cấp" description="Hệ thống chưa ghi nhận đối tác nhà cung cấp nào." />
        ) : (
          <DataTable
            columns={supplierColumns}
            data={filteredSuppliers}
            searchPlaceholder="Tìm theo tên nhà cung cấp..."
            searchValue={searchSup}
            onSearchChange={setSearchSup}
          />
        )}
      </div>

      {/* Linked products import price mapping list */}
      <div className="space-y-4">
        <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
          <Coffee size={18} className="text-amber-800" /> Bảng gán sản phẩm &amp; Giá nhập
        </h3>

        {supplierProducts.length === 0 ? (
          <div className="p-8 text-center bg-white border border-dashed border-slate-250 rounded-2xl text-slate-400">
            Chưa gán sản phẩm nào cho nhà cung cấp. Click "Gán sản phẩm" ở bảng trên để thêm liên kết.
          </div>
        ) : (
          <DataTable
            columns={supplierProductColumns}
            data={filteredSupplierProducts}
            searchPlaceholder="Tìm theo nhà cung cấp hoặc sản phẩm..."
            searchValue={searchProd}
            onSearchChange={setSearchProd}
          />
        )}
      </div>

      {/* Supplier Modal */}
      {isSupplierModalOpen && (
        <Modal
          isOpen={true}
          onClose={() => { if (!modalLoading && !linkLoading) handleCloseSupplierModal(); }}
          title={selectedSupplier ? "Sửa thông tin nhà cung cấp" : "Thêm nhà cung cấp mới"}
          size="lg"
        >
          <div className="space-y-5">
            <form id="supplier-details" onSubmit={handleSupplierSubmit}>
              <div className="space-y-4">
                <h4 className="font-bold text-sm border-b border-slate-200 pb-2">Thông tin nhà cung cấp</h4>
                <Input label="Tên nhà cung cấp" maxLength={255} pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} required />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input label="Email liên hệ" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                  <Input label="Số điện thoại" maxLength={50} value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <Input label="Địa chỉ" maxLength={1000} value={address} onChange={(e) => setAddress(e.target.value)} />
                <h4 className="font-bold text-sm border-b border-slate-200 pb-2 pt-2">Điều kiện đặt hàng</h4>
                <Input label="Phí vận chuyển mỗi đơn dự kiến (đ)" type="number" min={0} step={1} max={99999999999999} value={shippingFee} onChange={(e) => setShippingFee(e.target.value)} placeholder="Chưa xác nhận" />
                <p className="text-xs text-[var(--admin-muted)]">Để trống nếu chưa xác nhận. Nhập 0 nếu không thu phí.</p>
                <Input label="Điều khoản thanh toán (tùy chọn)" maxLength={500} value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} placeholder="Chưa xác nhận" />
              </div>
            </form>
            {selectedSupplier && (
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h4 className="font-bold text-slate-800 text-sm">Mặt hàng cung ứng</h4>
                  {rightColumnMode === "LIST" && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setRightColumnMode("ADD");
                        selectLinkProduct("");
                      }}
                      className="!py-1.5 !px-3 text-xs bg-amber-100 text-amber-800 hover:bg-amber-200 border-none"
                    >
                      <Plus size={14} className="mr-1" /> Gán mặt hàng
                    </Button>
                  )}
                </div>

                {selectedSupplier.status === 'INACTIVE' && rightColumnMode === "LIST" && (
                  <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-medium text-rose-700 mb-2">
                    <Ban size={14} className="shrink-0 mt-0.5" />
                    Nhà cung cấp đang ngừng hoạt động. Agent sẽ không chọn nhà cung cấp này cho yêu cầu nhập hàng mới.
                  </div>
                )}

                {rightColumnMode === "LIST" && (
                  <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
                    {supplierProducts.filter(sp => sp.supplierId === selectedSupplier.id).length === 0 ? (
                      <div className="text-center text-slate-500 text-sm py-4 italic bg-white border border-dashed border-slate-200 rounded-lg">Chưa có sản phẩm nào được gán.</div>
                    ) : (
                      supplierProducts.filter(sp => sp.supplierId === selectedSupplier.id).map(sp => (
                        <div key={sp.id} className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col gap-2 shadow-sm">
                          <div className="flex justify-between items-start gap-3">
                            <div>
                              <div className="font-semibold text-slate-800 text-sm">{products.find(p => p.id === sp.productId)?.name || sp.productName || sp.productId}</div>
                              <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                                Giá: <strong className="text-slate-700">{formatCurrency(sp.importPrice || 0)}</strong> • MOQ: <strong className="text-slate-700">{sp.minOrderQuantity || 0}</strong> • Lead time: <strong className="text-slate-700">{sp.leadTime == null ? "Chưa xác nhận" : sp.leadTime + " ngày"}</strong>
                              </div>
                              {sp.purchaseUnit && sp.conversionQuantity && (
                                <div className="text-[10px] text-amber-700 bg-amber-50 rounded px-1.5 py-0.5 mt-1 inline-block border border-amber-100">
                                  Quy cách: 1 {sp.purchaseUnit} = {sp.conversionQuantity} {sp.conversionTargetUnit}
                                </div>
                              )}
                            </div>
                            <div className="flex flex-col gap-2"><Button type="button" size="sm" variant="outline" onClick={() => setSupplyEvidenceTarget(sp)}>Xác nhận cung ứng</Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                resetPack();
                                setRightColumnMode("EDIT");
                                setEditingSupplierProductId(sp.id);
                                setLinkProductId(sp.productId);
                                const item = products.find(p => p.id === sp.productId);
                                const factor = item?.kind === "PRODUCT" ? sp.conversionQuantity ?? 1 : 1;
                                const cents = Math.round((sp.importPrice ?? sp.price ?? 0) * 100);
                                setImportPrice(factor > 0 && Number.isSafeInteger(cents * factor) ? cents * factor / 100 : 0);
                                setMinOrderQty(factor > 0 ? (sp.minOrderQuantity ?? 0) / factor : 0);
                                setLeadTime(sp.leadTimeDays ?? sp.leadTime ?? null);
                                setPreferred(sp.isPreferred === true);
                                setTermsSubmitted(false);
                                const stockUnit = item?.unit;
                                if (stockUnit && stockUnit === sp.conversionTargetUnit) {
                                  setPackMode(fixedConversion(sp.purchaseUnit || "", stockUnit) === undefined ? "PACKAGE" : "STANDARD");
                                  setPackContentUnit(stockUnit);
                                  setPurchaseUnit(sp.purchaseUnit || "");
                                  setConversionQtyStr(sp.conversionQuantity ? String(sp.conversionQuantity) : "");
                                } else {
                                  setImportPrice(0); setMinOrderQty(0);
                                  toast.warning("Kiểm tra quy cách cũ", "Đơn vị quy đổi đã lưu không khớp đơn vị kho. Vui lòng nhập lại quy cách đúng.");
                                }
                              }}
                              className="!py-1 !px-2 text-[10px] h-auto border-slate-200 text-slate-600 hover:text-amber-700 hover:border-amber-200 hover:bg-amber-50 shrink-0"
                            >
                              <Edit2 size={12} className="mr-1" /> Sửa điều kiện
                            </Button></div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {rightColumnMode !== "LIST" && (
                  <form onSubmit={handleInlineLinkSubmit} className="space-y-4">
                    {conversionFields}
                    <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--admin-line)] pt-4">
                      <Button type="button" variant="outline" disabled={linkLoading} onClick={() => {
                        setRightColumnMode("LIST"); setEditingSupplierProductId(null); resetPack();
                      }}>Hủy</Button>
                      <Button type="submit" isLoading={linkLoading}>
                        {rightColumnMode === "EDIT" ? "Lưu điều kiện" : "Gán liên kết"}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}
            {rightColumnMode === "LIST" && (
              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
                <Button type="button" variant="outline" disabled={modalLoading || linkLoading} onClick={handleCloseSupplierModal} className="w-28">
                  Hủy
                </Button>
                <Button type="submit" form="supplier-details" disabled={linkLoading} isLoading={modalLoading} className="w-28">
                  Lưu lại
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Link Product Modal */}
      {isLinkModalOpen && (
        <Modal isOpen={true} onClose={() => { if (!linkLoading) setIsLinkModalOpen(false); }}
          title="Gán mặt hàng cho nhà cung cấp" size="lg">
          <form onSubmit={handleLinkSubmit} className="space-y-5">
            {conversionFields}
            <div className="flex justify-end gap-3 border-t border-[var(--admin-line)] pt-4">
              <Button type="button" variant="outline" disabled={linkLoading} onClick={() => setIsLinkModalOpen(false)}>Hủy</Button>
              <Button type="submit" isLoading={linkLoading}>Gán liên kết</Button>
            </div>
          </form>
        </Modal>
      )}

      {supplyEvidenceTarget && <Modal isOpen={true} onClose={() => setSupplyEvidenceTarget(null)}
        title={"Điều kiện cung ứng — " + (supplyEvidenceTarget.productName || products.find(p => p.id === supplyEvidenceTarget.productId)?.name || "Mặt hàng")} size="lg">
        <SupplierSupplyEvidencePanel key={supplyEvidenceTarget.id} mappingId={supplyEvidenceTarget.id} />
      </Modal>}
      {/* Confirm deletion */}
      <ConfirmDialog
        isOpen={!!deleteId && deleteType === "link"}
        onClose={() => {
          setDeleteId(null);
          setDeleteType(null);
        }}
        onConfirm={handleConfirmDelete}
        title="Hủy gán sản phẩm"
        message="Bạn có chắc chắn muốn gỡ bỏ gán liên kết sản phẩm này khỏi nhà cung cấp?"
        confirmText="Đồng ý xóa"
        cancelText="Hủy"
        type="danger"
        isLoading={isDeleting}
      />

      <ConfirmDialog
        isOpen={!!deleteId && deleteType === "supplier_deactivate"}
        onClose={() => {
          setDeleteId(null);
          setDeleteType(null);
        }}
        onConfirm={handleMakeInactive}
        title="Ngừng hoạt động nhà cung cấp"
        message={
          purchaseRequests.some(pr => pr.supplier?.id === deleteId && ['PENDING', 'APPROVED', 'SENT'].includes(pr.status))
            ? "Nhà cung cấp này đang có yêu cầu nhập hàng chưa hoàn tất. Nếu ngừng hoạt động, Agent sẽ không chọn NCC này cho yêu cầu mới, nhưng yêu cầu cũ vẫn cần admin xử lý."
            : "Bạn có chắc chắn muốn chuyển nhà cung cấp này sang trạng thái Ngừng hoạt động? Nhà cung cấp sẽ không bị xóa nhưng sẽ không được chọn để nhập hàng nữa."
        }
        confirmText="Ngừng hoạt động"
        cancelText="Hủy"
        type="warning"
        isLoading={isDeleting}
      />

      <ConfirmDialog
        isOpen={!!deleteId && deleteType === "supplier_activate"}
        onClose={() => {
          setDeleteId(null);
          setDeleteType(null);
        }}
        onConfirm={handleMakeActive}
        title="Mở hoạt động nhà cung cấp"
        message="Bạn có chắc chắn muốn mở lại hoạt động cho nhà cung cấp này? Nhà cung cấp sẽ có thể được chọn để nhập hàng lại bình thường."
        confirmText="Mở hoạt động"
        cancelText="Hủy"
        type="warning"
        isLoading={isDeleting}
      />
    </div>
  );
};
