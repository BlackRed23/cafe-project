const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const pgUrl = process.env.CAFE_REGRESSION_PG_URL || process.env.DATABASE_URL;
assert.ok(pgUrl, 'Disposable CAFE_REGRESSION_PG_URL is required for PostgreSQL suite');
const parsedPgUrl = new URL(pgUrl);
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(parsedPgUrl.hostname.toLowerCase()), `Refusing non-loopback PG host: ${parsedPgUrl.hostname}`);
assert.notEqual(parsedPgUrl.pathname.replace(/^\//, '').toLowerCase(), 'cafedb', 'Refusing business database cafedb');
process.env.DATABASE_URL = pgUrl;

const {
    prisma,
    prepareInventoryAlert,
    claimInventoryAlert,
    isInventoryAlertClaimCurrent,
    readCommittedInventoryEventScope
} = require(path.resolve('packages/database/dist/index.js'));
const { simulateSaleService } = require(path.resolve('apps/api/dist/modules/simulate-sale/simulate-sale.service.js'));
const { simulateSaleRepository } = require(path.resolve('apps/api/dist/modules/simulate-sale/simulate-sale.repository.js'));
const { recoverPendingInventoryAlerts } = require(path.resolve('apps/agent/dist/services/restricted-analysis.js'));

const TEST_PREFIX = 'simrb_test_';
const alertKey = (kind, id) => `agent.inventory-alert.v1.${kind}.${id}`;

async function findAdminUser() {
    const [dbIdentity] = await prisma.$queryRaw`SELECT current_database() AS db`;
    assert.ok(dbIdentity && String(dbIdentity.db).toLowerCase() !== 'cafedb', 'Refusing write to business database cafedb');
    const admin = await prisma.user.findFirst({
        where: { role: 'ADMIN', isActive: true },
        select: { id: true, email: true }
    });
    assert.ok(admin, 'Active ADMIN user required in PostgreSQL');
    return admin;
}

function makeConsecutiveDays(count, startDateStr = '2026-11-01') {
    const start = Date.parse(startDateStr + 'T00:00:00Z');
    return Array.from({ length: count }, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));
}

async function createIsolatedFixtures() {
    const suffix = randomUUID().slice(0, 8);
    const category = await prisma.category.findFirst({ select: { id: true } });
    assert.ok(category, 'Category required in PostgreSQL');

    const expLot1 = new Date(Date.now() + 60 * 86400000);
    const expLot2 = new Date(Date.now() + 120 * 86400000);

    // Packaged Product A: 100 units across 2 FEFO lots (60 + 40), minThreshold = 30
    const prodA = await prisma.product.create({
        data: {
            name: `Test Packaged A ${suffix}`,
            sku: `TPKG-A-${suffix}`,
            price: 50000,
            categoryId: category.id,
            isActive: true,
            requiresRecipe: false,
            servingUnit: 'gói',
            inventory: {
                create: {
                    quantity: 100,
                    reservedStock: 0,
                    minThreshold: 30,
                    unit: 'gói',
                    batches: {
                        create: [
                            { batchCode: `LOT-A1-${suffix}`, quantity: 60, expirationDate: expLot1 },
                            { batchCode: `LOT-A2-${suffix}`, quantity: 40, expirationDate: expLot2 }
                        ]
                    }
                }
            }
        },
        include: { inventory: { include: { batches: { orderBy: { expirationDate: 'asc' } } } } }
    });

    // Packaged Product B: 50 units in 1 lot, minThreshold = 10
    const prodB = await prisma.product.create({
        data: {
            name: `Test Packaged B ${suffix}`,
            sku: `TPKG-B-${suffix}`,
            price: 40000,
            categoryId: category.id,
            isActive: true,
            requiresRecipe: false,
            servingUnit: 'hộp',
            inventory: {
                create: {
                    quantity: 50,
                    reservedStock: 0,
                    minThreshold: 10,
                    unit: 'hộp',
                    batches: {
                        create: [
                            { batchCode: `LOT-B1-${suffix}`, quantity: 50, expirationDate: expLot2 }
                        ]
                    }
                }
            }
        },
        include: { inventory: { include: { batches: true } } }
    });

    // Shared Ingredient + 2 Prepared Recipe Products (for TC04)
    const sharedIng = await prisma.ingredient.create({
        data: {
            sku: `TING-${suffix}`,
            name: `Test Shared Beans ${suffix}`,
            baseUnit: 'g',
            quantity: 1000,
            reserved: 0,
            minThreshold: 100,
            isActive: true,
            expiryClassification: 'PERISHABLE',
            expiryClassificationRequired: true,
            batches: {
                create: [
                    {
                        batchCode: `ING-LOT1-${suffix}`,
                        quantityInitial: 1000,
                        quantityRemaining: 1000,
                        unitCost: 0.5,
                        qualityStatus: 'AVAILABLE',
                        expirationDate: expLot2
                    }
                ]
            }
        },
        include: { batches: true }
    });

    const drink1 = await prisma.product.create({
        data: {
            name: `Test Latte ${suffix}`,
            sku: `TDRK-1-${suffix}`,
            price: 45000,
            categoryId: category.id,
            isActive: true,
            requiresRecipe: true,
            servingUnit: 'Ly',
            recipes: {
                create: {
                    version: 1,
                    isActive: true,
                    yieldQuantity: 1,
                    effectiveFrom: new Date(Date.now() - 86400000),
                    ingredients: {
                        create: [{ ingredientId: sharedIng.id, quantity: 20, unit: 'g', quantityBase: 20, isOptional: false }]
                    }
                }
            }
        }
    });

    const drink2 = await prisma.product.create({
        data: {
            name: `Test Espresso ${suffix}`,
            sku: `TDRK-2-${suffix}`,
            price: 35000,
            categoryId: category.id,
            isActive: true,
            requiresRecipe: true,
            servingUnit: 'Ly',
            recipes: {
                create: {
                    version: 1,
                    isActive: true,
                    yieldQuantity: 1,
                    effectiveFrom: new Date(Date.now() - 86400000),
                    ingredients: {
                        create: [{ ingredientId: sharedIng.id, quantity: 15, unit: 'g', quantityBase: 15, isOptional: false }]
                    }
                }
            }
        }
    });

    return { prodA, prodB, sharedIng, drink1, drink2 };
}

describe('TC01-TC16 & BEFORE/AFTER benchmark on real PostgreSQL', () => {
    let admin, prodA, prodB, sharedIng, drink1, drink2;
    const originalQty = 100;
    const minThreshold = 30;
    let lotA1Id, lotA2Id, origAiSetting;

    const restoreAiSetting = async () => {
        if (origAiSetting) {
            await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: origAiSetting.value }, update: { value: origAiSetting.value } });
        } else {
            await prisma.systemSetting.deleteMany({ where: { key: 'ai.enabled' } });
        }
    };

    before(async () => {
        admin = await findAdminUser();
        ({ prodA, prodB, sharedIng, drink1, drink2 } = await createIsolatedFixtures());
        lotA1Id = prodA.inventory.batches[0].id;
        lotA2Id = prodA.inventory.batches[1].id;
        origAiSetting = await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } });
    });

    after(async () => {
        if (prodA && prodB && drink1 && drink2) {
            await prisma.product.updateMany({
                where: { id: { in: [prodA.id, prodB.id, drink1.id, drink2.id] } },
                data: { isActive: false }
            }).catch(() => {});
        }
        if (sharedIng) {
            await prisma.ingredient.update({
                where: { id: sharedIng.id },
                data: { isActive: false }
            }).catch(() => {});
        }
        if (prodA && prodB && sharedIng) {
            await prisma.systemSetting.deleteMany({
                where: { key: { in: [alertKey('PRODUCT', prodA.id), alertKey('PRODUCT', prodB.id), alertKey('INGREDIENT', sharedIng.id)] } }
            }).catch(() => {});
        }
        await restoreAiSetting();
        await prisma.$disconnect();
    });

    const assertExactProdAStock = async (label) => {
        const current = await prisma.inventory.findUniqueOrThrow({
            where: { productId: prodA.id },
            include: { batches: true }
        });
        assert.equal(current.quantity, originalQty, `${label}: inventory quantity mismatch`);
        const b1 = current.batches.find(b => b.id === lotA1Id);
        const b2 = current.batches.find(b => b.id === lotA2Id);
        assert.equal(b1.quantity, 60, `${label}: lot1 quantity mismatch`);
        assert.equal(b2.quantity, 40, `${label}: lot2 quantity mismatch`);
    };

    // TC01/TC16 + TC02/TC05 Benchmark BEFORE vs AFTER
    test('TC01/TC16 & TC02/TC05: FEFO single restore and 30-day batch restore (100->20->100)', async () => {
        const sim = await simulateSaleRepository.applyScenario(
            [{ date: '2026-11-01', items: [{ productId: prodA.id, quantity: 5 }] }],
            `${TEST_PREFIX}tc01_${randomUUID().slice(0, 8)}`,
            'TC01 FEFO test',
            admin.id
        );
        const mid = await prisma.inventory.findUniqueOrThrow({ where: { productId: prodA.id }, include: { batches: true } });
        assert.equal(mid.batches.find(b => b.id === lotA1Id).quantity, 55);
        assert.equal(mid.batches.find(b => b.id === lotA2Id).quantity, 40);

        const txnId = sim[0].affectedProducts[0].transactionId;
        const res = await simulateSaleService.restore(txnId, admin.id);
        assert.equal(res.restored, true);
        assert.equal(res.decreasedQuantity, 5);
        assert.equal(res.restoredStock, originalQty);
        assert.equal(res.agentEvaluation.status, 'STOCK_SUFFICIENT');
        await assertExactProdAStock('TC01');

        const dates = makeConsecutiveDays(30);
        const days = dates.map((date, idx) => ({
            date,
            items: [{ productId: prodA.id, quantity: idx < 20 ? 3 : 2 }]
        }));
        await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: 'true' }, update: { value: 'true' } });

        const simBefore = await simulateSaleRepository.applyScenario(days, `${TEST_PREFIX}bench_before_${randomUUID().slice(0, 8)}`, 'Bench BEFORE', admin.id);
        const beforeTxns = simBefore.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        assert.equal(beforeTxns.length, 30);
        const beforeStart = new Date();
        const beforeT0 = Date.now();
        let beforeDispatched = 0, beforeSufficient = 0, beforeLedger = 0;
        for (const tid of beforeTxns) {
            const r = await simulateSaleService.restore(tid, admin.id);
            beforeLedger += r.ledgerCount;
            if (r.agentEvaluation.status === 'DISPATCHED') beforeDispatched += 1;
            if (r.agentEvaluation.status === 'STOCK_SUFFICIENT') beforeSufficient += 1;
        }
        const beforeMs = Date.now() - beforeT0;
        const beforeLogs = await prisma.agentLog.findMany({
            where: {
                triggered_at: { gte: beforeStart },
                action: { in: ['BACKEND_INVENTORY_EVENT_QUALIFIED', 'SIMULATION_RESTORE_STOCK_SUFFICIENT', 'BACKEND_LOW_STOCK_ALERT', 'AGENT_INVENTORY_EVENT_ACCEPTED'] }
            },
            select: { action: true }
        });
        await assertExactProdAStock('BENCH_BEFORE');
        await new Promise(r => setTimeout(r, 400));

        const simAfter = await simulateSaleRepository.applyScenario(days, `${TEST_PREFIX}bench_after_${randomUUID().slice(0, 8)}`, 'Bench AFTER', admin.id);
        const afterTxns = simAfter.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        assert.equal(afterTxns.length, 30);
        const afterStart = new Date();
        const afterT0 = Date.now();
        const batchRes = await simulateSaleService.restoreBatch({ transactionIds: afterTxns }, admin.id);
        const afterMs = Date.now() - afterT0;
        const afterLogs = await prisma.agentLog.findMany({
            where: {
                triggered_at: { gte: afterStart },
                action: { in: ['BACKEND_INVENTORY_EVENT_QUALIFIED', 'SIMULATION_RESTORE_STOCK_SUFFICIENT', 'BACKEND_LOW_STOCK_ALERT', 'AGENT_INVENTORY_EVENT_ACCEPTED'] }
            },
            select: { action: true }
        });

        assert.equal(batchRes.requestedCount, 30);
        assert.equal(batchRes.succeededCount, 30);
        assert.equal(batchRes.failedCount, 0);
        assert.equal(batchRes.totalRestoredQuantity, 80);
        assert.ok(batchRes.ledgerCount >= 30);
        assert.deepEqual(batchRes.affectedProductIds, [prodA.id]);
        assert.equal(batchRes.agentEvaluation.status, 'STOCK_SUFFICIENT');
        assert.equal(batchRes.agentEvaluation.qualifiedCount, 0);
        assert.equal(afterLogs.filter(l => l.action === 'BACKEND_INVENTORY_EVENT_QUALIFIED').length, 0);
        assert.equal(afterLogs.filter(l => l.action === 'SIMULATION_RESTORE_STOCK_SUFFICIENT').length, 1);
        await assertExactProdAStock('BENCH_AFTER');

        console.log('[BENCHMARK_RESULT]', JSON.stringify({
            product: prodA.name, originalQty, minThreshold, soldAcross30Days: 80,
            before: { requests: 30, ledgerRows: beforeLedger, agentEventsDispatched: beforeDispatched, sufficientNotifications: beforeSufficient, agentLogsCount: beforeLogs.length, durationMs: beforeMs },
            after: { requests: 1, ledgerRows: batchRes.ledgerCount, agentEventsDispatched: batchRes.agentEvaluation.status === 'DISPATCHED' ? 1 : 0, sufficientNotifications: afterLogs.filter(l => l.action === 'SIMULATION_RESTORE_STOCK_SUFFICIENT').length, agentLogsCount: afterLogs.length, durationMs: afterMs }
        }));
    });

    // TC03 + TC04
    test('TC03 & TC04: multiple packaged products, duplicate IDs, and shared prepared ingredient deduplicated', async () => {
        const sim = await simulateSaleRepository.applyScenario(
            [
                { date: '2026-11-01', items: [{ productId: prodA.id, quantity: 2 }, { productId: prodB.id, quantity: 3 }] },
                { date: '2026-11-02', items: [{ productId: prodA.id, quantity: 1 }, { productId: prodB.id, quantity: 2 }] }
            ],
            `${TEST_PREFIX}tc03_${randomUUID().slice(0, 8)}`,
            'TC03',
            admin.id
        );
        const txns = sim.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        const batch = await simulateSaleService.restoreBatch({ transactionIds: [...txns, txns[0], txns[1]] }, admin.id);
        assert.equal(batch.requestedCount, 4);
        assert.equal(batch.succeededCount, 4);
        assert.deepEqual(batch.affectedProductIds, [prodA.id, prodB.id].sort());
        assert.equal(batch.agentEvaluation.status, 'STOCK_SUFFICIENT');
        await assertExactProdAStock('TC03');

        const simIng = await simulateSaleRepository.applyScenario(
            [
                { date: '2026-11-01', items: [{ productId: drink1.id, quantity: 2 }, { productId: drink2.id, quantity: 2 }] },
                { date: '2026-11-02', items: [{ productId: drink1.id, quantity: 1 }, { productId: drink2.id, quantity: 1 }] }
            ],
            `${TEST_PREFIX}tc04_${randomUUID().slice(0, 8)}`,
            'TC04 recipe',
            admin.id
        );
        const ingTxns = simIng.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        const ingBatch = await simulateSaleService.restoreBatch({ transactionIds: ingTxns }, admin.id);
        assert.equal(ingBatch.succeededCount, 4);
        assert.equal(ingBatch.failedCount, 0);
        assert.deepEqual(ingBatch.affectedIngredientIds, [sharedIng.id]);
        const ingAfter = await prisma.ingredient.findUniqueOrThrow({ where: { id: sharedIng.id }, include: { batches: true } });
        assert.equal(Number(ingAfter.quantity), 1000);
        assert.equal(Number(ingAfter.batches[0].quantityRemaining), 1000);
        const verifiedScope = await readCommittedInventoryEventScope(prisma, {
            triggerType: 'SIMULATION_CHANGED', sourceId: ingBatch.batchId, actorId: admin.id
        });
        assert.deepEqual(verifiedScope.ingredientIds, [sharedIng.id]);
    });

    // TC06/TC12 + TC14
    test('TC06/TC12 & TC14: below-threshold AI-disabled durability, alert clear, and discontinued product skip', async () => {
        const sim = await simulateSaleRepository.applyScenario(
            [
                { date: '2026-11-01', items: [{ productId: prodA.id, quantity: 75 }] },
                { date: '2026-11-02', items: [{ productId: prodA.id, quantity: 5 }] }
            ],
            `${TEST_PREFIX}tc06_${randomUUID().slice(0, 8)}`,
            'TC06/12',
            admin.id
        );
        const [t1, t2] = sim.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: 'false' }, update: { value: 'false' } });
        const partial = await simulateSaleService.restoreBatch({ transactionIds: [t2] }, admin.id);
        assert.equal(partial.succeededCount, 1);
        assert.equal(partial.agentEvaluation.qualifiedCount, 1);
        assert.equal(partial.agentEvaluation.status, 'AGENT_DISABLED');
        const storedAlert = await prisma.systemSetting.findUnique({ where: { key: alertKey('PRODUCT', prodA.id) } });
        assert.ok(storedAlert);
        assert.equal(JSON.parse(storedAlert.value).status, 'PENDING');

        await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: 'true' }, update: { value: 'true' } });
        const rest = await simulateSaleService.restoreBatch({ transactionIds: [t1] }, admin.id);
        assert.equal(rest.agentEvaluation.status, 'STOCK_SUFFICIENT');
        assert.equal(await prisma.systemSetting.findUnique({ where: { key: alertKey('PRODUCT', prodA.id) } }), null);
        await assertExactProdAStock('TC06');

        const simDisc = await simulateSaleRepository.applyScenario(
            [{ date: '2026-11-01', items: [{ productId: prodA.id, quantity: 2 }] }],
            `${TEST_PREFIX}tc14_${randomUUID().slice(0, 8)}`,
            'TC14',
            admin.id
        );
        const discTxnId = simDisc[0].affectedProducts[0].transactionId;
        try {
            await prisma.product.update({ where: { id: prodA.id }, data: { isActive: false } });
            const resDisc = await simulateSaleService.restoreBatch({ transactionIds: [discTxnId] }, admin.id);
            assert.equal(resDisc.succeededCount, 1);
            assert.equal(resDisc.agentEvaluation.status, 'SKIPPED_DISCONTINUED');
            assert.equal(resDisc.agentEvaluation.qualifiedCount, 0);
        } finally {
            await prisma.product.update({ where: { id: prodA.id }, data: { isActive: true } });
        }
        await assertExactProdAStock('TC14');
    });

    // TC09 & TC10
    test('TC09 & TC10: replay idempotency and concurrent duplicate batch requests', async () => {
        const sim = await simulateSaleRepository.applyScenario(
            [
                { date: '2026-11-01', items: [{ productId: prodA.id, quantity: 3 }] },
                { date: '2026-11-02', items: [{ productId: prodA.id, quantity: 4 }] }
            ],
            `${TEST_PREFIX}tc09_${randomUUID().slice(0, 8)}`,
            'TC09/10',
            admin.id
        );
        const txns = sim.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        const [r1, r2] = await Promise.all([
            simulateSaleService.restoreBatch({ transactionIds: txns }, admin.id),
            simulateSaleService.restoreBatch({ transactionIds: txns }, admin.id)
        ]);
        assert.equal(r1.succeededCount + r2.succeededCount, 2);
        assert.equal(r1.failedCount + r2.failedCount, 2);
        await assertExactProdAStock('TC10');

        const replay = await simulateSaleService.restoreBatch({ transactionIds: txns }, admin.id);
        assert.equal(replay.succeededCount, 0);
        assert.equal(replay.failedCount, 2);
        assert.equal(replay.ledgerCount, 0);
        await assertExactProdAStock('TC09');
    });

    // TC11 + TC13
    test('TC11 & TC13: stale running Agent claim invalidated on restore and startup recovery when disabled', async () => {
        const sim = await simulateSaleRepository.applyScenario(
            [{ date: '2026-11-01', items: [{ productId: prodA.id, quantity: 80 }] }],
            `${TEST_PREFIX}tc11_${randomUUID().slice(0, 8)}`,
            'TC11',
            admin.id
        );
        const txnId = sim[0].affectedProducts[0].transactionId;
        const lowEvent = { triggerType: 'SIMULATION_CHANGED', sourceId: `${TEST_PREFIX}low_${randomUUID().slice(0, 8)}`, actorId: admin.id };
        assert.equal(await prepareInventoryAlert(prisma, 'PRODUCT', prodA.id, lowEvent), true);
        const claim = await claimInventoryAlert(prisma, 'PRODUCT', prodA.id, lowEvent);
        assert.ok(claim && claim.attempt);
        assert.equal(await isInventoryAlertClaimCurrent(prisma, 'PRODUCT', prodA.id, claim.attempt), true);

        const batch = await simulateSaleService.restoreBatch({ transactionIds: [txnId] }, admin.id);
        assert.equal(batch.agentEvaluation.status, 'STOCK_SUFFICIENT');
        assert.equal(await isInventoryAlertClaimCurrent(prisma, 'PRODUCT', prodA.id, claim.attempt), false);
        await assertExactProdAStock('TC11');

        await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: 'false' }, update: { value: 'false' } });
        const disabledRec = await recoverPendingInventoryAlerts('STARTUP');
        assert.equal(disabledRec.status, 'DISABLED');
        await restoreAiSetting();
    });

    // TC15 + TC07/TC08
    test('TC15 & TC07/TC08: partial failure batch and open PENDING/APPROVED PR reconciliation without auto-cancel', async (t) => {
        const sim = await simulateSaleRepository.applyScenario(
            [
                { date: '2026-11-01', items: [{ productId: prodA.id, quantity: 1 }] },
                { date: '2026-11-02', items: [{ productId: prodA.id, quantity: 2 }] }
            ],
            `${TEST_PREFIX}tc15_${randomUUID().slice(0, 8)}`,
            'TC15',
            admin.id
        );
        const [t1, t2] = sim.flatMap(d => d.affectedProducts.map(p => p.transactionId));
        await simulateSaleService.restoreBatch({ transactionIds: [t1] }, admin.id);
        const partial = await simulateSaleService.restoreBatch({ transactionIds: [t1, t2, 'nonexistent_txn_id'] }, admin.id);
        assert.equal(partial.requestedCount, 3);
        assert.equal(partial.succeededCount, 1);
        assert.equal(partial.failedCount, 2);
        assert.equal(partial.restored[0].transactionId, t2);
        assert.ok(partial.failed.some(f => f.transactionId === t1 && f.statusCode === 409));
        assert.ok(partial.failed.some(f => f.transactionId === 'nonexistent_txn_id' && f.statusCode === 404));
        assert.equal(partial.agentEvaluation.status, 'STOCK_SUFFICIENT');
        await assertExactProdAStock('TC15');

        const fixture = await prisma.purchaseRequest.create({ data: {
            requestNumber: TEST_PREFIX + randomUUID(), status: 'PENDING',
            items: { create: { productId: prodA.id, inventoryId: prodA.inventory.id, quantity: 2 } }
        } });
        t.after(() => prisma.purchaseRequest.delete({ where: { id: fixture.id } }));
        const openPrItem = await prisma.purchaseRequestItem.findFirst({
            where: {
                requestId: fixture.id, productId: prodA.id,
                request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } },
                product: { isActive: true, deletedAt: null, requiresRecipe: false, inventory: { quantity: { gte: 1 } } }
            },
            include: { request: { select: { id: true, status: true } } }
        });
        assert.ok(openPrItem, 'Open PR item expected for TC07/TC08 check');
        const origStatus = openPrItem.request.status;
        const simPr = await simulateSaleRepository.applyScenario(
            [{ date: '2026-11-01', items: [{ productId: openPrItem.productId, quantity: 1 }] }],
            `${TEST_PREFIX}tc07_${randomUUID().slice(0, 8)}`,
            'TC07/08',
            admin.id
        );
        const prTxnId = simPr[0].affectedProducts[0].transactionId;
        await prisma.systemSetting.upsert({ where: { key: 'ai.enabled' }, create: { key: 'ai.enabled', value: 'false' }, update: { value: 'false' } });
        const prRes = await simulateSaleService.restoreBatch({ transactionIds: [prTxnId] }, admin.id);
        assert.equal(prRes.succeededCount, 1);
        assert.equal(prRes.agentEvaluation.hasOpenPurchaseRequest, true);
        assert.equal(prRes.agentEvaluation.qualifiedCount, 1);
        const prAfter = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: openPrItem.request.id }, select: { status: true } });
        assert.equal(prAfter.status, origStatus, 'PR must never be auto-cancelled');
        await restoreAiSetting();
    });
});
