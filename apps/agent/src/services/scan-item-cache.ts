import { prisma } from '@cafe-project/database';
import type { ScanItemKind } from '@cafe-project/types';
import { getScanConfig } from '../config/scan-config';
import { computeItemFingerprint } from './item-fingerprint';
import type { PurchaseScanItem } from './purchase-scan-session';
import type { ProcurementReadSource } from '../workflows/orchestration/optimized-purchase-batch';

type CachedItemAnalysis = {
    fingerprint: string;
    policyVersion: string;
    savedAt: number;
    status: 'SUCCEEDED';
    item: PurchaseScanItem;
    read?: ProcurementReadSource;
};

const cacheKey = (kind: ScanItemKind, itemId: string) => `agent.scan.cache.${kind}.${itemId}`;

export async function buildCurrentItemFingerprint(kind: ScanItemKind, itemId: string): Promise<string | null> {
    const cfg = getScanConfig();
    const now = new Date();
    const asOfDate = now.toISOString().slice(0, 10);

    if (kind === 'INGREDIENT') {
        const ing = await prisma.ingredient.findUnique({
            where: { id: itemId },
            include: {
                batches: {
                    where: { quantityRemaining: { gt: 0 } },
                    select: { expirationDate: true, qualityStatus: true },
                    orderBy: { expirationDate: 'asc' }
                },
                supplierLinks: {
                    where: { supplier: { status: 'ACTIVE', deletedAt: null } },
                    include: { supplier: { select: { updatedAt: true } } },
                    orderBy: { supplierId: 'asc' }
                }
            }
        });
        if (!ing) return null;

        const [openPrs, openPos, evidences] = await Promise.all([
            prisma.purchaseRequestItem.findMany({
                where: { ingredientId: itemId, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
                select: { requestId: true }
            }),
            prisma.purchaseOrderItem.findMany({
                where: { ingredientId: itemId, purchaseOrder: { status: { notIn: ['CANCELLED', 'REJECTED', 'COMPLETED'] } } },
                select: { purchaseOrderId: true }
            }),
            prisma.supplierSupplyEvidence.findMany({
                where: { itemType: 'INGREDIENT', itemId, kind: 'CONFIRMATION' },
                select: { supplierId: true, validUntil: true }
            })
        ]);

        const nearestExpiry = ing.batches.find(b => b.qualityStatus === 'AVAILABLE' && b.expirationDate && b.expirationDate > now)?.expirationDate;
        const validQuoteSuppliers = new Set(evidences.filter(e => e.validUntil && e.validUntil > now).map(e => e.supplierId));

        return computeItemFingerprint({
            policyVersion: cfg.analysisPolicyVersion,
            itemType: 'INGREDIENT',
            itemId,
            physical: ing.quantity.toString(),
            reserved: ing.reserved.toString(),
            available: ing.quantity.minus(ing.reserved).toString(),
            threshold: ing.minThreshold.toString(),
            rowVersion: ing.rowVersion,
            movementCursor: ing.movementCursor.toString(),
            nearestExpiryDate: nearestExpiry ? nearestExpiry.toISOString().slice(0, 10) : null,
            asOfDate,
            openPrIds: openPrs.map(p => p.requestId),
            openPoIds: openPos.map(p => p.purchaseOrderId),
            suppliers: ing.supplierLinks.map(l => ({
                supplierId: l.supplierId,
                updatedAt: l.updatedAt.toISOString() + '|' + l.supplier.updatedAt.toISOString(),
                price: l.pricePerBaseUnit.toString(),
                moq: l.minOrderQuantity,
                conversion: l.conversionQuantity.toString(),
                leadTimeDays: l.leadTimeDays,
                quoteValid: validQuoteSuppliers.has(l.supplierId)
            }))
        });
    }

    const inv = await prisma.inventory.findUnique({
        where: { productId: itemId },
        include: {
            batches: { where: { quantity: { gt: 0 } }, select: { expirationDate: true }, orderBy: { expirationDate: 'asc' } },
            product: {
                include: {
                    supplierProducts: {
                        where: { supplier: { status: 'ACTIVE', deletedAt: null } },
                        include: { supplier: { select: { updatedAt: true } } },
                        orderBy: { supplierId: 'asc' }
                    }
                }
            }
        }
    });
    if (!inv) return null;

    const [openPrs, openPos, evidences] = await Promise.all([
        prisma.purchaseRequestItem.findMany({
            where: { OR: [{ productId: itemId }, { inventoryId: inv.id }], request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
            select: { requestId: true }
        }),
        prisma.purchaseOrderItem.findMany({
            where: { requestItem: { OR: [{ productId: itemId }, { inventoryId: inv.id }] }, purchaseOrder: { status: { notIn: ['CANCELLED', 'REJECTED', 'COMPLETED'] } } },
            select: { purchaseOrderId: true }
        }),
        prisma.supplierSupplyEvidence.findMany({
            where: { itemType: 'PRODUCT', itemId, kind: 'CONFIRMATION' },
            select: { supplierId: true, validUntil: true }
        })
    ]);

    const nearestExpiry = inv.batches.find(b => b.expirationDate > now)?.expirationDate;
    const validQuoteSuppliers = new Set(evidences.filter(e => e.validUntil && e.validUntil > now).map(e => e.supplierId));

    return computeItemFingerprint({
        policyVersion: cfg.analysisPolicyVersion,
        itemType: 'PRODUCT',
        itemId,
        physical: String(inv.quantity),
        reserved: String(inv.reservedStock),
        available: String(inv.quantity - inv.reservedStock),
        threshold: String(inv.minThreshold),
        rowVersion: null,
        movementCursor: null,
        nearestExpiryDate: nearestExpiry ? nearestExpiry.toISOString().slice(0, 10) : null,
        asOfDate,
        openPrIds: openPrs.map(p => p.requestId),
        openPoIds: openPos.map(p => p.purchaseOrderId),
        suppliers: inv.product.supplierProducts.map(l => ({
            supplierId: l.supplierId,
            updatedAt: l.updatedAt.toISOString() + '|' + l.supplier.updatedAt.toISOString(),
            price: l.price.toString(),
            moq: l.minOrderQuantity,
            conversion: String(l.conversionQuantity ?? 1),
            leadTimeDays: l.leadTimeDays,
            quoteValid: validQuoteSuppliers.has(l.supplierId)
        }))
    });
}

export async function tryReuseCachedAnalysis(
    kind: ScanItemKind,
    itemId: string
): Promise<{ item: PurchaseScanItem; read?: ProcurementReadSource } | null> {
    const cfg = getScanConfig();
    if (cfg.cacheTtlMs <= 0) return null;
    const row = await prisma.systemSetting.findUnique({ where: { key: cacheKey(kind, itemId) } });
    if (!row) return null;
    let cached: CachedItemAnalysis;
    try {
        cached = JSON.parse(row.value) as CachedItemAnalysis;
    } catch {
        return null;
    }
    if (
        cached.status !== 'SUCCEEDED' ||
        cached.policyVersion !== cfg.analysisPolicyVersion ||
        Date.now() - cached.savedAt > cfg.cacheTtlMs
    ) {
        return null;
    }
    const currentFingerprint = await buildCurrentItemFingerprint(kind, itemId);
    if (!currentFingerprint || currentFingerprint !== cached.fingerprint) return null;
    return {
        item: { ...cached.item, reused: true, attempts: 0 },
        read: cached.read
    };
}

export async function saveCachedItemAnalysis(
    kind: ScanItemKind,
    itemId: string,
    item: PurchaseScanItem,
    read?: ProcurementReadSource
): Promise<void> {
    if (!item.verified) return;
    const cfg = getScanConfig();
    const fingerprint = await buildCurrentItemFingerprint(kind, itemId);
    if (!fingerprint) return;
    const payload: CachedItemAnalysis = {
        fingerprint,
        policyVersion: cfg.analysisPolicyVersion,
        savedAt: Date.now(),
        status: 'SUCCEEDED',
        item: { ...item, reused: undefined },
        ...(read ? { read } : {})
    };
    const value = JSON.stringify(payload);
    await prisma.systemSetting.upsert({
        where: { key: cacheKey(kind, itemId) },
        create: { key: cacheKey(kind, itemId), value },
        update: { value }
    });
}
