export type AnalysisPurpose =
  | 'PACKAGED_INVENTORY_ANALYSIS'
  | 'PREPARED_INVENTORY_ANALYSIS'
  | 'PURCHASE_PROPOSAL';

export type InventoryAnalysisPurpose =
  | 'PACKAGED_INVENTORY_ANALYSIS'
  | 'PREPARED_INVENTORY_ANALYSIS';

export type InventoryAnalysisScope = 'PRODUCT' | 'INGREDIENT';

export type VerificationStatus = 'VERIFIED' | 'PARTIAL' | 'UNVERIFIED' | 'STALE';

export type InventoryAnalysisRuleCode =
  | 'OUT_OF_STOCK'
  | 'BELOW_THRESHOLD'
  | 'NEAR_THRESHOLD'
  | 'NEAR_EXPIRY'
  | 'EXPIRED_STOCK'
  | 'STOCKOUT_RISK'
  | 'LIMITING_INGREDIENT'
  | 'AFFECTED_PREPARED_PRODUCT'
  | 'RECIPE_INVALID'
  | 'RECIPE_MISSING'
  | 'INVENTORY_DISCREPANCY'
  | 'QUALITY_HOLD'
  | 'UNKNOWN_EXPIRY'
  | 'SAFE_STOCK'
  | 'DATA_STALE';

export type InventoryAnalysisSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';

export interface InventoryAnalysisEvidence {
  evidenceRef: string;
  kind:
    | 'PACKAGED_STOCK'
    | 'INGREDIENT_STOCK'
    | 'BATCH_EXPIRY'
    | 'DEMAND_FORECAST'
    | 'RECIPE_PRODUCIBILITY'
    | 'INVALID_RECIPE'
    | 'DISCREPANCY';
  itemId: string;
  itemName: string;
  itemType: 'PRODUCT' | 'INGREDIENT';
  sourceId: string;
  sourceVersion: string;
  rowVersion: number | null;
  movementCursor: string | null;
  readAt: string;
  provenance: 'BACKEND_ATTESTED';
  metrics: Record<string, unknown>;
}

export interface InventoryAnalysisFinding {
  id: string;
  itemId: string;
  itemName: string;
  itemType: 'PRODUCT' | 'INGREDIENT';
  ruleCode: InventoryAnalysisRuleCode;
  severity: InventoryAnalysisSeverity;
  titleVi: string;
  detailVi: string;
  verificationStatus: VerificationStatus;
  verificationReasonVi?: string;
  evidenceRefs: string[];
}

export interface InventoryAnalysisRecommendation {
  id: string;
  itemId: string;
  itemName: string;
  itemType: 'PRODUCT' | 'INGREDIENT';
  ruleCode: InventoryAnalysisRuleCode;
  actionVi: string;
  rationaleVi: string;
  verificationStatus: VerificationStatus;
  verificationReasonVi?: string;
  evidenceRefs: string[];
}

export interface InventoryAnalysisResult {
  analysisId: string;
  purpose: InventoryAnalysisPurpose;
  scope: InventoryAnalysisScope;
  graphId: string;
  analyzedAt: string;
  verificationStatus: VerificationStatus;
  findings: InventoryAnalysisFinding[];
  recommendations: InventoryAnalysisRecommendation[];
  evidence: InventoryAnalysisEvidence[];
  limitations: string[];
  auditRef: string;
  checkpointRef: string;
  summary?: {
    totalChecked: number;
    skippedSafe: number;
    analyzed: number;
    failed: number;
    invalidRecipeProducts: number;
    affectedPreparedProducts: number;
  };
}

export type InventoryAnalysisSessionPhase =
  | 'QUEUED'
  | 'RUNNING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED';

export type InventoryAnalysisItemState =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'REUSED'
  | 'SKIPPED_SAFE';

export interface InventoryAnalysisItemProgress {
  itemId: string;
  itemName: string;
  itemType: 'PRODUCT' | 'INGREDIENT';
  state: InventoryAnalysisItemState;
  verificationStatus?: VerificationStatus;
  graphId?: string;
  reused?: boolean;
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  fingerprint?: string;
  configHash?: string;
}

export interface InventoryAnalysisSessionStatus {
  running: boolean;
  session: null | {
    analysisSessionId: string;
    purpose: InventoryAnalysisPurpose;
    scope: InventoryAnalysisScope;
    phase: InventoryAnalysisSessionPhase;
    createdAt: number;
    finishedAt?: number;
    totalCount: number;
    checkedCount: number;
    analyzedCount: number;
    skippedSafeCount: number;
    failedCount: number;
    items: InventoryAnalysisItemProgress[];
    result?: InventoryAnalysisResult;
    warning?: string;
  };
}
