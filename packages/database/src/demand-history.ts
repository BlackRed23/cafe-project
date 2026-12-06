import { InventoryTransactionType, Prisma } from '@prisma/client';

export type DemandItemType = 'INGREDIENT' | 'PRODUCT';
export type DemandQuality = 'OBSERVED' | 'ZERO_OBSERVED' | 'UNKNOWN';

/** Ledger window is inclusive at start and exclusive at end. */
export function demandWindow(asOf: Date, days: number) {
    if (!Number.isFinite(asOf.getTime()) || !Number.isSafeInteger(days) || days <= 0 ||
        !Number.isFinite(new Date(asOf.getTime() - days * 86400000).getTime()))
        throw new Error('INVALID_DEMAND_WINDOW');
    const windowEnd = new Date(asOf.getTime());
    return { asOf: new Date(asOf.getTime()), windowStart: new Date(asOf.getTime() - days * 86400000), windowEnd };
}

export function demandLedgerWhere(itemType: DemandItemType, itemId: string | readonly string[],
    windowStart: Date, windowEnd: Date): Prisma.InventoryTransactionWhereInput {
    if (!Number.isFinite(windowStart.getTime()) || !Number.isFinite(windowEnd.getTime()) ||
        windowStart >= windowEnd) throw new Error('INVALID_DEMAND_WINDOW');
    const subject = typeof itemId === 'string' ? itemId : { in: [...itemId] };
    return {
        ...(itemType === 'INGREDIENT' ? { ingredientId: subject, type: InventoryTransactionType.CONSUME } :
            { productId: subject, type: InventoryTransactionType.ORDER }),
        referenceType: 'Order', referenceId: { not: null }, orderItemId: { not: null },
        quantity: { lt: 0 }, createdAt: { gte: windowStart, lt: windowEnd }
    };
}

export class DemandHistoryError extends Error {
    constructor(public readonly code: 'DEMAND_PROVENANCE_UNVERIFIED' | 'DEMAND_HISTORY_TRUNCATED') {
        super(code);
        this.name = 'DemandHistoryError';
    }
}

/**
 * InventoryTransaction source IDs are strings, not foreign keys. Verify their
 * relationship in the same read snapshot before using them as observed demand.
 * Committed consumption remains physical usage after cancellation/refund.
 * REMAKE and replacement attempts remain identifiable; they are not extra
 * customer sales. Do not recalculate historical quantities from today's recipe.
 */
export async function readDemandLedger(
    db: Pick<Prisma.TransactionClient, 'inventoryTransaction' | 'orderItem'>,
    itemType: DemandItemType, itemId: string | readonly string[],
    windowStart: Date, windowEnd: Date
) {
    const { referenceId: _referenceId, orderItemId: _orderItemId, ...where } =
        demandLedgerWhere(itemType, itemId, windowStart, windowEnd);
    const rows = await db.inventoryTransaction.findMany({
        // Include order-labelled rows with missing source IDs so they cannot
        // silently disappear into an apparently complete history.
        where,
        select: { id: true, ingredientId: true, productId: true, quantity: true,
            createdAt: true, referenceId: true, orderItemId: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10001
    });
    const itemIds = [...new Set(rows.flatMap(row => row.orderItemId ? [row.orderItemId] : []))];
    const items = itemIds.length ? await db.orderItem.findMany({
        where: { id: { in: itemIds } },
        select: { id: true, orderId: true, productId: true, recipeId: true,
            consumptionStatus: true, committedAt: true, attemptType: true,
            originalItemId: true, order: { select: { stockDeductedAt: true } } }
    }) : [];
    const byId = new Map(items.map(item => [item.id, item]));
    const unverifiedItemIds = new Set<string>();
    const verifiedRows = rows.flatMap(row => {
        const item = row.orderItemId ? byId.get(row.orderItemId) : undefined;
        const subject = itemType === 'INGREDIENT' ? row.ingredientId : row.productId;
        const validSubject = itemType === 'INGREDIENT'
            ? Boolean(row.ingredientId && !row.productId && item?.recipeId)
            : Boolean(row.productId && !row.ingredientId && item?.productId === row.productId && item.recipeId === null);
        if (!item || !row.referenceId || item.orderId !== row.referenceId ||
            item.consumptionStatus !== 'COMMITTED' || !item.committedAt ||
            item.committedAt >= windowEnd || !item.order.stockDeductedAt ||
            item.order.stockDeductedAt >= windowEnd || !validSubject ||
            !['SALE', 'REMAKE'].includes(item.attemptType)) {
            if (subject) unverifiedItemIds.add(subject);
            return [];
        }
        return [{ ...row, attemptType: item.attemptType, originalItemId: item.originalItemId,
            committedAt: item.committedAt }];
    });
    return { rows: verifiedRows, unverifiedItemIds, truncated: rows.length > 10000 };
}

/** Strict consumers must not calculate from an incomplete source linkage. */
export async function readVerifiedDemandLedger(
    db: Pick<Prisma.TransactionClient, 'inventoryTransaction' | 'orderItem'>,
    itemType: DemandItemType, itemId: string,
    windowStart: Date, windowEnd: Date
) {
    const result = await readDemandLedger(db, itemType, itemId, windowStart, windowEnd);
    if (result.unverifiedItemIds.size) throw new DemandHistoryError('DEMAND_PROVENANCE_UNVERIFIED');
    if (result.truncated) throw new DemandHistoryError('DEMAND_HISTORY_TRUNCATED');
    return result.rows;
}

export function consumedLedgerQuantity(rows: readonly { quantity: Prisma.Decimal }[]): Prisma.Decimal {
    return rows.reduce((sum, row) => row.quantity.lt(0) ? sum.minus(row.quantity) : sum,
        new Prisma.Decimal(0));
}

/** Absence of ledger alone cannot establish zero demand or trading availability.
 * The flag requires evidence that the day was open AND the item was sellable.
 */
export function demandQuality(movementCount: number, verifiedOpenAndSellableDay = false): DemandQuality {
    return movementCount > 0 ? 'OBSERVED' : verifiedOpenAndSellableDay ? 'ZERO_OBSERVED' : 'UNKNOWN';
}

const businessDayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function businessDay(date: Date): string {
    const parts = businessDayFormatter.formatToParts(date);
    const part = (type: string) => parts.find(value => value.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
}

export function summarizeDemandLedger(rows: readonly { id: string; quantity: Prisma.Decimal; createdAt: Date }[]) {
    const seen = new Set<string>();
    const daily = new Map<string, { quantity: Prisma.Decimal; movementCount: number }>();
    let consumedQuantity = new Prisma.Decimal(0);
    for (const row of rows) {
        if (seen.has(row.id) || !row.quantity.lt(0)) continue;
        seen.add(row.id);
        const quantity = row.quantity.negated();
        consumedQuantity = consumedQuantity.plus(quantity);
        const day = businessDay(row.createdAt);
        const prior = daily.get(day) ?? { quantity: new Prisma.Decimal(0), movementCount: 0 };
        daily.set(day, { quantity: prior.quantity.plus(quantity), movementCount: prior.movementCount + 1 });
    }
    return { consumedQuantity, movementCount: seen.size,
        dailyObservations: [...daily].sort(([a], [b]) => a.localeCompare(b))
            .map(([day, observation]) => ({ day, ...observation })),
        dataQuality: demandQuality(seen.size) };
}
