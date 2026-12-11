import type { Category, Inventory, InventoryBatch, Prisma, Product } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { productImageId, queueProductImageCleanup } from './product-image.service';

export type ProductRecord = Product & {
    category: Category;
    inventory: (Inventory & { batches: InventoryBatch[] }) | null;
    recipes?: Array<{
        id: string;
        isActive: boolean;
        effectiveFrom: Date;
        effectiveTo: Date | null;
        yieldQuantity: Prisma.Decimal;
        ingredients: Array<{
            id: string;
            quantity: Prisma.Decimal;
            quantityBase: Prisma.Decimal;
            unit: string;
            isOptional: boolean;
            ingredient: {
                id: string;
                name: string;
                sku: string;
                quantity: Prisma.Decimal;
                reserved: Prisma.Decimal;
                baseUnit: string;
                isActive: boolean;
                deletedAt: Date | null;
                batches: Array<{ quantityRemaining: Prisma.Decimal; qualityStatus: string; expirationDate: Date | null }>;
            };
        }>;
    }>;
};

export type ProductDeleteBlockers = {
    orderItems: number;
    purchaseRequestItems: number;
    inventoryTransactions: number;
    auditLogs: number;
    recipes: number;
    toppings: number;
    hasStock: boolean;
    batches: number;
};

const readDeleteBlockers = async (db: Prisma.TransactionClient, productId: string): Promise<ProductDeleteBlockers> => {
    const [orderItems, purchaseRequestItems, inventoryTransactions, auditLogs, recipes, toppings, inventory] = await Promise.all([
        db.orderItem.count({ where: { productId } }),
        db.purchaseRequestItem.count({ where: { OR: [{ productId }, { inventory: { productId } }] } }),
        db.inventoryTransaction.count({ where: { OR: [{ productId }, { legacyBatch: { inventory: { productId } } }] } }),
        db.productAuditLog.count({ where: { productId } }),
        db.recipe.count({ where: { productId } }),
        db.topping.count({ where: { productId } }),
        db.inventory.findUnique({ where: { productId }, select: { quantity: true, reservedStock: true, _count: { select: { batches: true } } } })
    ]);
    return { orderItems, purchaseRequestItems, inventoryTransactions, auditLogs, recipes, toppings,
        hasStock: !!inventory && (inventory.quantity !== 0 || inventory.reservedStock !== 0),
        batches: inventory?._count.batches ?? 0 };
};

export const productDeleteReasons = (blockers: ProductDeleteBlockers): string[] => {
    const reasons: string[] = [];
    if (blockers.orderItems) reasons.push('Đã có đơn hàng liên quan.');
    if (blockers.purchaseRequestItems) reasons.push('Đã có yêu cầu nhập hàng liên quan.');
    if (blockers.inventoryTransactions) reasons.push('Đã có lịch sử nhập/xuất kho.');
    if (blockers.auditLogs) reasons.push('Đã có nhật ký cập nhật sản phẩm cần bảo toàn.');
    if (blockers.hasStock) reasons.push('Kho vẫn còn hàng hoặc số lượng giữ chỗ.');
    if (blockers.batches) reasons.push('Kho vẫn có bản ghi lô hàng.');
    if (blockers.recipes) reasons.push('Sản phẩm còn công thức liên quan.');
    if (blockers.toppings) reasons.push('Sản phẩm còn topping liên quan.');
    return reasons;
};

export const assertProductCanSell = async (
    tx: Prisma.TransactionClient, productId: string, requiresRecipe: boolean | null
): Promise<void> => {
    if (requiresRecipe === null) throw new HttpError(409, 'Review requiresRecipe before enabling sales.', 'PRODUCT_CLASSIFICATION_REQUIRED');
    if (requiresRecipe === false) return;
    const recipes = await tx.recipe.findMany({
        where: { productId, isActive: true },
        include: { ingredients: { include: { ingredient: true } } }
    });
    const now = new Date();
    if (recipes.length === 0) {
        throw new HttpError(409, 'Sản phẩm pha chế cần có một công thức đang hoạt động trước khi bật bán.', 'PRODUCT_RECIPE_REQUIRED');
    }
    if (recipes.length > 1 || recipes.some(recipe =>
        !recipe.ingredients.length || !recipe.ingredients.some(item => !item.isOptional) || !recipe.yieldQuantity.gt(0) || recipe.effectiveFrom > now ||
        (recipe.effectiveTo !== null && recipe.effectiveTo <= now) ||
        recipe.ingredients.some(item => !item.quantityBase.gt(0) ||
            !item.ingredient.isActive || item.ingredient.deletedAt !== null))) {
        throw new HttpError(409, 'Công thức đang hoạt động không hợp lệ hoặc có nguyên liệu không khả dụng.', 'PRODUCT_RECIPE_INVALID');
    }
};

const resolveNextRequiresRecipe = (
    currentValue: boolean | null,
    input: Prisma.ProductUncheckedUpdateInput['requiresRecipe']
): boolean | null => {
    if (input === undefined) return currentValue;
    if (input === null || typeof input === 'boolean') return input;
    return input.set !== undefined ? input.set : currentValue;
};

const productInclude = {
    category: true,
    inventory: { include: { batches: true } },
    recipes: {
        where: { isActive: true },
        include: {
            ingredients: {
                include: {
                    ingredient: { include: { batches: { select: { quantityRemaining: true, qualityStatus: true, expirationDate: true } } } }
                }
            }
        }
    }
} satisfies Prisma.ProductInclude;

export const productRepository = {
    async findMany(includeInactive = false): Promise<ProductRecord[]> {
        return prisma.product.findMany({
            where: includeInactive ? undefined : { isActive: true },
            include: productInclude,
            orderBy: { createdAt: 'desc' }
        });
    },

    async findExpiredPendingDeleteProducts(now: Date = new Date()): Promise<ProductRecord[]> {
        return prisma.product.findMany({
            where: {
                pendingDeleteUntil: {
                    not: null,
                    lte: now,
                },
            },
            include: productInclude,
        });
    },

    async findById(id: string, includeInactive = false): Promise<ProductRecord | null> {
        return prisma.product.findFirst({
            where: includeInactive ? { id } : { id, isActive: true },
            include: productInclude
        });
    },

    async findBySku(sku: string): Promise<Pick<Product, 'id'> | null> {
        return prisma.product.findUnique({
            where: { sku },
            select: { id: true }
        });
    },

    async create(data: Prisma.ProductUncheckedCreateInput): Promise<ProductRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const product = await tx.product.create({ data });
            if (product.isActive) await assertProductCanSell(tx, product.id, product.requiresRecipe);
            if (product.requiresRecipe === false) {
                await tx.inventory.create({ data: {
                    productId: product.id, unit: product.servingUnit
                } });
            }

            const productWithRelations = await tx.product.findUnique({
                where: { id: product.id },
                include: productInclude
            });

            if (!productWithRelations) {
                throw new Error('Product creation failed.');
            }

            if (product.imagePublicId) {
                await tx.productImageCleanup.delete({ where: { publicId: product.imagePublicId } });
            }
            return productWithRelations;
        });
    },

    async update(id: string, data: Prisma.ProductUncheckedUpdateInput, expectedUpdatedAt?: Date, actorId?: string): Promise<ProductRecord> {
        return prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${id} FOR UPDATE`;
            const current = await tx.product.findUnique({ where: { id } });
            if (!current) throw new HttpError(404, 'Product not found.');

            const nextRequiresRecipe = resolveNextRequiresRecipe(current.requiresRecipe, data.requiresRecipe);
            if (nextRequiresRecipe !== current.requiresRecipe) {
                if (current.requiresRecipe !== null && nextRequiresRecipe === null) {
                    throw new HttpError(409, 'Không thể chuyển sản phẩm đã phân loại về trạng thái chưa phân loại.', 'PRODUCT_CLASSIFICATION_LOCKED');
                }
                if (current.requiresRecipe === true && nextRequiresRecipe === false) {
                    const [activeRecipeCount, openRecipeOrderCount] = await Promise.all([
                        tx.recipe.count({ where: { productId: id, isActive: true } }),
                        tx.orderItem.count({
                            where: {
                                productId: id,
                                recipeId: { not: null },
                                order: { status: { notIn: ['COMPLETED', 'CANCELLED'] } }
                            }
                        })
                    ]);
                    if (activeRecipeCount > 0) {
                        throw new HttpError(409, 'Không thể chuyển sang sản phẩm đóng gói khi vẫn còn công thức đang kích hoạt.', 'PRODUCT_RECLASSIFY_BLOCKED');
                    }
                    if (openRecipeOrderCount > 0) {
                        throw new HttpError(409, 'Không thể chuyển sang sản phẩm đóng gói khi còn đơn hàng chưa hoàn tất đang tham chiếu công thức của sản phẩm này.', 'PRODUCT_RECLASSIFY_BLOCKED');
                    }
                }
                if (current.requiresRecipe === false && nextRequiresRecipe === true) {
                    await tx.$queryRaw`SELECT id FROM "Inventory" WHERE "productId" = ${id} FOR UPDATE`;
                    const [inventory, openPrCount, openPoCount] = await Promise.all([
                        tx.inventory.findUnique({
                            where: { productId: id },
                            select: {
                                id: true,
                                quantity: true,
                                reservedStock: true,
                                batches: { where: { quantity: { gt: 0 } }, select: { id: true }, take: 1 }
                            }
                        }),
                        tx.purchaseRequestItem.count({
                            where: {
                                OR: [{ productId: id }, { inventory: { productId: id } }],
                                request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } }
                            }
                        }),
                        tx.purchaseOrderItem.count({
                            where: {
                                requestItem: { OR: [{ productId: id }, { inventory: { productId: id } }] },
                                purchaseOrder: { status: { notIn: ['COMPLETED', 'CANCELLED', 'REJECTED', 'RECEIVED'] } }
                            }
                        })
                    ]);
                    if (inventory && (inventory.quantity > 0 || inventory.reservedStock > 0 || inventory.batches.length > 0)) {
                        throw new HttpError(409, 'Không thể chuyển sang sản phẩm pha chế khi kho thành phẩm vẫn còn tồn vật lý, tồn giữ chỗ hoặc lô hàng còn tồn.', 'PRODUCT_RECLASSIFY_BLOCKED');
                    }
                    if (openPrCount > 0 || openPoCount > 0) {
                        throw new HttpError(409, 'Không thể chuyển sang sản phẩm pha chế khi đang có yêu cầu mua hàng (PR) hoặc đơn mua hàng (PO) mở cho sản phẩm này.', 'PRODUCT_RECLASSIFY_BLOCKED');
                    }
                }
            }

            const version = expectedUpdatedAt ?? current.updatedAt;
            const result = await tx.product.updateMany({
                where: { id, updatedAt: version },
                data: { ...data, updatedAt: new Date(Math.max(Date.now(), version.getTime() + 1)) }
            });
            if (result.count !== 1) throw new HttpError(409, 'Product changed. Reload before updating.');
            const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
            if (updated.isActive) await assertProductCanSell(tx, id, updated.requiresRecipe);
            if (updated.requiresRecipe === false && !updated.inventory) {
                await tx.inventory.create({ data: {
                    productId: id, unit: updated.servingUnit
                } });
            } else if (updated.requiresRecipe === false && updated.inventory &&
                updated.inventory.unit !== updated.servingUnit) {
                const movements = await tx.inventoryTransaction.count({ where: { productId: id } });
                if (updated.inventory.quantity !== 0 || updated.inventory.reservedStock !== 0 || movements)
                    throw new HttpError(409, 'Cannot change inventory unit after stock movements.');
                await tx.inventory.update({ where: { id: updated.inventory.id },
                    data: { unit: updated.servingUnit } });
            }
            const before = JSON.parse(JSON.stringify(current)) as Prisma.JsonObject;
            // Audit scalar state only, excluding included relations.
            const after = JSON.parse(JSON.stringify(Object.fromEntries(
                Object.keys(current).map(key => [key, updated[key as keyof typeof current]])
            ))) as Prisma.JsonObject;
            const changedFields = Object.keys(before).filter(key =>
                key !== 'updatedAt' && JSON.stringify(before[key]) !== JSON.stringify(after[key]));
            if (changedFields.length) {
                if (!actorId) throw new HttpError(400, 'Product update requires audit actor.');
                await tx.productAuditLog.create({ data: {
                    productId: id, actorId, action: 'PRODUCT_UPDATED', before, after, changedFields
                } });
            }
            if (current.imageUrl !== updated.imageUrl || current.imagePublicId !== updated.imagePublicId) {
                const previousId = productImageId(current);
                const nextId = productImageId(updated);
                if (updated.imagePublicId && updated.imagePublicId !== current.imagePublicId) {
                    await tx.productImageCleanup.delete({ where: { publicId: updated.imagePublicId } });
                }
                if (previousId && previousId !== nextId) {
                    await queueProductImageCleanup(tx, previousId);
                }
            }
            return tx.product.findUniqueOrThrow({ where: { id }, include: productInclude });
        });
    },

    async getDeleteBlockers(productId: string): Promise<ProductDeleteBlockers> {
        return readDeleteBlockers(prisma, productId);
    },

    async delete(id: string): Promise<ProductRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const product = await tx.product.findUnique({ where: { id }, select: { pendingDeleteUntil: true } });
            if (!product) throw new HttpError(404, 'Không tìm thấy sản phẩm.');
            if (product.pendingDeleteUntil && product.pendingDeleteUntil > new Date()) {
                throw new HttpError(409, 'Sản phẩm chưa hết thời hạn chờ xóa.', 'PRODUCT_DELETE_WAIT');
            }
            const reasons = productDeleteReasons(await readDeleteBlockers(tx, id));
            if (reasons.length) throw new HttpError(409, reasons.join(' '), 'PRODUCT_DELETE_BLOCKED');
            const inventory = await tx.inventory.findUnique({ where: { productId: id } });
            
            if (inventory) {
                await tx.inventoryBatch.deleteMany({ where: { inventoryId: inventory.id } });
                await tx.inventory.delete({ where: { id: inventory.id } });
            }
            
            await tx.supplierProduct.deleteMany({ where: { productId: id } });

            const deleted = await tx.product.delete({
                where: { id },
                include: productInclude
            });
            const publicId = productImageId(deleted);
            if (publicId) await queueProductImageCleanup(tx, publicId);
            return deleted;
        }, { isolationLevel: 'Serializable' });
    },

    async categoryExists(categoryId: string): Promise<boolean> {
        const category = await prisma.category.findUnique({
            where: { id: categoryId },
            select: { id: true }
        });

        return Boolean(category);
    },

    async findCategoryById(categoryId: string): Promise<Pick<Category, 'id' | 'kind'> | null> {
        return prisma.category.findUnique({
            where: { id: categoryId },
            select: { id: true, kind: true }
        });
    }
};
