import { Prisma, prisma } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const common = { evidenceReference: z.string().trim().min(1).max(500) };
const shelf = z.number().int().min(1).max(3650);
export const supplyEvidenceInput = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('POLICY'), ...common, minimumShelfLifeDays: shelf }),
    z.strictObject({ kind: z.literal('CONFIRMATION'), ...common,
        availablePacks: z.number().int().min(0).max(1000000000),
        deliveryAt: z.iso.datetime().nullable(), validUntil: z.iso.datetime(),
        minimumShelfLifeDays: shelf.nullable() })
]);
type Input = z.infer<typeof supplyEvidenceInput>;
type DB = Pick<Prisma.TransactionClient, 'supplierIngredient' | 'supplierProduct' | 'supplierSupplyEvidence'>;
type Mapping = { mappingId: string; itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string; supplierId: string;
    mappingUpdatedAt: Date; purchaseUnit: string | null; conversionQuantity: number; baseUnit: string; active: boolean };
async function mappingFor(db: DB, mappingId: string): Promise<Mapping> {
    if (!id.safeParse(mappingId).success) throw new HttpError(400, 'Liên kết cung ứng không hợp lệ.');
    const ingredient = await db.supplierIngredient.findUnique({ where: { id: mappingId },
        include: { supplier: true, ingredient: true } });
    if (ingredient) return {
        mappingId, itemType: 'INGREDIENT', itemId: ingredient.ingredientId, supplierId: ingredient.supplierId,
        mappingUpdatedAt: ingredient.updatedAt, purchaseUnit: ingredient.purchaseUnit,
        conversionQuantity: Number(ingredient.conversionQuantity), baseUnit: ingredient.ingredient.baseUnit,
        active: ingredient.supplier.status === 'ACTIVE' && !ingredient.supplier.deletedAt &&
            ingredient.ingredient.isActive && !ingredient.ingredient.deletedAt &&
            ingredient.conversionTargetUnit === ingredient.ingredient.baseUnit
    };
    const product = await db.supplierProduct.findUnique({ where: { id: mappingId },
        include: { supplier: true, product: { include: { inventory: { select: { unit: true } } } } } });
    if (!product) throw new HttpError(404, 'Không tìm thấy liên kết cung ứng.');
    return { mappingId, itemType: 'PRODUCT', itemId: product.productId, supplierId: product.supplierId,
        mappingUpdatedAt: product.updatedAt, purchaseUnit: product.purchaseUnit,
        conversionQuantity: Number(product.conversionQuantity ?? 0), baseUnit: product.product.inventory?.unit ?? '',
        active: product.supplier.status === 'ACTIVE' && !product.supplier.deletedAt &&
            product.product.isActive && !product.product.deletedAt && product.product.requiresRecipe === false &&
            Boolean(product.product.inventory) && product.conversionTargetUnit === product.product.inventory?.unit };
}

// Policy is a catalog condition; confirmation is an ADMIN-recorded offer.
// Neither is independently verified by an external provider.
export async function currentSupplyEvidence(db: Pick<DB, 'supplierSupplyEvidence'>, mapping: {
    mappingId: string; itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string; supplierId: string; mappingUpdatedAt: Date
}, at: Date) {
    const where = { mappingId: mapping.mappingId, itemType: mapping.itemType,
        itemId: mapping.itemId, supplierId: mapping.supplierId, mappingUpdatedAt: mapping.mappingUpdatedAt,
        recordedAt: { lte: at } };
    const [policy, confirmation] = await Promise.all([
        db.supplierSupplyEvidence.findFirst({ where: { ...where, kind: 'POLICY' },
            orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }] }),
        db.supplierSupplyEvidence.findFirst({ where: { ...where, kind: 'CONFIRMATION' },
            orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }] })
    ]);
    const current = confirmation && confirmation.validUntil && confirmation.validUntil > at &&
        (confirmation.availablePacks === 0 || confirmation.deliveryAt && confirmation.deliveryAt >= at) ? confirmation : null;
    return {
        policy: policy ? { minimumShelfLifeDays: policy.minimumShelfLifeDays, recordedAt: policy.recordedAt.toISOString() } : null,
        confirmation: current ? { availablePacks: current.availablePacks!,
            deliveryAt: current.deliveryAt?.toISOString() ?? null, validUntil: current.validUntil!.toISOString(),
            minimumShelfLifeDays: current.minimumShelfLifeDays, recordedAt: current.recordedAt.toISOString(),
            source: 'ADMIN_RECORDED' as const, externallyVerified: false as const } : null,
        expiredOrPastDelivery: Boolean(confirmation && !current)
    };
}
export const supplierSupplyEvidenceService = {
    async read(mappingId: string) {
        return prisma.$transaction(async tx => {
            const mapping = await mappingFor(tx, mappingId);
            const current = await currentSupplyEvidence(tx, mapping, new Date());
            const history = await tx.supplierSupplyEvidence.findMany({
                where: { mappingId, itemType: mapping.itemType, supplierId: mapping.supplierId, itemId: mapping.itemId },
                orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }], take: 20 });
            return { mapping, ...current, history };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    },
    async record(mappingId: string, actorId: string, input: Input, transaction?: Prisma.TransactionClient) {
        const write = async (tx: Prisma.TransactionClient) => {
            const mapping = await mappingFor(tx, mappingId);
            if (!mapping.active || !mapping.purchaseUnit || !Number.isFinite(mapping.conversionQuantity) ||
                mapping.conversionQuantity <= 0 || !id.safeParse(actorId).success) {
                throw new HttpError(409, 'Liên kết phải hoạt động và có quy cách mua hợp lệ.');
            }
            const now = new Date();
            const isQuote = input.kind === 'CONFIRMATION';
            const validUntil = isQuote ? new Date(input.validUntil) : null;
            const deliveryAt = isQuote && input.deliveryAt ? new Date(input.deliveryAt) : null;
            if (isQuote && (!validUntil || validUntil <= now || validUntil.getTime() > now.getTime() + 90 * 86400000 ||
                (input.availablePacks > 0 ? !deliveryAt || deliveryAt < now : deliveryAt !== null))) {
                throw new HttpError(400, 'Xác nhận cần hiệu lực trong tương lai (tối đa 90 ngày) và ngày giao hợp lệ nếu có hàng.');
            }
            return tx.supplierSupplyEvidence.create({ data: {
                mappingId, itemType: mapping.itemType, itemId: mapping.itemId, supplierId: mapping.supplierId,
                mappingUpdatedAt: mapping.mappingUpdatedAt, kind: input.kind,
                minimumShelfLifeDays: input.minimumShelfLifeDays,
                availablePacks: isQuote ? input.availablePacks : null, deliveryAt, validUntil,
                evidenceReference: input.evidenceReference, recordedById: actorId, recordedAt: now
            } });
        };
        return transaction ? write(transaction) : prisma.$transaction(write, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    }
};
