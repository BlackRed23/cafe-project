import type { PurchaseReconciliationProposal } from "./purchaseRequest.types";

export type InventoryStatus = "OK" | "WARNING" | "NEED_RESTOCK";

export type InventoryScanSeverity =
  | "STABLE"
  | "WATCH"
  | "LOW"
  | "URGENT"
  | "FAST_CONSUMPTION"
  | "DATA_ISSUE"
  | "ERROR";

export interface InventoryBatch {
  id: string;
  batchCode: string;
  quantity: number;
  expirationDate: string;
}

export interface Inventory {
  updatedAt?: string;
  batches?: InventoryBatch[];
  inventoryId?: string;
  sku?: string;
  productSku?: string;
  id: string;
  productId: string;
  product_id?: string;
  productName?: string;
  product_name?: string;
  categoryName?: string;
  category_name?: string;
  product?: {
    id: string;
    name: string;
    unit?: string;
    imageUrl?: string;
    sku?: string;
    requiresRecipe?: boolean | null;
    isActive?: boolean;
  };
  quantity: number;
  stock?: number;
  reservedStock?: number;
  reserved_stock?: number;
  availableStock?: number;
  available_stock?: number;
  minThreshold?: number | null;
  min_threshold?: number | null;
  minStock?: number | null;
  min_stock?: number | null;
  unit?: string;
  safetyStock?: number;
  leadTimeDemand?: number;
  recommendedThreshold?: number;
  hasOpenPurchaseRequest?: boolean;
  openPurchaseRequestId?: string;
  openPurchaseRequestCode?: string;
  openPurchaseRequestStatus?: string;
  openPurchaseRequestReconciliationState?:
    | "NONE"
    | "ANALYZING"
    | "CANCEL"
    | "DECREASE"
    | "INCREASE"
    | "KEEP"
    | "REVIEW"
    | "STALE";
  openPurchaseRequestProposal?: PurchaseReconciliationProposal | null;
  sellableQuantity?: number;
  productIsActive?: boolean;
  businessStatus?: 'ACTIVE' | 'DISCONTINUED';
  replenishmentEligible?: boolean;
}

type ReconcileFields = { requestId: string; itemId: string; batchId: string;
  expectedQuantity: number; actualQuantity: number; reason: string };
export type StockReconcileInput = ReconcileFields & (
  { kind: 'INGREDIENT'; expectedRowVersion: number } |
  { kind: 'PRODUCT'; expectedUpdatedAt: string }
);

export interface InventoryTransaction {
  id: string;
  productId: string;
  product_id?: string;
  productName?: string;
  productSku?: string;
  itemType?: "INGREDIENT" | "PRODUCT";
  unit?: string;
  batchCode?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  orderItemId?: string | null;
  saleProductId?: string | null;
  saleProductName?: string | null;
  saleQuantity?: number | null;
  saleUnit?: string | null;
  product?: {
    id: string;
    name: string;
    sku?: string;
    unit?: string;
  };
  type:
    | "IMPORT"
    | "ORDER"
    | "RESERVE"
    | "RELEASE"
    | "DEDUCT"
    | "CONSUME"
    | "WASTE"
    | "SIMULATE_SALE"
    | "RESTORE_SIMULATION"
    | "ADJUST"
    | "CANCEL"
    | "RETURN"
    | string;
  quantityChange?: number;
  quantity_change?: number;
  note?: string;
  createdAt?: string;
  created_at?: string;
  user?: {
    id: string;
    name: string;
    email: string;
  } | null;
}
