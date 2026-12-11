import { schedulePageLoad } from "../utils/schedulePageLoad";
import React, { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { productsApi } from "../api/products.api";
import type { Product } from "../types/product.types";
import { useCart } from "../contexts/CartContext";
import { ProductCard } from "../features/storefront/ProductCard";
import { Loading } from "../components/common/Loading";
import { useAuth } from "../contexts/AuthContext";
import { EmptyState } from "../components/common/EmptyState";
import { Search, Sparkles, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";

import { categoriesApi } from "../api/categories.api";
import { useToast } from "../contexts/ToastContext";
import { sortProductsInStockFirst } from "../utils/productStock";

const PRICE_RANGES = [
  { id: "all", name: "Mọi mức giá" },
  { id: "under-100", name: "Dưới 100k" },
  { id: "100-200", name: "100k - 200k" },
  { id: "over-200", name: "Trên 200k" },
];

const categoryLabel = (name: string, index: number) =>
  !name.trim() || /(?:^|[-_])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name.trim())
    ? `Danh mục chưa có tên hiển thị ${index}`
    : name;

export const ProductListPage: React.FC = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<{ id: string; name: string }[]>([{ id: "all", name: "Tất cả" }]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedPriceRange, setSelectedPriceRange] = useState("all");
  const [sortBy, setSortBy] = useState("default");
  
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 9;

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { addToCart, items } = useCart();
  const toast = useToast();
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const fetchData = async () => {
    try {
      setIsLoading(true);
      setError(null);
      const [productsData, categoriesData] = await Promise.all([
        productsApi.getProducts(),
        categoriesApi.getStorefrontCategories()
      ]);
      setProducts(productsData);

      const nextCategories = [
        { id: "all", name: "Tất cả" },
        ...categoriesData.map(c => ({ id: c.id, name: c.name }))
      ];
      setCategories(nextCategories);
      const validCategoryIds = new Set(nextCategories.map(c => c.id));
      setSelectedCategory((prev) => (validCategoryIds.has(prev) ? prev : "all"));
    } catch {
      setError("Không thể tải dữ liệu. Vui lòng kiểm tra lại kết nối.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    window.scrollTo(0, 0);
    return schedulePageLoad(fetchData);
  }, []);

  const handleAddToCart = (product: Product) => {
    if (!isAuthenticated) {
      toast.warning("Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng!");
      navigate("/login", { state: { returnUrl: location.pathname } });
      return;
    }

    const stockQuantity = product.inventory?.quantity ?? 0;
    const cartQuantity = items.find(item => item.product.id === product.id)?.quantity || 0;
    const availableQuantity = stockQuantity - cartQuantity;

    if (availableQuantity <= 0) {
      toast.warning(
        `Chỉ còn lại ${availableQuantity} ${product.unit || "hộp"} (bạn đã có ${cartQuantity} trong giỏ).`
      );
      return;
    }

    const didAdd = addToCart(product, 1);
    if (!didAdd) {
      toast.warning(`Chỉ còn ${availableQuantity} ${product.unit || "hộp"} có thể thêm vào giỏ.`);
    }
  };

  // Filter and Sort Logic
  const getFilteredAndSortedProducts = () => {
    let result = [...products];

    // Search filter
    if (search.trim()) {
      result = result.filter((p) =>
        p.name.toLowerCase().includes(search.toLowerCase()) ||
        p.description?.toLowerCase().includes(search.toLowerCase())
      );
    }

    // Category filter
    if (selectedCategory !== "all") {
      result = result.filter((p) => p.categoryId === selectedCategory || p.category_id === selectedCategory);
    }

    // Price range filter
    if (selectedPriceRange !== "all") {
      if (selectedPriceRange === "under-100") {
        result = result.filter((p) => p.price < 100000);
      } else if (selectedPriceRange === "100-200") {
        result = result.filter((p) => p.price >= 100000 && p.price <= 200000);
      } else if (selectedPriceRange === "over-200") {
        result = result.filter((p) => p.price > 200000);
      }
    }

    // Sorting
    if (sortBy === "price-asc") {
      result.sort((a, b) => a.price - b.price);
    } else if (sortBy === "price-desc") {
      result.sort((a, b) => b.price - a.price);
    } else if (sortBy === "name-asc") {
      result.sort((a, b) => a.name.localeCompare(b.name));
    }

    return sortProductsInStockFirst(result);
  };

  const processedProducts = getFilteredAndSortedProducts();

  // Pagination Logic
  const totalItems = processedProducts.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  if (currentPage > Math.max(totalPages, 1)) {
    setCurrentPage(Math.max(totalPages, 1));
  }
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, totalItems);
  const paginatedProducts = processedProducts.slice(startIndex, endIndex);

  const getPageNumbers = (radius: number): (number | "ellipsis")[] => {
    const visible = new Set([1, totalPages]);
    for (let page = Math.max(1, currentPage - radius); page <= Math.min(totalPages, currentPage + radius); page++) {
      visible.add(page);
    }
    const pages = [...visible].filter((page) => page > 0).sort((a, b) => a - b);
    return pages.flatMap((page, index) => {
      if (index === 0) return [page];
      const gap = page - pages[index - 1];
      return gap === 1 ? [page] : gap === 2 ? [page - 1, page] : ["ellipsis" as const, page];
    });
  };

  const renderPageNumbers = (radius: number) => getPageNumbers(radius).map((page, index) =>
    page === "ellipsis" ? (
      <span key={`ellipsis-${index}`} aria-hidden="true" className="flex h-9 w-5 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400">…</span>
    ) : (
      <button
        key={page}
        type="button"
        onClick={() => setCurrentPage(page)}
        aria-label={`Trang ${page}`}
        aria-current={page === currentPage ? "page" : undefined}
        className={`h-9 min-w-9 shrink-0 rounded-lg px-1 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 ${
          page === currentPage
            ? "bg-amber-800 text-white shadow-sm dark:bg-amber-600 dark:text-slate-950"
            : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
        }`}
      >
        {page}
      </button>
    )
  );

  if (isLoading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <Loading message="Đang tải danh sách sản phẩm..." />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-xl mx-auto my-20 text-center p-8 bg-rose-50 border border-rose-100 text-rose-800 rounded-2xl shadow-sm">
        <p className="font-bold mb-2">Đã xảy ra lỗi</p>
        <p className="text-sm mb-6">{error}</p>
        <button
          onClick={fetchData}
          className="px-6 py-2.5 bg-amber-800 hover:bg-amber-900 text-white rounded-xl text-sm font-bold transition-all shadow-md active:scale-95"
        >
          Thử lại
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10 pb-20 bg-slate-50/50">
      {/* Hero Header */}
      <section className="relative bg-[#1e130e] text-white py-20 px-4 text-center overflow-hidden">
        <div className="absolute inset-0 opacity-15 mix-blend-overlay bg-cover bg-center" style={{ backgroundImage: "url('/images/page-header-bg.jpg')" }}></div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full relative z-10 flex flex-col items-center gap-3">
          <span className="text-[#c49b76] text-sm font-bold uppercase tracking-widest flex items-center gap-1.5 bg-amber-950/40 px-3.5 py-1.5 rounded-full border border-amber-900/30">
            <Sparkles size={14} className="text-[#c49b76]" /> Hương vị nguyên bản
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold font-serif tracking-tight">Menu Cà Phê</h1>
          <p className="text-[15px] text-amber-200/70 font-light max-w-md">Chọn sản phẩm cà phê đóng gói thượng hạng của bạn</p>
        </div>
      </section>

      {/* Filter and Content section */}
      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 flex flex-col gap-8">
        
        {/* Filters Panel */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-100 shadow-xs flex flex-col gap-4">
          {/* Top row: Search and Sort */}
          <div className="flex flex-col lg:flex-row gap-4 justify-between items-stretch lg:items-center">
            <div className="relative flex-1 max-w-md">
              <input
                type="text"
                placeholder="Tìm kiếm sản phẩm theo tên, hương vị..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
                className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-205 rounded-xl text-[14px] focus:bg-white focus:border-amber-700 focus:ring-2 focus:ring-amber-500/15 outline-none transition-all"
              />
              <Search className="absolute left-3.5 top-2.5 text-slate-400" size={16} />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Sort selector */}
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] text-slate-500 whitespace-nowrap">Sắp xếp:</span>
                <select
                  value={sortBy}
                  onChange={(e) => { setSortBy(e.target.value); setCurrentPage(1); }}
                  className="bg-slate-50 border border-slate-205 rounded-xl px-3 py-2 text-[14px] font-medium text-slate-750 outline-none focus:bg-white focus:border-amber-700 focus:ring-2 focus:ring-amber-500/15 transition-all"
                >
                  <option value="default">Mặc định</option>
                  <option value="price-asc">Giá: Thấp đến Cao</option>
                  <option value="price-desc">Giá: Cao đến Thấp</option>
                  <option value="name-asc">Tên: A - Z</option>
                </select>
              </div>
            </div>
          </div>

          {/* Separator */}
          <div className="h-px bg-slate-100" />

          {/* Bottom row: Category Pills & Price range */}
          <div className="flex flex-col gap-3.5">
            {/* Categories */}
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              <label htmlFor="product-category" className="flex min-w-[130px] items-center gap-1.5 text-[13.5px] font-semibold text-slate-650 dark:text-slate-200">
                <SlidersHorizontal size={13} className="text-amber-850" /> Danh mục:
              </label>
              {categories.length > 6 ? (
                <select
                  id="product-category"
                  value={selectedCategory}
                  onChange={(e) => { setSelectedCategory(e.target.value); setCurrentPage(1); }}
                  className="min-h-9 w-full min-w-0 max-w-md rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  {categories.map((cat, index) => <option key={cat.id} value={cat.id}>{cat.id === "all" ? cat.name : categoryLabel(cat.name, index)}</option>)}
                </select>
              ) : (
              <div className="flex min-w-0 flex-wrap gap-1.5">
                {categories.map((cat, index) => {
                  const isActive = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => { setSelectedCategory(cat.id); setCurrentPage(1); }}
                      className={`min-h-9 max-w-full rounded-lg px-3 py-1.5 text-[13px] font-medium break-words transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 ${
                        isActive
                          ? "bg-amber-800 text-white shadow-sm hover:bg-amber-900 dark:bg-amber-600 dark:text-slate-950"
                          : "border border-slate-200 bg-slate-50 text-slate-650 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                      }`}
                    >
                      {cat.id === "all" ? cat.name : categoryLabel(cat.name, index)}
                    </button>
                  );
                })}
              </div>
              )}
            </div>

            {/* Price Ranges */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
              <span className="text-[13.5px] font-semibold text-slate-655 min-w-[130px]">
                Khoảng giá:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {PRICE_RANGES.map((range) => {
                  const isActive = selectedPriceRange === range.id;
                  return (
                    <button
                      key={range.id}
                      onClick={() => { setSelectedPriceRange(range.id); setCurrentPage(1); }}
                      className={`px-3 py-1 rounded-lg text-[12.5px] font-medium transition-all border ${
                        isActive
                          ? "bg-amber-50 text-amber-900 border-amber-300"
                          : "bg-white text-slate-550 hover:bg-slate-50 border-slate-200"
                      }`}
                    >
                      {range.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Products Grid */}
        {paginatedProducts.length === 0 ? (
          <EmptyState
            title="Không tìm thấy sản phẩm"
            description="Không có sản phẩm nào phù hợp với bộ lọc và từ khóa hiện tại."
          />
        ) : (
          <div className="flex flex-col gap-12">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
              {paginatedProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onAddToCart={handleAddToCart}
                />
              ))}
            </div>

            {/* Storefront Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex min-w-0 flex-col gap-4 border-t border-slate-200/60 pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between dark:border-slate-700">
                <div className="min-w-0 text-[14px] text-slate-500 dark:text-slate-400">
                  Hiển thị từ <span className="font-semibold text-slate-700">{startIndex + 1}</span> đến{" "}
                  <span className="font-semibold text-slate-700">{endIndex}</span> trong số{" "}
                  <span className="font-semibold text-slate-700">{totalItems}</span> sản phẩm
                </div>

                <nav aria-label="Phân trang sản phẩm" className="flex max-w-full min-w-0 items-center justify-center gap-1 self-center sm:ml-auto sm:self-auto">
                  <button
                    type="button"
                    aria-label="Trang trước"
                    onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                    disabled={currentPage === 1}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    <ChevronLeft size={16} />
                  </button>

                  <div className="flex min-w-0 items-center gap-1">{renderPageNumbers(1)}</div>

                  <button
                    type="button"
                    aria-label="Trang sau"
                    onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                    disabled={currentPage === totalPages}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    <ChevronRight size={16} />
                  </button>
                </nav>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
