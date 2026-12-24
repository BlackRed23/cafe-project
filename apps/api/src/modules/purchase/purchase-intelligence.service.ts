import { createHash, randomUUID } from 'node:crypto';
import {
    Prisma,
    prisma,
    completedBusinessDayWindow,
    readVerifiedDemandLedger,
    consumedLedgerQuantity,
    DemandHistoryError,
    packagedStockBalance
} from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { getUnitConversionFactor, isKnownUnit } from '../../common/unit-conversion';
import { getReorderPlanningSettings } from '../system-setting/system-setting.service';
import { currentSupplyEvidence } from '../supplier/supplier-supply-evidence.service';
import {
    lockAutomaticIngredientSource,
    lockProductPurchaseSource
} from './purchase-need.guard';
import { ACTIVE_PURCHASE_REQUEST_STATUSES } from './purchase.repository';

export type PurchaseItemKind = 'INGREDIENT' | 'PRODUCT';
export type PurchaseItemRef = { itemType: PurchaseItemKind; itemId: string };
export type VerifiedPurchaseItemOrigin = PurchaseItemRef & {
    auditId: string;
    graphId: string;
    actionGraphId: string | null;
    scanSessionId: string | null;
};

export const purchaseItemRefSchema = z.strictObject({
    itemType: z.enum(['INGREDIENT', 'PRODUCT']),
    itemId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)
});

const sha = (value: unknown): string =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');

const INACTIVE_PO_STATUSES = ['CANCELLED', 'REJECTED', 'COMPLETED'] as const;
const CONFIRMED_INBOUND_PO_STATUSES = ['CONFIRMED', 'PARTIALLY_RECEIVED'] as const;
const MAX_PR_TOTAL = new Prisma.Decimal('9999999999.99');

export const isValidPackConversion = (
    purchaseUnit: string,
    baseUnit: string,
    amount: Prisma.Decimal,
    packaged: boolean
): boolean => {
    if (!purchaseUnit.trim() || !amount.isFinite() || amount.lte(0) ||
        ((packaged || baseUnit === 'piece') && !amount.isInteger())) {
        return false;
    }
    try {
        return purchaseUnit === baseUnit || (isKnownUnit(purchaseUnit) && (!packaged || isKnownUnit(baseUnit)))
            ? getUnitConversionFactor(purchaseUnit, baseUnit).eq(amount)
            : true;
    } catch {
        return false;
    }
};

export type VerifiedStockState = {
    itemType: PurchaseItemKind;
    itemId: string;
    name: string;
    sku: string;
    baseUnit: string;
    inventoryId?: string;
    rowVersion?: number;
    movementCursor?: string;
    physical: Prisma.Decimal;
    reserved: Prisma.Decimal;
    eligible: Prisma.Decimal;
    available: Prisma.Decimal;
    threshold: Prisma.Decimal;
    eligibleInboundBase: Prisma.Decimal;
    allOpenInboundBase: Prisma.Decimal;
    hasActivePr: boolean;
    activePrIds: string[];
    valid: boolean;
    invalidReason?: string;
};

export type DemandCalculationResult = {
    dailyRate: Prisma.Decimal;
    rates7_14_30: [Prisma.Decimal, Prisma.Decimal, Prisma.Decimal];
    planningDays: number;
    leadTimeDays: number;
    horizonDays: number;
    demandDuringHorizon: Prisma.Decimal;
    targetInventory: Prisma.Decimal;
    netReplenishmentBase: Prisma.Decimal;
    hasHistory: boolean;
    notes: string;
};

export type SupplierCandidateEvaluation = {
    supplierId: string;
    supplierName: string;
    mappingId: string;
    mappingUpdatedAt: Date;
    purchaseUnit: string;
    conversionQuantity: Prisma.Decimal;
    leadTimeDays: number;
    minOrderQuantity: number;
    orderQuantity: number;
    orderQuantityBase: Prisma.Decimal;
    unitPrice: Prisma.Decimal;
    subtotal: Prisma.Decimal;
    shippingFeeApplied: Prisma.Decimal | null;
    totalEstimatedCost: Prisma.Decimal | null;
    isPreferred: boolean;
    supplyConfirmed: boolean;
    supplyAvailablePacks: number | null;
    supplyMinimumShelfLifeDays: number | null;
    shelfLifeRisk: boolean;
    selectionReason: string;
};

export function candidateTerms(itemType: PurchaseItemKind, itemId: string, candidate: SupplierCandidateEvaluation) {
    const { supplierId, orderQuantity: quantity, selectionReason: notes } = candidate;
    const unitPrice = candidate.unitPrice.toFixed(2);
    return { supplierId, quantity, unitPrice, totalAmount: candidate.subtotal.toFixed(2), notes,
        planHash: sha([itemType, itemId, supplierId, quantity, unitPrice, candidate.mappingId,
            candidate.mappingUpdatedAt, candidate.conversionQuantity.toString()]) };
}

export type ItemReplenishmentAssessment = {
    itemType: PurchaseItemKind;
    itemId: string;
    inventoryId?: string;
    name: string;
    baseUnit: string;
    stock: VerifiedStockState;
    demand: DemandCalculationResult;
    selectedSupplier: SupplierCandidateEvaluation | null;
    candidates: SupplierCandidateEvaluation[];
    supplierHoldReason: string | null;
    missingInfo: string[];
    status: 'READY' | 'NEEDS_ADMIN_VERIFICATION' | 'ACTIVE_PR_EXISTS' | 'NO_SHORTAGE' | 'BLOCKED';
    reasonCode: string | null;
    notes: string;
};

export type AggregatedPrGroup = {
    groupKey: string;
    supplierId: string | null;
    supplierName: string | null;
    supplierHoldReason: string | null;
    missingInfo: string[];
    totalAmount: Prisma.Decimal;
    notes: string;
    items: Array<{
        itemType: PurchaseItemKind;
        itemId: string;
        ingredientId?: string;
        inventoryId?: string;
        productId?: string;
        name: string;
        quantity: number;
        unitPrice: Prisma.Decimal | null;
        purchaseUnit: string | null;
        conversionQuantity: Prisma.Decimal | null;
        baseUnit: string;
        netDemandBase: Prisma.Decimal;
        selectionReason: string;
        notes: string;
    }>;
};

export type UnifiedPrCreationOutcome = {
    created: Array<{
        purchaseRequestId: string;
        requestNumber: string;
        status: string;
        supplierId: string | null;
        supplierName: string | null;
        supplierHoldReason: string | null;
        totalAmount: string;
        itemCount: number;
        items: Array<{
            itemType: PurchaseItemKind;
            itemId: string;
            quantity: number;
            unitPrice: string | null;
        }>;
        replayed: boolean;
    }>;
    skipped: Array<{
        itemType: PurchaseItemKind;
        itemId: string;
        status: 'ACTIVE_PR_EXISTS' | 'NO_SHORTAGE' | 'BLOCKED';
        reasonCode: string;
        activePrIds?: string[];
    }>;
};

/**
 * Deterministic lock ordering across mixed ingredients and packaged products
 * to prevent deadlocks when multiple workers/transactions lock overlapping sets.
 */
export async function lockPurchaseItemsInOrder(
    tx: Prisma.TransactionClient,
    items: readonly PurchaseItemRef[]
): Promise<Map<string, string | undefined>> {
    const unique = new Map<string, PurchaseItemRef>();
    for (const item of items) {
        unique.set(`${item.itemType}:${item.itemId}`, item);
    }

    const ingredientIds = [...unique.values()]
        .filter(i => i.itemType === 'INGREDIENT')
        .map(i => i.itemId)
        .sort();

    const productIds = [...unique.values()]
        .filter(i => i.itemType === 'PRODUCT')
        .map(i => i.itemId)
        .sort();

    for (const ingredientId of ingredientIds) {
        await lockAutomaticIngredientSource(tx, ingredientId);
    }

    const inventoryIdByProductId = new Map<string, string | undefined>();
    if (productIds.length > 0) {
        const inventories = await tx.inventory.findMany({
            where: { productId: { in: productIds } },
            select: { id: true, productId: true }
        });
        const invPairs = inventories
            .map(inv => ({ id: inv.id, productId: inv.productId }))
            .sort((a, b) => a.id.localeCompare(b.id));
        for (const pair of invPairs) {
            await lockProductPurchaseSource(tx, pair.id);
            inventoryIdByProductId.set(pair.productId, pair.id);
        }
    }

    return inventoryIdByProductId;
}

/**
 * Reads verified stock, lot eligibility (excluding expired/non-AVAILABLE lots),
 * pending stocktakes, active PRs, and eligible incoming PO quantities.
 * Note: Unapproved PRs are NOT counted as incoming inventory; only CONFIRMED
 * or PARTIALLY_RECEIVED POs are treated as eligible incoming inventory.
 */
export async function readVerifiedStockState(
    tx: Prisma.TransactionClient,
    itemType: PurchaseItemKind,
    itemId: string
): Promise<VerifiedStockState> {
    const now = new Date();
    const zero = new Prisma.Decimal(0);

    if (itemType === 'INGREDIENT') {
        const ing = await tx.ingredient.findUnique({
            where: { id: itemId },
            include: { batches: true }
        });
        if (!ing || !ing.isActive || ing.deletedAt) {
            throw new HttpError(404, 'Nguyên liệu không tồn tại hoặc đã ngưng hoạt động.', 'DRAFT_PRODUCT_INVALID');
        }
        const physical = ing.batches.reduce((s, b) => s.plus(b.quantityRemaining), zero);
        const eligible = ing.batches
            .filter(b => b.qualityStatus === 'AVAILABLE' && (!b.expirationDate || b.expirationDate.getTime() > now.getTime()))
            .reduce((s, b) => s.plus(b.quantityRemaining), zero);
        const reserved = new Prisma.Decimal(ing.reserved);
        const threshold = new Prisma.Decimal(ing.minThreshold);
        const available = eligible.minus(reserved);

        const pendingStocktake = await tx.stockCount.findFirst({
            where: {
                kind: 'STOCKTAKE',
                status: { in: ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_INVESTIGATION'] },
                stocktakeEntries: { some: { ingredientId: itemId } }
            },
            select: { id: true }
        });

        const valid = physical.gte(0) && reserved.gte(0) && physical.eq(ing.quantity) &&
            !ing.batches.some(b => b.quantityRemaining.lt(0)) &&
            reserved.lte(eligible) && threshold.gt(0) && !pendingStocktake;
        let invalidReason: string | undefined;
        if (pendingStocktake) invalidReason = 'PENDING_STOCKTAKE';
        else if (threshold.lte(0)) invalidReason = 'INVALID_THRESHOLD';
        else if (!valid) invalidReason = 'STOCK_LOT_MISMATCH';

        const activePrItems = await tx.purchaseRequestItem.findMany({
            where: { ingredientId: itemId, request: { status: { in: [...ACTIVE_PURCHASE_REQUEST_STATUSES] } } },
            select: { requestId: true }
        });
        const poItems = await tx.purchaseOrderItem.findMany({
            where: {
                ingredientId: itemId,
                purchaseOrder: { status: { notIn: [...INACTIVE_PO_STATUSES] } }
            },
            select: {
                quantityOrdered: true,
                quantityReceived: true,
                conversionToBase: true,
                purchaseOrder: { select: { status: true } }
            }
        });

        let eligibleInboundBase = zero;
        let allOpenInboundBase = zero;
        for (const po of poItems) {
            const remainingPacks = Math.max(0, po.quantityOrdered - po.quantityReceived);
            if (remainingPacks <= 0) continue;
            const remainingBase = new Prisma.Decimal(remainingPacks).mul(po.conversionToBase);
            allOpenInboundBase = allOpenInboundBase.plus(remainingBase);
            if ((CONFIRMED_INBOUND_PO_STATUSES as readonly string[]).includes(po.purchaseOrder.status)) {
                eligibleInboundBase = eligibleInboundBase.plus(remainingBase);
            }
        }

        return {
            itemType,
            itemId,
            name: ing.name,
            sku: ing.sku,
            baseUnit: ing.baseUnit,
            rowVersion: ing.rowVersion,
            movementCursor: ing.movementCursor.toString(),
            physical,
            reserved,
            eligible,
            available: available.lt(0) ? zero : available,
            threshold,
            eligibleInboundBase,
            allOpenInboundBase,
            hasActivePr: activePrItems.length > 0,
            activePrIds: [...new Set(activePrItems.map(r => r.requestId))],
            valid,
            invalidReason
        };
    }

    const inv = await tx.inventory.findUnique({
        where: { productId: itemId },
        include: { product: true, batches: true }
    });
    if (!inv || inv.productId !== itemId || inv.product.requiresRecipe ||
        !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil) {
        throw new HttpError(404, 'Sản phẩm đóng gói không tồn tại hoặc không hợp lệ.', 'DRAFT_PRODUCT_INVALID');
    }

    const balance = packagedStockBalance(inv, now);
    const physical = new Prisma.Decimal(inv.quantity);
    const reserved = new Prisma.Decimal(inv.reservedStock);
    const eligible = new Prisma.Decimal(balance.eligible);
    const available = new Prisma.Decimal(balance.available);
    const threshold = new Prisma.Decimal(inv.minThreshold);
    const valid = balance.valid && inv.minThreshold > 0;
    const invalidReason = inv.minThreshold <= 0
        ? 'INVALID_THRESHOLD'
        : (!balance.valid ? 'STOCK_LOT_MISMATCH' : undefined);

    const scope = { OR: [{ productId: itemId }, { inventoryId: inv.id }] };
    const activePrItems = await tx.purchaseRequestItem.findMany({
        where: { ...scope, request: { status: { in: [...ACTIVE_PURCHASE_REQUEST_STATUSES] } } },
        select: { requestId: true }
    });
    const poItems = await tx.purchaseOrderItem.findMany({
        where: {
            requestItem: scope,
            purchaseOrder: { status: { notIn: [...INACTIVE_PO_STATUSES] } }
        },
        select: {
            quantityOrdered: true,
            quantityReceived: true,
            conversionToBase: true,
            purchaseOrder: { select: { status: true } }
        }
    });

    let eligibleInboundBase = zero;
    let allOpenInboundBase = zero;
    for (const po of poItems) {
        const remainingQty = Math.max(0, po.quantityOrdered - po.quantityReceived);
        if (remainingQty <= 0) continue;
        const remainingBase = new Prisma.Decimal(remainingQty).mul(po.conversionToBase);
        allOpenInboundBase = allOpenInboundBase.plus(remainingBase);
        if ((CONFIRMED_INBOUND_PO_STATUSES as readonly string[]).includes(po.purchaseOrder.status)) {
            eligibleInboundBase = eligibleInboundBase.plus(remainingBase);
        }
    }

    return {
        itemType,
        itemId,
        inventoryId: inv.id,
        name: inv.product.name,
        sku: inv.product.sku,
        baseUnit: inv.unit,
        physical,
        reserved,
        eligible,
        available,
        threshold,
        eligibleInboundBase,
        allOpenInboundBase,
        hasActivePr: activePrItems.length > 0,
        activePrIds: [...new Set(activePrItems.map(r => r.requestId))],
        valid,
        invalidReason
    };
}

/**
 * Verified demand calculation:
 * - Reads verified physical consumption ledger (prevents double counting:
 *   INGREDIENT uses CONSUME with recipeId != null; PRODUCT uses ORDER with recipeId === null).
 * - Rate = max(7d, 14d, 30d) observed daily average (0 if no history; never fabricates demand).
 * - Horizon = reorder planning days + supplier lead time days.
 * - Target = minThreshold + rate * horizon.
 * - Net replenishment = max(0, target - available - eligibleInbound).
 */
export async function calculateVerifiedReplenishmentDemand(
    tx: Prisma.TransactionClient,
    itemType: PurchaseItemKind,
    itemId: string,
    available: Prisma.Decimal,
    threshold: Prisma.Decimal,
    eligibleInboundBase: Prisma.Decimal,
    leadTimeDays: number
): Promise<DemandCalculationResult> {
    if (!Number.isSafeInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365) {
        throw new HttpError(409, 'Thời gian giao hàng không hợp lệ.', 'DRAFT_SUPPLIER_TERMS_INVALID');
    }

    const asOf = new Date();
    const window = completedBusinessDayWindow(asOf, 30);
    const rows = await readVerifiedDemandLedger(tx, itemType, itemId, window.windowStart, window.windowEnd)
        .catch(error => {
            if (error instanceof DemandHistoryError) {
                throw new HttpError(409, 'Lịch sử tiêu hao chưa đủ bằng chứng.', 'DRAFT_DEMAND_HISTORY_UNVERIFIED');
            }
            throw error;
        });

    const rates = [7, 14, 30].map(days => {
        const start = completedBusinessDayWindow(asOf, days).windowStart;
        return consumedLedgerQuantity(rows.filter(row => row.createdAt >= start && row.committedAt < window.windowEnd))
            .div(days)
            .toDecimalPlaces(6);
    }) as [Prisma.Decimal, Prisma.Decimal, Prisma.Decimal];

    const settings = await getReorderPlanningSettings(tx);
    const dailyRate = Prisma.Decimal.max(...rates);
    const horizonDays = settings.days + leadTimeDays;
    const demandDuringHorizon = dailyRate.mul(horizonDays).toDecimalPlaces(3, Prisma.Decimal.ROUND_CEIL);
    const targetInventory = threshold.add(demandDuringHorizon);
    const netReplenishmentBase = Prisma.Decimal.max(0, targetInventory.sub(available).sub(eligibleInboundBase));

    const historyNote = rows.length > 0
        ? 'Ước tính từ lịch sử đã ghi nhận, ngày không có giao dịch chưa chứng minh nhu cầu bằng 0.'
        : 'Chưa ghi nhận lịch sử tiêu hao; tính nhu cầu sơ bộ theo thiếu hụt ngưỡng tồn kho, cần ADMIN xác minh.';

    const inboundNote = eligibleInboundBase.gt(0)
        ? `, hàng đang về (PO đã xác nhận) ${eligibleInboundBase}`
        : '';

    const notes = `Tiêu hao bình quân quan sát 7/14/30 ngày: ${rates.map(v => v.toString()).join(' / ')} mỗi ngày. ` +
        `Ước tính ${horizonDays} ngày (chu kỳ nhập ${settings.days}, giao hàng ${leadTimeDays}), nhu cầu ${demandDuringHorizon}; ` +
        `tồn khả dụng ${available}, ngưỡng ${threshold}${inboundNote}, lượng cần bổ sung ${netReplenishmentBase}. ${historyNote}`;

    return {
        dailyRate,
        rates7_14_30: rates,
        planningDays: settings.days,
        leadTimeDays,
        horizonDays,
        demandDuringHorizon,
        targetInventory,
        netReplenishmentBase,
        hasHistory: rows.length > 0,
        notes
    };
}

/**
 * Evaluates all active supplier mappings for an item, validates MOQ/pack/unit/price,
 * computes total purchase cost (including supplier shipping rules), checks supply evidence,
 * and ranks candidates deterministically.
 */
export async function evaluateEligibleSuppliers(
    tx: Prisma.TransactionClient,
    stock: VerifiedStockState,
    supplierIdFilter?: string
): Promise<{
    candidates: SupplierCandidateEvaluation[];
    hasAnyMapping: boolean;
    missingReasonCode: 'DRAFT_SUPPLIER_MISSING' | 'DRAFT_SUPPLIER_TERMS_INVALID' | null;
}> {
    const now = new Date();
    if (stock.itemType === 'INGREDIENT') {
        const links = await tx.supplierIngredient.findMany({
            where: {
                ingredientId: stock.itemId,
                ...(supplierIdFilter ? { supplierId: supplierIdFilter } : {}),
                supplier: { status: 'ACTIVE', deletedAt: null }
            },
            include: { supplier: true }
        });

        const validLinks = links.filter(l =>
            l.conversionTargetUnit === stock.baseUnit &&
            isValidPackConversion(l.purchaseUnit, stock.baseUnit, l.conversionQuantity, false) &&
            l.pricePerBaseUnit.gt(0) &&
            l.minOrderQuantity > 0 &&
            Number.isSafeInteger(l.leadTimeDays) &&
            l.leadTimeDays >= 0 &&
            l.leadTimeDays <= 365
        );

        const candidates: SupplierCandidateEvaluation[] = [];
        for (const link of validLinks) {
            const demand = await calculateVerifiedReplenishmentDemand(
                tx, 'INGREDIENT', stock.itemId, stock.available, stock.threshold, stock.eligibleInboundBase, link.leadTimeDays
            );
            if (demand.netReplenishmentBase.lte(0)) continue;

            const orderQuantity = Math.max(
                link.minOrderQuantity,
                demand.netReplenishmentBase.div(link.conversionQuantity).ceil().toNumber()
            );
            if (!Number.isSafeInteger(orderQuantity) || orderQuantity < 1 || orderQuantity > 2147483647) continue;

            const unitPrice = link.pricePerBaseUnit.mul(link.conversionQuantity).toDecimalPlaces(2);
            const subtotal = unitPrice.mul(orderQuantity).toDecimalPlaces(2);
            if (unitPrice.lte(0) || subtotal.gte('10000000000')) continue;

            const shippingFee = computeShippingFee(link.supplier);
            const totalEstimatedCost = shippingFee === null ? null : subtotal.add(shippingFee);
            const orderQuantityBase = link.conversionQuantity.mul(orderQuantity);

            const evidence = await currentSupplyEvidence(tx, {
                mappingId: link.id,
                itemType: 'INGREDIENT',
                itemId: stock.itemId,
                supplierId: link.supplierId,
                mappingUpdatedAt: link.updatedAt
            }, now);
            const quote = evidence.confirmation;
            const supplyConfirmed = Boolean(quote && quote.availablePacks >= orderQuantity && quote.minimumShelfLifeDays !== null);
            const shelfLifeRisk = Boolean(quote?.minimumShelfLifeDays && demand.dailyRate.gt(0) &&
                orderQuantityBase.gt(demand.dailyRate.mul(quote.minimumShelfLifeDays)));

            const selectionReason = buildSupplierReason(
                link.supplier.name, orderQuantity, link.purchaseUnit, orderQuantityBase, stock.baseUnit,
                totalEstimatedCost, link.leadTimeDays, link.isPreferred, supplyConfirmed, quote?.availablePacks ?? null
            );

            candidates.push({
                supplierId: link.supplierId,
                supplierName: link.supplier.name,
                mappingId: link.id,
                mappingUpdatedAt: link.updatedAt,
                purchaseUnit: link.purchaseUnit,
                conversionQuantity: link.conversionQuantity,
                leadTimeDays: link.leadTimeDays,
                minOrderQuantity: link.minOrderQuantity,
                orderQuantity,
                orderQuantityBase,
                unitPrice,
                subtotal,
                shippingFeeApplied: shippingFee,
                totalEstimatedCost,
                isPreferred: link.isPreferred,
                supplyConfirmed,
                supplyAvailablePacks: quote?.availablePacks ?? null,
                supplyMinimumShelfLifeDays: quote?.minimumShelfLifeDays ?? null,
                shelfLifeRisk,
                selectionReason
            });
        }

        candidates.sort(compareSupplierCandidates);
        return {
            candidates,
            hasAnyMapping: links.length > 0,
            missingReasonCode: candidates.length > 0 ? null : (links.length > 0 ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING')
        };
    }

    const links = await tx.supplierProduct.findMany({
        where: {
            productId: stock.itemId,
            ...(supplierIdFilter ? { supplierId: supplierIdFilter } : {}),
            supplier: { status: 'ACTIVE', deletedAt: null }
        },
        include: { supplier: true }
    });

    const validLinks = links.filter(l =>
        Boolean(l.purchaseUnit) &&
        l.conversionTargetUnit === stock.baseUnit &&
        Number.isSafeInteger(l.conversionQuantity) &&
        isValidPackConversion(l.purchaseUnit!, stock.baseUnit, new Prisma.Decimal(l.conversionQuantity!), true) &&
        l.price.gt(0) &&
        l.minOrderQuantity > 0 &&
        Number.isSafeInteger(l.leadTimeDays) &&
        l.leadTimeDays >= 0 &&
        l.leadTimeDays <= 365
    );

    const candidates: SupplierCandidateEvaluation[] = [];
    for (const link of validLinks) {
        const demand = await calculateVerifiedReplenishmentDemand(
            tx, 'PRODUCT', stock.itemId, stock.available, stock.threshold, stock.eligibleInboundBase, link.leadTimeDays
        );
        if (demand.netReplenishmentBase.lte(0)) continue;

        const pack = link.conversionQuantity!;
        const rawNeed = demand.netReplenishmentBase.toNumber();
        const orderQuantity = Math.ceil(Math.max(rawNeed, link.minOrderQuantity) / pack) * pack;
        if (!Number.isSafeInteger(orderQuantity) || orderQuantity < 1 || orderQuantity > 2147483647) continue;

        const unitPrice = link.price.toDecimalPlaces(2);
        const subtotal = unitPrice.mul(orderQuantity).toDecimalPlaces(2);
        if (unitPrice.lte(0) || subtotal.gte('10000000000')) continue;

        const shippingFee = computeShippingFee(link.supplier);
        const totalEstimatedCost = shippingFee === null ? null : subtotal.add(shippingFee);
        const orderQuantityBase = new Prisma.Decimal(orderQuantity);
        const packsCount = orderQuantity / pack;

        const evidence = await currentSupplyEvidence(tx, {
            mappingId: link.id,
            itemType: 'PRODUCT',
            itemId: stock.itemId,
            supplierId: link.supplierId,
            mappingUpdatedAt: link.updatedAt
        }, now);
        const quote = evidence.confirmation;
        const supplyConfirmed = Boolean(quote && quote.availablePacks >= packsCount && quote.minimumShelfLifeDays !== null);
        const shelfLifeRisk = Boolean(quote?.minimumShelfLifeDays && demand.dailyRate.gt(0) &&
            orderQuantityBase.gt(demand.dailyRate.mul(quote.minimumShelfLifeDays)));

        const selectionReason = buildSupplierReason(
            link.supplier.name, packsCount, link.purchaseUnit!, orderQuantityBase, stock.baseUnit,
            totalEstimatedCost, link.leadTimeDays, link.isPreferred, supplyConfirmed, quote?.availablePacks ?? null
        );

        candidates.push({
            supplierId: link.supplierId,
            supplierName: link.supplier.name,
            mappingId: link.id,
            mappingUpdatedAt: link.updatedAt,
            purchaseUnit: link.purchaseUnit!,
            conversionQuantity: new Prisma.Decimal(pack),
            leadTimeDays: link.leadTimeDays,
            minOrderQuantity: link.minOrderQuantity,
            orderQuantity,
            orderQuantityBase,
            unitPrice,
            subtotal,
            shippingFeeApplied: shippingFee,
            totalEstimatedCost,
            isPreferred: link.isPreferred,
            supplyConfirmed,
            supplyAvailablePacks: quote?.availablePacks ?? null,
            supplyMinimumShelfLifeDays: quote?.minimumShelfLifeDays ?? null,
            shelfLifeRisk,
            selectionReason
        });
    }

    candidates.sort(compareSupplierCandidates);
    return {
        candidates,
        hasAnyMapping: links.length > 0,
        missingReasonCode: candidates.length > 0 ? null : (links.length > 0 ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING')
    };
}

function computeShippingFee(supplier: { shippingFee: Prisma.Decimal | null }): Prisma.Decimal | null {
    return supplier.shippingFee?.gte(0) ? supplier.shippingFee : null;
}

function compareSupplierCandidates(a: SupplierCandidateEvaluation, b: SupplierCandidateEvaluation): number {
    // 1. Prefer suppliers with verified supply confirmation and no shelf-life risk
    if (a.supplyConfirmed !== b.supplyConfirmed) return a.supplyConfirmed ? -1 : 1;
    if (a.shelfLifeRisk !== b.shelfLifeRisk) return a.shelfLifeRisk ? 1 : -1;
    // 2. Lowest total estimated cost (including MOQ rounding and shipping)
    if (a.totalEstimatedCost === null || b.totalEstimatedCost === null) {
        if (a.totalEstimatedCost !== b.totalEstimatedCost) return a.totalEstimatedCost === null ? 1 : -1;
    } else {
        const costCmp = a.totalEstimatedCost.cmp(b.totalEstimatedCost);
        if (costCmp !== 0) return costCmp;
    }
    // 3. Preferred supplier flag
    if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
    // 4. Shortest lead time
    if (a.leadTimeDays !== b.leadTimeDays) return a.leadTimeDays - b.leadTimeDays;
    // 5. Deterministic tie-breaker
    return a.supplierId.localeCompare(b.supplierId);
}

function buildSupplierReason(
    supplierName: string,
    packs: number,
    purchaseUnit: string,
    baseQty: Prisma.Decimal,
    baseUnit: string,
    totalCost: Prisma.Decimal | null,
    leadTimeDays: number,
    isPreferred: boolean,
    supplyConfirmed: boolean,
    availablePacks: number | null
): string {
    const parts = [
        `NCC ${supplierName}: ${packs} ${purchaseUnit} (${baseQty} ${baseUnit})`,
        totalCost === null ? 'chưa xác nhận phí vận chuyển' :
            `chi phí dự kiến nếu đặt riêng ${totalCost.toFixed(2)} VND`,
        `giao hàng ${leadTimeDays} ngày`
    ];
    if (isPreferred) parts.push('NCC ưu tiên');
    if (supplyConfirmed) parts.push(`đã xác nhận cung ứng (${availablePacks} gói)`);
    else parts.push('chưa có xác nhận cung ứng còn hiệu lực');
    return parts.join(', ') + '.';
}

/**
 * Assesses a single item's replenishment requirement, eligible suppliers,
 * and whether ADMIN verification is required (e.g. missing supplier or no history).
 */
export async function assessItemReplenishment(
    tx: Prisma.TransactionClient,
    itemType: PurchaseItemKind,
    itemId: string,
    options: { allowIncompleteSupplier?: boolean; supplierIdFilter?: string } = {}
): Promise<ItemReplenishmentAssessment> {
    const stock = await readVerifiedStockState(tx, itemType, itemId);

    if (stock.hasActivePr) {
        const demand = await calculateVerifiedReplenishmentDemand(
            tx, itemType, itemId, stock.available, stock.threshold, stock.eligibleInboundBase, 0
        );
        return {
            itemType, itemId, inventoryId: stock.inventoryId, name: stock.name, baseUnit: stock.baseUnit,
            stock, demand, selectedSupplier: null, candidates: [],
            supplierHoldReason: null, missingInfo: [],
            status: 'ACTIVE_PR_EXISTS', reasonCode: 'ACTIVE_REQUEST_EXISTS',
            notes: `Đã có PR đang mở (${stock.activePrIds.join(', ')}); không tạo trùng.`
        };
    }

    if (!stock.valid) {
        const demand = await calculateVerifiedReplenishmentDemand(
            tx, itemType, itemId, stock.available, stock.threshold, stock.eligibleInboundBase, 0
        );
        return {
            itemType, itemId, inventoryId: stock.inventoryId, name: stock.name, baseUnit: stock.baseUnit,
            stock, demand, selectedSupplier: null, candidates: [],
            supplierHoldReason: null, missingInfo: [stock.invalidReason ?? 'STOCK_INVALID'],
            status: 'BLOCKED', reasonCode: 'AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED',
            notes: 'Dữ liệu tồn kho hoặc kiểm kê chưa nhất quán; cần đối chiếu trước khi lập PR.'
        };
    }

    const baseDemand = await calculateVerifiedReplenishmentDemand(
        tx, itemType, itemId, stock.available, stock.threshold, stock.eligibleInboundBase, 0
    );

    // Check threshold trigger: available <= threshold (or net > 0 when below threshold)
    if (stock.available.gt(stock.threshold) || baseDemand.netReplenishmentBase.lte(0)) {
        return {
            itemType, itemId, inventoryId: stock.inventoryId, name: stock.name, baseUnit: stock.baseUnit,
            stock, demand: baseDemand, selectedSupplier: null, candidates: [],
            supplierHoldReason: null, missingInfo: [],
            status: 'NO_SHORTAGE', reasonCode: 'NO_SHORTAGE',
            notes: `Tồn khả dụng ${stock.available} ${stock.baseUnit} và hàng đang về ${stock.eligibleInboundBase} ${stock.baseUnit} đã đáp ứng nhu cầu.`
        };
    }

    const evaluation = await evaluateEligibleSuppliers(tx, stock, options.supplierIdFilter);
    const selected = evaluation.candidates[0] ?? null;

    if (!selected) {
        if (!options.allowIncompleteSupplier) {
            return {
                itemType, itemId, inventoryId: stock.inventoryId, name: stock.name, baseUnit: stock.baseUnit,
                stock, demand: baseDemand, selectedSupplier: null, candidates: [],
                supplierHoldReason: evaluation.missingReasonCode ?? 'NO_ELIGIBLE_SUPPLIER',
                missingInfo: ['SUPPLIER'],
                status: 'BLOCKED',
                reasonCode: evaluation.missingReasonCode ?? 'DRAFT_SUPPLIER_MISSING',
                notes: 'Chưa có nhà cung cấp đủ điều kiện (giá, MOQ, quy cách).'
            };
        }
        const holdReason = evaluation.hasAnyMapping
            ? 'SUPPLIER_TERMS_INCOMPLETE'
            : 'NO_ELIGIBLE_SUPPLIER';
        return {
            itemType, itemId, inventoryId: stock.inventoryId, name: stock.name, baseUnit: stock.baseUnit,
            stock, demand: baseDemand, selectedSupplier: null, candidates: [],
            supplierHoldReason: holdReason,
            missingInfo: evaluation.hasAnyMapping ? ['SUPPLIER_TERMS_INCOMPLETE', 'UNIT_PRICE'] : ['SUPPLIER', 'UNIT_PRICE'],
            status: 'NEEDS_ADMIN_VERIFICATION',
            reasonCode: null,
            notes: `${baseDemand.notes} Chưa có nhà cung cấp đủ điều kiện; lập PR chờ ADMIN bổ sung nhà cung cấp và đơn giá.`
        };
    }

    const selectedDemand = await calculateVerifiedReplenishmentDemand(
        tx, itemType, itemId, stock.available, stock.threshold, stock.eligibleInboundBase, selected.leadTimeDays
    );

    const missingInfo: string[] = [];
    let supplierHoldReason: string | null = null;
    if (selected.shippingFeeApplied === null) missingInfo.push('SHIPPING_FEE');
    if (!selectedDemand.hasHistory) {
        missingInfo.push('CONSUMPTION_HISTORY');
        supplierHoldReason = 'PRELIMINARY_NO_CONSUMPTION_HISTORY';
    }
    if (!selected.supplyConfirmed) {
        missingInfo.push('SUPPLY_CONFIRMATION');
        if (!supplierHoldReason) supplierHoldReason = 'PRELIMINARY_SUPPLY_VERIFICATION_REQUIRED';
    }
    if (selected.shelfLifeRisk) {
        missingInfo.push('SHELF_LIFE_POLICY');
        if (!supplierHoldReason) supplierHoldReason = 'PRELIMINARY_SUPPLY_VERIFICATION_REQUIRED';
    }

    return {
        itemType,
        itemId,
        inventoryId: stock.inventoryId,
        name: stock.name,
        baseUnit: stock.baseUnit,
        stock,
        demand: selectedDemand,
        selectedSupplier: selected,
        candidates: evaluation.candidates,
        supplierHoldReason,
        missingInfo,
        status: missingInfo.length > 0 ? 'NEEDS_ADMIN_VERIFICATION' : 'READY',
        reasonCode: null,
        notes: `${selectedDemand.notes} ${selected.selectionReason}`
    };
}

/**
 * Groups assessed items needing replenishment by compatible supplier.
 * - Items with a selected supplier are grouped by supplierId.
 * - Duplicate references to the same item within a supplier group are consolidated.
 * - Items with NO eligible supplier are NEVER grouped together under a null supplier;
 *   each gets its own individual group requiring ADMIN supplier assignment.
 */
export function groupAssessmentsBySupplier(
    assessments: readonly ItemReplenishmentAssessment[]
): AggregatedPrGroup[] {
    const groups = new Map<string, AggregatedPrGroup>();
    const shippingByGroup = new Map<string, Prisma.Decimal | null>();

    for (const item of assessments) {
        if (item.status !== 'READY' && item.status !== 'NEEDS_ADMIN_VERIFICATION') continue;

        const sup = item.selectedSupplier;
        const groupKey = sup ? `supplier:${sup.supplierId}` : `missing:${item.itemType}:${item.itemId}`;
        const qty = sup
            ? sup.orderQuantity
            : Math.max(1, item.demand.netReplenishmentBase.ceil().toNumber());

        if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 2147483647)
            throw new HttpError(409, 'Số lượng nhập vượt giới hạn.', 'DRAFT_AMOUNT_INVALID');
        if (sup) {
            const fee = shippingByGroup.get(groupKey);
            if (fee === undefined) shippingByGroup.set(groupKey, sup.shippingFeeApplied);
            else if (fee !== null && (sup.shippingFeeApplied === null || !fee.eq(sup.shippingFeeApplied))) {
                shippingByGroup.set(groupKey, null);
            }
        }
        let group = groups.get(groupKey);
        if (!group) {
            group = {
                groupKey,
                supplierId: sup?.supplierId ?? null,
                supplierName: sup?.supplierName ?? null,
                supplierHoldReason: item.supplierHoldReason,
                missingInfo: [...item.missingInfo],
                totalAmount: new Prisma.Decimal(0),
                notes: '',
                items: []
            };
            groups.set(groupKey, group);
        } else {
            if (item.supplierHoldReason && !group.supplierHoldReason) {
                group.supplierHoldReason = item.supplierHoldReason;
            }
            for (const info of item.missingInfo) {
                if (!group.missingInfo.includes(info)) group.missingInfo.push(info);
            }
        }

        const existingLine = group.items.find(
            line => line.itemType === item.itemType && line.itemId === item.itemId
        );
        if (existingLine) {
            // Consolidate duplicate item lines within the same supplier group
            const sameTerms =
                (existingLine.unitPrice === null && !sup) ||
                (existingLine.unitPrice !== null && sup && existingLine.unitPrice.eq(sup.unitPrice) &&
                    existingLine.purchaseUnit === sup.purchaseUnit);
            if (sameTerms) {
                existingLine.quantity += qty;
                if (existingLine.unitPrice) {
                    group.totalAmount = group.totalAmount.add(existingLine.unitPrice.mul(qty));
                }
                continue;
            }
        }

        const unitPrice = sup ? sup.unitPrice : null;
        if (unitPrice) {
            group.totalAmount = group.totalAmount.add(unitPrice.mul(qty));
        }

        group.items.push({
            itemType: item.itemType,
            itemId: item.itemId,
            ingredientId: item.itemType === 'INGREDIENT' ? item.itemId : undefined,
            inventoryId: item.inventoryId,
            productId: item.itemType === 'PRODUCT' ? item.itemId : undefined,
            name: item.name,
            quantity: qty,
            unitPrice,
            purchaseUnit: sup?.purchaseUnit ?? null,
            conversionQuantity: sup?.conversionQuantity ?? null,
            baseUnit: item.baseUnit,
            netDemandBase: item.demand.netReplenishmentBase,
            selectionReason: sup?.selectionReason ?? 'Chưa có nhà cung cấp đủ điều kiện; cần ADMIN bổ sung.',
            notes: item.notes
        });
    }

    for (const group of groups.values()) {
        if (group.totalAmount.gt(MAX_PR_TOTAL)) {
            throw new HttpError(409, 'Tổng giá trị PR vượt giới hạn cho phép.', 'DRAFT_AMOUNT_INVALID');
        }
        const header = group.supplierId
            ? `Đề xuất nhập hàng (${group.items.length} mặt hàng) từ NCC ${group.supplierName}.`
            : `[CẦN ADMIN XÁC MINH NCC] Đề xuất nhập hàng cho ${group.items[0]?.name ?? 'mặt hàng'}.`;
        // PR total stays merchandise-only. Quote one shipment for the whole order.
        const fee = shippingByGroup.get(group.groupKey);
        const costNote = fee == null ? '' :
            ' Phí vận chuyển dự kiến ' + fee.toFixed(0) + ' đ. Tổng dự kiến cả đơn ' +
            group.totalAmount.add(fee).toFixed(2) + ' đ.';
        const verificationNote = group.missingInfo.length > 0
            ? ` Thiếu thông tin cần ADMIN xác minh: ${group.missingInfo.join(', ')}.`
            : '';
        group.notes = `${header}${costNote}${verificationNote}\n` +
            group.items.map(i => `- ${i.name}: ${i.notes}`).join('\n');
    }

    return [...groups.values()];
}

/**
 * Authoritative unified PR creation entrypoint:
 * - Locks all requested items in deterministic order inside a short transaction.
 * - Revalidates stock, incoming POs, and active PRs at item-demand level.
 * - Evaluates suppliers, groups compatible items by supplier, and creates
 *   one PENDING PurchaseRequest per supplier group.
 * - Supports idempotent replay via demandSourceKey.
 */
export async function createUnifiedPurchaseRequests(input: {
    actorId: string | null;
    items: PurchaseItemRef[];
    demandSourceKey?: string;
    allowIncompleteSupplier?: boolean;
    scanSessionId?: string;
    graphId?: string;
    requireMissingSupplier?: boolean;
    requireVerifiedOrigin?: boolean;
    expectedPlans?: Array<PurchaseItemRef & { planHash: string }>;
    verify?: (tx: Prisma.TransactionClient) => Promise<VerifiedPurchaseItemOrigin[] | void>;
    lineage?: Array<PurchaseItemRef & { graphId: string; auditId: string; actionGraphId: string | null; scanSessionId?: string | null }>;
}): Promise<UnifiedPrCreationOutcome> {
    if (!input.items.length) {
        throw new HttpError(400, 'Danh sách mặt hàng không được rỗng.');
    }

    return prisma.$transaction(async tx => {
        const created: UnifiedPrCreationOutcome['created'] = [];
        const unique = new Map(input.items.map(item => [item.itemType + ':' + item.itemId, item]));
        if (input.demandSourceKey) {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'unified-pr:' + input.demandSourceKey}))::text`;
            const existingByPrefix = await tx.purchaseRequest.findMany({
                where: { demandSourceKey: { startsWith: input.demandSourceKey + ':' }, requestedBy: input.actorId },
                include: { supplier: true, items: true },
                orderBy: { createdAt: 'asc' }
            });
            if (existingByPrefix.length > 0) {
                for (const pr of existingByPrefix) {
                    if (pr.demandSourceKey?.slice(0,-17) !== input.demandSourceKey) continue;
                    const lines = pr.items.filter(line => unique.has(line.ingredientId ?
                        'INGREDIENT:' + line.ingredientId : 'PRODUCT:' + line.productId));
                    if (!lines.length) continue;
                    for (const line of lines) unique.delete(line.ingredientId ?
                        'INGREDIENT:' + line.ingredientId : 'PRODUCT:' + line.productId);
                    created.push({
                        purchaseRequestId: pr.id,
                        requestNumber: pr.requestNumber,
                        status: pr.status,
                        supplierId: pr.supplierId,
                        supplierName: pr.supplier?.name ?? null,
                        supplierHoldReason: pr.supplierHoldReason,
                        totalAmount: pr.totalAmount.toString(),
                        itemCount: pr.items.length,
                        items: lines.map(line => ({
                            itemType: (line.ingredientId ? 'INGREDIENT' : 'PRODUCT') as PurchaseItemKind,
                            itemId: (line.ingredientId ?? line.productId)!,
                            quantity: line.quantity,
                            unitPrice: line.unitPrice ? line.unitPrice.toFixed(2) : null
                        })),
                        replayed: true
                    });
                }
            }
        }

        if (!unique.size) return { created, skipped: [] };
        const uniqueRefs = [...unique.values()];
        const verifiedOrigins = await input.verify?.(tx);
        const originByItemKey = new Map<string, VerifiedPurchaseItemOrigin>();
        if (Array.isArray(verifiedOrigins)) {
            for (const origin of verifiedOrigins) {
                const key = origin.itemType + ':' + origin.itemId;
                if (!unique.has(key) || originByItemKey.has(key) ||
                    !origin.auditId?.trim() || !/^[a-f0-9]{64}$/.test(origin.graphId) ||
                    (origin.actionGraphId !== null && !/^[a-f0-9]{64}$/.test(origin.actionGraphId))) {
                    throw new HttpError(403, 'Nguồn phân tích không hợp lệ hoặc không khớp mặt hàng.', 'GRAPH_EVIDENCE_UNVERIFIED');
                }
                originByItemKey.set(key, origin);
            }
        }
        const requireOrigin = Boolean(input.requireVerifiedOrigin || input.verify);
        if (requireOrigin && uniqueRefs.some(ref => !originByItemKey.has(ref.itemType + ':' + ref.itemId))) {
            throw new HttpError(403, 'Thiếu nguồn nhật ký phân tích đã xác minh cho mặt hàng.', 'GRAPH_EVIDENCE_UNVERIFIED');
        }
        if (originByItemKey.size > 0) {
            const auditIds = [...new Set([...originByItemKey.values()].map(o => o.auditId))];
            const logs = await tx.agentLog.findMany({
                where: {
                    id: { in: auditIds },
                    reference_type: 'AgentGraphReadOnly',
                    result: 'SUCCESS',
                    fallback_used: false
                },
                select: { id: true, action: true, reference_id: true }
            });
            const logById = new Map(logs.map(l => [l.id, l]));
            for (const origin of originByItemKey.values()) {
                const log = logById.get(origin.auditId);
                const expectedAction = origin.itemType === 'PRODUCT'
                    ? 'AGENT_LANGGRAPH_PRODUCT_READONLY'
                    : 'AGENT_LANGGRAPH_READONLY';
                if (!log || log.action !== expectedAction || log.reference_id !== origin.graphId) {
                    throw new HttpError(403, 'Nhật ký phân tích nguồn không hợp lệ.', 'GRAPH_EVIDENCE_UNVERIFIED');
                }
            }
        }
        await lockPurchaseItemsInOrder(tx, uniqueRefs);
        const assessments: ItemReplenishmentAssessment[] = [];
        const skipped: UnifiedPrCreationOutcome['skipped'] = [];

        for (const ref of uniqueRefs) {
            const assessed = await assessItemReplenishment(tx, ref.itemType, ref.itemId, {
                allowIncompleteSupplier: input.allowIncompleteSupplier ?? true
            });
            if (input.requireMissingSupplier && assessed.selectedSupplier)
                throw new HttpError(409, 'Điều kiện cung cấp đã thay đổi.', 'DRAFT_SOURCE_CHANGED');
            const expected = input.expectedPlans?.find(p => p.itemType === ref.itemType && p.itemId === ref.itemId);
            if (expected && (!assessed.selectedSupplier ||
                candidateTerms(ref.itemType, ref.itemId, assessed.selectedSupplier).planHash !== expected.planHash))
                throw new HttpError(409, 'Nhu cầu hoặc điều kiện cung cấp đã thay đổi.', 'DRAFT_SOURCE_CHANGED');
            if (assessed.status === 'ACTIVE_PR_EXISTS' || assessed.status === 'NO_SHORTAGE' || assessed.status === 'BLOCKED') {
                skipped.push({
                    itemType: ref.itemType,
                    itemId: ref.itemId,
                    status: assessed.status,
                    reasonCode: assessed.reasonCode ?? 'BLOCKED',
                    ...(assessed.stock.activePrIds.length ? { activePrIds: assessed.stock.activePrIds } : {})
                });
            } else {
                assessments.push(assessed);
            }
        }

        const groups = groupAssessmentsBySupplier(assessments);

        for (const group of groups) {
            const groupSourceKey = input.demandSourceKey
                ? `${input.demandSourceKey}:${sha([group.groupKey, group.items.map(i => i.itemType + ':' + i.itemId).sort()]).slice(0, 16)}`
                : null;

            const demandHash = sha({
                supplierId: group.supplierId,
                supplierHoldReason: group.supplierHoldReason,
                items: group.items.map(i => ({
                    itemType: i.itemType,
                    itemId: i.itemId,
                    quantity: i.quantity,
                    unitPrice: i.unitPrice?.toFixed(2) ?? null
                }))
            });

            const groupOrigins = group.items
                .map(line => originByItemKey.get(line.itemType + ':' + line.itemId))
                .filter((entry): entry is VerifiedPurchaseItemOrigin => Boolean(entry));

            const pr = await tx.purchaseRequest.create({
                data: {
                    requestNumber: (group.supplierId ? 'AI-' : 'AI-HOLD-') + randomUUID(),
                    status: 'PENDING',
                    supplierId: group.supplierId,
                    supplierHoldReason: group.supplierHoldReason,
                    demandSourceKey: groupSourceKey,
                    demandHash,
                    notes: group.notes.slice(0, 4000),
                    aiGenerated: input.actorId === null,
                    requestedBy: input.actorId,
                    totalAmount: group.totalAmount.toDecimalPlaces(2),
                    items: {
                        create: group.items.map(item => {
                            const origin = originByItemKey.get(item.itemType + ':' + item.itemId);
                            return {
                                ...(item.ingredientId
                                    ? { ingredient: { connect: { id: item.ingredientId } } }
                                    : {
                                          inventory: { connect: { id: item.inventoryId! } },
                                          product: { connect: { id: item.productId! } }
                                      }),
                                ...(origin ? {
                                    sourceAudit: { connect: { id: origin.auditId } },
                                    actionGraphId: origin.actionGraphId ?? null
                                } : {}),
                                quantity: item.quantity,
                                unitPrice: item.unitPrice,
                                aggregationUnit: item.purchaseUnit,
                                aggregationConversionToBase: item.conversionQuantity,
                                notes: item.notes.slice(0, 1000)
                            };
                        })
                    }
                },
                include: { supplier: true, items: true }
            });

            await tx.agentLog.create({
                data: {
                    action: 'AGENT_PENDING_PR_CREATED',
                    result: 'SUCCESS',
                    fallback_used: Boolean(group.supplierHoldReason),
                    createdBy: input.actorId,
                    reference_type: 'PurchaseRequest',
                    reference_id: pr.id,
                    input: JSON.stringify({
                        graphId: input.graphId ?? (groupOrigins.length === 1 ? groupOrigins[0]!.graphId : null),
                        lineage: groupOrigins.length
                            ? groupOrigins
                            : input.lineage?.filter(entry => group.items.some(line =>
                                line.itemType === entry.itemType && line.itemId === entry.itemId)),
                        scanSessionId: input.scanSessionId ?? groupOrigins[0]?.scanSessionId ?? null,
                        supplierId: group.supplierId,
                        itemCount: group.items.length,
                        items: group.items.map(i => ({ itemType: i.itemType, itemId: i.itemId, quantity: i.quantity }))
                    }),
                    output: JSON.stringify({
                        purchaseRequestId: pr.id,
                        requestNumber: pr.requestNumber,
                        status: pr.status,
                        supplierId: pr.supplierId,
                        supplierHoldReason: pr.supplierHoldReason,
                        missingInfo: group.missingInfo,
                        itemCount: pr.items.length
                    }),
                    reasoning: group.notes.slice(0, 1000)
                }
            });

            created.push({
                purchaseRequestId: pr.id,
                requestNumber: pr.requestNumber,
                status: pr.status,
                supplierId: pr.supplierId,
                supplierName: pr.supplier?.name ?? null,
                supplierHoldReason: pr.supplierHoldReason,
                totalAmount: pr.totalAmount.toFixed(2),
                itemCount: pr.items.length,
                items: pr.items.map(line => ({
                    itemType: (line.ingredientId ? 'INGREDIENT' : 'PRODUCT') as PurchaseItemKind,
                    itemId: (line.ingredientId ?? line.productId)!,
                    quantity: line.quantity,
                    unitPrice: line.unitPrice ? line.unitPrice.toFixed(2) : null
                })),
                replayed: false
            });
        }

        return { created, skipped };
    }, { timeout: 20000 });
}

/**
 * Read-only multi-item replenishment & supplier aggregation preview.
 * Uses the same deterministic locks, demand formula, and supplier ranking
 * as createUnifiedPurchaseRequests without writing any PRs.
 */
export async function planUnifiedPurchaseRequests(input: {
    items: PurchaseItemRef[];
    allowIncompleteSupplier?: boolean;
}) {
    if (!input.items.length) {
        throw new HttpError(400, 'Danh sách mặt hàng không được rỗng.');
    }

    return prisma.$transaction(async tx => {
        await lockPurchaseItemsInOrder(tx, input.items);
        const uniqueRefs = [...new Map(input.items.map(i => [`${i.itemType}:${i.itemId}`, i])).values()];
        const assessments: ItemReplenishmentAssessment[] = [];
        for (const ref of uniqueRefs) {
            assessments.push(await assessItemReplenishment(tx, ref.itemType, ref.itemId, {
                allowIncompleteSupplier: input.allowIncompleteSupplier ?? true
            }));
        }
        const groups = groupAssessmentsBySupplier(assessments);
        return {
            capturedAt: new Date().toISOString(),
            assessments: assessments.map(a => ({
                itemType: a.itemType,
                itemId: a.itemId,
                name: a.name,
                baseUnit: a.baseUnit,
                status: a.status,
                reasonCode: a.reasonCode,
                availableStock: a.stock.available.toString(),
                minThreshold: a.stock.threshold.toString(),
                eligibleInboundBase: a.stock.eligibleInboundBase.toString(),
                netReplenishmentBase: a.demand.netReplenishmentBase.toString(),
                dailyRate: a.demand.dailyRate.toString(),
                hasHistory: a.demand.hasHistory,
                selectedSupplierId: a.selectedSupplier?.supplierId ?? null,
                selectedSupplierName: a.selectedSupplier?.supplierName ?? null,
                supplierHoldReason: a.supplierHoldReason,
                missingInfo: a.missingInfo
            })),
            groups: groups.map(g => ({
                groupKey: g.groupKey,
                supplierId: g.supplierId,
                supplierName: g.supplierName,
                supplierHoldReason: g.supplierHoldReason,
                missingInfo: g.missingInfo,
                totalAmount: g.totalAmount.toFixed(2),
                itemCount: g.items.length,
                items: g.items.map(i => ({
                    itemType: i.itemType,
                    itemId: i.itemId,
                    name: i.name,
                    quantity: i.quantity,
                    unitPrice: i.unitPrice?.toFixed(2) ?? null,
                    purchaseUnit: i.purchaseUnit,
                    baseUnit: i.baseUnit,
                    selectionReason: i.selectionReason
                }))
            }))
        };
    }, { timeout: 15000 });
}
