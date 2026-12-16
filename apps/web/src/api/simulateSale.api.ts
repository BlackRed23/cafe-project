import { apiClient, unwrapApiData } from "./client";

export type SimulationItem = { productId: string; quantity: number };
export type SellableSimulationProduct = { id: string; name: string; unit: string; requiresRecipe: boolean };
export type SimulationDay = { date: string; items: SimulationItem[] };
export type SimulationPreviewInput = { dates: string[]; items: SimulationItem[] } | {
  dates: string[];
  productCount: number;
  minQuantity: number;
  maxQuantity: number;
};
export type AllocationSummary = { productId: string; requestedQuantity: number; allocatedQuantity: number; initiallySellable: boolean };
export type SimulationPreviewDay = SimulationDay & { plannedProductIds: string[] };
export type SimulationPreview = { days: SimulationPreviewDay[]; allocations: AllocationSummary[]; totalQuantity: number };
export type SimulatedProduct = {
  productId: string;
  productName: string;
  inventoryId: string;
  transactionId: string;
  stockKind: "INGREDIENT" | "PRODUCT";
  simulatedDate: string;
  stockBefore: number;
  stockAfter: number;
  decreasedQuantity: number;
  ingredientIds?: string[];
  minThreshold?: number;
};
export type DailySimulationResult = { date: string; affectedProducts: SimulatedProduct[] };
export type SimulationResult = {
  scenarioId: string;
  dailyResults: DailySimulationResult[];
  totalQuantity: number;
};
export type PendingRestore = {
  productId: string;
  productName?: string;
  unit?: string;
  transactionId: string;
  decreasedQuantity: number;
  createdAt?: string;
};
export type RestoreItemStockSummary = {
  itemType: "PRODUCT" | "INGREDIENT";
  itemId: string;
  itemName: string;
  unit: string;
  stockBeforeRestore?: number;
  currentAvailable: number;
  minThreshold: number;
  valid: boolean;
  lowStock: boolean;
  expiryRisk: boolean;
  hasPendingPr: boolean;
  hasApprovedOrSentPr: boolean;
  hasActivePo: boolean;
  decision: "SUFFICIENT" | "QUALIFIED" | "INCONSISTENT" | "DISCONTINUED";
};
export type RestoreAgentEvaluation = {
  status: "SKIPPED_DISCONTINUED" | "STOCK_SUFFICIENT" | "NO_NEW_ANALYSIS" | "AGENT_DISABLED" | "DISPATCHED" | "VERIFICATION_FAILED";
  sourceId: string;
  batchId?: string;
  hasOpenPurchaseRequest?: boolean;
  hasApprovedOrPo?: boolean;
  hasExpiryRisk?: boolean;
  qualifiedCount?: number;
  skippedCount?: number;
  inconsistentCount?: number;
  itemSummaries?: RestoreItemStockSummary[];
  message: string;
};
export type RestoreResult = {
  coveredTransactionIds?: string[];
  transactionId: string;
  restoreTransactionId: string;
  productId: string;
  inventoryId: string;
  productName: string;
  productSku?: string;
  unit?: string;
  productIsActive?: boolean;
  stockKind?: "PRODUCT" | "INGREDIENT";
  ingredientIds?: string[];
  ledgerCount?: number;
  decreasedQuantity: number;
  stockBeforeRestore: number;
  restoredStock: number;
  restored: true;
  agentEvaluation?: RestoreAgentEvaluation;
};
export type RestoreBatchFailure = {
  transactionId: string;
  statusCode: number;
  error: string;
};
export type RestoreBatchResult = {
  batchId: string;
  requestedCount: number;
  succeededCount: number;
  failedCount: number;
  totalRestoredQuantity: number;
  ledgerCount: number;
  restored: RestoreResult[];
  failed: RestoreBatchFailure[];
  affectedProductIds: string[];
  affectedIngredientIds: string[];
  agentEvaluation: RestoreAgentEvaluation;
  durationMs: number;
};

const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;
const sumItems = (days: SimulationDay[]) => days.reduce(
  (sum, day) => sum + day.items.reduce((n, item) => n + item.quantity, 0), 0
);

export const simulateSaleApi = {
  getSellableProducts: async (): Promise<SellableSimulationProduct[]> => {
    const response = await apiClient.get("/simulate-sale/sellable-products");
    const data = unwrapApiData<{ products: SellableSimulationProduct[] }>(response.data);
    if (response.data?.success === false || !Array.isArray(data?.products) ||
        new Set(data.products.map(product => product.id)).size !== data.products.length ||
        data.products.some(product => !product.id || typeof product.name !== "string" ||
          typeof product.unit !== "string" || typeof product.requiresRecipe !== "boolean")) {
      throw new Error("Không xác nhận được danh sách sản phẩm đang bán.");
    }
    return data.products;
  },
  previewAllocation: async (payload: SimulationPreviewInput): Promise<SimulationPreview> => {
    const response = await apiClient.post("/simulate-sale/preview", payload);
    const data = unwrapApiData<SimulationPreview>(response.data);
    if (response.data?.success === false || !Array.isArray(data?.days) ||
        data.days.length !== payload.dates.length ||
        data.days.some((day, i) => day.date !== payload.dates[i] ||
          !Array.isArray(day.plannedProductIds) ||
          day.plannedProductIds.length > ("items" in payload ? payload.items.length : payload.productCount) ||
          new Set(day.plannedProductIds).size !== day.plannedProductIds.length ||
          day.plannedProductIds.some(id => typeof id !== "string" || !id) ||
          ("items" in payload && (day.plannedProductIds.length !== payload.items.length ||
            payload.items.some(item => !day.plannedProductIds.includes(item.productId)))) ||
          !Array.isArray(day.items) || day.items.length > ("items" in payload ? payload.items.length : payload.productCount) ||
          new Set(day.items.map(item => item.productId)).size !== day.items.length ||
          day.items.some(item => !item.productId || !positiveInteger(item.quantity) ||
            !day.plannedProductIds.includes(item.productId) ||
            ("items" in payload ? !payload.items.some(row => row.productId === item.productId && row.quantity >= item.quantity) :
              item.quantity > payload.maxQuantity))) ||
        !Array.isArray(data.allocations) ||
        new Set(data.allocations.map(row => row.productId)).size !== data.allocations.length ||
        data.allocations.some(row => !row.productId || !positiveInteger(row.requestedQuantity) ||
          typeof row.initiallySellable !== "boolean" ||
          !Number.isSafeInteger(row.allocatedQuantity) || row.allocatedQuantity < 0 ||
          row.allocatedQuantity > row.requestedQuantity ||
          row.allocatedQuantity !== data.days.reduce((total, day) =>
            total + (day.items.find(item => item.productId === row.productId)?.quantity ?? 0), 0)) ||
        data.totalQuantity !== sumItems(data.days) ||
        data.days.some(day => day.plannedProductIds.some(id => !data.allocations.some(row => row.productId === id))) ||
        data.totalQuantity !== data.allocations.reduce((sum, row) => sum + row.allocatedQuantity, 0) ||
        ("items" in payload && (data.allocations.length !== payload.items.length ||
          payload.items.some(item => !data.allocations.some(row =>
            row.productId === item.productId && row.requestedQuantity === item.quantity))))) {
      throw new Error("Phản hồi xem trước không đúng kịch bản yêu cầu.");
    }
    return data;
  },
  simulateSale: async (payload: { days: SimulationDay[]; note?: string }): Promise<SimulationResult> => {
    const response = await apiClient.post("/simulate-sale", payload);
    const data = unwrapApiData<SimulationResult>(response.data);
    if (response.data?.success === false || !data?.scenarioId || !Array.isArray(data.dailyResults) ||
        data.dailyResults.length !== payload.days.length ||
        data.dailyResults.some((day, i) => {
          const expected = payload.days[i];
          return !expected || day.date !== expected.date ||
            !Array.isArray(day.affectedProducts) || day.affectedProducts.length !== expected.items.length ||
            new Set(day.affectedProducts.map(row => row.productId)).size !== day.affectedProducts.length ||
            day.affectedProducts.some(row => !row.transactionId || row.simulatedDate !== day.date ||
              !["INGREDIENT", "PRODUCT"].includes(row.stockKind) ||
              !Number.isFinite(row.stockBefore) || !Number.isFinite(row.stockAfter) ||
              !expected.items.some(item => item.productId === row.productId && item.quantity === row.decreasedQuantity));
        }) || data.totalQuantity !== sumItems(payload.days)) {
      throw new Error("Chưa xác minh được kết quả ghi kho. Hãy đối soát giao dịch trước khi chạy lại.");
    }
    return data;
  },
  restoreSimulation: async (transactionId: string): Promise<RestoreResult> => {
    const response = await apiClient.post(`/simulate-sale/${encodeURIComponent(transactionId)}/restore`);
    const result = unwrapApiData<RestoreResult>(response.data);
    if (response.data?.success === false || result?.restored !== true ||
        result.transactionId !== transactionId || !result.restoreTransactionId) {
      throw new Error("Chưa xác minh được kết quả khôi phục. Cần tải lại và đối soát giao dịch.");
    }
    return result;
  },
  restoreSimulationBatch: async (payload: { transactionIds?: string[]; scenarioId?: string }): Promise<RestoreBatchResult> => {
    const response = await apiClient.post("/simulate-sale/restore-batch", payload);
    const result = unwrapApiData<RestoreBatchResult>(response.data);
    if (response.data?.success === false || !result?.batchId || !Array.isArray(result.restored) || !Array.isArray(result.failed)) {
      throw new Error("Chưa xác minh được kết quả khôi phục theo nhóm. Cần tải lại và đối soát giao dịch.");
    }
    return result;
  },
  getPendingRestore: async (): Promise<{ pendingRestores: PendingRestore[] }> => {
    const response = await apiClient.get("/simulate-sale/pending-restore");
    const data = unwrapApiData<{ pendingRestores: PendingRestore[] }>(response.data);
    if (response.data?.success === false || !Array.isArray(data?.pendingRestores)) {
      throw new Error("Không xác nhận được danh sách giao dịch chờ khôi phục.");
    }
    return data;
  }
};
