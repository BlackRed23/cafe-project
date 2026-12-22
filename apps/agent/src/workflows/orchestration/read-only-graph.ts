
import { createHash, randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@cafe-project/database';
import { requireAgentUser } from '../../internal-auth';
import { agentRepository } from '../../repositories/agent.repository';
import { AgentWorkflow } from './agent-workflow';
import { ReadOnlySessionRepository } from '../../repositories/read-only-session.repository';
import { PostgresAgentRepository } from '../../repositories/postgres-agent.repository';
import { createLiveBackendReadRegistry, createLiveProductReadRegistry } from '../../tools/registry/backend-read-registry';
import { requireRestrictedProductReadScope, requireRestrictedReadScope } from '../../integrations/backend/restricted-read-identity';
import { readBackendPerceptionRisk } from '../../integrations/backend/demand-risk';
import { inspectBackendProposalRevision } from '../../integrations/backend/proposal-review';
import type { ProposalReviewReference } from '../../integrations/backend/proposal-review';
import { z } from 'zod';
import { AgentHttpError } from '../../errors/http-error';
import type { BusinessPort, LLMProvider } from './workflow-contracts';
import type { InventoryRow, StockRecommendation } from '../planning/replenishment';
import { analyzeInventoryPerception } from '../perception/inventory-perception';
import { perceptionHoldReason } from '../perception/perception-hold-reason';
import { createSessionD4LiveAuthority } from '../../integrations/backend/session-d4-authority';
import { readD4LivePlanningEvidence } from '../../integrations/backend/d4-planning-evidence';
import { createVerifiedGraphD4Proposal, executeVerifiedGraphD4Proposal } from '../purchasing/graph-purchasing';
import type { D4Context } from '../planning/d4-purchasing-intelligence';

export type ReadOnlyGraphScope = {
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    ingredientIds?: string[];
    productIds?: string[];
    triggerType?: string;
    sourceId?: string;
    businessActorId?: string;
    inventoryObservationOnly?: true;
    purchasePlanning?: true;
};
type JointReadOnlyReview = { reference: ProposalReviewReference; mode: 'PLAN' | 'RESUME' };

export async function runLiveProductReadOnlyGraph(scope: ReadOnlyGraphScope, actorId: string,
    scanSessionId: string, restrictedPrincipal: boolean) {
    const ids = [...new Set(scope.productIds ?? [])].sort();
    if (scope.scope !== 'PRODUCT' || scope.ingredientIds?.length ||
        restrictedPrincipal !== (actorId === 'SYSTEM_READ_ONLY') ||
        process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_PG_READONLY !== 'YES' ||
        !ids.length || ids.length > 4 ||
        ids.some(id => !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(id)))
        throw new Error('INVALID_INVENTORY_SCOPE');
    if (restrictedPrincipal) {
        for (const id of ids) requireRestrictedProductReadScope(actorId, id);
    } else {
        await requireAgentUser(actorId, ['ADMIN']);
    }
    if (scope.purchasePlanning && !scope.inventoryObservationOnly) throw new Error('INVALID_INVENTORY_SCOPE');
    const registry = createLiveProductReadRegistry(ids, actorId, scope.purchasePlanning);
    const port: BusinessPort = {
        authorize: async (actor, permission) => {
            if (actor !== actorId || (!['agent.run', 'inventory.read'].includes(permission) &&
                !(scope.purchasePlanning && permission === 'purchase.plan')))
                throw new Error('FORBIDDEN');
            return restrictedPrincipal ? actor : requireAgentUser(actor, ['ADMIN']);
        },
        inventory: async () => { throw new Error('INVALID_INVENTORY_SCOPE'); },
        recommendInventory: async () => { throw new Error('INVALID_INVENTORY_SCOPE'); },
        sourceVersions: async () => ({}),
        createPurchase: async () => { throw new Error('FORBIDDEN'); },
        purchaseReceipt: async () => { throw new Error('FORBIDDEN'); },
        atomic: async work => work(port, () => { }, () => { }),
        toolRegistry: registry
    };
    const planner: LLMProvider = {
        plan: async () => { throw new Error('FORBIDDEN'); },
        ...(process.env.AGENT_GRAPH_LLM_READ_PLANNER === 'YES' ? {
            planDynamic: async (prompt: string,
                tools: { name: import('../planning/dynamic-plan').DynamicToolName; purpose: string }[],
                context: {
                    toolChoicePolicy: import('../planning/dynamic-plan').ToolChoicePolicy;
                    onDiagnostic?: (event: import('../../integrations/llm/native-tool-planner').NativePlannerDiagnostic) => void
                }) => {
                const { generateConfiguredLlmPlan } = await import('../../integrations/llm/llm-planner');
                return generateConfiguredLlmPlan(prompt, tools, process.env,
                    context.toolChoicePolicy, diagnostic => context.onDiagnostic?.(diagnostic));
            }
        } : {})
    };
    const identityHash = createHash('sha256').update(JSON.stringify([actorId, scanSessionId])).digest('hex');
    // kết nối với langgraph và xem là xem (actor) ai đã thực hiện những hành động nào (request)
    const requestId = [identityHash.slice(0, 8), identityHash.slice(8, 12),
    '5' + identityHash.slice(13, 16),
    ((parseInt(identityHash[16]!, 16) & 3) | 8).toString(16) + identityHash.slice(17, 20),
    identityHash.slice(20, 32)].join('-');
    const graphId = createHash('sha256').update(JSON.stringify([actorId, requestId])).digest('hex');
    const checkpointKey = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
    const store = scope.inventoryObservationOnly
        ? await PostgresAgentRepository.forGraph(prisma, checkpointKey, graphId)
        : new PostgresAgentRepository(prisma, checkpointKey);
    await store.atomic(state => { state.permissions[actorId] = ['agent.run', 'inventory.read']; });
    const workflow = new AgentWorkflow(store, port, planner,
        ['inventory.read', 'inventory.recommend'], () => new Date(), true);
    const prior = await store.atomic(state => state.graphRuns?.[graphId]);
    if (prior && prior.status !== 'RUNNING') throw new Error('REPLAYED_EVENT');
    // đây là yêu cầu khởi tạo workflow
    const result = await workflow.runLangGraph({
        requestId, actorId,
        prompt: 'Read-only product inventory analysis, scope=' +
            createHash('sha256').update(JSON.stringify(ids)).digest('hex'),
        budget: 2, mode: 'PLAN', productIds: ids,
        ...(scope.inventoryObservationOnly ? { inventoryObservationOnly: true as const } : {}),
        ...(scope.purchasePlanning ? { purchasePlanning: true as const } : {})
    });
    const durable = await store.atomic(state => state.graphRuns?.[graphId]);
    if (!durable || durable.status !== result.status ||
        (result.status !== 'HELD_POLICY' && !(scope.inventoryObservationOnly && result.status === 'SUCCEEDED')) ||
        (result.productEvidence?.length && (result.productEvidence.length !== ids.length ||
            result.productEvidence.some(row => !ids.includes(row.productId)))))
        throw new Error('INVALID_GRAPH_CHECKPOINT');
    const audit = {
        graphId, requestId, scanSessionId, status: result.status,
        ...(scope.inventoryObservationOnly ? {
            inventoryObservationOnly: true,
            reason: result.status === 'SUCCEEDED' ?
                [...durable.trace].reverse().find(event => event.code &&
                    ['INVENTORY_OBSERVATION_VERIFIED', 'PURCHASE_NOT_NEEDED', 'PURCHASE_PLAN_VERIFIED'].includes(event.status))?.code ?? null :
                perceptionHoldReason(result.trace)
        } : {}),
        ...(result.purchasePlan ? { purchasePlan: result.purchasePlan } : {}),
        source: result.source,
        triggerType: scope.triggerType, sourceId: scope.sourceId,
        businessActorId: scope.businessActorId, executionPrincipal: actorId,
        productIds: ids, ingredientIds: [], readOnly: true,
        classifications: result.classifications,
        trace: durable.trace, registeredBackendReads: result.toolResults.filter(outcome =>
            outcome.ok && outcome.evidence.mode === 'BACKEND' && outcome.evidence.validated).length,
        productEvidence: (result.productEvidence ?? []).map(row => ({
            productId: row.productId,
            inventoryId: row.inventoryId, physical: row.physical, reserved: row.reserved,
            available: row.available, minThreshold: row.minThreshold, unit: row.unit,
            usable: Math.max(0, row.batches.filter(batch => Date.parse(batch.expirationDate) > Date.parse(row.capturedAt))
                .reduce((sum, batch) => sum + batch.quantity, 0) - row.reserved),
            expired: row.batches.filter(batch => Date.parse(batch.expirationDate) <= Date.parse(row.capturedAt))
                .reduce((sum, batch) => sum + batch.quantity, 0),
            batchCount: row.batches.length, supplierCount: row.suppliers.length,
            openPurchaseRequestCount: new Set(row.openPurchaseRequests.map(item => item.requestId)).size,
            consumed30d: row.consumed30d, consumptionMovements30d: row.consumptionMovements30d,
            ...(row.forecast ? { forecast: row.forecast } : {}),
            sourceVersion: row.sourceVersion
        })),
        checkpointDurable: true, auditDurable: true,
        approvalOrPurchaseAttempted: false
    };
    const log = await agentRepository.createLog({
        action: scope.inventoryObservationOnly && result.status === 'SUCCEEDED'
            ? 'AGENT_LANGGRAPH_PRODUCT_READONLY' : 'AGENT_LANGGRAPH_PRODUCT_READONLY_HELD',
        input: JSON.stringify({
            scanSessionId, productIds: ids, ingredientIds: [],
            triggerType: scope.triggerType, sourceId: scope.sourceId,
            businessActorId: scope.businessActorId, executionPrincipal: actorId, readOnly: true
        }),
        output: JSON.stringify(audit), reasoning: 'Verified product inventory Graph analysis; no purchase or approval authority.',
        result: result.status === 'SUCCEEDED' ? 'SUCCESS' : 'SKIPPED', fallback_used: false,
        reference_type: 'AgentGraphReadOnly', reference_id: graphId,
        creator: restrictedPrincipal ? undefined : { connect: { id: actorId } }
    });
    console.info('[AgentProductAudit]', JSON.stringify({
        graphId, scanSessionId, auditId: log.id,
        products: audit.productEvidence, classifications: audit.classifications,
        registeredBackendReads: audit.registeredBackendReads, checkpointDurable: audit.checkpointDurable,
        approvalOrPurchaseAttempted: false
    }));
    return { ...audit, log };
}

/**
 * Explicit opt-in to prove ONE trace through live inventory, Backend demand,
 * registered reads, Backend-owned exact proposal decision and PostgreSQL.
 * No input can request an LLM plan, approval, or purchase execution.
 */
export async function runLiveReadOnlyJointReview(raw: unknown, actorId: string) {
    const schema = z.strictObject({
        requestId: z.uuid(),
        mode: z.enum(['PLAN', 'RESUME']),
        ingredientIds: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)).min(1).max(4),
        proposalId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/),
        version: z.number().int().positive().max(2147483647),
        contentHash: z.string().regex(/^[a-f0-9]{64}$/)
    });
    const parsed = schema.safeParse(raw);
    if (!parsed.success || new Set(parsed.data?.ingredientIds).size !== parsed.data?.ingredientIds.length) {
        throw new AgentHttpError(400, 'INVALID_GRAPH_REQUEST');
    }
    const data = parsed.data;
    if (process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_PG_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_BACKEND_RISK !== 'YES' ||
        process.env.AGENT_GRAPH_AI18_REVIEW !== 'YES' ||
        process.env.AGENT_GRAPH_AI18_JOINT_READ !== 'YES') {
        throw new AgentHttpError(403, 'READ_ONLY_GRAPH_REVIEW_DISABLED');
    }
    const audit = await runLiveReadOnlyGraph({
        scope: 'INGREDIENT', ingredientIds: data.ingredientIds
    }, actorId, 'AI18_JOINED_' + data.requestId, {
        mode: data.mode,
        reference: { proposalId: data.proposalId, version: data.version, contentHash: data.contentHash }
    });
    return {
        graphId: audit.graphId, requestId: audit.requestId,
        executionId: audit.executionId ?? null, status: audit.status,
        approvalBoundary: audit.approvalBoundary ?? null, trace: audit.trace,
        registeredBackendReads: audit.registeredBackendReads,
        checkpointDurable: audit.checkpointDurable,
        readOnly: true, approvalOrPurchaseAttempted: false
    };
}
/**
 * AI18 read-only graph invocation. It is a separate authenticated Backend
 * service call; the existing scan business workflow is NOT a purchase adapter.
 * Only Backend may approve, reject, revise or create procurement records.
 */
export async function runLiveReadOnlyProposalReview(raw: unknown, actorId: string) {
    const schema = z.strictObject({
        requestId: z.uuid(),
        mode: z.enum(['PLAN', 'RESUME']),
        proposalId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/),
        version: z.number().int().positive().max(2147483647),
        contentHash: z.string().regex(/^[a-f0-9]{64}$/)
    });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new AgentHttpError(400, 'INVALID_GRAPH_REQUEST');
    if (process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_PG_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_AI18_REVIEW !== 'YES') {
        throw new AgentHttpError(403, 'READ_ONLY_GRAPH_REVIEW_DISABLED');
    }
    await requireAgentUser(actorId, ['ADMIN']);
    const key = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
    const store = new PostgresAgentRepository(prisma, key);
    await store.atomic(s => {
        // Only minimal READ/RUN, NEVER agent.approve or purchase.write.
        s.permissions[actorId] = ['agent.run', 'inventory.read'];
    });
    const port = {
        authorize: async (actor: string, permission: string) => {
            if (permission !== 'agent.run') throw new Error('FORBIDDEN');
            return requireAgentUser(actor, ['ADMIN']);
        },
        inspectProposal: inspectBackendProposalRevision
    };
    const workflow = new AgentWorkflow(store, port, {
        plan: async () => { throw new Error('POSTGRES_NOT_VERIFIED'); }
    }, [], () => new Date(), true);
    const { requestId, mode, proposalId, version, contentHash } = parsed.data;
    const result = await workflow.runLangGraph({
        requestId, actorId, mode, budget: 0,
        prompt: 'AI18 Backend proposal status inspection only; no plan or purchase.',
        proposalReview: { proposalId, version, contentHash }
    });
    const stored = await store.atomic(s =>
        s.graphRuns?.[result.graphId]);
    if (!stored || !stored.approvalBoundary || stored.status !== result.status ||
        stored.approvalBoundary.proposalId !== proposalId ||
        stored.approvalBoundary.version !== version ||
        stored.approvalBoundary.contentHash !== contentHash) {
        throw new Error('INVALID_GRAPH_CHECKPOINT');
    }
    return {
        graphId: result.graphId, requestId: result.requestId, status: result.status,
        approvalBoundary: stored.approvalBoundary ?? null, trace: stored.trace,
        checkpointDurable: true, readOnly: true, approvalOrPurchaseAttempted: false
    };
}
const DECIMAL = (value: Prisma.Decimal | number) => new Prisma.Decimal(value);
const MAX_IDS = 30;
const cleanError = (error: unknown) => {
    const message = error instanceof Error ? error.message : '';
    return ['ANOMALOUS_INVENTORY', 'STALE_CONTEXT', 'STOCKTAKE_UNCERTAIN', 'INBOUND_UNVERIFIED', 'INVALID_BASE_UNIT',
        'INVALID_INVENTORY_SCOPE', 'FORBIDDEN', 'INVALID_GRAPH_CHECKPOINT'].includes(message)
        ? message : 'UNVERIFIED_GRAPH_READ';
};

export async function runLiveReadOnlyGraph(
    scope: ReadOnlyGraphScope, actorId: string, scanSessionId: string,
    joint?: JointReadOnlyReview, resumePurchase = false, restrictedPrincipal = false
) {
    if (scope.scope === 'PRODUCT') throw new Error('INVALID_INVENTORY_SCOPE');
    if (restrictedPrincipal) {
        if (actorId !== 'SYSTEM_READ_ONLY' || joint || resumePurchase ||
            process.env.AGENT_GRAPH_READONLY !== 'YES' ||
            process.env.AGENT_GRAPH_PG_READONLY !== 'YES') throw new Error('FORBIDDEN');
    } else {
        await requireAgentUser(actorId, ['ADMIN']);
    }
    const ZERO = new Prisma.Decimal(0);
    let ingredientIds = scope.ingredientIds ?? [];
    if (scope.scope === 'ALL' || (!scope.scope && !ingredientIds.length && !scope.productIds?.length)) {
        ingredientIds = await agentRepository.findActiveIngredientIds();
    }
    if (scope.productIds?.length && !scope.ingredientIds?.length && scope.scope !== 'ALL') {
        ingredientIds = await agentRepository.resolveIngredientIdsFromProducts(scope.productIds);
    }
    ingredientIds = [...new Set(ingredientIds)].sort();
    if (!ingredientIds.length || ingredientIds.length > MAX_IDS || ingredientIds.some(id => typeof id !== 'string' || id.length > 120)) {
        throw new Error('INVALID_INVENTORY_SCOPE');
    }
    const lookup = async () => {
        const rows = await prisma.ingredient.findMany({
            where: { id: { in: ingredientIds }, isActive: true, deletedAt: null },
            include: { batches: true }
        });
        if (rows.length !== ingredientIds.length) throw new Error('INVALID_INVENTORY_SCOPE');
        return rows.sort((a, b) => a.id.localeCompare(b.id));
    };
    const durableReadOnly = process.env.AGENT_GRAPH_PG_READONLY === 'YES';
    const observationOnly = scope.inventoryObservationOnly === true;
    if (observationOnly && (!durableReadOnly || ingredientIds.length !== 1 || joint || resumePurchase ||
        process.env.AGENT_GRAPH_READONLY !== 'YES')) throw new Error('INVALID_INVENTORY_SCOPE');
    if (observationOnly && restrictedPrincipal)
        for (const id of ingredientIds) requireRestrictedReadScope(actorId, id);
    const d4PurchasingIntelligence = !observationOnly && process.env.AGENT_D4_PURCHASING_INTELLIGENCE === 'YES';
    const purchaseFlow = !observationOnly && !restrictedPrincipal && process.env.AGENT_GRAPH_PURCHASING === 'YES';
    if (resumePurchase && !purchaseFlow) throw new Error('GRAPH_PURCHASING_DISABLED');
    if (purchaseFlow && (!durableReadOnly || !d4PurchasingIntelligence ||
        process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_BACKEND_RISK !== 'YES' || joint)) {
        throw new Error('GRAPH_PURCHASING_DISABLED');
    }
    const liveLlmReadPlanner = process.env.AGENT_GRAPH_LLM_READ_PLANNER === 'YES';
    if (liveLlmReadPlanner && (!durableReadOnly || (!observationOnly && !d4PurchasingIntelligence) ||
        process.env.AGENT_GRAPH_READONLY !== 'YES')) {
        throw new Error('LLM_GRAPH_READ_MODE_DISABLED');
    }
    if (d4PurchasingIntelligence && (!durableReadOnly ||
        process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_BACKEND_RISK !== 'YES')) {
        throw new Error('D4_READ_ONLY_INTELLIGENCE_DISABLED');
    }
    // D4 source attestation is a separate explicit opt-in. Never silently
    // substitute fixture or ephemeral repository authority for real PostgreSQL.
    const d4SourceEnabled = !observationOnly && !restrictedPrincipal && process.env.AGENT_SESSION_D4_LIVE_AUTHORITY === 'YES';
    if (d4SourceEnabled && (!durableReadOnly ||
        process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_ACT_READ_EXECUTION !== 'YES' ||
        process.env.AGENT_SESSION_D_INTEGRATION !== 'YES')) {
        throw new Error('D4_READ_ONLY_AUTHORITY_DISABLED');
    }
    if (joint && (!durableReadOnly || process.env.AGENT_GRAPH_READONLY !== 'YES' ||
        process.env.AGENT_GRAPH_BACKEND_RISK !== 'YES' ||
        process.env.AGENT_GRAPH_AI18_REVIEW !== 'YES' ||
        process.env.AGENT_GRAPH_AI18_JOINT_READ !== 'YES')) {
        throw new Error('POSTGRES_NOT_VERIFIED');
    }
    // Explicit bounded contract: the StateGraph currently permits eight READ
    // calls, two per ingredient. Reject rather than silently sample evidence.
    if (durableReadOnly && ingredientIds.length > 4) throw new Error('INVALID_INVENTORY_SCOPE');
    const port: BusinessPort = {
        authorize: (actor, permission) => {
            if (restrictedPrincipal) {
                if (actor !== actorId ||
                    !['agent.run', 'inventory.read', 'supplier.read', 'purchase.plan', 'purchase.read'].includes(permission)) {
                    throw new Error('FORBIDDEN');
                }
                return Promise.resolve(actor);
            }
            // D4 SELECTOR authorization must agree with the real Registry's
            // strictly read-only permissions. This grants no purchase WRITE or
            // approval capability and is unavailable in legacy graph mode.
            if (!['agent.run', 'inventory.read', 'supplier.read'].includes(permission) &&
                !((d4PurchasingIntelligence || scope.purchasePlanning) && ['purchase.plan', 'purchase.read'].includes(permission))) {
                throw new Error('FORBIDDEN');
            }
            return requireAgentUser(actor, ['ADMIN']);
        },
        inventory: async actor => {
            await port.authorize(actor, 'inventory.read');
            const rows = await lookup();
            return rows.map(row => {
                const physical = DECIMAL(row.quantity), reserved = DECIMAL(row.reserved);
                const lotSum = row.batches.reduce((acc, batch) => acc.plus(batch.quantityRemaining), ZERO);
                const eligible = row.batches.filter(batch => batch.qualityStatus === 'AVAILABLE' &&
                    (!batch.expirationDate || batch.expirationDate.getTime() > Date.now()))
                    .reduce((acc, batch) => acc.plus(batch.quantityRemaining), ZERO);
                if (!lotSum.eq(physical) || physical.lt(0) || reserved.lt(0) || reserved.gt(eligible) ||
                    row.batches.some(batch => DECIMAL(batch.quantityRemaining).lt(0))) throw new Error('ANOMALOUS_INVENTORY');
                return {
                    id: row.id, ingredientId: row.id, remaining: physical.toString(), reserved: reserved.toString(),
                    version: String(row.rowVersion + 1)
                } satisfies InventoryRow;
            });
        },
        perceiveInventory: async (actor, snapshot) => {
            await port.authorize(actor, 'inventory.read');
            const rows = await lookup();
            if (rows.length !== snapshot.length) throw new Error('STALE_CONTEXT');
            const byId = new Map(snapshot.map(item => [item.ingredientId, item]));
            const readAt = new Date();
            return rows.map(row => {
                const prior = byId.get(row.id);
                if (!prior) throw new Error('STALE_CONTEXT');
                return analyzeInventoryPerception(row, prior, readAt);
            });
        },
        recommendInventory: async (actor, snapshot) => {
            await port.authorize(actor, 'inventory.read');
            // The legacy inventory.recommend tool is intentionally callable
            // without a supplied snapshot; it must acquire a fresh one.
            const authoritative = snapshot ?? await port.inventory(actor);
            if (authoritative.length !== ingredientIds.length) throw new Error('INVALID_INVENTORY_SCOPE');
            const rows = await lookup();
            const result: StockRecommendation[] = [];
            for (const row of rows) {
                const opened = await prisma.stockCount.findFirst({
                    where: {
                        kind: 'STOCKTAKE', status: { in: ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_INVESTIGATION'] },
                        stocktakeEntries: { some: { ingredientId: row.id } }
                    },
                    select: { id: true }
                });
                if (opened) throw new Error('STOCKTAKE_UNCERTAIN');
                const supply = await agentRepository.readIngredientSupplyState(row.id);
                if (!supply || supply.rowVersion !== row.rowVersion || supply.inboundOutstanding > 0) {
                    throw new Error(!supply ? 'ANOMALOUS_INVENTORY' : supply.inboundOutstanding > 0 ?
                        'INBOUND_UNVERIFIED' : 'ANOMALOUS_INVENTORY');
                }
                if (!['g', 'ml', 'piece'].includes(row.baseUnit)) throw new Error('INVALID_BASE_UNIT');
                const min = DECIMAL(row.minThreshold);
                const available = DECIMAL(supply.available);
                const needed = Prisma.Decimal.max(ZERO, min.minus(available));
                result.push({
                    ingredientId: row.id, baseUnit: row.baseUnit as 'g' | 'ml' | 'piece',
                    available: available.toString(), minStock: min.toString(), targetStock: min.toString(),
                    recommendedBaseQuantity: needed.toString(), sourceVersion: String(row.rowVersion + 1)
                });
            }
            return result;
        },
        sourceVersions: async () => ({}),
        actSourceVersion: async (actor, ingredientId) => {
            await port.authorize(actor, 'inventory.read');
            if (!ingredientIds.includes(ingredientId)) throw new Error('FORBIDDEN');
            const fresh = await prisma.ingredient.findFirst({
                where: { id: ingredientId, isActive: true, deletedAt: null },
                select: { rowVersion: true, movementCursor: true }
            });
            if (!fresh) throw new Error('STALE_CONTEXT');
            return fresh.rowVersion + ':' + fresh.movementCursor.toString();
        },
        purchaseReceipt: async () => { throw new Error('POSTGRES_NOT_VERIFIED'); },
        createPurchase: async () => { throw new Error('POSTGRES_NOT_VERIFIED'); },
        atomic: async work => {
            let commit: (() => void) | undefined, finish: (() => void) | undefined;
            try {
                const result = await work(port, fn => { commit = fn; }, fn => { finish = fn; });
                commit?.();
                return result;
            } finally { finish?.(); }
        }
    };
    const readOnlyPlan: LLMProvider = {
        plan: async () => [
            { tool: 'inventory.read', input: null },
            { tool: 'inventory.recommend', input: null }
        ],
        ...(liveLlmReadPlanner ? {
            planDynamic: async (prompt: string,
                tools: { name: import('../planning/dynamic-plan').DynamicToolName; purpose: string }[],
                context: {
                    toolChoicePolicy: import('../planning/dynamic-plan').ToolChoicePolicy;
                    onDiagnostic?: (event: import('../../integrations/llm/native-tool-planner').NativePlannerDiagnostic) => void
                }) => {
                const { generateConfiguredLlmPlan } = await import('../../integrations/llm/llm-planner');
                return generateConfiguredLlmPlan(prompt, tools, process.env,
                    context.toolChoicePolicy, diagnostic => {
                        context.onDiagnostic?.(diagnostic);
                        if (process.env.LLM_NATIVE_TOOL_DIAGNOSTICS === 'YES') console.info('[native-tool-planner]', JSON.stringify({
                            scanSessionId, requestId: diagnostic.requestId,
                            requestSent: diagnostic.requestSent, toolsCount: diagnostic.toolsCount,
                            toolChoice: diagnostic.toolChoice, httpStatus: diagnostic.httpStatus,
                            finishReason: diagnostic.finishReason, toolCallsCount: diagnostic.toolCallsCount,
                            selectedTool: diagnostic.selectedTool,
                            argumentsValidation: diagnostic.argumentsValidation,
                            dynamicPlanValidation: diagnostic.dynamicPlanValidation,
                            validationStatus: diagnostic.validationStatus, errorCode: diagnostic.errorCode
                        }));
                    });
            }
        } : {})
    };
    // Separate opt-in only: actual Postgres checkpoint on the existing
    // read-only graph. The default AGENT_GRAPH_READONLY mode stays unchanged.
    if (durableReadOnly) port.toolRegistry = createLiveBackendReadRegistry(ingredientIds,
        restrictedPrincipal ? actorId : undefined, scope.purchasePlanning);
    // Separate strict opt-in for the Backend-owned internal read route. Never
    // synthesize an ADMIN JWT or call any proposal/purchasing endpoint.
    if (!observationOnly && durableReadOnly && process.env.AGENT_GRAPH_BACKEND_RISK === 'YES') {
        port.demandRisk = readBackendPerceptionRisk;
    }
    if (joint || purchaseFlow) port.inspectProposal = inspectBackendProposalRevision;
    if (purchaseFlow) {
        port.createD4Proposal = createVerifiedGraphD4Proposal;
        port.executeD4ApprovedProposal = executeVerifiedGraphD4Proposal;
    }
    // Optional namespaced checkpoint for isolated acceptance runs. Namespace
    // validation also lives in the repository and prevents arbitrary DB keys.
    const checkpointKey = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
    // Deterministic identity is required before selecting a per-run checkpoint.
    const identityHash = createHash('sha256').update(JSON.stringify([actorId, scanSessionId])).digest('hex');
    const requestId = durableReadOnly ? [
        identityHash.slice(0, 8), identityHash.slice(8, 12),
        '5' + identityHash.slice(13, 16),
        ((parseInt(identityHash[16]!, 16) & 3) | 8).toString(16) + identityHash.slice(17, 20),
        identityHash.slice(20, 32)
    ].join('-') : randomUUID();
    const graphId = createHash('sha256').update(JSON.stringify([actorId, requestId])).digest('hex');
    const readStore = durableReadOnly
        ? observationOnly ? await PostgresAgentRepository.forGraph(prisma, checkpointKey, graphId)
            : new PostgresAgentRepository(prisma, checkpointKey)
        : new ReadOnlySessionRepository();
    // Principal is already checked against live DB ADMIN above. The ephemeral
    // read-only workflow store must use the same real actor ID (not mock "admin").
    // Grant only read/run, NEVER agent.approve or purchase.write.
    await readStore.atomic(state => {
        state.permissions[actorId] = ['agent.run', 'inventory.read'];
    });
    const workflow = new AgentWorkflow(readStore, port, readOnlyPlan,
        ['inventory.read', 'inventory.recommend'], () => new Date(), durableReadOnly,
        d4SourceEnabled ? createSessionD4LiveAuthority(readStore) : undefined,
        undefined,
        d4PurchasingIntelligence ? async (actor: string, p: import('../perception/inventory-perception').PerceptionContext):
            Promise<D4Context> => {
            const live = await readD4LivePlanningEvidence(actor, p, purchaseFlow);
            const preferred = [...live.supplierTerms].sort((a, b) =>
                Number(b.isPreferred) - Number(a.isPreferred) ||
                Number(a.pricePerBaseUnit) - Number(b.pricePerBaseUnit) ||
                a.leadTimeDays - b.leadTimeDays || a.supplierId.localeCompare(b.supplierId))[0];
            const verifiedAt = new Date().toISOString();
            // Neither an ingredient threshold nor an LLM forecast is an
            // independently approved safety-stock setting. Missing facts are
            // explicitly zero-valued placeholders ONLY in a HOLD context.
            // No trusted provenance is emitted unless BOTH inputs are verified.
            const trust = Boolean(live.demandDailyBase !== undefined &&
                live.safetyStockBase !== undefined && live.reorderPolicy &&
                (live.demandMovements ?? 0) > 0);
            return {
                actorId: actor, perception: { ...p, pendingStocktakes: live.pendingStocktakes },
                demandDailyBase: live.demandDailyBase ?? '0',
                leadTimeDays: preferred?.leadTimeDays ?? 0,
                safetyStockBase: live.safetyStockBase ?? '0',
                incomingBase: live.incomingBase ?? '0',
                activePurchaseRequests: live.activePurchaseRequests ?? 0,
                ...(live.purchaseOrderIds?.length ?
                    { purchaseOrderIds: live.purchaseOrderIds } : {}),
                supplierShelfLifeDays: live.shelfLifeDays,
                shelfLifeApplicability: live.shelfLifeApplicability,
                ...(live.supplierAvailability ? {
                    supplierAvailability: live.supplierAvailability
                } : {}),
                ...(live.reorderPolicy ? { reorderPolicy: live.reorderPolicy } : {}),
                supplierSnapshotDigest: live.supplierCatalogDigest ??
                    createHash('sha256').update(JSON.stringify(live.supplierTerms)).digest('hex'),
                ...(trust ? {
                    provenance: {
                        source: 'GRAPH_AUTHENTICATED_BACKEND' as const, verifiedAt,
                        rowVersion: live.rowVersion, movementCursor: live.movementCursor,
                        demandBasis: 'OBSERVED_ORDER_CONSUME' as const,
                        demandRecords: live.demandMovements!,
                        policyRef: 'reorder-' + createHash('sha256').update(JSON.stringify(
                            live.reorderPolicy)).digest('hex').slice(0, 40)
                    }
                } : {}),
                now: verifiedAt
            };
        } : undefined);
    const existing = durableReadOnly ? await readStore.atomic(s => s.graphRuns?.[graphId]) : undefined;
    if (restrictedPrincipal && existing && existing.status !== 'RUNNING') {
        throw new Error('REPLAYED_EVENT');
    }
    // Backend may COMMIT deterministic proposal `graph-<graphId>` and the OS
    // process can die BEFORE the Graph stores proposalReference. Such a run has
    // durable pre-WRITE evidence but no reference yet. Replaying its original
    // PLAN (after the lease expires) safely reuses the same Backend proposal ID
    // and revalidates all inventory/policy inputs. Do not allow any unknown
    // session, terminal HOLD, or unverified draft to mint a purchase via RESUME.
    const lostProposalAck = Boolean(purchaseFlow && existing &&
        existing.actorId === actorId && existing.requestId === requestId &&
        existing.status === 'RUNNING' && !existing.purchaseProposal &&
        existing.trace.some(event => event.node === 'd4_recommendation' &&
            event.status === 'VERIFIED_DRAFT_CANDIDATE'));
    // A RESUME endpoint must never become a way to mint a fresh purchase
    // proposal by submitting a forged or unknown scan session identifier.
    if (resumePurchase && (!existing ||
        (!existing.purchaseProposal && !lostProposalAck) ||
        existing.actorId !== actorId || existing.requestId !== requestId)) {
        throw new Error('GRAPH_PURCHASING_RESUME_NOT_FOUND');
    }
    const beforeEvidence = await lookup();
    console.info('[AgentInventoryRead]', JSON.stringify({
        scanSessionId, graphId,
        source: 'POSTGRESQL', ingredients: beforeEvidence.map(row => ({
            ingredientId: row.id, baseUnit: row.baseUnit, physical: row.quantity.toString(),
            reserved: row.reserved.toString(), minThreshold: row.minThreshold.toString(),
            rowVersion: row.rowVersion, movementCursor: row.movementCursor.toString(),
            batchCount: row.batches.length
        }))
    }));
    const fingerprint = (rows: Awaited<ReturnType<typeof lookup>>) =>
        createHash('sha256').update(JSON.stringify(rows.map(row => [
            row.id, row.rowVersion, row.movementCursor.toString(),
            row.quantity.toString(), row.reserved.toString(), row.minThreshold.toString(),
            ...[...row.batches].sort((a, b) => a.id.localeCompare(b.id)).map(batch => [
                batch.id, batch.quantityRemaining.toString(), batch.qualityStatus,
                batch.expirationDate?.toISOString() ?? null
            ])
        ]))).digest('hex');
    const beforeFingerprint = fingerprint(beforeEvidence);
    // A cached SUCCEEDED Graph trace is historical evidence, not a new read.
    // Refuse stale or older unpinned cached runs rather than presenting their
    // old success as current after inventory/source versions drifted.
    if (durableReadOnly && existing?.status === 'SUCCEEDED' &&
        (!existing.sourceFingerprint || existing.sourceFingerprint !== beforeFingerprint)) {
        throw new Error('STALE_CONTEXT');
    }
    const result = await workflow.runLangGraph({
        requestId, actorId, prompt: 'Live inventory read-only analysis, scope=' +
            createHash('sha256').update(JSON.stringify(ingredientIds)).digest('hex'),
        budget: 2, mode: joint?.mode ??
            (lostProposalAck ? 'PLAN' :
                ((existing?.executionId || (d4PurchasingIntelligence && existing)) ? 'RESUME' : 'PLAN')),
        ...(observationOnly ? { inventoryObservationOnly: true as const } : {}),
        ...(scope.purchasePlanning ? { purchasePlanning: true as const } : {}),
        ...(d4PurchasingIntelligence ? { d4Intelligence: true as const } : {}),
        ...(purchaseFlow ? { purchaseFlow: true as const } : {}),
        ...(joint ? { jointReview: true as const, proposalReview: joint.reference } : {}),
        ...(durableReadOnly && !d4PurchasingIntelligence && !observationOnly ? {
            readTools: ingredientIds.flatMap(id => [
                { name: 'getIngredientAvailability', input: { ingredientId: id }, version: '1.0.0' },
                { name: 'getIngredientBatches', input: { ingredientId: id }, version: '1.0.0' },
                ...(!restrictedPrincipal && ingredientIds.length === 1 ? [
                    { name: 'getOpenPurchaseRequests', input: { ingredientId: id }, version: '1.0.0' },
                    { name: 'reconcilePurchaseDemand', input: { ingredientId: id }, version: '1.0.0' }
                ] : [])
            ])
        } : {})
    });
    const executionTrace = await readStore.atomic(s => s);
    const durableRun = durableReadOnly ? executionTrace.graphRuns?.[result.graphId] : undefined;
    // An early RESUME risk/tool HOLD has no newly verified Execution in the
    // StateGraph return, but the fixed historical executionId stays linked in
    // PostgreSQL. That is safe only for HOLD, never proof of new SUCCESS.
    const validLinkedExecution = result.execution
        ? durableRun?.executionId === result.execution.id
        : !durableRun?.executionId || result.status === 'HELD_POLICY';
    if (durableReadOnly && (!durableRun || durableRun.status !== result.status ||
        !validLinkedExecution ||
        (joint && result.status === 'AWAITING_APPROVAL' && !durableRun.approvalBoundary))) {
        throw new Error('INVALID_GRAPH_CHECKPOINT');
    }
    const afterEvidence = await lookup();
    // Version and movement cursor are necessary but not sufficient when a
    // misbehaving writer changes a reservation, stock threshold or expiry
    // without bumping them. Validate all perception-relevant source fields
    // before exposing the result for downstream decisions.
    if (beforeFingerprint !== fingerprint(afterEvidence)) {
        // A fresh ACT source-version gate may have already persisted the exact
        // STALE_CONTEXT HOLD before any Registry handler attempt. Return that
        // persisted denial/audit, NEVER a stale success. Any uncorrelated drift
        // still fails closed without exposing a misleading Graph completion.
        const verifiedActHold = process.env.AGENT_ACT_READ_EXECUTION === 'YES' &&
            result.status === 'HELD_POLICY' &&
            durableRun?.trace.some(e => e.node === 'act_executor' &&
                e.status === 'ACT_HELD' && e.code === 'STALE_CONTEXT' && e.attempt === 0);
        if (!verifiedActHold) throw new Error('STALE_CONTEXT');
    }
    if (durableReadOnly && result.status === 'SUCCEEDED' && !existing?.sourceFingerprint) {
        await readStore.atomic(s => {
            const run = s.graphRuns?.[result.graphId];
            if (!run || run.status !== 'SUCCEEDED' ||
                (run.sourceFingerprint && run.sourceFingerprint !== beforeFingerprint)) {
                throw new Error('INVALID_GRAPH_CHECKPOINT');
            }
            run.sourceFingerprint = beforeFingerprint;
            run.completedSourceAt = new Date().toISOString();
        });
    }
    const now = Date.now();
    const lotEvidence = afterEvidence.flatMap(r => r.batches.map(b => {
        const expires = b.expirationDate?.getTime();
        return {
            ingredientId: r.id, batchId: b.id, quantityBase: b.quantityRemaining.toString(),
            expirationDate: b.expirationDate, quality: b.qualityStatus,
            eligible: b.qualityStatus === 'AVAILABLE' && (!expires || expires > now),
            risk: b.qualityStatus !== 'AVAILABLE' ? 'QUALITY_HOLD' :
                expires !== null && expires !== undefined && expires <= now ? 'EXPIRED' :
                    expires !== null && expires !== undefined && expires <= now + 7 * 86400000 ?
                        'NEAR_EXPIRY_FEFO' : 'NONE'
        };
    }));
    const actProjection = durableReadOnly && !result.execution
        ? await prisma.agentExecution.findUnique({
            where: { idempotencyKey: 'act:' + result.graphId },
            select: { id: true, toolCalls: { select: { toolName: true, status: true } } }
        })
        : null;
    const audit = {
        graphId: result.graphId, requestId, graphExecutionId: requestId,
        actExecutionId: actProjection?.id ?? null,
        source: result.source, status: result.status,
        ...(observationOnly ? { inventoryObservationOnly: true } : {}),
        ...(result.purchasePlan ? { purchasePlan: result.purchasePlan } : {}),
        ...(result.status !== 'SUCCEEDED' ? { reason: perceptionHoldReason(result.trace) } : {}),
        ...(observationOnly && result.status === 'SUCCEEDED' ? {
            reason: [...(durableRun?.trace ?? result.trace)].reverse().find(event => event.code &&
                ['INVENTORY_OBSERVATION_VERIFIED', 'PURCHASE_NOT_NEEDED', 'PURCHASE_PLAN_VERIFIED'].includes(event.status))?.code
        } : {}),
        executionId: result.execution?.id,
        trace: durableRun?.trace ?? result.trace, classifications: [...new Set([...result.classifications,
        ...lotEvidence.filter(e => e.risk !== 'NONE').map(e => e.risk)])],
        ...(result.perception?.length ? { perception: result.perception } : {}),
        ...(result.scenarioAnalysis ? { scenarioAnalysis: result.scenarioAnalysis } : {}),
        ...(result.d4Plan ? { d4Plan: result.d4Plan } : {}),
        ...(result.d4Recommendation ? { d4Recommendation: result.d4Recommendation } : {}),
        ...(result.proposalReference ? { proposalReference: result.proposalReference } : {}),
        ...(result.purchaseRequestId ? { purchaseRequestId: result.purchaseRequestId } : {}),
        ...(result.d4ThresholdScenario ? { d4ThresholdScenario: result.d4ThresholdScenario } : {}),
        ...(joint ? { approvalBoundary: durableRun?.approvalBoundary ?? null } : {}),
        lotEvidence,
        toolEvidence: actProjection ? actProjection.toolCalls.map(call => ({
            tool: call.toolName, status: call.status, verified: call.status === 'SUCCEEDED'
        })) : Object.values(executionTrace.toolCalls).filter(c => c.executionId === result.execution?.id).map(c => ({
            tool: c.tool, status: c.status, stepId: c.stepId ?? null,
            verified: Boolean(c.verifiedAt), resultPresent: c.result !== null
        })),
        purchaseReconciliation: result.purchaseReconciliation ?? result.toolResults.flatMap(outcome =>
            outcome.ok && outcome.evidence.tool === 'reconcilePurchaseDemand' ? [outcome.output] : [])[0] ?? null,
        evaluationEvidence: executionTrace.evaluations.filter(e => e.executionId === result.execution?.id).map(e => ({
            passed: e.passed, code: e.code
        })),
        registeredBackendReads: durableRun?.trace.filter(e =>
            ((e.node === 'tool_registry' || e.node === 'stocktake_scenario_tool_registry') &&
                e.status === 'BACKEND_READ_VALIDATED') ||
            (e.node === 'purchase_planning' && e.status === 'PURCHASE_PLAN_VERIFIED') ||
            (e.node === 'd4_registry_execution' && e.status === 'REGISTERED_READ_VERIFIED')).length ?? 0,
        count: ingredientIds.length, ingredientIds, readOnly: !purchaseFlow,
        replayCached: Boolean(durableReadOnly && existing?.status === 'SUCCEEDED'),
        checkpointDurable: Boolean(durableRun), auditDurable: true,
        approvalOrPurchaseAttempted: Boolean(result.purchaseRequestId),
        scanSessionId
    };
    const log = await agentRepository.createLog({
        action: purchaseFlow
            ? (result.status === 'SUCCEEDED' ? 'AGENT_LANGGRAPH_PURCHASING' :
                'AGENT_LANGGRAPH_PURCHASING_PENDING_OR_HELD')
            : (result.status === 'SUCCEEDED' ? 'AGENT_LANGGRAPH_READONLY' :
                'AGENT_LANGGRAPH_READONLY_HELD'),
        input: JSON.stringify({
            scanSessionId, ingredientIds,
            triggerType: scope.triggerType, sourceId: scope.sourceId,
            businessActorId: scope.businessActorId,
            executionPrincipal: restrictedPrincipal ? actorId : undefined,
            readOnly: !purchaseFlow, purchasingApprovalExternal: purchaseFlow
        }),
        output: JSON.stringify(audit),
        reasoning: purchaseFlow ?
            'Actual production LangGraph purchasing workflow; any proposal/PR is independently Backend-authorized, with external ADMIN approval, versioned source, durable checkpoint and AgentLog.' : durableReadOnly ?
                'Actual LangGraph READ analysis with PostgreSQL checkpoint and independent AgentLog audit; no purchasing authority.' :
                'Actual LangGraph READ analysis with current Prisma; AgentLog audit only, no graph checkpoint.',
        result: result.status === 'SUCCEEDED' ? 'SUCCESS' : 'SKIPPED',
        fallback_used: false,
        reference_type: 'AgentGraphReadOnly', reference_id: result.graphId,
        creator: restrictedPrincipal ? undefined : { connect: { id: actorId } }
    });
    console.info('[AgentAudit]', JSON.stringify({
        scanSessionId, graphId: result.graphId,
        auditId: log.id, status: result.status, checkpointDurable: audit.checkpointDurable,
        registeredBackendReads: audit.registeredBackendReads,
        decision: result.d4Recommendation?.status, reasons: result.d4Recommendation?.reasons,
        confirmed: result.d4Recommendation?.confirmed,
        approvalOrPurchaseAttempted: audit.approvalOrPurchaseAttempted
    }));
    return {
        ...audit, log, verified: result.status === 'SUCCEEDED' &&
            (observationOnly ? result.trace.some(event => event.status === 'INVENTORY_OBSERVATION_VERIFIED') :
                result.execution?.outcome?.verified === true)
    };
}

/** No raw provider, SQL, LLM output or authorization tokens are placed in a log. */
export async function logLiveGraphHold(actorId: string, scanSessionId: string, error: unknown) {
    const reason = cleanError(error);
    return agentRepository.createLog({
        action: 'AGENT_LANGGRAPH_READONLY_HELD',
        input: JSON.stringify({ scanSessionId, readOnly: true }),
        output: JSON.stringify({
            scanSessionId, status: 'HELD_POLICY', reason,
            checkpointDurable: false, approvalOrPurchaseAttempted: false
        }),
        reasoning: 'Graph live preflight denied or data uncertain; no proposal, PR/PO or stock write.',
        result: 'SKIPPED', fallback_used: false,
        reference_type: 'AgentGraphReadOnly', reference_id: scanSessionId,
        creator: { connect: { id: actorId } }
    });
}
