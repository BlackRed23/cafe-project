import { InventoryTransactionType, type Category, type Inventory, type InventoryTransaction, type Prisma, type Product, type User } from '@cafe-project/database';
import { calculateMovingAverageCost, roundCost4, roundMoney2 } from '../../common/ingredient-cost.utils';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';

const assertStockDelta = (quantity: number, positiveOnly = false): void => {
    if (!Number.isInteger(quantity) || quantity === 0 || Math.abs(quantity) > 2147483647 || (positiveOnly && quantity < 0)) {
        throw new HttpError(400, 'Số lượng tồn kho phải là số nguyên hợp lệ khác 0.');
    }
};

type ProductWithCategory = Product & {
    category: Category;
};

export type InventoryRecord = Inventory & {
    product: ProductWithCategory;
    batches?: Prisma.InventoryBatchGetPayload<object>[];
};

export type InventoryTransactionRecord = InventoryTransaction & {
    product: Product | null;
    ingredient?: {
        id: string;
        name: string;
        sku: string;
        baseUnit: string;
    } | null;
    batch?: {
        id: string;
        batchCode: string;
    } | null;
    legacyBatch?: {
        id: string;
        batchCode: string;
    } | null;
    user: Pick<User, 'id' | 'name' | 'email'> | null;
};

const inventoryInclude = {
    product: {
        include: {
            category: true
        }
    },
    batches: {
        orderBy: {
            expirationDate: 'asc'
        }
    }
} satisfies Prisma.InventoryInclude;

const transactionInclude = {
    ingredient: {
        select: {
            id: true,
            name: true,
            sku: true,
            baseUnit: true
        }
    },
    batch: {
        select: {
            id: true,
            batchCode: true
        }
    },
    legacyBatch: {
        select: {
            id: true,
            batchCode: true
        }
    },
    performedByUser: {
        select: {
            id: true,
            name: true,
            email: true
        }
    }
} satisfies Prisma.InventoryTransactionInclude;

export const inventoryRepository = {
    async createMissingForActiveProducts(): Promise<void> {
        // Hệ thống quản lý 100% sản phẩm pha chế theo Công thức (Recipe) & Nguyên liệu (Ingredient).
        // Không tự động sinh bản ghi Inventory cho Product.
        return;
    },

    // Physical packaged stock view: active products, plus discontinued products that
    // still hold stock or reservations. Never prepared (recipe) products.
    async findMany(): Promise<InventoryRecord[]> {
        return prisma.inventory.findMany({
            where: {
                product: { requiresRecipe: false },
                OR: [
                    { product: { isActive: true } },
                    { quantity: { gt: 0 } },
                    { reservedStock: { gt: 0 } }
                ]
            },
            include: inventoryInclude,
            orderBy: {
                updatedAt: 'desc'
            }
        });
    },

    // Default scope stays limited to active products: import, adjustment,
    // reconciliation, threshold and suggestion callers depend on it.
    // 'physical' is read-only detail access for packaged stock of discontinued products.
    async findById(id: string, scope: 'active' | 'physical' = 'active'): Promise<InventoryRecord | null> {
        return prisma.inventory.findFirst({
            where: {
                id,
                product: scope === 'physical' ? { requiresRecipe: false } : { isActive: true }
            },
            include: inventoryInclude
        });
    },

    async findTransactions(): Promise<InventoryTransactionRecord[]> {
        const txns = await prisma.inventoryTransaction.findMany({
            include: transactionInclude,
            orderBy: {
                createdAt: 'desc'
            }
        });

        const productIds = Array.from(new Set(txns.map((t) => t.productId).filter((id): id is string => Boolean(id))));
        const products = productIds.length > 0
            ? await prisma.product.findMany({ where: { id: { in: productIds } } })
            : [];
        const productById = new Map(products.map((p) => [p.id, p]));

        return txns.map((t) => ({
            ...t,
            product: t.productId ? productById.get(t.productId) ?? null : null,
            user: t.performedByUser ?? null
        }));
    },

    async importStock(inventory: InventoryRecord, quantity: number, actualCost: Prisma.Decimal, eventId: string,
        note: string | null, userId: string, batchCode?: string, expirationDate?: string
    ): Promise<{ inventory: InventoryRecord; replayed: boolean }> {
        assertStockDelta(quantity, true);
        const expiry = expirationDate ? new Date(expirationDate) : null;
        const datePart = expirationDate?.slice(0, 10);
        const day = new Date(String(datePart) + 'T00:00:00Z');
        if (!expiry || !Number.isFinite(expiry.getTime()) || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(expirationDate ?? '') ||
            !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== datePart) {
            throw new HttpError(400, 'Ngày hết hạn của lô không hợp lệ.');
        }
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const totalCost = roundMoney2(actualCost);
            const unitCost = roundCost4(actualCost.div(quantity));
            if (!actualCost.isFinite() || actualCost.lt(0) || totalCost.gte('1e12')) {
                throw new HttpError(400, 'Chi phí nhập không hợp lệ.');
            }
            // Lock the aggregate before batch reads/writes, matching order/receipt write order.
            await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${inventory.id} FOR UPDATE`;
            const current = await tx.inventory.findUnique({
                where: { id: inventory.id },
                include: inventoryInclude
            });
            if (!current) throw new HttpError(404, 'Không tìm thấy tồn kho.');
            if (current.product.requiresRecipe !== false) {
                throw new HttpError(400, 'Chỉ sản phẩm đóng gói (không cần công thức) mới được phép nhập kho thành phẩm.');
            }
            const idempotencyKey = 'inventory-import:' + eventId;
            const previous = await tx.inventoryTransaction.findUnique({
                where: { idempotencyKey }, include: { legacyBatch: true }
            });
            if (previous) {
                if (previous.performedBy !== userId || previous.legacyBatch?.inventoryId !== current.id ||
                    !previous.quantity.equals(quantity) || !previous.unitCost.equals(unitCost) ||
                    !previous.totalCost.equals(totalCost) || previous.reason !== note ||
                    previous.legacyBatch.expirationDate?.getTime() !== expiry.getTime() ||
                    (batchCode?.trim() && previous.legacyBatch.batchCode !== batchCode.trim())) {
                    throw new HttpError(409, 'Mã yêu cầu đã dùng cho lần nhập khác.');
                }
                return { inventory: current, replayed: true };
            }
            if (expiry.getTime() <= Date.now()) throw new HttpError(400, 'Lô nhập đã hết hạn.');
            if (current.quantity + quantity > 2147483647) throw new HttpError(400, 'Tồn kho vượt giới hạn.');
            const costPrice = calculateMovingAverageCost(current.quantity, current.product.costPrice, quantity, actualCost.div(quantity));
            const finalBatchCode = batchCode?.trim() || `${current.productId.slice(0, 8)}-${Date.now()}`;
            if (await tx.inventoryBatch.findFirst({ where: { inventoryId: current.id, batchCode: finalBatchCode } })) {
                throw new HttpError(409, 'Mã lô đã tồn tại trong kho.');
            }
            await tx.inventory.update({
                where: { id: inventory.id },
                data: {
                    quantity: { increment: quantity }
                }
            });

            await tx.product.update({ where: { id: current.productId, requiresRecipe: false }, data: { costPrice } });
            const batch = await tx.inventoryBatch.create({
                data: {
                    inventoryId: current.id,
                    batchCode: finalBatchCode,
                    quantity,
                    expirationDate: expiry
                }
            });

            await tx.inventoryTransaction.create({
                data: {
                    productId: current.productId,
                    performedBy: userId,
                    type: InventoryTransactionType.IMPORT,
                    quantity,
                    unitCost, totalCost, idempotencyKey,
                    referenceType: 'InventoryImport',
                    referenceId: eventId,
                    reason: note,
                    legacyBatchId: batch.id
                }
            });

            const updatedInventory = await tx.inventory.findUnique({
                where: { id: inventory.id },
                include: inventoryInclude
            });

            if (!updatedInventory) {
                throw new Error('Inventory update failed.');
            }

            return { inventory: updatedInventory, replayed: false };
        });
    },

    async adjustStock(inventory: InventoryRecord, quantity: number, note: string | null, userId: string, batchId?: string, eventId?: string,
        reconciliation?: { requestKey: string; expectedQuantity: number; expectedUpdatedAt: string }): Promise<{ inventory: InventoryRecord; replayed: boolean }> {
        assertStockDelta(quantity);
        if (!batchId) {
            throw new HttpError(409, 'Cần chọn lô để điều chỉnh; tồn kho không có lô cần được đối soát trước.');
        }
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${inventory.id} FOR UPDATE`;
            const current = await tx.inventory.findUnique({ where: { id: inventory.id }, include: inventoryInclude });
            if (!current) throw new HttpError(404, 'Không tìm thấy tồn kho.');
            if (current.product.requiresRecipe !== false) {
                throw new HttpError(400, 'Chỉ sản phẩm đóng gói (không cần công thức) mới được phép điều chỉnh tồn kho thành phẩm.');
            }
            if (reconciliation) {
                const prior = await tx.inventoryTransaction.findUnique({ where: { idempotencyKey: reconciliation.requestKey } });
                if (prior) {
                    if (prior.referenceId !== eventId || prior.productId !== current.productId ||
                        prior.legacyBatchId !== batchId || prior.performedBy !== userId) {
                        throw new HttpError(409, 'Mã yêu cầu đã được sử dụng cho nội dung khác.');
                    }
                    return { inventory: current, replayed: true };
                }
                if (current.product.requiresRecipe !== false || !current.product.isActive || current.product.deletedAt) {
                    throw new HttpError(409, 'Chỉ đối chiếu sản phẩm đóng gói quản lý tồn trực tiếp.');
                }
                if (current.updatedAt.toISOString() !== reconciliation.expectedUpdatedAt ||
                    (current.batches ?? []).reduce((sum, row) => sum + row.quantity, 0) !== current.quantity) {
                    throw new HttpError(409, 'Tồn kho đã thay đổi hoặc không khớp tổng lô. Hãy tải lại và kiểm đếm.');
                }
            }
            const batch = await tx.inventoryBatch.findFirst({ where: { id: batchId, inventoryId: current.id } });
            if (!batch) throw new HttpError(400, 'Lô không thuộc tồn kho cần điều chỉnh.');
            if (reconciliation && batch.quantity !== reconciliation.expectedQuantity) {
                throw new HttpError(409, 'Tồn lô đã thay đổi. Hãy kiểm đếm lại.');
            }
            if (!Number.isFinite(new Date(batch.expirationDate).getTime()) || new Date(batch.expirationDate).getTime() <= Date.now()) {
                throw new HttpError(409, 'Lô đã hết hạn hoặc không có hạn hợp lệ; cần đối soát riêng.');
            }
            if (current.quantity + quantity < current.reservedStock || current.quantity + quantity < 0 || batch.quantity + quantity < 0) {
                throw new HttpError(409, 'Điều chỉnh vượt tồn kho khả dụng hoặc số lượng của lô.');
            }
            if (reconciliation && (current.batches ?? []).filter(row => row.expirationDate.getTime() > Date.now())
                .reduce((sum, row) => sum + row.quantity, 0) + quantity < current.reservedStock) {
                throw new HttpError(409, 'Điều chỉnh làm thiếu hàng đang giữ cho đơn.');
            }

            // Evaluate reservation protection in the UPDATE as well as under the row lock.
            const changed = await tx.$executeRaw`
                UPDATE "Inventory" SET "quantity" = "quantity" + ${quantity}, "updatedAt" = NOW()
                WHERE "id" = ${current.id}
                  AND "quantity" + ${quantity} >= "reservedStock"
                  AND "quantity" + ${quantity} >= 0
            `;
            if (changed !== 1) throw new HttpError(409, 'Tồn kho đã thay đổi, vui lòng kiểm tra lại.');
            const changedBatch = await tx.inventoryBatch.updateMany({
                where: { id: batch.id, inventoryId: current.id, quantity: { gte: Math.max(0, -quantity) } },
                data: { quantity: { increment: quantity } }
            });
            if (changedBatch.count !== 1) throw new HttpError(409, 'Lô đã thay đổi, vui lòng kiểm tra lại.');

            await tx.inventoryTransaction.create({
                data: {
                    productId: current.productId,
                    performedBy: userId,
                    type: InventoryTransactionType.ADJUSTMENT,
                    quantity,
                    referenceType: 'InventoryAdjustment',
                    referenceId: eventId,
                    idempotencyKey: reconciliation?.requestKey,
                    reason: note,
                    legacyBatchId: batch.id
                }
            });

            const updatedInventory = await tx.inventory.findUnique({
                where: { id: inventory.id },
                include: inventoryInclude
            });

            if (!updatedInventory) {
                throw new Error('Inventory update failed.');
            }

            return { inventory: updatedInventory, replayed: false };
        });
    },

    async updateThreshold(inventory: InventoryRecord, minThreshold: number): Promise<InventoryRecord> {
        return prisma.inventory.update({
            where: { id: inventory.id },
            data: { minThreshold },
            include: inventoryInclude
        });
    }
};
