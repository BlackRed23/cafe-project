/**
 * Shared Category types — dùng chung giữa frontend và backend.
 * Khớp với Prisma schema: Category { id, name, kind, description, sortOrder, createdAt, updatedAt }
 */

export type CategoryKind = 'PRODUCT' | 'INGREDIENT';

export type CategoryProductPreview = {
  id: string;
  name: string;
  sku: string;
};

export type Category = {
  id: string;
  name: string;
  kind: CategoryKind;
  description: string | null;
  sortOrder: number;
  createdAt: string | Date;
  updatedAt: string | Date;
  productCount?: number;
  ingredientCount?: number;
  products?: CategoryProductPreview[];
};

export type StorefrontCategory = {
  id: string;
  name: string;
  kind: 'PRODUCT';
  description: string | null;
  sortOrder: number;
  activeProductCount: number;
  createdAt: string | Date;
  updatedAt: string | Date;
};

export type CreateCategoryPayload = {
  name: string;
  kind?: CategoryKind;
  description?: string | null;
  sortOrder?: number;
};

export type UpdateCategoryPayload = {
  name?: string;
  description?: string | null;
  sortOrder?: number;
};
