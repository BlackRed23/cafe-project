import { InventoryTransactionType, Prisma } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { allocateSimulation, isInitiallySellable, type AllocationRequest, type SaleCandidate, type SimulationDay } from './simulation-allocation';
export type { SimulationDay } from './simulation-allocation';

const inventoryInclude = { product: true } satisfies Prisma.InventoryInclude;
export type SaleInventoryRecord = Prisma.InventoryGetPayload<{ include: typeof inventoryInclude }>;
export type SalePlan = { inventory: SaleInventoryRecord; decrease: number; groupId?: string };
const RESTORE_LOOKBACK_DAYS = 7;
const BATCH_TX_CHUNK_SIZE = 25;

const restoreMarker = (transactionId: string) => `[restore-of:${transactionId}]`;
const restoreBatchMarker = (batchId: string) => `[restore-batch:${batchId}]`;

export type RestoredSaleRecord = {
    coveredTransactionIds?: string[];
    transactionId: string;
    restoreTransactionId: string;
    productId: string;
    inventoryId: string;
    productName: string;
    productSku: string;
    unit: string;
    productIsActive: boolean;
    stockKind: 'PRODUCT' | 'INGREDIENT';
    ingredientIds: string[];
    ledgerCount: number;
    decreasedQuantity: number;
    stockBeforeRestore: number;
    restoredStock: number;
    restored: true;
};

export type RestoreBatchFailure = {
    transactionId: string;
    statusCode: number;
    error: string;
};

export type RestoreBatchRepositoryResult = {
    batchId: string;
    requestedCount: number;
    succeededCount: number;
    failedCount: number;
    totalRestoredQuantity: number;
    ledgerCount: number;
    restored: RestoredSaleRecord[];
    failed: RestoreBatchFailure[];
    affectedProductIds: string[];
    affectedIngredientIds: string[];
};

async function restoreSingleTransactionInTx(
    tx: Prisma.TransactionClient,
    transactionId: string,
    userId: string,
    batchId?: string
): Promise<RestoredSaleRecord> {
    const batchSuffix = batchId ? ` ${restoreBatchMarker(batchId)}` : '';
    const originalTransaction = await tx.inventoryTransaction.findUnique({
        where: { id: transactionId }
    });

    if (!originalTransaction || !originalTransaction.productId) {
        throw new HttpError(404, 'Simulation transaction not found.');
    }

    if (originalTransaction.type !== InventoryTransactionType.SIMULATE_SALE || Number(originalTransaction.quantity) >= 0) {
        throw new HttpError(400, 'Transaction is not a valid simulate sale transaction.');
    }

    if (originalTransaction.ingredientId) {
        const lockKey = originalTransaction.referenceType === 'SimulateSaleRecipe' && originalTransaction.referenceId
            ? `sim-restore-group:${originalTransaction.productId}:${originalTransaction.referenceId}`
            : `sim-restore:${originalTransaction.id}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))::text`;
        const marker = restoreMarker(originalTransaction.id);
        const existingRestore = await tx.inventoryTransaction.findFirst({
            where: {
                productId: originalTransaction.productId,
                type: InventoryTransactionType.ADJUSTMENT,
                reason: { contains: marker }
            }
        });
        if (existingRestore) {
            throw new HttpError(409, 'Mô phỏng này đã được khôi phục trước đó.');
        }

        const groupTxns = originalTransaction.referenceId
            ? await tx.inventoryTransaction.findMany({
                where: {
                    referenceType: 'SimulateSaleRecipe',
                    referenceId: originalTransaction.referenceId,
                    productId: originalTransaction.productId,
                    type: InventoryTransactionType.SIMULATE_SALE
                }
            })
            : [originalTransaction];

        let lastRestoreTxnId = '';
        let ledgerCount = 0;
        const restoredIngredientIdSet = new Set<string>();
        for (const gTxn of groupTxns) {
            if (!gTxn.ingredientId) continue;
            const gMarker = restoreMarker(gTxn.id);
            const gRestoredQty = Math.abs(Number(gTxn.quantity));
            if (gTxn.batchId) {
                const batchExists = await tx.ingredientBatch.findFirst({
                    where: { id: gTxn.batchId, ingredientId: gTxn.ingredientId },
                    select: { id: true }
                });
                if (!batchExists) {
                    throw new HttpError(409, 'Không tìm thấy lô nguyên liệu nguồn để khôi phục.');
                }
                await tx.ingredientBatch.update({
                    where: { id: gTxn.batchId },
                    data: { quantityRemaining: { increment: gRestoredQty } }
                });
            }
            await tx.ingredient.update({
                where: { id: gTxn.ingredientId },
                data: { quantity: { increment: gRestoredQty }, rowVersion: { increment: 1 } }
            });
            const rTxn = await tx.inventoryTransaction.create({
                data: {
                    productId: gTxn.productId,
                    ingredientId: gTxn.ingredientId,
                    batchId: gTxn.batchId,
                    performedBy: userId,
                    type: InventoryTransactionType.ADJUSTMENT,
                    quantity: gRestoredQty,
                    referenceType: 'SimulationRestore', referenceId: gTxn.id,
                    reason: `Khôi phục mô phỏng bán ${gMarker}${gTxn.id !== originalTransaction.id ? ` ${marker}` : ''}${batchSuffix}`
                }
            });
            restoredIngredientIdSet.add(gTxn.ingredientId);
            ledgerCount += 1;
            lastRestoreTxnId = rTxn.id;
        }

        const cupsMatch = /\[sim-cups:(\d+)\]/.exec(originalTransaction.reason || '');
        const cupsRestored = cupsMatch ? Number(cupsMatch[1]) : Math.abs(Number(originalTransaction.quantity));
        const product = await tx.product.findUnique({
            where: { id: originalTransaction.productId },
            include: {
                recipes: {
                    where: { isActive: true },
                    include: { ingredients: { include: { ingredient: true } } },
                    take: 1
                }
            }
        });
        const activeRecipe = product?.recipes?.[0];
        const restoredStock =
            activeRecipe && activeRecipe.ingredients.length > 0
                ? Math.max(
                    0,
                    Math.min(
                        ...activeRecipe.ingredients.map((ri) => {
                            const req = Number(ri.quantityBase || 0);
                            if (req <= 0) return 999999;
                            const avail = Math.max(0, Number(ri.ingredient?.quantity || 0) - Number(ri.ingredient?.reserved || 0));
                            return Math.floor(avail / req);
                        })
                    )
                )
                : cupsRestored;

        return {
            transactionId: originalTransaction.id,
            restoreTransactionId: lastRestoreTxnId,
            productId: originalTransaction.productId,
            inventoryId: originalTransaction.productId,
            productName: product?.name ?? 'Sản phẩm pha chế',
            productSku: product?.sku ?? '',
            unit: product?.servingUnit || 'Ly',
            productIsActive: Boolean(product?.isActive && !product?.deletedAt),
            stockKind: 'INGREDIENT' as const,
            ingredientIds: [...restoredIngredientIdSet].sort(),
            ledgerCount,
            decreasedQuantity: cupsRestored,
            stockBeforeRestore: Math.max(0, restoredStock - cupsRestored),
            restoredStock,
            restored: true as const
        };
    }

    const target = await tx.inventory.findUnique({ where: { productId: originalTransaction.productId } });
    if (!target) throw new HttpError(404, 'Inventory not found.');
    await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${target.id} FOR UPDATE`;
    const marker = restoreMarker(originalTransaction.id);
    const existingRestore = await tx.inventoryTransaction.findFirst({
        where: {
            productId: originalTransaction.productId,
            type: InventoryTransactionType.ADJUSTMENT,
            referenceType: 'SimulationRestore',
            reason: { contains: marker }
        }
    });

    if (existingRestore) {
        throw new HttpError(409, 'Mô phỏng này đã được khôi phục trước đó.');
    }

    const groupTxns = originalTransaction.referenceType === 'SimulateSaleProduct' && originalTransaction.referenceId
        ? await tx.inventoryTransaction.findMany({
            where: {
                referenceType: 'SimulateSaleProduct',
                referenceId: originalTransaction.referenceId,
                productId: originalTransaction.productId,
                type: InventoryTransactionType.SIMULATE_SALE,
                quantity: { lt: 0 }
            },
            orderBy: { createdAt: 'asc' }
        })
        : [originalTransaction];

    const inventory = await tx.inventory.findUnique({
        where: { productId: originalTransaction.productId },
        include: inventoryInclude
    });

    if (!inventory) {
        throw new HttpError(404, 'Inventory not found for simulation transaction.');
    }

    const unrestoredGroupTxns = [];
    for (const gTxn of groupTxns) {
        const gMarker = restoreMarker(gTxn.id);
        const alreadyRestored = await tx.inventoryTransaction.findFirst({
            where: {
                productId: gTxn.productId!,
                type: InventoryTransactionType.ADJUSTMENT,
                referenceType: 'SimulationRestore',
                reason: { contains: gMarker }
            },
            select: { id: true }
        });
        if (!alreadyRestored) unrestoredGroupTxns.push(gTxn);
    }

    if (!unrestoredGroupTxns.length) {
        throw new HttpError(409, 'Mô phỏng này đã được khôi phục trước đó.');
    }

    const stockBeforeRestore = inventory.quantity;
    let totalRestoredQty = 0;
    let lastRestoreTxnId = '';
    let ledgerCount = 0;

    for (const gTxn of unrestoredGroupTxns) {
        const gMarker = restoreMarker(gTxn.id);
        const sourceBatchId = gTxn.legacyBatchId ?? gTxn.batchId;
        if (!sourceBatchId) throw new HttpError(409, 'Mô phỏng không có lô nguồn cần được đối soát, không tự tạo lô.');
        const batch = await tx.inventoryBatch.findFirst({ where: { id: sourceBatchId, inventoryId: target.id } });
        if (!batch) throw new HttpError(409, 'Không tìm thấy lô nguồn để khôi phục.');

        const gRestoredQty = Math.abs(Number(gTxn.quantity));
        await tx.inventoryBatch.update({ where: { id: batch.id }, data: { quantity: { increment: gRestoredQty } } });
        const restoreTransaction = await tx.inventoryTransaction.create({
            data: {
                productId: originalTransaction.productId,
                performedBy: userId,
                type: InventoryTransactionType.ADJUSTMENT,
                quantity: gRestoredQty,
                legacyBatchId: batch.id,
                referenceType: 'SimulationRestore',
                referenceId: gTxn.id,
                reason: `Khôi phục mô phỏng bán ${gMarker}${gTxn.id !== originalTransaction.id ? ` ${marker}` : ''}${batchSuffix}`
            }
        });
        totalRestoredQty += gRestoredQty;
        ledgerCount += 1;
        lastRestoreTxnId = restoreTransaction.id;
    }

    await tx.inventory.update({
        where: { id: inventory.id },
        data: { quantity: { increment: totalRestoredQty } }
    });

    const restoredStock = stockBeforeRestore + totalRestoredQty;

    return {
        transactionId: originalTransaction.id,
        restoreTransactionId: lastRestoreTxnId,
        productId: inventory.productId,
        inventoryId: inventory.id,
        productName: inventory.product.name,
        productSku: inventory.product.sku,
        unit: inventory.unit || inventory.product.servingUnit || 'đơn vị',
        productIsActive: Boolean(inventory.product.isActive && !inventory.product.deletedAt),
        stockKind: 'PRODUCT' as const,
        ingredientIds: [],
        ledgerCount,
        decreasedQuantity: totalRestoredQty,
        stockBeforeRestore,
        restoredStock,
        restored: true as const
    };
}

export const simulateSaleRepository = {
    // The simulation is an administrative data tool, not an Agent workflow.
    // All days are applied atomically; actual timestamps remain truthful.
    async applyScenario(days: SimulationDay[], scenarioId: string, note: string | null, userId: string) {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const productIds = [...new Set(days.flatMap(day => day.items.map(item => item.productId)))].sort();
            const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
                SELECT id FROM "Product" WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR SHARE
            `);
            if (locked.length !== productIds.length) throw new HttpError(404, 'Không tìm thấy sản phẩm mô phỏng.');
            const products = await tx.product.findMany({
                where: { id: { in: productIds }, isActive: true, deletedAt: null, pendingDeleteUntil: null },
                include: { inventory: { include: inventoryInclude } }
            });
            const byId = new Map(products.map(product => [product.id, product]));
            if (products.length !== productIds.length || products.some(product => product.requiresRecipe === null)) {
                throw new HttpError(409, 'Sản phẩm không khả dụng hoặc chưa phân loại pha chế/đóng gói.');
            }
            const results = [];
            for (const [dayIndex, day] of days.entries()) {
                const affectedProducts = [];
                for (const [itemIndex, item] of day.items.entries()) {
                    const product = byId.get(item.productId)!;
                    const groupId = `${scenarioId}:${dayIndex}:${itemIndex}`;
                    const dayNote = `[sim-scenario:${scenarioId}] [sim-date:${day.date}]${note ? ' ' + note : ''}`;
                    if (product.requiresRecipe === true) {
                        const rows = await this.applyRecipeSale([{ productId: item.productId, decrease: item.quantity, groupId }], dayNote, userId, tx);
                        affectedProducts.push(...rows.map(row => ({ ...row, stockKind: 'INGREDIENT' as const, simulatedDate: day.date })));
                    } else {
                        if (!product.inventory) throw new HttpError(409, `Sản phẩm đóng gói "${product.name}" chưa có kho sản phẩm.`);
                        const rows = await this.applySale([{ inventory: product.inventory, decrease: item.quantity, groupId }], dayNote, userId, tx);
                        affectedProducts.push(...rows.map(row => ({ ...row, stockKind: 'PRODUCT' as const, simulatedDate: day.date })));
                    }
                }
                results.push({ date: day.date, affectedProducts });
            }
            return results;
        }, { timeout: 60000 });
    },

    async readSaleSnapshot() {
        // Build a read-only snapshot. Shared ingredients are budgeted across every
        // product and day, not independently by each product's displayed capacity.
        const now = new Date();
        const today = new Date(now);
        today.setHours(0, 0, 0, 0);
        const products = await prisma.product.findMany({
            where: { isActive: true, deletedAt: null, pendingDeleteUntil: null, requiresRecipe: { not: null } },
            select: {
                id: true,
                name: true,
                servingUnit: true,
                requiresRecipe: true,
                inventory: {
                    select: {
                        quantity: true, reservedStock: true, batches: {
                            where: { quantity: { gt: 0 }, expirationDate: { gte: today } },
                            select: { quantity: true }
                        }
                    }
                },
                recipes: {
                    where: { isActive: true }, select: {
                        yieldQuantity: true, effectiveFrom: true, effectiveTo: true,
                        ingredients: {
                            select: {
                                quantityBase: true, isOptional: true, ingredient: {
                                    select: {
                                        id: true, isActive: true, deletedAt: true, quantity: true, reserved: true, batches: {
                                            where: {
                                                qualityStatus: 'AVAILABLE', quantityRemaining: { gt: 0 },
                                                OR: [{ expirationDate: null }, { expirationDate: { gt: now } }]
                                            },
                                            select: { quantityRemaining: true }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });
        const remaining = new Map<string, number>();
        const candidates: SaleCandidate[] = [];
        for (const product of products) {
            const candidate: SaleCandidate = { productId: product.id, needs: [] };
            candidates.push(candidate);
            if (product.requiresRecipe === false && product.inventory) {
                const inv = product.inventory;
                const key = 'p:' + product.id;
                remaining.set(key, Math.max(0, Math.min(inv.quantity, inv.batches.reduce((sum, batch) => sum + batch.quantity, 0)) - inv.reservedStock));
                candidate.needs = [{ key, perUnit: 1 }];
            } else if (product.requiresRecipe === true && product.recipes.length === 1) {
                const recipe = product.recipes[0]!;
                const yieldQty = Number(recipe.yieldQuantity);
                if (yieldQty <= 0 || recipe.effectiveFrom > now || (recipe.effectiveTo && recipe.effectiveTo <= now) ||
                    recipe.ingredients.some(line => Number(line.quantityBase) <= 0 || !line.ingredient.isActive || line.ingredient.deletedAt)) continue;
                const needs = recipe.ingredients.filter(line => !line.isOptional).map(line => {
                    const ingredient = line.ingredient;
                    const key = 'i:' + ingredient.id;
                    remaining.set(key, Math.max(0, Math.min(Number(ingredient.quantity),
                        ingredient.batches.reduce((sum, batch) => sum + Number(batch.quantityRemaining), 0)) - Number(ingredient.reserved)));
                    return { key, perUnit: Number(line.quantityBase) / yieldQty };
                });
                candidate.needs = needs;
            }
        }
        const eligible = new Set(candidates.filter(candidate => isInitiallySellable(candidate, remaining)).map(candidate => candidate.productId));
        return {
            candidates: candidates.filter(candidate => eligible.has(candidate.productId)),
            remaining,
            products: products.filter(product => eligible.has(product.id)).map(product => ({
                id: product.id, name: product.name, unit: product.servingUnit,
                requiresRecipe: product.requiresRecipe === true
            }))
        };
    },

    async findSellableProducts() {
        return (await this.readSaleSnapshot()).products;
    },

    async previewAllocation(dates: string[], request: AllocationRequest) {
        const { candidates, remaining } = await this.readSaleSnapshot();
        if ('items' in request) {
            const eligible = new Set(candidates.map(candidate => candidate.productId));
            if (request.items.some(item => !eligible.has(item.productId))) {
                throw new HttpError(409, 'Có sản phẩm không còn đủ điều kiện bán. Vui lòng tải lại danh sách sản phẩm.');
            }
        } else if (request.productCount > candidates.length) {
            throw new HttpError(409, `Hiện chỉ có ${candidates.length} sản phẩm đủ điều kiện bán. Vui lòng tải lại danh sách và chọn số lượng phù hợp.`);
        }
        return allocateSimulation(dates, candidates, remaining, request);
    },

    async findInventories(): Promise<SaleInventoryRecord[]> { return prisma.inventory.findMany({ where: { product: { isActive: true } }, include: inventoryInclude }); },
    async findInventoryByProductId(productId: string): Promise<SaleInventoryRecord | null> {
        return prisma.inventory.findUnique({ where: { productId }, include: inventoryInclude });
    },
    async applyProductSale(inventory: SaleInventoryRecord, quantity: number, note: string | null, userId: string) {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            if (!Number.isInteger(quantity) || quantity <= 0) throw new HttpError(400, 'Số lượng mô phỏng phải là số nguyên dương.');
            await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${inventory.id} FOR UPDATE`;
            const current = await tx.inventory.findUnique({ where: { id: inventory.id }, include: inventoryInclude });
            if (!current) throw new HttpError(404, 'Inventory not found for selected product.');

            const previousQuantity = current.quantity;
            if (previousQuantity - current.reservedStock < quantity) {
                throw new HttpError(400, `Not enough inventory for ${current.product.name}. Current stock: ${previousQuantity}, requested: ${quantity}.`);
            }

            const newQuantity = previousQuantity - quantity;

            await tx.inventory.update({ where: { id: current.id }, data: { quantity: { decrement: quantity } } });

            const batches = await tx.inventoryBatch.findMany({
                where: { inventoryId: current.id, quantity: { gt: 0 }, expirationDate: { gte: startOfToday } },
                orderBy: { expirationDate: 'asc' }
            });

            const totalSellable = batches.reduce((sum: number, b) => sum + b.quantity, 0);
            if (totalSellable < quantity) {
                throw new HttpError(400, `Không đủ lô hàng còn hạn để mô phỏng. Yêu cầu: ${quantity}, Có thể xuất: ${totalSellable}.`);
            }

            let remainingToDeduct = quantity;
            const deductionTransactions = [];

            for (const batch of batches) {
                if (remainingToDeduct <= 0) break;
                const deduction = Math.min(batch.quantity, remainingToDeduct);
                await tx.inventoryBatch.update({
                    where: { id: batch.id },
                    data: { quantity: { decrement: deduction } }
                });

                const txn = await tx.inventoryTransaction.create({
                    data: { productId: current.productId, performedBy: userId, type: InventoryTransactionType.SIMULATE_SALE, quantity: -deduction, reason: note ?? 'Simulate sale', legacyBatchId: batch.id }
                });
                deductionTransactions.push(txn);
                remainingToDeduct -= deduction;
            }

            if (deductionTransactions.length === 0) {
                throw new HttpError(400, 'Không tạo được giao dịch nào cho mô phỏng.');
            }
            const lastTransactionId = deductionTransactions[deductionTransactions.length - 1].id;

            return {
                productId: current.productId,
                inventoryId: current.id,
                transactionId: lastTransactionId,
                productName: current.product.name,
                stockBefore: previousQuantity,
                stockAfter: newQuantity,
                minThreshold: current.minThreshold,
                decreasedQuantity: quantity
            };
        });
    },
    async applySale(plans: SalePlan[], note: string | null, userId: string, existingTx?: Prisma.TransactionClient) {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const work = async (tx: Prisma.TransactionClient) => {
            const affected = [];
            for (const plan of [...plans].sort((a, b) => a.inventory.id.localeCompare(b.inventory.id))) {
                if (!Number.isInteger(plan.decrease) || plan.decrease <= 0) throw new HttpError(400, 'Số lượng mô phỏng phải là số nguyên dương.');
                await tx.$queryRaw`SELECT "id" FROM "Inventory" WHERE "id" = ${plan.inventory.id} FOR UPDATE`;
                const current = await tx.inventory.findUnique({ where: { id: plan.inventory.id } });
                if (!current) throw new HttpError(404, 'Inventory not found.');
                const previousQuantity = current.quantity;
                const decreaseQuantity = plan.decrease;
                if (previousQuantity - current.reservedStock < decreaseQuantity) throw new HttpError(409, 'Mô phỏng vượt tồn kho khả dụng.');
                const newQuantity = previousQuantity - decreaseQuantity;
                await tx.inventory.update({ where: { id: plan.inventory.id }, data: { quantity: { decrement: decreaseQuantity } } });
                // truy vấn để lấy sản phần có hạn sử dụng gần hết thì bán trước hết hạn thì sẽ không bản
                const batches = await tx.inventoryBatch.findMany({
                    where: {
                        inventoryId: plan.inventory.id, // lấy đúng lô thuộc kho sẳn phẳm đang bán
                        quantity: { gt: 0 },
                        expirationDate: { gte: startOfToday }
                    },// loại bỏ lô hàng trước ngày hiện tại
                    orderBy: { expirationDate: 'asc' } // ưu tiên có sản phẩm gần nhất
                });
                /*SELECT *
                FROM "InventoryBatch"
                WHERE "inventoryId" = :inventoryId
                  AND "quantity" > 0
                  AND "expirationDate" >= :startOfToday
                ORDER BY "expirationDate" ASC; */

                const totalSellable = batches.reduce((sum: number, b) => sum + b.quantity, 0);
                if (totalSellable - current.reservedStock < decreaseQuantity) {
                    throw new HttpError(400, `Không đủ lô hàng còn hạn. Yêu cầu: ${decreaseQuantity}, Có thể xuất: ${totalSellable}.`);
                }

                let remainingToDeduct = decreaseQuantity;
                const deductionTransactions = [];
                // duyệt lại tưng lô đã được xắp sếp
                for (const batch of batches) {
                    if (remainingToDeduct <= 0) break;
                    const deduction = Math.min(batch.quantity, remainingToDeduct);
                    await tx.inventoryBatch.update({
                        where: { id: batch.id },
                        data: { quantity: { decrement: deduction } }
                    });

                    const txn = await tx.inventoryTransaction.create({
                        data: {
                            productId: plan.inventory.productId, performedBy: userId, type: InventoryTransactionType.SIMULATE_SALE, quantity: -deduction, reason: note ?? 'Simulate sale', legacyBatchId: batch.id,
                            ...(plan.groupId ? { referenceType: 'SimulateSaleProduct', referenceId: plan.groupId } : {})
                        }
                    });
                    deductionTransactions.push(txn);
                    remainingToDeduct -= deduction;
                }

                if (deductionTransactions.length === 0) {
                    throw new HttpError(400, 'Không tạo được giao dịch nào cho mô phỏng.');
                }
                const lastTransactionId = deductionTransactions[deductionTransactions.length - 1].id;

                affected.push({
                    productId: plan.inventory.productId,
                    inventoryId: plan.inventory.id,
                    transactionId: lastTransactionId,
                    productName: plan.inventory.product.name,
                    stockBefore: previousQuantity,
                    previousQuantity,
                    decreasedQuantity: decreaseQuantity,
                    stockAfter: newQuantity,
                    newQuantity,
                    minThreshold: current.minThreshold
                });
            }
            return affected;
        };
        return existingTx ? work(existingTx) : prisma.$transaction(work);
    },
    async restoreSale(transactionId: string, userId: string) {
        return prisma.$transaction(
            (tx: Prisma.TransactionClient) => restoreSingleTransactionInTx(tx, transactionId, userId),
            { timeout: 15000 }
        );
    },
    async restoreSalesBatch(
        input: { transactionIds?: string[]; scenarioId?: string },
        userId: string,
        batchId: string
    ): Promise<RestoreBatchRepositoryResult> {
        const requestedIds: string[] = [];
        if (input.transactionIds?.length) {
            const seen = new Set<string>();
            for (const rawId of input.transactionIds) {
                const trimmed = rawId.trim();
                if (!trimmed || seen.has(trimmed)) continue;
                seen.add(trimmed);
                requestedIds.push(trimmed);
            }
        } else if (input.scenarioId?.trim()) {
            const scenarioId = input.scenarioId.trim();
            const scenarioTxns = await prisma.inventoryTransaction.findMany({
                where: {
                    type: InventoryTransactionType.SIMULATE_SALE,
                    quantity: { lt: 0 },
                    productId: { not: null },
                    OR: [
                        { referenceId: { startsWith: `${scenarioId}:` } },
                        { reason: { contains: `[sim-scenario:${scenarioId}]` } }
                    ]
                },
                orderBy: { createdAt: 'asc' },
                select: { id: true, productId: true, referenceType: true, referenceId: true }
            });
            const seenGroups = new Set<string>();
            for (const txn of scenarioTxns) {
                if ((txn.referenceType === 'SimulateSaleRecipe' || txn.referenceType === 'SimulateSaleProduct') && txn.referenceId && txn.productId) {
                    const groupKey = `${txn.referenceType}:${txn.productId}:${txn.referenceId}`;
                    if (seenGroups.has(groupKey)) continue;
                    seenGroups.add(groupKey);
                }
                requestedIds.push(txn.id);
            }
        }

        // Canonicalize explicit FEFO selections before splitting into transactions.
        const covered = new Map<string, string[]>();
        if (input.transactionIds && requestedIds.length > 1) {
            const selected = await prisma.inventoryTransaction.findMany({
                where: { id: { in: requestedIds }, type: InventoryTransactionType.SIMULATE_SALE, quantity: { lt: 0 } },
                select: { id: true, productId: true, referenceType: true, referenceId: true }
            });
            const byId = new Map(selected.map(row => [row.id, row]));
            const groups = new Map<string, string[]>();
            for (const id of requestedIds) {
                const row = byId.get(id);
                const key = row?.productId && row.referenceId &&
                    (row.referenceType === 'SimulateSaleRecipe' || row.referenceType === 'SimulateSaleProduct')
                    ? JSON.stringify([row.referenceType, row.productId, row.referenceId]) : id;
                const ids = groups.get(key) ?? [];
                ids.push(id);
                groups.set(key, ids);
            }
            requestedIds.length = 0;
            for (const ids of groups.values()) {
                requestedIds.push(ids[0]!);
                covered.set(ids[0]!, ids);
            }
        }
        if (!requestedIds.length) {
            throw new HttpError(404, 'Không tìm thấy giao dịch mô phỏng hợp lệ để khôi phục.');
        }

        const restored: RestoredSaleRecord[] = [];
        const failed: RestoreBatchFailure[] = [];

        for (let offset = 0; offset < requestedIds.length; offset += BATCH_TX_CHUNK_SIZE) {
            const chunk = requestedIds.slice(offset, offset + BATCH_TX_CHUNK_SIZE);
            try {
                const chunkResults = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
                    const rows: RestoredSaleRecord[] = [];
                    for (const txnId of chunk) {
                        rows.push(await restoreSingleTransactionInTx(tx, txnId, userId, batchId));
                    }
                    return rows;
                }, { timeout: 30000 });
                restored.push(...chunkResults);
            } catch (chunkError) {
                // If an atomic chunk hits a per-item business error (e.g. already restored or missing lot),
                // fall back to isolated per-item transactions so valid items commit and failures are reported clearly.
                if (!(chunkError instanceof HttpError)) {
                    throw chunkError;
                }
                for (const txnId of chunk) {
                    try {
                        const row = await prisma.$transaction(
                            (tx: Prisma.TransactionClient) => restoreSingleTransactionInTx(tx, txnId, userId, batchId),
                            { timeout: 15000 }
                        );
                        restored.push(row);
                    } catch (itemError) {
                        if (itemError instanceof HttpError) {
                            failed.push({
                                transactionId: txnId,
                                statusCode: itemError.statusCode,
                                error: itemError.message
                            });
                        } else {
                            failed.push({
                                transactionId: txnId,
                                statusCode: 500,
                                error: itemError instanceof Error ? itemError.message : 'Lỗi không xác định khi khôi phục giao dịch.'
                            });
                        }
                    }
                }
            }
        }

        const affectedProductIds = [...new Set(restored.filter(r => r.stockKind === 'PRODUCT').map(r => r.productId))].sort();
        const affectedIngredientIds = [...new Set(restored.flatMap(r => r.ingredientIds))].sort();
        for (const row of restored) row.coveredTransactionIds = covered.get(row.transactionId) ?? [row.transactionId];
        const totalRestoredQuantity = restored.reduce((sum, r) => sum + r.decreasedQuantity, 0);
        const ledgerCount = restored.reduce((sum, r) => sum + r.ledgerCount, 0);

        return {
            batchId,
            requestedCount: requestedIds.length,
            succeededCount: restored.length,
            failedCount: failed.length,
            totalRestoredQuantity,
            ledgerCount,
            restored,
            failed,
            affectedProductIds,
            affectedIngredientIds
        };
    },
    async findRecipeProducts() {
        return prisma.product.findMany({
            where: {
                isActive: true,
                deletedAt: null,
                recipes: { some: { isActive: true } }
            },
            include: {
                recipes: {
                    where: { isActive: true },
                    include: { ingredients: { include: { ingredient: true } } },
                    take: 1
                }
            }
        });
    },
    async findRecipeProductById(productId: string) {
        return prisma.product.findUnique({
            where: { id: productId },
            include: {
                recipes: {
                    where: { isActive: true },
                    include: { ingredients: { include: { ingredient: true } } },
                    take: 1
                }
            }
        });
    },
    async applyRecipeProductSale(productId: string, quantity: number, note: string | null, userId: string) {
        const res = await this.applyRecipeSale([{ productId, decrease: quantity }], note, userId);
        return res[0] ?? null;
    },
    async applyRecipeSale(plans: Array<{ productId: string; decrease: number; groupId?: string }>, note: string | null, userId: string, existingTx?: Prisma.TransactionClient) {
        const work = async (tx: Prisma.TransactionClient) => {
            const affected: Array<{
                productId: string;
                inventoryId: string;
                transactionId: string;
                productName: string;
                stockBefore: number;
                previousQuantity: number;
                decreasedQuantity: number;
                stockAfter: number;
                newQuantity: number;
                ingredientIds: string[];
            }> = [];

            const computeDrinkAvailableCups = (recipe: { yieldQuantity: Prisma.Decimal; ingredients: Array<{ isOptional: boolean; quantityBase: Prisma.Decimal; ingredient?: { quantity: Prisma.Decimal; reserved: Prisma.Decimal } | null }> } | null | undefined): number => {
                if (!recipe || !Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) return 0;
                const capacities = recipe.ingredients.filter(ri => !ri.isOptional).map((ri) => {
                    const req = Number(ri.quantityBase || 0) / Number(recipe.yieldQuantity);
                    if (req <= 0) return 999999;
                    const avail = Math.max(0, Number(ri.ingredient?.quantity || 0) - Number(ri.ingredient?.reserved || 0));
                    return Math.floor(avail / req);
                });
                return capacities.length ? Math.max(0, Math.min(...capacities)) : 0;
            };

            for (const plan of plans) {
                if (!Number.isInteger(plan.decrease) || plan.decrease <= 0) {
                    throw new HttpError(400, 'Số lượng mô phỏng phải là số nguyên dương.');
                }
                const product = await tx.product.findUnique({
                    where: { id: plan.productId },
                    include: {
                        recipes: {
                            where: { isActive: true },
                            include: { ingredients: { include: { ingredient: true } } },
                        }
                    }
                });
                if (!product || !product.isActive || product.deletedAt || product.pendingDeleteUntil || product.requiresRecipe !== true) {
                    throw new HttpError(404, 'Không tìm thấy sản phẩm pha chế đang hoạt động.');
                }
                const recipe = product.recipes?.[0];
                if (!recipe || product.recipes.length !== 1 || !recipe.ingredients.some(ri => !ri.isOptional) ||
                    Number(recipe.yieldQuantity) <= 0 || recipe.effectiveFrom > new Date() ||
                    (recipe.effectiveTo && recipe.effectiveTo <= new Date()) ||
                    recipe.ingredients.some(ri => Number(ri.quantityBase) <= 0 || !ri.ingredient.isActive || ri.ingredient.deletedAt)) {
                    throw new HttpError(400, `Món "${product.name}" chưa có công thức định mức (Recipe BOM) để mô phỏng trừ kho nguyên liệu.`);
                }

                const stockBefore = computeDrinkAvailableCups(recipe);
                if (stockBefore < plan.decrease) {
                    throw new HttpError(
                        400,
                        `Không đủ tồn kho nguyên liệu để mô phỏng bán "${product.name}". Có thể pha tối đa: ${stockBefore} Ly, yêu cầu: ${plan.decrease} Ly.`
                    );
                }

                const simGroupId = plan.groupId ?? `SIM-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
                let firstTxnId = '';
                const ingredientIds: string[] = [];

                for (const ri of recipe.ingredients.filter(ri => !ri.isOptional).sort((a, b) => a.ingredientId.localeCompare(b.ingredientId))) {
                    const ingId = ri.ingredientId;
                    ingredientIds.push(ingId);
                    const neededBase = Math.round(plan.decrease * Number(ri.quantityBase || 0) / Number(recipe.yieldQuantity) * 1000) / 1000;
                    if (neededBase <= 0) throw new HttpError(409, 'Định mức pha chế không hợp lệ.');

                    await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id" = ${ingId} FOR UPDATE`;
                    const currentIng = await tx.ingredient.findUnique({ where: { id: ingId } });
                    if (!currentIng || !currentIng.isActive || currentIng.deletedAt) {
                        throw new HttpError(404, 'Không tìm thấy nguyên liệu trong kho.');
                    }

                    const availIng = Number(currentIng.quantity) - Number(currentIng.reserved);
                    if (availIng + 1e-6 < neededBase) {
                        throw new HttpError(
                            400,
                            `Nguyên liệu "${currentIng.name}" không đủ tồn khả dụng (cần ${neededBase} ${currentIng.baseUnit}, còn ${availIng} ${currentIng.baseUnit}).`
                        );
                    }

                    const batches = await tx.ingredientBatch.findMany({
                        where: {
                            ingredientId: ingId,
                            qualityStatus: 'AVAILABLE',
                            quantityRemaining: { gt: 0 },
                            OR: [{ expirationDate: null }, { expirationDate: { gt: new Date() } }]
                        },
                        orderBy: [{ expirationDate: 'asc' }, { receivedAt: 'asc' }]
                    });

                    const eligibleQuantity = batches.reduce((sum, batch) => sum + Number(batch.quantityRemaining), 0);
                    if (eligibleQuantity - Number(currentIng.reserved) + 1e-6 < neededBase) {
                        throw new HttpError(400, 'Insufficient usable lots; quarantined, recalled and expired stock cannot be simulated as consumed.');
                    }

                    let remainingToDeduct = neededBase;
                    for (const batch of batches) {
                        if (remainingToDeduct <= 1e-6) break;
                        const batchRem = Number(batch.quantityRemaining);
                        const deduction = Math.min(batchRem, remainingToDeduct);
                        await tx.ingredientBatch.update({
                            where: { id: batch.id },
                            data: { quantityRemaining: { decrement: deduction } }
                        });
                        const txn = await tx.inventoryTransaction.create({
                            data: {
                                productId: product.id,
                                ingredientId: ingId,
                                batchId: batch.id,
                                performedBy: userId,
                                type: InventoryTransactionType.SIMULATE_SALE,
                                quantity: -deduction,
                                unitCost: batch.unitCost,
                                totalCost: Number(batch.unitCost) * deduction,
                                referenceType: 'SimulateSaleRecipe',
                                referenceId: simGroupId,
                                reason: `${note ?? `Mô phỏng bán ${plan.decrease} Ly ${product.name}`} [sim-cups:${plan.decrease}]`
                            }
                        });
                        if (!firstTxnId) firstTxnId = txn.id;
                        remainingToDeduct = Math.round((remainingToDeduct - deduction) * 1000) / 1000;
                    }

                    if (remainingToDeduct > 1e-6) {
                        throw new HttpError(409, 'Usable lot allocation changed; no unbatched stock movement is permitted.');
                    }

                    await tx.ingredient.update({
                        where: { id: ingId },
                        data: {
                            quantity: { decrement: neededBase },
                            rowVersion: { increment: 1 }
                        }
                    });
                }

                const refreshedProduct = await tx.product.findUnique({
                    where: { id: plan.productId },
                    include: {
                        recipes: {
                            where: { isActive: true },
                            include: { ingredients: { include: { ingredient: true } } },
                            take: 1
                        }
                    }
                });
                const stockAfter = computeDrinkAvailableCups(refreshedProduct?.recipes?.[0]);

                affected.push({
                    productId: product.id,
                    inventoryId: product.id,
                    transactionId: firstTxnId,
                    productName: product.name,
                    stockBefore,
                    previousQuantity: stockBefore,
                    decreasedQuantity: plan.decrease,
                    stockAfter,
                    newQuantity: stockAfter,
                    ingredientIds
                });
            }

            return affected;
        };
        return existingTx ? work(existingTx) : prisma.$transaction(work);
    },
    async findPendingRestore(userId: string) {
        const createdAfter = new Date();
        createdAfter.setDate(createdAfter.getDate() - RESTORE_LOOKBACK_DAYS);

        const transactions = await prisma.inventoryTransaction.findMany({
            where: {
                performedBy: userId,
                type: InventoryTransactionType.SIMULATE_SALE,
                quantity: { lt: 0 },
                createdAt: { gte: createdAfter },
                productId: { not: null }
            },
            orderBy: { createdAt: 'desc' },
            take: 100
        });

        const productIds = Array.from(new Set(transactions.map((t) => t.productId).filter((id): id is string => Boolean(id))));
        const products = productIds.length > 0
            ? await prisma.product.findMany({
                where: { id: { in: productIds } },
                include: {
                    inventory: true,
                    recipes: {
                        where: { isActive: true },
                        include: { ingredients: { include: { ingredient: true } } },
                        take: 1
                    }
                }
            })
            : [];
        const productById = new Map(products.map((p) => [p.id, p]));

        const pendingRestores = [];
        const seenRecipeGroups = new Set<string>();

        for (const transaction of transactions) {
            if (!transaction.productId) continue;
            const product = productById.get(transaction.productId);
            if (!product) continue;

            if (transaction.referenceType === 'SimulateSaleRecipe' && transaction.referenceId) {
                const groupKey = `${transaction.productId}:${transaction.referenceId}`;
                if (seenRecipeGroups.has(groupKey)) continue;
                seenRecipeGroups.add(groupKey);
            }

            const marker = restoreMarker(transaction.id);
            const decreasedQuantity = Math.abs(Number(transaction.quantity));
            const existingRestore = await prisma.inventoryTransaction.findFirst({
                where: {
                    productId: transaction.productId,
                    type: InventoryTransactionType.ADJUSTMENT,
                    reason: { contains: marker }
                },
                select: { id: true }
            });

            if (!existingRestore) {
                const cupsMatch = /\[sim-cups:(\d+)\]/.exec(transaction.reason || '');
                const effectiveDecreased = cupsMatch ? Number(cupsMatch[1]) : decreasedQuantity;
                const activeRecipe = product.recipes?.[0];
                const recipeCupsAfter =
                    activeRecipe && activeRecipe.ingredients?.length > 0
                        ? Math.max(
                            0,
                            Math.min(
                                ...activeRecipe.ingredients.map((ri) => {
                                    const req = Number(ri.quantityBase || 0);
                                    if (req <= 0) return 999999;
                                    const avail = Math.max(0, Number(ri.ingredient?.quantity || 0) - Number(ri.ingredient?.reserved || 0));
                                    return Math.floor(avail / req);
                                })
                            )
                        )
                        : undefined;
                const inventory = product.inventory;
                const stockAfter = inventory?.quantity ?? recipeCupsAfter;

                pendingRestores.push({
                    transactionId: transaction.id,
                    inventoryId: inventory?.id ?? product.id,
                    productId: transaction.productId,
                    productName: product.name,
                    stockBefore: typeof stockAfter === 'number' ? stockAfter + effectiveDecreased : undefined,
                    stockAfter,
                    decreasedQuantity: effectiveDecreased,
                    unit: product.servingUnit || 'Ly',
                    createdAt: transaction.createdAt,
                    type: transaction.type,
                    restored: false
                });
            }
        }

        return pendingRestores;
    }
};
