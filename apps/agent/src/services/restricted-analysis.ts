import { createHash } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import { z } from 'zod';
import { agentRepository } from '../repositories/agent.repository';
import { runLiveReadOnlyGraph, runLiveProductReadOnlyGraph } from '../workflows/orchestration/read-only-graph';
import { AgentHttpError } from '../errors/http-error';
import { withRestrictedReadIdentity } from '../integrations/backend/restricted-read-identity';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
export const businessEventSchema = z.strictObject({
    triggerType: z.enum(['ORDER_STOCK_CONSUMED', 'STOCKTAKE_APPROVED',
        'INGREDIENT_IMPORTED', 'INGREDIENT_WASTE', 'INVENTORY_IMPORTED',
        'INVENTORY_ADJUSTED', 'PURCHASE_RECEIVED']),
    sourceId: id,
    actorId: id
});
export type BusinessEvent = z.infer<typeof businessEventSchema>;
let running = false;

const scanId = (parts: unknown[]) => 'event_' + createHash('sha256')
    .update(JSON.stringify(parts)).digest('hex').slice(0, 48);

type EventScope = { ingredientIds: string[]; productIds: string[] };
const fromLedger = async (rows: { ingredientId: string | null; productId: string | null }[]): Promise<EventScope> => {
    if (rows.some(row => Boolean(row.ingredientId) === Boolean(row.productId)))
        throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
    const ingredientIds = [...new Set(rows.flatMap(row => row.ingredientId ? [row.ingredientId] : []))].sort();
    const productIds = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))].sort();
    if (productIds.length) {
        const products = await prisma.product.findMany({ where: { id: { in: productIds },
            requiresRecipe: false, isActive: true, inventory: { isNot: null } },
            select: { id: true } });
        if (products.length !== productIds.length) throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
    }
    if (!ingredientIds.length && !productIds.length) throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
    return { ingredientIds, productIds };
};

const readEventScope = async (event: BusinessEvent): Promise<EventScope> => {
    const actor = await prisma.user.findUnique({ where: { id: event.actorId },
        select: { role: true, isActive: true } });
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role)) {
        throw new AgentHttpError(403, 'BUSINESS_EVENT_FORBIDDEN');
    }
    if (event.triggerType === 'ORDER_STOCK_CONSUMED') {
        const order = await prisma.order.findUnique({ where: { id: event.sourceId },
            include: { items: { where: { consumptionStatus: 'COMMITTED', replacedAt: null },
                select: { id: true, productId: true } }, operations: {
                where: { kind: 'STATUS', status: 'APPLIED' }, select: { actorId: true, payload: true }
            } } });
        if (!order?.stockDeductedAt || !['PREPARING', 'COMPLETED'].includes(order.status) ||
            !order.operations.some(op => op.actorId === event.actorId &&
                typeof op.payload === 'object' && op.payload !== null &&
                !Array.isArray(op.payload) && op.payload.to === 'PREPARING')) {
            throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        }
        const consumed = await prisma.inventoryTransaction.findMany({ where: {
            referenceType: 'Order', referenceId: event.sourceId,
            OR: [{ type: 'CONSUME', ingredientId: { not: null } },
                { type: 'ORDER', quantity: { lt: 0 }, productId: { not: null } }]
        }, select: { ingredientId: true, productId: true, orderItemId: true } });
        const committed = new Set(order.items.map(item => item.id));
        if (consumed.some(row => !row.orderItemId || !committed.has(row.orderItemId)))
            throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        return fromLedger(consumed);
    }
    const ledgerType: Record<string, { referenceType: string; type: 'IMPORT' | 'WASTE' | 'ADJUSTMENT' }> = {
        INGREDIENT_IMPORTED: { referenceType: 'ManualImport', type: 'IMPORT' },
        INGREDIENT_WASTE: { referenceType: 'Waste', type: 'WASTE' },
        INVENTORY_IMPORTED: { referenceType: 'InventoryImport', type: 'IMPORT' },
        INVENTORY_ADJUSTED: { referenceType: 'InventoryAdjustment', type: 'ADJUSTMENT' }
    };
    if (event.triggerType in ledgerType) {
        const entry = ledgerType[event.triggerType]!;
        const rows = await prisma.inventoryTransaction.findMany({ where: {
            referenceType: entry.referenceType, referenceId: event.sourceId,
            type: entry.type, performedBy: event.actorId
        }, select: { ingredientId: true, productId: true } });
        if (!rows.length) throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        return fromLedger(rows);
    }
    if (event.triggerType === 'PURCHASE_RECEIVED') {
        const receipt = await prisma.goodsReceipt.findFirst({ where: {
            id: event.sourceId, status: 'CONFIRMED', receivedBy: event.actorId
        }, select: { id: true } });
        if (!receipt) throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        const rows = await prisma.inventoryTransaction.findMany({ where: {
            referenceType: 'GoodsReceipt', referenceId: event.sourceId
        }, select: { ingredientId: true, productId: true } });
        if (!rows.length) throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        return fromLedger(rows);
    }
    if (actor.role !== 'ADMIN') throw new AgentHttpError(403, 'BUSINESS_EVENT_FORBIDDEN');
    const stocktake = await prisma.stockCount.findFirst({ where: {
        id: event.sourceId, kind: 'STOCKTAKE', status: 'COMPLETED', approvedById: event.actorId
    }, select: { scope: true, approvedAt: true } });
    if (!stocktake?.approvedAt || !Array.isArray(stocktake.scope) ||
        stocktake.scope.some(value => typeof value !== 'string' || !id.safeParse(value).success)) {
        throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
    }
    return { ingredientIds: stocktake.scope as string[], productIds: [] };
};

const executeScoped = async (trigger: string, sourceId: string, scope: EventScope,
    businessActorId?: string) => {
    const ingredientIds = [...new Set(scope.ingredientIds)].sort();
    const productIds = [...new Set(scope.productIds)].sort();
    if ((!ingredientIds.length && !productIds.length) || ingredientIds.length + productIds.length > 100 ||
        [...ingredientIds, ...productIds].some(value => !id.safeParse(value).success)) {
        throw new Error('INVALID_INVENTORY_SCOPE');
    }
    if (running) return { status: 'BUSY' as const, trigger, sourceId, scans: [] };
    running = true;
    try {
        const scans: Array<{ scanSessionId: string; graphId?: string;
            status: string; checkpointDurable?: boolean }> = [];
        // One scoped item per graph keeps the native tool call and its
        // observation unambiguous for both kinds of inventory.
        const chunkSize = 1;
        for (const kind of ['INGREDIENT', 'PRODUCT'] as const) {
          const ids = kind === 'INGREDIENT' ? ingredientIds : productIds;
          for (let offset = 0; offset < ids.length; offset += chunkSize) {
            const chunk = ids.slice(offset, offset + chunkSize);
            const session = kind === 'INGREDIENT'
                ? scanId([trigger, sourceId, chunk])
                : scanId([trigger, sourceId, 'PRODUCT', chunk]);
            let graph;
            try {
                graph = await withRestrictedReadIdentity({ principal: 'SYSTEM_READ_ONLY',
                    trigger, sourceId, businessActorId,
                    ...(kind === 'INGREDIENT' ? { ingredientIds: chunk } : { productIds: chunk }),
                    scanSessionId: session, expiresAt: Date.now() + 300000 }, async () => {
                    if (kind === 'PRODUCT') {
                        const result = await runLiveProductReadOnlyGraph({ scope: 'PRODUCT', productIds: chunk,
                            triggerType: trigger, sourceId, businessActorId, inventoryObservationOnly: true },
                            'SYSTEM_READ_ONLY', session, true);
                        return { graphId: result.graphId, status: result.status,
                            checkpointDurable: result.checkpointDurable };
                    }
                    const result = await runLiveReadOnlyGraph({ scope: 'INGREDIENT', ingredientIds: chunk,
                        triggerType: trigger, sourceId, businessActorId, inventoryObservationOnly: true },
                        'SYSTEM_READ_ONLY', session, undefined, false, true);
                    return { graphId: result.graphId, status: result.status,
                        checkpointDurable: result.checkpointDurable };
                });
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
                        sourceId, businessActorId, scope: kind, ids: chunk }),
                    output: JSON.stringify({ scanSessionId: session, status: 'FAILED', reason,
                        approvalOrPurchaseAttempted: false }),
                    reasoning: 'Verified event scope could not complete read-only Graph analysis.',
                    result: 'FAILED', fallback_used: false,
                    reference_type: 'AgentGraphReadOnly', reference_id: session });
                scans.push({ scanSessionId: session, status: 'FAILED' as const });
                continue;
            }
            scans.push({ scanSessionId: session, graphId: graph.graphId,
                status: graph.status, checkpointDurable: graph.checkpointDurable });
          }
        }
        return { status: scans.every(scan => scan.status === 'REPLAYED') ? 'REPLAYED' as const :
            scans.length === Math.ceil(ingredientIds.length / chunkSize) +
                Math.ceil(productIds.length / chunkSize) &&
            scans.every(scan => scan.status === 'SUCCEEDED' || scan.status === 'REPLAYED')
                ? 'VERIFIED' as const : 'HELD' as const,
            trigger, sourceId, scans };
    } finally {
        running = false;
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

export const runScheduledReadOnlyAnalysis = async () => {
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, scans: [] };
    }
    const now = new Date();
    const [ingredients, products] = await Promise.all([
        prisma.ingredient.findMany({ where: { isActive: true, deletedAt: null },
            select: { id: true, quantity: true, reserved: true, minThreshold: true,
                batches: { select: { quantityRemaining: true, qualityStatus: true, expirationDate: true } } } }),
        prisma.inventory.findMany({ where: { product: { isActive: true, requiresRecipe: false,
            deletedAt: null, pendingDeleteUntil: null } },
            select: { productId: true, quantity: true, reservedStock: true, minThreshold: true,
                batches: { select: { quantity: true, expirationDate: true } } } })
    ]);
    // Select only affected/risk scopes; the graph independently validates
    // the aggregate, lot balance, expiry, reservations and threshold.
    const low = ingredients.filter(row => {
        const eligible = row.batches.reduce((sum, lot) =>
            lot.qualityStatus === 'AVAILABLE' && (!lot.expirationDate || lot.expirationDate > now)
                ? sum.plus(lot.quantityRemaining) : sum, row.quantity.mul(0));
        const total = row.batches.reduce((sum, lot) => sum.plus(lot.quantityRemaining), row.quantity.mul(0));
        return eligible.minus(row.reserved).lte(row.minThreshold) || !total.eq(row.quantity) ||
            row.reserved.lt(0) || row.batches.some(lot => lot.quantityRemaining.lt(0) ||
                lot.quantityRemaining.gt(0) && (lot.qualityStatus !== 'AVAILABLE' ||
                    lot.expirationDate !== null && lot.expirationDate <= now));
    }).map(row => row.id).sort();
    const lowProducts = products.filter(row => {
        const eligible = row.batches.filter(lot => lot.expirationDate > now)
            .reduce((sum, lot) => sum + lot.quantity, 0);
        return eligible - row.reservedStock <= row.minThreshold || row.reservedStock < 0 ||
            row.batches.reduce((sum, lot) => sum + lot.quantity, 0) !== row.quantity ||
            row.batches.some(lot => lot.quantity < 0 || lot.quantity > 0 && lot.expirationDate <= now);
    }).map(row => row.productId).sort();
    if (!low.length && !lowProducts.length) return { status: 'NO_RISK' as const, scans: [] };
    if (low.length + lowProducts.length > 100) return { status: 'SCOPE_LIMIT' as const, scans: [] };
    const slot = new Date();
    slot.setUTCSeconds(0, 0);
    return executeScoped('SCHEDULED', slot.toISOString(), { ingredientIds: low, productIds: lowProducts });
};
