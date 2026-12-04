import { createHash } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import { z } from 'zod';
import { agentRepository } from '../repositories/agent.repository';
import { runLiveReadOnlyGraph } from '../workflows/orchestration/read-only-graph';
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

const readEventScope = async (event: BusinessEvent): Promise<string[]> => {
    const actor = await prisma.user.findUnique({ where: { id: event.actorId },
        select: { role: true, isActive: true } });
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role)) {
        throw new AgentHttpError(403, 'BUSINESS_EVENT_FORBIDDEN');
    }
    if (event.triggerType === 'ORDER_STOCK_CONSUMED') {
        const order = await prisma.order.findUnique({ where: { id: event.sourceId },
            include: { items: { where: { consumptionStatus: 'COMMITTED', replacedAt: null },
                select: { productId: true } }, operations: {
                where: { kind: 'STATUS', status: 'APPLIED' }, select: { actorId: true, payload: true }
            } } });
        if (!order?.stockDeductedAt || !['PREPARING', 'COMPLETED'].includes(order.status) ||
            !order.operations.some(op => op.actorId === event.actorId &&
                typeof op.payload === 'object' && op.payload !== null &&
                !Array.isArray(op.payload) && op.payload.to === 'PREPARING')) {
            throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
        }
        const consumed = await prisma.inventoryTransaction.findMany({ where: {
            referenceType: 'Order', referenceId: event.sourceId, type: 'CONSUME',
            ingredientId: { not: null }
        }, select: { ingredientId: true } });
        return [...new Set(consumed.flatMap(row => row.ingredientId ? [row.ingredientId] : []))];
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
        const productIds = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))];
        const fromProducts = productIds.length
            ? await agentRepository.resolveIngredientIdsFromProducts(productIds) : [];
        return [...new Set([...rows.flatMap(row => row.ingredientId ? [row.ingredientId] : []),
            ...fromProducts])];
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
        const products = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))];
        const fromProducts = products.length
            ? await agentRepository.resolveIngredientIdsFromProducts(products) : [];
        return [...new Set([...rows.flatMap(row => row.ingredientId ? [row.ingredientId] : []),
            ...fromProducts])];
    }
    if (actor.role !== 'ADMIN') throw new AgentHttpError(403, 'BUSINESS_EVENT_FORBIDDEN');
    const stocktake = await prisma.stockCount.findFirst({ where: {
        id: event.sourceId, kind: 'STOCKTAKE', status: 'COMPLETED', approvedById: event.actorId
    }, select: { scope: true, approvedAt: true } });
    if (!stocktake?.approvedAt || !Array.isArray(stocktake.scope) ||
        stocktake.scope.some(value => typeof value !== 'string' || !id.safeParse(value).success)) {
        throw new AgentHttpError(403, 'BUSINESS_EVENT_UNVERIFIED');
    }
    return stocktake.scope as string[];
};

const executeScoped = async (trigger: string, sourceId: string, ingredientIds: string[],
    businessActorId?: string) => {
    const ids = [...new Set(ingredientIds)].sort();
    if (!ids.length || ids.length > 100 || ids.some(value => !id.safeParse(value).success)) {
        throw new Error('INVALID_INVENTORY_SCOPE');
    }
    if (running) return { status: 'BUSY' as const, trigger, sourceId, scans: [] };
    running = true;
    try {
        const scans: Array<{ scanSessionId: string; graphId?: string;
            status: string; checkpointDurable?: boolean }> = [];
        const chunkSize = process.env.AGENT_D4_PURCHASING_INTELLIGENCE === 'YES' ? 1 : 4;
        for (let offset = 0; offset < ids.length; offset += chunkSize) {
            const chunk = ids.slice(offset, offset + chunkSize);
            const session = scanId([trigger, sourceId, chunk]);
            let graph;
            try {
                graph = await withRestrictedReadIdentity({ principal: 'SYSTEM_READ_ONLY',
                    trigger, sourceId, businessActorId, ingredientIds: chunk,
                    scanSessionId: session, expiresAt: Date.now() + 300000 }, () =>
                    runLiveReadOnlyGraph({ scope: 'INGREDIENT', ingredientIds: chunk,
                        triggerType: trigger, sourceId, businessActorId }, 'SYSTEM_READ_ONLY', session,
                        undefined, false, true));
            } catch (error) {
                if (error instanceof Error && error.message === 'REPLAYED_EVENT') {
                    scans.push({ scanSessionId: session, status: 'REPLAYED' as const });
                    continue;
                }
                throw error;
            }
            scans.push({ scanSessionId: session, graphId: graph.graphId,
                status: graph.status, checkpointDurable: graph.checkpointDurable });
        }
        return { status: scans.every(scan => scan.status === 'REPLAYED') ? 'REPLAYED' as const :
            scans.length === Math.ceil(ids.length / chunkSize) &&
            scans.every(scan => scan.status === 'SUCCEEDED' || scan.status === 'REPLAYED')
                ? 'VERIFIED' as const : 'HELD' as const,
            trigger, sourceId, scans };
    } finally {
        running = false;
    }
};

export const runCommittedBusinessEvent = async (event: BusinessEvent) => {
    const ingredients = await readEventScope(event);
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, trigger: event.triggerType,
            sourceId: event.sourceId, scans: [] };
    }
    return executeScoped(event.triggerType, event.sourceId, ingredients, event.actorId);
};

export const runScheduledReadOnlyAnalysis = async () => {
    if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
        return { status: 'DISABLED' as const, scans: [] };
    }
    const rows = await prisma.ingredient.findMany({ where: { isActive: true, deletedAt: null },
        select: { id: true, quantity: true, reserved: true, minThreshold: true } });
    const low = rows.filter(row => row.quantity.minus(row.reserved).lte(row.minThreshold))
        .map(row => row.id).sort();
    if (!low.length) return { status: 'NO_RISK' as const, scans: [] };
    if (low.length > 100) return { status: 'SCOPE_LIMIT' as const, scans: [] };
    const slot = new Date();
    slot.setUTCSeconds(0, 0);
    return executeScoped('SCHEDULED', slot.toISOString(), low);
};
