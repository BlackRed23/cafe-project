export const ALLOWED_PRODUCT_UNITS = ["gói", "hộp", "thùng", "bao", "kg", "gram", "chai"] as const;

export type ProductUnit = (typeof ALLOWED_PRODUCT_UNITS)[number];

// Units sold to customers; supplier purchasing units remain unchanged.
export const ALLOWED_SALE_UNITS = [...ALLOWED_PRODUCT_UNITS, "ly", "lon", "cái"] as const;
export type SaleUnit = (typeof ALLOWED_SALE_UNITS)[number];

export const isAllowedSaleUnit = (unit?: string | null): unit is SaleUnit =>
  Boolean(unit && ALLOWED_SALE_UNITS.includes(unit as SaleUnit));

export const isAllowedProductUnit = (unit?: string | null): unit is ProductUnit =>
  Boolean(unit && ALLOWED_PRODUCT_UNITS.includes(unit as ProductUnit));
