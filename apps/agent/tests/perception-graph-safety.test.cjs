'use strict';
// Actual LangGraph+ToolRegistry with deterministic test-owned BusinessPort.
// No claim of HTTP/Prisma E2E acceptance from this test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
const graphEvidence = [];
if (process.env.PERCEPTION_TRACE_FILE) process.on('exit', () => fs.writeFileSync(
    process.env.PERCEPTION_TRACE_FILE,
    JSON.stringify({ source: 'ACTUAL_LANGGRAPH_STATEGRAPH',
        businessPort: 'DETERMINISTIC_TEST_OWNED_NOT_LIVE_POSTGRES',
        collectedAt: new Date().toISOString(), scenarios: graphEvidence }, null, 2)));
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
let AgentWorkflow, MockAgentRepository, createToolRegistry, analyzeInventoryPerception, Prisma;
try {
    ({ AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
    ({ analyzeInventoryPerception } = require('../src/workflows/perception/inventory-perception.ts'));
    ({ Prisma } = require('@cafe-project/database'));
} finally { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; }

const now = new Date();
const snapshot = { id: 'milk', ingredientId: 'milk', remaining: '10', reserved: '0', version: '3' };
const source = { id: 'milk', baseUnit: 'ml', quantity: new Prisma.Decimal('10'),
    reserved: new Prisma.Decimal('0'), minThreshold: new Prisma.Decimal('20'),
    rowVersion: 2, movementCursor: 9n, batches: [
        { id: 'milk-lot', quantityRemaining: new Prisma.Decimal('10'), qualityStatus: 'AVAILABLE',
            expirationDate: new Date(now.getTime() + 30 * 86400_000) }
    ] };
const evidence = overrides => ({
    codes: ['SPARSE_HISTORY_FALLBACK'],
    observations: [{
        ingredientId: 'milk', asOf: now.toISOString(), rowVersion: 2, movementCursor: '9',
        availableBase: '10', projectedDaysRemaining: null, forecastConfidence: 'LOW',
        demandWindowDays: 30, observedConsumptionMovements: 0, incomingPurchaseOrders: [],
        outstandingPurchaseRequests: [], outstandingPurchaseRequestsTruncated: false,
        pendingStocktakes: 0, ...(overrides ?? {})
    }]
});
async function run(options = {}) {
    const repo = new MockAgentRepository();
    await repo.atomic(state => { state.permissions.admin = ['agent.run', 'inventory.read']; });
    let planned = 0, writes = 0;
    const registry = createToolRegistry({
        authorize: async () => {},
        availability: async () => ({ ingredientId: 'milk', baseUnit: 'ml', quantity: 10,
            reserved: 0, available: 10, active: true, rowVersion: options.toolVersion ?? 2 }),
        batches: async () => ({ ingredientId: 'milk', baseUnit: 'ml', batches: [
            { id: 'milk-lot', quantityRemaining: options.batchQuantity ?? 10,
                expirationDate: new Date(now.getTime() + 30 * 86400_000).toISOString(),
                receivedAt: new Date(now.getTime() - 2 * 86400_000).toISOString() }
        ] })
    }, 'BACKEND');
    const business = {
        toolRegistry: registry,
        authorize: async (_actor, permission) => {
            if (!['agent.run', 'inventory.read'].includes(permission)) throw Error('FORBIDDEN');
        },
        inventory: async () => [snapshot],
        perceiveInventory: async () => {
            if (options.sourceError) throw new Error(options.sourceError);
            return [analyzeInventoryPerception(source, options.oldVersion
                ? { ...snapshot, version: '2' } : snapshot, now)];
        },
        recommendInventory: async () => [{ ingredientId: 'milk', baseUnit: 'ml', available: '10',
            minStock: '20', targetStock: '20', recommendedBaseQuantity: '10',
            sourceVersion: options.recommendationVersion ?? '3' }],
        ...(options.risk ? { demandRisk: async () => options.risk } : {}),
        sourceVersions: async () => ({}),
        actSourceVersion: async (_actor, id) => (id === 'milk' ? '2:9' : undefined),
        purchaseReceipt: async () => { writes++; throw Error('FORBIDDEN'); },
        createPurchase: async () => { writes++; throw Error('FORBIDDEN'); },
        atomic: async () => { writes++; throw Error('FORBIDDEN'); }
    };
    const agent = new AgentWorkflow(repo, business, { plan: async () => {
        planned++; return [{ tool: 'inventory.read', input: null },
            { tool: 'inventory.recommend', input: null }];
    } }, ['inventory.read', 'inventory.recommend'], () => new Date(), true);
    const result = await agent.runLangGraph({
        actorId: 'admin', requestId: randomUUID(), prompt: 'read only PER context',
        mode: 'PLAN', budget: 2, readTools: [
            { name: 'getIngredientAvailability', input: { ingredientId: 'milk' } },
            { name: 'getIngredientBatches', input: { ingredientId: 'milk' } }
        ]
    });
    if (process.env.PERCEPTION_TRACE_FILE) graphEvidence.push({
        graphId: result.graphId, status: result.status, source: result.source,
        conditions: Object.fromEntries(Object.entries(options).map(([key, value]) =>
            [key, key === 'risk' ? 'BACKEND_RISK_FIXTURE' : value])),
        trace: result.trace, classifications: result.classifications,
        perception: result.perception ?? [], toolResults: result.toolResults
    });
    return { result, planned, writes };
}

test('PER Graph: perception is verified in actual StateGraph BEFORE planner', async () => {
    const { result, writes } = await run();
    assert.equal(result.status, 'SUCCEEDED');
    assert.equal(writes, 0);
    assert.equal(result.perception[0].availableQuantity, '10');
    assert.equal(result.perception[0].belowThreshold, true);
    const nodes = result.trace.map(item => item.node);
    assert.ok(nodes.indexOf('perception_collection') > nodes.indexOf('data_collector'));
    assert.ok(nodes.indexOf('perception_collection') < nodes.indexOf('planner'));
    assert.equal(result.trace.filter(e => e.status === 'BACKEND_READ_VALIDATED').length, 2);
});

test('PER-09: stale rowVersion fails closed before planner', async () => {
    const x = await run({ oldVersion: true });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.writes, 0);
    assert.ok(x.result.trace.some(e => e.node === 'perception_collection' && e.code === 'STALE_CONTEXT'));
});

test('PER-08: unavailable source fails closed; no synthetic inventory or planner', async () => {
    const x = await run({ sourceError: 'DATA_UNAVAILABLE' });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.writes, 0);
    assert.ok(x.result.trace.some(e => e.node === 'perception_collection' && e.code === 'DATA_UNAVAILABLE'));
});

test('PER-09: recommendation sourceVersion mismatch blocks planning', async () => {
    const x = await run({ recommendationVersion: '4' });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.writes, 0);
    assert.ok(x.result.trace.some(e => e.node === 'inventory_analysis' && e.code === 'STALE_CONTEXT'));
});

test('PER-09: independently read registry version/lot quantity drift fail closed', async () => {
    for (const options of [{ toolVersion: 3 }, { batchQuantity: 9 }]) {
        const x = await run(options);
        assert.equal(x.result.status, 'HELD_POLICY');
        assert.equal(x.writes, 0);
        assert.ok(x.result.trace.some(e => ['STALE_CONTEXT', 'SOURCE_VERSION_CONFLICT', 'SOURCE_VERSION_UNVERIFIED'].includes(e.code)));
        assert.ok(!x.result.trace.some(e => e.node === 'backend_execution'));
    }
});

test('PER-02: Backend sparse consumption yields unknown projected days, never a fabricated forecast', async () => {
    const x = await run({ risk: evidence() });
    assert.equal(x.result.status, 'SUCCEEDED');
    assert.equal(x.result.perception[0].projectedDaysRemaining, null);
    assert.equal(x.result.perception[0].forecastConfidence, 'LOW');
    assert.equal(x.result.perception[0].demandWindowDays, 30);
    assert.equal(x.result.perception[0].observedConsumptionMovements, 0);
    assert.equal(x.writes, 0);
});

test('PER-05: conditional inbound PO remains separate from available stock, blocks planning', async () => {
    const risk = evidence({ incomingPurchaseOrders: [{ purchaseOrderId: 'po-1',
        unreceivedBase: '15', confirmationSource: 'ADMIN_ATTESTATION', estimatedLate: false }] });
    risk.codes.push('INBOUND_NOT_PHYSICAL');
    const x = await run({ risk });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.result.perception[0].availableQuantity, '10');
    assert.equal(x.result.perception[0].incomingPurchaseOrders[0].unreceivedBase, '15');
    assert.equal(x.writes, 0);
});

test('PER-06: unapproved stocktake is uncertainty, never inventory adjustment', async () => {
    const risk = evidence({ pendingStocktakes: 1 });
    risk.codes.push('STOCKTAKE_UNCERTAIN');
    const x = await run({ risk });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.result.perception[0].pendingStocktakes, 1);
    assert.equal(x.result.perception[0].availableQuantity, '10');
    assert.equal(x.writes, 0);
});

test('PER-09: Backend risk movementCursor mismatch blocks even unchanged rowVersion', async () => {
    const x = await run({ risk: evidence({ movementCursor: '10' }) });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.ok(x.result.trace.some(e => e.node === 'backend_demand_risk' && e.code === 'BACKEND_RISK_UNVERIFIED'));
});

{
    const { analyzeInventoryPerception } = require('../src/workflows/perception/inventory-perception.ts');
    const { Prisma } = require('@cafe-project/database');
    const D = value => new Prisma.Decimal(value);
    const at = new Date('2026-11-19T12:00:00.000Z');
    const lot = (id, quantity, qualityStatus, expirationDate = '2026-12-01T00:00:00.000Z') => ({
        id, quantityRemaining: D(quantity), qualityStatus,
        expirationDate: expirationDate ? new Date(expirationDate) : null
    });
    const ingredient = (overrides = {}) => ({
        id: 'per-ingredient', baseUnit: 'ml', quantity: D('10000'),
        reserved: D('1000'), minThreshold: D('5000'),
        rowVersion: 6, movementCursor: 42n,
        batches: [
            lot('valid-1', '5000', 'AVAILABLE'),
            lot('expired-1', '3000', 'AVAILABLE', '2026-01-01T00:00:00.000Z'),
            lot('hold-1', '2000', 'QUARANTINED')
        ], ...overrides
    });
    const prior = (row = ingredient()) => ({
        id: row.id, ingredientId: row.id, remaining: row.quantity.toString(),
        reserved: row.reserved.toString(), version: String(row.rowVersion + 1)
    });
    const read = row => analyzeInventoryPerception(row, prior(row), at);

    test('PER-03/PER-10: physical 10000, expired 3000, quarantined 2000, reserved 1000 -> available 4000', () => {
        const context = read(ingredient());
        assert.equal(context.physicalQuantity, '10000');
        assert.equal(context.eligibleQuantity, '5000');
        assert.equal(context.availableQuantity, '4000');
        assert.deepEqual(context.excludedQuantityByReason, { expired: '3000', qualityHold: '2000' });
        assert.equal(context.belowThreshold, true);
        assert.equal(context.lotBreakdown.filter(batch => batch.eligible).length, 1);
        assert.equal(context.movementCursor, '42');
        assert.ok(context.warnings.includes('EXPIRED_STOCK_PRESENT'));
        assert.ok(context.warnings.includes('QUALITY_HOLD'));
        assert.equal(context.requiresRevalidation, true);
    });

    test('PER-01: strictly below threshold, equality not below, and zero availability', () => {
        const equal = ingredient({ minThreshold: D('4000') });
        assert.equal(read(equal).belowThreshold, false);
        const absent = ingredient({ reserved: D('0'), quantity: D('0'), batches: [] });
        assert.equal(read(absent).availableQuantity, '0');
        assert.equal(read(absent).belowThreshold, true);
    });

    test('PER-04: distinct FEFO lots, provenance IDs, null expiry flagged, recall excluded', () => {
        const x = ingredient({ reserved: D('0'), minThreshold: D('0'), quantity: D('9.3'), batches: [
            lot('late', '4.1', 'AVAILABLE', '2026-12-19T00:00:00.000Z'),
            lot('recall', '2.2', 'RECALLED', '2026-11-20T00:00:00.000Z'),
            lot('early', '3', 'AVAILABLE', null)
        ] });
        const result = read(x);
        assert.equal(result.availableQuantity, '7.1');
        assert.equal(result.excludedQuantityByReason.qualityHold, '2.2');
        assert.deepEqual(result.lotBreakdown.map(b => b.id), ['recall', 'late', 'early']);
        assert.equal(result.lotBreakdown[0].eligible, false);
        assert.ok(result.warnings.includes('UNKNOWN_EXPIRY_LOT'));
    });

    test('PER-07: aggregate mismatch and reservations in ineligible stock fail closed', () => {
        const mismatch = ingredient({ quantity: D('9999') });
        assert.throws(() => read(mismatch), /ANOMALOUS_INVENTORY/);
        const overReserved = ingredient({ reserved: D('6000') });
        assert.throws(() => read(overReserved), /ANOMALOUS_INVENTORY/);
        const negative = ingredient({ batches: [lot('bad', '-1', 'AVAILABLE')] });
        assert.throws(() => read(negative), /ANOMALOUS_INVENTORY/);
    });

    test('Unsupported legacy base unit is distinguished from inconsistent stock', () => {
        assert.throws(() => read(ingredient({ baseUnit: 'bao' })), /INVALID_BASE_UNIT/);
    });

    test('PER-09: rowVersion/physical/reservation change between two reads is stale context', () => {
        const row = ingredient();
        const earlier = prior(row);
        for (const changed of [
            ingredient({ rowVersion: 7 }),
            ingredient({ quantity: D('10001') }),
            ingredient({ reserved: D('1001') })
        ]) assert.throws(() => analyzeInventoryPerception(changed, earlier, at), /STALE_CONTEXT/);
    });

    test('Decimal quantities preserve exact 0.1 + 0.2 without JS float rounding', () => {
        const x = ingredient({ quantity: D('0.3'), reserved: D('0.1'), minThreshold: D('0.2'),
            batches: [lot('small-1', '0.1', 'AVAILABLE'), lot('small-2', '0.2', 'AVAILABLE')] });
        const context = read(x);
        assert.equal(context.eligibleQuantity, '0.3');
        assert.equal(context.availableQuantity, '0.2');
        assert.equal(context.belowThreshold, false);
    });
}
