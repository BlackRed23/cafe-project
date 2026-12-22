import type { Prisma } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';

const supplierInclude = {
    products: { include: { product: true } },
    ingredients: { include: { ingredient: true } }
} satisfies Prisma.SupplierInclude;
const supplierProductInclude = { supplier: true, product: true } satisfies Prisma.SupplierProductInclude;
const supplierIngredientInclude = { supplier: true, ingredient: true } satisfies Prisma.SupplierIngredientInclude;

export type SupplierRecord = Prisma.SupplierGetPayload<{ include: typeof supplierInclude }>;
export type SupplierProductRecord = Prisma.SupplierProductGetPayload<{ include: typeof supplierProductInclude }>;
export type SupplierIngredientRecord = Prisma.SupplierIngredientGetPayload<{ include: typeof supplierIngredientInclude }>;

export const supplierRepository = {
    async findSuppliers(): Promise<SupplierRecord[]> {
        return prisma.supplier.findMany({
            where: {
                deletedAt: null
            },
            include: supplierInclude,
            orderBy: { createdAt: 'desc' }
        });
    },
    async findSupplierById(id: string, db: Prisma.TransactionClient = prisma): Promise<SupplierRecord | null> { return db.supplier.findUnique({ where: { id }, include: supplierInclude }); },
    async createSupplier(data: Prisma.SupplierCreateInput): Promise<SupplierRecord> { return prisma.supplier.create({ data, include: supplierInclude }); },
    async updateSupplier(id: string, data: Prisma.SupplierUpdateInput, db: Prisma.TransactionClient = prisma): Promise<SupplierRecord> { return db.supplier.update({ where: { id }, data, include: supplierInclude }); },
    async deleteSupplier(id: string, db: Prisma.TransactionClient): Promise<SupplierRecord> {
        return db.supplier.delete({
            where: { id },
            include: supplierInclude
        });
    },
    async countPurchaseRequests(supplierId: string, db: Prisma.TransactionClient): Promise<number> {
        return db.purchaseRequest.count({ where: { supplierId } });
    },
    async countAgentLogs(supplierId: string, db: Prisma.TransactionClient): Promise<number> {
        return db.agentLog.count({
            where: {
                OR: [
                    { input: { contains: supplierId } },
                    { output: { contains: supplierId } }
                ]
            }
        });
    },

    async findSupplierProducts(): Promise<SupplierProductRecord[]> { return prisma.supplierProduct.findMany({ include: supplierProductInclude, orderBy: { createdAt: 'desc' } }); },
    async findSupplierProductById(id: string): Promise<SupplierProductRecord | null> { return prisma.supplierProduct.findUnique({ where: { id }, include: supplierProductInclude }); },
    async findSupplierProductByPair(supplierId: string, productId: string, db: Prisma.TransactionClient = prisma): Promise<SupplierProductRecord | null> { return db.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId, productId } }, include: supplierProductInclude }); },
    async findSupplierProductsBySupplier(supplierId: string): Promise<SupplierProductRecord[]> { return prisma.supplierProduct.findMany({ where: { supplierId }, include: supplierProductInclude, orderBy: { createdAt: 'desc' } }); },
    async findSupplierProductsByProduct(productId: string): Promise<SupplierProductRecord[]> { return prisma.supplierProduct.findMany({ where: { productId }, include: supplierProductInclude, orderBy: { price: 'asc' } }); },
    async createSupplierProduct(data: Prisma.SupplierProductUncheckedCreateInput, db: Prisma.TransactionClient = prisma): Promise<SupplierProductRecord> { return db.supplierProduct.create({ data, include: supplierProductInclude }); },
    async updateSupplierProduct(id: string, data: Prisma.SupplierProductUncheckedUpdateInput): Promise<SupplierProductRecord> { return prisma.supplierProduct.update({ where: { id }, data, include: supplierProductInclude }); },
    async deleteSupplierProduct(id: string): Promise<SupplierProductRecord> { return prisma.supplierProduct.delete({ where: { id }, include: supplierProductInclude }); },
    async productExists(productId: string, db: Prisma.TransactionClient = prisma): Promise<boolean> { return Boolean(await db.product.findFirst({ where: { id: productId, isActive: true }, select: { id: true } })); },
    async findActiveProductInventoryUnit(productId: string, db: Prisma.TransactionClient = prisma) {
        return db.inventory.findFirst({
            where: { productId, product: { isActive: true, requiresRecipe: false, deletedAt: null, pendingDeleteUntil: null } },
            select: { unit: true }
        });
    },
    async findReceivedOrderTerms(supplierId: string, itemId: string, ingredient: boolean) {
        return prisma.purchaseOrderItem.findMany({
            where: { quantityReceived: { gt: 0 },
                requestItem: ingredient ? { ingredientId: itemId } :
                    { OR: [{ productId: itemId }, { inventory: { productId: itemId } }] },
                purchaseOrder: { supplierId, confirmedAt: { not: null },
                    status: { notIn: ['CANCELLED', 'REJECTED'] },
                    receipts: { some: { status: 'CONFIRMED' } } } },
            select: { id: true, unit: true, conversionToBase: true, unitPrice: true, currency: true,
                purchaseOrder: { select: { code: true, receipts: { where: { status: 'CONFIRMED' },
                    orderBy: { receivedAt: 'desc' }, take: 1, select: { receivedAt: true, receiptNumber: true } } } } },
            orderBy: [{ purchaseOrder: { createdAt: 'desc' } }, { id: 'desc' }], take: 5
        });
    },

    async findSupplierIngredients(): Promise<SupplierIngredientRecord[]> { return prisma.supplierIngredient.findMany({ include: supplierIngredientInclude, orderBy: { createdAt: 'desc' } }); },
    async findSupplierIngredientById(id: string): Promise<SupplierIngredientRecord | null> { return prisma.supplierIngredient.findUnique({ where: { id }, include: supplierIngredientInclude }); },
    async findSupplierIngredientByPair(supplierId: string, ingredientId: string, db: Prisma.TransactionClient = prisma): Promise<SupplierIngredientRecord | null> { return db.supplierIngredient.findUnique({ where: { supplierId_ingredientId: { supplierId, ingredientId } }, include: supplierIngredientInclude }); },
    async findSupplierIngredientsBySupplier(supplierId: string): Promise<SupplierIngredientRecord[]> { return prisma.supplierIngredient.findMany({ where: { supplierId }, include: supplierIngredientInclude, orderBy: { createdAt: 'desc' } }); },
    async findSupplierIngredientsByIngredient(ingredientId: string): Promise<SupplierIngredientRecord[]> { return prisma.supplierIngredient.findMany({ where: { ingredientId }, include: supplierIngredientInclude, orderBy: { pricePerBaseUnit: 'asc' } }); },
    async createSupplierIngredient(data: Prisma.SupplierIngredientUncheckedCreateInput, db: Prisma.TransactionClient = prisma): Promise<SupplierIngredientRecord> { return db.supplierIngredient.create({ data, include: supplierIngredientInclude }); },
    async updateSupplierIngredient(id: string, data: Prisma.SupplierIngredientUncheckedUpdateInput): Promise<SupplierIngredientRecord> { return prisma.supplierIngredient.update({ where: { id }, data, include: supplierIngredientInclude }); },
    async deleteSupplierIngredient(id: string): Promise<SupplierIngredientRecord> { return prisma.supplierIngredient.delete({ where: { id }, include: supplierIngredientInclude }); },
    async findActiveIngredientById(ingredientId: string, db: Prisma.TransactionClient = prisma) { return db.ingredient.findFirst({ where: { id: ingredientId, isActive: true, deletedAt: null }, select: { id: true, baseUnit: true } }); }
};
