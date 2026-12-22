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
