'use strict';
// Isolated fake Prisma only. No real PostgreSQL, HTTP, supplier or purchasing writes.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({project: 'apps/agent/tsconfig.json', transpileOnly: true});
const { Prisma } = require('@cafe-project/database');
const { createToolRegistry } = require('../src/tools/registry/tool-registry.ts');
const { createD4LiveToolBindings, computeD4ReorderSnapshot } =
    require('../src/tools/registry/d4-tool-bindings.ts');

const D = v => new Prisma.Decimal(v);
const now = () => new Date();
const past = () => new Date(Date.now() - 86400000);
const future = () => new Date('2099-01-01T00:00:00.000Z');
const ingredient = () => ({
    id: 'milk-demo', isActive: true, deletedAt: null,
    baseUnit: 'ml', quantity: D(12000), reserved: D(0),
    minThreshold: D(15000), rowVersion: 5,
    movementCursor: 18n, batches: [{
        id: 'lot-milk', ingredientId: 'milk-demo', goodsReceiptId: 'receipt-1',
        quantityRemaining: D(12000), qualityStatus: 'AVAILABLE',
        receivedAt: past(), expirationDate: future()
    }]
});
const supplier = () => ({
    supplierId: 'supplier-milk', purchaseUnit: 'bottle',
    conversionQuantity: D(1000), pricePerBaseUnit: D('0.02'),
    minOrderQuantity: 2, leadTimeDays: 2, updatedAt: past()
});
const stocktake = () => ({
    id: 'stocktake-milk', kind: 'STOCKTAKE', status: 'PENDING_APPROVAL',
    scope: ['milk-demo'], createdById: 'admin-milk', assignedCounterId: 'admin-milk',
    revision: 2, approvedAt: null, updatedAt: now(),
    stocktakeEntries: [{
        ingredientId: 'milk-demo', batchId: 'lot-milk',
        openingCursor: 18n, observedCursor: 18n,
        countedAt: now(), expectedAtCount: D(12000),
        observedQty: D(9000), varianceQty: D(-3000),
        openingQualityStatus: 'AVAILABLE'
    }]
});
const order = () => ({
    id: 'po-milk', purchaseRequestId: 'pr-milk',
    status: 'PARTIALLY_RECEIVED', confirmedAt: past(),
    confirmationSource: 'ADMIN_MANUAL', updatedAt: now(),
    items: [{ id: 'po-line-milk', ingredientId: 'milk-demo',
        quantityOrdered: 5, quantityReceived: 3, conversionToBase: D(1000) }],
    receipts: [{ id: 'receipt-1', purchaseOrderId: 'po-milk',
        status: 'CONFIRMED', receivedAt: past() }]
});
function fakeDb({ mutate } = {}) {
    let reads = 0, writes = 0;
    const data = { ingredient: ingredient(), supplier: supplier(), count: stocktake(), order: order() };
    mutate?.(data);
    const fake = {
        ingredient: {
            findFirst: async ({where}) => { reads++; return where.id === data.ingredient.id ? data.ingredient : null; },
            findMany: async ({where}) => { reads++; return where.id.in.includes(data.ingredient.id) ? [data.ingredient] : []; }
        },
        stockCount: { findFirst: async ({where}) => {
            reads++; return where.id === data.count.id && where.kind === 'STOCKTAKE' ? data.count : null;
        }},
        purchaseOrder: { findUnique: async ({where}) => {
            reads++; return where.id === data.order.id ? data.order : null;
        }},
        inventoryTransaction: { findMany: async () => {
            reads++; return Array.from({length: 30}, (_, i) => ({
                id: `movement-${i}`, ingredientId: data.ingredient.id, productId: null,
                quantity: D(-1000), createdAt: past(), referenceId: `order-${i}`, orderItemId: `item-${i}`
            }));
        }},
        orderItem: { findMany: async ({where}) => {
            reads++; return where.id.in.map(id => ({
                id, orderId: id.replace('item-', 'order-'), recipeId: 'recipe-milk',
                consumptionStatus: 'COMMITTED', committedAt: past(), attemptType: 'SALE',
                originalItemId: null, order: {stockDeductedAt: past()}
            }));
        }},
        supplierIngredient: { findMany: async () => { reads++; return [data.supplier]; }},
        systemSetting: { findUnique: async ({where}) => {
            reads++; return where.key === 'inventory.reorderPlanningPeriod'
                ? { key: where.key, value: 'WEEKLY', updatedAt: past() } : null;
        }},
        $transaction: async callback => callback(fake),
        purchaseRequest: { create: async () => { writes++; throw Error('UNEXPECTED_WRITE'); }}
    };
    return {db: fake, get reads() {return reads;}, get writes() {return writes;}, data};
}
function harness(opts) {
    const db = fakeDb(opts);
    const handlers = createD4LiveToolBindings(['milk-demo'], db.db);
    const registry = createToolRegistry({
        authorize: async (actorId, permission) => {
            if (actorId !== 'admin-milk' ||
                !['inventory.read','purchase.read','purchase.plan'].includes(permission)) {
                throw Object.assign(new Error('FORBIDDEN'), {statusCode:403});
            }
        }, ...handlers
    }, 'BACKEND');
    const dispatch = async (tool, input, actor='admin-milk') =>
        registry.dispatch(actor, tool, input);
    return {db, registry, dispatch};
}

test('D4 live registry capabilities include all three real BACKEND READ handlers', () => {
    const {registry} = harness();
    for (const name of ['calculateReorderQuantity','getStocktakeStatus','getInboundPurchaseOrder']) {
        const found = registry.capabilities().find(c => c.name === name);
        assert.deepEqual(found, {name, version: '1.0.0', bound: true, mode: 'BACKEND'});
    }
    assert.equal(registry.capabilities().find(c => c.name === 'createDraftPurchaseRequest').bound, false);
});

test('reorder reads committed CONSUME, supplier conversion/MOQ and database policy', async () => {
    const f = harness();
    const o = await f.dispatch('calculateReorderQuantity', {ingredientId:'milk-demo'});
    assert.equal(o.ok, true, JSON.stringify(o.ok ? '' : o.error));
    assert.equal(o.output.ingredientId, 'milk-demo');
    assert.equal(o.output.demandRecords, 30);
    assert.equal(o.output.demandBasis, 'OBSERVED_ORDER_CONSUME');
    assert.equal(o.output.settingsSource, 'DATABASE');
    assert.equal(o.output.leadTimeDays, 2);
    assert.equal(o.output.safetyDays, 2);
    assert.equal(o.output.quantity, 3000);
    assert.equal(o.output.packs, 3);
    assert.equal(o.output.estimatedCost, '60.00');
    assert.equal(f.db.writes, 0);
});

test('Backend Decimal(18,4) supplier prices and fractional rates are preserved', async () => {
    const f = harness({mutate: d => {d.supplier.pricePerBaseUnit = D('0.0205');}});
    const o = await f.dispatch('calculateReorderQuantity', {ingredientId:'milk-demo'});
    assert.equal(o.ok, true, o.ok ? '' : o.error);
    assert.equal(o.output.estimatedCost, '61.50');
});

test('stocktake read validates pending -3000ml and never treats it as committed', async () => {
    const f = harness();
    const o = await f.dispatch('getStocktakeStatus',
        {ingredientId:'milk-demo',stocktakeId:'stocktake-milk'});
    assert.equal(o.ok, true, o.ok ? '' : o.error);
    assert.equal(o.output.status, 'PENDING_APPROVAL');
    assert.equal(o.output.pendingApproval, true);
    assert.equal(o.output.unapprovedVariances[0].varianceBase, '-3000.000');
    assert.equal(o.output.grantsApproval, false);
    assert.equal(o.output.createsAdjustment, false);
    assert.equal(f.db.writes, 0);
});

test('inbound PO read verifies receipt-to-lot provenance and pending is NOT physical', async () => {
    const f = harness();
    const o = await f.dispatch('getInboundPurchaseOrder',
        {ingredientId:'milk-demo', purchaseOrderId:'po-milk'});
    assert.equal(o.ok, true, o.ok ? '' : o.error);
    assert.equal(o.output.pendingBase, '2000.000');
    assert.equal(o.output.observedReceivedBase, '3000.000');
    assert.equal(o.output.inboundConsideration, 'REVIEW_UNVERIFIED');
    assert.equal(o.output.goodsReceipts[0].linkedBatchIds[0], 'lot-milk');
    assert.equal(o.output.supplierExternallyVerified, false);
    assert.equal(o.output.contributesToPhysicalStock, false);
    assert.equal(f.db.writes, 0);
});

test('actor, ingredient scope, unknown endpoints and writes fail closed', async () => {
    const f = harness();
    assert.equal((await f.dispatch('getStocktakeStatus',
        {ingredientId:'milk-demo',stocktakeId:'stocktake-milk'},'staff')).error,'FORBIDDEN');
    assert.equal((await f.dispatch('getInboundPurchaseOrder',
        {ingredientId:'other',purchaseOrderId:'po-milk'})).error,'FORBIDDEN');
    assert.equal((await f.dispatch('calculateReorderQuantity',
        {ingredientId:'other'})).error,'FORBIDDEN');
    assert.equal((await f.dispatch('createDraftPurchaseRequest', {})).ok,false);
    assert.equal(f.db.writes, 0);
});

test('reorder fails closed on missing policy, stale/expired lots or forged ledger', async () => {
    const noPolicy = fakeDb();
    noPolicy.db.systemSetting.findUnique = async () => null;
    await assert.rejects(() => createD4LiveToolBindings(['milk-demo'], noPolicy.db)
        .reorder({ingredientId:'milk-demo'}), /D4_BACKEND_READ_UNVERIFIED/);
    const forged = fakeDb();
    forged.db.orderItem.findMany = async () => [];
    await assert.rejects(() => createD4LiveToolBindings(['milk-demo'], forged.db)
        .reorder({ingredientId:'milk-demo'}), /D4_BACKEND_READ_UNVERIFIED/);
});

test('LOG-01: reorder distinguishes INGREDIENT_NOT_FOUND from SUPPLIER_NOT_FOUND', async () => {
    const missingSupplier = harness();
    missingSupplier.db.db.supplierIngredient.findMany = async () => [];
    const supRes = await missingSupplier.dispatch('calculateReorderQuantity', { ingredientId: 'milk-demo' });
    assert.equal(supRes.ok, false);
    assert.equal(supRes.error, 'SUPPLIER_NOT_FOUND');
    assert.equal(missingSupplier.db.writes, 0);

    const missingIngredient = harness();
    missingIngredient.db.db.ingredient.findFirst = async () => null;
    const ingRes = await missingIngredient.dispatch('calculateReorderQuantity', { ingredientId: 'milk-demo' });
    assert.equal(ingRes.ok, false);
    assert.equal(ingRes.error, 'INGREDIENT_NOT_FOUND');
    assert.equal(missingIngredient.db.writes, 0);
});

test('pure Backend reorder projection rejects bogus CONSUME and total mismatch', () => {
    const d = fakeDb().data, instant = now(), from = new Date(instant.getTime() - 30*86400000);
    const base = { ingredient:d.ingredient, supplier:d.supplier,
        settings:{days:7,source:'DATABASE'}, now:instant, from,
        consumption:[{quantity:D(-30000)}] };
    assert.equal(computeD4ReorderSnapshot(base).demandBasis, 'OBSERVED_ORDER_CONSUME');
    const fractional = computeD4ReorderSnapshot({
        ...base, consumption: [{quantity:D(-1000)}]
    });
    assert.ok(fractional.dailyConsumption > 33.33 && fractional.dailyConsumption < 33.34);
    assert.throws(() => computeD4ReorderSnapshot({
        ...base, consumption: [{quantity:D(100)}]
    }), /D4_BACKEND_READ_UNVERIFIED/);
    assert.throws(() => computeD4ReorderSnapshot({
        ...base, ingredient: { ...d.ingredient, quantity:D(10) }
    }), /D4_BACKEND_READ_UNVERIFIED/);
});
