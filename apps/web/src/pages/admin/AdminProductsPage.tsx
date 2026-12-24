import { schedulePageLoad } from "../../utils/schedulePageLoad";
import React, { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { productsApi } from "../../api/products.api";
import { categoriesApi } from "../../api/categories.api";
import { RecipeManager } from "../../features/recipes/RecipeManager";
import { Modal } from "../../components/common/Modal";
import { useToast } from "../../contexts/ToastContext";
import { Alert } from "../../components/common/Alert";
import { productFailure } from "../../features/products/productFeedback";
import "../../features/products/products.css";
import type { Product } from "../../types/product.types";
import { isProductOutOfStock, saleUnavailableMessage } from "../../utils/productStock";
import type { Category } from "../../types/category.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { DataTable } from "../../components/admin/DataTable";
import { useAuth } from "../../contexts/AuthContext";
import { Plus, Edit2, Trash2, RefreshCw, Pause, ChevronRight, ChevronDown } from "lucide-react";
import { recipesApi } from "../../api/recipes.api";
import type { Recipe, RecipeIngredientItem } from "../../types/recipe.types";

type RecipeDetail = Recipe | "loading" | "empty" | "denied" | "error";
type PendingRecipes = Map<string, Promise<void>>;

function RecipeIngredients({ productId, pending, availability }: {
  productId: string;
  pending: PendingRecipes;
  availability: Product["ingredientAvailability"];
}) {
  const [detail, setDetail] = useState<RecipeDetail>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const recipe = await recipesApi.getActiveRecipe(productId);
        if (current) setDetail(recipe.productId === productId && recipe.isActive ? recipe : "error");
      } catch (error) {
        if (!current) return;
        // The client rejects successful null responses as well as malformed recipes.
        if (error instanceof Error && error.message === "Recipe response not confirmed") {
          const versions = await recipesApi.getRecipesByProduct(productId);
          if (current) setDetail(versions.every(v => v.productId === productId && v.isActive === false) ? "empty" : "error");
          return;
        }
        throw error;
      }
    }

    // Wait for a previous mount's request without reusing its possibly stale result.
    const request = Promise.resolve(pending.get(productId))
      .then(() => current ? load() : undefined)
      .catch((error) => {
        const status = error?.response?.status;
        if (current) setDetail(status === 401 || status === 403 ? "denied" : "error");
      })
      .finally(() => {
        if (pending.get(productId) === request) pending.delete(productId);
      });
    pending.set(productId, request);
    return () => { current = false; };
  }, [productId, pending, attempt]);

  const statuses = typeof detail === "object" && availability && availability.recipeId === detail.id
    ? new Map(availability.items.map(item => [item.ingredientId, item.status] as const))
    : null;

  return (
      <section className="product-ingredients space-y-2.5 py-2" aria-live="polite">
        <strong className="block text-sm font-semibold text-[var(--admin-ink)]">Nguyên liệu trong công thức</strong>
        {detail === "loading" && <p className="text-xs text-[var(--admin-muted)]">Đang tải công thức…</p>}
        {detail === "empty" && <p className="text-xs text-[var(--admin-muted)]">Chưa có công thức đang áp dụng.</p>}
        {(detail === "error" || detail === "denied") && (
            <p className="text-xs text-[var(--admin-muted)]">
              {detail === "denied" ? "Không có quyền truy cập." : "Không thể tải công thức."}{" "}
              <button type="button" className="underline" onClick={() => {
                setDetail("loading");
                setAttempt(value => value + 1);
              }}>Thử lại</button>
            </p>
      )}
            {typeof detail === "object" && (
        <>
                    <p className="text-xs text-[var(--admin-muted)]">Sản lượng công thức: {detail.yieldQuantity}. Tình trạng tính cho 1 sản phẩm.</p>
                    {!detail.ingredients.length ? <p className="text-xs text-[var(--admin-muted)]">Công thức không có nguyên liệu.</p> : (
                      <ul className="mt-2 max-w-xl divide-y divide-[var(--admin-line)] rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)]">
                        {detail.ingredients.map((item: RecipeIngredientItem) => {
                          const status = statuses?.get(item.ingredientId) ?? "UNKNOWN";
                          return (
                                <li key={item.id ?? item.ingredientId} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-3 px-4 py-2.5 text-sm">
                                  <span className="font-medium text-[var(--admin-ink)]">{item.ingredientName || item.ingredientSku || item.ingredientId}</span>
                                  <span className="text-right font-semibold tabular-nums text-[var(--admin-ink)]">{item.quantity}</span>
                                  <span className="min-w-[3rem] text-xs text-[var(--admin-muted)]">{item.unit}</span>
                                  <span
                                    data-status={status}
                                    className={
                                      status === "SUFFICIENT"
                                        ? "inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300"
                                        : status === "INSUFFICIENT"
                                          ? "inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/15 px-2.5 py-0.5 text-xs font-medium text-rose-300"
                                          : "inline-flex items-center rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-xs font-medium text-[var(--admin-muted)]"
                                    }
                                  >
                                    {status === "SUFFICIENT" ? "Đủ để pha chế" : status === "INSUFFICIENT" ? "Thiếu nguyên liệu" : "Chưa xác định"}
                                  </span>
                                </li>
                                );
              })}
                              </ul>
          )}
                            </>
                          )
                        }
    </section>
                    );
}

                    type AdminProductView = "products" | "recipes";

                    export const AdminProductsPage: React.FC<{ view ?: AdminProductView}> = ({view = "products"}) => (
                      <LegacyAdminProductsPage view={view} />
                      );

                      const saleStates = ["AVAILABLE", "TEMPORARILY_UNAVAILABLE", "INACTIVE", "PENDING_DELETE"] as const;
                      type SaleState = typeof saleStates[number];

const saleState = (product: Product): SaleState => {
  if (product.saleStatus && saleStates.includes(product.saleStatus)) return product.saleStatus;
                      if (product.pendingDeleteUntil) return "PENDING_DELETE";
                      if (product.deletedAt || product.isActive === false || product.is_active === false) return "INACTIVE";
                      return isProductOutOfStock(product) ? "TEMPORARILY_UNAVAILABLE" : "AVAILABLE";
};

                      const LegacyAdminProductsPage: React.FC<{ view: AdminProductView }> = ({view}) => {
  const navigate = useNavigate();
                      const isRecipeView = view === "recipes";
                      const {isStaff} = useAuth();
                      const [products, setProducts] = useState<Product[]>([]);
                      const [categoryError, setCategoryError] = useState(false);
                      const [categories, setCategories] = useState<Category[]>([]);
                      const [recipeProduct, setRecipeProduct] = useState<Product | null>(null);
                      const [recipeBusy, setRecipeBusy] = useState(false);
                      const recipeChanged = useRef(false);
  const [expanded, setExpanded] = useState(() => new Set<string>());
                        const [pendingRecipes] = useState<PendingRecipes>(() => new Map());
                          const [search, setSearch] = useState("");
                          const [statusFilter, setStatusFilter] = useState<"ALL" | SaleState>("ALL");
                          const [categoryFilter, setCategoryFilter] = useState<string>("ALL");
                            const [productGroup, setProductGroup] = useState<"PACKAGED" | "PREPARED">(() =>
                            isRecipeView || new URLSearchParams(window.location.search).get("group") === "PREPARED" ? "PREPARED" : "PACKAGED");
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
                            productsApi.getProducts({includeInactive: true }),
                            categoriesApi.getCategories({kind: "PRODUCT" }).catch(() => null)
                            ]);
                            setProducts(productsData);
                            setStale(false);
                            setCategoryError(categoriesData === null);
      if (categoriesData !== null) setCategories(categoriesData.filter((c) => !c.kind || c.kind === "PRODUCT"));
    } catch (err) {
                              setError(productFailure(err, "read").message);
    } finally {
                              setIsLoading(false);
    }
  };

  useEffect(() => {
    return schedulePageLoad(fetchData);
  }, []);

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
                            if (!conflictProduct.updatedAt) {setStale(true); setError('Thiếu phiên bản sản phẩm. Tải lại trước khi ngưng bán.'); return; }
                            mutationLock.current = true;
                            setIsDeactivating(true);
                            try {
      const updated = await productsApi.updateProduct(conflictProduct.id, {expectedUpdatedAt: conflictProduct.updatedAt, isActive: false });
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
                              const showRecipes = isRecipeView || productGroup === "PREPARED";
                              const visibleProducts = showRecipes
                              ? preparedProducts
                              : [...packagedProducts, ...unclassifiedProducts];
                              const counts: Record<SaleState, number> = {
                                AVAILABLE: 0, TEMPORARILY_UNAVAILABLE: 0, INACTIVE: 0, PENDING_DELETE: 0,
  };
                              for (const product of visibleProducts) counts[saleState(product)]++;

  const filteredProducts = visibleProducts.filter((p) => {
    if (statusFilter !== "ALL" && saleState(p) !== statusFilter) return false;
                              if (categoryFilter !== "ALL" && p.categoryId !== categoryFilter && p.category_id !== categoryFilter) return false;
                              if (search.trim() && !`${p.name} ${p.sku ?? ""}`.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi"))) return false;
                              return true;
  }).sort((a, b) => saleStates.indexOf(saleState(a)) - saleStates.indexOf(saleState(b)));

                              if (isLoading) {
    return (
                              <div className="product-workspace flex items-center justify-center py-24" role="status">
                                <Loading message="Đang tải danh sách sản phẩm..." />
                              </div>
                              );
  }

                              const expandable = !isRecipeView && productGroup === "PREPARED";
                              const columns = [
                              ...(expandable ? [{
                                header: "",
                              className: "product-expand-cell",
      render: (product: Product) => {
        if (product.requiresRecipe !== true) return null;
                              const open = expanded.has(product.id);
                              return (
                              <button type="button" aria-expanded={open}
                                aria-label={`${open ? "Thu gọn" : "Xem"} nguyên liệu của ${product.name}`}
                                onClick={() => setExpanded(previous => {
                                  const next = new Set(previous);
                                  if (!next.delete(product.id)) next.add(product.id);
                                  return next;
                                })}>
                                {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                              </button>
                              );
      },
    }] : []),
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
                                className="w-12 h-12 rounded-xl object-cover border border-[var(--admin-line)] bg-[var(--admin-soft)]"
                              />
                              );
      },
    },
                              {
                                header: "Tên sản phẩm",
      render: (product: Product) => (
                              <div>
                                <p className="font-semibold text-[var(--admin-ink)]">{product.name}</p>
                                <p className="product-help">{product.sku || "Chưa có mã SKU"}</p>
                                {product.requiresRecipe == null && (
                                  <span className="product-classification" data-review="pending">Chưa phân loại</span>
                                )}
                                {product.description && (
                                  <p className="text-xs text-[var(--admin-muted)] truncate max-w-[180px] mt-0.5">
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
                              <span className="font-bold text-amber-400">{formatCurrency(product.price)}</span>
                              ),
    },
                              {
                                header: "Đơn vị",
      render: (product: Product) => (
                              <span className="text-[var(--admin-muted)] text-xs">{product.unit || "hộp"}</span>
                              ),
    },
                              ...(showRecipes ? [{
                                header: "Công thức",
      render: () => <span className="product-classification">Cần công thức</span>,
    }] : []),
                              {
                                header: "Trạng thái",
      render: (product: Product) => {
        const status = saleState(product);
                              if (status === "PENDING_DELETE") {
          const daysLeft = product.pendingDeleteUntil ? Math.ceil((new Date(product.pendingDeleteUntil).getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : null;
                              return (
                              <div className="flex flex-col gap-1">
                                <span className="inline-flex w-fit items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-500/15 border border-rose-500/30 text-rose-300">
                                  Chờ xoá
                                </span>
                                <span className="text-[10px] text-[var(--admin-muted)]">
                                  {daysLeft === null ? null : daysLeft > 0 ? `Còn ${daysLeft} ngày` : 'Đã hết thời hạn chờ'}
                                </span>
                              </div>
                              );
        }
                              if (status === "TEMPORARILY_UNAVAILABLE") return (
                              <div className="flex flex-col gap-1">
                                <span className="inline-flex w-fit items-center rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">Tạm ngưng bán</span>
                                <span className="max-w-48 text-xs text-[var(--admin-muted)]">{saleUnavailableMessage(product)}</span>
                              </div>
                              );
                              return status === "AVAILABLE" ? (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                ● Đang bán
                              </span>
                              ) : (
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white/[0.06] border border-white/10 text-[var(--admin-muted)]">
                                ○ Ngưng bán
                              </span>
                              );
      },
    },
                              {
                                header: "Hành động",
                              className: "text-right",
      render: (product: Product) => {
        const canManageRecipe = product.requiresRecipe === true;
                              const recipeLink = canManageRecipe
                              ? <Button size="sm" variant="outline" onClick={() => setRecipeProduct(product)}>Công thức</Button>
                              : null;
                              if (isStaff || isRecipeView) return recipeLink ?? <span className="text-xs text-[var(--admin-muted)]">—</span>;
                              if (product.pendingDeleteUntil) {
          return (
                              <div className="flex items-center justify-end gap-1.5">
                                {recipeLink}
                                <button
                                  onClick={() => setRestoreId(product.id)}
                                  disabled={!!busyId || stale}
                                  className="p-2 text-[var(--admin-muted)] hover:text-emerald-400 hover:bg-emerald-500/10 rounded-lg transition-colors disabled:opacity-40"
                                  title="Khôi phục"
                                >
                                  <RefreshCw size={15} />
                                </button>
                                <button
                                  onClick={() => void checkDeletion(product)}
                                  className="p-2 text-[var(--admin-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors disabled:opacity-40"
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
                                  className="p-2 text-[var(--admin-muted)] hover:text-amber-300 hover:bg-white/[0.06] rounded-lg transition-colors"
                                  title="Chỉnh sửa"
                                >
                                  <Edit2 size={15} />
                                </button>
                                {product.isActive && <button onClick={() => setConflictProduct(product)} title="Ngưng bán" aria-label={`Ngưng bán ${product.name}`} disabled={stale || isDeactivating} className="p-2 text-[var(--admin-muted)] hover:text-amber-300 hover:bg-white/[0.06] rounded-lg transition-colors disabled:opacity-40"><Pause size={15} /></button>}
                                <button
                                  disabled={stale || isDeleting || isCheckingDeletion}
                                  onClick={() => void checkDeletion(product)}
                                  className="p-2 text-[var(--admin-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors disabled:opacity-40"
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
                                    <div>
                                      <h1>{isRecipeView ? "Thực đơn pha chế" : "Quản lý sản phẩm"}</h1>
                                      {isRecipeView && <p>Các món cần công thức và định lượng. Chọn Công thức để xem hoặc quản lý phiên bản.</p>}
                                    </div>
                                    <Button variant="outline" onClick={fetchData} disabled={isDeleting || isDeactivating || isCheckingDeletion || !!busyId}><RefreshCw size={16} /> Tải lại</Button>
                                  </div>
                                  {!isRecipeView && (
                                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--admin-line)] pb-3">
                                      <div role="tablist" aria-label="Loại sản phẩm" className="flex flex-wrap gap-2">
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
                                              if (group.key !== productGroup) setExpanded(new Set());
                                              setProductGroup(group.key);
                                              navigate(`/admin/products?group=${group.key}`, { replace: true });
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
                                      {!isStaff && !isRecipeView && (
                                        <Link to="/admin/products/create">
                                          <Button className="flex items-center gap-1.5 w-full sm:w-auto">
                                            <Plus size={16} /> Thêm sản phẩm
                                          </Button>
                                        </Link>
                                      )}
                                    </div>
                                  )}

                                  {error && <Alert tone="danger" title="Không thể hoàn tất yêu cầu">{error}</Alert>}
                                  {stale && <Alert tone="warning">Cần tải lại danh sách trước khi tiếp tục thay đổi sản phẩm.</Alert>}

                                  {!isRecipeView && productGroup === "PACKAGED" && unclassifiedProducts.length > 0 && (
                                    <p role="status" className="border-l-2 border-[var(--admin-accent)] px-3 py-2 text-xs leading-relaxed text-[var(--admin-muted)]">
                                      Có {unclassifiedProducts.length} sản phẩm chưa xác định loại. Chúng được hiển thị tạm ở đây để phân loại, chưa được tính là hàng đóng gói hoặc tồn kho thành phẩm.
                                    </p>
                                  )}
                                  {/* Filters & Tabs */}
                                  {!isLoading && (
                                    <div className="bg-[var(--admin-panel)] p-4 rounded-2xl border border-[var(--admin-line)] shadow-sm">
                                      <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                                        <div className="flex overflow-x-auto space-x-1 bg-[var(--admin-soft)] p-1 rounded-xl scrollbar-hide">
                                          {(["ALL", ...saleStates] as const).map((status) => (
                                            <button
                                              key={status}
                                              aria-pressed={statusFilter === status}
                                              onClick={() => setStatusFilter(status)}
                                              className={`px-4 py-2 text-sm font-medium rounded-lg transition-all whitespace-nowrap flex-shrink-0 ${statusFilter === status
                                                  ? "bg-[var(--admin-panel)] text-amber-300 border border-[var(--admin-line)] shadow-sm"
                                                  : "text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-white/[0.06]"
                                                }`}
                                            >
                                              {status === "ALL" && `Tất cả (${visibleProducts.length})`}
                                              {status === "AVAILABLE" && `Đang bán (${counts[status]})`}
                                              {status === "TEMPORARILY_UNAVAILABLE" && `Tạm ngưng (${counts[status]})`}
                                              {status === "INACTIVE" && `Ngưng bán (${counts[status]})`}
                                              {status === "PENDING_DELETE" && `Chờ xoá (${counts[status]})`}
                                            </button>
                                          ))}
                                        </div>
                                        <div className="lg:ml-auto w-full lg:w-64 flex-shrink-0">
                                          <select
                                            aria-label="Lọc theo danh mục"
                                            value={categoryFilter}
                                            onChange={(e) => setCategoryFilter(e.target.value)}
                                            className="w-full px-3 py-2 bg-[var(--admin-soft)] border border-[var(--admin-line)] text-[var(--admin-ink)] rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-amber-800/20 focus:border-amber-800"
                                          >
                                            <option value="ALL">Tất cả danh mục</option>
                                            {categories.map((c) => (
                                              <option key={c.id} value={c.id}>{c.name}</option>
                                            ))}
                                          </select>
                                          {categoryError && <p role="alert" className="product-help">Không tải được danh mục. Hãy bấm Tải lại.</p>}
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
                                      isRowExpanded={product => expandable && product.requiresRecipe === true && expanded.has(product.id) && recipeProduct?.id !== product.id}
                                      renderExpandedRow={product => (
                                        <RecipeIngredients productId={product.id} pending={pendingRecipes}
                                          availability={stale ? null : product.ingredientAvailability} />
                                      )}
                                      caption={isRecipeView || productGroup === "PREPARED"
                                        ? "Sản phẩm pha chế · định lượng và công thức"
                                        : "Sản phẩm đóng gói và chưa phân loại · danh sách sản phẩm"}
                                      searchPlaceholder="Tìm tên hoặc SKU..."
                                      searchValue={search}
                                      onSearchChange={setSearch}
                                    />
                                  )}

                                  <Modal isOpen={!!recipeProduct && recipeProduct.requiresRecipe === true} onClose={() => {
                                    if (recipeBusy) return;
                                    setRecipeProduct(null);
                                    if (recipeChanged.current) {
                                      recipeChanged.current = false;
                                      void fetchData();
                                    }
                                  }} title={`Công thức · ${recipeProduct?.name ?? ''}`} size="xl">
                                    {recipeProduct && recipeProduct.requiresRecipe === true && (
                                      <RecipeManager
                                        key={recipeProduct.id}
                                        productId={recipeProduct.id}
                                        productName={recipeProduct.name}
                                        requiresRecipe={recipeProduct.requiresRecipe}
                                        onBusyChange={setRecipeBusy}
                                        onChanged={() => {
                                          recipeChanged.current = true;
                                          setStale(true);
                                        }}
                                      />
                                    )}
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
