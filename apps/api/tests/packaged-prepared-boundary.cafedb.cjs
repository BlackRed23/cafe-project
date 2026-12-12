'use strict';

require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { prisma, Prisma, OrderStatus, PaymentMethod } = require('@cafe-project/database');

const { recipeService } = require('../src/modules/recipe/recipe.service');
const { orderRepository } = require('../src/modules/order/order.repository');
const { productRepository } = require('../src/modules/product/product.repository');
const { importInventory, adjustInventory } = require('../src/modules/inventory/inventory.service');
const { reconcileStock } = require('../src/modules/inventory/inventory-adjustment.service');

test('Packaged vs Prepared business boundary invariants', async (t) => {
    const suffix = randomUUID().slice(0, 8);
    const createdIds = {
        users: [],
        categories: [],
        suppliers: [],
        ingredients: [],
        products: [],
        orders: [],
        purchaseRequests: [],
        purchaseOrders: [],
    };

    try {
        const user = await prisma.user.create({
            data: {
                name: `Boundary Admin ${suffix}`,
                email: `boundary-${suffix}@test.invalid`,
                role: 'ADMIN',
            },
        });
        createdIds.users.push(user.id);

        const category = await prisma.category.create({
            data: { name: `Boundary Cat ${suffix}` },
        });
        createdIds.categories.push(category.id);

        const supplier = await prisma.supplier.create({
            data: { name: `Boundary Supplier ${suffix}`, status: 'ACTIVE' },
        });
        createdIds.suppliers.push(supplier.id);

        const ingredient = await prisma.ingredient.create({
            data: {
                name: `Boundary Coffee Bean ${suffix}`,
                sku: `ING-BND-${suffix}`,
                baseUnit: 'g',
                quantity: new Prisma.Decimal(1000),
                reserved: new Prisma.Decimal(0),
                costPerBaseUnit: new Prisma.Decimal(100),
                isActive: true,
                expiryClassification: 'PERISHABLE',
                expiryClassificationRequired: false,
                batches: {
                    create: {
                        batchCode: `ING-BATCH-${suffix}`,
                        quantityInitial: new Prisma.Decimal(1000),
                        quantityRemaining: new Prisma.Decimal(1000),
                        unitCost: new Prisma.Decimal(100),
                        qualityStatus: 'AVAILABLE',
                        expirationDate: new Date('2099-01-01T00:00:00.000Z'),
                    },
                },
            },
        });
        createdIds.ingredients.push(ingredient.id);

        // 1. Packaged product (requiresRecipe = false) with physical stock + batches
        const packaged = await prisma.product.create({
            data: {
                name: `Packaged Item ${suffix}`,
                sku: `PKG-BND-${suffix}`,
                price: new Prisma.Decimal(50000),
                costPrice: new Prisma.Decimal(20000),
                servingUnit: 'hộp',
                categoryId: category.id,
                isActive: true,
                requiresRecipe: false,
                inventory: {
                    create: {
                        quantity: 10,
                        reservedStock: 0,
                        unit: 'hộp',
                        batches: {
                            create: {
                                batchCode: `PKG-BATCH-${suffix}`,
                                quantity: 10,
                                expirationDate: new Date('2099-01-01T00:00:00.000Z'),
                            },
                        },
                    },
                },
            },
            include: { inventory: { include: { batches: true } } },
        });
        createdIds.products.push(packaged.id);

        // 2. Unclassified product (requiresRecipe = null)
        const unclassified = await prisma.product.create({
            data: {
                name: `Unclassified Item ${suffix}`,
                sku: `UNC-BND-${suffix}`,
                price: new Prisma.Decimal(30000),
                costPrice: new Prisma.Decimal(10000),
                servingUnit: 'ly',
                categoryId: category.id,
                isActive: true,
                requiresRecipe: null,
            },
        });
        createdIds.products.push(unclassified.id);

        // 3. Prepared product (requiresRecipe = true)
        const prepared = await prisma.product.create({
            data: {
                name: `Prepared Drink ${suffix}`,
                sku: `PRP-BND-${suffix}`,
                price: new Prisma.Decimal(45000),
                costPrice: new Prisma.Decimal(15000),
                servingUnit: 'ly',
                categoryId: category.id,
                isActive: true,
                requiresRecipe: true,
            },
        });
        createdIds.products.push(prepared.id);

        // =========================================================================
        // INVARIANT 1: Block recipe create/activate/preview for packaged & null
        // =========================================================================
        await t.test('1. Blocks recipe createVersion, activateVersion, previewCost for requiresRecipe=false and null', async () => {
            const recipePayload = {
                yieldQuantity: 1,
                laborCost: 0,
                overheadCost: 0,
                ingredients: [{ ingredientId: ingredient.id, quantity: 20, unit: 'g' }],
            };

            await assert.rejects(
                recipeService.createVersion(packaged.id, recipePayload),
                (err) => err.statusCode === 400
            );
            await assert.rejects(
                recipeService.previewCost(packaged.id, recipePayload),
                (err) => err.statusCode === 400
            );
            await assert.rejects(
                recipeService.createVersion(unclassified.id, recipePayload),
                (err) => err.statusCode === 400
            );
            await assert.rejects(
                recipeService.previewCost(unclassified.id, recipePayload),
                (err) => err.statusCode === 400
            );

            // Seed a legacy dirty recipe directly in DB for packaged product, verify activateVersion is blocked
            const dirtyRecipe = await prisma.recipe.create({
                data: {
                    productId: packaged.id,
                    version: 1,
                    isActive: true,
                    yieldQuantity: new Prisma.Decimal(1),
                    laborCost: new Prisma.Decimal(0),
                    overheadCost: new Prisma.Decimal(0),
                    ingredients: {
                        create: {
                            ingredientId: ingredient.id,
                            quantity: new Prisma.Decimal(20),
                            unit: 'g',
                            quantityBase: new Prisma.Decimal(20),
                        },
                    },
                },
            });

            await assert.rejects(
                recipeService.activateVersion(packaged.id, dirtyRecipe.id),
                (err) => err.statusCode === 400
            );
        });

        // =========================================================================
        // INVARIANT 2: Selling packaged product (even with dirty active recipe)
        // deducts finished Inventory (FEFO), sets recipeId=null, never touches Ingredient
        // =========================================================================
        await t.test('2. Order creation & consumption branches by requiresRecipe, ignoring dirty recipe on packaged product', async () => {
            // Unclassified product -> blocked (400)
            await assert.rejects(
                orderRepository.create(user.id, {
                    items: [{ productId: unclassified.id, quantity: 1, toppings: [] }],
                    paymentMethod: PaymentMethod.CASH,
                }),
                (err) => err.statusCode === 400
            );

            // Prepared product without active recipe -> blocked (400)
            await assert.rejects(
                orderRepository.create(user.id, {
                    items: [{ productId: prepared.id, quantity: 1, toppings: [] }],
                    paymentMethod: PaymentMethod.CASH,
                }),
                (err) => err.statusCode === 400
            );

            // Packaged product (which currently has a dirty active recipe in DB!) -> MUST use finished Inventory
            const order = await orderRepository.create(user.id, {
                items: [{ productId: packaged.id, quantity: 2, toppings: [] }],
                paymentMethod: PaymentMethod.CASH,
            });
            createdIds.orders.push(order.id);

            assert.equal(order.items.length, 1);
            assert.equal(order.items[0].recipeId, null);
            assert.equal(order.items[0].recipeVersion, null);

            const ingAfterReserve = await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredient.id } });
            assert.equal(ingAfterReserve.reserved.toString(), '0');
            assert.equal(ingAfterReserve.quantity.toString(), '1000');

            const invAfterReserve = await prisma.inventory.findUniqueOrThrow({ where: { productId: packaged.id } });
            assert.equal(invAfterReserve.quantity, 10);
            assert.equal(invAfterReserve.reservedStock, 2);

            // Transition PENDING -> PROCESSING -> PREPARING (consumes stock)
            const processing = await orderRepository.updateStatus(order, OrderStatus.PROCESSING, user.id);
            await orderRepository.updateStatus(processing, OrderStatus.PREPARING, user.id);

            const ingAfterConsume = await prisma.ingredient.findUniqueOrThrow({ where: { id: ingredient.id } });
            assert.equal(ingAfterConsume.reserved.toString(), '0');
            assert.equal(ingAfterConsume.quantity.toString(), '1000');

            const invAfterConsume = await prisma.inventory.findUniqueOrThrow({
                where: { productId: packaged.id },
                include: { batches: true },
            });
            assert.equal(invAfterConsume.quantity, 8);
            assert.equal(invAfterConsume.reservedStock, 0);
            assert.equal(invAfterConsume.batches[0].quantity, 8);
        });

        // =========================================================================
        // INVARIANT 3: Block requiresRecipe transitions when blockers exist
        // =========================================================================
        await t.test('3. Blocks unsafe requiresRecipe transitions (to null, true->false, false->true)', async () => {
            // 3a. Cannot revert classified product back to null
            await assert.rejects(
                productRepository.update(packaged.id, { requiresRecipe: null }, undefined, user.id),
                (err) => err.statusCode === 409
            );
            await assert.rejects(
                productRepository.update(prepared.id, { requiresRecipe: null }, undefined, user.id),
                (err) => err.statusCode === 409
            );

            // 3b. true -> false blocked when active recipe exists
            const validRecipe = await recipeService.createVersion(prepared.id, {
                yieldQuantity: 1,
                laborCost: 0,
                overheadCost: 0,
                ingredients: [{ ingredientId: ingredient.id, quantity: 10, unit: 'g' }],
            });
            await assert.rejects(
                productRepository.update(prepared.id, { requiresRecipe: false }, undefined, user.id),
                (err) => err.statusCode === 409
            );

            // Create an open order referencing the recipe, then deactivate recipe -> still blocked by open order!
            const prepOrder = await orderRepository.create(user.id, {
                items: [{ productId: prepared.id, quantity: 1, toppings: [] }],
                paymentMethod: PaymentMethod.CASH,
            });
            createdIds.orders.push(prepOrder.id);

            await prisma.recipe.update({ where: { id: validRecipe.id }, data: { isActive: false } });
            await assert.rejects(
                productRepository.update(prepared.id, { requiresRecipe: false }, undefined, user.id),
                (err) => err.statusCode === 409
            );

            // 3c. false -> true blocked when physical stock / batch > 0
            await assert.rejects(
                productRepository.update(packaged.id, { requiresRecipe: true }, undefined, user.id),
                (err) => err.statusCode === 409
            );

            // Create a zero-stock packaged product with an open PR -> blocked!
            const packagedWithPr = await prisma.product.create({
                data: {
                    name: `Packaged PR ${suffix}`,
                    sku: `PKG-PR-${suffix}`,
                    price: new Prisma.Decimal(20000),
                    costPrice: new Prisma.Decimal(10000),
                    servingUnit: 'hộp',
                    categoryId: category.id,
                    isActive: true,
                    requiresRecipe: false,
                    inventory: { create: { quantity: 0, reservedStock: 0, unit: 'hộp' } },
                },
                include: { inventory: true },
            });
            createdIds.products.push(packagedWithPr.id);

            const pr = await prisma.purchaseRequest.create({
                data: {
                    requestNumber: `PR-BND-${suffix}`,
                    status: 'PENDING',
                    supplierId: supplier.id,
                    requestedBy: user.id,
                    items: {
                        create: {
                            productId: packagedWithPr.id,
                            inventoryId: packagedWithPr.inventory.id,
                            quantity: 5,
                        },
                    },
                },
            });
            createdIds.purchaseRequests.push(pr.id);

            await assert.rejects(
                productRepository.update(packagedWithPr.id, { requiresRecipe: true }, undefined, user.id),
                (err) => err.statusCode === 409
            );
        });

        // =========================================================================
        // INVARIANT 4: Block finished-product inventory import/adjust/reconcile
        // for prepared (requiresRecipe=true) products
        // =========================================================================
        await t.test('4. Blocks finished-product import, adjust, and reconcileStock for requiresRecipe=true', async () => {
            // Seed a legacy Inventory + Batch row attached to prepared product directly in DB
            const dirtyInv = await prisma.inventory.create({
                data: {
                    productId: prepared.id,
                    quantity: 5,
                    reservedStock: 0,
                    unit: 'ly',
                    batches: {
                        create: {
                            batchCode: `PRP-DIRTY-BATCH-${suffix}`,
                            quantity: 5,
                            expirationDate: new Date('2099-01-01T00:00:00.000Z'),
                        },
                    },
                },
                include: { batches: true },
            });

            await assert.rejects(
                importInventory(
                    {
                        inventoryId: dirtyInv.id,
                        quantity: 3,
                        batchCode: `PRP-NEW-${suffix}`,
                        expirationDate: '2099-01-01T00:00:00.000Z',
                    },
                    user.id
                ),
                (err) => err.statusCode === 400
            );

            await assert.rejects(
                adjustInventory(
                    {
                        inventoryId: dirtyInv.id,
                        batchId: dirtyInv.batches[0].id,
                        quantity: -1,
                        note: 'test',
                    },
                    user.id
                ),
                (err) => err.statusCode === 400
            );

            await assert.rejects(
                reconcileStock(
                    {
                        kind: 'PRODUCT',
                        itemId: dirtyInv.id,
                        batchId: dirtyInv.batches[0].id,
                        expectedQuantity: 5,
                        actualQuantity: 4,
                        expectedUpdatedAt: dirtyInv.updatedAt.toISOString(),
                        reason: 'test reconcile',
                        requestId: `req-reconcile-${suffix}`,
                    },
                    user.id
                ),
                (err) => err.statusCode === 400
            );
        });
    } finally {
        // Respect append-only InventoryTransaction ledger: deactivate/close temporary test fixtures cleanly.
        if (createdIds.orders.length) {
            await prisma.order.updateMany({
                where: { id: { in: createdIds.orders }, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
                data: { status: OrderStatus.CANCELLED },
            });
        }
        if (createdIds.purchaseRequests.length) {
            await prisma.purchaseRequest.updateMany({
                where: { id: { in: createdIds.purchaseRequests } },
                data: { status: 'REJECTED' },
            });
        }
        if (createdIds.products.length) {
            await prisma.recipe.updateMany({
                where: { productId: { in: createdIds.products }, isActive: true },
                data: { isActive: false },
            });
            await prisma.product.updateMany({
                where: { id: { in: createdIds.products } },
                data: { isActive: false, deletedAt: new Date() },
            });
        }
        if (createdIds.ingredients.length) {
            await prisma.ingredient.updateMany({
                where: { id: { in: createdIds.ingredients } },
                data: { isActive: false, deletedAt: new Date() },
            });
        }
        await prisma.$disconnect();
    }
});
