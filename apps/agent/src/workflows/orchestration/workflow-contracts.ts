import type { ToolAuthorization, UnifiedToolRegistry } from '../../tools/registry/tool-registry';
import type { InventoryRow, PurchaseProposal, ReplenishmentPlan, SupplierQuote } from '../planning/replenishment';
import type { DynamicToolName, DynamicToolPlan, ToolChoicePolicy } from '../planning/dynamic-plan';
import type { ProposalReviewReference, ProposalReviewObservation } from '../../integrations/backend/proposal-review';
import type { PerceptionContext } from '../perception/inventory-perception';
import type { BackendRiskEvidence } from '../../integrations/backend/risk-evidence';
import type { D4Context, D4Recommendation } from '../planning/d4-purchasing-intelligence';
export type GraphPurchaseReference = ProposalReviewReference & { proposalId: string };

export type LegacyTool = 'inventory.read' | 'inventory.recommend' | 'purchase.create';
export type LegacyStep = { tool: LegacyTool; input: PurchaseProposal | null };
export type ToolName = LegacyTool | ReplenishmentPlan[number]['tool'];
export type PurchaseCommand = { actorId: string; key: string; scope: string; versions: Record<string, string> };
export type PurchaseResult = { status: number; body: unknown };
export type PurchaseReceiptProof = { key: string; requestHash: string };
export type Plan = LegacyStep[] | ReplenishmentPlan;
export interface BusinessPort extends ToolAuthorization {
    toolRegistry?: UnifiedToolRegistry;
    sourceVersions(actorId: string, proposals: PurchaseProposal[]): Promise<Record<string, string>>;
    atomic<T>(work: (business: BusinessPort, onCommit: (publish: () => void) => void, onFinish: (finish: () => void) => void) => Promise<T>): Promise<T>;
    inventory(actorId: string): Promise<InventoryRow[]>;
    recommendInventory(actorId: string, snapshot?: InventoryRow[]): Promise<unknown[]>;
    /** Optional authoritative lot-aware perception before planning; READ only. */
    perceiveInventory?(actorId: string, snapshot: InventoryRow[]): Promise<PerceptionContext[]>;
    /** Optional authoritative Backend READ projection. Never an approval token. */
    demandRisk?(actorId: string, inventory: InventoryRow[]): Promise<string[] | BackendRiskEvidence>;
    /** Authoritative current source cursor for ACT read dispatch (READ-only). */
    actSourceVersion?(actorId: string, ingredientId: string): Promise<string>;
    /** Observe Backend-authoritative AI18 revision only: no approve/reject/execute method. */
    inspectProposal?(actorId: string, reference: ProposalReviewReference): Promise<ProposalReviewObservation>;
    /** Opt-in production Graph proposal writer. It is NOT a purchasing grant. */
    createD4Proposal?(actorId: string, graphId: string,
        context: D4Context, recommendation: D4Recommendation): Promise<GraphPurchaseReference>;
    /** Backend performs final active ADMIN, exact revision and source rechecks. */
    executeD4ApprovedProposal?(actorId: string, graphId: string,
        reference: GraphPurchaseReference): Promise<{ purchaseRequestId: string }>;
    purchaseQuotes?(actorId: string, supplierId: string): Promise<(SupplierQuote | undefined)[]>;
    createPurchase(command: PurchaseCommand, proposal: PurchaseProposal): Promise<PurchaseResult>;
    purchaseReceipt(command: PurchaseCommand, proposal: PurchaseProposal): Promise<(PurchaseReceiptProof & { response: PurchaseResult }) | undefined>;
}
export type MemoryEvidence = { memoryId: string; executionIds: string[]; evaluationIds: string[]; tool: ToolName; relevance: number; confidence: number };
export type PlanningContext = { trust: 'untrusted-evidence-only'; evidence: MemoryEvidence[]; maxTokens: 2048 };
export type InventoryTool = 'inventory.read' | 'inventory.recommend';
export type MemoryDecisionProof = {
    kind: 'MOCK_INVENTORY_SELECTION'; stepIndex: 0; selectedTool: InventoryTool;
    alternativeTool: InventoryTool; without: 'ALL_HINTS' | 'SELECTED_HINT';
};
export type MemoryAttribution = { memoryId: string; presented?: boolean; status: 'USED' | 'UNUSED' | 'UNKNOWN'; proof?: MemoryDecisionProof };
export type PlanningEvidence = { evidence: MemoryEvidence[]; attribution?: MemoryAttribution[]; decision: Plan };

export interface LLMProvider {
    plan(
        prompt: string,
        context?: PlanningContext
    ): Promise<Plan>;

    planDynamic?(
        prompt: string,
        tools: {
            name: DynamicToolName;
            purpose: string;
            boundInput?: unknown;
        }[],
        context: { toolChoicePolicy: ToolChoicePolicy; onDiagnostic?: (event: import('../../integrations/llm/native-tool-planner').NativePlannerDiagnostic) => void }
    ): Promise<DynamicToolPlan>;
}


export type Execution = { id: string; actorId: string; status: 'PLANNED' | 'AWAITING_APPROVAL' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'CANCELLED'; plan: Plan; hash: string; revision: string; revisions: { revision: string; hash: string; plan: Plan }[]; versions: Record<string, string>; spent: number; reserved: number; budget: number; result: unknown[]; planning?: PlanningEvidence; outcome?: { verified: boolean; evaluationIds: string[] } };
export type Approval = { id: string; executionId: string; approverId: string; hash: string; expiresAt: string; revoked: boolean; consumed: boolean };
export type Memory = { id: string; ownerId: string; text: string; learned: boolean; confidence?: number; expiresAt?: string; revoked?: boolean; forgotten?: boolean; provenance?: { executionId: string; evaluationIds: string[]; tool: ToolName }[]; sourceIds?: string[] };
export type AgentState = { sequence: number; executions: Record<string, Execution>; approvals: Record<string, Approval>; audit: { executionId: string; tool: string; status: string; stepId?: string; attempt?: number }[]; memories: Record<string, Memory>; permissions: Record<string, string[]>;
    /** Same transaction/repository as Execution identity. Never use MemorySaver as production persistence. */
    graphRuns?: Record<string, {
        requestId: string; actorId: string; inputHash: string; executionId?: string;
        status: 'RUNNING' | 'AWAITING_APPROVAL' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'UNKNOWN' | 'DEGRADED_LLM' | 'HELD_POLICY';
        trace: { node: string; edge: string; status: string; at: string; code?: string; executionId?: string; tool?: string;
            stepId?: string; attempt?: number; actorId?: string;
            /** Sanitized, durable Graph integration correlation only. */
            actCycle?: number; observationTraceId?: string;
            approvalBoundary?: ProposalReviewObservation;
            proposalReference?: GraphPurchaseReference; purchaseRequestId?: string }[];
        /** Sanitized observation, never a local approval grant. */
        approvalBoundary?: ProposalReviewObservation;
        /** Verified immutable reference persisted before any approved PR WRITE. */
        purchaseProposal?: GraphPurchaseReference;
        purchaseRequestId?: string;
        /** Immutable verified source snapshot for safe terminal Graph replay. */
        sourceFingerprint?: string;
        completedSourceAt?: string;
        /** New journal slot namespace for a fresh authorized RESUME after HOLD. */
        actCycle?: number;
        startedAt: string; updatedAt: string;
        /** Temporary ownership of a graph invocation; expiry allows crash recovery. */
        leaseOwner?: string; leaseUntil?: string;
    }>;
    operations: Record<string, { hash: string; actorId: string; response: { status: number; body: unknown } }>;
    toolCalls: Record<string, {
        id: string; executionId: string; index: number; tool: ToolName; input: unknown; status: string; result: unknown;
        authorization?: { permission: string; approvalId?: string };
        purchaseCommand?: PurchaseCommand;
        receipt?: PurchaseReceiptProof;
        verifiedAt?: string;
        stepId?: string;
        attempts?: number;
    }>;
    evaluations: { id: string; executionId: string; toolCallId: string; passed: boolean; code: string }[];
};
export interface AgentExecutionRepository { execution(id: string): Promise<Execution | undefined> }
export interface AgentApprovalRepository { approve(id: string, approverId: string, expiresAt: string): Promise<Approval>; revoke(id: string, actorId: string): Promise<void> }
export interface MemoryLearning { remember(ownerId: string, text: string): Promise<Memory>; retrieve(ownerId: string, query: string): Promise<Memory[]>; learn(ownerId: string, id: string): Promise<Memory>; consolidate(ownerId: string): Promise<Memory[]>; forget(ownerId: string, id: string): Promise<void> }
export interface AgentRepository extends AgentExecutionRepository {
    atomic<T>(work: (state: AgentState) => Promise<T> | T, onCommit?: (publish: () => void) => void, onFinish?: (finish: () => void) => void): Promise<T>;
    /** Optional PostgreSQL ACT read-only projection: one transaction updates the
     * Graph checkpoint and the AgentExecution/AgentToolCall attempt witness.
     * Never exposed as purchasing authority. */
    recordActEvent?(input: {
        graphId: string; inputHash: string; invocationId: string; actorId: string;
        requestId: string; executionId?: string; toolIndex: number;
        event: { node: string; edge: string; status: string; at: string; code?: string;
            tool?: string; stepId?: string; attempt?: number; actorId?: string; executionId?: string };
    }): Promise<void>;
    finalizeActRun?(input: {
        graphId: string; inputHash: string; invocationId: string;
        status: NonNullable<AgentState['graphRuns']>[string]['status'];
    }): Promise<void>;
}
