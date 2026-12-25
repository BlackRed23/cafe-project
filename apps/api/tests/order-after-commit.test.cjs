// Real order repository; fake transaction boundary/Agent transport, no DB or network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const httpErrors = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src/common/http-error.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, { exports: httpErrors });
const balanceExports = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../../../packages/database/src/inventory-alert.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: balanceExports, require(name) { if (['node:crypto', '@prisma/client'].includes(name)) return require(name); throw Error(name); } });

function fixture({ failCommit = false, failLedger = false, failAgent = false } = {}) {
    let committed = false;
    const scans = [], errors = [];
    const updated = { id: 'order-1', status: 'PREPARING' };
    const tx = {
        $queryRaw: async (strings, productId) => {
            assert.match(strings.join('?'), /SELECT id FROM "Inventory" WHERE "productId" = \? FOR UPDATE/);
            assert.equal(productId, 'product-1');
            return [{ id: 'inventory-1' }];
        },
        order: { updateMany: async () => ({ count: 1 }), findUnique: async () => updated },
        orderOperation: { create: async () => ({}) },
        orderItem: { update: async () => ({}), updateMany: async () => ({ count: 0 }) },
        payment: { updateMany: async () => ({ count: 0 }) },
        inventory: { findUnique: async () => ({ id: 'inventory-1', quantity: 10, reservedStock: 3, batches: [{ quantity: 10, expirationDate: new Date('2099-01-01') }] }), updateMany: async () => ({ count: 1 }) },
        inventoryBatch: { findMany: async () => [{ id: 'batch-1', quantity: 10 }], updateMany: async () => ({ count: 1 }) },
        inventoryTransaction: { create: async () => { if (failLedger) throw new Error('Injected ledger failure'); } }
    };
    const prisma = { $transaction: async callback => {
        const result = await callback(tx);
        assert.equal(scans.length, 0, 'Agent was started before transaction commit');
        if (failCommit) throw new Error('Injected commit failure');
        committed = true;
        return result;
    } };
    const exports = {};
    const source = fs.readFileSync(path.resolve(__dirname, '../src/modules/order/order.repository.ts'), 'utf8');
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
        exports, Date, console: { error: (...args) => errors.push(args) },
        require(name) {
            if (name === './order-submission') return {};
            if (name === '../../common/http-error') return httpErrors;
            if (name === '@cafe-project/database') return { prisma, packagedStockBalance: balanceExports.packagedStockBalance, OrderStatus: { COMPLETED: 'COMPLETED', PREPARING: 'PREPARING', CANCELLED: 'CANCELLED', PROCESSING: 'PROCESSING', PENDING: 'PENDING' }, InventoryTransactionType: { ORDER: 'ORDER', CANCEL: 'CANCEL' }, PaymentStatus: { PAID: 'PAID' }, TransactionStatus: { PAID: 'PAID' }, ConsumptionStatus: { PENDING: 'PENDING', COMMITTED: 'COMMITTED', VOIDED: 'VOIDED' } };
            if (name === '../../common/ingredient-cost.utils') return {
                toDecimal: () => ({ mul: () => 0, abs: () => ({ lte: () => true }) }),
                roundCost4: v => v,
                roundMoney2: v => v,
                roundQty3: v => v,
                calculateOrderItemCostSnapshot: () => ({ ingredientCost: 0, toppingCost: 0, totalCost: 0, grossProfit: 0 })
            };
            if (name === '../payment/payment.repository') return { appendManualPaymentAudit: () => ({}) };
            if (name === './shipping.service') return {};
            if (name === '../agent/agent.client') return { scanCommittedBusinessEvent: async (...args) => {
                scans.push(args);
                assert.equal(committed, true);
                if (failAgent) throw new Error('PRIVATE_AGENT_ERROR_MARKER');
            } };
            throw new Error(`Unexpected import: ${name}`);
        }
    });
    const order = { id: 'order-1', status: 'PROCESSING', stockDeductedAt: null, version: 0, items: [{ productId: 'product-1', quantity: 3, consumptionStatus: 'PENDING' }] };
    return { repo: exports.orderRepository, order, scans, errors, updated, committed: () => committed };
}

test('preparation dispatches one Agent scan after transaction commit with original actor/order', async () => {
    const f = fixture();
    assert.equal(await f.repo.updateStatus(f.order, 'PREPARING', 'admin'), f.updated);
    assert.equal(f.scans.length, 1);
    assert.deepEqual(Array.from(f.scans[0]), ['ORDER_STOCK_CONSUMED', 'order-1', 'admin']);
});

test('failLedger and failCommit leave no remote scan', async () => {
    for (const failure of ['failLedger', 'failCommit']) {
        const f = fixture({ [failure]: true });
        await assert.rejects(f.repo.updateStatus(f.order, 'PREPARING', 'admin'), /Injected/);
        assert.equal(f.scans.length, 0);
        assert.equal(f.committed(), false);
    }
});

test('postcommit Agent failure does not undo order success or log private provider detail', async () => {
    const f = fixture({ failAgent: true });
    assert.equal(await f.repo.updateStatus(f.order, 'PREPARING', 'admin'), f.updated);
    assert.equal(f.committed(), true);
    assert.equal(f.scans.length, 1);
    assert.equal(f.errors.length, 1);
    assert.equal(JSON.stringify(f.errors).includes('PRIVATE_AGENT_ERROR_MARKER'), false);
});

test('cancellation or already-finalized completion does not dispatch a completion scan', async () => {
    const cancelled = fixture();
    await cancelled.repo.updateStatus(cancelled.order, 'CANCELLED', 'admin');
    assert.equal(cancelled.scans.length, 0);
    const finalized = fixture();
    finalized.order.stockDeductedAt = new Date();
    await finalized.repo.updateStatus(finalized.order, 'PREPARING', 'admin');
    assert.equal(finalized.scans.length, 0);
});

test('Remake rejects another staff member and excess quantity before stock mutation', async t => {
    const { prisma } = require('@cafe-project/database');
    const { requestOrderOperation } = require('../dist/modules/order/order-operations');
    const order = { version: 1, stockDeductedAt: new Date(), status: 'PREPARING',
        items: [{ id: 'line', consumptionStatus: 'COMMITTED', attemptType: 'SALE', quantity: 1 }],
        operations: [{ kind: 'STATUS', status: 'APPLIED', actorId: 'assigned', payload: { to: 'PREPARING' } }] };
    const transaction = prisma.$transaction;
    t.after(() => { prisma.$transaction = transaction; });
    prisma.$transaction = fn => fn({
        $queryRaw: async () => [], order: { findUnique: async () => order },
        orderOperation: { findUnique: async () => null }
    });
    const input = { kind: 'REMAKE', requestId: 'retry', expectedVersion: 1,
        originalItemId: 'line', quantity: 2, reason: 'incorrect drink' };
    for (const [id, statusCode] of [['other', 403], ['assigned', 400]]) {
        await assert.rejects(requestOrderOperation('order', input, { role: 'STAFF', id }), { statusCode });
    }
});
