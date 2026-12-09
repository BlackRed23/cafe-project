import type { Product } from "../types/product.types";

export const isProductOutOfStock = (product: Product): boolean => {
  const quantity = product.inventory?.quantity ?? 0;
  const isActive = product.isActive !== false && product.is_active !== false;
  return !isActive || !!product.pendingDeleteUntil || !!product.deletedAt || product.canSell === false || quantity <= 0;
};

export const saleUnavailableMessage = (product: Product): string => {
  switch (product.saleUnavailableReason) {
    case "INSUFFICIENT_INGREDIENTS": return "Thiếu nguyên liệu" + (product.missingIngredients?.length ? ": " + product.missingIngredients.join(", ") : "");
    case "RECIPE_INVALID": return "Công thức chưa hợp lệ";
    case "STOCK_UNVERIFIED": return product.requiresRecipe ? "Cần đối chiếu tồn kho nguyên liệu" : "Cần đối chiếu tồn kho sản phẩm";
    case "CLASSIFICATION_REQUIRED": return "Chưa phân loại sản phẩm";
    default: return product.requiresRecipe ? "Chưa đủ nguyên liệu để pha chế" : "Hết hàng";
  }
};

export const sortProductsInStockFirst = (products: Product[]): Product[] => {
  return [...products].sort((a, b) => {
    const aOut = isProductOutOfStock(a);
    const bOut = isProductOutOfStock(b);
    if (aOut === bOut) return 0;
    return aOut ? 1 : -1;
  });
};
