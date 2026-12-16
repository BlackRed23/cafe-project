import { apiClient, unwrapApiData } from "./client";
import type {
  AgentLog,
  AgentLogsQuery,
  AgentLogsResponse,
  AgentLogsPagination,
  AgentLogStatus,
  ScanInventoryRequest,
  ScanInventoryResponse,
} from "../types/agentLog.types";
import { fixVietnameseMojibakeText } from "../utils/textEncoding";

const FAILED_RESULTS = new Set(["FAILED", "ERROR", "SERVER_ERROR", "DATABASE_ERROR", "SMTP_ERROR", "INVALID_DATA"]);
const SKIPPED_RESULTS = new Set([
  "SKIPPED",
  "SKIPPED_DUPLICATE",
  "SKIPPED_DISABLED",
  "NO_SUPPLIER",
  "ACTIVE_PR_EXISTS",
  "AI_DISABLED",
  "ABOVE_THRESHOLD",
  "STOCK_OK",
]);
const SUCCESS_RESULTS = new Set(["CREATED_PURCHASE_REQUEST", "RECOMMENDED", "CONVERTED_TO_PR", "SUCCESS"]);

export const normalizeAgentLogStatus = (result?: string, errorMessage?: string): AgentLogStatus => {
  if (errorMessage) return "FAILED";

  const normalized = (result || "").toUpperCase();
  if (FAILED_RESULTS.has(normalized)) return "FAILED";
  if (normalized === "RUNNING") return "RUNNING";
  if (SKIPPED_RESULTS.has(normalized)) return "SKIPPED";
  if (SUCCESS_RESULTS.has(normalized)) return "SUCCESS";

  return "SUCCESS";
};

const parseAgentLogJsonField = (value: unknown) => {
  if (!value) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

const firstString = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return fixVietnameseMojibakeText(value).trim();
  }
  return undefined;
};

const cleanDisplayText = (value: unknown): string | undefined =>
  typeof value === "string" ? fixVietnameseMojibakeText(value) : undefined;

type AgentLogObject = Record<string, unknown>;
type RawAgentLog = Partial<AgentLog> & {
  reference_type?: string;
  reference_id?: string;
  source_type?: string;
  source_id?: string;
  product_id?: string;
  inventory_id?: string;
  triggered_at?: string;
  fallback_used?: boolean;
  data?: { description?: unknown };
};

type ScanInventoryWire = Omit<ScanInventoryResponse, "results"> & { results?: RawAgentLog[] };
type AgentLogsWire = { logs?: RawAgentLog[]; pagination?: AgentLogsPagination };

const normalizeAgentOutput = (output: AgentLogObject): AgentLogObject => {
  const next = { ...output };
  const message = cleanDisplayText(next.message);
  const errorMessage = cleanDisplayText(next.errorMessage);
  const description = cleanDisplayText(next.description);
  if (message !== undefined) next.message = message;
  if (errorMessage !== undefined) next.errorMessage = errorMessage;
  if (description !== undefined) next.description = description;

  if (next.notification && typeof next.notification === "object" && !Array.isArray(next.notification)) {
    const notification = { ...next.notification } as AgentLogObject;
    const title = cleanDisplayText(notification.title);
    const description = cleanDisplayText(notification.description);
    if (title !== undefined) notification.title = title;
    if (description !== undefined) notification.description = description;
    next.notification = notification;
  }

  return next;
};

const normalizeAgentLog = (log: RawAgentLog): AgentLog => {
  const input = (parseAgentLogJsonField(log?.input) || {}) as AgentLogObject;
  const parsedOutput = (parseAgentLogJsonField(log?.output) || {}) as AgentLogObject;
  const output = Object.keys(parsedOutput).length ? normalizeAgentOutput(parsedOutput) : parsedOutput;
  const result = firstString(log?.result, log?.status) || "";
  const errorMessage = firstString(log?.errorMessage, log?.error_message, log?.error);
  const referenceType = firstString(log?.referenceType, log?.reference_type);
  const referenceId = firstString(log?.referenceId, log?.reference_id);
  const purchaseRequestId =
    firstString(log?.purchaseRequestId, log?.purchase_request_id, output.purchaseRequestId) ||
    ((referenceType === "PurchaseRequest" || referenceType === "purchase_request") ? referenceId : undefined);

  const purchaseRequestCode = firstString(
    log?.purchaseRequestCode,
    output.requestNumber,
    output.purchaseRequestCode
  );

  return {
    ...log,
    id: String(log?.id || ""),
    action: firstString(log?.action) || "UNKNOWN",
    status: firstString(log?.status)
      ? (log.status as AgentLogStatus)
      : normalizeAgentLogStatus(result, errorMessage),
    result,
    reason: firstString(log?.reason, output.reason, input.reason, result),
    description: firstString(output?.description, output?.message, log?.description, log?.data?.description, log?.message, log?.reasoning) || "",
    message: firstString(output?.message, output?.description, log?.message, log?.description) || "",
    triggerType: firstString(log?.triggerType, input.triggerType, output.triggerType),
    sourceType: firstString(log?.sourceType, log?.source_type, input.sourceType, output.sourceType),
    sourceId: firstString(log?.sourceId, log?.source_id, input.sourceId, output.sourceId),
    productId: firstString(log?.productId, output.productId, input.productId, log?.product?.id),
    productName: firstString(log?.productName, output.productName, output.itemName, input.productName, log?.product?.name),
    inventoryId: firstString(log?.inventoryId, output.inventoryId, input.inventoryId),
    purchaseRequestId,
    purchaseRequestCode,
    purchase_request_id: purchaseRequestId,
    referenceType,
    referenceId,
    input: Object.keys(input).length ? input : log?.input ?? null,
    output: Object.keys(output).length ? output : log?.output ?? null,
    reasoning: firstString(log?.reasoning),
    error: firstString(log?.error),
    errorMessage,
    error_message: errorMessage,
    fallbackUsed: Boolean(log?.fallbackUsed ?? log?.fallback_used),
    createdAt: firstString(log?.createdAt, log?.created_at, log?.triggered_at) || "",
    created_at: firstString(log?.created_at, log?.createdAt, log?.triggered_at) || "",
  };
};

const cleanParams = (query?: AgentLogsQuery) => {
  if (!query) return undefined;

  const params: Record<string, string | number> = {};
  if (query.logId?.trim()) params.logId = query.logId.trim();
  if (query.page) params.page = query.page;
  if (query.limit) params.limit = query.limit;
  if (query.status) params.status = query.status;
  if (query.action?.trim()) params.action = query.action.trim();
  if (query.triggerType?.trim()) params.triggerType = query.triggerType.trim();
  if (query.productId?.trim()) params.productId = query.productId.trim();
  if (query.groupByScan) params.groupByScan = "true";
  if (query.scanSessionId?.trim()) params.scanSessionId = query.scanSessionId.trim();

  return Object.keys(params).length ? params : undefined;
};

export const agentLogsApi = {
  getAiPurchaseProposalStatus: async (sessionId?: string): Promise<import('../types/agentLog.types').PurchaseScanStatus> => {
    const response = await apiClient.get('/agent/ai-purchase-proposal', { timeout: 15000, params: { sessionId } });
    return unwrapApiData(response.data);
  },
  proposePurchases: async (): Promise<import('../types/agentLog.types').PurchaseScanStatus> => {
    const response = await apiClient.post('/agent/ai-purchase-proposal', {}, { timeout: 20000 });
    return unwrapApiData(response.data);
  },
  retryFailedPurchaseScan: async (sessionId: string): Promise<import('../types/agentLog.types').PurchaseScanStatus> => {
    const response = await apiClient.post(`/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/retry-failed`, {}, { timeout: 20000 });
    return unwrapApiData(response.data);
  },
  excludeFailedPurchaseScan: async (sessionId: string): Promise<import('../types/agentLog.types').PurchaseScanStatus> => {
    const response = await apiClient.post(`/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/exclude-failed`, {}, { timeout: 20000 });
    return unwrapApiData(response.data);
  },
  startInventoryAnalysis: async (
    purpose: import('../types/inventory-analysis.types').InventoryAnalysisPurpose
  ): Promise<import('../types/inventory-analysis.types').InventoryAnalysisSessionStatus> => {
    const endpoint = purpose === 'PACKAGED_INVENTORY_ANALYSIS'
      ? '/agent/inventory-analysis/packaged'
      : '/agent/inventory-analysis/prepared';
    const response = await apiClient.post(endpoint, {}, { timeout: 20000 });
    return unwrapApiData(response.data);
  },
  getInventoryAnalysisStatus: async (
    params: { purpose?: import('../types/inventory-analysis.types').InventoryAnalysisPurpose; sessionId?: string }
  ): Promise<import('../types/inventory-analysis.types').InventoryAnalysisSessionStatus> => {
    const response = await apiClient.get('/agent/inventory-analysis/status', { timeout: 15000, params });
    return unwrapApiData(response.data);
  },
  retryFailedInventoryAnalysis: async (
    sessionId: string
  ): Promise<import('../types/inventory-analysis.types').InventoryAnalysisSessionStatus> => {
    const response = await apiClient.post(`/agent/inventory-analysis/${encodeURIComponent(sessionId)}/retry-failed`, {}, { timeout: 20000 });
    return unwrapApiData(response.data);
  },
  scanInventory: async (payload: ScanInventoryRequest): Promise<ScanInventoryResponse> => {
    const response = await apiClient.post("/agent/scan-inventory", payload);
    const data = unwrapApiData<ScanInventoryWire>(response.data);

    return {
      ...data,
      results: Array.isArray(data?.results) ? data.results.map(normalizeAgentLog) : [],
      createdPurchaseRequests: Array.isArray(data?.createdPurchaseRequests) ? data.createdPurchaseRequests : [],
      agentWarning: firstString(data?.agentWarning),
    };
  },

  getAgentLogsResponse: async (query?: AgentLogsQuery): Promise<AgentLogsResponse> => {
    const response = await apiClient.get("/agent/logs", { params: cleanParams(query) });
    const data = unwrapApiData<AgentLogsWire>(response.data);
    const logs = Array.isArray(data?.logs) ? data.logs.map(normalizeAgentLog) : [];

    return {
      logs,
      pagination: data?.pagination,
    };
  },

  getAgentLogs: async (query?: AgentLogsQuery): Promise<AgentLog[]> => {
    const response = await agentLogsApi.getAgentLogsResponse(query);
    return response.logs;
  },
};
