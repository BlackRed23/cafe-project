import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

type ItemType = 'INGREDIENT' | 'PRODUCT';
export type InventoryAlertClaim = { itemType: ItemType; itemId: string; key: string; attempt: string };
type AlertState = { status: 'PENDING' | 'RUNNING' | 'DONE'; attempt?: string; attemptedAt?: number; receiptId?: string; eventKey?: string; expiryRisk?: boolean };
export const inventoryExpiryCutoff = (now: Date) => new Date(now.getTime() + 7 * 86400000);
export type InventoryBusinessEvent = {
    triggerType: 'ORDER_STOCK_CONSUMED' | 'STOCKTAKE_APPROVED' | 'INGREDIENT_IMPORTED' |
        'INGREDIENT_WASTE' | 'INVENTORY_IMPORTED' | 'INVENTORY_ADJUSTED' | 'PURCHASE_RECEIVED' | 'SIMULATION_CHANGED';
    sourceId: string;
    actorId: string;
};
export type InventoryEventScope = { ingredientIds: string[]; productIds: string[] };

// All packaged-stock consumers use the same expiry boundary and lot integrity check.
export function packagedStockBalance(row: { quantity: number; reservedStock: number;
    batches: readonly { quantity: number; expirationDate: Date }[] }, now = new Date()) {
    const physical = row.batches.reduce((n, b) => n + b.quantity, 0);
    const eligible = row.batches.filter(b => b.expirationDate > now && b.quantity > 0)
        .reduce((n, b) => n + b.quantity, 0);
    const valid = physical === row.quantity && row.reservedStock >= 0 &&
        row.reservedStock <= eligible && !row.batches.some(b => b.quantity < 0);
    return { eligible, available: Math.max(0, eligible - row.reservedStock), valid };
}
const eventId = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/;
export const inventoryBusinessEventKey = (event: InventoryBusinessEvent) =>
    JSON.stringify([event.triggerType, event.sourceId, event.actorId]);

// Both service boundaries use the same committed-source verification.
export async function readCommittedInventoryEventScope(db: PrismaClient, event: InventoryBusinessEvent): Promise<InventoryEventScope> {
    const denied = (): never => { throw new Error('BUSINESS_EVENT_UNVERIFIED'); };
    if (!eventId.test(event.sourceId) || !eventId.test(event.actorId)) return denied();
    const actor = await db.user.findUnique({ where: { id: event.actorId }, select: { role: true, isActive: true } });
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role)) throw new Error('BUSINESS_EVENT_FORBIDDEN');
    const fromLedger = async (rows: { ingredientId: string | null; productId: string | null }[]) => {
        if (rows.some(row => Boolean(row.ingredientId) === Boolean(row.productId))) return denied();
        const ingredientIds = [...new Set(rows.flatMap(row => row.ingredientId ? [row.ingredientId] : []))].sort();
        const productIds = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))].sort();
        if (productIds.length) {
            const products = await db.product.findMany({ where: { id: { in: productIds },
                requiresRecipe: false, isActive: true, inventory: { isNot: null } }, select: { id: true } });
            if (products.length !== productIds.length) return denied();
        }
        if (!ingredientIds.length && !productIds.length) return denied();
        return { ingredientIds, productIds };
    };
    if (event.triggerType === 'SIMULATION_CHANGED') {
        if (actor.role !== 'ADMIN') return denied();
        const restoreBatchTag = `[restore-batch:${event.sourceId}]`;
        const rows = await db.inventoryTransaction.findMany({ where: { performedBy: event.actorId, OR: [
            { type: 'SIMULATE_SALE', quantity: { lt: 0 }, referenceType: { in: ['SimulateSaleProduct', 'SimulateSaleRecipe'] }, referenceId: { startsWith: event.sourceId + ':' } },
            { type: 'ADJUSTMENT', quantity: { gt: 0 }, referenceType: 'SimulationRestore', referenceId: event.sourceId },
            { type: 'ADJUSTMENT', quantity: { gt: 0 }, referenceType: 'SimulationRestore', reason: { contains: restoreBatchTag } }
        ] }, select: { ingredientId: true, productId: true } });
        const normalized = rows.map(row => ({ ingredientId: row.ingredientId, productId: row.ingredientId ? null : row.productId }));
        // A committed restore remains valid when a packaged product is no longer sold.
        // Keep strict validation for simulated sales and exclude inactive products from Agent authority.
        const restoreRows = await db.inventoryTransaction.findMany({ where: {
            performedBy: event.actorId, type: 'ADJUSTMENT', quantity: { gt: 0 },
            referenceType: 'SimulationRestore', OR: [{ referenceId: event.sourceId }, { reason: { contains: restoreBatchTag } }]
        }, select: { ingredientId: true, productId: true } });
        if (!restoreRows.length) return fromLedger(normalized);
        const restoreScope = restoreRows.map(row => ({ ingredientId: row.ingredientId, productId: row.ingredientId ? null : row.productId }));
        if (restoreScope.some(row => Boolean(row.ingredientId) === Boolean(row.productId))) return denied();
        const restoredProductIds = [...new Set(restoreScope.flatMap(row => row.productId ? [row.productId] : []))];
        const restoredIngredientIds = [...new Set(restoreScope.flatMap(row => row.ingredientId ? [row.ingredientId] : []))];
        const ingredients = restoredIngredientIds.length ? await db.ingredient.findMany({ where: { id: { in: restoredIngredientIds } }, select: { id: true, isActive: true, deletedAt: true } }) : [];
        if (ingredients.length !== restoredIngredientIds.length) return denied();
        const products = await db.product.findMany({ where: { id: { in: restoredProductIds },
            requiresRecipe: false, inventory: { isNot: null } }, select: { id: true, isActive: true, deletedAt: true } });
        if (products.length !== restoredProductIds.length) return denied();
        return { ingredientIds: ingredients.filter(ing => ing.isActive && !ing.deletedAt).map(ing => ing.id).sort(),
            productIds: products.filter(product => product.isActive && !product.deletedAt).map(product => product.id).sort() };
    }
    if (event.triggerType === 'ORDER_STOCK_CONSUMED') {
        if (event.sourceId.startsWith('remake:')) {
            const op = await db.orderOperation.findFirst({ where: { id: event.sourceId.slice(7),
                kind: 'REMAKE', status: 'APPLIED', actorId: event.actorId } });
            if (!op?.replacementItemId) return denied();
            const rows = await db.inventoryTransaction.findMany({ where: { referenceType: 'Order', referenceId: op.orderId,
                orderItemId: op.replacementItemId, performedBy: event.actorId, type: 'CONSUME', ingredientId: { not: null } },
                select: { ingredientId: true, productId: true } });
            return rows.length ? fromLedger(rows) : denied();
        }
        const order = await db.order.findUnique({ where: { id: event.sourceId },
            include: { items: { where: { consumptionStatus: 'COMMITTED', replacedAt: null }, select: { id: true } },
                operations: { where: { kind: 'STATUS', status: 'APPLIED' }, select: { actorId: true, payload: true } } } });
        if (!order?.stockDeductedAt || !['PREPARING', 'COMPLETED'].includes(order.status) ||
            !order.operations.some(op => op.actorId === event.actorId &&
                typeof op.payload === 'object' && op.payload !== null && !Array.isArray(op.payload) && op.payload.to === 'PREPARING'))
            return denied();
        const consumed = await db.inventoryTransaction.findMany({ where: { referenceType: 'Order', referenceId: event.sourceId,
            OR: [{ type: 'CONSUME', ingredientId: { not: null } },
                { type: 'ORDER', quantity: { lt: 0 }, productId: { not: null } }] },
            select: { ingredientId: true, productId: true, orderItemId: true } });
        const committed = new Set(order.items.map(item => item.id));
        if (consumed.some(row => !row.orderItemId || !committed.has(row.orderItemId))) return denied();
        return fromLedger(consumed);
    }
    const ledgerType: Record<string, { referenceType: string; type: 'IMPORT' | 'WASTE' | 'ADJUSTMENT' }> = {
        INGREDIENT_IMPORTED: { referenceType: 'ManualImport', type: 'IMPORT' },
        INGREDIENT_WASTE: { referenceType: 'Waste', type: 'WASTE' },
        INVENTORY_IMPORTED: { referenceType: 'InventoryImport', type: 'IMPORT' },
        INVENTORY_ADJUSTED: { referenceType: 'InventoryAdjustment', type: 'ADJUSTMENT' }
    };
    const entry = ledgerType[event.triggerType];
    if (entry) return fromLedger(await db.inventoryTransaction.findMany({ where: {
        referenceType: entry.referenceType, referenceId: event.sourceId, type: entry.type, performedBy: event.actorId
    }, select: { ingredientId: true, productId: true } }));
    if (event.triggerType === 'PURCHASE_RECEIVED') {
        const receipt = await db.goodsReceipt.findFirst({ where: { id: event.sourceId, status: 'CONFIRMED', receivedBy: event.actorId },
            select: { id: true } });
        if (!receipt) return denied();
        return fromLedger(await db.inventoryTransaction.findMany({ where: { referenceType: 'GoodsReceipt', referenceId: event.sourceId },
            select: { ingredientId: true, productId: true } }));
    }
    if (event.triggerType !== 'STOCKTAKE_APPROVED' || actor.role !== 'ADMIN') return denied();
    const stocktake = await db.stockCount.findFirst({ where: {
        id: event.sourceId, kind: 'STOCKTAKE', status: 'COMPLETED', approvedById: event.actorId
    }, select: { scope: true, approvedAt: true } });
    if (!stocktake?.approvedAt || !Array.isArray(stocktake.scope) ||
        stocktake.scope.some(value => typeof value !== 'string' || !eventId.test(value))) return denied();
    return { ingredientIds: stocktake.scope as string[], productIds: [] };
}
const prefix = 'agent.inventory-alert.v1.';
const keyFor = (kind: ItemType, id: string) => prefix + kind + '.' + id;

// Only persist red episodes, not ordinary green/yellow balances.
// Backend prepares a red episode before HTTP. Agent claims the same episode
// after verifying the committed event; scheduler can recover missed events.
async function transition(db: PrismaClient, itemType: ItemType, itemId: string,
    mode: 'PREPARE' | 'CLAIM' | 'SCHEDULED', event?: InventoryBusinessEvent): Promise<boolean | InventoryAlertClaim | null> {
    return db.$transaction(async tx => {
        const key = keyFor(itemType, itemId);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
        // The current lease only remembers the latest event. A replay of an older
        // receipt must not replace a newer pending or running claim for this item.
        const eventInput = event && JSON.stringify({
            triggerType: event.triggerType, sourceId: event.sourceId, actorId: event.actorId,
            itemType, itemId, ...(itemType === 'PRODUCT' ? { productId: itemId } : { ingredientId: itemId })
        });
        if (mode === 'PREPARE' && event && eventInput &&
            ['INGREDIENT_IMPORTED', 'INVENTORY_IMPORTED', 'PURCHASE_RECEIVED'].includes(event.triggerType) &&
            await tx.agentLog.findFirst({
                where: { action: 'BACKEND_INVENTORY_EVENT_QUALIFIED', result: 'SUCCESS',
                    reference_type: itemType, reference_id: itemId, input: eventInput },
                select: { id: true }
            })) return false;
        const now = new Date();
        const zero = new Prisma.Decimal(0);
        let available = zero, threshold = zero, valid = false;
        let itemName = itemId;
        let inventoryId: string | undefined;
        let expiryRisk = false;
        const expiryCutoff = inventoryExpiryCutoff(now);
        if (itemType === 'INGREDIENT') {
            await tx.$queryRaw`SELECT id FROM "Ingredient" WHERE id = ${itemId} FOR UPDATE`;
            const row = await tx.ingredient.findUnique({ where: { id: itemId }, include: { batches: true } });
            if (row?.isActive && !row.deletedAt) {
                itemName = row.name;
                expiryRisk = row.batches.some(b => b.quantityRemaining.gt(0) && b.expirationDate !== null && b.expirationDate <= expiryCutoff);
                const physical = row.batches.reduce((n, b) => n.plus(b.quantityRemaining), zero);
                const usable = row.batches.filter(b => b.qualityStatus === 'AVAILABLE' &&
                    (!b.expirationDate || b.expirationDate > now)).reduce((n, b) => n.plus(b.quantityRemaining), zero);
                available = usable.minus(row.reserved); threshold = row.minThreshold;
                valid = physical.eq(row.quantity) && row.reserved.gte(0) && available.gte(0) &&
                    !row.batches.some(b => b.quantityRemaining.lt(0));
            }
        } else {
            await tx.$queryRaw`SELECT id FROM "Inventory" WHERE "productId" = ${itemId} FOR UPDATE`;
            const row = await tx.inventory.findUnique({ where: { productId: itemId }, include: { batches: true, product: true } });
            if (row && row.product.isActive && row.product.requiresRecipe === false &&
                !row.product.deletedAt && !row.product.pendingDeleteUntil) {
                const balance = packagedStockBalance(row, now);
                inventoryId = row.id;
                itemName = row.product.name;
                expiryRisk = row.batches.some(b => b.quantity > 0 && b.expirationDate <= expiryCutoff);
                available = new Prisma.Decimal(balance.available); threshold = new Prisma.Decimal(row.minThreshold);
                valid = balance.valid;
            }
        }
        const stored = await tx.systemSetting.findUnique({ where: { key } });
        let previous: AlertState | undefined;
        try { if (stored) previous = JSON.parse(stored.value) as AlertState; } catch { /* Rebuild from live stock. */ }
        if (previous && !['PENDING', 'RUNNING', 'DONE'].includes(previous.status)) previous = undefined;
        const save = async (state: AlertState) => tx.systemSetting.upsert({ where: { key },
            create: { key, value: JSON.stringify(state) }, update: { value: JSON.stringify(state) } });
        const warningKey = key + '.warning';
        const warning = await tx.systemSetting.findUnique({ where: { key: warningKey } });
        const notify = async (level: 'LOW_STOCK' | 'NEAR_LOW_STOCK' | 'EXPIRY_RISK') => tx.agentLog.create({ data: {
            action: 'BACKEND_LOW_STOCK_ALERT', result: level,
            reference_type: itemType, reference_id: itemId,
            input: JSON.stringify({ ...event, itemType, itemId, ...(itemType === 'PRODUCT' ? { productId: itemId } : { ingredientId: itemId }) }),
            output: JSON.stringify({ itemName, available: available.toString(), threshold: threshold.toString(),
                expiryRisk, notification: { title: level === 'EXPIRY_RISK' ? 'Cảnh báo hạn sử dụng' : level === 'LOW_STOCK' ? 'Cảnh báo tồn kho thấp' : 'Cảnh báo tồn kho sắp hết', description: `${itemName}: tồn khả dụng ${available} / ngưỡng tối thiểu ${threshold}.${expiryRisk ? ' Có lô đã hết hạn hoặc sắp hết hạn trong 7 ngày.' : ''}` } })
        } });
        // An invalid stock balance is not a new replenishment episode.
        if (!valid) return null;
        const lowStock = threshold.gt(0) && available.lte(threshold);
        const scope = itemType === 'INGREDIENT' ? { ingredientId: itemId } :
            { OR: [{ productId: itemId }, ...(inventoryId ? [{ inventoryId }] : [])] };
        const openRequest = await tx.purchaseRequestItem.findFirst({ where: { ...scope,
            request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } }, select: { id: true } });
        if (!lowStock && !expiryRisk && !openRequest) {
            if (stored) await tx.systemSetting.delete({ where: { key } });
            if (threshold.gt(0) && available.lte(threshold.mul(1.5))) {
                if (mode === 'PREPARE' && !warning) {
                    await notify('NEAR_LOW_STOCK');
                    await tx.systemSetting.create({ data: { key: warningKey, value: 'true' } });
                }
            } else if (warning) await tx.systemSetting.delete({ where: { key: warningKey } });
            return null;
        }
        if (warning) await tx.systemSetting.delete({ where: { key: warningKey } });
        if (mode === 'PREPARE') {
            const receiptId = event?.triggerType === 'PURCHASE_RECEIVED' ? event.sourceId : undefined;
            // A newly received PO may change the remaining demand while still red.
            // Supersede stale observations on a new receipt; the old lease cannot authorize a draft.
            const eventKey = event && inventoryBusinessEventKey(event);
            const newEvent = Boolean(eventKey && previous?.eventKey !== eventKey);
            const newReceipt = Boolean(receiptId && previous?.receiptId !== receiptId);
            const newExpiryRisk = expiryRisk && !previous?.expiryRisk;
            if (previous && !newEvent && !newExpiryRisk) return false;
            await save({ status: 'PENDING', receiptId: receiptId ?? previous?.receiptId, eventKey, expiryRisk });
            await tx.agentLog.create({ data: {
                action: 'BACKEND_INVENTORY_EVENT_QUALIFIED', result: 'SUCCESS',
                reference_type: itemType, reference_id: itemId,
                input: eventInput,
                output: JSON.stringify({ itemName, available: available.toString(), threshold: threshold.toString(),
                    lowStock, expiryRisk, hasOpenPurchaseRequest: Boolean(openRequest), status: 'PENDING' }),
                reasoning: `${itemName}: tồn khả dụng ${available}, ngưỡng ${threshold}. ${openRequest ? 'Đã có yêu cầu nhập; cần phân tích lại nhu cầu.' : 'Đủ điều kiện phân tích nhập hàng.'}`
            } });
            // A distinct receipt is a new business observation even during the same shortage episode.
            if ((lowStock || expiryRisk) && (!previous || newReceipt || newExpiryRisk)) await notify(lowStock ? 'LOW_STOCK' : 'EXPIRY_RISK');
            return true;
        }
        if (previous?.status === 'DONE' && !(expiryRisk && !previous.expiryRisk)) return null;
        if (mode === 'CLAIM' && (previous?.status !== 'PENDING' || !event ||
            previous.eventKey !== inventoryBusinessEventKey(event))) return null;
        if (previous?.status === 'RUNNING' &&
            now.getTime() - (previous.attemptedAt ?? 0) < 300000) return null;
        const attempt = randomUUID();
        await save({ status: 'RUNNING', attempt, attemptedAt: now.getTime(), receiptId: previous?.receiptId,
            eventKey: previous?.eventKey, expiryRisk });
        return { itemType, itemId, key, attempt };
    }, { timeout: 10000 });
}

export async function prepareInventoryAlert(db: PrismaClient, itemType: ItemType, itemId: string, event: InventoryBusinessEvent) {
    return (await transition(db, itemType, itemId, 'PREPARE', event)) === true;
}

export async function claimInventoryAlert(db: PrismaClient, itemType: ItemType, itemId: string, event?: InventoryBusinessEvent) {
    const result = await transition(db, itemType, itemId, event ? 'CLAIM' : 'SCHEDULED', event);
    return typeof result === 'object' ? result : null;
}

export async function trackedInventoryAlertKeys(db: PrismaClient) {
    return db.systemSetting.findMany({ where: { key: { startsWith: prefix } }, select: { key: true } })
        .then(rows => new Set(rows.filter(row => !row.key.endsWith('.warning')).map(row => row.key.slice(prefix.length))));
}

// Write authorization is narrower than the existing scoped read permission.
// Bind the pending-draft action to the live red-episode lease, not a user JWT.
export async function isInventoryAlertClaimCurrent(db: Pick<Prisma.TransactionClient, 'systemSetting'>,
    itemType: ItemType, itemId: string, attempt: string, event?: InventoryBusinessEvent) {
    const stored = await db.systemSetting.findUnique({ where: { key: keyFor(itemType, itemId) } });
    if (!stored) return false;
    let state: AlertState;
    try { state = JSON.parse(stored.value) as AlertState; } catch { return false; }
    return state?.status === 'RUNNING' && state.attempt === attempt &&
        typeof state.attemptedAt === 'number' && Date.now() - state.attemptedAt < 300000 &&
        (!event || state.eventKey === inventoryBusinessEventKey(event));
}

export async function lockInventoryAlertClaim(tx: Prisma.TransactionClient, itemType: ItemType, itemId: string,
    attempt: string, event?: InventoryBusinessEvent) {
    const key = keyFor(itemType, itemId);
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`;
    return isInventoryAlertClaimCurrent(tx, itemType, itemId, attempt, event);
}

export async function completeInventoryAlert(db: PrismaClient, claim: InventoryAlertClaim, completed: boolean) {
    if (!completed) return; // Existing scheduled scan can retry failed analysis.
    await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${claim.key}))::text`;
        const stored = await tx.systemSetting.findUnique({ where: { key: claim.key } });
        if (!stored) return;
        const state = JSON.parse(stored.value) as AlertState;
        if (state.status !== 'RUNNING' || state.attempt !== claim.attempt) return;
        await tx.systemSetting.update({ where: { key: claim.key }, data: {
            value: JSON.stringify({ status: 'DONE', receiptId: state.receiptId, eventKey: state.eventKey, expiryRisk: state.expiryRisk })
        } });
    });
}
