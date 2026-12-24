// Contract tests with mocked persistence; NOT PostgreSQL concurrency/rollback proof.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function evaluate(file, dependencies) {
    const source = fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8');
    const exports = {};
    vm.runInNewContext(ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText, {
        exports, Date, Number, Math,
        require(name) {
            if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`);
            return dependencies[name];
        }
    });
    return exports;
}
const { Prisma } = require('@prisma/client');
const { HttpError } = evaluate('common/http-error.ts', {});
const unitConversion = evaluate('common/unit-conversion.ts', {
    '@cafe-project/database': { Prisma },
    './http-error': { HttpError }
});
const ingredientCostUtils = evaluate('common/ingredient-cost.utils.ts', {
    '@cafe-project/database': { Prisma },
    './http-error': { HttpError },
    './unit-conversion': unitConversion
});
const { packagedStockBalance } = evaluate('../../../packages/database/src/inventory-alert.ts', { 'node:crypto': require('node:crypto'), '@prisma/client': require('@prisma/client') });

function cloneState(s) {
    return {
        inventory: {
            ...s.inventory,
            product: { ...s.inventory.product, costPrice: new Prisma.Decimal(s.inventory.product.costPrice) }
        },
        batches: s.batches.map(b => ({ ...b, expirationDate: new Date(b.expirationDate) })),
        history: s.history.map(h => ({
            ...h,
            quantity: h.quantity instanceof Prisma.Decimal ? new Prisma.Decimal(h.quantity) : h.quantity,
            unitCost: h.unitCost instanceof Prisma.Decimal ? new Prisma.Decimal(h.unitCost) : h.unitCost,
            totalCost: h.totalCost instanceof Prisma.Decimal ? new Prisma.Decimal(h.totalCost) : h.totalCost
        }))
    };
}

function fixture({ quantity = 20, reservedStock = 5, batchQuantity = 20, expirationDate = "2099-01-01", requiresRecipe = false, costPrice = 10, failAt } = {}) {
    let state = {
        inventory: { id: 'inv', productId: 'product', quantity, reservedStock, product: { requiresRecipe, isActive: true, deletedAt: null, costPrice: new Prisma.Decimal(costPrice) } },
        batches: [{ id: 'batch', inventoryId: 'inv', batchCode: 'OLD', quantity: batchQuantity, expirationDate: new Date(expirationDate) }],
        history: []
    };
    const calls = [];
    const prisma = {
        async $transaction(callback) {
            const draft = cloneState(state);
            const checkpoint = name => { calls.push(name); if (failAt === name) throw new Error(`injected ${name}`); };
            const tx = {
                async $queryRaw(strings, id) {
                    checkpoint('lock');
                    assert.match(strings.join('?'), /SELECT "id" FROM "Inventory" WHERE "id" = \? FOR UPDATE/);
                    assert.equal(id, 'inv');
                    return [{ id }];
                },
                async $executeRaw(strings, delta, id, guardDelta, nonnegativeDelta) {
                    checkpoint('aggregate');
                    assert.match(strings.join('?'), /"quantity" = "quantity" \+ \?/);
                    assert.equal(id, 'inv');
                    assert.equal(delta, guardDelta);
                    assert.equal(delta, nonnegativeDelta);
                    if (failAt === 'aggregate-conflict' || draft.inventory.quantity + delta < draft.inventory.reservedStock) return 0;
                    draft.inventory.quantity += delta;
                    return 1;
                },
                inventory: {
                    async findUnique() { checkpoint('read'); return cloneState(draft).inventory; },
                    async update({ data }) {
                        checkpoint('aggregate');
                        assert.equal(typeof data.quantity, 'object');
                        draft.inventory.quantity += data.quantity.increment;
                        return cloneState(draft).inventory;
                    }
                },
                product: {
                    async update({ where, data }) {
                        checkpoint('product-cost');
                        if (where.requiresRecipe === false && draft.inventory.product.requiresRecipe !== false) {
                            throw new Error('requiresRecipe guard mismatch');
                        }
                        draft.inventory.product.costPrice = new Prisma.Decimal(data.costPrice);
                        return cloneState(draft).inventory.product;
                    }
                },
                inventoryBatch: {
                    async findFirst({ where }) {
                        checkpoint('batch-read');
                        return draft.batches.find(b => b.inventoryId === where.inventoryId && (where.id ? b.id === where.id : b.batchCode === where.batchCode)) ?? null;
                    },
                    async create({ data }) {
                        checkpoint('batch-write');
                        const batch = { id: `batch-${draft.batches.length}`, ...data };
                        draft.batches.push(batch);
                        return batch;
                    },
                    async updateMany({ where, data }) {
                        checkpoint('batch-write');
                        const batch = draft.batches.find(b => b.id === where.id && b.inventoryId === where.inventoryId && b.quantity >= where.quantity.gte);
                        if (!batch || failAt === 'batch-conflict') return { count: 0 };
                        batch.quantity += data.quantity.increment;
                        return { count: 1 };
                    }
                },
                inventoryTransaction: {
                    async findUnique({ where, include }) {
                        const found = draft.history.find(h => h.idempotencyKey && h.idempotencyKey === where.idempotencyKey);
                        if (!found) return null;
                        return include?.legacyBatch
                            ? { ...found, legacyBatch: draft.batches.find(b => b.id === found.legacyBatchId) ?? null }
                            : { ...found };
                    },
                    async create({ data }) {
                        checkpoint('history');
                        const record = {
                            ...data,
                            quantity: new Prisma.Decimal(data.quantity),
                            unitCost: data.unitCost !== undefined ? new Prisma.Decimal(data.unitCost) : undefined,
                            totalCost: data.totalCost !== undefined ? new Prisma.Decimal(data.totalCost) : undefined
                        };
                        draft.history.push(record);
                        return record;
                    }
                }
            };
            const result = await callback(tx);
            state = draft;
            return result;
        }
    };
    const { inventoryRepository: repo } = evaluate('modules/inventory/inventory.repository.ts', {
        '@cafe-project/database': { prisma, Prisma, InventoryTransactionType: { IMPORT: 'IMPORT', ADJUSTMENT: 'ADJUSTMENT' } },
        '../system-setting/system-setting.service': {},
        '../../common/http-error': { HttpError },
        '../../common/ingredient-cost.utils': ingredientCostUtils
    });
    // Deliberately stale quantity/product: neither may be trusted at the write boundary.
    const stale = { id: 'inv', productId: 'stale-product', quantity: 9999, reservedStock: 0, product: { requiresRecipe, costPrice: new Prisma.Decimal(999) } };
    return { repo, stale, calls, state: () => cloneState(state) };
}

test('import increments current stock, updates moving-average cost and records batch/history inside transaction, ignoring stale input', async () => {
    const f = fixture();
    const { inventory: result, replayed } = await f.repo.importStock(f.stale, 4, new Prisma.Decimal('60'), 'evt-1', 'note', 'admin', 'NEW', '2030-02-01');
    assert.equal(replayed, false);
    assert.equal(result.quantity, 24);
    assert.equal(result.reservedStock, 5);
    assert.equal(result.product.costPrice.toFixed(4), '10.8333');
    const s = f.state();
    assert.equal(s.batches.reduce((sum, b) => sum + b.quantity, 0), 24);
    assert.equal(s.history[0].quantity.toNumber(), 4);
    assert.equal(s.history[0].unitCost.toFixed(4), '15.0000');
    assert.equal(s.history[0].totalCost.toFixed(2), '60.00');
    assert.equal(s.history[0].productId, 'product');
    assert.equal(s.history[0].legacyBatchId ?? s.history[0].batchId, s.batches[1].id);
    assert.equal(s.history[0].performedBy ?? s.history[0].userId, 'admin');
    assert.equal(f.calls[0], 'lock');
    // Same eventId + matching payload replays cleanly without duplicate writes.
    const replay = await f.repo.importStock(f.stale, 4, new Prisma.Decimal('60'), 'evt-1', 'note', 'admin', 'NEW', '2030-02-01');
    assert.equal(replay.replayed, true);
    assert.equal(f.state().inventory.quantity, 24);
    assert.equal(f.state().batches.length, 2);
    // Same eventId + conflicting payload is rejected with 409.
    await assert.rejects(f.repo.importStock(f.stale, 4, new Prisma.Decimal('80'), 'evt-1', 'note', 'admin', 'NEW', '2030-02-01'), e => e.statusCode === 409);
});

test('successive imports using the same stale snapshot accumulate (sequential mock only)', async () => {
    const f = fixture();
    await f.repo.importStock(f.stale, 3, new Prisma.Decimal('30'), 'evt-a', null, 'admin', 'A', '2030-01-01');
    await f.repo.importStock(f.stale, 7, new Prisma.Decimal('70'), 'evt-b', null, 'admin', 'B', '2030-01-01');
    assert.equal(f.state().inventory.quantity, 30);
    assert.equal(f.state().history.length, 2);
});

for (const delta of [4, -4, -15]) {
    test(`adjust ${delta} changes selected batch, total and history, preserving reservation`, async () => {
        const f = fixture();
        const result = await f.repo.adjustStock(f.stale, delta, 'count', 'admin', 'batch');
        const s = f.state();
        assert.equal(result.inventory.quantity, 20 + delta);
        assert.equal(result.replayed, false);
        assert.equal(s.batches[0].quantity, 20 + delta);
        assert.equal(s.inventory.reservedStock, 5);
        assert.equal(s.history[0].quantity.toNumber(), delta);
        assert.equal(s.history[0].legacyBatchId ?? s.history[0].batchId, 'batch');
        assert.equal(s.history[0].productId, 'product');
        // Stock count does not silently change expiry or reclassify a batch as usable.
        assert.equal(s.batches[0].expirationDate.toISOString(), '2099-01-01T00:00:00.000Z');
        assert.equal(f.calls[0], 'lock');
    });
}

for (const [name, options, delta, batchId] of [
    ['reserved stock would be consumed', {}, -16, 'batch'],
    ['negative total', {}, -21, 'batch'],
    ['insufficient selected batch', { batchQuantity: 2 }, -3, 'batch'],
    ['unknown/foreign batch', {}, 2, 'foreign'],
    ['missing batch, including legacy caller', {}, 2, undefined]
]) {
    test(`adjust rejects ${name} without committed mock writes`, async () => {
        const f = fixture(options);
        const before = f.state();
        await assert.rejects(f.repo.adjustStock(f.stale, delta, null, 'admin', batchId), e => e instanceof HttpError);
        assert.deepEqual(f.state(), before);
    });
}

test('legacy aggregate/batch discrepancy is not backfilled or silently erased', async () => {
    const f = fixture({ quantity: 30, batchQuantity: 20 });
    await f.repo.adjustStock(f.stale, 2, null, 'admin', 'batch');
    assert.equal(f.state().inventory.quantity - f.state().batches[0].quantity, 10);
    assert.equal(f.state().batches.length, 1);
});

test('invalid import quantities, absent/invalid expiry fail before persistence', async () => {
    const f = fixture();
    for (const delta of [0, -1, 1.5, NaN, Infinity, 2147483648]) {
        await assert.rejects(f.repo.importStock(f.stale, delta, new Prisma.Decimal('10'), 'evt-inv', null, 'admin', 'A', '2030-01-01'), e => e.statusCode === 400);
    }
    for (const expiry of [undefined, '', 'invalid']) {
        await assert.rejects(f.repo.importStock(f.stale, 1, new Prisma.Decimal('10'), 'evt-inv', null, 'admin', 'A', expiry), e => e.statusCode === 400);
    }
    assert.equal(f.calls.length, 0);
});

test('invalid adjustment delta fails before persistence', async () => {
    const f = fixture();
    for (const delta of [0, 1.5, NaN, Infinity, -2147483648]) {
        await assert.rejects(f.repo.adjustStock(f.stale, delta, null, 'admin', 'batch'), e => e.statusCode === 400);
    }
    assert.equal(f.calls.length, 0);
});

test('existing batch code import is rejected without a second batch', async () => {
    const f = fixture();
    await assert.rejects(f.repo.importStock(f.stale, 1, new Prisma.Decimal('10'), 'evt-dup', null, 'admin', 'OLD', '2030-01-01'), e => e.statusCode === 409);
    assert.equal(f.state().inventory.quantity, 20);
    assert.equal(f.state().batches.length, 1);
    assert.equal(f.state().history.length, 0);
});

for (const operation of ['import', 'adjust']) {
    for (const failAt of ['batch-write', 'history']) {
        test(`${operation}: injected ${failAt} rejects transaction; mock discards draft`, async () => {
            const f = fixture({ failAt });
            const before = f.state();
            await assert.rejects(operation === 'import'
                ? f.repo.importStock(f.stale, 2, new Prisma.Decimal('20'), 'evt-fail', null, 'admin', 'NEW', '2030-01-01')
                : f.repo.adjustStock(f.stale, 2, null, 'admin', 'batch'), /injected/);
            assert.deepEqual(f.state(), before);
        });
    }
}

for (const failAt of ['aggregate-conflict', 'batch-conflict']) {
    test(`adjust ${failAt} is controlled 409 without committed mock movement`, async () => {
        const f = fixture({ failAt });
        const before = f.state();
        await assert.rejects(f.repo.adjustStock(f.stale, -2, null, 'admin', 'batch'), e => e.statusCode === 409);
        assert.deepEqual(f.state(), before);
    });
}

test('adjust validator preserves explicit batch selection and rejects empty ID', () => {
    const { adjustInventorySchema } = evaluate('modules/inventory/inventory.validator.ts', { zod: require('zod') });
    assert.equal(adjustInventorySchema.parse({ inventoryId: 'inv', batchId: 'batch', quantity: -2 }).batchId, 'batch');
    assert.equal(adjustInventorySchema.safeParse({ inventoryId: 'inv', batchId: '', quantity: -2 }).success, false);
});

function loadService(repository, effects) {
    return evaluate('modules/inventory/inventory.service.ts', {
        'node:crypto': require('node:crypto'),
        '@cafe-project/database': { prisma: {}, InventoryTransactionType: {}, packagedStockBalance },
        '../../common/http-error': { HttpError },
        './inventory.repository': { inventoryRepository: repository },
        '../agent/agent.client': {
            createAgentLogViaAgentService: async () => { effects.push('log'); },
            scanCommittedBusinessEvent: async () => { effects.push('scan'); }
        }
    });
}

test('service passes batch ID and leaves stale-snapshot rejection to repository; effects follow success', async () => {
    const effects = [];
    let args;
    const updated = {
        id: 'inv', productId: 'product', quantity: 18, reservedStock: 5, minThreshold: 10,
        product: { name: 'Coffee', sku: 'SKU', requiresRecipe: false, category: { name: 'Drinks' } }, batches: []
    };
    const service = loadService({
        findById: async () => ({ ...updated, quantity: 0 }),
        adjustStock: async (...input) => { args = input; return { inventory: updated, replayed: false }; }
    }, effects);
    const result = await service.adjustInventory({ inventoryId: 'inv', batchId: 'batch', quantity: -2 }, 'admin');
    assert.equal(args[4], 'batch');
    assert.equal(args[3], 'admin');
    assert.equal(result.stockAfter, 18);
    assert.deepEqual(effects, ['log', 'scan']);
});

test('service emits no Agent effects when repository transaction rejects', async () => {
    const effects = [];
    const f = fixture();
    const service = loadService({ findById: async () => f.stale, adjustStock: f.repo.adjustStock }, effects);
    await assert.rejects(service.adjustInventory({ inventoryId: 'inv', quantity: 2 }, 'admin'), e => e.statusCode === 409);
    assert.deepEqual(effects, []);
});

test('inventory listing never provisions missing inventory or emits Agent writes', async () => {
    let inventoryWrites = 0;
    const effects = [];
    const service = evaluate('modules/inventory/inventory.service.ts', {
        'node:crypto': require('node:crypto'),
        '@cafe-project/database': {
            loadVerifiedReconciliationProposals: async () => new Map(),
            loadActiveInventoryAlertStatuses: async () => new Map(),
            prisma: {
            purchaseRequestItem: { findMany: async () => [] },
            $transaction: async callback => callback({}),
            supplierProduct: { findMany: async () => [] }
        }, InventoryTransactionType: {},
        demandWindow: (asOf, days) => ({ windowStart: new Date(asOf.getTime() - days * 86400000), windowEnd: asOf }),
        readDemandLedger: async (_tx, kind, ids) => { assert.equal(kind, 'PRODUCT'); assert.equal(ids.length, 0); return { rows: [] }; } },
        '../../common/http-error': { HttpError },
        './inventory.repository': { inventoryRepository: {
            createMissingForActiveProducts: async () => { inventoryWrites++; throw new Error('GET must not provision stock'); },
            findMany: async () => []
        } },
        '../agent/agent.client': {
            createAgentLogViaAgentService: async () => { effects.push('log'); },
            scanCommittedBusinessEvent: async () => { effects.push('scan'); }
        }
    });
    assert.equal((await service.getInventories()).length, 0);
    assert.equal(inventoryWrites, 0);
    assert.deepEqual(effects, []);
});

test('inventory HTTP routes preserve ADMIN-only writes before persistence (in-process, JWT and persistence mocked)', async () => {
    const express = require('express');
    const response = evaluate('common/response.ts', {});
    const auth = evaluate('modules/auth/auth.middleware.ts', {
        '../../common/http-error': { HttpError }, '../../common/response': response,
        './security-denial-audit': { recordBackendDenial: async () => {} },
        './auth.service': { verifyAuthToken(token) {
            if (!['ADMIN', 'STAFF', 'CUSTOMER'].includes(token)) throw new HttpError(401, 'Invalid token');
            return { id: token, role: token };
        }, async getCurrentUser(id) { return { id, email: 'actor@example.test', role: id }; } }
    });
    const validators = evaluate('modules/inventory/inventory.validator.ts', { zod: require('zod') });
    const f = fixture();
    const service = loadService({ findById: async () => f.stale, adjustStock: f.repo.adjustStock }, []);
    const controllers = evaluate('modules/inventory/inventory.controller.ts', {
        '../../common/response': response, './inventory.service': service
    });
    const routes = evaluate('modules/inventory/inventory.route.ts', {
        express,
        '../../common/async-handler': evaluate('common/async-handler.ts', {}),
        '../../common/validate': evaluate('common/validate.ts', { './response': response }),
        '../auth/auth.middleware': auth,
        './inventory.controller': controllers,
        './inventory.validator': validators,
        './inventory-adjustment.service': { reconcileStock: async () => { throw Error('Unexpected reconciliation'); } },
        '../../common/response': response
    });
    const app = express();
    app.use(express.json());
    app.use('/inventories', routes.inventoryRoutes);
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
    const request = require('./in-process-http.cjs').request;
    for (const route of ['/inventories/import', '/inventories/adjust']) {
        for (const [role, expected] of [[undefined, 401], ['INVALID', 401], ['CUSTOMER', 403], ['STAFF', 403]]) {
            const result = await request(app, route, {
                method: 'POST', headers: { 'content-type': 'application/json', ...(role ? { authorization: `Bearer ${role}` } : {}) },
                body: JSON.stringify({ inventoryId: 'inv', quantity: 2 })
            });
            assert.equal(result.status, expected);
        }
    }
    assert.equal(f.calls.length, 0);
    const denied = await request(app, '/inventories/adjust', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ADMIN' },
        body: JSON.stringify({ inventoryId: 'inv', quantity: 2 })
    });
    assert.equal(denied.status, 409);
    assert.equal(f.calls.length, 0);
});

test('adjust rejects an expired batch without committed writes', async () => {
    const f = fixture({ expirationDate: '2020-01-01' });
    const before = f.state();
    await assert.rejects(f.repo.adjustStock(f.stale, 2, null, 'admin', 'batch'), /hết hạn/);
    assert.deepEqual(f.state(), before);
});

test('prepared product (requiresRecipe: true) is rejected for packaged stock import and adjust without committed writes', async () => {
    const f = fixture({ requiresRecipe: true });
    const before = f.state();
    await assert.rejects(f.repo.importStock(f.stale, 4, new Prisma.Decimal('40'), 'evt-prep', 'note', 'admin', 'NEW', '2030-02-01'), e => e instanceof HttpError && e.statusCode === 400);
    await assert.rejects(f.repo.adjustStock(f.stale, 2, 'count', 'admin', 'batch'), e => e instanceof HttpError && e.statusCode === 400);
    assert.deepEqual(f.state(), before);
    const effects = [];
    const service = loadService({ findById: async () => f.stale, adjustStock: f.repo.adjustStock }, effects);
    await assert.rejects(service.adjustInventory({ inventoryId: 'inv', batchId: 'batch', quantity: 2 }, 'admin'), e => e instanceof HttpError && e.statusCode === 400);
    assert.deepEqual(effects, []);
});

test('unit-conversion normalizes aliases, converts kg/l/mg to base units, and rejects incompatible unit groups', () => {
    const { normalizeUnitString, getUnitConversionFactor, convertToBaseQuantity } = unitConversion;
    assert.equal(normalizeUnitString('  KG '), 'kg');
    assert.equal(getUnitConversionFactor('kilogram', 'gram').toNumber(), 1000);
    assert.equal(convertToBaseQuantity(1, 'kg', 'g').toNumber(), 1000);
    assert.equal(convertToBaseQuantity(0.5, 'l', 'ml').toNumber(), 500);
    assert.equal(convertToBaseQuantity(1.5, 'lít', 'ml').toNumber(), 1500);
    assert.equal(convertToBaseQuantity(2500, 'mg', 'g').toNumber(), 2.5);
    assert.throws(
        () => convertToBaseQuantity(100, 'g', 'ml'),
        err => err.statusCode === 400 && err.message.includes('Không thể quy đổi')
    );
});

test('ingredient-cost.utils calculates moving weighted average, FEFO/FIFO batch allocation, recipe cost, and order item cost snapshot', () => {
    const {
        calculateMovingAverageCost,
        sortBatchesForFifo,
        allocateFifoBatches,
        calculateRecipeCost,
        calculateOrderItemCostSnapshot
    } = ingredientCostUtils;

    assert.equal(calculateMovingAverageCost(0, 0, 1000, 380).toNumber(), 380);
    assert.equal(calculateMovingAverageCost(-200, 300, 1000, 420).toNumber(), 420);
    const avg1 = calculateMovingAverageCost(0, 0, 1000, 400);
    const avg2 = calculateMovingAverageCost(1000, avg1, 1000, 600);
    const avg3 = calculateMovingAverageCost(2000, avg2, 500, 800);
    assert.equal(avg2.toNumber(), 500);
    assert.equal(avg3.toNumber(), 560);

    const sorted = sortBatchesForFifo([
        { id: 'no-exp', batchCode: 'NO-EXP', quantityRemaining: 100, unitCost: 300, expirationDate: null, receivedAt: new Date('2026-01-01T00:00:00Z') },
        { id: 'with-exp', batchCode: 'WITH-EXP', quantityRemaining: 100, unitCost: 350, expirationDate: new Date('2026-10-01T00:00:00Z'), receivedAt: new Date('2026-05-01T00:00:00Z') }
    ]);
    assert.equal(sorted[0].id, 'with-exp');
    assert.equal(sorted[1].id, 'no-exp');

    const alloc = allocateFifoBatches([
        { id: 'batch-b', batchCode: 'B-02', quantityRemaining: 200, unitCost: 500, expirationDate: new Date('2026-12-31T00:00:00Z'), receivedAt: new Date('2026-06-02T00:00:00Z') },
        { id: 'batch-a', batchCode: 'B-01', quantityRemaining: 100, unitCost: 400, expirationDate: new Date('2026-11-30T00:00:00Z'), receivedAt: new Date('2026-06-01T00:00:00Z') }
    ], 150, 'Arabica');
    assert.equal(alloc.allocations.length, 2);
    assert.equal(alloc.allocations[0].batchId, 'batch-a');
    assert.equal(alloc.allocations[0].quantity.toNumber(), 100);
    assert.equal(alloc.allocations[0].totalCost.toNumber(), 40000);
    assert.equal(alloc.allocations[1].batchId, 'batch-b');
    assert.equal(alloc.allocations[1].quantity.toNumber(), 50);
    assert.equal(alloc.allocations[1].totalCost.toNumber(), 25000);
    assert.equal(alloc.totalCost.toNumber(), 65000);
    assert.throws(
        () => allocateFifoBatches([{ id: 'b1', batchCode: 'B-01', quantityRemaining: 80, unitCost: 400, expirationDate: null, receivedAt: new Date() }], 100, 'Arabica'),
        err => err.statusCode === 400 && err.message.includes('Không đủ lô nguyên liệu')
    );

    const recipeIngredients = [
        { ingredientId: 'ing-coffee', ingredientName: 'Arabica', quantity: 21, unit: 'g', baseUnit: 'g', costPerBaseUnit: 400, isOptional: false },
        { ingredientId: 'ing-milk', ingredientName: 'Sữa tươi', quantity: 0.15, unit: 'l', baseUnit: 'ml', costPerBaseUnit: 40, isOptional: false },
        { ingredientId: 'ing-whip', ingredientName: 'Kem tươi', quantity: 30, unit: 'ml', baseUnit: 'ml', costPerBaseUnit: 100, isOptional: true }
    ];
    const highMargin = calculateRecipeCost({ ingredients: recipeIngredients, yieldQuantity: 1, laborCost: 1600, overheadCost: 1000, productPrice: 45000 });
    assert.equal(highMargin.ingredientsCost, 14400);
    assert.equal(highMargin.optionalIngredientsCost, 3000);
    assert.equal(highMargin.unitCost, 17000);
    assert.equal(highMargin.marginAmount, 28000);
    assert.equal(highMargin.lowMarginWarning, false);

    const lowMargin = calculateRecipeCost({ ingredients: recipeIngredients, yieldQuantity: 1, laborCost: 1600, overheadCost: 1000, productPrice: 20000 });
    assert.equal(lowMargin.marginPercent, 15);
    assert.equal(lowMargin.lowMarginWarning, true);

    const multiYield = calculateRecipeCost({
        ingredients: [{ ingredientId: 'ing-1', quantity: 100, unit: 'g', baseUnit: 'g', costPerBaseUnit: 200, isOptional: false }],
        yieldQuantity: 2, laborCost: 2000, overheadCost: 0, productPrice: 30000
    });
    assert.equal(multiYield.unitCost, 11000);

    const snap = calculateOrderItemCostSnapshot({
        price: 45000, quantity: 2, ingredientCostTotal: 28000,
        toppings: [{ toppingId: 'top-pearl', quantity: 2, price: 10000, unitCostSnapshot: 3250 }],
        recipe: { yieldQuantity: 1, laborCost: 1000, overheadCost: 500 }
    });
    assert.equal(snap.ingredientCost.toNumber(), 28000);
    assert.equal(snap.toppingCost.toNumber(), 6500);
    assert.equal(snap.totalCost.toNumber(), 37500);
    assert.equal(snap.grossProfit.toNumber(), 72500);

    const fallbackSnap = calculateOrderItemCostSnapshot({ price: 35000, quantity: 2, recipe: null, fallbackProductCostPrice: 15000 });
    assert.equal(fallbackSnap.ingredientCost.toNumber(), 30000);
    assert.equal(fallbackSnap.toppingCost.toNumber(), 0);
    assert.equal(fallbackSnap.totalCost.toNumber(), 30000);
    assert.equal(fallbackSnap.grossProfit.toNumber(), 40000);
});

test('KT04/KT07/KT14: ingredient routes enforce current ADMIN/STAFF RBAC, invalid input guards, and adjustment approval replay', async () => {
    const express = require('express');
    const { randomUUID } = require('node:crypto');
    const response = evaluate('common/response.ts', {});
    const auth = evaluate('modules/auth/auth.middleware.ts', {
        '../../common/http-error': { HttpError }, '../../common/response': response,
        './security-denial-audit': { recordBackendDenial: async () => {} },
        './auth.service': {
            verifyAuthToken(token) {
                if (!['ADMIN', 'STAFF', 'CUSTOMER'].includes(token)) throw new HttpError(401, 'Invalid token');
                return { id: token, role: token };
            },
            async getCurrentUser(id) { return { id, email: `${id.toLowerCase()}@example.test`, role: id }; }
        }
    });
    const validators = evaluate('modules/ingredient/ingredient.validator.ts', {
        zod: require('zod'),
        '@cafe-project/database': { WasteReason: { DAMAGED: 'DAMAGED', EXPIRED: 'EXPIRED', SPOILED: 'SPOILED', OTHER: 'OTHER' } }
    });
    const serviceCalls = [];
    const adjustments = new Map();
    const routes = evaluate('modules/ingredient/ingredient.route.ts', {
        express,
        '@cafe-project/database': { UserRole: { ADMIN: 'ADMIN', STAFF: 'STAFF', CUSTOMER: 'CUSTOMER' } },
        '../../common/async-handler': evaluate('common/async-handler.ts', {}),
        '../../common/validate': evaluate('common/validate.ts', { './response': response }),
        '../auth/auth.middleware': auth,
        '../../common/response': response,
        './ingredient.validator': validators,
        './ingredient.controller': {
            ingredientController: {
                list: async (_req, res) => response.sendSuccess(res, 200, 'ok', []),
                getById: async (_req, res) => response.sendSuccess(res, 200, 'ok', {}),
                getTransactions: async (_req, res) => response.sendSuccess(res, 200, 'ok', []),
                create: async (_req, res) => response.sendSuccess(res, 201, 'ok', {}),
                update: async (_req, res) => response.sendSuccess(res, 200, 'ok', {}),
                remove: async (_req, res) => response.sendSuccess(res, 200, 'ok', {}),
                importStock: async (_req, res) => { serviceCalls.push('import'); response.sendSuccess(res, 200, 'ok', {}); },
                recordWaste: async (_req, res) => { serviceCalls.push('waste'); response.sendSuccess(res, 200, 'ok', {}); }
            }
        },
        './ingredient-incident.service': { ingredientIncidentService: { create: async () => ({}), get: async () => ({}), approve: async () => ({}) } },
        './ingredient-internal-use.service': {
            ingredientInternalUseService: { confirm: async () => { serviceCalls.push('internal-use'); return {}; } }
        },
        './ingredient-lot.service': {
            ingredientLotService: { list: async () => [], trace: async () => ({}), transition: async () => ({}), returnStock: async () => ({}), remove: async () => ({}) }
        },
        '../inventory/inventory-reconciliation.service': { reconcileIngredientInventory: async () => ({}) },
        '../inventory/inventory-adjustment.service': {
            inventoryAdjustmentService: {
                create: async (ingredientId, body, actorId) => {
                    serviceCalls.push(`adjust:create:${actorId}`);
                    const reqRecord = { id: body.requestId, ingredientId, status: 'PENDING', items: [{ batchId: body.batchId, varianceQty: body.measuredQuantity - 10 }] };
                    adjustments.set(body.requestId, reqRecord);
                    return { request: reqRecord };
                },
                get: async (_id, requestId) => ({ request: adjustments.get(requestId) }),
                approve: async (_id, requestId, actorId) => {
                    serviceCalls.push(`adjust:approve:${actorId}`);
                    const rec = adjustments.get(requestId);
                    if (rec.status === 'COMPLETED') return { request: rec, replayed: true };
                    rec.status = 'COMPLETED';
                    return { request: rec, replayed: false };
                },
                reject: async () => ({})
            }
        },
        '../inventory/inventory-correction.service': {
            inventoryCorrectionService: { compensate: async () => { serviceCalls.push('correction'); return {}; } }
        }
    });

    const app = express();
    app.use(express.json());
    app.use('/ingredients', routes.ingredientRoutes);
    app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
    const request = require('./in-process-http.cjs').request;
    const call = (method, route, body, role = 'ADMIN') => request(app, route, {
        method,
        headers: { 'content-type': 'application/json', ...(role ? { authorization: `Bearer ${role}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
    });

    // KT04/KT07/KT14 RBAC: STAFF denied 403 on import, internal-use, adjustment approve, ledger correction
    assert.equal((await call('POST', '/ingredients/ing-1/import', { requestId: randomUUID(), quantity: 1, unit: 'g', unitCost: 2 }, 'STAFF')).status, 403);
    assert.equal((await call('POST', '/ingredients/ing-1/internal-use', { requestId: randomUUID(), quantity: 1, unit: 'g', purpose: 'test', recipient: 'staff' }, 'STAFF')).status, 403);
    assert.equal((await call('POST', `/ingredients/ing-1/transactions/${randomUUID()}/corrections`, { requestId: randomUUID(), reason: 'denied' }, 'STAFF')).status, 403);
    assert.equal(serviceCalls.length, 0);

    // KT07 invalid input invariants fail with 400 before service dispatch
    for (const quantity of [-1, 0]) {
        assert.equal((await call('POST', '/ingredients/ing-1/import', { requestId: randomUUID(), quantity, unit: 'g', unitCost: 2 }, 'ADMIN')).status, 400);
        assert.equal((await call('POST', '/ingredients/ing-1/internal-use', { requestId: randomUUID(), quantity, unit: 'g', purpose: 'test', recipient: 'staff' }, 'ADMIN')).status, 400);
    }
    assert.equal((await call('POST', '/ingredients/ing-1/internal-use', { requestId: randomUUID(), quantity: 1, unit: 'g', purpose: '', recipient: 'staff' }, 'ADMIN')).status, 400);
    assert.equal((await call('POST', '/ingredients/ing-1/adjustments', { requestId: randomUUID(), batchId: 'b-1', measuredQuantity: -1, reason: 'invalid' }, 'STAFF')).status, 400);
    assert.equal(serviceCalls.length, 0);

    // KT07 adjustment draft by STAFF (201 PENDING), approve denied to STAFF (403), approved by ADMIN (200 COMPLETED) + idempotent replay
    const reqId = randomUUID();
    const draft = await call('POST', '/ingredients/ing-1/adjustments', { requestId: reqId, batchId: 'b-1', measuredQuantity: 9, reason: 'count' }, 'STAFF');
    assert.equal(draft.status, 201);
    const draftJson = await draft.json();
    assert.equal(draftJson.data.request.status, 'PENDING');
    assert.equal(draftJson.data.request.items[0].varianceQty, -1);

    assert.equal((await call('POST', `/ingredients/ing-1/adjustments/${reqId}/approve`, undefined, 'STAFF')).status, 403);
    const approved = await call('POST', `/ingredients/ing-1/adjustments/${reqId}/approve`, undefined, 'ADMIN');
    assert.equal(approved.status, 200);
    const approvedJson = await approved.json();
    assert.equal(approvedJson.data.request.status, 'COMPLETED');
    assert.equal(approvedJson.data.replayed, false);

    const replayed = await call('POST', `/ingredients/ing-1/adjustments/${reqId}/approve`, undefined, 'ADMIN');
    assert.equal(replayed.status, 200);
    assert.equal((await replayed.json()).data.replayed, true);
});
