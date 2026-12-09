export interface Supplier {
  id: string;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  status?: string;
  shippingFee?: number | null;
  minimumOrderValue?: number | null;
  freeShippingThreshold?: number | null;
  neverFreeShipping?: boolean;
  paymentTerms?: string | null;
}

export interface SupplierProduct {
  termsBasis?: "PURCHASE_UNIT";
  id: string;
  supplierId: string;
  supplier_id?: string;
  supplier?: Supplier;
  productId: string;
  product_id?: string;
  importPrice?: number;
  ingredientId?: string;
  productName?: string;
  purchasePrice?: number;
  price?: number;
  leadTimeDays?: number;
  isPreferred?: boolean;
  import_price?: number;
  minOrderQuantity?: number;
  min_order_quantity?: number;
  leadTime?: number;
  lead_time?: number;
  priorityScore?: number;
  priority_score?: number;
  purchaseUnit?: string | null;
  purchase_unit?: string | null;
  conversionQuantity?: number | null;
  conversion_quantity?: number | null;
  conversionTargetUnit?: string | null;
  conversion_target_unit?: string | null;
}

export interface SupplierTermsSuggestion {
  supplierId: string; itemId: string; baseUnit: string;
  state: "SUGGESTED" | "NO_EVIDENCE" | "DISABLED" | "UNAVAILABLE";
  suggestion?: { source: "SAVED_MAPPING" | "RECEIVED_ORDER"; reference: string; capturedAt: string;
    purchaseUnit: string; conversionQuantity: number; conversionTargetUnit: string;
    price: number; minOrderQuantity: number | null; leadTimeDays: number | null };
}

export type SupplyEvidenceInput =
  | { kind: "POLICY"; minimumShelfLifeDays: number; evidenceReference: string }
  | { kind: "CONFIRMATION"; availablePacks: number; deliveryAt: string | null;
      validUntil: string; minimumShelfLifeDays: number | null; evidenceReference: string };

export interface SupplierSupplyEvidence {
  mapping: { mappingId: string; itemType: "INGREDIENT" | "PRODUCT"; purchaseUnit: string | null;
    conversionQuantity: number; baseUnit: string; active: boolean; mappingUpdatedAt: string };
  policy: { minimumShelfLifeDays: number; recordedAt: string } | null;
  confirmation: { availablePacks: number; deliveryAt: string | null; validUntil: string;
    minimumShelfLifeDays: number | null; recordedAt: string; source: "ADMIN_RECORDED"; externallyVerified: false } | null;
  expiredOrPastDelivery: boolean;
  history: Array<{ id: string; kind: "POLICY" | "CONFIRMATION"; minimumShelfLifeDays: number | null;
    availablePacks: number | null; deliveryAt: string | null; validUntil: string | null;
    evidenceReference: string; recordedAt: string; mappingUpdatedAt: string }>;
}
