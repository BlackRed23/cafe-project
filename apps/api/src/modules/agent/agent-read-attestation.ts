import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { prisma } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const claimSchema = z.strictObject({
    principal: z.literal('SYSTEM_READ_ONLY'),
    trigger: z.enum(['ORDER_STOCK_CONSUMED', 'STOCKTAKE_APPROVED', 'SCHEDULED',
        'INGREDIENT_IMPORTED', 'INGREDIENT_WASTE', 'INVENTORY_IMPORTED',
        'INVENTORY_ADJUSTED', 'PURCHASE_RECEIVED']),
    sourceId: z.string().min(1).max(120),
    businessActorId: id.optional(),
    ingredientIds: z.array(id).min(1).max(4),
    scanSessionId: z.string().regex(/^event_[a-f0-9]{48}$/),
    expiresAt: z.number().int()
});
const denied = () => new HttpError(403, 'AGENT_READ_FORBIDDEN');

export const authorizeRestrictedAgentRead = async (req: Request, ingredientId: string) => {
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
    const parsed = claimSchema.safeParse(raw);
    if (!parsed.success) throw denied();
    const claim = parsed.data;
    const ids = [...new Set(claim.ingredientIds)].sort();
    const session = 'event_' + createHash('sha256')
        .update(JSON.stringify([claim.trigger, claim.sourceId, ids])).digest('hex').slice(0, 48);
    if (ids.length !== claim.ingredientIds.length || !ids.includes(ingredientId) ||
        claim.scanSessionId !== session || claim.expiresAt < Date.now() ||
        claim.expiresAt > Date.now() + 300000 ||
        (claim.trigger === 'SCHEDULED') !== !claim.businessActorId) throw denied();
    if (claim.trigger === 'SCHEDULED') {
        const slot = Date.parse(claim.sourceId);
        if (!Number.isFinite(slot) || Math.abs(Date.now() - slot) > 180000) throw denied();
        const ingredient = await prisma.ingredient.findFirst({ where: {
            id: ingredientId, isActive: true, deletedAt: null
        }, select: { quantity: true, reserved: true, minThreshold: true } });
        if (!ingredient || ingredient.quantity.minus(ingredient.reserved).gt(ingredient.minThreshold)) throw denied();
        return;
    }
    const actor = await prisma.user.findUnique({ where: { id: claim.businessActorId! },
        select: { role: true, isActive: true } });
    if (!actor?.isActive || !['ADMIN', 'STAFF'].includes(actor.role)) throw denied();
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
        return;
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
        if (rows.some(row => row.ingredientId === ingredientId)) return;
        const productIds = [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))];
        if (!productIds.length) throw denied();
        const recipes = await prisma.recipe.findMany({ where: {
            productId: { in: productIds }, isActive: true
        }, include: { ingredients: { select: { ingredientId: true } } } });
        if (!recipes.some(recipe => recipe.ingredients.some(item => item.ingredientId === ingredientId))) throw denied();
        return;
    }
    if (actor.role !== 'ADMIN') throw denied();
    const stocktake = await prisma.stockCount.findFirst({ where: {
        id: claim.sourceId, kind: 'STOCKTAKE', status: 'COMPLETED',
        approvedById: claim.businessActorId
    }, select: { scope: true, approvedAt: true } });
    if (!stocktake?.approvedAt || !Array.isArray(stocktake.scope) ||
        !stocktake.scope.includes(ingredientId)) throw denied();
};
