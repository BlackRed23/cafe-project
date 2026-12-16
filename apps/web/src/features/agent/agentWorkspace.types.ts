/** The public projection of a legacy AgentExecution. No private Graph state. */
export type RunStatus = 'RUNNING' | 'WAITING_APPROVAL' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT' | 'CANCELLED';
export type ToolStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED_BY_PERMISSION' | 'SKIPPED';

export interface AgentRunSummary {
  runId: string;
  source: 'AGENT_EXECUTION';
  status: RunStatus;
  startedAt: string;
  completedAt: string | null;
  taskIdentity: { type: 'AGENT_EXECUTION'; id: string };
  ingredientIdentity: null;
  perceptionSummary: null;
  planningSteps: [];
  selectedTools: Array<{ stepNo: number; name: string; status: ToolStatus; selectionReason: null }>;
  selectionReasonsStatus: 'NOT_PERSISTED';
  dataQualityStatus: 'NOT_RECORDED';
  warnings: Array<'FALLBACK_USED' | 'AWAITING_HUMAN_REVIEW'>;
  approval: { state: 'PENDING_HUMAN' | 'NOT_RECORDED'; canApproveFromThisEndpoint: false };
  blocked: boolean;
  errorCode: string | null;
  messageVi: string;
  permittedActions: [];
}

export type AuditStatus = 'SUCCESS' | 'SKIPPED' | 'FAILED' | 'RUNNING' | 'UNAVAILABLE';
export interface AgentAuditEvent {
  id: string;
  action: string;
  status: AuditStatus;
  result: string | null;
  reason: string | null;
  createdAt: string | null;
  purchaseRequestId: string | null;
  itemName?: string | null;
  itemType?: 'INGREDIENT' | 'PRODUCT' | null;
  scanSessionId?: string | null;
  message?: string | null;
  scanSummary?: { scope: 'ALL' | 'INGREDIENT' | 'PRODUCT' | null; total: number;
    verified: number; failed: number; created: number | null; blocked: number | null } | null;
}

export interface AuditPage {
  logs: AgentAuditEvent[];
  pagination: { page: number; limit: number; total: number; totalPages: number } | null;
}

export interface ToolBusinessSummary {
  toolName: string;
  status: 'VERIFIED' | 'MISSING_DATA' | 'BLOCKED' | 'FAILED' | 'NOT_EXECUTED';
  resultSummary: string | null;
  reasonCode: string | null;
  originalReasonCode: string | null;
  evidenceVerified: boolean;
}

export type BusinessRunStatusCode =
  | 'NO_PURCHASE_NEEDED'
  | 'MISSING_SUPPLIER'
  | 'MISSING_FORECAST_DATA'
  | 'EXISTING_PR_SUFFICIENT'
  | 'EXISTING_PR_RECONCILE'
  | 'PROPOSAL_CREATED'
  | 'AWAITING_ADMIN_REVIEW'
  | 'LLM_INTERRUPTED'
  | 'TECHNICAL_FAILURE'
  | 'READONLY_COMPLETED';

export interface BusinessRunStatus {
  code: BusinessRunStatusCode;
  label: string;
  category: 'BUSINESS' | 'TECHNICAL';
}

/** Historical, server-projected Graph audit; no raw prompts or tool payloads. */
export interface WorkflowRunEvidence {
  graphId: string;
  scanSessionId: string;
  auditId: string;
  status: string;
  recordedAt: string;
  readOnly: boolean;
  checkpointDurable: boolean;
  replayCached: boolean;
  ingredients: Array<{ id: string; name: string | null }>;
  products?: Array<{ id: string; name: string | null }>;
  inventoryObservationOnly?: boolean;
  inventoryVerified?: boolean;
  completion?: { stage: string; tool: string | null; reason: string;
    reasonCode: string | null; originalReasonCode?: string | null; state: 'completed' | 'held' };
  businessStatus?: BusinessRunStatus;
  toolSummaries?: ToolBusinessSummary[];
  productEvidence?: Array<{ productId: string; inventoryId: string;
    physical: number; reserved: number; available: number; usable: number;
    minThreshold: number; unit: string; expired: number; batchCount: number;
    supplierCount: number; openPurchaseRequestCount: number }>;
  perception: Array<{ ingredientId: string; baseUnit: 'ml' | 'g' | 'piece'; physicalQuantity: string;
    reservedQuantity: string; availableQuantity: string; thresholdQuantity: string;
    batchCount?: number | null; eligibleBatchCount?: number | null;
    excludedQuantityByReason?: { expired: string; qualityHold: string };
    projectedDaysRemaining?: number | null; forecastConfidence?: 'LOW' | 'MEDIUM' | 'HIGH';
    demandWindowDays?: number; observedConsumptionMovements?: number;
    outstandingPurchaseRequests?: Array<{ id: string; status: 'PENDING' | 'APPROVED' | 'SENT' }> }>;
  reason: string | null;
  findings: string[];
  stockoutBeforeLeadTime?: boolean;
  events: Array<{ order: number; at: string; title: string; description: string; state: 'recorded' | 'held' | 'verified';
    tool: string | null; toolName?: string | null; reason: string | null; originalReasonCode?: string | null;
    attempt: number | null; durationMs: number | null;
    plannedTools: string[]; verifiedRead: boolean }>;
  selectedTool: string | null;
  llmReadVerified: boolean;
  registeredReads: number;
  planVerified: boolean;
  evaluated: boolean;
  decisionRecorded: boolean;
  auditRecorded: boolean;
  reconciliation?: { ingredientId: string; decision: 'ADMIN_REVIEW' | 'INCREASE' | 'DECREASE' | 'KEEP';
    grossDemandBase: string | null; outstandingBase: string | null; deltaBase: string | null;
    evidenceComplete: boolean; purchaseRequestIds: string[]; reasons: string[] } | null;
  recommendation: { status: 'HOLD' | 'NO_PURCHASE_NEEDED' | 'REVIEW_CANDIDATE'; reasons: string[];
    reviewWarnings?: string[];
    supplier?: { supplierId: string; name?: string | null; purchaseUnit: string; packSizeBase: string;
      minimumPacks: number; estimatedCostReference: string } | null;
    confirmed: { stockBase: string; targetBase: string; shortageBase: string; purchaseBase: string | null;
      purchasePacks?: number | null } | null } | null;
}

export interface WorkflowEvidencePage { runs: WorkflowRunEvidence[]; omitted: number }
export type DemandAnalysisKind = 'INGREDIENT' | 'PRODUCT';
export interface DemandAnalysis {
  kind: DemandAnalysisKind; id: string; name: string; sku: string; unit: string; asOf: string;
  stock: { physical: number; reserved: number; available: number | null; threshold: number; shortage: number | null };
  forecast: {
    cutoffAt: string; historyDays: number; horizonDays: 1;
    validationStatus: 'VALIDATED_ON_OBSERVED_USAGE' | 'INSUFFICIENT_DATA' | 'ANOMALY_REVIEW_REQUIRED' | 'HISTORY_UNVERIFIED' | 'HISTORY_TRUNCATED';
    selectedWindowDays: 7 | 14 | 30 | null; dailyRate: number | null;
    confidence: 'LOW' | 'MEDIUM'; observedDays30d: number; unknownDays30d: number; commonOrigins: number;
    candidates: Array<{ windowDays: 7 | 14 | 30; observedDays: number; unknownDays: number;
      observedQuantity: number; dailyRate: number | null; referenceDailyRate: number | null;
      metrics: { sampleCount: number; mae: number | null; wape: number | null; bias: number | null } }>;
  };
  daily: Array<{ day: string; quantity: number | null; movementCount: number; status: 'OBSERVED' | 'ZERO_OBSERVED' | 'UNKNOWN' }>;
  coverageDays: number | null; inboundConfirmed: number; otherOpenOrders: boolean;
  requests: Array<{ id: string; requestNumber: string; status: 'PENDING' | 'APPROVED' | 'SENT'; aiGenerated: boolean; notes: string | null }>;
  requestsTruncated: boolean; warnings: string[];
}
export interface WorkflowVerificationReceipt {
  state: 'MODE_UNAVAILABLE' | 'DISABLED' | 'BUSY' | 'COOLDOWN' | 'RECORDED' | 'NO_EVIDENCE' | 'UNCONFIRMED';
  graphId?: string;
  scanSessionId?: string;
  cooldownRemainingSeconds?: number;
}
