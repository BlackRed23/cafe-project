import React, { useEffect, useState } from "react";
import { CheckCircle2, MessageSquareText, Star } from "lucide-react";
import { reviewsApi } from "../../api/reviews.api";
import type { ProductReview, ReviewPagination, ReviewSummary } from "../../types/review.types";
import { formatDate } from "../../utils/formatDate";
import { Button } from "../../components/common/Button";

interface ProductReviewsSectionProps {
  productId: string;
}

const EMPTY_SUMMARY: ReviewSummary = {
  averageRating: 0,
  totalReviews: 0,
  distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
};

const EMPTY_PAGINATION: ReviewPagination = {
  page: 1,
  limit: 6,
  total: 0,
  totalPages: 0,
};

const STAR_LEVELS: Array<5 | 4 | 3 | 2 | 1> = [5, 4, 3, 2, 1];

const renderStars = (rating: number, size = 14) => (
  <span className="inline-flex items-center gap-0.5" aria-label={`${rating} trên 5 sao`}>
    {[1, 2, 3, 4, 5].map((star) => (
      <Star
        key={star}
        size={size}
        className={
          star <= Math.round(rating)
            ? "fill-amber-400 text-amber-400"
            : "text-amber-900/20"
        }
      />
    ))}
  </span>
);

export const ProductReviewsSection: React.FC<ProductReviewsSectionProps> = ({ productId }) => {
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [summary, setSummary] = useState<ReviewSummary>(EMPTY_SUMMARY);
  const [pagination, setPagination] = useState<ReviewPagination>(EMPTY_PAGINATION);
  const [selectedRating, setSelectedRating] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [prevProductId, setPrevProductId] = useState(productId);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  if (productId !== prevProductId) {
    setPrevProductId(productId);
    setSelectedRating(undefined);
    setPage(1);
  }

  useEffect(() => {
    let active = true;
    const loadReviews = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const data = await reviewsApi.getProductReviews(productId, {
          rating: selectedRating,
          page,
          limit: 6,
        });
        if (!active) return;
        setReviews(data.reviews ?? []);
        setSummary(data.summary ?? EMPTY_SUMMARY);
        setPagination(data.pagination ?? EMPTY_PAGINATION);
      } catch {
        if (!active) return;
        setError("Không thể tải đánh giá sản phẩm lúc này.");
      } finally {
        if (active) setIsLoading(false);
      }
    };
    loadReviews();
    return () => {
      active = false;
    };
  }, [productId, selectedRating, page]);

  const handleSelectRating = (rating?: number) => {
    setSelectedRating(rating);
    setPage(1);
  };

  return (
    <section
      aria-label="Đánh giá sản phẩm"
      className="border-t border-[var(--sf-line)] pt-8 sm:pt-10 flex flex-col gap-6"
    >
      <div>
        <h2 className="text-xl font-semibold font-serif text-[var(--sf-ink)]">
          Đánh giá sản phẩm
        </h2>
        <p className="mt-1 text-sm text-[var(--sf-muted)]">
          Nhận xét xác thực từ khách hàng đã hoàn thành đơn hàng.
        </p>
      </div>

      {/* Summary & Distribution */}
      <div className="grid gap-6 rounded-2xl border border-[var(--sf-line)] bg-[var(--sf-soft)] p-5 sm:p-6 md:grid-cols-[220px_1fr]">
        <div className="flex flex-col items-center justify-center gap-2 border-b border-[var(--sf-line)] pb-5 md:border-b-0 md:border-r md:pb-0 md:pr-6">
          <div className="flex items-baseline gap-1">
            <span className="text-4xl font-bold text-[var(--sf-ink)]">
              {summary.totalReviews > 0 ? summary.averageRating.toFixed(1) : "0.0"}
            </span>
            <span className="text-sm text-[var(--sf-muted)]">/ 5</span>
          </div>
          {renderStars(summary.averageRating, 18)}
          <span className="text-xs text-[var(--sf-muted)]">
            {summary.totalReviews} đánh giá
          </span>
        </div>

        <div className="flex flex-col justify-center gap-2">
          {STAR_LEVELS.map((star) => {
            const count = summary.distribution[star] ?? 0;
            const percent =
              summary.totalReviews > 0 ? Math.round((count / summary.totalReviews) * 100) : 0;
            const isSelected = selectedRating === star;

            return (
              <button
                key={star}
                type="button"
                onClick={() => handleSelectRating(isSelected ? undefined : star)}
                className={`group flex items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors duration-150 cursor-pointer ${
                  isSelected ? "bg-[var(--color-cafe-brand)]/12" : "hover:bg-[var(--color-cafe-brand)]/8"
                }`}
              >
                <span className="w-12 shrink-0 text-xs font-semibold text-[var(--sf-ink)] flex items-center gap-1">
                  {star} <Star size={12} className="fill-amber-400 text-amber-400" />
                </span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--color-cafe-line)]/50">
                  <div
                    className="h-full rounded-full bg-[var(--color-cafe-brand)] transition-all duration-300"
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <span className="w-10 shrink-0 text-right text-xs text-[var(--sf-muted)]">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => handleSelectRating(undefined)}
          className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 border cursor-pointer ${
            selectedRating === undefined
              ? "border-[var(--color-cafe-brand)] bg-[var(--color-cafe-brand)] text-white"
              : "border-[var(--sf-line)] bg-[var(--sf-panel)] text-[var(--sf-ink)] hover:border-[var(--color-cafe-brand)] hover:bg-[var(--sf-soft)]"
          }`}
        >
          Tất cả ({summary.totalReviews})
        </button>
        {STAR_LEVELS.map((star) => {
          const count = summary.distribution[star] ?? 0;
          const active = selectedRating === star;
          return (
            <button
              key={star}
              type="button"
              onClick={() => handleSelectRating(star)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 border inline-flex items-center gap-1 cursor-pointer ${
                active
                  ? "border-[var(--color-cafe-brand)] bg-[var(--color-cafe-brand)] text-white"
                  : "border-[var(--sf-line)] bg-[var(--sf-panel)] text-[var(--sf-ink)] hover:border-[var(--color-cafe-brand)] hover:bg-[var(--sf-soft)]"
              }`}
            >
              <span>{star} sao</span>
              <span className="opacity-75">({count})</span>
            </button>
          );
        })}
      </div>

      {/* List */}
      {isLoading ? (
        <div className="py-10 text-center text-sm text-[var(--sf-muted)]">
          Đang tải đánh giá...
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
          {error}
        </div>
      ) : reviews.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--sf-line)] bg-[var(--sf-soft)]/60 p-8 text-center">
          <p className="text-sm font-medium text-[var(--sf-ink)]">
            {selectedRating
              ? `Chưa có đánh giá ${selectedRating} sao cho sản phẩm này.`
              : "Chưa có đánh giá nào cho sản phẩm này."}
          </p>
          <p className="mt-1 text-xs text-[var(--sf-muted)]">
            Khách hàng đã mua và hoàn thành đơn có thể để lại đánh giá trong mục Đơn hàng của tôi.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {reviews.map((review) => (
            <article
              key={review.id}
              className="rounded-2xl border border-[var(--sf-line)] bg-[var(--sf-panel)] p-5 flex flex-col gap-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[var(--sf-ink)]">
                      {review.user?.name || "Khách hàng"}
                    </span>
                    {review.isVerifiedPurchase && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 size={12} />
                        Đã mua hàng
                      </span>
                    )}
                    {review.editedAt && (
                      <span className="text-[11px] text-[var(--sf-muted)]">(Đã chỉnh sửa)</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {renderStars(review.rating, 14)}
                    <span className="text-xs text-[var(--sf-muted)]">
                      {formatDate(review.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              {review.comment && (
                <p className="text-sm leading-relaxed text-[var(--sf-ink)] whitespace-pre-line break-words [overflow-wrap:anywhere]">
                  {review.comment}
                </p>
              )}

              {review.shopReply && (
                <div className="mt-1 rounded-xl border border-[var(--sf-line)] bg-[var(--sf-soft)] p-3.5 flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--color-cafe-brand)]">
                      <MessageSquareText size={13} />
                      Phản hồi từ quán
                      {review.repliedBy?.name ? ` • ${review.repliedBy.name}` : ""}
                    </span>
                    {review.repliedAt && (
                      <span className="text-[11px] text-[var(--sf-muted)]">
                        {formatDate(review.repliedAt)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--sf-muted)] whitespace-pre-line break-words [overflow-wrap:anywhere]">
                    {review.shopReply}
                  </p>
                </div>
              )}
            </article>
          ))}

          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Trang trước
              </Button>
              <span className="text-xs font-semibold text-[var(--sf-muted)]">
                Trang {pagination.page} / {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              >
                Trang sau
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
