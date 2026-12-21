import React, { useState } from "react";
import { Star, X } from "lucide-react";
import { getReviewErrorMessage, reviewsApi } from "../../api/reviews.api";
import type { ProductReview } from "../../types/review.types";
import { Button } from "../../components/common/Button";
import { useToast } from "../../contexts/ToastContext";

export interface ReviewModalTarget {
  orderItemId: string;
  productName: string;
  existingReview?: ProductReview | null;
}

interface ReviewModalProps {
  target: ReviewModalTarget | null;
  onClose: () => void;
  onSaved: (review: ProductReview) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: "Rất không hài lòng",
  2: "Chưa hài lòng",
  3: "Bình thường",
  4: "Hài lòng",
  5: "Tuyệt vời",
};

export const ReviewModal: React.FC<ReviewModalProps> = ({ target, onClose, onSaved }) => {
  if (!target) return null;

  return (
    <ReviewModalContent
      key={`${target.orderItemId}:${target.existingReview?.id ?? "new"}`}
      target={target}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
};

interface ReviewModalContentProps {
  target: ReviewModalTarget;
  onClose: () => void;
  onSaved: (review: ProductReview) => void;
}

const ReviewModalContent: React.FC<ReviewModalContentProps> = ({ target, onClose, onSaved }) => {
  const toast = useToast();
  const [rating, setRating] = useState<number>(target.existingReview?.rating ?? 5);
  const [hoveredRating, setHoveredRating] = useState<number | null>(null);
  const [comment, setComment] = useState<string>(target.existingReview?.comment ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isEditMode = Boolean(target.existingReview);
  const activeStar = hoveredRating ?? rating;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    try {
      setIsSubmitting(true);
      const saved = isEditMode && target.existingReview
        ? await reviewsApi.updateReview(target.existingReview.id, {
            rating,
            comment: comment.trim() || null,
          })
        : await reviewsApi.createReview({
            orderItemId: target.orderItemId,
            rating,
            comment: comment.trim() || null,
          });
      toast.success(isEditMode ? "Đã cập nhật đánh giá của bạn." : "Cảm ơn bạn đã đánh giá sản phẩm!");
      onSaved(saved);
      onClose();
    } catch (err) {
      toast.error(getReviewErrorMessage(err, "Không thể lưu đánh giá. Vui lòng thử lại."));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-[var(--color-cafe-line)] font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 id="review-modal-title" className="text-lg font-bold text-[var(--color-cafe-ink)]">
              {isEditMode ? "Chỉnh sửa đánh giá" : "Đánh giá sản phẩm"}
            </h3>
            <p className="text-xs text-[var(--color-cafe-muted)] mt-0.5 line-clamp-2">{target.productName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-xl p-1.5 text-[var(--color-cafe-muted)] hover:bg-[var(--color-cafe-paper)] hover:text-[var(--color-cafe-ink)] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="flex flex-col items-center gap-2 rounded-2xl bg-[var(--color-cafe-paper)] border border-[var(--color-cafe-line)]/60 p-4">
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onMouseEnter={() => setHoveredRating(star)}
                  onMouseLeave={() => setHoveredRating(null)}
                  onClick={() => setRating(star)}
                  aria-label={`Chọn ${star} sao`}
                  className="p-1 transition-transform hover:scale-110 focus:outline-none cursor-pointer"
                >
                  <Star
                    size={28}
                    className={
                      star <= activeStar
                        ? "fill-amber-400 text-amber-400"
                        : "text-[var(--color-cafe-line)]"
                    }
                  />
                </button>
              ))}
            </div>
            <span className="text-xs font-semibold text-[var(--color-cafe-brand)]">
              {RATING_LABELS[activeStar]} ({activeStar}/5 sao)
            </span>
          </div>

          <div>
            <label
              htmlFor="review-comment"
              className="block text-xs font-bold uppercase tracking-wider text-[var(--color-cafe-muted)] mb-1.5"
            >
              Nhận xét của bạn (tùy chọn)
            </label>
            <textarea
              id="review-comment"
              rows={4}
              maxLength={1000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Chia sẻ trải nghiệm về hương vị, chất lượng phục vụ..."
              className="w-full rounded-2xl border border-[var(--color-cafe-line)] px-3.5 py-2.5 text-sm text-[var(--color-cafe-ink)] placeholder:text-[var(--color-cafe-muted)] focus:border-[var(--color-cafe-brand)] focus:outline-none focus:ring-2 focus:ring-[var(--color-cafe-brand)]/20 resize-none"
            />
            <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--color-cafe-muted)]">
              <span>{isEditMode ? "Bạn chỉ có thể chỉnh sửa đánh giá tối đa 1 lần trong 7 ngày." : "Đánh giá gắn huy hiệu Đã mua hàng."}</span>
              <span>{comment.length}/1000</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
              Hủy
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isSubmitting}
              disabled={isSubmitting}
              className="bg-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand-hover)] text-white border-none transition-colors"
            >
              {isEditMode ? "Lưu chỉnh sửa" : "Gửi đánh giá"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
