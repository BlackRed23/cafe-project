import {
    InventoryTransactionType,
    OrderStatus,
    prisma
} from '@cafe-project/database';

export const dashboardRepository = {
    async findOrdersInRange(startUtc: Date, endUtc: Date) {
        return prisma.order.findMany({
            where: {
                createdAt: {
                    gte: startUtc,
                    lt: endUtc
                }
            },
            select: {
                id: true,
                status: true,
                totalAmount: true,
                shippingFee: true,
                adjustmentTotal: true,
                paymentStatus: true,
                createdAt: true,
                stockDeductedAt: true,
                payments: {
                    select: {
                        status: true
                    }
                },
                items: {
                    select: {
                        id: true,
                        productId: true,
                        quantity: true,
                        price: true,
                        consumptionStatus: true,
                        committedAt: true,
                        replacedAt: true,
                        attemptType: true,
                        ingredientCost: true,
                        toppingCost: true,
                        totalCost: true,
                        grossProfit: true,
                        product: {
                            select: {
                                id: true,
                                name: true,
                                sku: true,
                                price: true,
                                costPrice: true,
                                isActive: true,
                                requiresRecipe: true,
                                deletedAt: true,
                                category: {
                                    select: {
                                        name: true
                                    }
                                }
                            }
                        },
                        toppings: {
                            select: {
                                quantity: true,
                                price: true,
                                costSnapshot: true
                            }
                        }
                    }
                }
            },
            orderBy: { createdAt: 'asc' }
        });
    },

    async countOrdersByStatus(startUtc?: Date, endUtc?: Date) {
        const where =
            startUtc && endUtc
                ? { createdAt: { gte: startUtc, lt: endUtc } }
                : startUtc
                  ? { createdAt: { gte: startUtc } }
                  : {};

        const grouped = await prisma.order.groupBy({
            by: ['status'],
            where,
            _count: { _all: true }
        });

        const counts: Record<OrderStatus, number> = {
            PENDING: 0,
            PROCESSING: 0,
            PREPARING: 0,
            COMPLETED: 0,
            CANCELLED: 0
        };

        let total = 0;
        for (const row of grouped) {
            counts[row.status] = row._count._all;
            total += row._count._all;
        }

        return { total, ...counts };
    },

    async findPackagedProductsForStock() {
        return prisma.product.findMany({
            where: {
                deletedAt: null,
                isActive: true,
                requiresRecipe: false
            },
            select: {
                id: true,
                name: true,
                sku: true,
                inventory: {
                    select: {
                        quantity: true,
                        reservedStock: true,
                        minThreshold: true,
                        batches: {
                            select: {
                                quantity: true,
                                expirationDate: true
                            }
                        }
                    }
                }
            },
            orderBy: { name: 'asc' }
        });
    },

    async findCatalogProducts() {
        return prisma.product.findMany({
            where: {
                deletedAt: null
            },
            select: {
                id: true,
                name: true,
                sku: true,
                price: true,
                costPrice: true,
                isActive: true,
                requiresRecipe: true,
                category: {
                    select: {
                        name: true
                    }
                },
                recipes: {
                    where: { isActive: true },
                    orderBy: { version: 'desc' },
                    take: 1,
                    select: {
                        id: true,
                        yieldQuantity: true,
                        ingredients: {
                            select: {
                                ingredientId: true,
                                quantityBase: true,
                                isOptional: true
                            }
                        }
                    }
                },
                inventory: {
                    select: {
                        id: true,
                        quantity: true,
                        reservedStock: true,
                        minThreshold: true,
                        unit: true,
                        batches: {
                            select: {
                                id: true,
                                quantity: true,
                                expirationDate: true
                            }
                        }
                    }
                }
            },
            orderBy: { name: 'asc' }
        });
    },

    async findIngredientsWithBatches() {
        return prisma.ingredient.findMany({
            where: { deletedAt: null },
            select: {
                id: true,
                sku: true,
                name: true,
                baseUnit: true,
                costPerBaseUnit: true,
                quantity: true,
                reserved: true,
                minThreshold: true,
                isActive: true,
                batches: {
                    select: {
                        id: true,
                        quantityRemaining: true,
                        unitCost: true,
                        expirationDate: true,
                        qualityStatus: true
                    }
                }
            },
            orderBy: { name: 'asc' }
        });
    },

    async findInventoryTransactionsInRange(
        startUtc: Date,
        endUtc: Date,
        types: InventoryTransactionType[]
    ) {
        return prisma.inventoryTransaction.findMany({
            where: {
                type: { in: types },
                createdAt: {
                    gte: startUtc,
                    lt: endUtc
                }
            },
            select: {
                id: true,
                ingredientId: true,
                productId: true,
                type: true,
                quantity: true,
                unitCost: true,
                totalCost: true,
                referenceType: true,
                referenceId: true,
                orderItemId: true,
                wasteReason: true,
                createdAt: true
            },
            orderBy: { createdAt: 'asc' }
        });
    },

    async countPurchaseOrdersAwaitingReceipt() {
        return prisma.purchaseOrder.count({
            where: {
                status: {
                    in: ['CONFIRMED', 'PARTIALLY_RECEIVED']
                }
            }
        });
    }
};

export type DashboardOrderRecord = Awaited<ReturnType<typeof dashboardRepository.findOrdersInRange>>[number];
export type DashboardCatalogProduct = Awaited<ReturnType<typeof dashboardRepository.findCatalogProducts>>[number];
export type DashboardIngredientRecord = Awaited<ReturnType<typeof dashboardRepository.findIngredientsWithBatches>>[number];
export type DashboardInventoryTxRecord = Awaited<ReturnType<typeof dashboardRepository.findInventoryTransactionsInRange>>[number];
