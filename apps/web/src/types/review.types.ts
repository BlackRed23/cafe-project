export type ReviewStatus = "PENDING" | "PUBLISHED" | "HIDDEN";

export interface ReviewAuthor {
  id: string;
  name: string;
  avatar?: string | null;
}

export interface ReviewProductInfo {
  id: string;
  name: string;
  imageUrl?: string | null;
}

export interface ReviewReplier {
  id: string;
  name: string;
}

export interface ReviewModerationLog {
  id: string;
  reviewId: string;
  actorId: string;
  fromStatus: ReviewStatus;
  toStatus: ReviewStatus;
  reason?: string | null;
  createdAt: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  orderId: string;
  orderItemId: string;
  userId: string;
  rating: number;
  comment?: string | null;
  status: ReviewStatus;
  isVerifiedPurchase: boolean;
  shopReply?: string | null;
  repliedById?: string | null;
  repliedAt?: string | null;
  hiddenReason?: string | null;
  editedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  user?: ReviewAuthor | null;
  product?: ReviewProductInfo | null;
  repliedBy?: ReviewReplier | null;
  moderationLogs?: ReviewModerationLog[];
}

export interface ReviewSummary {
  averageRating: number;
  totalReviews: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

export interface ReviewPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ProductReviewsResponse {
  reviews: ProductReview[];
  summary: ReviewSummary;
  pagination: ReviewPagination;
}

export interface ReviewableOrderItem {
  orderItemId: string;
  orderId: string;
  orderStatus: string;
  orderedAt: string;
  productId: string;
  productName: string;
  productImageUrl?: string | null;
  quantity: number;
  price: number;
}

export interface CreateReviewPayload {
  orderItemId: string;
  rating: number;
  comment?: string | null;
}

export interface UpdateReviewPayload {
  rating?: number;
  comment?: string | null;
}

export interface AdminReviewsFilters {
  status?: ReviewStatus;
  rating?: number;
  productId?: string;
  hasReply?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AdminReviewsResponse {
  reviews: ProductReview[];
  pagination: ReviewPagination;
}

export interface ModerateReviewStatusPayload {
  status: "PUBLISHED" | "HIDDEN";
  reason?: string | null;
}

export interface ModerateReviewStatusResponse {
  review: ProductReview;
  moderationLog: ReviewModerationLog;
}

export interface ReplyReviewPayload {
  shopReply: string;
}
