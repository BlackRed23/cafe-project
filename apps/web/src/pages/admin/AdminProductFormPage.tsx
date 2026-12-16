import React, { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { RecipeManager } from "../../features/recipes/RecipeManager";
import { productsApi } from "../../api/products.api";
import { categoriesApi } from "../../api/categories.api";
import type { Category } from "../../types/category.types";
import { Input } from "../../components/common/Input";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { useToast } from "../../contexts/ToastContext";
import { Alert } from "../../components/common/Alert";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { productFailure, validateProduct } from "../../features/products/productFeedback";
import "../../features/products/products.css";
import { formatCurrency } from "../../utils/formatCurrency";
import { saleUnavailableMessage } from "../../utils/productStock";
import type { Product } from "../../types/product.types";
import {
  ArrowLeft,
  Save,
  Image,
  Info,
  UploadCloud,
  X,
  Undo2,
} from "lucide-react";
import { ALLOWED_SALE_UNITS, isAllowedSaleUnit } from "../../constants/units";

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
export const AdminProductFormPage: React.FC = () => <LegacyAdminProductFormPage />;

const LegacyAdminProductFormPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isEdit = !!id;

  const [categories, setCategories] = useState<Category[]>([]);
  const [sku, setSku] = useState("");
  const [requiresRecipe, setRequiresRecipe] = useState<boolean | null>(null);
  const [needsReload, setNeedsReload] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const submitLock = useRef(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState<number>(NaN);
  const [costPrice, setCostPrice] = useState<number>(0);
  const [unit, setUnit] = useState("hộp");
  const [imageUrl, setImageUrl] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [isActive, setIsActive] = useState(false);
  const [loadedProduct, setLoadedProduct] = useState<Product | null>(null);
  const [expectedUpdatedAt, setExpectedUpdatedAt] = useState<string>();
  const [nutritionFacts, setNutritionFacts] = useState("");
  const [usageInstructions, setUsageInstructions] = useState("");
  const [storageInstructions, setStorageInstructions] = useState("");
  const [origin, setOrigin] = useState("");
  const [certifications, setCertifications] = useState("");
  const [expiryInfo, setExpiryInfo] = useState("");
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const displayedImage = selectedImage ? previewUrl : removeImage ? "" : imageUrl;
  const [imageUploadError, setImageUploadError] = useState<string | null>(null);

  const [isSavingRecipe, setIsSavingRecipe] = useState(false);
  const [createdProductId, setCreatedProductId] = useState<string | null>(null);
  const [isFinishingRecipeSetup, setIsFinishingRecipeSetup] = useState(false);
  const [activateAfterRecipe, setActivateAfterRecipe] = useState(false);
  const persistedRequiresRecipe: boolean | null = createdProductId
    ? true
    : (loadedProduct?.requiresRecipe ?? null);

  const [errors, setErrors] = useState<ReturnType<typeof validateProduct>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const toast = useToast();
  const addToast = useCallback((type: 'success' | 'error' | 'warning' | 'info', message: string) => toast[type](message), [toast]);

  useEffect(() => {
    const fetchCategories = async () => {
      try {
        const data = await categoriesApi.getCategories({ kind: "PRODUCT" });
        setCategories(data.filter((c) => !c.kind || c.kind === "PRODUCT"));
      } catch (err) {
        console.error(err);
        addToast("error", productFailure(err).message);
      }
    };
    fetchCategories();

    if (isEdit && id) {
      const fetchProductDetails = async () => {
        setIsFetching(true);
        try {
          const product = await productsApi.getProductById(id);
          setLoadedProduct(product);
          setExpectedUpdatedAt(product.updatedAt);
          setName(product.name);
          setSku(product.sku ?? "");
          setRequiresRecipe(product.requiresRecipe ?? null);
          setDescription(product.description || "");
          setPrice(product.price);
          setCostPrice(product.costPrice ?? 0);
          setUnit(isAllowedSaleUnit(product.unit) ? product.unit : "");
          setImageUrl(product.imageUrl || "");
          setSelectedImage(null);
          setPreviewUrl("");
          setRemoveImage(false);
          setImageUploadError(null);
          setCategoryId(product.category_id || product.categoryId || "");
          setIsActive(product.isActive === true);
          setNutritionFacts(product.nutrition_facts || product.nutritionFacts || "");
          setUsageInstructions(product.usage_instructions || product.usageInstructions || "");
          setStorageInstructions(product.storage_instructions || product.storageInstructions || "");
          setOrigin(product.origin || "");
          setCertifications(product.certifications || "");
          setExpiryInfo(product.expiry_info || product.expiryInfo || "");


        } catch (err) {
          const message = productFailure(err, "read").message;
          setApiError(message);
          addToast("error", message);
        } finally {
          setIsFetching(false);
        }
      };
      fetchProductDetails();
    }
  }, [id, isEdit, addToast]);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleImageChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    setImageUploadError(null);

    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      const message = "Vui lòng chọn ảnh JPG, PNG, WebP hoặc GIF.";
      setImageUploadError(message);
      addToast("error", message);
      return;
    }

    if (file.size === 0 || file.size > MAX_IMAGE_SIZE) {
      const message = "Ảnh phải có dung lượng lớn hơn 0 và không vượt quá 10 MB.";
      setImageUploadError(message);
      addToast("error", message);
      return;
    }

    setSelectedImage(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleRemoveDisplayedImage = () => {
    setImageUploadError(null);
    if (selectedImage) {
      setSelectedImage(null);
      setPreviewUrl("");
    } else if (imageUrl) {
      setRemoveImage(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.current || needsReload || (isEdit && !expectedUpdatedAt)) return;
    setApiError(null);
    const newErrors = validateProduct({ name, sku, description, price, unit, categoryId, requiresRecipe, isActive });
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      addToast("error", "Vui lòng kiểm tra các trường được đánh dấu.");
      return;
    }

    setErrors({});
    submitLock.current = true;
    setIsLoading(true);
    addToast("info", selectedImage ? "Đang lưu sản phẩm và hình ảnh..." : "Đang lưu sản phẩm...");

    const payload = {
      name: name.trim(),
      sku: sku.trim(),
      ...(requiresRecipe === null ? {} : { requiresRecipe }),
      description: description.trim(),
      price,
      unit,
      ...(removeImage && !selectedImage ? { imageUrl: null } : {}),
      category_id: categoryId || undefined,
      categoryId: categoryId || undefined,
      isActive,
      nutritionFacts: nutritionFacts.trim(),
      usageInstructions: usageInstructions.trim(),
      storageInstructions: storageInstructions.trim(),
      origin: origin.trim(),
      certifications: certifications.trim(),
      expiryInfo: expiryInfo.trim(),
    };

    let confirmed = false;
    try {
      const successMessage = isEdit ? "Cập nhật sản phẩm thành công." : "Tạo sản phẩm thành công.";

      if (isEdit && id) {
        const saved = await productsApi.updateProduct(id, { ...payload, expectedUpdatedAt: expectedUpdatedAt! }, selectedImage ?? undefined);
        setLoadedProduct(saved);
        setExpectedUpdatedAt(saved.updatedAt);
        if (saved.isActive && saved.canSell === false) addToast("warning", "Đã lưu cho phép bán, nhưng sản phẩm đang tạm ngưng: " + saleUnavailableMessage(saved));
      } else if (requiresRecipe === true) {
        const saved = await productsApi.createProduct({ ...payload, isActive: false }, selectedImage ?? undefined);
        setActivateAfterRecipe(isActive);
        setCreatedProductId(saved.id);
        setIsSaved(true);
        confirmed = true;
        addToast("info", "Đã lưu bản nháp pha chế. Hãy hoàn tất và lưu công thức hợp lệ bên dưới; sản phẩm chưa được bật bán.");
        return;
      } else {
        await productsApi.createProduct(payload, selectedImage ?? undefined);
      }

      confirmed = true;
      setIsSaved(true);
      addToast("success", successMessage);
      window.setTimeout(() => navigate("/admin/products"), 700);
    } catch (err: unknown) {
      const failure = productFailure(err);
      if (failure.kind === "stale") setNeedsReload(true);
      if (failure.kind === "sku") setErrors(previous => ({ ...previous, sku: failure.message }));
      const message = failure.message;
      setApiError(message);
      addToast("error", message);
    } finally {
      submitLock.current = confirmed;
      setIsLoading(false);
    }
  };

  const handleRecipeSaved = async (active: boolean) => {
    if (!active || !createdProductId || isFinishingRecipeSetup) return;
    setIsFinishingRecipeSetup(true);
    try {
      if (activateAfterRecipe) {
        const latest = await productsApi.getProductById(createdProductId);
        if (!latest.updatedAt) {
          const message = "Không nhận được phiên bản sản phẩm mới nhất. Tải lại sản phẩm trước khi bật bán.";
          setApiError(message);
          addToast("error", message);
          return;
        }
        const saved = await productsApi.updateProduct(createdProductId, { expectedUpdatedAt: latest.updatedAt, isActive: true });
        if (saved.canSell === false) {
          addToast("warning", "Đã bật quyền bán, nhưng sản phẩm đang tạm ngưng: " + saleUnavailableMessage(saved));
          navigate("/admin/products?group=PREPARED", { replace: true });
          return;
        }
      }
      addToast("success", activateAfterRecipe
        ? "Đã tạo sản phẩm pha chế, lưu công thức hợp lệ và bật bán."
        : "Đã tạo sản phẩm pha chế và lưu công thức hợp lệ.");
      navigate("/admin/products?group=PREPARED", { replace: true });
    } catch (err) {
      const message = productFailure(err).message;
      setApiError(message);
      addToast("error", message);
    } finally {
      setIsFinishingRecipeSetup(false);
    }
  };

  if (isFetching) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loading message="Đang tải dữ liệu sản phẩm..." />
      </div>
    );
  }

  const showRecipePendingNotice = isEdit && !!id && requiresRecipe === true && persistedRequiresRecipe !== true;
  const showRecipeManager = ((isEdit && !!id) || !!createdProductId) && requiresRecipe === true && persistedRequiresRecipe === true;
  const hasRecipePanel = showRecipePendingNotice || showRecipeManager;

  return (
    <div className={`product-workspace product-form ${hasRecipePanel ? "product-form--with-recipe" : "mx-auto"} w-full flex flex-col gap-6 pb-12`}>
      {/* Back link */}
      <div>
        <Link
          to="/admin/products"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 transition-colors font-medium"
        >
          <ArrowLeft size={16} />
          Quay lại danh sách sản phẩm
        </Link>
      </div>

      <div className={hasRecipePanel ? "product-form-split" : undefined}>
      <div className="min-w-0 bg-white border border-slate-200/80 rounded-xl shadow-sm overflow-hidden">
        {/* Card Header */}
        <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-800">
              {isEdit ? "Cập nhật sản phẩm" : "Thêm sản phẩm mới"}
            </h3>
            {!isEdit && (
              <p className="text-xs text-slate-400 mt-0.5">
                Điền thông tin để thêm sản phẩm vào hệ thống
              </p>
            )}
          </div>
          {isEdit && (
            <div className="text-right">
              <span className="text-[11px] text-slate-400 block">Giá vốn hiện tại</span>
              <span className="text-base font-black text-amber-800">
                {formatCurrency(costPrice)} / {unit || "ly"}
              </span>
            </div>
          )}
        </div>

        <div className="p-6 sm:p-8">
          {apiError && <Alert tone="danger" title="Chưa thể lưu sản phẩm">{apiError}</Alert>}
          {createdProductId && <Alert tone="info" title="Hoàn tất sản phẩm pha chế">
            Sản phẩm đã được lưu ở trạng thái ngưng bán. Tạo và lưu một công thức có ít nhất một nguyên liệu đang hoạt động, định lượng hợp lệ và sản lượng lớn hơn 0 để hoàn tất.
            {activateAfterRecipe ? " Sau khi công thức hợp lệ, sản phẩm sẽ được bật bán tự động." : " Sản phẩm sẽ tiếp tục ở trạng thái ngưng bán."}
            {isFinishingRecipeSetup && <span role="status"> Đang kiểm tra và hoàn tất sản phẩm…</span>}
          </Alert>}
          {(needsReload || (isEdit && !expectedUpdatedAt)) && (
            <Alert tone="warning" title="Cần tải lại dữ liệu">
              Công thức hoặc sản phẩm có thể đã thay đổi. Sao chép nội dung cần giữ trước khi tải lại.
              <Button type="button" variant="outline" onClick={() => setConfirmReload(true)}>Tải lại dữ liệu</Button>
            </Alert>
          )}
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <fieldset disabled={isLoading || isSaved || isSavingRecipe} className="space-y-5">
            <Input
              label="Tên sản phẩm"
              maxLength={255}
              required
              placeholder="Cà Phê Espresso Blend..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={errors.name}
            />

            <Input label="Mã SKU" value={sku} maxLength={100} onChange={e => setSku(e.target.value)} error={errors.sku} placeholder="Để trống để tự tạo mã" />
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                Mô tả chi tiết
              </label>
              <textarea
                rows={3}
                maxLength={1000}
                aria-label="Mô tả chi tiết"
                aria-invalid={!!errors.description}
                aria-describedby={errors.description ? "product-description-error" : undefined}
                placeholder="Hương vị thơm ngon, rang xay nguyên chất..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm transition-colors duration-200 outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 placeholder-slate-400 text-slate-900 resize-none"
              />
            </div>

            {errors.description && <p id="product-description-error" className="ds-field-error">{errors.description}</p>}
            <div className="grid sm:grid-cols-2 gap-4">
              <Input
                label="Giá bán (VND)"
                type="number"
                min="0"
                max="9999999999.99"
                step="0.01"
                placeholder="120000"
                value={Number.isNaN(price) ? "" : price}
                onChange={(e) => setPrice(e.target.value === "" ? NaN : Number(e.target.value))}
                error={errors.price}
              />
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Đơn vị bán
                </label>
                <select
                  aria-label="Đơn vị bán"
                  aria-invalid={!!errors.unit}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-slate-900 bg-white text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700"
                >
                  <option value="">Chọn đơn vị bán</option>
                  {ALLOWED_SALE_UNITS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                {errors.unit && <p className="mt-1 text-xs text-rose-600 font-medium">{errors.unit}</p>}
                {!unit && isEdit && (
                  <p className="mt-1 text-xs text-amber-700 font-medium">
                    Đơn vị cũ không còn được khuyến nghị. Vui lòng chọn đơn vị mới.
                  </p>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Danh mục
                </label>
                <select
                  aria-label="Danh mục sản phẩm"
                  aria-invalid={!!errors.categoryId}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-slate-900 bg-white text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700"
                >
                  <option value="">Chọn danh mục</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                {errors.categoryId && <p className="mt-1 text-xs text-rose-600 font-medium">{errors.categoryId}</p>}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  <span className="flex items-center gap-1.5">
                    <Image size={13} className="text-slate-400" />
                    Hình ảnh sản phẩm
                  </span>
                </label>
                <div className="rounded-xl border border-[var(--product-line)] bg-[var(--product-soft)] p-3 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="relative h-24 w-24 shrink-0">
                      <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-lg border border-[var(--product-line)] bg-[var(--product-panel)]">
                        {displayedImage ? (
                          <img key={displayedImage} src={displayedImage}
                            alt={selectedImage ? "Ảnh mới đang xem trước" : "Ảnh hiện tại của sản phẩm"}
                            className="h-full w-full object-contain"
                            onError={(e) => {
                              if (e.currentTarget.getAttribute("src") !== "/images/product-fallback.jpg") {
                                e.currentTarget.src = "/images/product-fallback.jpg";
                              }
                            }} />
                        ) : <Image size={28} className="text-[var(--product-muted)]" aria-hidden="true" />}
                      </div>
                      {(selectedImage || (!removeImage && imageUrl)) && (
                        <button type="button"
                          aria-label={selectedImage ? "Bỏ ảnh mới đã chọn" : "Xóa ảnh hiện tại"}
                          onClick={handleRemoveDisplayedImage}
                          className="absolute -right-2 -top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--product-panel)] bg-rose-700 text-white shadow-sm transition-colors hover:bg-rose-800">
                          <X size={16} strokeWidth={2.5} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--product-ink)]">{selectedImage ? "Ảnh mới · chưa lưu" : removeImage ? "Ảnh sẽ được xóa" : imageUrl ? "Ảnh hiện tại" : "Chưa có ảnh"}</p>
                      {selectedImage && <p className="break-all text-xs text-[var(--product-muted)]">{selectedImage.name}</p>}
                      <p className="mt-1 text-xs leading-relaxed text-[var(--product-muted)]">JPG, PNG, WebP hoặc GIF · tối đa 10 MB.</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--product-line)] bg-[var(--product-panel)] px-3 py-2 text-sm font-semibold text-[var(--product-ink)] hover:bg-[var(--product-soft)] focus-within:ring-2 focus-within:ring-[var(--product-green)]">
                      <UploadCloud size={16} aria-hidden="true" />
                      {selectedImage || (!removeImage && imageUrl) ? "Thay ảnh" : "Chọn ảnh"}
                      <input type="file" aria-label="Chọn hoặc thay ảnh sản phẩm" accept="image/jpeg,image/png,image/webp,image/gif" onChange={handleImageChange} className="sr-only" />
                    </label>
                    {removeImage && <Button type="button" size="sm" variant="outline" onClick={() => { setRemoveImage(false); setSelectedImage(null); setImageUploadError(null); }}><Undo2 size={14} className="mr-1.5" /> Hoàn tác xóa ảnh</Button>}
                  </div>
                  <p role="status" className="text-xs leading-relaxed text-[var(--product-muted)]">
                    {selectedImage ? "Nhấn × để bỏ ảnh mới. Ảnh mới chỉ được tải lên khi lưu sản phẩm." : removeImage ? "Ảnh hiện tại sẽ được gỡ và dọn dẹp sau khi cập nhật thành công. Bạn có thể chọn ảnh khác hoặc hoàn tác." : imageUrl ? "Nhấn × để xóa ảnh hiện tại. Thay đổi chỉ được lưu khi cập nhật sản phẩm." : "Chọn ảnh để xem trước; ảnh chỉ được tải lên khi lưu sản phẩm."}
                  </p>
                </div>
                {imageUploadError && (
                  <div className="mt-2 p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-lg flex items-center gap-2">
                    <Info size={14} className="flex-shrink-0" />
                    {imageUploadError}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label htmlFor="product-recipe-class" className="ds-label">Phân loại công thức</label>
              <select id="product-recipe-class" value={requiresRecipe === null ? 'unreviewed' : String(requiresRecipe)} onChange={e => setRequiresRecipe(e.target.value === 'unreviewed' ? null : e.target.value === 'true')} aria-invalid={!!errors.requiresRecipe} aria-describedby={errors.requiresRecipe ? "product-recipe-help" : undefined}>
                <option value="unreviewed" disabled={requiresRecipe !== null}>Chưa đánh giá</option>
                <option value="true">Cần công thức</option>
                <option value="false">Không cần công thức</option>
              </select>
              {errors.requiresRecipe && <p id="product-recipe-help" className="product-help">{errors.requiresRecipe}</p>}
              {isEdit && loadedProduct && loadedProduct.requiresRecipe !== null && requiresRecipe !== loadedProduct.requiresRecipe && (
                <div className="mt-2">
                  <Alert tone="warning" title="Thay đổi loại sản phẩm">
                    {requiresRecipe === false
                      ? "Chuyển từ sản phẩm pha chế sang sản phẩm đóng gói sẽ bị chặn nếu vẫn còn công thức đang kích hoạt hoặc đơn hàng chưa hoàn tất đang tham chiếu công thức."
                      : "Chuyển từ sản phẩm đóng gói sang sản phẩm pha chế sẽ bị chặn nếu kho thành phẩm còn tồn vật lý, tồn giữ chỗ, lô hàng còn tồn hoặc yêu cầu/đơn mua hàng mở."}
                  </Alert>
                </div>
              )}
            </div>
            {/* Active toggle */}
            <div className="flex items-center gap-3 p-4 bg-slate-50 rounded-xl border border-slate-100">
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  id="isActive"
                  checked={isActive}
                  disabled={requiresRecipe === null && !isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5.5 bg-slate-200 peer-focus:ring-2 peer-focus:ring-amber-700/20 rounded-full peer peer-checked:bg-amber-700 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4.5 after:w-4.5 after:transition-all" />
              </label>
              <label htmlFor="isActive" className="text-sm font-medium text-slate-700 cursor-pointer">
                Cho phép bán khi đủ điều kiện
              </label>
              <span className={`ml-auto text-xs font-semibold px-2 py-0.5 rounded-full ${isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                {isActive ? "Cho phép bán" : "Ngưng bán"}
              </span>
            </div>
            {requiresRecipe === true && persistedRequiresRecipe !== true && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {isEdit
                  ? "Sản phẩm pha chế chỉ được bật bán sau khi đã lưu phân loại và có công thức đang hoạt động. Nếu chưa có công thức, hãy tắt trạng thái Đang bán trước khi bấm Cập nhật sản phẩm."
                  : "Sản phẩm pha chế mới sẽ được lưu ở trạng thái ngưng bán trước để bạn tạo công thức hợp lệ rồi mới bật bán."}
              </p>
            )}
            {isActive && loadedProduct?.saleUnavailableReason && <Alert tone="warning" title="Sản phẩm chưa thể bán">{saleUnavailableMessage(loadedProduct)}. Hệ thống sẽ tự cho phép bán khi đủ điều kiện và ADMIN vẫn bật bán.</Alert>}

            {/* Additional details section */}
            <div className="pt-6 border-t border-slate-200/80 space-y-5">
              <h4 className="text-base font-bold text-slate-900 font-serif">
                Thông tin chi tiết sản phẩm (không bắt buộc)
              </h4>

              <div className="grid md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Thành phần dinh dưỡng (Nutrition Facts)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: Năng lượng: 120 kcal, Chất béo: 3.5g, Đường: 18g, Protein: 2.1g / lon 240ml..."
                    value={nutritionFacts}
                    onChange={(e) => setNutritionFacts(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Hướng dẫn sử dụng (Usage Instructions)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: Khuấy đều cùng đá tươi trước khi uống. Hoặc dùng nóng ở nhiệt độ 90-95°C..."
                    value={usageInstructions}
                    onChange={(e) => setUsageInstructions(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Hướng dẫn bảo quản (Storage Instructions)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: Nên dùng ngay sau khi pha chế. Bảo quản trong ngăn mát tủ lạnh 2-8°C không quá 4 giờ..."
                    value={storageInstructions}
                    onChange={(e) => setStorageInstructions(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Hạn sử dụng & Khuyên dùng (Expiry Info)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: Sử dụng trong ngày kể từ khi pha chế. Hoặc 12 tháng kể từ ngày sản xuất đối với hạt/lon..."
                    value={expiryInfo}
                    onChange={(e) => setExpiryInfo(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Nguồn gốc / Xuất xứ (Place of Origin)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: Đà Lạt, Lâm Đồng, Việt Nam (Nông trại Cầu Đất) hoặc Nhập khẩu Ý/Nhật Bản..."
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Tiêu chuẩn & Chứng nhận (Certifications)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="VD: ISO 22000:2018, HACCP, VietGAP, Halal Certified..."
                    value={certifications}
                    onChange={(e) => setCertifications(e.target.value)}
                    className="block w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-amber-700/20 focus:border-amber-700 text-slate-900 resize-none transition-colors"
                  />
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
              <Button type="button" variant="outline" disabled={isLoading || isSaved} onClick={() => navigate("/admin/products")}>Hủy</Button>
              <Button type="submit" isLoading={isLoading} disabled={isSavingRecipe || needsReload || (isEdit && !expectedUpdatedAt)} className="flex items-center gap-1.5">
                <Save size={15} /> {isEdit ? "Cập nhật sản phẩm" : "Lưu sản phẩm"}
              </Button>
            </div>
            </fieldset>
          </form>
        </div>
      </div>

      {showRecipePendingNotice && (
        <section className="recipe-manager min-w-0" aria-label={`Công thức — ${name}`}>
          <Alert tone="warning" title="Cần lưu sản phẩm trước khi tạo công thức">
            Hãy tắt trạng thái Đang bán (nếu chưa có công thức) và bấm Lưu sản phẩm trước, sau đó tạo công thức rồi bật bán lại.
          </Alert>
        </section>
      )}

      {showRecipeManager && (
        <RecipeManager
          key={createdProductId ?? id}
          productId={createdProductId ?? id!}
          productName={name}
          requiresRecipe={persistedRequiresRecipe}
          layout="stacked"
          disabled={isLoading || (isSaved && !createdProductId)}
          onBusyChange={setIsSavingRecipe}
          onChanged={isEdit ? () => setNeedsReload(true) : undefined}
          onRecipeSaved={createdProductId ? handleRecipeSaved : undefined}
        />
      )}
      </div>

      <ConfirmDialog isOpen={confirmReload} onClose={() => setConfirmReload(false)} onConfirm={() => window.location.reload()} title="Tải lại sản phẩm?" message="Nội dung chưa lưu sẽ bị thay thế bằng dữ liệu mới nhất. Hãy sao chép nội dung cần giữ trước khi tiếp tục." confirmText="Tải lại" />

    </div>
  );
};
