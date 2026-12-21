import { apiClient, unwrapApiData, unwrapApiField, unwrapApiList } from "./client";
import type {
  AdminReviewsFilters,
  AdminReviewsResponse,
  CreateReviewPayload,
  ModerateReviewStatusPayload,
  ModerateReviewStatusResponse,
  ProductReview,
  ProductReviewsResponse,
  ReplyReviewPayload,
  ReviewableOrderItem,
  UpdateReviewPayload,
} from "../types/review.types";

export const getReviewErrorMessage = (
  error: unknown,
  fallback = "Thao tác đánh giá thất bại.",
): string => {
  if (error && typeof error === "object") {
    const friendly = (error as { friendlyMessage?: unknown }).friendlyMessage;
    if (typeof friendly === "string" && friendly.trim()) return friendly;
    const responseMessage = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
    if (typeof responseMessage === "string" && responseMessage.trim()) return responseMessage;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
};

export const reviewsApi = {
  getProductReviews: async (
    productId: string,
    params?: { rating?: number; page?: number; limit?: number },
  ): Promise<ProductReviewsResponse> => {
    const query: Record<string, string | number> = {};
    if (params?.rating !== undefined) query.rating = params.rating;
    if (params?.page !== undefined) query.page = params.page;
    if (params?.limit !== undefined) query.limit = params.limit;

    const response = await apiClient.get(`/products/${encodeURIComponent(productId)}/reviews`, {
      params: Object.keys(query).length > 0 ? query : undefined,
    });
    return unwrapApiData<ProductReviewsResponse>(response.data);
  },

  createReview: async (payload: CreateReviewPayload): Promise<ProductReview> => {
    const response = await apiClient.post("/reviews", payload);
    return unwrapApiField<ProductReview>(response.data, "review");
  },

  updateReview: async (reviewId: string, payload: UpdateReviewPayload): Promise<ProductReview> => {
    const response = await apiClient.patch(`/reviews/${encodeURIComponent(reviewId)}`, payload);
    return unwrapApiField<ProductReview>(response.data, "review");
  },

  getMyReviewableItems: async (): Promise<ReviewableOrderItem[]> => {
    const response = await apiClient.get("/me/reviewable-items");
    return unwrapApiList<ReviewableOrderItem>(response.data, "items");
  },

  getAdminReviews: async (filters?: AdminReviewsFilters): Promise<AdminReviewsResponse> => {
    const params: Record<string, string | number> = {};
    if (filters?.status) params.status = filters.status;
    if (filters?.rating !== undefined) params.rating = filters.rating;
    if (filters?.productId) params.productId = filters.productId;
    if (typeof filters?.hasReply === "boolean") {
      params.hasReply = filters.hasReply ? "true" : "false";
    }
    if (filters?.search?.trim()) params.search = filters.search.trim();
    if (filters?.page !== undefined) params.page = filters.page;
    if (filters?.limit !== undefined) params.limit = filters.limit;

    const response = await apiClient.get("/admin/reviews", {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return unwrapApiData<AdminReviewsResponse>(response.data);
  },

  moderateReviewStatus: async (
    reviewId: string,
    payload: ModerateReviewStatusPayload,
  ): Promise<ModerateReviewStatusResponse> => {
    const response = await apiClient.patch(
      `/admin/reviews/${encodeURIComponent(reviewId)}/status`,
      payload,
    );
    return unwrapApiData<ModerateReviewStatusResponse>(response.data);
  },

  replyToReview: async (
    reviewId: string,
    payload: ReplyReviewPayload,
  ): Promise<ProductReview> => {
    const response = await apiClient.post(
      `/admin/reviews/${encodeURIComponent(reviewId)}/reply`,
      payload,
    );
    return unwrapApiField<ProductReview>(response.data, "review");
  },
};
