import { apiClient, unwrapApiField, unwrapApiList } from "./client";
import type {
  Category,
  CategoryKind,
  CreateCategoryPayload,
  StorefrontCategory,
  UpdateCategoryPayload,
} from "../types/category.types";

export const categoriesApi = {
  getCategories: async (params?: { kind?: CategoryKind; search?: string }): Promise<Category[]> => {
    const query: Record<string, string> = {
      kind: params?.kind ?? "PRODUCT",
    };
    if (params?.search && params.search.trim()) {
      query.search = params.search.trim();
    }
    const response = await apiClient.get("/categories", { params: query });
    return unwrapApiList<Category>(response.data, "categories");
  },

  getStorefrontCategories: async (): Promise<StorefrontCategory[]> => {
    const response = await apiClient.get("/categories/storefront");
    return unwrapApiList<StorefrontCategory>(response.data, "categories");
  },

  getCategoryById: async (id: string): Promise<Category> => {
    const response = await apiClient.get(`/categories/${id}`);
    return unwrapApiField<Category>(response.data, "category");
  },

  createCategory: async (payload: CreateCategoryPayload): Promise<Category> => {
    const response = await apiClient.post("/categories", payload);
    return unwrapApiField<Category>(response.data, "category");
  },

  updateCategory: async (id: string, payload: UpdateCategoryPayload): Promise<Category> => {
    const response = await apiClient.put(`/categories/${id}`, payload);
    return unwrapApiField<Category>(response.data, "category");
  },

  deleteCategory: async (id: string): Promise<void> => {
    await apiClient.delete(`/categories/${id}`);
  },
};
