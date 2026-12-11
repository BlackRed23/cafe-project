import {
    InventoryTransactionType,
    OrderStatus,
    PurchaseRequestStatus,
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

    async findAllCompletedOrdersForLegacySummary() {
        return prisma.order.findMany({
            where: {
                status: OrderStatus.COMPLETED
            },
            select: {
                id: true,
                status: true,
                totalAmount: true,
                shippingFee: true,
                adjustmentTotal: true,
                paymentStatus: true,
                createdAt: true,
                payments: {
                    select: { status: true }
                },
                items: {
                    select: {
                        id: true,
                        quantity: true,
                        price: true,
                        consumptionStatus: true,
                        committedAt: true,
                        replacedAt: true,
                        attemptType: true,
                        totalCost: true,
                        grossProfit: true,
                        product: {
                            select: {
                                costPrice: true,
                                requiresRecipe: true
                            }
                        },
                        toppings: {
                            select: {
                                quantity: true,
                                price: true
                            }
                        }
                    }
                }
            }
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

    async findRecentOrders(take = 6) {
        return prisma.order.findMany({
            take,
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                status: true,
                paymentStatus: true,
                totalAmount: true,
                shippingFee: true,
                createdAt: true,
                user: {
                    select: {
                        name: true,
                        email: true
                    }
                },
                items: {
                    select: {
                        price: true,
                        quantity: true,
                        attemptType: true,
                        replacedAt: true,
                        consumptionStatus: true,
                        toppings: {
                            select: {
                                price: true,
                                quantity: true
                            }
                        }
                    }
                }
            }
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

    async countPurchaseRequestsByStatus() {
        const grouped = await prisma.purchaseRequest.groupBy({
            by: ['status'],
            _count: { _all: true }
        });
        const map: Record<PurchaseRequestStatus, number> = {
            PENDING: 0,
            APPROVED: 0,
            SENT: 0,
            RECEIVED: 0,
            COMPLETED: 0,
            REJECTED: 0,
            MERGED: 0
        };
        for (const row of grouped) {
            map[row.status] = row._count._all;
        }
        return map;
    },

    async countSuppliers() {
        return prisma.supplier.count({ where: { deletedAt: null } });
    },

    async findAiMetrics(todayStartUtc: Date) {
        const [totalLogs, todayScans, lastScanLog, totalAiPurchaseRequests] = await Promise.all([
            prisma.agentLog.count(),
            prisma.agentLog.count({
                where: {
                    action: { startsWith: 'SCAN_INVENTORY' },
                    triggered_at: { gte: todayStartUtc }
                }
            }),
            prisma.agentLog.findFirst({
                where: { action: { startsWith: 'SCAN_INVENTORY' } },
                orderBy: { triggered_at: 'desc' },
                select: {
                    triggered_at: true,
                    reasoning: true,
                    result: true,
                    output: true
                }
            }),
            prisma.purchaseRequest.count({ where: { aiGenerated: true } })
        ]);

        let lastSupplierName: string | null = null;
        if (lastScanLog?.output) {
            try {
                const parsed = JSON.parse(lastScanLog.output) as { recommendedSupplierId?: string };
                if (parsed.recommendedSupplierId) {
                    const supplier = await prisma.supplier.findUnique({
                        where: { id: parsed.recommendedSupplierId },
                        select: { name: true }
                    });
                    lastSupplierName = supplier?.name ?? null;
                }
            } catch {
                // Ignore malformed JSON output in historical logs
            }
        }

        return {
            totalLogs,
            todayScans,
            widget: lastScanLog
                ? {
                      lastScanTime: lastScanLog.triggered_at,
                      reasoning: lastScanLog.reasoning,
                      result: lastScanLog.result,
                      lastSupplierSelected: lastSupplierName,
                      totalAiPurchaseRequests
                  }
                : null
        };
    },

    async findRecentActivities() {
        const [orders, imports, aiLogs, prs] = await Promise.all([
            prisma.order.findMany({
                take: 5,
                orderBy: { createdAt: 'desc' },
                select: {
                    id: true,
                    status: true,
                    totalAmount: true,
                    createdAt: true,
                    user: { select: { name: true } }
                }
            }),
            prisma.inventoryTransaction.findMany({
                where: { type: InventoryTransactionType.IMPORT },
                take: 5,
                orderBy: { createdAt: 'desc' },
                select: {
                    id: true,
                    quantity: true,
                    reason: true,
                    createdAt: true,
                    productId: true,
                    ingredient: { select: { name: true } }
                }
            }),
            prisma.agentLog.findMany({
                take: 5,
                orderBy: { triggered_at: 'desc' },
                select: {
                    id: true,
                    action: true,
                    result: true,
                    reasoning: true,
                    triggered_at: true
                }
            }),
            prisma.purchaseRequest.findMany({
                take: 5,
                orderBy: { createdAt: 'desc' },
                select: {
                    id: true,
                    requestNumber: true,
                    status: true,
                    totalAmount: true,
                    createdAt: true,
                    supplier: { select: { name: true } }
                }
            })
        ]);

        const importProductIds = Array.from(
            new Set(imports.map((i) => i.productId).filter((id): id is string => Boolean(id)))
        );
        const importProducts =
            importProductIds.length > 0
                ? await prisma.product.findMany({
                      where: { id: { in: importProductIds } },
                      select: { id: true, name: true }
                  })
                : [];
        const productById = new Map(importProducts.map((p) => [p.id, p]));

        return { orders, imports, aiLogs, prs, productById };
    }
};

export type DashboardOrderRecord = Awaited<ReturnType<typeof dashboardRepository.findOrdersInRange>>[number];
export type DashboardCatalogProduct = Awaited<ReturnType<typeof dashboardRepository.findCatalogProducts>>[number];
export type DashboardIngredientRecord = Awaited<ReturnType<typeof dashboardRepository.findIngredientsWithBatches>>[number];
export type DashboardInventoryTxRecord = Awaited<ReturnType<typeof dashboardRepository.findInventoryTransactionsInRange>>[number];
