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
}

export interface AuditPage {
  logs: AgentAuditEvent[];
  pagination: { page: number; limit: number; total: number; totalPages: number } | null;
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
  perception: Array<{ ingredientId: string; baseUnit: 'ml' | 'g' | 'piece'; physicalQuantity: string;
    reservedQuantity: string; availableQuantity: string; thresholdQuantity: string;
    projectedDaysRemaining?: number | null; forecastConfidence?: 'LOW' | 'MEDIUM' | 'HIGH';
    demandWindowDays?: number; observedConsumptionMovements?: number;
    outstandingPurchaseRequests?: Array<{ id: string; status: 'PENDING' | 'APPROVED' | 'SENT' }> }>;
  reason: string | null;
  findings: string[];
  stockoutBeforeLeadTime?: boolean;
  events: Array<{ order: number; at: string; title: string; description: string; state: 'recorded' | 'held' | 'verified';
    tool: string | null; reason: string | null; attempt: number | null; durationMs: number | null;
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
export interface WorkflowVerificationReceipt {
  state: 'MODE_UNAVAILABLE' | 'DISABLED' | 'BUSY' | 'COOLDOWN' | 'RECORDED' | 'NO_EVIDENCE' | 'UNCONFIRMED';
  graphId?: string;
  scanSessionId?: string;
  cooldownRemainingSeconds?: number;
}
