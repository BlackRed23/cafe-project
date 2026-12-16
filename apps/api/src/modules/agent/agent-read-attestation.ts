import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { prisma, readCommittedInventoryEventScope } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const claimSchema = z.strictObject({
    principal: z.literal('SYSTEM_READ_ONLY'),
    trigger: z.enum(['ORDER_STOCK_CONSUMED', 'STOCKTAKE_APPROVED', 'SCHEDULED',
        'INGREDIENT_IMPORTED', 'INGREDIENT_WASTE', 'INVENTORY_IMPORTED',
        'INVENTORY_ADJUSTED', 'PURCHASE_RECEIVED', 'SIMULATION_CHANGED']),
    sourceId: z.string().min(1).max(120),
    businessActorId: id.optional(),
    ingredientIds: z.array(id).min(1).max(4),
    scanSessionId: z.string().regex(/^event_[a-f0-9]{48}$/),
    alertAttempt: z.uuid().optional(),
    expiresAt: z.number().int()
});
const denied = () => new HttpError(403, 'AGENT_READ_FORBIDDEN');

const readSignedClaim = (req: Pick<Request, 'headers'>): unknown => {
    const secret = process.env.AGENT_INTERNAL_TOKEN;
    const token = req.headers['x-agent-read-attestation'];
    if (!secret || typeof token !== 'string' || token.length > 2048) throw denied();
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra || !/^[A-Za-z0-9_-]+$/.test(payload)) throw denied();
    const expected = createHmac('sha256', secret).update(payload).digest('base64url');
    if (signature.length !== expected.length ||
        !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw denied();
    let raw: unknown;
    try { raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); }
    catch { throw denied(); }
    return raw;
};

export const authorizeRestrictedAgentRead = async (req: Pick<Request, 'headers'>, ingredientId: string) => {
    const parsed = claimSchema.safeParse(readSignedClaim(req));
    if (!parsed.success) throw denied();
    const claim = parsed.data;
    const ids = [...new Set(claim.ingredientIds)].sort();
    const session = 'event_' + createHash('sha256')
        .update(JSON.stringify([claim.trigger, claim.sourceId, ids, ...(claim.alertAttempt ? [claim.alertAttempt] : [])])).digest('hex').slice(0, 48);
    if (ids.length !== claim.ingredientIds.length || !ids.includes(ingredientId) ||
        claim.scanSessionId !== session || claim.expiresAt < Date.now() ||
        claim.expiresAt > Date.now() + 300000 ||
        (claim.trigger === 'SCHEDULED') !== !claim.businessActorId) throw denied();
    if (claim.trigger === 'SCHEDULED') {
        const slot = Date.parse(claim.sourceId);
        if (!Number.isFinite(slot) || Math.abs(Date.now() - slot) > 180000) throw denied();
        const ingredient = await prisma.ingredient.findFirst({ where: {
            id: ingredientId, isActive: true, deletedAt: null
        }, select: { quantity: true, reserved: true, minThreshold: true,
            batches: { select: { quantityRemaining: true, qualityStatus: true, expirationDate: true } } } });
        if (!ingredient) throw denied();
        const now = new Date();
        const eligible = ingredient.batches.reduce((sum, lot) =>
            lot.qualityStatus === 'AVAILABLE' && (!lot.expirationDate || lot.expirationDate > now)
                ? sum.plus(lot.quantityRemaining) : sum, ingredient.quantity.mul(0));
        const total = ingredient.batches.reduce((sum, lot) => sum.plus(lot.quantityRemaining), ingredient.quantity.mul(0));
        if (eligible.minus(ingredient.reserved).gt(ingredient.minThreshold) &&
            total.eq(ingredient.quantity) && ingredient.reserved.gte(0) &&
            !ingredient.batches.some(lot => lot.quantityRemaining.lt(0) ||
                lot.quantityRemaining.gt(0) && (lot.qualityStatus !== 'AVAILABLE' ||
                    lot.expirationDate !== null && lot.expirationDate <= now))) throw denied();
        return claim;
    }
    const actor = await prisma.user.findUnique({ where: { id: claim.businessActorId! },
        select: { role: true, isActive: true } });
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role)) throw denied();
    if (claim.trigger === 'SIMULATION_CHANGED') {
        const scope = await readCommittedInventoryEventScope(prisma, { triggerType: claim.trigger, sourceId: claim.sourceId, actorId: claim.businessActorId! }).catch(() => { throw denied(); });
        if (!scope.ingredientIds.includes(ingredientId)) throw denied();
        return claim;
    }
    if (claim.trigger === 'ORDER_STOCK_CONSUMED') {
        const order = await prisma.order.findUnique({ where: { id: claim.sourceId },
            select: { status: true, stockDeductedAt: true, operations: {
                where: { kind: 'STATUS', status: 'APPLIED' }, select: { actorId: true, payload: true }
            } } });
        if (!order?.stockDeductedAt || !['PREPARING', 'COMPLETED'].includes(order.status) ||
            !order.operations.some(op => op.actorId === claim.businessActorId &&
                typeof op.payload === 'object' && op.payload !== null &&
                !Array.isArray(op.payload) && op.payload.to === 'PREPARING')) throw denied();
        const consumed = await prisma.inventoryTransaction.findFirst({ where: {
            referenceType: 'Order', referenceId: claim.sourceId,
            type: 'CONSUME', ingredientId
        }, select: { id: true } });
        if (!consumed) throw denied();
        return claim;
    }
    const ledgerType: Record<string, { referenceType: string; type: 'IMPORT' | 'WASTE' | 'ADJUSTMENT' }> = {
        INGREDIENT_IMPORTED: { referenceType: 'ManualImport', type: 'IMPORT' },
        INGREDIENT_WASTE: { referenceType: 'Waste', type: 'WASTE' },
        INVENTORY_IMPORTED: { referenceType: 'InventoryImport', type: 'IMPORT' },
        INVENTORY_ADJUSTED: { referenceType: 'InventoryAdjustment', type: 'ADJUSTMENT' }
    };
    if (claim.trigger in ledgerType || claim.trigger === 'PURCHASE_RECEIVED') {
        if (claim.trigger === 'PURCHASE_RECEIVED') {
            const receipt = await prisma.goodsReceipt.findFirst({ where: {
                id: claim.sourceId, status: 'CONFIRMED', receivedBy: claim.businessActorId
            }, select: { id: true } });
            if (!receipt) throw denied();
        }
        const entry = ledgerType[claim.trigger];
        const rows = await prisma.inventoryTransaction.findMany({ where: {
            referenceType: entry?.referenceType ?? 'GoodsReceipt', referenceId: claim.sourceId,
            ...(entry ? { type: entry.type, performedBy: claim.businessActorId } : {})
        }, select: { ingredientId: true, productId: true } });
        if (!rows.length) throw denied();
        if (rows.some(row => row.ingredientId === ingredientId)) return claim;
        const productIds = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))];
        if (!productIds.length) throw denied();
        const recipes = await prisma.recipe.findMany({ where: {
            productId: { in: productIds }, isActive: true
        }, include: { ingredients: { select: { ingredientId: true } } } });
        if (!recipes.some(recipe => recipe.ingredients.some(item => item.ingredientId === ingredientId))) throw denied();
        return claim;
    }
    if (actor.role !== 'ADMIN') throw denied();
    const stocktake = await prisma.stockCount.findFirst({ where: {
        id: claim.sourceId, kind: 'STOCKTAKE', status: 'COMPLETED',
        approvedById: claim.businessActorId
    }, select: { scope: true, approvedAt: true } });
    if (!stocktake?.approvedAt || !Array.isArray(stocktake.scope) ||
        !stocktake.scope.includes(ingredientId)) throw denied();
    return claim;
};

const productClaimSchema = z.strictObject({
    principal: z.literal('SYSTEM_READ_ONLY'),
    trigger: z.enum(['ORDER_STOCK_CONSUMED', 'INVENTORY_IMPORTED', 'SCHEDULED',
        'INVENTORY_ADJUSTED', 'PURCHASE_RECEIVED', 'SIMULATION_CHANGED']),
    sourceId: z.string().min(1).max(120), businessActorId: id.optional(),
    productIds: z.array(id).min(1).max(4),
    scanSessionId: z.string().regex(/^event_[a-f0-9]{48}$/),
    alertAttempt: z.uuid().optional(),
    expiresAt: z.number().int()
});

export const authorizeRestrictedAgentProductRead = async (req: Pick<Request, 'headers'>, productId: string) => {
    const parsed = productClaimSchema.safeParse(readSignedClaim(req));
    if (!parsed.success) throw denied();
    const claim = parsed.data;
    const ids = [...new Set(claim.productIds)].sort();
    const session = 'event_' + createHash('sha256')
        .update(JSON.stringify([claim.trigger, claim.sourceId, 'PRODUCT', ids, ...(claim.alertAttempt ? [claim.alertAttempt] : [])]))
        .digest('hex').slice(0, 48);
    if (ids.length !== claim.productIds.length || !ids.includes(productId) ||
        claim.scanSessionId !== session || claim.expiresAt < Date.now() ||
        claim.expiresAt > Date.now() + 300000 ||
        (claim.trigger === 'SCHEDULED') !== !claim.businessActorId) throw denied();
    if (claim.trigger === 'SCHEDULED') {
        const slot = Date.parse(claim.sourceId);
        if (!Number.isFinite(slot) || Math.abs(Date.now() - slot) > 180000) throw denied();
        const inventory = await prisma.inventory.findFirst({ where: { productId,
            product: { isActive: true, requiresRecipe: false, deletedAt: null, pendingDeleteUntil: null } },
            select: { quantity: true, reservedStock: true, minThreshold: true,
                batches: { select: { quantity: true, expirationDate: true } } } });
        if (!inventory) throw denied();
        const now = new Date();
        const eligible = inventory.batches.filter(lot => lot.expirationDate > now)
            .reduce((sum, lot) => sum + lot.quantity, 0);
        if (eligible - inventory.reservedStock > inventory.minThreshold &&
            inventory.reservedStock >= 0 &&
            inventory.batches.reduce((sum, lot) => sum + lot.quantity, 0) === inventory.quantity &&
            !inventory.batches.some(lot => lot.quantity < 0 || lot.quantity > 0 && lot.expirationDate <= now))
            throw denied();
        return claim;
    }
    if (!id.safeParse(claim.sourceId).success || !claim.businessActorId) throw denied();
    const [actor, product] = await Promise.all([
        prisma.user.findUnique({ where: { id: claim.businessActorId },
            select: { role: true, isActive: true } }),
        prisma.product.findUnique({ where: { id: productId },
            select: { requiresRecipe: true, isActive: true, inventory: { select: { id: true } } } })
    ]);
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role) ||
        !product?.isActive || product.requiresRecipe !== false || !product.inventory) throw denied();
    if (claim.trigger === 'SIMULATION_CHANGED') {
        const scope = await readCommittedInventoryEventScope(prisma, { triggerType: claim.trigger, sourceId: claim.sourceId, actorId: claim.businessActorId }).catch(() => { throw denied(); });
        if (!scope.productIds.includes(productId)) throw denied();
        return claim;
    }
    if (claim.trigger === 'ORDER_STOCK_CONSUMED') {
        const order = await prisma.order.findUnique({ where: { id: claim.sourceId },
            select: { status: true, stockDeductedAt: true, operations: {
                where: { kind: 'STATUS', status: 'APPLIED' },
                select: { actorId: true, payload: true } }, items: {
                where: { productId, consumptionStatus: 'COMMITTED', replacedAt: null },
                select: { id: true } } } });
        if (!order?.stockDeductedAt || !['PREPARING', 'COMPLETED'].includes(order.status) ||
            !order.items.length || !order.operations.some(op => op.actorId === claim.businessActorId &&
                typeof op.payload === 'object' && op.payload !== null &&
                !Array.isArray(op.payload) && op.payload.to === 'PREPARING')) throw denied();
        const consumed = await prisma.inventoryTransaction.findFirst({ where: {
            referenceType: 'Order', referenceId: claim.sourceId,
            type: 'ORDER', quantity: { lt: 0 }, productId
        }, select: { id: true } });
        if (!consumed) throw denied();
        return claim;
    }
    if (claim.trigger === 'PURCHASE_RECEIVED') {
        const receipt = await prisma.goodsReceipt.findFirst({ where: {
            id: claim.sourceId, status: 'CONFIRMED', receivedBy: claim.businessActorId
        }, select: { id: true } });
        if (!receipt) throw denied();
    }
    const event = claim.trigger === 'INVENTORY_IMPORTED'
        ? { referenceType: 'InventoryImport', type: 'IMPORT' as const }
        : claim.trigger === 'INVENTORY_ADJUSTED'
        ? { referenceType: 'InventoryAdjustment', type: 'ADJUSTMENT' as const }
        : { referenceType: 'GoodsReceipt', type: undefined };
    const ledger = await prisma.inventoryTransaction.findFirst({ where: {
        referenceType: event.referenceType, referenceId: claim.sourceId, productId,
        ...(event.type ? { type: event.type, performedBy: claim.businessActorId } : {})
    }, select: { id: true } });
    if (!ledger) throw denied();
    return claim;
};
