import { schedulePageLoad } from "../../utils/schedulePageLoad";
import React, { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { productsApi } from "../../api/products.api";
import { categoriesApi } from "../../api/categories.api";
import { ingredientsApi } from "../../api/ingredients.api";
import { recipesApi } from "../../api/recipes.api";
import type { Ingredient } from "../../types/ingredient.types";
import type { Recipe } from "../../types/recipe.types";
import { RecipeManager } from "../../features/recipes/RecipeManager";
import { Modal } from "../../components/common/Modal";
import { useToast } from "../../contexts/ToastContext";
import { Alert } from "../../components/common/Alert";
import { productFailure } from "../../features/products/productFeedback";
import "../../features/products/products.css";
import type { Product } from "../../types/product.types";
import type { Category } from "../../types/category.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { DataTable } from "../../components/admin/DataTable";
import { useAuth } from "../../contexts/AuthContext";
import { Plus, Edit2, Trash2, Coffee, RefreshCw, Pause } from "lucide-react";

type AdminProductView = "products" | "recipes";

type PreparedStock = { servings: number; shortages: string[] };

// A theoretical per-product estimate, not a separate inventory balance.
// Aggregate repeated required ingredients before comparing usable stock.
function reviewPreparedStock(recipe: Recipe, ingredients: Map<string, Ingredient>): PreparedStock | null {
  if (!Number.isFinite(recipe.yieldQuantity) || recipe.yieldQuantity <= 0) return null;
  const required = recipe.ingredients.filter(row => !row.isOptional);
  if (!required.length) return null;
  const needed = new Map<string, number>();
  for (const row of required) {
    const quantity = Number(row.quantityBase);
    if (!Number.isFinite(quantity) || quantity <= 0) return null;
    needed.set(row.ingredientId, (needed.get(row.ingredientId) ?? 0) + quantity / recipe.yieldQuantity);
  }
  let servings = Infinity;
  const shortages: string[] = [];
  for (const [id, quantity] of needed) {
    const ingredient = ingredients.get(id);
    if (!ingredient?.isActive || !Number.isFinite(ingredient.availableQuantity)) return null;
    const available = Math.max(0, ingredient.availableQuantity);
    servings = Math.min(servings, Math.floor(available / quantity));
    if (available < quantity || available < ingredient.minThreshold) shortages.push(ingredient.name);
  }
  return Number.isFinite(servings) ? { servings, shortages } : null;
}

export const AdminProductsPage: React.FC<{ view?: AdminProductView }> = ({ view = "products" }) => (
  <LegacyAdminProductsPage view={view} />
);

const LegacyAdminProductsPage: React.FC<{ view: AdminProductView }> = ({ view }) => {
  const navigate = useNavigate();
  const isRecipeView = view === "recipes";
  const { isStaff } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recipeProduct, setRecipeProduct] = useState<Product | null>(null);
  const [recipeBusy, setRecipeBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE" | "PENDING_DELETE">("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
  const [productGroup, setProductGroup] = useState<"PACKAGED" | "PREPARED">(isRecipeView ? "PREPARED" : "PACKAGED");
  const [preparedStock, setPreparedStock] = useState<Record<string, PreparedStock | null>>({});
  const [preparedLoading, setPreparedLoading] = useState(false);
  const [preparedRefreshKey, setPreparedRefreshKey] = useState(0);
  const showPreparedStock = isRecipeView || productGroup === "PREPARED";
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deletionReasons, setDeletionReasons] = useState<string[] | null>(null);
  const [deletionCheckError, setDeletionCheckError] = useState<string | null>(null);
  const [isCheckingDeletion, setIsCheckingDeletion] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const [conflictProduct, setConflictProduct] = useState<Product | null>(null);
  const [isDeactivating, setIsDeactivating] = useState(false);

  const toast = useToast();
  const mutationLock = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => toast[type](message);

  const fetchData = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [productsData, categoriesData] = await Promise.all([
        productsApi.getProducts({ includeInactive: true }),
        categoriesApi.getCategories().catch(() => [] as Category[])
      ]);
      setProducts(productsData);
      setStale(false);
      setCategories(categoriesData);
    } catch (err) {
      setError(productFailure(err, "read").message);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    return schedulePageLoad(fetchData);
  }, []);

  useEffect(() => {
    if (!showPreparedStock) return;
    let cancelled = false;
    const loadPrepared = async () => {
      setPreparedLoading(true);
      setPreparedStock({});
      const rows = products.filter(product => product.requiresRecipe === true);
      try {
        if (!rows.length) return;
        const ingredients = new Map((await ingredientsApi.getIngredients()).map(row => [row.id, row]));
        const evidence: Record<string, PreparedStock | null> = {};
        let cursor = 0;
        await Promise.all(Array.from({ length: Math.min(4, rows.length) }, async () => {
          while (!cancelled && cursor < rows.length) {
            const product = rows[cursor++];
            try {
              const versions = await recipesApi.getRecipesByProduct(product.id);
              const active = versions.find(recipe => recipe.isActive);
              evidence[product.id] = active ? reviewPreparedStock(active, ingredients) : null;
            } catch { evidence[product.id] = null; }
          }
        }));
        if (!cancelled) setPreparedStock(evidence);
      } catch {
        // Do not infer zero stock or an unavailable recipe from a read failure.
        if (!cancelled) setPreparedStock({});
      } finally {
        if (!cancelled) setPreparedLoading(false);
      }
    };
    const cancelScheduled = schedulePageLoad(loadPrepared);
    return () => { cancelled = true; cancelScheduled(); };
  }, [showPreparedStock, products, preparedRefreshKey]);

  const checkDeletion = async (product: Product) => {
    if (mutationLock.current || stale) return;
    mutationLock.current = true;
    setDeleteTarget(product);
    setDeletionReasons(null);
    setDeletionCheckError(null);
    setIsCheckingDeletion(true);
    try {
      setDeletionReasons(await productsApi.getDeletionReasons(product.id));
    } catch (err) {
      setDeletionCheckError(productFailure(err, "read").message);
    } finally {
      mutationLock.current = false;
      setIsCheckingDeletion(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deletionReasons?.length !== 0 || deletionCheckError || mutationLock.current || stale) return;
    mutationLock.current = true;
    setIsDeleting(true);
    try {
      if (deleteTarget.pendingDeleteUntil) await productsApi.purgeProduct(deleteTarget.id);
      else await productsApi.deleteProduct(deleteTarget.id);
      setProducts((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      showToast("Đã xóa vĩnh viễn sản phẩm.", "success");
      setDeleteTarget(null);
    } catch (err: unknown) {
      setDeletionReasons(null);
      setDeletionCheckError(productFailure(err, "delete").message);
    } finally {
      mutationLock.current = false;
      setIsDeleting(false);
    }
  };

  const handleDeactivate = async () => {
    if (!conflictProduct || mutationLock.current || stale) return;
    if (!conflictProduct.updatedAt) { setStale(true); setError('Thiếu phiên bản sản phẩm. Tải lại trước khi ngưng bán.'); return; }
    mutationLock.current = true;
    setIsDeactivating(true);
    try {
      const updated = await productsApi.updateProduct(conflictProduct.id, { expectedUpdatedAt: conflictProduct.updatedAt, isActive: false });
      setProducts(previous => previous.map(product => product.id === updated.id ? updated : product));
      showToast('Đã ngưng bán sản phẩm. Dữ liệu lịch sử được giữ nguyên.', 'success');
      setConflictProduct(null);
    } catch (err) {
      const failure = productFailure(err);
      if (failure.kind === 'stale') setStale(true);
      setError(failure.message);
      showToast(failure.message, 'error');
    } finally {
      mutationLock.current = false;
      setIsDeactivating(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreId || mutationLock.current || stale) return;
    mutationLock.current = true;
    setBusyId(restoreId);
    try {
      const restored = await productsApi.restoreProduct(restoreId);
      setProducts(previous => previous.map(product => product.id === restored.id ? restored : product));
      showToast("Khôi phục sản phẩm thành công.", "success");
    } catch (err: unknown) {
      const failure = productFailure(err);
      if (failure.kind === "stale") setStale(true);
      setError(failure.message);
      showToast(failure.message, "error");
    } finally {
      mutationLock.current = false;
      setBusyId(null);
    }
  };

  const handleImageError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    e.currentTarget.onerror = null;
    e.currentTarget.src =
      "/images/product-fallback.jpg";
  };

  const packagedProducts = products.filter(p => p.requiresRecipe === false);
  const preparedProducts = products.filter(p => p.requiresRecipe === true);
  const unclassifiedProducts = products.filter(p => p.requiresRecipe !== true && p.requiresRecipe !== false);
  // Preserve unclassified products in the ADMIN list without marking them as finished stock.
  const visibleProducts = isRecipeView || productGroup === "PREPARED"
    ? preparedProducts
    : [...packagedProducts, ...unclassifiedProducts];
  const activeProducts = visibleProducts.filter(p => p.isActive !== false && !p.pendingDeleteUntil);
  const inactiveProducts = visibleProducts.filter(p => p.isActive === false && !p.pendingDeleteUntil);
  const pendingDeleteProducts = visibleProducts.filter(p => !!p.pendingDeleteUntil);

  const statusPriority = (product: Product): number =>
    product.pendingDeleteUntil ? 2 : product.isActive === false ? 1 : 0;

  const filteredProducts = visibleProducts.filter((p) => {
    if (statusFilter === "ACTIVE" && (p.isActive === false || !!p.pendingDeleteUntil)) return false;
    if (statusFilter === "INACTIVE" && (p.isActive !== false || !!p.pendingDeleteUntil)) return false;
    if (statusFilter === "PENDING_DELETE" && !p.pendingDeleteUntil) return false;
    if (categoryFilter !== "ALL" && p.categoryId !== categoryFilter && p.category_id !== categoryFilter) return false;
    if (search.trim() && !`${p.name} ${p.sku ?? ""}`.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"))) return false;
    return true;
  }).sort((a, b) => statusPriority(a) - statusPriority(b));

  if (isLoading) {
    return (
      <div className="product-workspace flex items-center justify-center py-24" role="status">
        <Loading message="Đang tải danh sách sản phẩm..." />
      </div>
    );
  }

  const columns = [
    {
      header: "Ảnh",
      render: (product: Product) => {
        const img =
          product.imageUrl ||
          "/images/product-fallback.jpg";
        return (
          <img
            src={img}
            alt={product.name}
            onError={handleImageError}
            className="w-12 h-12 rounded-xl object-cover border border-slate-100 bg-slate-50"
          />
        );
      },
    },
    {
      header: "Tên sản phẩm",
      render: (product: Product) => (
        <div>
          <p className="font-semibold text-slate-800">{product.name}</p>
          <p className="product-help">{product.sku || "Chưa có mã SKU"}</p>
          {product.description && (
            <p className="text-xs text-slate-400 truncate max-w-[180px] mt-0.5">
              {product.description}
            </p>
          )}
        </div>
      ),
    },
    {
      header: "Danh mục",
      render: (product: Product) => (
        <span className="product-category inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium">
          {product.category?.name || "Khác"}
        </span>
      ),
    },
    {
      header: "Giá bán",
      render: (product: Product) => (
        <span className="font-bold text-amber-800">{formatCurrency(product.price)}</span>
      ),
    },
    {
      header: "Đơn vị",
      render: (product: Product) => (
        <span className="text-slate-500 text-xs">{product.unit || "hộp"}</span>
      ),
    },
    {
      header: "Công thức",
      render: (product: Product) => <span className="product-classification" data-review={product.requiresRecipe === null || product.requiresRecipe === undefined ? 'pending' : 'reviewed'}>{product.requiresRecipe === true ? 'Cần công thức' : product.requiresRecipe === false ? 'Không cần công thức' : 'Chưa đánh giá'}</span>,
    },
    ...(showPreparedStock ? [{
      header: "Ước tính pha được",
      render: (product: Product) => {
        const evidence = preparedStock[product.id];
        if (preparedLoading) return <span className="text-xs text-[var(--admin-muted)]">Đang kiểm tra...</span>;
        if (!evidence) return <span className="text-xs text-[var(--admin-muted)]">Chưa đủ dữ liệu công thức hoặc tồn nguyên liệu</span>;
        return <div className="flex flex-col gap-1 min-w-[110px] max-w-[200px]">
          <strong className={evidence.servings === 0 ? "text-rose-600" : "text-[var(--admin-ink)]"}>{evidence.servings.toLocaleString("vi-VN")} {product.unit || "phần"}</strong>
          {evidence.shortages.length > 0 && <span className="text-xs text-[var(--admin-muted)]">Cần bổ sung: {evidence.shortages.join(", ")}</span>}
        </div>;
      },
    }] : []),
    {
      header: "Trạng thái",
      render: (product: Product) => {
        if (product.pendingDeleteUntil) {
          const daysLeft = Math.ceil((new Date(product.pendingDeleteUntil).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
          return (
            <div className="flex flex-col gap-1">
              <span className="inline-flex w-fit items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 border border-rose-100 text-rose-700">
                Chờ xoá
              </span>
              <span className="text-[10px] text-slate-500">
                {daysLeft > 0 ? `Còn ${daysLeft} ngày` : 'Đã hết thời hạn chờ'}
              </span>
            </div>
          );
        }
        return product.isActive !== false ? (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 border border-emerald-100 text-emerald-700">
            ● Đang bán
          </span>
        ) : (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 border border-slate-200 text-slate-500">
            ○ Ngưng bán
          </span>
        );
      },
    },
    {
      header: "Hành động",
      className: "text-right",
      render: (product: Product) => {
        const recipeLink = <Button size="sm" variant="outline" onClick={() => setRecipeProduct(product)}>Công thức</Button>;
        if (isStaff || isRecipeView) return recipeLink;
        if (product.pendingDeleteUntil) {
          return (
            <div className="flex items-center justify-end gap-1.5">
              {recipeLink}
              <button
                onClick={() => setRestoreId(product.id)}
                disabled={!!busyId || stale}
                className="p-2 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                title="Khôi phục"
              >
                <RefreshCw size={15} />
              </button>
              <button
                onClick={() => void checkDeletion(product)}
                className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                title="Kiểm tra điều kiện xóa vĩnh viễn"
                aria-label={`Kiểm tra điều kiện xóa ${product.name}`}
                disabled={stale || isDeleting || isCheckingDeletion}
              >
                <Trash2 size={15} />
              </button>
            </div>
          );
        }
        return (
          <div className="flex items-center justify-end gap-1.5">
              {recipeLink}
            <button
              onClick={() => navigate(`/admin/products/${product.id}/edit`)}
              className="p-2 text-slate-400 hover:text-amber-800 hover:bg-amber-50 rounded-lg transition-all"
              title="Chỉnh sửa"
            >
              <Edit2 size={15} />
            </button>
            {product.isActive && <button onClick={() => setConflictProduct(product)} title="Ngưng bán" aria-label={`Ngưng bán ${product.name}`} disabled={stale || isDeactivating} className="p-2 text-slate-500"><Pause size={15} /></button>}
            <button
              disabled={stale || isDeleting || isCheckingDeletion}
              onClick={() => void checkDeletion(product)}
              className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
              title="Kiểm tra điều kiện xóa vĩnh viễn"
              aria-label={`Kiểm tra điều kiện xóa ${product.name}`}
            >
              <Trash2 size={15} />
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <>
    <div className="product-workspace flex flex-col gap-6">
      <div className="product-heading">
        <div><p className="product-eyebrow">COFFEE INV / Danh mục kinh doanh</p><h1>{isRecipeView ? "Thực đơn pha chế" : "Quản lý sản phẩm"}</h1><p>{isRecipeView ? "Các món cần công thức và định lượng. Chọn Công thức để xem hoặc quản lý phiên bản." : "Thông tin rõ ràng. Hương vị nhất quán."}</p></div>
        <Button variant="outline" onClick={fetchData} disabled={isDeleting || isDeactivating || isCheckingDeletion || !!busyId}><RefreshCw size={16} /> Tải lại</Button>
      </div>
      {!isRecipeView && (
        <div role="tablist" aria-label="Loại sản phẩm" className="flex flex-wrap gap-2 border-b border-[var(--admin-line)] pb-3">
          {([
            { key: "PACKAGED", label: "Sản phẩm đóng gói", count: packagedProducts.length },
            { key: "PREPARED", label: "Sản phẩm pha chế", count: preparedProducts.length },
          ] as const).map(group => (
            <button
              key={group.key}
              type="button"
              role="tab"
              aria-selected={productGroup === group.key}
              onClick={() => {
                setProductGroup(group.key);
                setStatusFilter("ALL");
                setCategoryFilter("ALL");
                setSearch("");
              }}
              className={productGroup === group.key
                ? "rounded-md bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)]"
                : "rounded-md px-4 py-2.5 text-sm font-semibold text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]"}
            >
              {group.label} ({group.count})
            </button>
          ))}
        </div>
      )}
      {/* Page action bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Coffee size={16} className="text-amber-800" />
          <span className="text-sm font-semibold text-slate-600">
            {isRecipeView
                ? String(visibleProducts.length) + " món cần công thức"
                : productGroup === "PACKAGED"
                  ? packagedProducts.length + " sản phẩm đóng gói · " + unclassifiedProducts.length + " chưa phân loại"
                  : preparedProducts.length + " sản phẩm pha chế"}
          </span>
        </div>
        {!isStaff && !isRecipeView && (
          <Link to="/admin/products/create">
            <Button className="flex items-center gap-1.5 w-full sm:w-auto">
              <Plus size={16} /> Thêm sản phẩm
            </Button>
          </Link>
        )}
      </div>

      {error && <Alert tone="danger" title="Không thể hoàn tất yêu cầu">{error}</Alert>}
      {showPreparedStock && <p className="border-l-2 border-[var(--admin-primary)] px-3 py-2 text-xs leading-relaxed text-[var(--admin-muted)]">
        Số phần pha được là ước tính theo công thức đang áp dụng và tồn nguyên liệu khả dụng của từng món. Các món có thể dùng chung nguyên liệu nên không cộng các số này thành tổng tồn kho. <Link to="/admin/inventory" className="font-semibold underline">Xem kho hàng.</Link>
      </p>}
      {stale && <Alert tone="warning">Cần tải lại danh sách trước khi tiếp tục thay đổi sản phẩm.</Alert>}

      {!isRecipeView && productGroup === "PACKAGED" && unclassifiedProducts.length > 0 && (
        <p role="status" className="border-l-2 border-[var(--admin-accent)] px-3 py-2 text-xs leading-relaxed text-[var(--admin-muted)]">
          Có {unclassifiedProducts.length} sản phẩm chưa xác định loại. Chúng được hiển thị tạm ở đây để phân loại, chưa được tính là hàng đóng gói hoặc tồn kho thành phẩm.
        </p>
      )}
      {/* Filters & Tabs */}
      {!isLoading && (
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center gap-4">
            <div className="flex overflow-x-auto space-x-1 bg-slate-100 p-1 rounded-xl scrollbar-hide">
              {(["ALL", "ACTIVE", "INACTIVE", "PENDING_DELETE"] as const).map((status) => (
                <button
                  key={status}
                  aria-pressed={statusFilter === status}
                  onClick={() => setStatusFilter(status)}
                  className={`px-4 py-2 text-sm font-medium rounded-lg transition-all whitespace-nowrap flex-shrink-0 ${
                    statusFilter === status
                      ? "bg-white text-amber-800 shadow-sm"
                      : "text-slate-500 hover:text-slate-700 hover:bg-slate-200/50"
                  }`}
                >
                  {status === "ALL" && `Tất cả (${visibleProducts.length})`}
                  {status === "ACTIVE" && `Đang bán (${activeProducts.length})`}
                  {status === "INACTIVE" && `Ngưng bán (${inactiveProducts.length})`}
                  {status === "PENDING_DELETE" && `Chờ xoá (${pendingDeleteProducts.length})`}
                </button>
              ))}
            </div>
            <div className="lg:ml-auto w-full lg:w-64 flex-shrink-0">
              <select
                aria-label="Lọc theo danh mục"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-800/20 focus:border-amber-800"
              >
                <option value="ALL">Tất cả danh mục</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {error && visibleProducts.length === 0 ? null : visibleProducts.length === 0 ? (
        <EmptyState
          title={isRecipeView ? "Chưa có món cần công thức" : "Chưa có sản phẩm"}
          description={isRecipeView ? "Chưa có sản phẩm nào được phân loại cần công thức. Hãy kiểm tra phân loại trong Quản lý sản phẩm." : "Hệ thống chưa có sản phẩm nào. Nhấn Thêm sản phẩm để bắt đầu."}
          actionText={isRecipeView ? "Đến Quản lý sản phẩm" : isStaff ? undefined : "Thêm sản phẩm đầu tiên"}
          actionPath={isRecipeView ? "/admin/products" : "/admin/products/create"}
        />
      ) : (
        <DataTable
          key={isRecipeView ? "recipes" : productGroup}
          columns={columns}
          data={filteredProducts}
          caption={isRecipeView || productGroup === "PREPARED"
            ? "Sản phẩm pha chế · định lượng và công thức"
            : "Sản phẩm đóng gói và chưa phân loại · danh sách sản phẩm"}
          searchPlaceholder="Tìm tên hoặc SKU..."
          searchValue={search}
          onSearchChange={setSearch}
        />
      )}

      <Modal isOpen={!!recipeProduct} onClose={() => { if (!recipeBusy) setRecipeProduct(null); }} title={`Công thức · ${recipeProduct?.name ?? ''}`} size="xl">
        {recipeProduct && <RecipeManager key={recipeProduct.id} productId={recipeProduct.id} productName={recipeProduct.name} onBusyChange={setRecipeBusy} onChanged={() => { setStale(true); setPreparedRefreshKey(value => value + 1); }} />}
      </Modal>
      <ConfirmDialog isOpen={!!restoreId} onClose={() => { if (!mutationLock.current) setRestoreId(null); }} onConfirm={handleRestore} title="Khôi phục sản phẩm?" message="Sản phẩm sẽ được bật bán nếu phân loại và công thức đáp ứng kiểm tra của máy chủ." confirmText="Khôi phục" isLoading={!!busyId} />
      <Modal isOpen={!!deleteTarget} onClose={() => { if (!mutationLock.current) setDeleteTarget(null); }} title="Kiểm tra xóa vĩnh viễn" size="md">
        {deleteTarget && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-soft)] p-3">
              <p className="font-semibold text-[var(--admin-ink)]">{deleteTarget.name}</p>
              <p className="text-xs text-[var(--admin-muted)]">{deleteTarget.sku}</p>
            </div>
            {isCheckingDeletion ? <p role="status" className="text-sm text-[var(--admin-muted)]">Đang kiểm tra dữ liệu liên quan...</p> :
              deletionCheckError ? <Alert tone="danger" title="Chưa thể xác nhận điều kiện xóa">{deletionCheckError}</Alert> :
              deletionReasons?.length ? (
                <Alert tone="warning" title="Không đủ điều kiện xóa vĩnh viễn">
                  <ul className="list-disc space-y-1 pl-5">{deletionReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
                  <p className="mt-2">{deleteTarget.isActive ? "Có thể ngưng bán để giữ lại dữ liệu lịch sử." : "Sản phẩm đã ngưng bán. Dữ liệu lịch sử được giữ nguyên."}</p>
                </Alert>
              ) : deletionReasons?.length === 0 ? (
                <Alert tone="warning" title="Đủ điều kiện xóa vĩnh viễn">
                  Không tìm thấy dữ liệu chặn xóa tại thời điểm kiểm tra. Khi xác nhận, máy chủ sẽ kiểm tra lại trước khi xóa sản phẩm và xử lý dọn ảnh Cloudinary. Thao tác không thể hoàn tác.
                </Alert>
              ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={isDeleting || isCheckingDeletion} onClick={() => setDeleteTarget(null)}>{deletionReasons?.length ? "Đóng" : "Hủy"}</Button>
              {deletionCheckError && <Button type="button" variant="outline" onClick={() => void checkDeletion(deleteTarget)}>Kiểm tra lại</Button>}
              {!!deletionReasons?.length && deleteTarget.isActive && <Button type="button" onClick={() => { setConflictProduct(deleteTarget); setDeleteTarget(null); }}>Ngưng bán</Button>}
              {deletionReasons?.length === 0 && !deletionCheckError && <Button type="button" variant="danger" isLoading={isDeleting} disabled={isCheckingDeletion || stale} onClick={handleDelete}>Xóa vĩnh viễn</Button>}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!conflictProduct}
        onClose={() => { if (!mutationLock.current) setConflictProduct(null); }}
        onConfirm={handleDeactivate}
        title="Ngưng bán sản phẩm"
        message={`Ngưng bán "${conflictProduct?.name}"? Sản phẩm sẽ không nhận đơn mới. Đơn hàng đã xác nhận, giá lịch sử và dữ liệu kho được giữ nguyên.`}
        confirmText="Ngưng bán"
        cancelText="Đóng"
        type="warning"
        isLoading={isDeactivating}
      />
    </div>

    </>
  );
};
