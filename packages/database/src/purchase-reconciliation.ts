import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { packagedStockBalance } from './inventory-alert';

export type PurchaseReconciliationDecision =
    | 'CANCEL'
    | 'DECREASE'
    | 'KEEP'
    | 'INCREASE'
    | 'REVIEW';

export type PurchaseReconciliationDataCompleteness =
    | 'COMPLETE'
    | 'PRELIMINARY_NO_SALES_HISTORY'
    | 'PRELIMINARY_NO_SUPPLIER'
    | 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER'
    | 'INCOMPLETE';

export type StoredPurchaseReconciliationProposal = {
    proposalId: string;
    itemType: 'INGREDIENT' | 'PRODUCT';
    itemId: string;
    purchaseRequestId: string;
    purchaseRequestNumber?: string | null;
    purchaseRequestStatus: 'PENDING' | 'APPROVED' | 'SENT';
    availableStock: string;
    minThreshold: string;
    recalculatedDemandBase: string | null;
    currentPrQuantityBase: string | null;
    recommendedQuantityBase: string | null;
    baseUnit: string | null;
    inboundQuantityBase: string | null;
    inboundEvidence: 'NONE' | 'CONFIRMATION_PRESENT' | 'UNCONFIRMED';
    decision: PurchaseReconciliationDecision;
    canCancelEntirePr: boolean;
    multiItemPr: boolean;
    reason: string;
    dataCompleteness: PurchaseReconciliationDataCompleteness;
    evaluatedAt: string;
    graphId: string | null;
    batchId: string | null;
    scanSessionId: string | null;
    stateVersion: string;
};

export type VerifiedPurchaseReconciliationProposal = StoredPurchaseReconciliationProposal & {
    isStale: boolean;
    staleReason?: string;
};

export const PR_RECONCILIATION_PREFIX = 'agent.pr-reconciliation.v1.';
export const purchaseReconciliationKey = (purchaseRequestId: string) =>
    PR_RECONCILIATION_PREFIX + purchaseRequestId;

const sha256 = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');

const ACTIVE_PR_STATUSES = new Set(['PENDING', 'APPROVED', 'SENT']);
const INACTIVE_PO_STATUSES = new Set(['REJECTED', 'CANCELLED', 'COMPLETED']);

type DbReader = Pick<
    Prisma.TransactionClient,
    'systemSetting' | 'purchaseRequest' | 'inventory' | 'ingredient'
>;

type ProductStateInput = {
    quantity: number;
    reservedStock: number;
    minThreshold: number;
    batches: readonly { id: string; quantity: number; expirationDate: Date }[];
};

type IngredientStateInput = {
    rowVersion: number;
    quantity: Prisma.Decimal;
    reserved: Prisma.Decimal;
    minThreshold: Prisma.Decimal;
    batches: readonly { id: string; quantityRemaining: Prisma.Decimal; qualityStatus: string; expirationDate: Date | null }[];
};

type PrStateInput = {
    id: string;
    status: string;
    supplierId: string | null;
    updatedAt: Date;
    items: readonly {
        id: string;
        ingredientId: string | null;
        productId: string | null;
        inventoryId: string | null;
        quantity: number;
        quantityReceived: number;
        purchaseOrderItems: readonly {
            quantityOrdered: number;
            quantityReceived: number;
            purchaseOrder: {
                id: string;
                status: string;
                updatedAt: Date;
            };
        }[];
    }[];
};

function buildItemSnapshot(
    itemType: 'INGREDIENT' | 'PRODUCT',
    productState: ProductStateInput | null,
    ingredientState: IngredientStateInput | null,
    now: Date
) {
    if (itemType === 'PRODUCT') {
        if (!productState) return null;
        const balance = packagedStockBalance(productState, now);
        return {
            itemType: 'PRODUCT',
            quantity: productState.quantity,
            reservedStock: productState.reservedStock,
            minThreshold: productState.minThreshold,
            available: balance.available,
            eligible: balance.eligible,
            valid: balance.valid,
            batches: [...productState.batches]
                .filter(b => b.quantity !== 0)
                .sort((a, b) => a.id.localeCompare(b.id))
                .map(b => [b.id, b.quantity, b.expirationDate.toISOString()])
        };
    }
    if (!ingredientState) return null;
    const zero = new Prisma.Decimal(0);
    const physical = ingredientState.batches.reduce((n, b) => n.plus(b.quantityRemaining), zero);
    const usable = ingredientState.batches
        .filter(b => b.qualityStatus === 'AVAILABLE' && (!b.expirationDate || b.expirationDate > now))
        .reduce((n, b) => n.plus(b.quantityRemaining), zero);
    const available = usable.minus(ingredientState.reserved);
    const valid = physical.eq(ingredientState.quantity) &&
        ingredientState.reserved.gte(0) &&
        available.gte(0) &&
        !ingredientState.batches.some(b => b.quantityRemaining.lt(0));
    return {
        itemType: 'INGREDIENT',
        rowVersion: ingredientState.rowVersion,
        quantity: ingredientState.quantity.toString(),
        reserved: ingredientState.reserved.toString(),
        minThreshold: ingredientState.minThreshold.toString(),
        available: available.toString(),
        valid
    };
}

function buildPrSnapshot(pr: PrStateInput) {
    const items = [...pr.items]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(item => ({
            id: item.id,
            ingredientId: item.ingredientId,
            productId: item.productId,
            inventoryId: item.inventoryId,
            quantity: item.quantity,
            quantityReceived: item.quantityReceived,
            activeOrders: item.purchaseOrderItems
                .filter(po => !INACTIVE_PO_STATUSES.has(po.purchaseOrder.status))
                .sort((a, b) => a.purchaseOrder.id.localeCompare(b.purchaseOrder.id))
                .map(po => [
                    po.purchaseOrder.id,
                    po.purchaseOrder.status,
                    po.purchaseOrder.updatedAt.toISOString(),
                    po.quantityOrdered,
                    po.quantityReceived
                ])
        }));
    return {
        id: pr.id,
        status: pr.status,
        supplierId: pr.supplierId,
        updatedAt: pr.updatedAt.toISOString(),
        items
    };
}

export function computeReconciliationStateVersion(
    itemType: 'INGREDIENT' | 'PRODUCT',
    itemId: string,
    productState: ProductStateInput | null,
    ingredientState: IngredientStateInput | null,
    prState: PrStateInput,
    now = new Date()
): string | null {
    const itemSnapshot = buildItemSnapshot(itemType, productState, ingredientState, now);
    if (!itemSnapshot) return null;
    return sha256({
        v: 1,
        itemType,
        itemId,
        item: itemSnapshot,
        pr: buildPrSnapshot(prState)
    });
}

export async function computeLiveReconciliationStateVersion(
    db: DbReader,
    purchaseRequestId: string,
    itemType: 'INGREDIENT' | 'PRODUCT',
    itemId: string,
    now = new Date()
): Promise<{ stateVersion: string | null; prStatus: string | null; hasActivePo: boolean }> {
    const pr = await db.purchaseRequest.findUnique({
        where: { id: purchaseRequestId },
        select: {
            id: true,
            status: true,
            supplierId: true,
            updatedAt: true,
            items: {
                select: {
                    id: true,
                    ingredientId: true,
                    productId: true,
                    inventoryId: true,
                    quantity: true,
                    quantityReceived: true,
                    purchaseOrderItems: {
                        select: {
                            quantityOrdered: true,
                            quantityReceived: true,
                            purchaseOrder: {
                                select: { id: true, status: true, updatedAt: true }
                            }
                        }
                    }
                }
            }
        }
    });
    if (!pr) return { stateVersion: null, prStatus: null, hasActivePo: false };
    const hasActivePo = pr.items.some(item =>
        item.purchaseOrderItems.some(po => !INACTIVE_PO_STATUSES.has(po.purchaseOrder.status))
    );
    if (itemType === 'PRODUCT') {
        const inv = await db.inventory.findUnique({
            where: { productId: itemId },
            select: {
                quantity: true,
                reservedStock: true,
                minThreshold: true,
                batches: { select: { id: true, quantity: true, expirationDate: true } }
            }
        });
        return {
            stateVersion: computeReconciliationStateVersion('PRODUCT', itemId, inv, null, pr, now),
            prStatus: pr.status,
            hasActivePo
        };
    }
    const ing = await db.ingredient.findUnique({
        where: { id: itemId },
        select: {
            rowVersion: true,
            quantity: true,
            reserved: true,
            minThreshold: true,
            batches: { select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true } }
        }
    });
    return {
        stateVersion: computeReconciliationStateVersion('INGREDIENT', itemId, null, ing, pr, now),
        prStatus: pr.status,
        hasActivePo
    };
}

const isValidStoredProposal = (raw: unknown): raw is StoredPurchaseReconciliationProposal => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    const obj = raw as Record<string, unknown>;
    return typeof obj.proposalId === 'string' &&
        (obj.itemType === 'INGREDIENT' || obj.itemType === 'PRODUCT') &&
        typeof obj.itemId === 'string' &&
        typeof obj.purchaseRequestId === 'string' &&
        typeof obj.decision === 'string' &&
        ['CANCEL', 'DECREASE', 'KEEP', 'INCREASE', 'REVIEW'].includes(obj.decision) &&
        typeof obj.stateVersion === 'string' &&
        typeof obj.evaluatedAt === 'string' &&
        typeof obj.reason === 'string';
};

export async function savePurchaseReconciliationProposal(
    db: Pick<PrismaClient, 'systemSetting'>,
    proposal: StoredPurchaseReconciliationProposal
): Promise<{ saved: true; deduplicated: boolean }> {
    const key = purchaseReconciliationKey(proposal.purchaseRequestId);
    const existing = await db.systemSetting.findUnique({ where: { key } });
    if (existing) {
        try {
            const parsed = JSON.parse(existing.value);
            if (isValidStoredProposal(parsed) &&
                parsed.stateVersion === proposal.stateVersion &&
                parsed.decision === proposal.decision &&
                parsed.recommendedQuantityBase === proposal.recommendedQuantityBase &&
                parsed.itemType === proposal.itemType &&
                parsed.itemId === proposal.itemId) {
                return { saved: true, deduplicated: true };
            }
        } catch {
            // Overwrite malformed setting
        }
    }
    await db.systemSetting.upsert({
        where: { key },
        create: { key, value: JSON.stringify(proposal) },
        update: { value: JSON.stringify(proposal) }
    });
    return { saved: true, deduplicated: false };
}

export async function clearPurchaseReconciliationProposal(
    db: Pick<Prisma.TransactionClient, 'systemSetting'>,
    purchaseRequestId: string
): Promise<void> {
    await db.systemSetting.deleteMany({
        where: { key: purchaseReconciliationKey(purchaseRequestId) }
    });
}

export async function loadVerifiedReconciliationProposals(
    db: DbReader,
    purchaseRequestIds: readonly string[],
    now = new Date()
): Promise<Map<string, VerifiedPurchaseReconciliationProposal>> {
    const uniqueIds = [...new Set(purchaseRequestIds.filter(Boolean))];
    const result = new Map<string, VerifiedPurchaseReconciliationProposal>();
    if (!uniqueIds.length) return result;

    const settings = await db.systemSetting.findMany({
        where: { key: { in: uniqueIds.map(purchaseReconciliationKey) } }
    });
    if (!settings.length) return result;

    const parsedProposals: StoredPurchaseReconciliationProposal[] = [];
    for (const row of settings) {
        try {
            const parsed = JSON.parse(row.value);
            if (isValidStoredProposal(parsed)) {
                parsedProposals.push(parsed);
            }
        } catch {
            // Skip malformed
        }
    }
    if (!parsedProposals.length) return result;

    const prIds = [...new Set(parsedProposals.map(p => p.purchaseRequestId))];
    const productIds = [...new Set(parsedProposals.filter(p => p.itemType === 'PRODUCT').map(p => p.itemId))];
    const ingredientIds = [...new Set(parsedProposals.filter(p => p.itemType === 'INGREDIENT').map(p => p.itemId))];

    const [prs, inventories, ingredients] = await Promise.all([
        db.purchaseRequest.findMany({
            where: { id: { in: prIds } },
            select: {
                id: true,
                status: true,
                supplierId: true,
                updatedAt: true,
                items: {
                    select: {
                        id: true,
                        ingredientId: true,
                        productId: true,
                        inventoryId: true,
                        quantity: true,
                        quantityReceived: true,
                        purchaseOrderItems: {
                            select: {
                                quantityOrdered: true,
                                quantityReceived: true,
                                purchaseOrder: {
                                    select: { id: true, status: true, updatedAt: true }
                                }
                            }
                        }
                    }
                }
            }
        }),
        productIds.length ? db.inventory.findMany({
            where: { productId: { in: productIds } },
            select: {
                productId: true,
                quantity: true,
                reservedStock: true,
                minThreshold: true,
                batches: { select: { id: true, quantity: true, expirationDate: true } }
            }
        }) : Promise.resolve([]),
        ingredientIds.length ? db.ingredient.findMany({
            where: { id: { in: ingredientIds } },
            select: {
                id: true,
                rowVersion: true,
                quantity: true,
                reserved: true,
                minThreshold: true,
                batches: { select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true } }
            }
        }) : Promise.resolve([])
    ]);

    const prMap = new Map(prs.map(pr => [pr.id, pr]));
    const invMap = new Map(inventories.map(inv => [inv.productId, inv]));
    const ingMap = new Map(ingredients.map(ing => [ing.id, ing]));

    for (const proposal of parsedProposals) {
        const pr = prMap.get(proposal.purchaseRequestId);
        if (!pr || !ACTIVE_PR_STATUSES.has(pr.status)) {
            continue;
        }
        const liveVersion = computeReconciliationStateVersion(
            proposal.itemType,
            proposal.itemId,
            proposal.itemType === 'PRODUCT' ? (invMap.get(proposal.itemId) ?? null) : null,
            proposal.itemType === 'INGREDIENT' ? (ingMap.get(proposal.itemId) ?? null) : null,
            pr,
            now
        );
        const hasActivePo = pr.items.some(item =>
            item.purchaseOrderItems.some(po => !INACTIVE_PO_STATUSES.has(po.purchaseOrder.status))
        );
        let isStale = false;
        let staleReason: string | undefined;
        if (!liveVersion || liveVersion !== proposal.stateVersion) {
            isStale = true;
            staleReason = 'STATE_CHANGED';
        } else if (proposal.decision === 'CANCEL' && (pr.status !== 'PENDING' || hasActivePo)) {
            isStale = true;
            staleReason = hasActivePo ? 'ACTIVE_PO_EXISTS' : 'PR_STATUS_CHANGED';
        }
        result.set(proposal.purchaseRequestId, {
            ...proposal,
            isStale,
            ...(staleReason ? { staleReason } : {})
        });
    }

    return result;
}

export async function loadActiveInventoryAlertStatuses(
    db: Pick<Prisma.TransactionClient, 'systemSetting'>,
    itemType: 'INGREDIENT' | 'PRODUCT',
    itemIds: readonly string[]
): Promise<Map<string, 'PENDING' | 'RUNNING' | 'DONE'>> {
    const uniqueIds = [...new Set(itemIds.filter(Boolean))];
    const result = new Map<string, 'PENDING' | 'RUNNING' | 'DONE'>();
    if (!uniqueIds.length) return result;
    const prefix = `agent.inventory-alert.v1.${itemType}.`;
    const keys = uniqueIds.map(id => prefix + id);
    const rows = await db.systemSetting.findMany({
        where: { key: { in: keys } }
    });
    const nowMs = Date.now();
    for (const row of rows) {
        const itemId = row.key.slice(prefix.length);
        try {
            const parsed = JSON.parse(row.value) as { status?: string; attemptedAt?: number };
            if (parsed.status === 'PENDING' || parsed.status === 'DONE') {
                result.set(itemId, parsed.status);
            } else if (parsed.status === 'RUNNING') {
                // Treat stale running > 5 min as not actively analyzing
                if (!parsed.attemptedAt || nowMs - parsed.attemptedAt < 300000) {
                    result.set(itemId, 'RUNNING');
                }
            }
        } catch {
            // Ignore malformed
        }
    }
    return result;
}
