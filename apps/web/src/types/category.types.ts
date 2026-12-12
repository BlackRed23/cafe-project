export type CategoryKind = "PRODUCT" | "INGREDIENT";

export interface Category {
  id: string;
  name: string;
  kind?: CategoryKind;
  description?: string | null;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
  productCount?: number;
  ingredientCount?: number;
  products?: { id: string; name: string; sku: string }[];
}

export interface StorefrontCategory {
  id: string;
  name: string;
  kind: "PRODUCT";
  description?: string | null;
  sortOrder?: number;
  activeProductCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateCategoryPayload {
  name: string;
  kind?: CategoryKind;
  description?: string | null;
  sortOrder?: number;
}

export interface UpdateCategoryPayload {
  name?: string;
  description?: string | null;
  sortOrder?: number;
}
