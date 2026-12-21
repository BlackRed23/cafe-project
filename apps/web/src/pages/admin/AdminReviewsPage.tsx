import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  History,
  MessageSquareReply,
  RefreshCw,
  Search,
  Star,
  X,
} from "lucide-react";
import { getReviewErrorMessage, reviewsApi } from "../../api/reviews.api";
import type {
  ProductReview,
  ReviewPagination,
  ReviewStatus,
} from "../../types/review.types";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { formatDate } from "../../utils/formatDate";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";

const STATUS_META: Record<ReviewStatus, { label: string; className: string }> = {
  PUBLISHED: {
    label: "Đang hiển thị",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  HIDDEN: {
    label: "Đã ẩn",
    className: "bg-rose-50 text-rose-700 border-rose-200",
  },
  PENDING: {
    label: "Chờ duyệt",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
};

const EMPTY_PAGINATION: ReviewPagination = {
  page: 1,
  limit: 20,
  total: 0,
  totalPages: 0,
};

const renderStars = (rating: number) => (
  <span className="inline-flex items-center gap-0.5" aria-label={`${rating} sao`}>
    {[1, 2, 3, 4, 5].map((s) => (
      <Star
        key={s}
        size={13}
        className={s <= rating ? "fill-amber-400 text-amber-400" : "text-slate-200"}
      />
    ))}
  </span>
);

export const AdminReviewsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const toast = useToast();

  // Filters
  const [statusFilter, setStatusFilter] = useState<ReviewStatus | "">("");
  const [ratingFilter, setRatingFilter] = useState<string>("");
  const [hasReplyFilter, setHasReplyFilter] = useState<"" | "true" | "false">("");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);

  // Data
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [pagination, setPagination] = useState<ReviewPagination>(EMPTY_PAGINATION);
  const [kpiReviews, setKpiReviews] = useState<ProductReview[]>([]);
  const [kpiTotal, setKpiTotal] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [replyTarget, setReplyTarget] = useState<ProductReview | null>(null);
  const [replyText, setReplyText] = useState("");
  const [isReplying, setIsReplying] = useState(false);

  const [moderateTarget, setModerateTarget] = useState<ProductReview | null>(null);
  const [moderateReason, setModerateReason] = useState("");
  const [isModerating, setIsModerating] = useState(false);

  const [historyTarget, setHistoryTarget] = useState<ProductReview | null>(null);

  const fetchReviews = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);

      const [filteredRes, snapshotRes] = await Promise.all([
        reviewsApi.getAdminReviews({
          status: statusFilter || undefined,
          rating: ratingFilter ? Number(ratingFilter) : undefined,
          hasReply:
            hasReplyFilter === ""
              ? undefined
              : hasReplyFilter === "true",
          search: appliedSearch || undefined,
          page,
          limit: 20,
        }),
        reviewsApi.getAdminReviews({ page: 1, limit: 100 }),
      ]);

      setReviews(filteredRes.reviews ?? []);
      setPagination(filteredRes.pagination ?? EMPTY_PAGINATION);
      setKpiReviews(snapshotRes.reviews ?? []);
      setKpiTotal(snapshotRes.pagination?.total ?? snapshotRes.reviews?.length ?? 0);
    } catch (err) {
      setError(getReviewErrorMessage(err, "Không thể tải danh sách đánh giá."));
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, ratingFilter, hasReplyFilter, appliedSearch, page]);

  useEffect(() => {
    let active = true;
    const loadReviews = async () => {
      try {
        const [filteredRes, snapshotRes] = await Promise.all([
          reviewsApi.getAdminReviews({
            status: statusFilter || undefined,
            rating: ratingFilter ? Number(ratingFilter) : undefined,
            hasReply:
              hasReplyFilter === ""
                ? undefined
                : hasReplyFilter === "true",
            search: appliedSearch || undefined,
            page,
            limit: 20,
          }),
          reviewsApi.getAdminReviews({ page: 1, limit: 100 }),
        ]);
        if (!active) return;
        setReviews(filteredRes.reviews ?? []);
        setPagination(filteredRes.pagination ?? EMPTY_PAGINATION);
        setKpiReviews(snapshotRes.reviews ?? []);
        setKpiTotal(snapshotRes.pagination?.total ?? snapshotRes.reviews?.length ?? 0);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(getReviewErrorMessage(err, "Không thể tải danh sách đánh giá."));
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadReviews();
    return () => {
      active = false;
    };
  }, [statusFilter, ratingFilter, hasReplyFilter, appliedSearch, page]);

  const kpis = useMemo(() => {
    const count = kpiReviews.length;
    const sum = kpiReviews.reduce((acc, r) => acc + r.rating, 0);
    const averageRating = count > 0 ? Number((sum / count).toFixed(2)) : 0;
    const lowRatingUnreplied = kpiReviews.filter(
      (r) => r.rating <= 2 && !r.shopReply,
    ).length;
    const hiddenCount = kpiReviews.filter((r) => r.status === "HIDDEN").length;

    return {
      averageRating,
      totalReviews: kpiTotal,
      lowRatingUnreplied,
      hiddenCount,
    };
  }, [kpiReviews, kpiTotal]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleResetFilters = () => {
    setStatusFilter("");
    setRatingFilter("");
    setHasReplyFilter("");
    setSearchInput("");
    setAppliedSearch("");
    setPage(1);
  };

  const openReplyModal = (review: ProductReview) => {
    setReplyTarget(review);
    setReplyText(review.shopReply ?? "");
  };

  const handleReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget || isReplying) return;
    const trimmed = replyText.trim();
    if (!trimmed) {
      toast.warning("Vui lòng nhập nội dung phản hồi.");
      return;
    }

    try {
      setIsReplying(true);
      await reviewsApi.replyToReview(replyTarget.id, { shopReply: trimmed });
      toast.success("Đã lưu phản hồi của quán.");
      setReplyTarget(null);
      setReplyText("");
      await fetchReviews();
    } catch (err) {
      toast.error(getReviewErrorMessage(err, "Không thể gửi phản hồi."));
    } finally {
      setIsReplying(false);
    }
  };

  const openModerateModal = (review: ProductReview) => {
    setModerateTarget(review);
    setModerateReason("");
  };

  const handleModerateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderateTarget || isModerating) return;
    const nextStatus: "PUBLISHED" | "HIDDEN" =
      moderateTarget.status === "HIDDEN" ? "PUBLISHED" : "HIDDEN";
    const trimmedReason = moderateReason.trim();

    if (nextStatus === "HIDDEN" && !trimmedReason) {
      toast.warning("Vui lòng nhập lý do khi ẩn đánh giá.");
      return;
    }

    try {
      setIsModerating(true);
      await reviewsApi.moderateReviewStatus(moderateTarget.id, {
        status: nextStatus,
        reason: trimmedReason || null,
      });
      toast.success(
        nextStatus === "HIDDEN"
          ? "Đã ẩn đánh giá và ghi nhật ký kiểm duyệt."
          : "Đã hiển thị lại đánh giá.",
      );
      setModerateTarget(null);
      setModerateReason("");
      await fetchReviews();
    } catch (err) {
      toast.error(getReviewErrorMessage(err, "Không thể cập nhật trạng thái đánh giá."));
    } finally {
      setIsModerating(false);
    }
  };

  const hasActiveFilters = Boolean(
    statusFilter || ratingFilter || hasReplyFilter || appliedSearch,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--admin-accent)]">
            Chăm sóc khách hàng
          </p>
          <h1 className="text-2xl font-bold text-[var(--admin-ink)] mt-0.5">
            Quản lý đánh giá khách hàng
          </h1>
          <p className="text-sm text-[var(--admin-muted)] mt-1">
            Theo dõi chất lượng sản phẩm, phản hồi khách hàng và kiểm duyệt nội dung đánh giá.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={fetchReviews}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 self-start sm:self-auto border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
        >
          <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
          Làm mới
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)]">
              Điểm trung bình
            </span>
            <Star size={18} className="fill-amber-400 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-3xl font-black text-[var(--admin-ink)]">
              {kpis.averageRating.toFixed(1)}
            </span>
            <span className="text-sm text-[var(--admin-muted)]">/ 5.0</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)]">
              Tổng đánh giá
            </span>
            <MessageSquareReply size={18} className="text-[var(--admin-accent)]" />
          </div>
          <div className="mt-2">
            <span className="text-3xl font-black text-[var(--admin-ink)]">{kpis.totalReviews}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setHasReplyFilter("false");
            setStatusFilter("");
            setRatingFilter("");
            setPage(1);
          }}
          className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 text-left shadow-xs hover:bg-[var(--admin-soft)] hover:border-[var(--admin-accent)] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[var(--admin-accent)]">
              1–2 sao chưa phản hồi
            </span>
            <AlertTriangle size={18} className="text-[var(--admin-accent)]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-black text-[var(--admin-ink)]">
              {kpis.lowRatingUnreplied}
            </span>
            <span className="text-[11px] font-semibold text-[var(--admin-primary)]">Lọc chưa trả lời →</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("HIDDEN");
            setHasReplyFilter("");
            setRatingFilter("");
            setPage(1);
          }}
          className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5 text-left shadow-xs hover:bg-[var(--admin-soft)] hover:border-rose-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-700">
              Đánh giá đang ẩn
            </span>
            <EyeOff size={18} className="text-rose-600" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-3xl font-black text-[var(--admin-ink)]">{kpis.hiddenCount}</span>
            <span className="text-[11px] font-semibold text-rose-700">Xem đã ẩn →</span>
          </div>
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <form onSubmit={handleSearchSubmit} className="md:col-span-5 flex gap-2">
            <div className="relative flex-1">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--admin-muted)]"
              />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm sản phẩm, khách hàng, mã đơn, nội dung..."
                className="w-full rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] pl-9 pr-3 py-2 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-primary)]/20"
              />
            </div>
            <Button type="submit" size="sm" className="bg-[var(--admin-primary)] hover:bg-[var(--admin-hover)] text-[var(--admin-on-primary)] border-none">
              Tìm
            </Button>
          </form>

          <select
            aria-label="Lọc theo trạng thái"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as ReviewStatus | "");
              setPage(1);
            }}
            className="md:col-span-2 rounded-xl border border-[var(--admin-line)] px-3 py-2 text-sm text-[var(--admin-ink)] bg-[var(--admin-panel)] focus:border-[var(--admin-primary)] focus:outline-none"
          >
            <option value="">Tất cả trạng thái</option>
            <option value="PUBLISHED">Đang hiển thị</option>
            <option value="HIDDEN">Đã ẩn</option>
            <option value="PENDING">Chờ duyệt</option>
          </select>

          <select
            aria-label="Lọc theo số sao"
            value={ratingFilter}
            onChange={(e) => {
              setRatingFilter(e.target.value);
              setPage(1);
            }}
            className="md:col-span-2 rounded-xl border border-[var(--admin-line)] px-3 py-2 text-sm text-[var(--admin-ink)] bg-[var(--admin-panel)] focus:border-[var(--admin-primary)] focus:outline-none"
          >
            <option value="">Tất cả số sao</option>
            <option value="5">5 sao</option>
            <option value="4">4 sao</option>
            <option value="3">3 sao</option>
            <option value="2">2 sao</option>
            <option value="1">1 sao</option>
          </select>

          <select
            aria-label="Lọc theo phản hồi"
            value={hasReplyFilter}
            onChange={(e) => {
              setHasReplyFilter(e.target.value as "" | "true" | "false");
              setPage(1);
            }}
            className="md:col-span-2 rounded-xl border border-[var(--admin-line)] px-3 py-2 text-sm text-[var(--admin-ink)] bg-[var(--admin-panel)] focus:border-[var(--admin-primary)] focus:outline-none"
          >
            <option value="">Tất cả phản hồi</option>
            <option value="false">Chưa phản hồi</option>
            <option value="true">Đã phản hồi</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="md:col-span-1 text-xs font-semibold text-[var(--admin-primary)] hover:text-[var(--admin-hover)] hover:underline text-left md:text-right cursor-pointer"
            >
              Xóa lọc
            </button>
          )}
        </div>
      </div>

      {/* Table / List */}
      <div className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="py-16">
            <Loading message="Đang tải danh sách đánh giá..." />
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-rose-700 bg-rose-50">{error}</div>
        ) : reviews.length === 0 ? (
          <div className="p-12 text-center text-sm text-[var(--admin-muted)]">
            Không có đánh giá nào phù hợp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--admin-line)] bg-[var(--admin-soft)]/50 text-[11px] font-bold uppercase tracking-wider text-[var(--admin-muted)]">
                  <th className="px-4 py-3">Sản phẩm / Đơn hàng</th>
                  <th className="px-4 py-3">Khách hàng</th>
                  <th className="px-4 py-3">Đánh giá & Nội dung</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--admin-line)]/50 text-sm">
                {reviews.map((review) => {
                  const statusMeta = STATUS_META[review.status];
                  const logCount = review.moderationLogs?.length ?? 0;

                  return (
                    <tr key={review.id} className="hover:bg-[var(--admin-soft)]/40 transition-colors align-top">
                      <td className="px-4 py-4 max-w-[220px]">
                        <p className="font-bold text-[var(--admin-ink)] break-words">
                          {review.product?.name || review.productId}
                        </p>
                        <p className="text-xs text-[var(--admin-muted)] mt-0.5">
                          Đơn #{review.orderId.slice(-8).toUpperCase()}
                        </p>
                        <p className="text-[11px] text-[var(--admin-muted)] mt-0.5">
                          {formatDate(review.createdAt)}
                        </p>
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        <p className="font-semibold text-[var(--admin-ink)]">
                          {review.user?.name || "Khách hàng"}
                        </p>
                        {review.isVerifiedPurchase && (
                          <span className="inline-block mt-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Đã mua hàng
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-4 min-w-[280px] max-w-[420px]">
                        <div className="flex items-center gap-2">
                          {renderStars(review.rating)}
                          <span className="text-xs font-bold text-[var(--admin-ink)]">
                            {review.rating}/5
                          </span>
                          {review.editedAt && (
                            <span className="text-[11px] text-[var(--admin-muted)]">(Đã sửa)</span>
                          )}
                        </div>
                        <p className="mt-1.5 text-[var(--admin-ink)] whitespace-pre-line break-words">
                          {review.comment || (
                            <span className="italic text-[var(--admin-muted)]">Không có nội dung nhận xét</span>
                          )}
                        </p>

                        {review.shopReply && (
                          <div className="mt-2.5 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-soft)]/50 p-2.5 text-xs">
                            <p className="font-bold text-[var(--admin-accent)]">
                              Phản hồi quán
                              {review.repliedBy?.name ? ` (${review.repliedBy.name})` : ""}
                              {review.repliedAt ? ` • ${formatDate(review.repliedAt)}` : ""}
                            </p>
                            <p className="mt-1 text-[var(--admin-ink)] whitespace-pre-line break-words">
                              {review.shopReply}
                            </p>
                          </div>
                        )}

                        {review.status === "HIDDEN" && review.hiddenReason && (
                          <p className="mt-2 text-xs text-rose-700">
                            <span className="font-semibold">Lý do ẩn:</span> {review.hiddenReason}
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openReplyModal(review)}
                            className="inline-flex items-center gap-1 text-xs border-[var(--admin-line)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
                          >
                            <MessageSquareReply size={13} />
                            {review.shopReply ? "Sửa phản hồi" : "Phản hồi"}
                          </Button>

                          {isAdmin && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openModerateModal(review)}
                              className={`inline-flex items-center gap-1 text-xs ${
                                review.status === "HIDDEN"
                                  ? "!border-emerald-600/50 !text-emerald-600 hover:!bg-emerald-500/15"
                                  : "!border-rose-500/50 !text-rose-500 hover:!bg-rose-500/15"
                              }`}
                            >
                              {review.status === "HIDDEN" ? (
                                <>
                                  <Eye size={13} /> Hiện lại
                                </>
                              ) : (
                                <>
                                  <EyeOff size={13} /> Ẩn
                                </>
                              )}
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setHistoryTarget(review)}
                            className="inline-flex items-center gap-1 text-xs border-[var(--admin-line)] text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
                            title="Xem lịch sử kiểm duyệt"
                          >
                            <History size={13} />
                            <span>{logCount}</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[var(--admin-line)] px-4 py-3 text-xs text-[var(--admin-muted)]">
            <span>
              Trang {pagination.page} / {pagination.totalPages} ({pagination.total} đánh giá)
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Trước
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Shop Reply Modal */}
      {replyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setReplyTarget(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[var(--admin-panel)] p-6 shadow-2xl border border-[var(--admin-line)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[var(--admin-ink)]">Phản hồi từ quán</h3>
                <p className="text-xs text-[var(--admin-muted)] mt-0.5">
                  {replyTarget.product?.name} • {replyTarget.user?.name} ({replyTarget.rating}★)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="rounded-lg p-1 text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)] transition-colors"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            {replyTarget.comment && (
              <div className="mb-4 rounded-xl bg-[var(--admin-paper)] p-3 text-xs text-[var(--admin-ink)] border border-[var(--admin-line)]">
                “{replyTarget.comment}”
              </div>
            )}

            <form onSubmit={handleReplySubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)] mb-1.5">
                  Nội dung phản hồi
                </label>
                <textarea
                  rows={4}
                  maxLength={1000}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder="Nhập lời cảm ơn hoặc phản hồi hỗ trợ khách hàng..."
                  className="w-full rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3.5 py-2.5 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-primary)]/20 resize-none"
                />
                <div className="mt-1 text-right text-[11px] text-[var(--admin-muted)]">
                  {replyText.length}/1000
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setReplyTarget(null)}
                  disabled={isReplying}
                  className="border-[var(--admin-line)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  isLoading={isReplying}
                  disabled={isReplying}
                  className="bg-[var(--admin-primary)] hover:bg-[var(--admin-hover)] text-[var(--admin-on-primary)] border-none"
                >
                  Lưu phản hồi
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hide / Show Moderation Modal */}
      {moderateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setModerateTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[var(--admin-panel)] p-6 shadow-2xl border border-[var(--admin-line)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[var(--admin-ink)]">
                  {moderateTarget.status === "HIDDEN"
                    ? "Hiển thị lại đánh giá"
                    : "Ẩn đánh giá khỏi cửa hàng"}
                </h3>
                <p className="text-xs text-[var(--admin-muted)] mt-0.5">
                  {moderateTarget.product?.name} • {moderateTarget.user?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModerateTarget(null)}
                className="rounded-lg p-1 text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)] transition-colors"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleModerateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-[var(--admin-muted)] mb-1.5">
                  Lý do kiểm duyệt {moderateTarget.status !== "HIDDEN" ? "(bắt buộc)" : "(tùy chọn)"}
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={moderateReason}
                  onChange={(e) => setModerateReason(e.target.value)}
                  placeholder={
                    moderateTarget.status === "HIDDEN"
                      ? "Ghi chú lý do hiển thị lại..."
                      : "Ví dụ: Nội dung spam, ngôn từ không phù hợp..."
                  }
                  className="w-full rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3.5 py-2.5 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-primary)]/20 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setModerateTarget(null)}
                  disabled={isModerating}
                  className="border-[var(--admin-line)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
                >
                  Hủy
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  isLoading={isModerating}
                  disabled={isModerating}
                  className={
                    moderateTarget.status === "HIDDEN"
                      ? "bg-[var(--admin-primary)] hover:bg-[var(--admin-hover)] text-[var(--admin-on-primary)] border-none"
                      : "bg-rose-700 hover:bg-rose-800 text-white border-none"
                  }
                >
                  {moderateTarget.status === "HIDDEN" ? "Xác nhận hiển thị" : "Xác nhận ẩn"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Moderation History Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setHistoryTarget(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[var(--admin-panel)] p-6 shadow-2xl border border-[var(--admin-line)] max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="text-lg font-bold text-[var(--admin-ink)]">Lịch sử kiểm duyệt</h3>
                <p className="text-xs text-[var(--admin-muted)] mt-0.5">
                  {historyTarget.product?.name} • {historyTarget.user?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="rounded-lg p-1 text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)] transition-colors"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 space-y-3">
              {!historyTarget.moderationLogs || historyTarget.moderationLogs.length === 0 ? (
                <p className="text-sm text-[var(--admin-muted)] text-center py-6">
                  Chưa có thao tác kiểm duyệt nào cho đánh giá này.
                </p>
              ) : (
                historyTarget.moderationLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--admin-ink)]">
                        {log.fromStatus} → {log.toStatus}
                      </span>
                      <span className="text-[var(--admin-muted)]">{formatDate(log.createdAt)}</span>
                    </div>
                    <p className="text-[var(--admin-muted)]">
                      Người thực hiện: <span className="font-mono text-[var(--admin-ink)]">{log.actorId}</span>
                    </p>
                    {log.reason && (
                      <p className="text-[var(--admin-ink)]">
                        Lý do: <span className="font-medium">{log.reason}</span>
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 flex justify-end">
              <Button variant="outline" size="sm" onClick={() => setHistoryTarget(null)} className="border-[var(--admin-line)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]">
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
