import { prisma, Prisma, prepareInventoryAlert, readCommittedInventoryEventScope, inventoryExpiryCutoff, packagedStockBalance, type InventoryBusinessEvent, type InventoryEventScope } from '@cafe-project/database';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { agentFailureLogService } from './agent-failure-log.service';

type ScanInventoryInput = {
    inventoryObservationOnly?: true;
    createPendingPurchaseRequests?: true;
    productIds?: string[];
    ingredientIds?: string[];
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    scanBatch?: boolean;
    triggerType?: string;
    sourceType?: string;
    sourceId?: string;
    note?: string;
};

type RecommendReorderInput = {
    productIds?: string[];
    ingredientIds?: string[];
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    force?: boolean;
};

const AGENT_SERVICE_URL = process.env.AGENT_BASE_URL || 'http://localhost:5055';
const internalSecret = () => {
    const secret = process.env.AGENT_INTERNAL_TOKEN;
    if (!secret || !/^[A-Za-z0-9_-]{43,}$/.test(secret) || new Set(secret).size < 12)
        throw new AgentServiceError('Invalid internal Agent authentication configuration.', 503);
    return secret;
};
const authorize = async (method: string, path: string, userId?: string) => {
    if (method === 'POST' && path === '/internal/agent/logs' && !userId) return;
    if (!userId) throw new AgentServiceError('Forbidden', 403);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } })
        .catch(() => { throw new AgentServiceError('Agent authorization unavailable.', 503); });
    const roles = (method === 'POST' && path === '/internal/agent/business-event')
        ? ['ADMIN', 'STAFF'] : ['ADMIN'];
    if (!user?.isActive || !roles.includes(user.role)) throw new AgentServiceError('Forbidden', 403);
};
const rethrowSecurityError = (error: unknown) => {
    if (error instanceof AgentServiceError && [401, 403, 503].includes(error.statusCode || 0)) throw error;
};
const configuredTimeout = Number(process.env.AGENT_SERVICE_TIMEOUT_MS || '5000');
const AGENT_SERVICE_TIMEOUT_MS = Number.isSafeInteger(configuredTimeout) &&
    configuredTimeout > 0 && configuredTimeout <= 300000 ? configuredTimeout : 5000;
// Scan includes provider, Registry reads, source revalidation and audit.
// The Agent process owns its workflow flags; API must not depend on copies
// of those flags to allow sufficient time for a bounded scan response.
const scanDeadline = (method: string, path: string) =>
    path === '/internal/agent/ai-purchase-proposal' || path.startsWith('/internal/agent/inventory-analysis')
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 15000) :
    method === 'POST' && ['/internal/agent/scan-inventory', '/internal/agent/workflow-verification',
        '/internal/agent/business-event'].includes(path)
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 180000) : AGENT_SERVICE_TIMEOUT_MS;

class AgentServiceError extends Error {
    constructor(message: string, readonly statusCode?: number) {
        super(message);
    }
}

export const resumeGraphPurchasing = (input: { scanSessionId: string; ingredientIds: string[] }, actorId: string) =>
    requestJson<unknown>('POST', '/internal/agent/graph-purchasing-resume', input, undefined, actorId);

export type RestoreAgentEvaluationStatus =
    | 'SKIPPED_DISCONTINUED'
    | 'STOCK_SUFFICIENT'
    | 'NO_NEW_ANALYSIS'
    | 'AGENT_DISABLED'
    | 'DISPATCHED'
    | 'VERIFICATION_FAILED';

export type RestoreItemStockSummary = {
    itemType: 'PRODUCT' | 'INGREDIENT';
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
    decision: 'SUFFICIENT' | 'QUALIFIED' | 'INCONSISTENT' | 'DISCONTINUED';
};

export type RestoreAgentEvaluation = {
    status: RestoreAgentEvaluationStatus;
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

export type RestoreBatchContext = {
    requestedCount: number;
    succeededCount: number;
    failedCount: number;
    totalRestoredQuantity: number;
    ledgerCount: number;
    restored: Array<{
        productId: string;
        productName: string;
        productSku: string;
        unit: string;
        productIsActive: boolean;
        stockKind: 'PRODUCT' | 'INGREDIENT';
        ingredientIds: string[];
        decreasedQuantity: number;
        stockBeforeRestore: number;
        restoredStock: number;
    }>;
    affectedProductIds: string[];
    affectedIngredientIds: string[];
};

const inspectScopeDetailedStockState = async (
    scope: InventoryEventScope,
    stockBeforeByProduct?: Map<string, number>
): Promise<{
    items: RestoreItemStockSummary[];
    allVerifiedSufficient: boolean;
    hasOpenPurchaseRequest: boolean;
    hasApprovedOrPo: boolean;
    hasExpiryRisk: boolean;
    inconsistentItems: RestoreItemStockSummary[];
}> => {
    const now = new Date();
    const expiryCutoff = inventoryExpiryCutoff(now);
    const zero = new Prisma.Decimal(0);
    const items: RestoreItemStockSummary[] = [];
    let allVerifiedSufficient = scope.ingredientIds.length + scope.productIds.length > 0;
    let hasOpenPurchaseRequest = false;
    let hasApprovedOrPo = false;
    let hasExpiryRisk = false;
    const inconsistentItems: RestoreItemStockSummary[] = [];

    for (const ingredientId of scope.ingredientIds) {
        const row = await prisma.ingredient.findUnique({ where: { id: ingredientId }, include: { batches: true } });
        if (!row?.isActive || row.deletedAt) {
            allVerifiedSufficient = false;
            continue;
        }
        const physical = row.batches.reduce((n, b) => n.plus(b.quantityRemaining), zero);
        const usable = row.batches
            .filter(b => b.qualityStatus === 'AVAILABLE' && (!b.expirationDate || b.expirationDate > now))
            .reduce((n, b) => n.plus(b.quantityRemaining), zero);
        const available = usable.minus(row.reserved);
        const valid = physical.eq(row.quantity) && row.reserved.gte(0) && available.gte(0) &&
            !row.batches.some(b => b.quantityRemaining.lt(0));
        const lowStock = row.minThreshold.gt(0) && available.lte(row.minThreshold);
        const expiryRisk = row.batches.some(b => b.quantityRemaining.gt(0) && b.expirationDate !== null && b.expirationDate <= expiryCutoff);
        const openRequestItems = await prisma.purchaseRequestItem.findMany({
            where: { ingredientId, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
            select: {
                request: { select: { status: true } },
                purchaseOrderItems: {
                    where: { purchaseOrder: { status: { notIn: ['REJECTED', 'CANCELLED', 'COMPLETED'] } } },
                    select: { id: true }
                }
            }
        });
        const hasPendingPr = openRequestItems.some(item => item.request.status === 'PENDING');
        const hasApprovedOrSentPr = openRequestItems.some(item => ['APPROVED', 'SENT'].includes(item.request.status));
        const hasActivePo = openRequestItems.some(item => item.purchaseOrderItems.length > 0);
        const hasOpenPr = hasPendingPr || hasApprovedOrSentPr;
        if (hasOpenPr) hasOpenPurchaseRequest = true;
        if (hasApprovedOrSentPr || hasActivePo) hasApprovedOrPo = true;
        if (expiryRisk) hasExpiryRisk = true;
        const decision: RestoreItemStockSummary['decision'] = !valid
            ? 'INCONSISTENT'
            : (lowStock || expiryRisk || hasOpenPr) ? 'QUALIFIED' : 'SUFFICIENT';
        const summary: RestoreItemStockSummary = {
            itemType: 'INGREDIENT',
            itemId: ingredientId,
            itemName: row.name,
            unit: row.baseUnit,
            currentAvailable: available.toNumber(),
            minThreshold: row.minThreshold.toNumber(),
            valid,
            lowStock,
            expiryRisk,
            hasPendingPr,
            hasApprovedOrSentPr,
            hasActivePo,
            decision
        };
        items.push(summary);
        if (!valid) inconsistentItems.push(summary);
        if (decision !== 'SUFFICIENT') allVerifiedSufficient = false;
    }

    for (const productId of scope.productIds) {
        const row = await prisma.inventory.findUnique({ where: { productId }, include: { batches: true, product: true } });
        if (!row || !row.product.isActive || row.product.requiresRecipe !== false || row.product.deletedAt || row.product.pendingDeleteUntil) {
            allVerifiedSufficient = false;
            continue;
        }
        const balance = packagedStockBalance(row, now);
        const lowStock = row.minThreshold > 0 && balance.available <= row.minThreshold;
        const expiryRisk = row.batches.some(b => b.quantity > 0 && b.expirationDate <= expiryCutoff);
        const openRequestItems = await prisma.purchaseRequestItem.findMany({
            where: { OR: [{ productId }, { inventoryId: row.id }], request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
            select: {
                request: { select: { status: true } },
                purchaseOrderItems: {
                    where: { purchaseOrder: { status: { notIn: ['REJECTED', 'CANCELLED', 'COMPLETED'] } } },
                    select: { id: true }
                }
            }
        });
        const hasPendingPr = openRequestItems.some(item => item.request.status === 'PENDING');
        const hasApprovedOrSentPr = openRequestItems.some(item => ['APPROVED', 'SENT'].includes(item.request.status));
        const hasActivePo = openRequestItems.some(item => item.purchaseOrderItems.length > 0);
        const hasOpenPr = hasPendingPr || hasApprovedOrSentPr;
        if (hasOpenPr) hasOpenPurchaseRequest = true;
        if (hasApprovedOrSentPr || hasActivePo) hasApprovedOrPo = true;
        if (expiryRisk) hasExpiryRisk = true;
        const decision: RestoreItemStockSummary['decision'] = !balance.valid
            ? 'INCONSISTENT'
            : (lowStock || expiryRisk || hasOpenPr) ? 'QUALIFIED' : 'SUFFICIENT';
        const summary: RestoreItemStockSummary = {
            itemType: 'PRODUCT',
            itemId: productId,
            itemName: row.product.name,
            unit: row.unit || row.product.servingUnit || 'đơn vị',
            ...(stockBeforeByProduct?.has(productId) ? { stockBeforeRestore: stockBeforeByProduct.get(productId) } : {}),
            currentAvailable: balance.available,
            minThreshold: row.minThreshold,
            valid: balance.valid,
            lowStock,
            expiryRisk,
            hasPendingPr,
            hasApprovedOrSentPr,
            hasActivePo,
            decision
        };
        items.push(summary);
        if (!balance.valid) inconsistentItems.push(summary);
        if (decision !== 'SUFFICIENT') allVerifiedSufficient = false;
    }

    return { items, allVerifiedSufficient, hasOpenPurchaseRequest, hasApprovedOrPo, hasExpiryRisk, inconsistentItems };
};

const isTransientDispatchError = (error: unknown) => {
    if (error instanceof AgentServiceError) {
        if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) return false;
        return true;
    }
    return true;
};

const dispatchBusinessEventWithBoundedRetry = async (
    event: InventoryBusinessEvent,
    actorId: string,
    scope: InventoryEventScope,
    maxRetries = 2
): Promise<void> => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const result = await requestJson<unknown>('POST', '/internal/agent/business-event', event, undefined, actorId);
            console.info('[AI_AGENT] Simulation restore event response', {
                ...event,
                attempt: attempt + 1,
                status: typeof result === 'object' && result !== null && 'status' in result ? result.status : 'UNKNOWN'
            });
            return;
        } catch (error) {
            lastError = error;
            if (!isTransientDispatchError(error) || attempt >= maxRetries) break;
            const backoffMs = 500 * (attempt + 1);
            await new Promise(resolve => setTimeout(resolve, backoffMs));
        }
    }
    await agentFailureLogService.createServiceUnavailableLog({
        triggerType: event.triggerType,
        sourceId: event.sourceId,
        scope: 'ALL',
        ingredientIds: scope.ingredientIds,
        productIds: scope.productIds
    }, lastError, actorId);
    console.error('[AI_AGENT] Simulation restore dispatch failed', { sourceId: event.sourceId, error: lastError instanceof Error ? lastError.message : 'UNKNOWN' });
};

export const evaluateSimulationRestoreBatchEvent = async (
    batchId: string,
    actorId: string,
    batch: RestoreBatchContext,
    startedAtMs = Date.now()
): Promise<RestoreAgentEvaluation> => {
    if (batch.succeededCount === 0) {
        console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
            batchId,
            reason: 'NO_COMMITTED_RESTORES',
            requestedCount: batch.requestedCount,
            succeededCount: 0,
            failedCount: batch.failedCount,
            agentDispatches: 0,
            llmCalls: 0,
            durationMs: Date.now() - startedAtMs
        }));
        return {
            status: 'NO_NEW_ANALYSIS',
            sourceId: batchId,
            batchId,
            qualifiedCount: 0,
            skippedCount: 0,
            inconsistentCount: 0,
            hasOpenPurchaseRequest: false,
            hasApprovedOrPo: false,
            hasExpiryRisk: false,
            itemSummaries: [],
            message: 'Không có giao dịch nào được hoàn trả thành công.'
        };
    }

    const event: InventoryBusinessEvent = { triggerType: 'SIMULATION_CHANGED', sourceId: batchId, actorId };
    let scope: InventoryEventScope;
    try {
        scope = await readCommittedInventoryEventScope(prisma, event);
    } catch (error) {
        const errorCode = error instanceof Error ? error.message : 'BUSINESS_EVENT_UNVERIFIED';
        const message = `Đã hoàn trả ${batch.succeededCount}/${batch.requestedCount} giao dịch nhưng AI Agent chưa xác minh được sự kiện đợt hoàn trả.`;
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_VERIFICATION_FAILED',
                result: 'FAILED',
                reference_type: 'SimulationRestoreBatch',
                reference_id: batchId,
                input: JSON.stringify({ ...event, batchId, requestedCount: batch.requestedCount, succeededCount: batch.succeededCount, failedCount: batch.failedCount }),
                output: JSON.stringify({
                    status: 'VERIFICATION_FAILED',
                    sourceId: batchId,
                    batchId,
                    errorCode,
                    agentDispatches: 0,
                    llmCalls: 0,
                    notification: { title: 'Lỗi xác minh đợt hoàn trả mô phỏng', description: message }
                }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log batch restore verification error', logErr));
        console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
            batchId,
            reason: 'VERIFICATION_FAILED',
            errorCode,
            agentDispatches: 0,
            llmCalls: 0,
            durationMs: Date.now() - startedAtMs
        }));
        return {
            status: 'VERIFICATION_FAILED',
            sourceId: batchId,
            batchId,
            qualifiedCount: 0,
            skippedCount: 0,
            inconsistentCount: 0,
            message
        };
    }

    const stockBeforeByProduct = new Map<string, number>();
    const discontinuedSummaries: RestoreItemStockSummary[] = [];
    const seenDiscontinued = new Set<string>();
    for (const row of batch.restored) {
        if (row.stockKind === 'PRODUCT' && !stockBeforeByProduct.has(row.productId)) {
            stockBeforeByProduct.set(row.productId, row.stockBeforeRestore);
        }
        if (row.stockKind === 'PRODUCT' && !scope.productIds.includes(row.productId) && !seenDiscontinued.has(row.productId)) {
            seenDiscontinued.add(row.productId);
            discontinuedSummaries.push({
                itemType: 'PRODUCT',
                itemId: row.productId,
                itemName: row.productName,
                unit: row.unit,
                stockBeforeRestore: row.stockBeforeRestore,
                currentAvailable: row.restoredStock,
                minThreshold: 0,
                valid: true,
                lowStock: false,
                expiryRisk: false,
                hasPendingPr: false,
                hasApprovedOrSentPr: false,
                hasActivePo: false,
                decision: 'DISCONTINUED'
            });
        }
    }

    const inspected = await inspectScopeDetailedStockState(scope, stockBeforeByProduct);
    const allItemSummaries = [...inspected.items, ...discontinuedSummaries];

    console.info('[INVENTORY_EVENT_AGGREGATED]', JSON.stringify({
        batchId,
        requestedCount: batch.requestedCount,
        succeededCount: batch.succeededCount,
        failedCount: batch.failedCount,
        ledgerCount: batch.ledgerCount,
        totalRestoredQuantity: batch.totalRestoredQuantity,
        affectedProductIds: scope.productIds,
        affectedIngredientIds: scope.ingredientIds,
        discontinuedCount: discontinuedSummaries.length,
        items: allItemSummaries.map(item => ({
            itemType: item.itemType,
            itemId: item.itemId,
            itemName: item.itemName,
            stockBefore: item.stockBeforeRestore,
            stockAfter: item.currentAvailable,
            minThreshold: item.minThreshold,
            decision: item.decision,
            hasPendingPr: item.hasPendingPr,
            hasApprovedOrSentPr: item.hasApprovedOrSentPr,
            hasActivePo: item.hasActivePo,
            expiryRisk: item.expiryRisk
        }))
    }));

    if (!scope.ingredientIds.length && !scope.productIds.length) {
        const message = `Đã hoàn trả ${batch.succeededCount} giao dịch. Sản phẩm đã ngừng bán nên không kích hoạt AI Agent đề xuất nhập hàng mới.`;
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_AGENT_SKIPPED',
                result: 'SKIPPED_DISCONTINUED',
                reference_type: 'SimulationRestoreBatch',
                reference_id: batchId,
                input: JSON.stringify({ ...event, batchId, requestedCount: batch.requestedCount, succeededCount: batch.succeededCount, failedCount: batch.failedCount }),
                output: JSON.stringify({
                    status: 'SKIPPED_DISCONTINUED',
                    sourceId: batchId,
                    batchId,
                    itemSummaries: allItemSummaries,
                    qualifiedCount: 0,
                    skippedCount: discontinuedSummaries.length,
                    agentDispatches: 0,
                    llmCalls: 0,
                    durationMs: Date.now() - startedAtMs,
                    notification: { title: 'Bỏ qua phân tích AI Agent', description: message }
                }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log batch restore skip', logErr));
        console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
            batchId,
            reason: 'DISCONTINUED',
            skippedCount: discontinuedSummaries.length,
            agentDispatches: 0,
            llmCalls: 0,
            durationMs: Date.now() - startedAtMs
        }));
        return {
            status: 'SKIPPED_DISCONTINUED',
            sourceId: batchId,
            batchId,
            qualifiedCount: 0,
            skippedCount: discontinuedSummaries.length,
            inconsistentCount: 0,
            hasOpenPurchaseRequest: false,
            hasApprovedOrPo: false,
            hasExpiryRisk: false,
            itemSummaries: allItemSummaries,
            message
        };
    }

    if (inspected.inconsistentItems.length > 0) {
        const names = inspected.inconsistentItems.map(item => item.itemName).join(', ');
        const holdMessage = `Phát hiện dữ liệu tồn kho không nhất quán sau hoàn trả (${names}). Đã HOLD và không tạo đề xuất nhập hàng; ADMIN cần đối soát kho.`;
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_VERIFICATION_FAILED',
                result: 'HOLD_INCONSISTENT',
                reference_type: 'SimulationRestoreBatch',
                reference_id: batchId,
                input: JSON.stringify({ ...event, batchId, inconsistentIds: inspected.inconsistentItems.map(i => i.itemId) }),
                output: JSON.stringify({
                    status: 'VERIFICATION_FAILED',
                    sourceId: batchId,
                    batchId,
                    inconsistentItems: inspected.inconsistentItems,
                    agentDispatches: 0,
                    llmCalls: 0,
                    notification: { title: 'HOLD · Dữ liệu tồn kho không nhất quán', description: holdMessage }
                }),
                reasoning: holdMessage
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log batch inconsistent stock', logErr));
    }

    const qualifiedItems: RestoreItemStockSummary[] = [];
    for (const item of inspected.items) {
        if (item.decision === 'INCONSISTENT') continue;
        // Always run prepareInventoryAlert for valid active items:
        // - For SUFFICIENT items, this clears any stale PENDING/RUNNING alert so stale Agent runs cannot write PRs.
        // - For QUALIFIED items, this persists PENDING in PostgreSQL for durable dispatch & restart recovery.
        const prepared = await prepareInventoryAlert(prisma, item.itemType, item.itemId, event);
        if (prepared) qualifiedItems.push(item);
    }

    const skippedCount = allItemSummaries.length - qualifiedItems.length;

    if (!qualifiedItems.length) {
        if (inspected.inconsistentItems.length > 0) {
            const message = `Đã hoàn trả ${batch.succeededCount} giao dịch nhưng có ${inspected.inconsistentItems.length} mặt hàng không nhất quán dữ liệu tồn kho (HOLD).`;
            console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
                batchId,
                reason: 'STOCK_INCONSISTENT',
                inconsistentCount: inspected.inconsistentItems.length,
                skippedCount,
                agentDispatches: 0,
                llmCalls: 0,
                durationMs: Date.now() - startedAtMs
            }));
            return {
                status: 'VERIFICATION_FAILED',
                sourceId: batchId,
                batchId,
                qualifiedCount: 0,
                skippedCount,
                inconsistentCount: inspected.inconsistentItems.length,
                hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
                hasApprovedOrPo: inspected.hasApprovedOrPo,
                hasExpiryRisk: inspected.hasExpiryRisk,
                itemSummaries: allItemSummaries,
                message
            };
        }

        if (inspected.allVerifiedSufficient) {
            const single = inspected.items.length === 1 ? inspected.items[0] : undefined;
            const message = single
                ? `Đã hoàn trả thành công ${batch.succeededCount} giao dịch, khôi phục ${batch.totalRestoredQuantity} ${single.unit}. Tồn kho hiện tại ${single.currentAvailable} ${single.unit}, ngưỡng tối thiểu ${single.minThreshold} ${single.unit}. Không cần kích hoạt AI Agent.`
                : `Đã hoàn trả thành công ${batch.succeededCount} giao dịch cho ${inspected.items.length} mặt hàng. Tồn kho đã đủ, không có PR/PO mở và không có rủi ro HSD. Không cần kích hoạt AI Agent.`;
            await prisma.agentLog.create({
                data: {
                    action: 'SIMULATION_RESTORE_STOCK_SUFFICIENT',
                    result: 'STOCK_SUFFICIENT',
                    reference_type: 'SimulationRestoreBatch',
                    reference_id: batchId,
                    input: JSON.stringify({
                        ...event,
                        batchId,
                        requestedCount: batch.requestedCount,
                        succeededCount: batch.succeededCount,
                        failedCount: batch.failedCount,
                        affectedProductIds: scope.productIds,
                        affectedIngredientIds: scope.ingredientIds
                    }),
                    output: JSON.stringify({
                        status: 'STOCK_SUFFICIENT',
                        sourceId: batchId,
                        batchId,
                        itemName: single ? single.itemName : `${inspected.items.length} mặt hàng`,
                        itemSummaries: allItemSummaries,
                        qualifiedCount: 0,
                        skippedCount,
                        agentDispatches: 0,
                        llmCalls: 0,
                        durationMs: Date.now() - startedAtMs,
                        notification: { title: 'Tồn kho đã đủ sau hoàn trả', description: message }
                    }),
                    reasoning: message
                }
            }).catch(logErr => console.error('[AI_AGENT] Failed to log batch stock sufficient', logErr));
            console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
                batchId,
                reason: 'STOCK_SUFFICIENT',
                succeededCount: batch.succeededCount,
                totalRestoredQuantity: batch.totalRestoredQuantity,
                qualifiedCount: 0,
                skippedCount,
                agentDispatches: 0,
                llmCalls: 0,
                durationMs: Date.now() - startedAtMs
            }));
            return {
                status: 'STOCK_SUFFICIENT',
                sourceId: batchId,
                batchId,
                qualifiedCount: 0,
                skippedCount,
                inconsistentCount: 0,
                hasOpenPurchaseRequest: false,
                hasApprovedOrPo: false,
                hasExpiryRisk: false,
                itemSummaries: allItemSummaries,
                message
            };
        }

        console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
            batchId,
            reason: 'NO_NEW_ANALYSIS',
            qualifiedCount: 0,
            skippedCount,
            agentDispatches: 0,
            llmCalls: 0,
            durationMs: Date.now() - startedAtMs
        }));
        return {
            status: 'NO_NEW_ANALYSIS',
            sourceId: batchId,
            batchId,
            qualifiedCount: 0,
            skippedCount,
            inconsistentCount: 0,
            hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
            hasApprovedOrPo: inspected.hasApprovedOrPo,
            hasExpiryRisk: inspected.hasExpiryRisk,
            itemSummaries: allItemSummaries,
            message: 'Tồn kho đã được khôi phục. Không phát sinh phiên phân tích nhập hàng mới.'
        };
    }

    if ((await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false') {
        const message = `Đã hoàn trả thành công ${batch.succeededCount} giao dịch. Có ${qualifiedItems.length} mặt hàng cần phân tích nhưng AI Agent đang tắt.`;
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_AGENT_DISABLED',
                result: 'DISABLED',
                reference_type: 'SimulationRestoreBatch',
                reference_id: batchId,
                input: JSON.stringify({ ...event, batchId, requestedCount: batch.requestedCount, succeededCount: batch.succeededCount, failedCount: batch.failedCount }),
                output: JSON.stringify({
                    status: 'AGENT_DISABLED',
                    sourceId: batchId,
                    batchId,
                    qualifiedCount: qualifiedItems.length,
                    skippedCount,
                    hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
                    itemSummaries: allItemSummaries,
                    agentDispatches: 0,
                    llmCalls: 0,
                    durationMs: Date.now() - startedAtMs,
                    notification: { title: 'AI Agent đang tắt', description: message }
                }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log batch agent disabled', logErr));
        console.info('[AGENT_DISPATCH_SKIPPED]', JSON.stringify({
            batchId,
            reason: 'AI_DISABLED',
            qualifiedCount: qualifiedItems.length,
            skippedCount,
            agentDispatches: 0,
            llmCalls: 0,
            durationMs: Date.now() - startedAtMs
        }));
        return {
            status: 'AGENT_DISABLED',
            sourceId: batchId,
            batchId,
            qualifiedCount: qualifiedItems.length,
            skippedCount,
            inconsistentCount: inspected.inconsistentItems.length,
            hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
            hasApprovedOrPo: inspected.hasApprovedOrPo,
            hasExpiryRisk: inspected.hasExpiryRisk,
            itemSummaries: allItemSummaries,
            message
        };
    }

    console.info('[AGENT_DISPATCH_BATCH]', JSON.stringify({
        batchId,
        triggerType: event.triggerType,
        succeededCount: batch.succeededCount,
        failedCount: batch.failedCount,
        qualifiedCount: qualifiedItems.length,
        skippedCount,
        inconsistentCount: inspected.inconsistentItems.length,
        qualifiedItems: qualifiedItems.map(i => ({
            itemType: i.itemType,
            itemId: i.itemId,
            itemName: i.itemName,
            available: i.currentAvailable,
            minThreshold: i.minThreshold,
            lowStock: i.lowStock,
            expiryRisk: i.expiryRisk,
            hasPendingPr: i.hasPendingPr,
            hasApprovedOrSentPr: i.hasApprovedOrSentPr,
            hasActivePo: i.hasActivePo
        })),
        agentDispatches: 1,
        durationMs: Date.now() - startedAtMs
    }));

    // Dispatch ONE asynchronous batch event so the restore HTTP response is never blocked by LLM latency.
    void dispatchBusinessEventWithBoundedRetry(event, actorId, scope);

    const reasonParts: string[] = [];
    if (qualifiedItems.some(i => i.lowStock)) reasonParts.push('tồn kho vẫn dưới ngưỡng');
    if (inspected.hasOpenPurchaseRequest) reasonParts.push('cần đối soát PR/PO đang mở');
    if (inspected.hasExpiryRisk) reasonParts.push('có rủi ro hạn sử dụng');
    const reasonDetail = reasonParts.length ? ` (${reasonParts.join(', ')})` : '';
    const message = `Đã hoàn trả thành công ${batch.succeededCount} giao dịch. Có ${qualifiedItems.length} mặt hàng cần AI Agent đánh giá lại nhu cầu nhập hàng${reasonDetail}.`;

    return {
        status: 'DISPATCHED',
        sourceId: batchId,
        batchId,
        qualifiedCount: qualifiedItems.length,
        skippedCount,
        inconsistentCount: inspected.inconsistentItems.length,
        hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
        hasApprovedOrPo: inspected.hasApprovedOrPo,
        hasExpiryRisk: inspected.hasExpiryRisk,
        itemSummaries: allItemSummaries,
        message
    };
};

export const evaluateSimulationRestoreEvent = async (
    sourceId: string,
    actorId: string,
    context: { productId: string; productName: string; productSku: string; productIsActive: boolean; stockKind: 'PRODUCT' | 'INGREDIENT' }
): Promise<RestoreAgentEvaluation> => {
    const startedAtMs = Date.now();
    const event: InventoryBusinessEvent = { triggerType: 'SIMULATION_CHANGED', sourceId, actorId };
    let scope: InventoryEventScope;
    try {
        scope = await readCommittedInventoryEventScope(prisma, event);
    } catch (error) {
        const errorCode = error instanceof Error ? error.message : 'BUSINESS_EVENT_UNVERIFIED';
        const message = 'Khôi phục tồn kho thành công nhưng AI Agent chưa thực hiện được phân tích (lỗi xác minh sự kiện).';
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_VERIFICATION_FAILED',
                result: 'FAILED',
                reference_type: context.stockKind,
                reference_id: context.productId,
                input: JSON.stringify({ ...event, productId: context.productId, productName: context.productName, productSku: context.productSku }),
                output: JSON.stringify({ status: 'VERIFICATION_FAILED', sourceId, itemName: context.productName, errorCode,
                    notification: { title: 'Lỗi xác minh sự kiện AI Agent', description: `${context.productName}: ${message}` } }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log restore verification error', logErr));
        return { status: 'VERIFICATION_FAILED', sourceId, message };
    }

    if (!scope.ingredientIds.length && !scope.productIds.length) {
        const message = 'Sản phẩm đã ngừng bán. Tồn kho được khôi phục nhưng không cần phân tích nhập hàng mới.';
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_AGENT_SKIPPED',
                result: 'SKIPPED_DISCONTINUED',
                reference_type: context.stockKind,
                reference_id: context.productId,
                input: JSON.stringify({ ...event, productId: context.productId, productName: context.productName, productSku: context.productSku }),
                output: JSON.stringify({ status: 'SKIPPED_DISCONTINUED', sourceId, itemName: context.productName,
                    notification: { title: 'Bỏ qua phân tích AI Agent', description: `${context.productName}: ${message}` } }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log restore skip', logErr));
        return { status: 'SKIPPED_DISCONTINUED', sourceId, message };
    }

    const inspected = await inspectScopeDetailedStockState(scope);
    let pending = false;
    for (const item of inspected.items) {
        if (item.decision === 'INCONSISTENT') continue;
        if (await prepareInventoryAlert(prisma, item.itemType, item.itemId, event)) pending = true;
    }
    console.info('[AI_AGENT] Simulation restore evaluated', {
        ...event,
        ...scope,
        qualified: pending,
        allVerifiedSufficient: inspected.allVerifiedSufficient,
        hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
        inconsistentCount: inspected.inconsistentItems.length,
        durationMs: Date.now() - startedAtMs
    });

    if (!pending) {
        if (inspected.inconsistentItems.length > 0) {
            const message = 'Dữ liệu tồn kho không nhất quán sau hoàn trả (HOLD). Cần ADMIN đối soát kho.';
            return { status: 'VERIFICATION_FAILED', sourceId, inconsistentCount: inspected.inconsistentItems.length, itemSummaries: inspected.items, message };
        }
        if (inspected.allVerifiedSufficient) {
            const message = 'Tồn kho đã được khôi phục. Không cần đề xuất nhập hàng bổ sung.';
            await prisma.agentLog.create({
                data: {
                    action: 'SIMULATION_RESTORE_STOCK_SUFFICIENT',
                    result: 'STOCK_SUFFICIENT',
                    reference_type: context.stockKind,
                    reference_id: context.productId,
                    input: JSON.stringify({ ...event, productId: context.productId, productName: context.productName, productSku: context.productSku }),
                    output: JSON.stringify({ status: 'STOCK_SUFFICIENT', sourceId, itemName: context.productName, itemSummaries: inspected.items,
                        notification: { title: 'Tồn kho đã đủ sau hoàn trả', description: `${context.productName}: ${message}` } }),
                    reasoning: message
                }
            }).catch(logErr => console.error('[AI_AGENT] Failed to log stock sufficient', logErr));
            return { status: 'STOCK_SUFFICIENT', sourceId, hasOpenPurchaseRequest: false, itemSummaries: inspected.items, message };
        }
        return {
            status: 'NO_NEW_ANALYSIS',
            sourceId,
            hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
            itemSummaries: inspected.items,
            message: 'Tồn kho đã được khôi phục. Không phát sinh phiên phân tích nhập hàng mới.'
        };
    }

    if ((await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false') {
        const message = 'Khôi phục tồn kho thành công nhưng AI Agent đang tắt nên chưa thực hiện được phân tích.';
        await prisma.agentLog.create({
            data: {
                action: 'SIMULATION_RESTORE_AGENT_DISABLED',
                result: 'DISABLED',
                reference_type: context.stockKind,
                reference_id: context.productId,
                input: JSON.stringify({ ...event, productId: context.productId, productName: context.productName, productSku: context.productSku }),
                output: JSON.stringify({ status: 'AGENT_DISABLED', sourceId, itemName: context.productName, hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
                    notification: { title: 'AI Agent đang tắt', description: `${context.productName}: ${message}` } }),
                reasoning: message
            }
        }).catch(logErr => console.error('[AI_AGENT] Failed to log agent disabled', logErr));
        return { status: 'AGENT_DISABLED', sourceId, hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest, itemSummaries: inspected.items, message };
    }

    // Dispatch asynchronously so restore HTTP response is never blocked by LLM latency.
    void dispatchBusinessEventWithBoundedRetry(event, actorId, scope);

    return {
        status: 'DISPATCHED',
        sourceId,
        hasOpenPurchaseRequest: inspected.hasOpenPurchaseRequest,
        hasApprovedOrPo: inspected.hasApprovedOrPo,
        hasExpiryRisk: inspected.hasExpiryRisk,
        itemSummaries: inspected.items,
        message: inspected.hasOpenPurchaseRequest
            ? 'Đã gửi biến động kho tới AI Agent để đánh giá lại nhu cầu theo yêu cầu nhập hàng đang mở.'
            : 'Đã gửi biến động kho tới AI Agent để đánh giá lại nhu cầu nhập hàng.'
    };
};

export const scanCommittedBusinessEvent = async (triggerType: InventoryBusinessEvent['triggerType'],
    sourceId: string, actorId: string): Promise<unknown> => {
    const event = { triggerType, sourceId, actorId };
    // Validate the committed source and evaluate stock BEFORE contacting Agent.
    // Skip safe stock without open purchasing work; deduplicate the event, not the shortage episode.
    const scope = await readCommittedInventoryEventScope(prisma, event);
    let pending = false;
    for (const [kind, ids] of [['INGREDIENT', scope.ingredientIds], ['PRODUCT', scope.productIds]] as const) {
        for (const id of ids) {
            if (await prepareInventoryAlert(prisma, kind, id, event)) pending = true;
        }
    }
    console.info('[AI_AGENT] Inventory event evaluated', { ...event, ...scope, qualified: pending });
    if (!pending) return { status: 'NO_NEW_SHORTAGE', scans: [] };
    if ((await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false') {
        console.info('[AI_AGENT] Inventory event deferred: AI disabled', event);
        return { status: 'DISABLED', scans: [] };
    }
    try {
        const result = await requestJson<unknown>('POST', '/internal/agent/business-event', event, undefined, actorId);
        console.info('[AI_AGENT] Inventory event response', { ...event, status: typeof result === 'object' && result !== null && 'status' in result ? result.status : 'UNKNOWN' });
        return result;
    } catch (error) {
        // The durable PENDING/RUNNING episode survives service downtime;
        // the existing scheduled scan can pick it up.
        await agentFailureLogService.createServiceUnavailableLog({ triggerType, sourceId,
            scope: 'ALL', ingredientIds: scope.ingredientIds, productIds: scope.productIds }, error, actorId);
        throw error;
    }
};

export const startWorkflowVerificationViaAgentService = async (ingredientId: string, actorId: string): Promise<unknown> => {
    try {
        return await requestJson<unknown>('POST', '/internal/agent/workflow-verification', { ingredientId }, undefined, actorId);
    } catch (error) {
        rethrowSecurityError(error);
        await agentFailureLogService.createServiceUnavailableLog({ triggerType: 'MANUAL_ADMIN_SCAN', scope: 'INGREDIENT',
            ingredientIds: [ingredientId], sourceType: 'MANUAL', sourceId: ingredientId }, error, actorId);
        return { state: 'UNCONFIRMED' };
    }
};

const buildUrl = (path: string, query?: Record<string, unknown>) => {
    const url = new URL(path, AGENT_SERVICE_URL);
    if (query) {
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
        }
    }
    return url;
};

const requestJson = async <T>(method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, unknown>, userId?: string): Promise<T> => {
    const token = internalSecret();
    await authorize(method, path, userId);
    const deadline = path === '/internal/agent/supplier-terms-selection' ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 35000) :
        path === '/internal/agent/graph-purchasing-resume'
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 30000) : scanDeadline(method, path);
    return new Promise<T>((resolve, reject) => {
        const url = buildUrl(path, query);
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const transport = url.protocol === 'https:' ? https : http;
        const req = transport.request(
            url,
            {
                method,
                timeout: deadline,
                headers: {
                    'x-agent-internal-token': token,
                    'x-agent-principal': path === '/internal/agent/business-event' ? 'business-event' :
                        userId ? 'user' : 'system',
                    ...(userId ? { 'x-agent-user-id': userId } : {}),
                    ...(payload
                        ? {
                              'content-type': 'application/json',
                              'content-length': Buffer.byteLength(payload)
                          }
                        : {})
                }
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
                res.on('end', () => {
                    try {
                        const raw = Buffer.concat(chunks).toString('utf8');
                        const parsed = raw ? JSON.parse(raw) : {};
                        if ((res.statusCode || 500) >= 400) {
                            reject(new AgentServiceError('Agent service request failed.', res.statusCode));
                            return;
                        }
                        resolve((parsed?.data ?? parsed) as T);
                    } catch {
                        reject(new AgentServiceError('Invalid Agent service response.'));
                    }
                });
            }
        );

        req.on('timeout', () => {
            req.destroy(new AgentServiceError(`Agent service timeout after ${deadline}ms.`));
        });
        req.on('error', (error) => reject(error instanceof AgentServiceError
            ? error : new AgentServiceError('Agent service unavailable.')));
        if (payload) req.write(payload);
        req.end();
    }).catch((error: unknown) => {
        throw error instanceof AgentServiceError ? error : new AgentServiceError('Agent service unavailable.');
    });
};

export type AgentInventoryScan = {
    results?: Array<Record<string, unknown>>;
    createdPurchaseRequests?: Array<Record<string, unknown>>;
    scanSessionId?: string;
    agentWarning?: string;
};

export const aiPurchaseProposalStatusViaAgentService = (actorId: string, sessionId?: string) =>
    requestJson<{ running: boolean; cooldownRemainingSeconds: number }>('GET', '/internal/agent/ai-purchase-proposal', undefined, { sessionId }, actorId);

export const proposePurchasesViaAgentService = (actorId: string) =>
    requestJson<AgentInventoryScan>('POST', '/internal/agent/ai-purchase-proposal', {}, undefined, actorId);

export const retryFailedPurchaseScanViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/retry-failed`, {}, undefined, actorId);

export const excludeFailedPurchaseScanViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/exclude-failed`, {}, undefined, actorId);

export const startInventoryAnalysisViaAgentService = (
    purpose: 'PACKAGED_INVENTORY_ANALYSIS' | 'PREPARED_INVENTORY_ANALYSIS',
    input: { productIds?: string[]; ingredientIds?: string[] },
    actorId: string
) =>
    requestJson<unknown>('POST', '/internal/agent/inventory-analysis', { purpose, ...input }, undefined, actorId);

export const getInventoryAnalysisStatusViaAgentService = (
    actorId: string,
    query: { purpose?: 'PACKAGED_INVENTORY_ANALYSIS' | 'PREPARED_INVENTORY_ANALYSIS'; sessionId?: string }
) =>
    requestJson<unknown>('GET', '/internal/agent/inventory-analysis/status', undefined, query, actorId);

export const retryFailedInventoryAnalysisViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/inventory-analysis/${encodeURIComponent(sessionId)}/retry-failed`, {}, undefined, actorId);

export const scanInventoryViaAgentService = async (input: ScanInventoryInput, userId?: string): Promise<AgentInventoryScan> => {
    try {
        return await requestJson<AgentInventoryScan>('POST', '/internal/agent/scan-inventory', { input }, undefined, userId);
    } catch (error) {
        rethrowSecurityError(error);
        const log = await agentFailureLogService.createServiceUnavailableLog(input, error, userId);
        return {
            results: [log],
            createdPurchaseRequests: [],
            agentWarning: log.message
        };
    }
};

export const getAgentLogsViaAgentService = async (query: Record<string, unknown> = {}, userId?: string) => {
    try {
        return await requestJson<unknown>('GET', '/internal/agent/logs', undefined, query, userId);
    } catch (error) {
        rethrowSecurityError(error);
        await agentFailureLogService.createServiceUnavailableLog({ triggerType: 'GET_AGENT_LOGS' }, error);
        return agentFailureLogService.listLogs(query);
    }
};

export const recommendReorderViaAgentService = (input: RecommendReorderInput, userId: string) =>
    requestJson<unknown>('POST', '/internal/agent/recommend-reorder', { input }, undefined, userId);

export const selectSupplierTermsViaAgentService = (evidence: unknown, actorId: string) =>
    requestJson<{ state: 'SELECTED' | 'DISABLED' | 'UNAVAILABLE'; candidateIndex?: number }>(
        'POST', '/internal/agent/supplier-terms-selection', evidence, undefined, actorId);

export const getRecommendationsViaAgentService = (userId?: string) =>
    requestJson<unknown>('GET', '/internal/agent/recommendations', undefined, undefined, userId);

export const createPurchaseRequestFromRecommendationViaAgentService = (id: string, userId: string) =>
    requestJson<unknown>('POST', `/internal/agent/recommendations/${id}/create-purchase-request`, {}, undefined, userId);

export const createAgentLogViaAgentService = async (input: Record<string, unknown>) => {
    try {
        return await requestJson<unknown>('POST', '/internal/agent/logs', input);
    } catch (error) {
        rethrowSecurityError(error);
        return agentFailureLogService.createServiceUnavailableLog({ triggerType: asString(input.action) }, error);
    }
};

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
