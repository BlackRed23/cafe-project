import React, { useState } from "react";
import { Link } from "react-router-dom";
import type { Product } from "../../types/product.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { isProductOutOfStock } from "../../utils/productStock";
import { Button } from "../../components/common/Button";
import { ShoppingCart, Eye, ImageIcon, Star } from "lucide-react";

interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({ product, onAddToCart }) => {
  const imgUrl = product.imageUrl?.trim();
  const [failedImage, setFailedImage] = useState<string | undefined>();
  const isActive = product.isActive !== false && product.is_active !== false;
  const isOutOfStock = isProductOutOfStock(product);
  const averageRating = product.reviewSummary?.averageRating ?? product.averageRating ?? null;
  const totalReviews = product.reviewSummary?.totalReviews ?? product.reviewCount ?? 0;
  const hasRating = typeof averageRating === "number" && averageRating > 0 && totalReviews > 0;

  return (
    <div className="bg-[var(--sf-soft)] rounded-3xl border border-[var(--sf-line)] hover:shadow-lg hover:shadow-black/15 transition-all duration-300 overflow-hidden flex flex-col group h-full">
      {/* Product Image Wrapper — hover shows quick details */}
      <Link
        to={`/products/${product.id}`}
        className="relative aspect-[4/3] w-full bg-[var(--sf-panel)] overflow-hidden block"
      >
        {imgUrl && failedImage !== imgUrl ? (
          <img
            src={imgUrl}
            alt={product.name}
            onError={() => setFailedImage(imgUrl)}
            className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
          />
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-2 text-[var(--sf-muted)]" role="img" aria-label={`Chưa có ảnh cho ${product.name}`}>
            <ImageIcon size={32} aria-hidden="true" />
            <span className="text-xs">Chưa có ảnh sản phẩm</span>
          </span>
        )}
        {isOutOfStock && (
          <div className="absolute inset-0 z-10 bg-[#150d0a]/65 backdrop-blur-xs flex items-center justify-center pointer-events-none">
            <span className="bg-rose-600 text-white text-[10px] font-bold uppercase tracking-widest px-3.5 py-1.5 rounded-full shadow-md">
              Hết hàng / Tạm ngưng
            </span>
          </div>
        )}
        {imgUrl && failedImage !== imgUrl && (
          <div className="absolute inset-0 z-20 bg-[#150d0a]/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col items-center justify-center p-5 text-center text-white pointer-events-none">
          <h4 className="font-bold font-serif text-base sm:text-lg mb-2 line-clamp-2 break-words [overflow-wrap:anywhere]">{product.name}</h4>
          {product.description && (
            <p className="text-[11px] sm:text-xs text-white/90 line-clamp-4 break-words [overflow-wrap:anywhere] leading-relaxed font-light max-w-[90%]">
              {product.description}
            </p>
          )}
          <div className="mt-3 flex items-baseline gap-1">
            <span className="text-sm font-black text-amber-300">{formatCurrency(product.price)}</span>
          </div>
          <span className="mt-3 text-[10px] font-bold uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
            <Eye size={12} />
            Xem chi tiết
          </span>
          </div>
        )}
      </Link>

      {/* Product Info */}
      <div className="p-6 flex-1 min-w-0 flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Link to={`/products/${product.id}`} title={product.name} className="min-w-0">
            <h3 className="font-bold text-[var(--sf-ink)] text-base line-clamp-2 min-h-12 break-words [overflow-wrap:anywhere] group-hover:text-[var(--sf-caramel)] transition-colors font-serif cursor-pointer hover:underline">
              {product.name}
            </h3>
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mt-1 min-w-0">
            <span className="text-lg font-black text-amber-850">
              {formatCurrency(product.price)}
            </span>
            {hasRating && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800"
                title={`Đánh giá trung bình ${averageRating.toFixed(1)}/5 từ ${totalReviews} lượt`}
              >
                <Star size={12} className="fill-amber-400 text-amber-400" />
                <span>{averageRating.toFixed(1)}</span>
                <span className="text-[11px] font-normal text-amber-700/80">({totalReviews})</span>
              </span>
            )}
          </div>
        </div>

        {product.description && (
          <p className="text-[var(--sf-muted)] text-xs line-clamp-2 break-words [overflow-wrap:anywhere] leading-relaxed font-light mb-1">
            {product.description}
          </p>
        )}

        {/* Action buttons */}
        <div className="mt-auto pt-2 flex flex-col lg:flex-row items-stretch gap-2">
          <Link to={`/products/${product.id}`} className="min-w-0 flex-1">
            <Button
              variant="outline"
              size="sm"
              className="w-full flex items-center justify-center gap-1.5 border-amber-900/10 text-slate-600 hover:bg-amber-50/40 rounded-xl"
            >
              <Eye size={13} />
              Chi tiết
            </Button>
          </Link>
          <Button
            onClick={() => onAddToCart(product)}
            size="sm"
            disabled={!isActive || isOutOfStock}
            title="Xem chi tiết để chọn số lượng và thêm vào giỏ"
            className="min-w-0 flex-1 flex items-center justify-center gap-1.5 bg-amber-850 hover:bg-amber-950 text-white border-none rounded-xl"
          >
            <ShoppingCart size={13} />
            Thêm vào giỏ
          </Button>
        </div>
      </div>
    </div>
  );
};
