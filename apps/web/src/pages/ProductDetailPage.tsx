import React, { useState, useEffect } from "react";
import { useParams, useNavigate, Link, useLocation } from "react-router-dom";
import { productsApi } from "../api/products.api";
import type { Product } from "../types/product.types";
import { useCart } from "../contexts/CartContext";
import { formatCurrency } from "../utils/formatCurrency";
import { Button } from "../components/common/Button";
import { Loading } from "../components/common/Loading";
import { ArrowLeft, ShoppingCart, ShieldCheck, AlertCircle, Sparkles, BookOpen, Clock, Globe, Award, ImageIcon } from "lucide-react";
import { useToast } from "../contexts/ToastContext";
import { useAuth } from "../contexts/AuthContext";

export const ProductDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated } = useAuth();
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("");
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const { addToCart, items } = useCart();
  const toast = useToast();

  useEffect(() => {
    window.scrollTo(0, 0);
    const fetchProduct = async () => {
      if (!id) return;
      try {
        setIsLoading(true);
        const data = await productsApi.getProductById(id);
        setProduct(data);
      } catch {
        setError("Không tìm thấy thông tin sản phẩm. Vui lòng thử lại sau.");
      } finally {
        setIsLoading(false);
      }
    };
    fetchProduct();
  }, [id]);


  const handleQtyChange = (val: number) => {
    let num = val;
    if (isNaN(num) || num < 1) {
      num = 1;
    }
    
    // Check inventory stock if available
    const maxQty = product?.inventory?.quantity;
    const cartQuantity = items.find(item => item.product.id === product?.id)?.quantity || 0;
    const availableQuantity = maxQty !== undefined ? maxQty - cartQuantity : undefined;

    if (availableQuantity !== undefined && num > availableQuantity) {
      num = Math.max(1, availableQuantity);
      if (availableQuantity <= 0) {
        toast.warning(`Sản phẩm đã đạt giới hạn tồn kho (đã có ${cartQuantity} trong giỏ).`);
        num = 1; // Keep input at 1, but they won't be able to add
      } else {
        toast.warning(`Chỉ còn lại ${availableQuantity} ${product?.unit || "hộp"} có thể thêm (đã có ${cartQuantity} trong giỏ).`);
      }
    }
    
    setQuantity(num);
  };

  if (isLoading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <Loading message="Đang tải chi tiết sản phẩm..." />
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="max-w-xl mx-auto my-20 text-center p-8 bg-rose-50 border border-rose-100 text-rose-800 rounded-2xl shadow-sm">
        <p className="font-bold mb-2">Đã xảy ra lỗi</p>
        <p className="text-sm mb-6">{error || "Sản phẩm không khả dụng."}</p>
        <Link to="/products">
          <Button variant="outline" className="flex items-center gap-1.5 mx-auto">
            <ArrowLeft size={16} /> Quay lại danh sách
          </Button>
        </Link>
      </div>
    );
  }

  const imgUrl = [product.imageUrl, product.image_url].find((url) => typeof url === "string" && url.trim())?.trim();
  const stockCount = product.inventory?.quantity;
  const isOutOfStock = stockCount !== undefined && stockCount <= 0;
  const cartQuantity = items.find(item => item.product.id === product.id)?.quantity || 0;

  const nutrition = product.nutritionFacts || product.nutrition_facts;
  const usage = product.usageInstructions || product.usage_instructions;
  const storage = product.storageInstructions || product.storage_instructions;
  const expiry = product.expiryInfo || product.expiry_info;
  const origin = product.origin;
  const certs = product.certifications;
  const rawCategoryName = product.category?.name?.trim();
  const hasReadableCategory = Boolean(rawCategoryName && rawCategoryName.toLowerCase() !== "unknown" &&
    !/(?:^|[-_])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCategoryName));
  const categoryDisplayName = hasReadableCategory ? rawCategoryName : "Tên danh mục đang được cập nhật";

  const availableTabs: { id: string; label: string; icon: React.ReactNode }[] = [];
  if (nutrition && nutrition.trim()) {
    availableTabs.push({ id: "nutrition", label: "Thành phần dinh dưỡng", icon: <Sparkles size={16} /> });
  }
  if (usage && usage.trim()) {
    availableTabs.push({ id: "usage", label: "Hướng dẫn sử dụng", icon: <BookOpen size={16} /> });
  }
  if ((storage && storage.trim()) || (expiry && expiry.trim())) {
    availableTabs.push({ id: "storage", label: "Bảo quản & HSD", icon: <Clock size={16} /> });
  }
  if ((origin && origin.trim()) || (certs && certs.trim())) {
    availableTabs.push({ id: "origin", label: "Xuất xứ & Chứng nhận", icon: <Globe size={16} /> });
  }

  const currentActiveTab = availableTabs.some(t => t.id === activeTab)
    ? activeTab
    : (availableTabs[0]?.id || "");

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-5 pb-20 pt-8 sm:px-8 sm:pt-12 lg:pb-28">
      {/* Back button */}
      <div>
        <Link
          to="/products"
          className="inline-flex items-center gap-1.5 text-sm text-[var(--sf-muted)] hover:text-[var(--sf-caramel)] transition-colors uppercase tracking-wider font-semibold"
        >
          <ArrowLeft size={16} />
          <span>Quay lại cửa hàng</span>
        </Link>
      </div>

      {/* Detail grid */}
      <div className="grid items-start gap-9 sm:gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.94fr)] lg:gap-16">
        {/* Left: Product Image */}
        <div className="aspect-[5/4] sm:aspect-[4/3] lg:aspect-square w-full rounded-xl bg-[var(--sf-soft)] overflow-hidden flex items-center justify-center">
          {imgUrl && failedImageUrl !== imgUrl ? (
            <img
              src={imgUrl}
              alt={product.name}
              onError={() => setFailedImageUrl(imgUrl)}
              className="w-full h-full object-cover hover:scale-102 transition-transform duration-500"
            />
          ) : (
            <div role="img" aria-label={"Chưa có ảnh cho " + product.name} className="flex h-full w-full flex-col items-center justify-center gap-2 p-5 text-center text-[var(--sf-muted)]">
              <ImageIcon size={32} aria-hidden="true" />
              <span className="text-sm">Chưa có ảnh sản phẩm</span>
            </div>
          )}
        </div>

        {/* Right: Info */}
        <div className="flex min-w-0 flex-col gap-7 lg:pt-2">
          <div className="flex flex-col gap-4">
            <div>
              {hasReadableCategory && (
                <span className="text-xs font-bold text-[var(--sf-caramel)] uppercase tracking-widest block mb-2 break-words [overflow-wrap:anywhere]">
                  {categoryDisplayName}
                </span>
              )}
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--sf-ink)] font-serif leading-tight break-words [overflow-wrap:anywhere]">
                {product.name}
              </h1>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold text-[var(--sf-green)]">
                {formatCurrency(product.price)}
              </span>
              <span className="text-xs text-[var(--sf-muted)]">/ {product.unit || "hộp"}</span>
            </div>

            {/* Stock indicator */}
            <div className="flex items-center gap-2">
              {stockCount !== undefined ? (
                isOutOfStock ? (
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-300">
                    <AlertCircle size={14} /> Hết hàng
                  </span>
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-2 text-sm font-medium text-[var(--sf-ink)]">
                    <ShieldCheck size={14} /> Còn lại {stockCount} {product.unit || "hộp"}
                    {cartQuantity > 0 && (
                      <span className="text-[var(--sf-muted)] font-normal"> (đã có {cartQuantity} trong giỏ)</span>
                    )}
                  </span>
                )
              ) : (
                <span className="inline-flex items-center gap-2 text-sm text-[var(--sf-muted)]">
                  Tồn kho đang được cập nhật
                </span>
              )}
            </div>

            <section aria-label="Mô tả sản phẩm" className="border-t border-[var(--sf-line)] pt-5 mt-2">
              <h2 className="text-sm font-bold text-[var(--sf-ink)] uppercase tracking-wider mb-2">Mô tả sản phẩm</h2>
              {product.description?.trim() ? (
                <p className="text-[var(--sf-muted)] text-sm leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  {product.description}
                </p>
              ) : (
                <p className="text-[var(--sf-muted)] text-sm leading-relaxed">
                  Cửa hàng chưa cung cấp mô tả chi tiết cho sản phẩm này.
                </p>
              )}
            </section>

            {product.sku?.trim() && product.sku.trim() !== product.name.trim() && (
              <p className="text-xs leading-relaxed text-[var(--sf-muted)] break-words [overflow-wrap:anywhere]">
                Mã sản phẩm: {product.sku}
              </p>
            )}
          </div>

          <div aria-live="polite" className="flex flex-wrap items-baseline justify-between gap-3 border-t border-[var(--sf-line)] pt-5">
            <span className="text-sm text-[var(--sf-muted)]">Tạm tính ({quantity} {product.unit || "sản phẩm"})</span>
            <strong className="text-lg text-[var(--sf-ink)]">{formatCurrency(product.price * quantity)}</strong>
          </div>

          {/* Action form */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-[var(--sf-muted)] uppercase tracking-wider">Số lượng mua</span>
              <div className="flex items-center border border-[var(--sf-line)] rounded-xl overflow-hidden bg-[var(--sf-panel)] max-w-[140px]">
                <button
                  type="button"
                  onClick={() => handleQtyChange(quantity - 1)}
                  disabled={quantity <= 1 || isOutOfStock}
                  className="px-4 py-2.5 text-[var(--sf-muted)] hover:bg-[var(--sf-soft)] hover:text-[var(--sf-ink)] disabled:opacity-30 disabled:pointer-events-none text-sm font-bold"
                >
                  -
                </button>
                <input
                  type="number"
                  value={quantity}
                  onChange={(e) => handleQtyChange(parseInt(e.target.value))}
                  disabled={isOutOfStock}
                  min={1} aria-label="Số lượng mua" className="w-12 text-center border-none bg-transparent text-sm font-bold text-[var(--sf-ink)] focus:outline-none focus:ring-0 p-0"
                />
                <button
                  type="button"
                  onClick={() => handleQtyChange(quantity + 1)}
                  disabled={isOutOfStock}
                  className="px-4 py-2.5 text-[var(--sf-muted)] hover:bg-[var(--sf-soft)] hover:text-[var(--sf-ink)] disabled:opacity-30 disabled:pointer-events-none text-sm font-bold"
                >
                  +
                </button>
              </div>
            </div>

            <Button
              onClick={() => {
                if (!isAuthenticated) {
                  toast.warning("Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng!");
                  navigate("/login", { state: { returnUrl: location.pathname } });
                  return;
                }
                const availableQuantity = stockCount ? stockCount - cartQuantity : undefined;
                const didAdd = addToCart(product, quantity);
                if (!didAdd) {
                  toast.warning(availableQuantity !== undefined
                    ? `Chỉ còn lại ${availableQuantity} ${product.unit || "hộp"} (bạn đã có ${cartQuantity} trong giỏ).`
                    : "Số lượng trong giỏ không được vượt quá tồn kho hiện tại.");
                  return;
                }
                navigate("/cart");
              }}
              disabled={isOutOfStock || product.isActive === false || product.is_active === false}
              className="flex-1 py-3.5 flex items-center justify-center gap-2 bg-amber-800 hover:bg-amber-900 border-none text-white shadow-lg shadow-amber-900/15"
            >
              <ShoppingCart size={18} />
              Thêm vào giỏ hàng
            </Button>
          </div>
        </div>
      </div>

      {/* Product Detail Tabs */}
      {availableTabs.length > 0 && (
        <div className="border-t border-[var(--sf-line)] pt-8 sm:pt-10 flex flex-col gap-6">
          <div>
            <h2 className="text-xl font-semibold font-serif text-[var(--sf-ink)]">Thông tin bổ sung</h2>
            <p className="mt-1 text-sm text-[var(--sf-muted)]">Thông tin do cửa hàng cung cấp cho sản phẩm này.</p>
          </div>
          {/* Tab buttons */}
          <div className="border-b border-[var(--sf-line)] flex items-center gap-3 sm:gap-6 overflow-x-auto pb-3 scrollbar-none">
            {availableTabs.map((tab) => {
              const isActive = currentActiveTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 py-2 font-semibold text-sm transition-colors whitespace-nowrap ${
                    isActive
                      ? "text-[var(--sf-ink)] underline underline-offset-8 decoration-[var(--sf-green)]"
                      : "text-[var(--sf-muted)] hover:text-[var(--sf-ink)]"
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div className="pt-2">
            {currentActiveTab === "nutrition" && nutrition && (
              <div className="space-y-3">
                <h3 className="text-lg font-semibold text-[var(--sf-ink)] font-serif flex items-center gap-2">
                  <Sparkles size={18} className="text-amber-700" />
                  Thành phần dinh dưỡng
                </h3>
                <div className="text-[var(--sf-muted)] text-sm leading-7 whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  {nutrition}
                </div>
              </div>
            )}

            {currentActiveTab === "usage" && usage && (
              <div className="space-y-3">
                <h3 className="text-lg font-semibold text-[var(--sf-ink)] font-serif flex items-center gap-2">
                  <BookOpen size={18} className="text-amber-700" />
                  Hướng dẫn sử dụng
                </h3>
                <div className="text-[var(--sf-muted)] text-sm leading-7 whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  {usage}
                </div>
              </div>
            )}

            {currentActiveTab === "storage" && (
              <div className="space-y-4">
                <h3 className="text-lg font-semibold text-[var(--sf-ink)] font-serif flex items-center gap-2">
                  <Clock size={18} className="text-amber-700" />
                  Bảo quản & Hạn sử dụng
                </h3>
                <div className="grid md:grid-cols-2 gap-4">
                  {storage && (
                    <div className="border-b border-[var(--sf-line)] pb-5 space-y-1.5">
                      <span className="text-xs font-bold text-amber-850 uppercase tracking-wider block">
                        Hướng dẫn bảo quản
                      </span>
                      <p className="text-[var(--sf-muted)] text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{storage}</p>
                    </div>
                  )}
                  {expiry && (
                    <div className="border-b border-[var(--sf-line)] pb-5 space-y-1.5">
                      <span className="text-xs font-bold text-amber-850 uppercase tracking-wider block">
                        Hạn sử dụng & Khuyên dùng
                      </span>
                      <p className="text-[var(--sf-muted)] text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{expiry}</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {currentActiveTab === "origin" && (
              <div className="space-y-4">
                <h3 className="text-lg font-semibold text-[var(--sf-ink)] font-serif flex items-center gap-2">
                  <Globe size={18} className="text-amber-700" />
                  Xuất xứ & Chứng nhận chất lượng
                </h3>
                <div className="grid md:grid-cols-2 gap-4">
                  {origin && (
                    <div className="border-b border-[var(--sf-line)] pb-5 space-y-1.5">
                      <span className="text-xs font-bold text-amber-850 uppercase tracking-wider block flex items-center gap-1.5">
                        <Globe size={14} /> Nguồn gốc & Xuất xứ
                      </span>
                      <p className="text-[var(--sf-ink)] font-medium text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{origin}</p>
                    </div>
                  )}
                  {certs && (
                    <div className="border-b border-[var(--sf-line)] pb-5 space-y-1.5">
                      <span className="text-xs font-bold text-amber-850 uppercase tracking-wider block flex items-center gap-1.5">
                        <Award size={14} /> Tiêu chuẩn & Chứng nhận
                      </span>
                      <p className="text-[var(--sf-ink)] font-medium text-sm leading-relaxed break-words [overflow-wrap:anywhere]">{certs}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

