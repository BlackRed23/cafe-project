import {
    ConsumptionStatus,
    InventoryTransactionType,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    Prisma,
    TransactionStatus
} from '@cafe-project/database';
import { prisma, packagedStockBalance } from '@cafe-project/database';
import {
    allocateFifoBatches,
    calculateOrderItemCostSnapshot,
    roundCost4,
    roundMoney2,
    roundQty3,
    toDecimal
} from '../../common/ingredient-cost.utils';
import type { CreateOrderInput, OrderFiltersInput } from './order.validator';
import { detectShippingZone, calculateShippingFee } from './shipping.service';
import { scanCommittedBusinessEvent } from '../agent/agent.client';
import { appendManualPaymentAudit, resolveVietQRPaymentExpireMinutes } from '../payment/payment.repository';
import { HttpError } from '../../common/http-error';
import { submissionOrderId, submissionPaymentId } from './order-submission';

// Share locks serialize acceptance with product deactivation/price updates.
// Stable order prevents deadlocks for carts listing products in different orders.
const lockActiveProducts = async (tx: Prisma.TransactionClient, ids: string[]): Promise<void> => {
    const uniqueIds = Array.from(new Set(ids)).sort();
    const products = await tx.$queryRaw<Array<{ id: string; isActive: boolean; deletedAt: Date | null; requiresRecipe: boolean | null }>>(
        Prisma.sql`SELECT id, "isActive", "deletedAt", "requiresRecipe" FROM "Product"
            WHERE id IN (${Prisma.join(uniqueIds)}) ORDER BY id FOR SHARE`
    );
    if (products.length !== uniqueIds.length || products.some(p => !p.isActive || p.deletedAt)) {
        throw new HttpError(409, 'Product inactive or unavailable. Refresh your cart.');
    }
    for (const product of products) {
        if (product.requiresRecipe === null) {
            throw new HttpError(400, 'Sản phẩm chưa được phân loại kho, không thể tạo đơn hàng.');
        }
        if (product.requiresRecipe === true) {
            const recipes = await tx.recipe.findMany({ where: { productId: product.id, isActive: true },
                include: { ingredients: { include: { ingredient: true } } } });
            const now = new Date();
            if (recipes.length !== 1 || recipes.some(recipe => !recipe.ingredients.some(item => !item.isOptional) || !recipe.yieldQuantity.gt(0) ||
                recipe.effectiveFrom > now || (recipe.effectiveTo !== null && recipe.effectiveTo <= now) ||
                recipe.ingredients.some(item => !item.quantityBase.gt(0) || !item.ingredient.isActive || item.ingredient.deletedAt !== null))) {
                throw new HttpError(400, 'Sản phẩm pha chế chưa có công thức đang hoạt động hợp lệ.');
            }
        }
    }
};

export const orderInclude = {
    user: { select: { id: true, name: true, email: true } },
    items: {
        include: {
            product: true,
            recipe: true,
            toppings: {
                include: {
                    topping: true
                }
            }
        }
    },
    operations: { orderBy: { createdAt: 'asc' } },
    payments: { orderBy: [{ attemptNo: 'desc' }, { createdAt: 'desc' }] }
} satisfies Prisma.OrderInclude;

export type OrderRecord = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export const consumeReservedOrder = async (tx: Prisma.TransactionClient, order: OrderRecord, userId?: string | null): Promise<void> => {
    const now = new Date();
    for (const item of order.items.filter(item => item.consumptionStatus === ConsumptionStatus.PENDING)) {
        if (item.recipeId) {
            // Luồng trừ kho Nguyên liệu theo Recipe + FIFO Batch
            const recipe = await tx.recipe.findUnique({
                where: { id: item.recipeId },
                include: {
                    ingredients: {
                        include: { ingredient: true }
                    }
                }
            });

            if (!recipe) {
                throw new Error(`Không tìm thấy công thức (${item.recipeId}) cho dòng đơn hàng.`);
            }

            const toppingIds = item.toppings.map((t) => t.toppingId);
            const toppingsFull = toppingIds.length > 0
                ? await tx.topping.findMany({
                      where: { id: { in: toppingIds } },
                      include: { ingredients: { include: { ingredient: true } } }
                  })
                : [];
            const toppingById = new Map(toppingsFull.map((t) => [t.id, t]));

            // Never spend another order's pooled reservation or silently rewrite legacy demand.
            const expected = new Map<string, Prisma.Decimal>();
            const add = (id: string, qty: Prisma.Decimal) => expected.set(id, (expected.get(id) ?? new Prisma.Decimal(0)).add(qty));
            for (const ri of recipe.ingredients.filter(ri => !ri.isOptional)) {
                add(ri.ingredientId, roundQty3(ri.quantityBase.mul(item.quantity).div(recipe.yieldQuantity)));
            }
            for (const topping of item.toppings) for (const ti of toppingById.get(topping.toppingId)?.ingredients ?? []) {
                add(ti.ingredientId, roundQty3(ti.quantityBase.mul(topping.quantity)));
            }
            const reserved = new Map<string, Prisma.Decimal>();
            const rows = await tx.inventoryTransaction.findMany({ where: { orderItemId: item.id, type: InventoryTransactionType.RESERVE, ingredientId: { not: null } } });
            for (const row of rows) reserved.set(row.ingredientId!, (reserved.get(row.ingredientId!) ?? new Prisma.Decimal(0)).add(row.quantity));
            if (expected.size !== reserved.size || [...expected].some(([id, qty]) => qty.lte(0) || !qty.eq(reserved.get(id) ?? -1))) {
                throw new HttpError(409, 'Reservation snapshot differs from recipe demand. Reconcile or cancel before preparation.');
            }

            // 1. Trừ nguyên liệu của Recipe chính
            let recipeIngredientActualCost = new Prisma.Decimal(0);

            for (const ri of recipe.ingredients) {
                if (ri.isOptional) continue;
                const needQty = roundQty3(toDecimal(ri.quantityBase).mul(item.quantity).div(recipe.yieldQuantity));
                if (needQty.lte(0)) continue;

                await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id" = ${ri.ingredientId} FOR UPDATE`;
                const updatedIng = await tx.ingredient.updateMany({
                    where: {
                        id: ri.ingredientId,
                        isActive: true, deletedAt: null,
                        quantity: { gte: needQty },
                        reserved: { gte: needQty }
                    },
                    data: {
                        quantity: { decrement: needQty },
                        reserved: { decrement: needQty },
                        rowVersion: { increment: 1 }
                    }
                });

                if (updatedIng.count !== 1) {
                    throw new Error(
                        `Không đủ số lượng nguyên liệu "${ri.ingredient.name}" đang giữ để hoàn tất đơn hàng.`
                    );
                }

                const batches = await tx.ingredientBatch.findMany({
                    where: {
                        ingredientId: ri.ingredientId,
                        qualityStatus: 'AVAILABLE',
                        quantityRemaining: { gt: 0 },
                        OR: [
                            { expirationDate: null },
                            { expirationDate: { gt: new Date() } }
                        ]
                    },
                    orderBy: [
                        { expirationDate: 'asc' },
                        { receivedAt: 'asc' },
                        { id: 'asc' }
                    ]
                });

                const { allocations, totalCost } = allocateFifoBatches(
                    batches,
                    needQty,
                    ri.ingredient.name
                );

                for (const alloc of allocations) {
                    const idempotencyKey = `consume:${item.id}:${ri.ingredientId}:${alloc.batchId}`;
                    const updatedBatch = await tx.ingredientBatch.updateMany({
                        where: { id: alloc.batchId, quantityRemaining: { gte: alloc.quantity } },
                        data: { quantityRemaining: { decrement: alloc.quantity } }
                    });
                    if (updatedBatch.count !== 1) {
                        throw new Error(`Lô nguyên liệu "${ri.ingredient.name}" vừa thay đổi, vui lòng thử lại.`);
                    }

                    await tx.inventoryTransaction.upsert({
                        where: { idempotencyKey },
                        update: {},
                        create: {
                            idempotencyKey,
                            ingredientId: ri.ingredientId,
                            batchId: alloc.batchId,
                            type: InventoryTransactionType.CONSUME,
                            quantity: alloc.quantity.neg(),
                            unitCost: alloc.unitCost,
                            totalCost: alloc.totalCost,
                            orderItemId: item.id,
                            referenceType: 'Order',
                            referenceId: order.id,
                            performedBy: userId,
                            reason: `Tiêu hao nguyên liệu cho đơn ${order.id}`
                        }
                    });
                }

                recipeIngredientActualCost = recipeIngredientActualCost.add(totalCost);
            }

            // 2. Trừ nguyên liệu của Toppings (nếu có) và ghi nhận costSnapshot
            const toppingsForSnapshot: Array<{
                toppingId: string;
                quantity: number;
                price: Prisma.Decimal;
                unitCostSnapshot: Prisma.Decimal;
            }> = [];

            for (const oit of item.toppings) {
                const toppingFull = toppingById.get(oit.toppingId);
                let totalToppingItemCost = new Prisma.Decimal(0);

                if (toppingFull && toppingFull.ingredients.length > 0) {
                    for (const ti of toppingFull.ingredients) {
                        const needQty = roundQty3(toDecimal(ti.quantityBase).mul(oit.quantity));
                        if (needQty.lte(0)) continue;

                        await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id" = ${ti.ingredientId} FOR UPDATE`;
                        const updatedIng = await tx.ingredient.updateMany({
                            where: {
                                id: ti.ingredientId,
                                    isActive: true, deletedAt: null,
                                quantity: { gte: needQty },
                                reserved: { gte: needQty }
                            },
                            data: {
                                quantity: { decrement: needQty },
                                reserved: { decrement: needQty },
                                rowVersion: { increment: 1 }
                            }
                        });

                        if (updatedIng.count !== 1) {
                            throw new Error(
                                `Không đủ số lượng nguyên liệu "${ti.ingredient.name}" của topping để hoàn tất đơn hàng.`
                            );
                        }

                        const batches = await tx.ingredientBatch.findMany({
                            where: {
                                ingredientId: ti.ingredientId,
                                qualityStatus: 'AVAILABLE',
                                quantityRemaining: { gt: 0 },
                                OR: [
                                    { expirationDate: null },
                                    { expirationDate: { gt: new Date() } }
                                ]
                            },
                            orderBy: [
                                { expirationDate: 'asc' },
                                { receivedAt: 'asc' },
                                { id: 'asc' }
                            ]
                        });

                        const { allocations, totalCost } = allocateFifoBatches(
                            batches,
                            needQty,
                            ti.ingredient.name
                        );

                        for (const alloc of allocations) {
                            const idempotencyKey = `consume:${item.id}:topping:${oit.id}:${ti.ingredientId}:${alloc.batchId}`;
                            const updatedBatch = await tx.ingredientBatch.updateMany({
                                where: { id: alloc.batchId, quantityRemaining: { gte: alloc.quantity } },
                                data: { quantityRemaining: { decrement: alloc.quantity } }
                            });
                            if (updatedBatch.count !== 1) {
                                throw new Error(`Lô nguyên liệu "${ti.ingredient.name}" vừa thay đổi, vui lòng thử lại.`);
                            }

                            await tx.inventoryTransaction.upsert({
                                where: { idempotencyKey },
                                update: {},
                                create: {
                                    idempotencyKey,
                                    ingredientId: ti.ingredientId,
                                    batchId: alloc.batchId,
                                    type: InventoryTransactionType.CONSUME,
                                    quantity: alloc.quantity.neg(),
                                    unitCost: alloc.unitCost,
                                    totalCost: alloc.totalCost,
                                    orderItemId: item.id,
                                    referenceType: 'Order',
                                    referenceId: order.id,
                                    performedBy: userId,
                                    reason: `Tiêu hao nguyên liệu topping cho đơn ${order.id}`
                                }
                            });
                        }

                        totalToppingItemCost = totalToppingItemCost.add(totalCost);
                    }
                }

                const unitCostSnapshot = oit.quantity > 0
                    ? roundCost4(totalToppingItemCost.div(oit.quantity))
                    : new Prisma.Decimal(0);

                await tx.orderItemTopping.update({
                    where: { id: oit.id },
                    data: { costSnapshot: roundMoney2(totalToppingItemCost) }
                });

                toppingsForSnapshot.push({
                    toppingId: oit.toppingId,
                    quantity: oit.quantity,
                    price: oit.price,
                    unitCostSnapshot
                });
            }

            const snapshot = calculateOrderItemCostSnapshot({
                price: item.price,
                quantity: item.quantity,
                ingredientCostTotal: recipeIngredientActualCost,
                toppings: toppingsForSnapshot,
                recipe: {
                    yieldQuantity: recipe.yieldQuantity,
                    laborCost: recipe.laborCost,
                    overheadCost: recipe.overheadCost
                }
            });

            await tx.orderItem.update({
                where: { id: item.id },
                data: {
                    consumptionStatus: ConsumptionStatus.COMMITTED,
                    startedAt: item.startedAt ?? now,
                    committedAt: now,
                    ingredientCost: snapshot.ingredientCost,
                    toppingCost: snapshot.toppingCost,
                    totalCost: snapshot.totalCost,
                    grossProfit: snapshot.grossProfit
                }
            });
        } else {
            // Tương thích ngược (Mục 2.8): Sản phẩm chưa có recipe active -> trừ Inventory cũ + lấy Product.costPrice
            await tx.$queryRaw`SELECT id FROM "Inventory" WHERE "productId" = ${item.productId} FOR UPDATE`;
            const inventory = await tx.inventory.findUnique({ where: { productId: item.productId }, include: { batches: true } });
            if (inventory) {
                if (!packagedStockBalance(inventory, now).valid)
                    throw new HttpError(409, 'Tồn kho sản phẩm hoặc lô hàng chưa khớp; cần đối chiếu trước khi xuất.');
                const updated = await tx.inventory.updateMany({
                    where: {
                        id: inventory.id,
                        quantity: { gte: item.quantity },
                        reservedStock: { gte: item.quantity }
                    },
                    data: {
                        quantity: { decrement: item.quantity },
                        reservedStock: { decrement: item.quantity }
                    }
                });

                if (updated.count !== 1) {
                    throw new Error('Không đủ số lượng hàng đang giữ để cập nhật đơn hàng.');
                }

                const batches = await tx.inventoryBatch.findMany({
                    where: { inventoryId: inventory.id, quantity: { gt: 0 }, expirationDate: { gt: now } },
                    orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }]
                });

                const totalSellable = batches.reduce((sum: number, b) => sum + b.quantity, 0);
                if (totalSellable < item.quantity) {
                    throw new Error(`Không đủ lô hàng còn hạn để xuất. Yêu cầu: ${item.quantity}, Có thể xuất: ${totalSellable}.`);
                }

                let remainingToDeduct = item.quantity;
                const fallbackUnitCost = roundCost4(toDecimal(item.product?.costPrice));

                for (const batch of batches) {
                    if (remainingToDeduct <= 0) break;

                    let currentBatchQuantity = batch.quantity;
                    let retryCount = 0;
                    const MAX_RETRY = 5;

                    while (currentBatchQuantity > 0 && remainingToDeduct > 0) {
                        if (retryCount >= MAX_RETRY) {
                            throw new Error('Hệ thống đang xử lý nhiều giao dịch cùng lúc, vui lòng thử lại.');
                        }

                        const deduction = Math.min(currentBatchQuantity, remainingToDeduct);
                        const updatedBatch = await tx.inventoryBatch.updateMany({
                            where: { id: batch.id, quantity: { gte: deduction } },
                            data: { quantity: { decrement: deduction } }
                        });

                        if (updatedBatch.count === 1) {
                            await tx.inventoryTransaction.create({
                                data: {
                                    productId: item.productId,
                                    performedBy: userId,
                                    type: InventoryTransactionType.ORDER,
                                    quantity: -deduction,
                                    unitCost: fallbackUnitCost,
                                    totalCost: roundMoney2(fallbackUnitCost.mul(deduction)),
                                    orderItemId: item.id,
                                    referenceType: 'Order',
                                    referenceId: order.id,
                                    reason: `Trừ kho thật cho đơn ${order.id}`,
                                    legacyBatchId: batch.id
                                }
                            });
                            remainingToDeduct -= deduction;
                            break;
                        } else {
                            retryCount++;
                            const freshBatch = await tx.inventoryBatch.findUnique({
                                where: { id: batch.id }
                            });
                            if (!freshBatch || freshBatch.quantity <= 0) {
                                break;
                            }
                            currentBatchQuantity = freshBatch.quantity;
                        }
                    }
                }

                if (remainingToDeduct > 0) {
                    throw new Error(`Không đủ lô hàng còn hạn để xuất (vừa bị giành mất). Số lượng còn thiếu: ${remainingToDeduct}.`);
                }
            }

            const snapshot = calculateOrderItemCostSnapshot({
                price: item.price,
                quantity: item.quantity,
                recipe: null,
                fallbackProductCostPrice: item.product?.costPrice
            });

            await tx.orderItem.update({
                where: { id: item.id },
                data: {
                    consumptionStatus: ConsumptionStatus.COMMITTED,
                    startedAt: item.startedAt ?? now,
                    committedAt: now,
                    ingredientCost: snapshot.ingredientCost,
                    toppingCost: snapshot.toppingCost,
                    totalCost: snapshot.totalCost,
                    grossProfit: snapshot.grossProfit
                }
            });
        }
    }
};

export const releaseReservedOrder = async (tx: Prisma.TransactionClient, order: OrderRecord, actorId?: string | null): Promise<void> => {
    const now = new Date();
    for (const item of order.items.filter(item => item.consumptionStatus === ConsumptionStatus.PENDING)) {
        if (item.recipeId) {
            // Nhả giữ chỗ nguyên liệu dựa trên các giao dịch RESERVE của OrderItem
            const reserveTxns = await tx.inventoryTransaction.findMany({
                where: {
                    orderItemId: item.id,
                    type: InventoryTransactionType.RESERVE,
                    ingredientId: { not: null }
                }
            });

            for (const rTx of reserveTxns) {
                if (!rTx.ingredientId) continue;
                const releaseQty = roundQty3(toDecimal(rTx.quantity).abs());
                if (releaseQty.lte(0)) continue;

                const updatedIng = await tx.ingredient.updateMany({
                    where: {
                        id: rTx.ingredientId,
                        reserved: { gte: releaseQty }
                    },
                    data: {
                        reserved: { decrement: releaseQty },
                        rowVersion: { increment: 1 }
                    }
                });

                if (updatedIng.count !== 1) {
                    throw new Error('Không đủ số lượng nguyên liệu đang giữ để nhả cho đơn hủy.');
                }

                await tx.inventoryTransaction.create({
                    data: {
                        ingredientId: rTx.ingredientId,
                        performedBy: actorId,
                        type: InventoryTransactionType.RELEASE,
                        quantity: releaseQty.neg(),
                        unitCost: 0,
                        totalCost: 0,
                        orderItemId: item.id,
                        referenceType: 'Order',
                        referenceId: order.id,
                        reason: actorId
                            ? `Nhả giữ nguyên liệu cho đơn ${order.id}`
                            : `Tự động nhả giữ nguyên liệu do đơn ${order.id} quá hạn thanh toán`
                    }
                });
            }
        } else {
            const inventory = await tx.inventory.findUnique({ where: { productId: item.productId } });
            if (inventory) {
                const updated = await tx.inventory.updateMany({
                    where: { id: inventory.id, reservedStock: { gte: item.quantity } },
                    data: { reservedStock: { decrement: item.quantity } }
                });

                if (updated.count !== 1) {
                    throw new Error('Không đủ số lượng hàng đang giữ để cập nhật đơn hàng.');
                }

                await tx.inventoryTransaction.create({
                    data: {
                        productId: item.productId,
                        performedBy: actorId,
                        type: InventoryTransactionType.CANCEL,
                        quantity: -item.quantity,
                        orderItemId: item.id,
                        referenceType: 'Order',
                        referenceId: order.id,
                        reason: actorId
                            ? `Nhả giữ hàng cho đơn ${order.id}`
                            : `Tự động nhả giữ hàng do đơn ${order.id} quá hạn thanh toán`
                    }
                });
            }
        }

        await tx.orderItem.update({
            where: { id: item.id },
            data: {
                consumptionStatus: ConsumptionStatus.VOIDED,
                voidedAt: now
            }
        });
    }
};

export const orderRepository = {
    /** Bounded read-only history projection. No mutable updatedAt used as sale timestamp. */
    async findSalesHistory(productId: string, from: Date, to: Date) {
        return prisma.$transaction(async tx => {
            if (!await tx.product.findUnique({ where: { id: productId }, select: { id: true } })) return null;
            return tx.orderItem.findMany({
                where: { productId, OR: [{ committedAt: { gte: from, lt: to } },
                    { committedAt: null, order: { createdAt: { lt: to } } }] },
                select: { quantity: true, committedAt: true, consumptionStatus: true,
                    order: { select: { status: true, paymentStatus: true, payments: { select: { status: true } } } } },
                orderBy: { id: 'asc' }, take: 10001,
            });
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 4000 });
    },
    async findMany(filters: OrderFiltersInput = {}): Promise<OrderRecord[]> {
        return prisma.order.findMany({
            where: {
                ...(filters.status ? { status: filters.status } : {}),
                ...(filters.paymentStatus ? { paymentStatus: filters.paymentStatus } : {})
            },
            include: orderInclude,
            orderBy: { createdAt: 'desc' }
        });
    },

    async findByUser(userId: string): Promise<OrderRecord[]> {
        return prisma.order.findMany({ where: { userId }, include: orderInclude, orderBy: { createdAt: 'desc' } });
    },

    async findById(id: string): Promise<OrderRecord | null> {
        return prisma.order.findUnique({ where: { id }, include: orderInclude });
    },

    async findStaleUnpaidOnlineOrders(cutoffDate: Date, now: Date = new Date()): Promise<OrderRecord[]> {
        return prisma.order.findMany({
            where: {
                status: OrderStatus.PENDING,
                paymentStatus: PaymentStatus.PENDING,
                OR: [
                    {
                        paymentMethod: { in: [PaymentMethod.VNPAY] },
                        createdAt: { lt: cutoffDate },
                        payments: {
                            none: {
                                OR: [
                                    { status: TransactionStatus.PAID },
                                    {
                                        status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] },
                                        expiresAt: { gt: now }
                                    }
                                ]
                            }
                        }
                    },
                    {
                        paymentMethod: PaymentMethod.VIET_QR,
                        payments: {
                            none: { status: TransactionStatus.PAID },
                            some: {
                                method: PaymentMethod.VIET_QR,
                                status: {
                                    in: [
                                        TransactionStatus.INITIATED,
                                        TransactionStatus.PENDING,
                                        TransactionStatus.EXPIRED
                                    ]
                                },
                                expiresAt: { lte: now }
                            }
                        }
                    }
                ]
            },
            include: orderInclude,
            orderBy: { createdAt: 'asc' }
        });
    },

    async create(userId: string, input: CreateOrderInput): Promise<OrderRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            const submissionId = input.requestId ? submissionOrderId(userId, input.requestId) : undefined;
            const paymentId = submissionId ? submissionPaymentId(submissionId, input) : undefined;
            if (submissionId) {
                // Select integer, never PostgreSQL void (Prisma cannot deserialize void).
                await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${submissionId}, 0))`;
                const existing = await tx.order.findUnique({ where: { id: submissionId }, include: orderInclude });
                if (existing) {
                    if (!existing.payments.some(payment => payment.id === paymentId)) {
                        throw new HttpError(409, 'requestId already used with a different order payload.');
                    }
                    return existing;
                }
            }
            const productIds = Array.from(new Set(input.items.map((item) => item.productId)));
            await lockActiveProducts(tx, productIds);
            const products = await tx.product.findMany({
                where: { id: { in: productIds }, isActive: true },
                include: { inventory: { include: { batches: true } } }
            });
            const productById = new Map(products.map((product) => [product.id, product]));

            const preparedProductIds = products
                .filter((product) => product.requiresRecipe === true)
                .map((product) => product.id);
            const activeRecipes = preparedProductIds.length > 0
                ? await tx.recipe.findMany({
                      where: { productId: { in: preparedProductIds }, isActive: true },
                      include: {
                          ingredients: {
                              include: { ingredient: true }
                          }
                      }
                  })
                : [];
            const recipeProducts = new Set<string>();
            const now = new Date();
            for (const recipe of activeRecipes) {
                if (recipeProducts.has(recipe.productId) || !recipe.ingredients.length ||
                    !recipe.yieldQuantity.gt(0) || recipe.effectiveFrom > now ||
                    (recipe.effectiveTo !== null && recipe.effectiveTo <= now) ||
                    recipe.ingredients.some(item => !item.quantityBase.gt(0) ||
                        !item.ingredient.isActive || item.ingredient.deletedAt !== null)) {
                    throw new HttpError(400, 'Sản phẩm pha chế chưa có công thức đang hoạt động hợp lệ.');
                }
                recipeProducts.add(recipe.productId);
            }
            const activeRecipeByProductId = new Map(activeRecipes.map((r) => [r.productId, r]));

            const allToppingIds = Array.from(
                new Set(input.items.flatMap((it) => (it.toppings ?? []).map((t) => t.toppingId)))
            );
            const toppings = allToppingIds.length > 0
                ? await tx.topping.findMany({
                      where: { id: { in: allToppingIds }, isActive: true },
                      include: {
                          ingredients: {
                              include: { ingredient: true }
                          }
                      }
                  })
                : [];
            const toppingById = new Map(toppings.map((t) => [t.id, t]));

            let totalAmount = 0;

            for (const item of input.items) {
                const product = productById.get(item.productId);
                if (!product) throw new Error('Không tìm thấy sản phẩm.');

                if (product.requiresRecipe === null) {
                    throw new HttpError(400, `Sản phẩm "${product.name}" chưa được phân loại kho, không thể tạo đơn hàng.`);
                } else if (product.requiresRecipe === true) {
                    const activeRecipe = activeRecipeByProductId.get(item.productId);
                    if (!activeRecipe) {
                        throw new HttpError(400, `Sản phẩm pha chế "${product.name}" chưa có công thức đang hoạt động.`);
                    }
                } else {
                    // Sản phẩm đóng gói -> kiểm tra tồn kho thành phẩm (Inventory FEFO)
                    const balance = product.inventory ? packagedStockBalance(product.inventory, now) : null;
                    const availableStock = balance?.valid ? balance.available : 0;
                    if (!product.inventory || availableStock < item.quantity) {
                        throw new Error(
                            `Không đủ tồn kho khả dụng để tạo đơn hàng. Sản phẩm "${product.name}" khả dụng: ${availableStock}, bạn đặt: ${item.quantity}.`
                        );
                    }
                }

                let itemToppingsPrice = 0;
                for (const tInput of item.toppings ?? []) {
                    const topping = toppingById.get(tInput.toppingId);
                    if (!topping) {
                        throw new Error('Topping không tồn tại hoặc đã ngừng bán.');
                    }
                    itemToppingsPrice += Number(topping.price) * tInput.quantity;
                }

                totalAmount += Number(product.price) * item.quantity + itemToppingsPrice;
            }

            const subtotal = totalAmount;
            const shippingZone = detectShippingZone(input.shippingAddress ?? '');
            const shippingFee = calculateShippingFee(shippingZone, subtotal);
            const grandTotal = subtotal + shippingFee;

            const isOnlineGateway = input.paymentMethod === PaymentMethod.VNPAY;
            const initialTxStatus = isOnlineGateway ? TransactionStatus.INITIATED : TransactionStatus.PENDING;
            const vietqrExpiresAt =
                input.paymentMethod === PaymentMethod.VIET_QR
                    ? new Date(now.getTime() + resolveVietQRPaymentExpireMinutes() * 60 * 1000)
                    : undefined;

            const order = await tx.order.create({
                data: {
                    ...(submissionId ? { id: submissionId } : {}),
                    userId,
                    status: OrderStatus.PENDING,
                    totalAmount: grandTotal,
                    shippingFee,
                    shippingZone,
                    shippingName: input.shippingName,
                    shippingPhone: input.shippingPhone,
                    shippingAddress: input.shippingAddress,
                    note: input.note,
                    paymentMethod: input.paymentMethod,
                    paymentStatus: PaymentStatus.PENDING,
                    items: {
                        create: input.items.map((item) => {
                            const product = productById.get(item.productId)!;
                            const isPrepared = product.requiresRecipe === true;
                            const activeRecipe = isPrepared ? activeRecipeByProductId.get(item.productId) : null;
                            const itemToppings = item.toppings ?? [];

                            return {
                                productId: item.productId,
                                quantity: item.quantity,
                                price: product.price,
                                recipeId: isPrepared ? (activeRecipe?.id ?? null) : null,
                                recipeVersion: isPrepared ? (activeRecipe?.version ?? null) : null,
                                consumptionStatus: ConsumptionStatus.PENDING,
                                toppings:
                                    itemToppings.length > 0
                                        ? {
                                              create: itemToppings.map((tInput) => {
                                                  const topping = toppingById.get(tInput.toppingId)!;
                                                  return {
                                                      toppingId: topping.id,
                                                      quantity: tInput.quantity,
                                                      price: topping.price,
                                                      costSnapshot: 0
                                                  };
                                              })
                                          }
                                        : undefined
                            };
                        })
                    },
                    payments: {
                        create: {
                            ...(paymentId ? { id: paymentId } : {}),
                            method: input.paymentMethod,
                            amount: grandTotal,
                            status: initialTxStatus,
                            attemptNo: 1,
                            ...(vietqrExpiresAt ? { expiresAt: vietqrExpiresAt } : {})
                        }
                    }
                },
                include: orderInclude
            });

            if (input.paymentMethod === PaymentMethod.VIET_QR && order.payments[0]) {
                const merchantRef = `CF${order.id.slice(-8).toUpperCase()}`;
                await tx.payment.update({
                    where: { id: order.payments[0].id },
                    data: { merchantRef }
                });
                order.payments[0].merchantRef = merchantRef;
            }

            // Giữ chỗ kho cho từng OrderItem theo product.requiresRecipe
            for (const createdItem of order.items) {
                const product = productById.get(createdItem.productId)!;

                if (product.requiresRecipe === null) {
                    throw new HttpError(400, `Sản phẩm "${product.name}" chưa được phân loại kho, không thể tạo đơn hàng.`);
                } else if (product.requiresRecipe === true) {
                    const activeRecipe = activeRecipeByProductId.get(createdItem.productId);
                    if (!activeRecipe) {
                        throw new HttpError(400, `Sản phẩm pha chế "${product.name}" chưa có công thức đang hoạt động.`);
                    }
                    // Tính tổng nguyên liệu cần giữ chỗ cho dòng OrderItem này (recipe + toppings)
                    const needMap = new Map<string, { name: string; baseUnit: string; qty: Prisma.Decimal }>();

                    for (const ri of activeRecipe.ingredients) {
                        if (ri.isOptional) continue;
                        const need = roundQty3(toDecimal(ri.quantityBase).mul(createdItem.quantity).div(activeRecipe.yieldQuantity));
                        if (need.lte(0)) throw new HttpError(400, 'Định lượng nguyên liệu thấp hơn độ chính xác kho cho phép.');
                        const prev = needMap.get(ri.ingredientId);
                        needMap.set(ri.ingredientId, {
                            name: ri.ingredient.name,
                            baseUnit: ri.ingredient.baseUnit,
                            qty: prev ? roundQty3(prev.qty.add(need)) : need
                        });
                    }

                    for (const oit of createdItem.toppings) {
                        const toppingFull = toppingById.get(oit.toppingId);
                        if (!toppingFull) continue;
                        for (const ti of toppingFull.ingredients) {
                            const need = roundQty3(toDecimal(ti.quantityBase).mul(oit.quantity));
                            if (need.lte(0)) continue;
                            const prev = needMap.get(ti.ingredientId);
                            needMap.set(ti.ingredientId, {
                                name: ti.ingredient.name,
                                baseUnit: ti.ingredient.baseUnit,
                                qty: prev ? roundQty3(prev.qty.add(need)) : need
                            });
                        }
                    }

                    for (const [ingredientId, info] of needMap.entries()) {
                        // Serialize with receipt/internal use before evaluating expired physical stock.
                        await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id" = ${ingredientId} FOR UPDATE`;
                        const updateResult = await tx.$executeRaw`
                            UPDATE "Ingredient"
                            SET "reserved" = "reserved" + ${info.qty},
                                "rowVersion" = "rowVersion" + 1,
                                "updatedAt" = NOW()
                            WHERE "id" = ${ingredientId}
                              AND "deletedAt" IS NULL
                              AND "isActive" = true
                              AND "reserved" >= 0
                              AND "quantity" = COALESCE((
                                  SELECT SUM("quantityRemaining") FROM "IngredientBatch"
                                  WHERE "ingredientId" = ${ingredientId}
                              ), 0)
                              AND NOT EXISTS (
                                  SELECT 1 FROM "IngredientBatch"
                                  WHERE "ingredientId" = ${ingredientId} AND "quantityRemaining" < 0
                              )
                              AND "quantity" - "reserved" >= ${info.qty}
                              AND "quantity" - "reserved" - COALESCE((
                                  SELECT SUM("quantityRemaining") FROM "IngredientBatch"
                                  WHERE "ingredientId" = ${ingredientId}
                                    AND "quantityRemaining" > 0
                                    AND ("expirationDate" <= clock_timestamp() OR "qualityStatus" IS DISTINCT FROM 'AVAILABLE')
                              ), 0) >= ${info.qty}
                        `;

                        if (updateResult !== 1) {
                            throw new HttpError(400,
                                `Không đủ tồn kho nguyên liệu "${info.name}" khả dụng để tạo đơn hàng cho món "${product.name}".`
                            );
                        }

                        await tx.inventoryTransaction.create({
                            data: {
                                ingredientId,
                                performedBy: userId,
                                type: InventoryTransactionType.RESERVE,
                                quantity: info.qty,
                                unitCost: 0,
                                totalCost: 0,
                                orderItemId: createdItem.id,
                                referenceType: 'Order',
                                referenceId: order.id,
                                reason: `Giữ nguyên liệu cho đơn ${order.id}`
                            }
                        });
                    }
                } else {
                    // Tương thích ngược: giữ chỗ trên bảng Inventory cũ
                    if (!product.inventory) throw new HttpError(409, 'Sản phẩm chưa có kho hợp lệ.');
                    await tx.$queryRaw`SELECT id FROM "Inventory" WHERE "productId" = ${createdItem.productId} FOR UPDATE`;

                    const updateResult = await tx.$executeRaw`
                        UPDATE "Inventory"
                        SET "reservedStock" = "reservedStock" + ${createdItem.quantity}
                        WHERE "productId" = ${createdItem.productId}
                          AND "reservedStock" >= 0
                          AND "quantity" = COALESCE((SELECT SUM(b.quantity) FROM "InventoryBatch" b WHERE b."inventoryId" = "Inventory".id), 0)
                          AND NOT EXISTS (SELECT 1 FROM "InventoryBatch" b WHERE b."inventoryId" = "Inventory".id AND b.quantity < 0)
                          AND COALESCE((SELECT SUM(b.quantity) FROM "InventoryBatch" b WHERE b."inventoryId" = "Inventory".id AND b."expirationDate" > clock_timestamp()), 0) - "reservedStock" >= ${createdItem.quantity}
                    `;

                    if (updateResult !== 1) {
                        throw new Error(
                            `Không đủ tồn kho khả dụng để tạo đơn hàng. Sản phẩm "${product.name}" vừa hết hàng.`
                        );
                    }

                    await tx.inventoryTransaction.create({
                        data: {
                            productId: createdItem.productId,
                            performedBy: userId,
                            type: InventoryTransactionType.ORDER,
                            quantity: createdItem.quantity,
                            orderItemId: createdItem.id,
                            referenceType: 'Order',
                            referenceId: order.id,
                            reason: `Giữ hàng cho đơn ${order.id}`
                        }
                    });
                }
            }

            return order;
        });
    },

    async confirmManualPayment(
        order: OrderRecord,
        userId: string,
        note?: string,
        bankTxnRef?: string
    ): Promise<OrderRecord> {
        const trimmedBankTxnRef = bankTxnRef?.trim() || undefined;
        try {
            return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
                const now = new Date();
                if (trimmedBankTxnRef) {
                    const existingTxn = await tx.payment.findUnique({
                        where: { providerTxnId: trimmedBankTxnRef }
                    });
                    if (existingTxn) {
                        throw new HttpError(
                            409,
                            'Mã giao dịch ngân hàng (bankTxnRef) đã được sử dụng cho đơn hàng khác.'
                        );
                    }
                }

                const updatedOrderCount = await tx.order.updateMany({
                    where: {
                        id: order.id,
                        status: { not: OrderStatus.CANCELLED },
                        paymentStatus: { not: PaymentStatus.PAID }
                    },
                    data: {
                        paymentStatus: PaymentStatus.PAID,
                        paidAt: now
                    }
                });

                if (updatedOrderCount.count !== 1) {
                    throw new HttpError(409, 'Đơn hàng đã được thanh toán hoặc không ở trạng thái hợp lệ.');
                }

                const latestPayment = await tx.payment.findFirst({
                    where: { orderId: order.id },
                    orderBy: [{ attemptNo: 'desc' }, { createdAt: 'desc' }]
                });

                if (latestPayment) {
                    const nextPayload = appendManualPaymentAudit(latestPayment.responsePayload, {
                        by: userId,
                        from: latestPayment.status,
                        to: TransactionStatus.PAID,
                        at: now.toISOString(),
                        note: note ?? 'Xác nhận đã nhận tiền thủ công'
                    });

                    await tx.payment.update({
                        where: { id: latestPayment.id },
                        data: {
                            status: TransactionStatus.PAID,
                            paidAt: latestPayment.paidAt ?? now,
                            ...(trimmedBankTxnRef ? { providerTxnId: trimmedBankTxnRef } : {}),
                            failureCode: null,
                            failureMessage: null,
                            responsePayload: nextPayload
                        }
                    });
                } else {
                    await tx.payment.create({
                        data: {
                            orderId: order.id,
                            method: order.paymentMethod ?? PaymentMethod.CASH,
                            merchantRef: `${order.id}_1`,
                            ...(trimmedBankTxnRef ? { providerTxnId: trimmedBankTxnRef } : {}),
                            amount: order.totalAmount,
                            status: TransactionStatus.PAID,
                            attemptNo: 1,
                            paidAt: now,
                            responsePayload: appendManualPaymentAudit(null, {
                                by: userId,
                                from: TransactionStatus.PENDING,
                                to: TransactionStatus.PAID,
                                at: now.toISOString(),
                                note: note ?? 'Xác nhận đã nhận tiền thủ công'
                            })
                        }
                    });
                }

                const updatedOrder = await tx.order.findUnique({
                    where: { id: order.id },
                    include: orderInclude
                });
                return updatedOrder!;
            });
        } catch (error) {
            if (
                (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') ||
                (typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002')
            ) {
                throw new HttpError(409, 'Mã giao dịch ngân hàng (bankTxnRef) đã được sử dụng cho đơn hàng khác.');
            }
            throw error;
        }
    },

    async updateStatus(
        order: OrderRecord,
        nextStatus: OrderStatus,
        userId?: string | null,
        paymentStatus?: PaymentStatus
    ): Promise<OrderRecord> {
        const actorId = userId || null;
        const auditActor = actorId ?? 'SYSTEM_CRON';
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const updatedOrder = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            if (order.status === OrderStatus.PENDING && nextStatus === OrderStatus.PROCESSING) {
                // Serialize confirmation with payment/status writers before repricing.
                await tx.$queryRaw(Prisma.sql`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`);
                const currentOrder = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
                if (currentOrder.status !== order.status || currentOrder.paymentStatus !== order.paymentStatus) {
                    throw new HttpError(409, 'Order changed. Reload before updating.');
                }
                const items = currentOrder.items.filter(item => item.consumptionStatus !== ConsumptionStatus.VOIDED && !item.replacedAt && item.attemptType === 'SALE');
                await lockActiveProducts(tx, items.map(item => item.productId));
                const products = await tx.product.findMany({ where: { id: { in: items.map(item => item.productId) } } });
                const productById = new Map(products.map(product => [product.id, product]));
                const priceChanged = items.some(item => !item.price.eq(productById.get(item.productId)!.price));
                if (priceChanged) {
                    if (currentOrder.paymentMethod !== PaymentMethod.CASH || currentOrder.paymentStatus === PaymentStatus.PAID ||
                        currentOrder.payments.some(payment => payment.status === TransactionStatus.PAID || payment.method !== PaymentMethod.CASH)) {
                        throw new HttpError(409, 'Product price changed. Reconcile payment before confirming order.');
                    }
                    let subtotal = new Prisma.Decimal(0);
                    for (const item of items) {
                        const price = productById.get(item.productId)!.price;
                        subtotal = subtotal.add(price.mul(item.quantity));
                        for (const topping of item.toppings) subtotal = subtotal.add(topping.price.mul(topping.quantity));
                        await tx.orderItem.update({ where: { id: item.id }, data: { price } });
                    }
                    const totalAmount = subtotal.add(currentOrder.shippingFee);
                    await tx.order.update({ where: { id: order.id }, data: { totalAmount } });
                    await tx.payment.updateMany({ where: { orderId: order.id, method: PaymentMethod.CASH,
                        status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] } }, data: { amount: totalAmount } });
                    // Following same-transaction manual payment uses repriced total too.
                    order = { ...order, totalAmount };
                }
            }
            const isStatusSame = order.status === nextStatus;
            const shouldFinalizeStock = !order.stockDeductedAt && nextStatus === OrderStatus.PREPARING;
            const shouldReleaseReserved =
                !order.stockDeductedAt &&
                nextStatus === OrderStatus.CANCELLED &&
                (order.status === OrderStatus.PENDING || order.status === OrderStatus.PROCESSING);
            const now = new Date();

            if (!isStatusSame || paymentStatus) {
                const updatedOrderCount = await tx.order.updateMany({
                    where: {
                        id: order.id,
                        status: order.status,
                        version: order.version,
                        ...(nextStatus === OrderStatus.CANCELLED && order.paymentStatus !== PaymentStatus.PAID
                            ? { paymentStatus: { not: PaymentStatus.PAID } }
                            : {})
                    },
                    data: {
                        status: nextStatus,
                        version: { increment: 1 },
                        ...(paymentStatus
                            ? {
                                  paymentStatus,
                                  ...(paymentStatus === PaymentStatus.PAID ? { paidAt: order.paidAt ?? now } : {})
                              }
                            : {}),
                        ...(shouldFinalizeStock ? { stockDeductedAt: now } : {})
                    }
                });

                if (updatedOrderCount.count !== 1) {
                    throw new HttpError(409, 'Đơn hàng đã được xử lý trước đó hoặc không ở trạng thái hợp lệ.');
                }
            }

            // BUG-2: Atomic sync of Payment attempt when paymentStatus = PAID is requested
            if (paymentStatus === PaymentStatus.PAID && order.paymentStatus !== PaymentStatus.PAID) {
                const latestPayment = await tx.payment.findFirst({
                    where: { orderId: order.id },
                    orderBy: [{ attemptNo: 'desc' }, { createdAt: 'desc' }]
                });

                if (latestPayment && latestPayment.status !== TransactionStatus.PAID) {
                    const nextPayload = appendManualPaymentAudit(latestPayment.responsePayload, {
                        by: auditActor,
                        from: latestPayment.status,
                        to: TransactionStatus.PAID,
                        at: now.toISOString(),
                        note: nextStatus === OrderStatus.COMPLETED
                            ? 'Hoàn thành đơn hàng & xác nhận thanh toán'
                            : 'Xác nhận thanh toán cùng cập nhật đơn hàng'
                    });

                    await tx.payment.update({
                        where: { id: latestPayment.id },
                        data: {
                            status: TransactionStatus.PAID,
                            paidAt: latestPayment.paidAt ?? now,
                            failureCode: null,
                            failureMessage: null,
                            responsePayload: nextPayload
                        }
                    });
                } else if (!latestPayment) {
                    await tx.payment.create({
                        data: {
                            orderId: order.id,
                            method: order.paymentMethod ?? PaymentMethod.CASH,
                            merchantRef: `${order.id}_1`,
                            amount: order.totalAmount,
                            status: TransactionStatus.PAID,
                            attemptNo: 1,
                            paidAt: now,
                            responsePayload: appendManualPaymentAudit(null, {
                                by: auditActor,
                                from: TransactionStatus.PENDING,
                                to: TransactionStatus.PAID,
                                at: now.toISOString(),
                                note: 'Hoàn thành đơn hàng & xác nhận thanh toán'
                            })
                        }
                    });
                }
            }

            // BUG-3: If cancelling an order that was already PAID, mark PAID payment(s) as REFUND_REQUIRED
            if (nextStatus === OrderStatus.CANCELLED && order.paymentStatus === PaymentStatus.PAID) {
                await tx.payment.updateMany({
                    where: {
                        orderId: order.id,
                        status: TransactionStatus.PAID
                    },
                    data: {
                        failureCode: 'REFUND_REQUIRED',
                        failureMessage: 'Đơn bị hủy sau khi đã thanh toán – cần hoàn tiền.'
                    }
                });
            }

            // BUG-6: When cancelling an unpaid order, expire any INITIATED / PENDING payment attempts
            if (nextStatus === OrderStatus.CANCELLED && order.paymentStatus !== PaymentStatus.PAID) {
                await tx.payment.updateMany({
                    where: {
                        orderId: order.id,
                        status: { in: [TransactionStatus.INITIATED, TransactionStatus.PENDING] }
                    },
                    data: {
                        status: TransactionStatus.EXPIRED,
                        failureCode: actorId ? 'ORDER_CANCELLED' : 'ORDER_AUTO_CANCELLED',
                        failureMessage: actorId
                            ? 'Đơn hàng đã bị hủy trước khi hoàn tất thanh toán.'
                            : 'Đơn hàng tự động hủy do quá hạn thanh toán online.'
                    }
                });
            }

            if (shouldFinalizeStock) await consumeReservedOrder(tx, order, userId);

            if (shouldReleaseReserved) await releaseReservedOrder(tx, order, actorId);

            await tx.orderOperation.create({ data: { orderId: order.id,
                requestId: `status:${order.version}:${nextStatus}:${paymentStatus ?? ''}`,
                requestHash: `${order.status}:${nextStatus}`, kind: 'STATUS', status: 'APPLIED',
                actorId: auditActor, reason: 'Order status transition',
                payload: { from: order.status, to: nextStatus, version: order.version ?? 0 },
                approvedBy: actorId, approvedAt: now } });

            const updatedOrder = await tx.order.findUnique({
                where: { id: order.id },
                include: orderInclude
            });

            return updatedOrder!;
        });

        // The transaction promise resolves only after commit. Do not start remote work
        // from its callback: callback success can still be followed by a commit failure.
        if (!order.stockDeductedAt && nextStatus === OrderStatus.PREPARING && userId) {
            scanCommittedBusinessEvent('ORDER_STOCK_CONSUMED', order.id, userId).catch(() => {
                console.error('[AI_AGENT] Failed to scan inventory after order stock consumption');
            });
        }
        return updatedOrder;
    }
};
