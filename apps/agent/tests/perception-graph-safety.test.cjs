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

test('PER Graph: perception verified in StateGraph before planner; sparse history yields unknown projected days', async () => {
    const { result, writes } = await run();
    assert.equal(result.status, 'SUCCEEDED');
    assert.equal(writes, 0);
    assert.equal(result.perception[0].availableQuantity, '10');
    assert.equal(result.perception[0].belowThreshold, true);
    const nodes = result.trace.map(item => item.node);
    assert.ok(nodes.indexOf('perception_collection') > nodes.indexOf('data_collector'));
    assert.ok(nodes.indexOf('perception_collection') < nodes.indexOf('planner'));
    assert.equal(result.trace.filter(e => e.status === 'BACKEND_READ_VALIDATED').length, 2);

    const sparse = await run({ risk: evidence() });
    assert.equal(sparse.result.status, 'SUCCEEDED');
    assert.equal(sparse.result.perception[0].projectedDaysRemaining, null);
    assert.equal(sparse.result.perception[0].forecastConfidence, 'LOW');
    assert.equal(sparse.result.perception[0].demandWindowDays, 30);
    assert.equal(sparse.result.perception[0].observedConsumptionMovements, 0);
    assert.equal(sparse.writes, 0);
});

test('PER-08/09: stale rowVersion, unavailable source, recommendation/tool/cursor drift fail closed', async () => {
    const oldV = await run({ oldVersion: true });
    assert.equal(oldV.result.status, 'HELD_POLICY');
    assert.equal(oldV.planned, 0);
    assert.equal(oldV.writes, 0);
    assert.ok(oldV.result.trace.some(e => e.node === 'perception_collection' && e.code === 'STALE_CONTEXT'));

    const unavail = await run({ sourceError: 'DATA_UNAVAILABLE' });
    assert.equal(unavail.result.status, 'HELD_POLICY');
    assert.equal(unavail.planned, 0);
    assert.equal(unavail.writes, 0);
    assert.ok(unavail.result.trace.some(e => e.node === 'perception_collection' && e.code === 'DATA_UNAVAILABLE'));

    const recMismatch = await run({ recommendationVersion: '4' });
    assert.equal(recMismatch.result.status, 'HELD_POLICY');
    assert.equal(recMismatch.planned, 0);
    assert.equal(recMismatch.writes, 0);
    assert.ok(recMismatch.result.trace.some(e => e.node === 'inventory_analysis' && e.code === 'STALE_CONTEXT'));

    for (const options of [{ toolVersion: 3 }, { batchQuantity: 9 }]) {
        const x = await run(options);
        assert.equal(x.result.status, 'HELD_POLICY');
        assert.equal(x.writes, 0);
        assert.ok(x.result.trace.some(e => ['STALE_CONTEXT', 'SOURCE_VERSION_CONFLICT', 'SOURCE_VERSION_UNVERIFIED'].includes(e.code)));
        assert.ok(!x.result.trace.some(e => e.node === 'backend_execution'));
    }

    const cursor = await run({ risk: evidence({ movementCursor: '10' }) });
    assert.equal(cursor.result.status, 'HELD_POLICY');
    assert.equal(cursor.planned, 0);
    assert.ok(cursor.result.trace.some(e => e.node === 'backend_demand_risk' && e.code === 'BACKEND_RISK_UNVERIFIED'));
});

test('PER-05/06: conditional inbound PO and pending stocktake block planning without mutating available stock', async () => {
    const riskPo = evidence({ incomingPurchaseOrders: [{ purchaseOrderId: 'po-1',
        unreceivedBase: '15', confirmationSource: 'ADMIN_ATTESTATION', estimatedLate: false }] });
    riskPo.codes.push('INBOUND_NOT_PHYSICAL');
    const poRes = await run({ risk: riskPo });
    assert.equal(poRes.result.status, 'HELD_POLICY');
    assert.equal(poRes.planned, 0);
    assert.equal(poRes.result.perception[0].availableQuantity, '10');
    assert.equal(poRes.result.perception[0].incomingPurchaseOrders[0].unreceivedBase, '15');
    assert.equal(poRes.writes, 0);

    const riskSt = evidence({ pendingStocktakes: 1 });
    riskSt.codes.push('STOCKTAKE_UNCERTAIN');
    const stRes = await run({ risk: riskSt });
    assert.equal(stRes.result.status, 'HELD_POLICY');
    assert.equal(stRes.planned, 0);
    assert.equal(stRes.result.perception[0].pendingStocktakes, 1);
    assert.equal(stRes.result.perception[0].availableQuantity, '10');
    assert.equal(stRes.writes, 0);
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

    test('PER-01/03/10: threshold boundaries, zero availability, and expired/quarantined/reserved deductions', () => {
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

        assert.equal(read(ingredient({ minThreshold: D('4000') })).belowThreshold, false);
        const absent = read(ingredient({ reserved: D('0'), quantity: D('0'), batches: [] }));
        assert.equal(absent.availableQuantity, '0');
        assert.equal(absent.belowThreshold, true);
    });

    test('PER-04/07: distinct FEFO lots, null expiry, recall exclusion, and anomalous stock/unit rejection', () => {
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

        assert.throws(() => read(ingredient({ quantity: D('9999') })), /ANOMALOUS_INVENTORY/);
        assert.throws(() => read(ingredient({ reserved: D('6000') })), /ANOMALOUS_INVENTORY/);
        assert.throws(() => read(ingredient({ batches: [lot('bad', '-1', 'AVAILABLE')] })), /ANOMALOUS_INVENTORY/);
        assert.throws(() => read(ingredient({ baseUnit: 'bao' })), /INVALID_BASE_UNIT/);
    });

    test('PER-09 & decimal precision: version/qty/reserved drift is stale and 0.1 + 0.2 avoids float rounding', () => {
        const row = ingredient();
        const earlier = prior(row);
        for (const changed of [
            ingredient({ rowVersion: 7 }),
            ingredient({ quantity: D('10001') }),
            ingredient({ reserved: D('1001') })
        ]) assert.throws(() => analyzeInventoryPerception(changed, earlier, at), /STALE_CONTEXT/);

        const x = ingredient({ quantity: D('0.3'), reserved: D('0.1'), minThreshold: D('0.2'),
            batches: [lot('small-1', '0.1', 'AVAILABLE'), lot('small-2', '0.2', 'AVAILABLE')] });
        const context = read(x);
        assert.equal(context.eligibleQuantity, '0.3');
        assert.equal(context.availableQuantity, '0.2');
        assert.equal(context.belowThreshold, false);
    });
}

// Transferred from apps/agent/tests/d4-live-planning-evidence-policy-guard.test.cjs
{
    let validateD4LiveBackendRiskPayload, projectD4ObservedRiskDemand;
    const prevExt = Module._extensions['.ts'];
    Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, file);
    try {
        ({ validateD4LiveBackendRiskPayload, projectD4ObservedRiskDemand } = require('../src/integrations/backend/d4-planning-evidence.ts'));
    } finally {
        if (prevExt) Module._extensions['.ts'] = prevExt;
        else delete Module._extensions['.ts'];
    }
    const d4At = new Date('2026-11-21T12:00:00.000Z');
    const d4Expected = { ingredientId: 'milk-001', baseUnit: 'ml', rowVersion: 4, movementCursor: '12' };
    const d4Payload = () => ({
        success: true, data: {
            ingredientId: 'milk-001', asOf: d4At.toISOString(), baseUnit: 'ml',
            rowVersion: 4, movementCursor: '12',
            demand: { model: 'DETERMINISTIC_LEDGER_BASELINE', evidenceWindowDays: 30, dailyRate: 5, observedMovements: 14, confidence: 'MEDIUM' },
            pendingStockCountItems: 0, pendingPurchaseRequestItems: 0,
            inboundOutstandingBase: 0, incoming: [],
            providerDeliveryVerified: false, purchasingDecision: 'HOLD_FOR_AUTHORIZED_REVIEW',
            policyVersionApproved: false, writesPerformed: false
        }
    });
    const d4Verify = data => validateD4LiveBackendRiskPayload(data, d4Expected, d4At);

    test('D4 risk envelope validates observational demand without claiming safety policy', () => {
        const data = d4Verify(d4Payload());
        assert.equal(data.ingredientId, d4Expected.ingredientId);
        const observational = projectD4ObservedRiskDemand(data);
        assert.deepEqual(observational, { demandDailyBase: '5', demandConfidence: 'MEDIUM', demandMovements: 14 });
        assert.equal(Object.hasOwn(observational, 'safetyStockBase'), false);
        assert.equal(Object.hasOwn(observational, 'supplierAvailability'), false);
    });

    test('D4 LOW-confidence and zero-movement demand never fabricate trusted rate', () => {
        const low = d4Payload(); low.data.demand.confidence = 'LOW';
        assert.deepEqual(projectD4ObservedRiskDemand(d4Verify(low)), { demandConfidence: 'LOW' });
        const zero = d4Payload(); zero.data.demand.observedMovements = 0; zero.data.demand.dailyRate = 0;
        assert.deepEqual(projectD4ObservedRiskDemand(d4Verify(zero)), { demandConfidence: 'MEDIUM' });
        zero.data.demand.dailyRate = 2;
        assert.throws(() => d4Verify(zero), { message: 'BACKEND_RISK_UNVERIFIED' });
    });

    test('D4 rejects forged claims, mismatched scope/version/window/clock, and unreconciled inbound rows', () => {
        for (const [label, modify] of [
            ['provider delivery claim', x => x.data.providerDeliveryVerified = true],
            ['approved policy claim', x => x.data.policyVersionApproved = true],
            ['backend writes claim', x => x.data.writesPerformed = true],
            ['authorization claim', x => x.data.purchasingDecision = 'APPROVED_FOR_PURCHASE'],
            ['risk model mismatch', x => x.data.demand.model = 'LLM_FORECAST'],
            ['risk window mismatch', x => x.data.demand.evidenceWindowDays = 7],
            ['wrong ingredient', x => x.data.ingredientId = 'other-milk'],
            ['wrong unit', x => x.data.baseUnit = 'g'],
            ['changed row version', x => x.data.rowVersion = 5],
            ['changed movement cursor', x => x.data.movementCursor = '13'],
            ['stale backend snapshot', x => x.data.asOf = '2026-11-21T11:50:00.000Z'],
            ['future backend snapshot', x => x.data.asOf = '2026-11-21T12:05:00.000Z'],
            ['unreconciled incoming', x => { x.data.inboundOutstandingBase = 2; x.data.incoming = []; }],
            ['excess inbound rows', x => { x.data.incoming = Array.from({ length: 6 }, (_, i) => ({
                purchaseOrderId: 'po-' + i, unreceivedBase: 0, confirmationSource: 'UNVERIFIED', estimatedLate: false
            })); }]
        ]) {
            const body = d4Payload(); modify(body);
            assert.throws(() => d4Verify(body), { message: 'BACKEND_RISK_UNVERIFIED' }, label);
        }
    });
}
