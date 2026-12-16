import { createHash, randomUUID } from 'node:crypto';
import { prisma, claimInventoryAlert, completeInventoryAlert, trackedInventoryAlertKeys,
    readCommittedInventoryEventScope, inventoryExpiryCutoff, packagedStockBalance,
    computeLiveReconciliationStateVersion, savePurchaseReconciliationProposal, type InventoryEventScope, type StoredPurchaseReconciliationProposal } from '@cafe-project/database';
import { z } from 'zod';
import { agentRepository } from '../repositories/agent.repository';
import { runLiveReadOnlyGraph, runLiveProductReadOnlyGraph } from '../workflows/orchestration/read-only-graph';
import { AgentHttpError } from '../errors/http-error';
import { withRestrictedReadIdentity, restrictedReadToken, restrictedReadIdentity } from '../integrations/backend/restricted-read-identity';
import {
    runPendingPurchaseGraph, runPendingPurchaseBatch, purchaseReadKey, type PurchaseReadSource,
    pendingPurchaseReason, type PurchaseScanOutcome, verificationReason
} from '../workflows/orchestration/pending-purchase-graph';
import { getScanConfig } from '../config/scan-config';
import { demoTrace, runtimeEvent, runContext } from '../integrations/llm/demo-trace';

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
    businessActorId?: string, recovery?: 'STARTUP' | 'PERIODIC') =>
    runContext.run({ runId: randomUUID(), llmCalls: 0 }, async () => {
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
    const startedAtMs = Date.now();
    try {
        const scans: Array<{ scanSessionId: string; graphId?: string;
            status: string; checkpointDurable?: boolean; purchase?: PurchaseScanOutcome;
            prType?: 'PR_CREATED_STANDARD' | 'PR_CREATED_PRELIMINARY' | null }> = [];
        const claims = new Map<string, { kind: string; itemId: string; attempt: string }>();
        const existing = new Set<string>();
        const required = new Set<string>();
        const pending: Array<{ read: PurchaseReadSource; claim: NonNullable<Awaited<ReturnType<typeof claimInventoryAlert>>> }> = [];
        const analysisBySession = new Map<string, unknown>();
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
            claims.set(session, { kind, itemId: chunk[0]!, attempt: claim.attempt });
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
                    const verified = result.status === 'SUCCEEDED' && result.checkpointDurable &&
                        result.trace.some(entry => entry.status === 'INVENTORY_OBSERVATION_VERIFIED');
                    if (result.purchasePlan?.decision === 'READY') required.add(session);
                    analysisBySession.set(session, {
                        itemType: kind, itemId: chunk[0], itemName, graphStatus: result.status,
                        inventoryVerified: verified,
                        stock: 'productEvidence' in result ? result.productEvidence : undefined,
                        planDecision: result.purchasePlan?.decision,
                        planReason: result.purchasePlan?.reason ??
                            [...result.trace].reverse().find(entry => entry.code)?.code,
                        proposedQuantity: result.purchasePlan?.plan?.quantity,
                        quantityBasis: result.purchasePlan?.plan?.quantityBasis,
                        proposedSupplier: result.purchasePlan?.plan?.supplierName,
                        proposedUnitPrice: result.purchasePlan?.plan?.unitPrice
                    });
                    if (verified && result.purchasePlan &&
                        result.trace.some(entry => entry.status === 'PURCHASE_PLAN_VERIFIED')) {
                        const source = { graphId: result.graphId, auditId: result.log.id, scanSessionId: session,
                            plan: result.purchasePlan };
                        if (result.purchasePlan.decision === 'READY' || verificationReason(result.purchasePlan)) {
                            pending.push({ read: { ...source, identity: restrictedReadIdentity(), attestation: restrictedReadToken() }, claim });
                        } else {
                            purchase = await runPendingPurchaseGraph('SYSTEM_READ_ONLY', source);
                            const recon = result.purchasePlan.review?.reconciliation;
                            const openRequests = [...new Map(result.purchasePlan.requests.map(row => [row.id, row])).values()];
                            if (purchase.state === 'EXISTS') for (const row of openRequests) existing.add(row.id);
                            let reconciliationAction: string | undefined;
                            let deduplicated = false;
                            for (const row of openRequests) {
                                if (purchase.state !== 'EXISTS' || !recon?.decision || !recon.stateVersion) continue;
                                const prId = row.id;
                                const split = openRequests.length > 1;
                                const live = split ? await computeLiveReconciliationStateVersion(
                                    prisma, prId, kind, chunk[0]!, new Date(result.purchasePlan.capturedAt)) : null;
                                if (split && (!live?.stateVersion || live.prStatus !== row.status)) continue;
                                const batchId = trigger === 'SIMULATION_CHANGED' ? graphSource : null;
                                const proposal: StoredPurchaseReconciliationProposal = {
                                    proposalId: 'recon_' + randomUUID().replace(/-/g, ''),
                                    itemType: kind,
                                    itemId: chunk[0]!,
                                    purchaseRequestId: prId,
                                    purchaseRequestNumber: row.requestNumber,
                                    purchaseRequestStatus: row.status,
                                    availableStock: recon.availableStock ?? '0',
                                    minThreshold: recon.minThreshold ?? '0',
                                    recalculatedDemandBase: recon.recalculatedDemandBase ?? result.purchasePlan.review?.grossDemandBase ?? null,
                                    currentPrQuantityBase: split
                                        ? kind === 'PRODUCT' ? String(Math.max(0, row.quantity - row.quantityReceived)) : null
                                        : recon.currentPrQuantityBase ?? recon.plannedBase ?? null,
                                    recommendedQuantityBase: split ? null : recon.recommendedQuantityBase ?? null,
                                    baseUnit: result.purchasePlan.review?.baseUnit ?? null,
                                    inboundQuantityBase: recon.inboundBase ?? null,
                                    inboundEvidence: recon.inboundEvidence,
                                    decision: split ? 'REVIEW' : recon.decision,
                                    canCancelEntirePr: !split && Boolean(recon.canCancelEntirePr),
                                    multiItemPr: split ? await prisma.purchaseRequestItem.count({ where: { requestId: prId } }) > 1
                                        : Boolean(recon.multiItemPr),
                                    reason: recon.decisionReason ?? purchase.reason ?? 'Cần ADMIN đối soát yêu cầu nhập hàng.',
                                    dataCompleteness: recon.dataCompleteness ?? 'INCOMPLETE',
                                    evaluatedAt: recon.evaluatedAt ?? result.purchasePlan.capturedAt,
                                    graphId: result.graphId,
                                    batchId,
                                    scanSessionId: session,
                                    stateVersion: live?.stateVersion ?? recon.stateVersion
                                };
                                const logInput = JSON.stringify({
                                    scanSessionId: session,
                                    graphId: result.graphId,
                                    batchId,
                                    purchaseRequestId: prId,
                                    triggerType: trigger,
                                    sourceId: graphSource,
                                    itemType: kind,
                                    itemId: chunk[0]!,
                                    ...(kind === 'INGREDIENT' ? { ingredientId: chunk[0] } : { productId: chunk[0] })
                                });
                                console.info('[PR_RECONCILIATION_STARTED]', logInput);
                                const saved = await savePurchaseReconciliationProposal(prisma, proposal);
                                deduplicated = saved.deduplicated;
                                const reconPayload = {
                                    proposalId: proposal.proposalId,
                                    batchId,
                                    graphId: result.graphId,
                                    purchaseRequestId: prId,
                                    purchaseRequestNumber: proposal.purchaseRequestNumber,
                                    purchaseRequestStatus: proposal.purchaseRequestStatus,
                                    itemName,
                                    availableStock: proposal.availableStock,
                                    minThreshold: proposal.minThreshold,
                                    recalculatedDemandBase: proposal.recalculatedDemandBase,
                                    currentPrQuantityBase: proposal.currentPrQuantityBase,
                                    recommendedQuantityBase: proposal.recommendedQuantityBase,
                                    baseUnit: proposal.baseUnit,
                                    inboundQuantityBase: proposal.inboundQuantityBase,
                                    inboundEvidence: proposal.inboundEvidence,
                                    decision: proposal.decision,
                                    canCancelEntirePr: proposal.canCancelEntirePr,
                                    multiItemPr: proposal.multiItemPr,
                                    dataCompleteness: proposal.dataCompleteness,
                                    stateVersion: proposal.stateVersion,
                                    evaluatedAt: proposal.evaluatedAt,
                                    deduplicated
                                };
                                console.info('[PR_RECONCILIATION_COMPLETED]', JSON.stringify(reconPayload));
                                await agentRepository.createLog({
                                    action: 'PR_RECONCILIATION_COMPLETED',
                                    result: proposal.decision,
                                    fallback_used: false,
                                    reference_type: 'PurchaseRequest',
                                    reference_id: prId,
                                    input: logInput,
                                    output: JSON.stringify(reconPayload),
                                    reasoning: proposal.reason
                                });
                                const actionMap: Partial<Record<StoredPurchaseReconciliationProposal['decision'], { action: string; title: string }>> = {
                                    CANCEL: { action: 'PR_CANCEL_RECOMMENDED', title: 'AI Agent đề xuất hủy yêu cầu nhập hàng' },
                                    DECREASE: { action: 'PR_DECREASE_RECOMMENDED', title: 'AI Agent đề xuất giảm lượng nhập' },
                                    INCREASE: { action: 'PR_INCREASE_RECOMMENDED', title: 'AI Agent đề xuất tăng lượng nhập' },
                                    KEEP: { action: 'PR_KEEP_RECOMMENDED', title: 'AI Agent đề xuất giữ nguyên yêu cầu nhập' }
                                };
                                const mapped = actionMap[proposal.decision];
                                if (mapped && !deduplicated) {
                                    reconciliationAction = mapped.action;
                                    console.info(`[${mapped.action}]`, JSON.stringify(reconPayload));
                                    await agentRepository.createLog({
                                        action: mapped.action,
                                        result: 'RECOMMENDED',
                                        fallback_used: false,
                                        reference_type: 'PurchaseRequest',
                                        reference_id: prId,
                                        input: logInput,
                                        output: JSON.stringify({
                                            ...reconPayload,
                                            notification: {
                                                title: mapped.title,
                                                description: `${itemName}: ${proposal.reason}`,
                                                link: '/admin/purchase-requests/' + encodeURIComponent(prId)
                                            }
                                        }),
                                        reasoning: proposal.reason
                                    });
                                }
                            }
                            await agentRepository.createLog({ action: 'AGENT_PENDING_PR_HELD',
                                input: JSON.stringify({ scanSessionId: session, graphId: result.graphId,
                                    triggerType: trigger, sourceId: graphSource, businessActorId,
                                    executionPrincipal: 'SYSTEM_READ_ONLY', itemType: kind, itemId: chunk[0],
                                    ...(kind === 'INGREDIENT' ? { ingredientId: chunk[0] } : { productId: chunk[0] }) }),
                                output: JSON.stringify({ scanSessionId: session, itemName, state: purchase.state,
                                    reason: purchase.reasonCode, requests: purchase.requests,
                                    review: result.purchasePlan.review,
                                    ...(reconciliationAction ? { reconciliationAction, reconciliationNotified: true } : {}),
                                    ...(deduplicated ? { deduplicated: true } : {}),
                                    ...(purchase.state === 'EXISTS' && !reconciliationAction && !deduplicated ? { notification: {
                                        title: 'Cần đối soát yêu cầu nhập hàng', description: purchase.reason,
                                        link: openRequests.length === 1 ? '/admin/purchase-requests/' + encodeURIComponent(openRequests[0]!.id) : '/admin/purchase-requests'
                                    } } : {}) }),
                                reasoning: purchase.reason, result: 'SKIPPED', fallback_used: false,
                                reference_type: 'AgentGraphReadOnly', reference_id: result.graphId });
                        }
                    } else if (verified && result.trace.some(entry => entry.status === 'PURCHASE_NOT_NEEDED')) {
                        purchase = { state: 'NOT_NEEDED', reasonCode: 'NO_SHORTAGE', reason: pendingPurchaseReason('NO_SHORTAGE') };
                    }
                    return { graphId: result.graphId, status: result.status,
                        checkpointDurable: result.checkpointDurable, purchase,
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
                if (purchase) await completeInventoryAlert(prisma, claim, settled);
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
                checkpointDurable: graph.checkpointDurable, purchase: graph.purchase,
                prType: graph.purchase?.prType ?? null });
          }
        }
        if (pending.length && !scans.some(scan => scan.status === 'FAILED')) {
            const outcomes = await runPendingPurchaseBatch('SYSTEM_READ_ONLY', pending.map(entry => entry.read));
            for (const { read, claim } of pending) {
                const scan = scans.find(entry => entry.scanSessionId === read.scanSessionId);
                const purchase = outcomes.get(purchaseReadKey(read.plan));
                if (!scan || !purchase) continue;
                scan.purchase = purchase;
                scan.prType = purchase.prType ?? null;
                const done = ['CREATED', 'EXISTS', 'NOT_NEEDED'].includes(purchase.state);
                scan.status = done ? 'SUCCEEDED' : 'HELD_POLICY';
                if (purchase.state === 'EXISTS' && purchase.request) existing.add(purchase.request.purchaseRequestId);
                await completeInventoryAlert(prisma, claim, done || purchase.state === 'UNCONFIRMED');
            }
        }
        const created = scans.flatMap(({ purchase }) => purchase?.state === 'CREATED' && purchase.request
            ? [purchase.request] : []);
        const unique = new Map(created.map(entry => [entry.purchaseRequestId, entry]));
        const prSummary = {
            analyzedItems: analysisBySession.size,
            failedItems: scans.filter(scan => scan.status === 'FAILED').length,
            blockedItems: scans.filter(scan => scan.status === 'HELD_POLICY').length,
            existingRequests: existing.size,
            readyForPurchase: required.size,
            itemsWithCreatedRequests: scans.filter(scan => scan.purchase?.state === 'CREATED').length,
            suppliers: new Set(created.map(entry => entry.supplierId).filter(id => id && id !== 'UNASSIGNED_SUPPLIER')).size,
            requestsCreated: unique.size,
            linesCreated: created.length
        };
        const result = { status: !scans.length ? 'NO_NEW_SHORTAGE' as const :
            scans.every(scan => scan.status === 'REPLAYED') ? 'REPLAYED' as const :
            scans.every(scan => scan.status === 'SUCCEEDED' || scan.status === 'REPLAYED')
                ? 'VERIFIED' as const : 'HELD' as const,
            trigger, sourceId, scans };
        const context = runContext.getStore()!;
        const items = scans.map(scan => ({ ...claims.get(scan.scanSessionId), scanSessionId: scan.scanSessionId,
            graphId: scan.graphId, checkpointDurable: scan.checkpointDurable, status: scan.status,
            purchaseState: scan.purchase?.state, prId: scan.purchase?.request?.purchaseRequestId }));
        const summary = { trigger, sourceId, recovery, runId: context.runId, status: result.status,
            scopeCount: ingredientIds.length + productIds.length, claimedSessions: claims.size,
            graphIds: items.map(item => item.graphId).filter(Boolean), prSummary,
            createdPrIds: [...unique.keys()], existingPrIds: [...existing], llmCalls: context.llmCalls,
            noActionReason: !claims.size ? 'NO_ALERT_CLAIMED' : undefined, durationMs: Date.now() - startedAtMs };
        if (!recovery || claims.size || recovery === 'STARTUP' || process.env.AGENT_LOG_IDLE_CHECKS === 'YES')
            runtimeEvent('RESULT', 'AGENT_MAIN_RESULT', summary);
        if (claims.size) demoTrace('[WORKFLOW_EVIDENCE]', { items, analysis: [...analysisBySession.values()] });
        if (recovery && claims.size) {
            const completed = items.filter(item => item.status === 'SUCCEEDED' || item.status === 'REPLAYED').length;
            const outcome = completed === items.length ? 'COMPLETED' : completed ? 'PARTIAL' : 'FAILED';
            const title = outcome === 'COMPLETED' ? 'Đã khôi phục kiểm tra tồn kho' :
                outcome === 'PARTIAL' ? 'Khôi phục một phần kiểm tra tồn kho' : 'Khôi phục kiểm tra tồn kho thất bại';
            const description = `${completed}/${items.length} mục hoàn tất. PR mới ${unique.size}, đã có ${existing.size}. ` +
                (completed < items.length ? 'ADMIN cần kiểm tra các mục chưa hoàn tất. ' : '') +
                items.slice(0, 3).map(item => item.itemId?.slice(0, 12)).join(', ') +
                (unique.size ? ' · PR mới ' + [...unique.keys()][0]?.slice(0, 12) : '') +
                (existing.size ? ' · PR cũ ' + [...existing][0]?.slice(0, 12) : '');
            const digest = createHash('sha256').update(JSON.stringify(items.map(item => item.attempt))).digest('hex');
            // AgentLog public projection accepts UUID-shaped references, not opaque hashes.
            const id = [digest.slice(0, 8), digest.slice(8, 12), '8' + digest.slice(13, 16),
                'a' + digest.slice(17, 20), digest.slice(20, 32)].join('-');
            try {
                await prisma.agentLog.upsert({ where: { id }, update: {}, create: {
                    id, action: 'AGENT_ALERT_RECOVERY', reference_type: 'RECOVERY', reference_id: context.runId,
                    result: outcome, output: JSON.stringify({ ...summary, items, outcome, completed,
                        remaining: items.length - completed, notification: { title, description } })
                } });
                runtimeEvent('NOTIFICATION', 'ADMIN_RECOVERY_RECORDED', { outcome, completed, id });
            } catch {
                runtimeEvent('NOTIFICATION', 'ADMIN_RECOVERY_WRITE_FAILED', { outcome, id }, true);
            }
        }
        return result;
    } catch (error) {
        runtimeEvent('RESULT', 'AGENT_MAIN_RESULT', { trigger, sourceId, recovery, status: 'FAILED',
            scopeCount: ingredientIds.length + productIds.length, llmCalls: runContext.getStore()?.llmCalls,
            durationMs: Date.now() - startedAtMs }, true);
        throw error;
    } finally {
        release();
    }
});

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

export const recoverPendingInventoryAlerts = async (phase: 'STARTUP' | 'PERIODIC', config = getScanConfig()) => {
    const started = Date.now();
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, recovered: 0 };
    }
    if (!config.graphReadOnlyEnabled) {
        return { status: 'GRAPH_DISABLED' as const, recovered: 0 };
    }
    const prefix = 'agent.inventory-alert.v1.';
    const rows = await prisma.systemSetting.findMany({
        where: { key: { startsWith: prefix } },
        select: { key: true, value: true }
    });
    const now = Date.now();
    const ingredientIds: string[] = [];
    const productIds: string[] = [];
    for (const row of rows) {
        if (row.key.endsWith('.warning')) continue;
        let state: { status?: string; attemptedAt?: number } | undefined;
        try { state = JSON.parse(row.value) as { status?: string; attemptedAt?: number }; } catch { continue; }
        const recoverable = state?.status === 'PENDING' ||
            (state?.status === 'RUNNING' && now - (state.attemptedAt ?? 0) >= 300000);
        if (!recoverable) continue;
        const rest = row.key.slice(prefix.length);
        if (rest.startsWith('INGREDIENT.')) ingredientIds.push(rest.slice('INGREDIENT.'.length));
        else if (rest.startsWith('PRODUCT.')) productIds.push(rest.slice('PRODUCT.'.length));
    }
    const scope = [...ingredientIds.map(id => ({ kind: 'INGREDIENT', id })), ...productIds.map(id => ({ kind: 'PRODUCT', id }))];
    let recovered = 0;
    for (let i = 0; i < scope.length; i += 100) {
        const batch = scope.slice(i, i + 100);
        const result = await executeScoped('SCHEDULED', new Date().toISOString(), {
            ingredientIds: batch.filter(row => row.kind === 'INGREDIENT').map(row => row.id),
            productIds: batch.filter(row => row.kind === 'PRODUCT').map(row => row.id)
        }, undefined, phase);
        recovered += result.scans.filter(scan => scan.status === 'SUCCEEDED' || scan.status === 'REPLAYED').length;
    }
    if (phase === 'STARTUP' || !scope.length && process.env.AGENT_LOG_IDLE_CHECKS === 'YES')
        runtimeEvent('RECOVERY', 'RECOVERY_CHECK', { phase, scopeCount: scope.length, recovered,
            durationMs: Date.now() - started, reason: scope.length ? undefined : 'NO_PENDING_OR_EXPIRED_ALERTS' });
    return { recovered };
};
