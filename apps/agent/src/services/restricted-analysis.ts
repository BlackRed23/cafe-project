import { createHash } from 'node:crypto';
import { prisma, claimInventoryAlert, completeInventoryAlert, trackedInventoryAlertKeys,
    readCommittedInventoryEventScope, inventoryExpiryCutoff, packagedStockBalance, type InventoryEventScope } from '@cafe-project/database';
import { z } from 'zod';
import { agentRepository } from '../repositories/agent.repository';
import { runLiveReadOnlyGraph, runLiveProductReadOnlyGraph } from '../workflows/orchestration/read-only-graph';
import { AgentHttpError } from '../errors/http-error';
import { withRestrictedReadIdentity, restrictedReadToken } from '../integrations/backend/restricted-read-identity';
import { runPendingPurchaseGraph, pendingPurchaseReason, type PurchaseScanOutcome } from '../workflows/orchestration/pending-purchase-graph';
import { runOptimizedPendingBatch, procurementKey, type ProcurementReadSource } from '../workflows/orchestration/optimized-purchase-batch';
import { getScanConfig } from '../config/scan-config';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
export const businessEventSchema = z.strictObject({
    triggerType: z.enum(['ORDER_STOCK_CONSUMED', 'STOCKTAKE_APPROVED',
        'INGREDIENT_IMPORTED', 'INGREDIENT_WASTE', 'INVENTORY_IMPORTED',
        'INVENTORY_ADJUSTED', 'PURCHASE_RECEIVED', 'SIMULATION_CHANGED']),
    sourceId: id,
    actorId: id
});
export type BusinessEvent = z.infer<typeof businessEventSchema>;
// Serialize committed events instead of acknowledging BUSY and losing their
// immediate analysis. The database claim still rejects superseded events.
let executionTail: Promise<void> = Promise.resolve();

const scanId = (parts: unknown[]) => 'event_' + createHash('sha256')
    .update(JSON.stringify(parts)).digest('hex').slice(0, 48);

type EventScope = InventoryEventScope;
const readEventScope = async (event: BusinessEvent): Promise<EventScope> => {
    try { return await readCommittedInventoryEventScope(prisma, event); }
    catch (error) {
        if (error instanceof Error && ['BUSINESS_EVENT_UNVERIFIED', 'BUSINESS_EVENT_FORBIDDEN'].includes(error.message))
            throw new AgentHttpError(403, error.message);
        throw error;
    }
};

const executeScoped = async (trigger: string, sourceId: string, scope: EventScope,
    businessActorId?: string) => {
    const ingredientIds = [...new Set(scope.ingredientIds)].sort();
    const productIds = [...new Set(scope.productIds)].sort();
    if ((!ingredientIds.length && !productIds.length) || ingredientIds.length + productIds.length > 100 ||
        [...ingredientIds, ...productIds].some(value => !id.safeParse(value).success)) {
        throw new Error('INVALID_INVENTORY_SCOPE');
    }
    const previous = executionTail;
    let release!: () => void;
    executionTail = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try {
        const scans: Array<{ scanSessionId: string; graphId?: string;
            status: string; checkpointDurable?: boolean; purchase?: PurchaseScanOutcome }> = [];
        const deferred: Array<{ source: ProcurementReadSource; claim: NonNullable<Awaited<ReturnType<typeof claimInventoryAlert>>> }> = [];
        // One scoped item per graph keeps the native tool call and its
        // observation unambiguous for both kinds of inventory.
        const chunkSize = 1;
        for (const kind of ['INGREDIENT', 'PRODUCT'] as const) {
          const ids = kind === 'INGREDIENT' ? ingredientIds : productIds;
          for (let offset = 0; offset < ids.length; offset += chunkSize) {
            const chunk = ids.slice(offset, offset + chunkSize);
            const event = businessActorId ? businessEventSchema.parse({ triggerType: trigger, sourceId, actorId: businessActorId }) : undefined;
            const claim = await claimInventoryAlert(prisma, kind, chunk[0]!, event);
            if (!claim) continue;
            // Each scheduled item has a fresh, bounded attestation window.
            const graphSource = event ? sourceId : new Date().toISOString();
            const session = kind === 'INGREDIENT'
                ? scanId([trigger, graphSource, chunk, claim.attempt])
                : scanId([trigger, graphSource, 'PRODUCT', chunk, claim.attempt]);
            let graph;
            let itemName: string | undefined;
            try {
                if (event) {
                    const item = kind === 'PRODUCT'
                        ? await prisma.product.findUnique({ where: { id: chunk[0]! }, select: { name: true } })
                        : await prisma.ingredient.findUnique({ where: { id: chunk[0]! }, select: { name: true } });
                    itemName = item?.name ?? (kind === 'PRODUCT' ? 'Sản phẩm' : 'Nguyên liệu');
                    await agentRepository.createLog({
                        action: 'AGENT_INVENTORY_EVENT_ACCEPTED', result: 'SUCCESS', fallback_used: false,
                        reference_type: kind, reference_id: chunk[0]!,
                        input: JSON.stringify({ ...event, scanSessionId: session, itemType: kind, itemId: chunk[0],
                            ...(kind === 'PRODUCT' ? { productId: chunk[0] } : { ingredientId: chunk[0] }) }),
                        output: JSON.stringify({ itemName, scanSessionId: session, status: 'ACCEPTED',
                            notification: { title: 'AI Agent đã tiếp nhận biến động kho',
                                description: `${itemName}: đã ghi nhận biến động tồn kho và AI Agent bắt đầu phân tích nhu cầu nhập hàng.` } }),
                        reasoning: 'AI Agent đã xác minh sự kiện kho và nhận quyền xử lý; chưa có kết quả phân tích.'
                    });
                }
                graph = await withRestrictedReadIdentity({ principal: 'SYSTEM_READ_ONLY',
                    trigger, sourceId: graphSource, businessActorId,
                    ...(kind === 'INGREDIENT' ? { ingredientIds: chunk } : { productIds: chunk }),
                    scanSessionId: session, alertAttempt: claim.attempt, expiresAt: Date.now() + 300000 }, async () => {
                    // Same verified observation and PENDING action continuation
                    // used by the ADMIN's manual scan. No user impersonation.
                    const options = { triggerType: trigger, sourceId: graphSource, businessActorId,
                        inventoryObservationOnly: true as const, purchasePlanning: true as const };
                    const result = kind === 'PRODUCT'
                        ? await runLiveProductReadOnlyGraph({ ...options, scope: 'PRODUCT', productIds: chunk },
                            'SYSTEM_READ_ONLY', session, true)
                        : await runLiveReadOnlyGraph({ ...options, scope: 'INGREDIENT', ingredientIds: chunk },
                            'SYSTEM_READ_ONLY', session, undefined, false, true);
                    let purchase: PurchaseScanOutcome | undefined;
                    let pending: ProcurementReadSource | undefined;
                    const verified = result.status === 'SUCCEEDED' && result.checkpointDurable &&
                        result.trace.some(entry => entry.status === 'INVENTORY_OBSERVATION_VERIFIED');
                    if (verified && result.purchasePlan &&
                        result.trace.some(entry => entry.status === 'PURCHASE_PLAN_VERIFIED')) {
                        const source = { graphId: result.graphId, auditId: result.log.id, scanSessionId: session,
                            plan: result.purchasePlan };
                        if (result.purchasePlan.decision === 'READY') {
                            pending = { ...source, attestation: restrictedReadToken() };
                        } else {
                            purchase = await runPendingPurchaseGraph('SYSTEM_READ_ONLY', source);
                            await agentRepository.createLog({ action: 'AGENT_PENDING_PR_HELD',
                                input: JSON.stringify({ scanSessionId: session, graphId: result.graphId,
                                    triggerType: trigger, sourceId: graphSource, businessActorId,
                                    executionPrincipal: 'SYSTEM_READ_ONLY', itemType: kind, itemId: chunk[0],
                                    ...(kind === 'INGREDIENT' ? { ingredientId: chunk[0] } : { productId: chunk[0] }) }),
                                output: JSON.stringify({ scanSessionId: session, itemName, state: purchase.state,
                                    reason: purchase.reasonCode, requests: purchase.requests,
                                    review: result.purchasePlan.review,
                                    ...(purchase.state === 'EXISTS' ? { notification: {
                                        title: 'Cần xem lại yêu cầu nhập hàng', description: purchase.reason,
                                        link: '/admin/purchase-requests/' + encodeURIComponent(purchase.requests?.[0]?.id ?? '')
                                    } } : {}) }),
                                reasoning: purchase.reason, result: 'SKIPPED', fallback_used: false,
                                reference_type: 'AgentGraphReadOnly', reference_id: result.graphId });
                        }
                    } else if (verified && result.trace.some(entry => entry.status === 'PURCHASE_NOT_NEEDED')) {
                        purchase = { state: 'NOT_NEEDED', reasonCode: 'NO_SHORTAGE', reason: pendingPurchaseReason('NO_SHORTAGE') };
                    }
                    return { graphId: result.graphId, status: result.status,
                        checkpointDurable: result.checkpointDurable, purchase, pending,
                        planDecision: result.purchasePlan?.decision };
                });
                // A verified hold completes only this observation. A new
                // committed inventory event may require another review.
                // Transient read/authorization errors stay recoverable. An
                // uncertain write is held for human reconciliation, never retried blindly.
                const purchase = graph.purchase;
                const settled = Boolean(purchase && (
                    ['CREATED', 'EXISTS', 'NOT_NEEDED', 'UNCONFIRMED'].includes(purchase.state) ||
                    (graph.planDecision === 'BLOCKED' && purchase.state === 'BLOCKED')));
                if (graph.pending) deferred.push({ source: graph.pending, claim });
                else await completeInventoryAlert(prisma, claim, settled);
            } catch (error) {
                if (error instanceof Error && error.message === 'REPLAYED_EVENT') {
                    scans.push({ scanSessionId: session, status: 'REPLAYED' as const });
                    continue;
                }
                const reason = error instanceof Error &&
                    ['INVALID_INVENTORY_SCOPE', 'FORBIDDEN', 'STALE_CONTEXT',
                        'INVALID_GRAPH_CHECKPOINT'].includes(error.message)
                    ? error.message : 'UNVERIFIED_GRAPH_EXECUTION';
                await agentRepository.createLog({ action: 'AGENT_BUSINESS_EVENT_SCOPE_FAILED',
                    input: JSON.stringify({ scanSessionId: session, triggerType: trigger,
                        sourceId: graphSource, businessActorId, scope: kind, ids: chunk }),
                    output: JSON.stringify({ scanSessionId: session, status: 'FAILED', reason,
                        writeOutcome: 'NOT_CONFIRMED' }),
                    reasoning: 'Không hoàn thành được phân tích thiếu hàng; cần kiểm tra nhật ký trước khi xử lý lại.',
                    result: 'FAILED', fallback_used: false,
                    reference_type: 'AgentGraphReadOnly', reference_id: session });
                scans.push({ scanSessionId: session, status: 'FAILED' as const });
                continue;
            }
            scans.push({ scanSessionId: session, graphId: graph.graphId,
                status: graph.purchase && ['CREATED', 'EXISTS', 'NOT_NEEDED'].includes(graph.purchase.state)
                    ? 'SUCCEEDED' : 'HELD_POLICY',
                checkpointDurable: graph.checkpointDurable, purchase: graph.purchase });
          }
        }
        if (deferred.length) {
            const outcomes = await runOptimizedPendingBatch('SYSTEM_READ_ONLY', deferred.map(d => d.source));
            for (const { source, claim } of deferred) {
                const purchase = outcomes.get(procurementKey(source.plan));
                const scan = scans.find(s => s.scanSessionId === source.scanSessionId);
                if (scan) {
                    scan.purchase = purchase;
                    scan.status = purchase && ['CREATED', 'EXISTS', 'NOT_NEEDED'].includes(purchase.state)
                        ? 'SUCCEEDED' : 'HELD_POLICY';
                }
                await completeInventoryAlert(prisma, claim, Boolean(purchase &&
                    ['CREATED', 'EXISTS', 'NOT_NEEDED', 'UNCONFIRMED'].includes(purchase.state)));
            }
        }
        return { status: !scans.length ? 'NO_NEW_SHORTAGE' as const :
            scans.every(scan => scan.status === 'REPLAYED') ? 'REPLAYED' as const :
            scans.every(scan => scan.status === 'SUCCEEDED' || scan.status === 'REPLAYED')
                ? 'VERIFIED' as const : 'HELD' as const,
            trigger, sourceId, scans };
    } finally {
        release();
    }
};

export const runCommittedBusinessEvent = async (event: BusinessEvent) => {
    const scope = await readEventScope(event);
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, trigger: event.triggerType,
            sourceId: event.sourceId, scans: [] };
    }
    return executeScoped(event.triggerType, event.sourceId, scope, event.actorId);
};

// DB prefilter only: the graph revalidates each selected item.
export async function inventoryScanCandidates(scope: 'ALL' | 'INGREDIENT' | 'PRODUCT' = 'ALL',
    includeNearThreshold = getScanConfig().includeNearThreshold) {
    const now = new Date();
    const expiryCutoff = inventoryExpiryCutoff(now);
    const [ingredients, products, tracked, commitments] = await Promise.all([
        scope === 'PRODUCT' ? [] : prisma.ingredient.findMany({ where: { isActive: true, deletedAt: null },
            select: { id: true, name: true, quantity: true, reserved: true, minThreshold: true,
                batches: { select: { quantityRemaining: true, qualityStatus: true, expirationDate: true } } } }),
        scope === 'INGREDIENT' ? [] : prisma.inventory.findMany({ where: { product: { isActive: true, requiresRecipe: false,
            deletedAt: null, pendingDeleteUntil: null } },
            select: { id: true, productId: true, product: { select: { name: true } }, quantity: true, reservedStock: true, minThreshold: true,
                batches: { select: { quantity: true, expirationDate: true } } } }),
        trackedInventoryAlertKeys(prisma),
        prisma.purchaseRequestItem.findMany({ where: { request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
            select: { ingredientId: true, productId: true, inventoryId: true } })
    ]);
    const openIngredients = new Set(commitments.map(row => row.ingredientId));
    const openProducts = new Set(commitments.map(row => row.productId));
    const openInventories = new Set(commitments.map(row => row.inventoryId));
    const rank = (available: number, threshold: number, expiry: boolean, review: boolean, valid: boolean) =>
        !valid || available <= 0 ? 0 : expiry || (threshold > 0 && available <= threshold) ? 1 :
            review ? 2 : includeNearThreshold && threshold > 0 && available <= threshold * 1.5 ? 3 : 4;
    const targets = [...ingredients.map(row => {
        const eligible = row.batches.reduce((sum, lot) =>
            lot.qualityStatus === 'AVAILABLE' && (!lot.expirationDate || lot.expirationDate > now)
                ? sum.plus(lot.quantityRemaining) : sum, row.quantity.mul(0));
        const available = eligible.minus(row.reserved);
        const physical = row.batches.reduce((sum, lot) => sum.plus(lot.quantityRemaining), row.quantity.mul(0));
        const valid = physical.eq(row.quantity) && row.reserved.gte(0) && available.gte(0) &&
            !row.batches.some(lot => lot.quantityRemaining.lt(0));
        return { id: row.id, name: row.name, kind: 'INGREDIENT' as const, priority: rank(
            available.toNumber(), row.minThreshold.toNumber(),
            row.batches.some(lot => lot.quantityRemaining.gt(0) && lot.expirationDate !== null && lot.expirationDate <= expiryCutoff),
            openIngredients.has(row.id) || (!includeNearThreshold && tracked.has('INGREDIENT.' + row.id)), valid) };
    }), ...products.map(row => {
        const balance = packagedStockBalance(row, now);
        return { id: row.productId, name: row.product.name, kind: 'PRODUCT' as const, priority: rank(
            balance.available, row.minThreshold, row.batches.some(lot => lot.quantity > 0 && lot.expirationDate <= expiryCutoff),
            openProducts.has(row.productId) || openInventories.has(row.id) ||
                (!includeNearThreshold && tracked.has('PRODUCT.' + row.productId)), balance.valid) };
    })];
    return { targets: targets.filter(row => row.priority < 4).sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
        .map(({ id, name, kind }) => ({ id, name, kind })), skippedSafe: targets.filter(row => row.priority === 4).length };
}

export type ScanScopeFilter = 'ALL' | 'INGREDIENT' | 'PRODUCT';
export type ScanCandidate = { id: string; kind: 'INGREDIENT' | 'PRODUCT' };
export type ScanTargetIds = { ingredientIds?: readonly string[]; productIds?: readonly string[] };

export const hasExplicitScanIds = (ids: ScanTargetIds) =>
    Boolean(ids.ingredientIds?.length || ids.productIds?.length);

/**
 * Pure target selection. With any explicit ID, only exactly those IDs are
 * scanned; a kind without IDs contributes 0 items. Without IDs, every
 * in-scope candidate is kept. Candidate order is preserved, duplicates dropped.
 */
export function resolveScanTargets<T extends ScanCandidate>(
    scope: ScanScopeFilter,
    ids: ScanTargetIds,
    candidates: readonly T[]
): T[] {
    const ingredientIds = new Set(ids.ingredientIds ?? []);
    const productIds = new Set(ids.productIds ?? []);
    const explicit = ingredientIds.size > 0 || productIds.size > 0;
    const seen = new Set<string>();
    return candidates.filter(candidate => {
        if (scope !== 'ALL' && candidate.kind !== scope) return false;
        if (explicit && !(candidate.kind === 'INGREDIENT' ? ingredientIds : productIds).has(candidate.id)) return false;
        const key = candidate.kind + ':' + candidate.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export const runScheduledReadOnlyAnalysis = async (config = getScanConfig()) => {
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, scans: [] };
    }
    if (!config.graphReadOnlyEnabled) {
        return { status: 'GRAPH_DISABLED' as const, scans: [] };
    }
    const { targets } = await inventoryScanCandidates('ALL', config.includeNearThreshold);
    const low = targets.filter(row => row.kind === 'INGREDIENT').map(row => row.id);
    const lowProducts = targets.filter(row => row.kind === 'PRODUCT').map(row => row.id);
    if (!low.length && !lowProducts.length) return { status: 'NO_RISK' as const, scans: [] };
    if (low.length + lowProducts.length > 100) return { status: 'SCOPE_LIMIT' as const, scans: [] };
    const slot = new Date();
    slot.setUTCSeconds(0, 0);
    return executeScoped('SCHEDULED', slot.toISOString(), { ingredientIds: low, productIds: lowProducts });
};
