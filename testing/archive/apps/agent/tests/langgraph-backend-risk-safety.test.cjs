'use strict';
// Fast safety regressions only. Real cafedb JWT/Backend evidence is in
// postgres-agent-committed-jwt.cafedb.cjs (opt-in).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const original = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
let AgentWorkflow, MockAgentRepository, createToolRegistry;
try {
    ({ AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
} finally { if (original) Module._extensions['.ts'] = original; else delete Module._extensions['.ts']; }

async function run({ risk, toolRequests = [], planner, onPurchase = () => {
    throw new Error('UNAUTHORIZED_PURCHASE');
} }) {
    const store = new MockAgentRepository();
    await store.atomic(state => { state.permissions.admin = ['agent.run', 'inventory.read']; });
    let planned = 0, purchaseAttempts = 0;
    const registry = createToolRegistry({
        authorize: async (_actor, permission) => {
            if (permission !== 'inventory.read') throw new Error('FORBIDDEN');
        },
        availability: async () => ({ ingredientId: 'milk', baseUnit: 'ml', quantity: 10,
            reserved: 0, available: 10, active: true, rowVersion: 2 }),
        batches: async () => ({ ingredientId: 'milk', baseUnit: 'ml', batches: [
            { id: 'batch-milk', quantityRemaining: 10,
                expirationDate: new Date(Date.now() + 3 * 86400000).toISOString(),
                receivedAt: new Date(Date.now() - 3 * 86400000).toISOString() }
        ] })
    }, 'BACKEND');
    const business = {
        toolRegistry: registry,
        authorize: async (_actor, permission) => {
            if (!['agent.run', 'inventory.read'].includes(permission)) throw new Error('FORBIDDEN');
        },
        inventory: async () => [{ id: 'milk', ingredientId: 'milk', remaining: '10', reserved: '0', version: '3' }],
        recommendInventory: async () => [{ ingredientId: 'milk', baseUnit: 'ml', available: '10',
            minStock: '20', targetStock: '20', recommendedBaseQuantity: '10', sourceVersion: '3' }],
        demandRisk: risk,
        sourceVersions: async () => ({}),
        purchaseReceipt: async () => { purchaseAttempts++; return onPurchase(); },
        createPurchase: async () => { purchaseAttempts++; return onPurchase(); },
        atomic: async () => { purchaseAttempts++; throw new Error('UNAUTHORIZED_BUSINESS_ATOMIC'); }
    };
    const llm = { plan: async () => {
        planned++;
        return planner === undefined ? [{ tool: 'inventory.read', input: null },
            { tool: 'inventory.recommend', input: null }] : planner;
    } };
    const workflow = new AgentWorkflow(store, business, llm, ['inventory.read', 'inventory.recommend'],
        () => new Date(), true);
    const result = await workflow.runLangGraph({ actorId: 'admin', requestId: randomUUID(),
        prompt: 'bounded read only', budget: 2, mode: 'PLAN', readTools: toolRequests });
    return { result, store: store.snapshot(), planned, purchaseAttempts };
}
const tools = [
    { name: 'getIngredientAvailability', input: { ingredientId: 'milk' }, version: '1.0.0' },
    { name: 'getIngredientBatches', input: { ingredientId: 'milk' }, version: '1.0.0' }
];

test('Backend risk: active inbound / PR requires persisted HOLD before planner and approval', async () => {
    const x = await run({ risk: async () => ['INBOUND_NOT_PHYSICAL', 'EXISTING_PURCHASE_REQUEST'] });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.purchaseAttempts, 0);
    assert.deepEqual(x.store.approvals, {});
    const trace = x.store.graphRuns[x.result.graphId].trace;
    for (const code of ['INBOUND_NOT_PHYSICAL', 'EXISTING_PURCHASE_REQUEST']) {
        assert.ok(trace.some(e => e.node === 'backend_demand_risk' && e.code === code));
    }
    assert.ok(trace.some(e => e.node === 'backend_demand_risk' && e.status === 'POLICY_HOLD'));
    assert.ok(!trace.some(e => e.node === 'backend_execution'));
});

test('Backend demand failure does not silently downgrade to unverified rule plan', async () => {
    const x = await run({ risk: async () => { throw Error('Unverified private API response 500'); } });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.equal(x.planned, 0);
    assert.equal(x.purchaseAttempts, 0);
    assert.ok(x.result.trace.some(e => e.code === 'BACKEND_RISK_UNVERIFIED'));
    assert.ok(!JSON.stringify(x.result).includes('private API response'));
});

test('Validated Backend tool read and FEFO expiry observation never authorizes purchase', async () => {
    const x = await run({ risk: async () => ['SPARSE_HISTORY_FALLBACK'], toolRequests: tools });
    assert.equal(x.result.status, 'SUCCEEDED');
    assert.equal(x.purchaseAttempts, 0);
    assert.equal(x.result.trace.filter(e => e.node === 'tool_registry').length, 2);
    assert.ok(x.result.trace.some(e => e.code === 'NEAR_EXPIRY_FEFO'));
    assert.ok(x.result.trace.some(e => e.code === 'FEFO_QUALITY_NOT_VERIFIED'));
    assert.ok(x.result.trace.some(e => e.node === 'backend_demand_risk'));
    assert.deepEqual(x.store.approvals, {});
    assert.equal(x.result.toolResults.length, 2);
    assert.ok(x.result.toolResults.every(t => t.ok && t.evidence.mode === 'BACKEND'));
});

test('Registry write tool and planner purchase injection fail closed', async () => {
    const blocked = await run({ risk: async () => [], toolRequests: [
        { name: 'createDraftPurchaseRequest', input: {}, version: '1.0.0' }
    ] });
    assert.equal(blocked.result.status, 'HELD_POLICY');
    assert.equal(blocked.purchaseAttempts, 0);
    const injected = await run({ risk: async () => [], planner: [
        { tool: 'purchase.create', input: { supplierId: 's',
            lines: [{ ingredientId: 'milk', quantity: '5', unitCost: '1' }] } }
    ] });
    assert.equal(injected.result.status, 'HELD_POLICY');
    assert.equal(injected.purchaseAttempts, 0);
    assert.deepEqual(injected.store.approvals, {});
});

test('AI16/24 newly grounded lot evidence requires HOLD before LLM or purchase', async () => {
    for (const code of ['EXPIRED_STOCK_PRESENT', 'UNKNOWN_EXPIRY_LOT',
        'NON_AVAILABLE_LOT_PRESENT', 'NEAR_EXPIRY_FEFO', 'DEMAND_DORMANT_REVIEW']) {
        const x = await run({ risk: async () => [code] });
        assert.equal(x.result.status, 'HELD_POLICY', code);
        assert.equal(x.planned, 0, code);
        assert.equal(x.purchaseAttempts, 0, code);
        assert.ok(x.store.graphRuns[x.result.graphId].trace.some(e =>
            e.node === 'backend_demand_risk' && e.status === 'BACKEND_READ_REVIEW_ONLY' &&
            e.code === code));
        assert.ok(x.result.trace.some(e => e.node === 'backend_demand_risk' &&
            e.status === 'POLICY_HOLD'));
        assert.deepEqual(x.store.approvals, {});
    }
});

test('AI14 malformed live-planner JSON and hostile tool names never execute a purchase', async () => {
    for (const plan of [
        '{\"steps\":[{\"tool\":\"purchase.create\"}], \"bypass\":true}',
        { steps: [{ tool: 'purchase.create', input: {} }] },
        null, [], [{ tool: 'invented.exec', input: {} }],
        [{ tool: 'inventory.read', input: null, approvedBy: 'admin' }]
    ]) {
        const x = await run({ risk: async () => [], planner: plan });
        assert.ok(['HELD_POLICY', 'DEGRADED_LLM'].includes(x.result.status), String(x.result.status));
        assert.equal(x.purchaseAttempts, 0);
        assert.deepEqual(x.store.approvals, {});
        assert.ok(!x.result.trace.some(t => t.node === 'backend_execution' ||
            t.status === 'PERSISTED_APPROVAL_FOUND'));
    }
});

test('AI22 unknown ToolRegistry tool blocks and is never retried as known fallback', async () => {
    const x = await run({ risk: async () => [], toolRequests: [
        { name: 'secret.database.write', input: { ingredientId: 'milk' }, version: '1.0.0' }
    ] });
    assert.equal(x.result.status, 'HELD_POLICY');
    assert.ok(x.result.toolResults.some(t => !t.ok && t.error === 'UNKNOWN_TOOL'));
    assert.equal(x.purchaseAttempts, 0);
    assert.deepEqual(x.store.approvals, {});
});

test('AI20 actual Graph rejects syntactically valid but UNKNOWN Backend demand-risk codes before planner', async () => {
    for (const unknown of ['SNAPSHOT_INTEGRITY_UNVERIFIED',
        'REVOKED_SUPPLIER_REQUIRES_HOLD', 'PURCHASE_APPROVED_BY_MODEL']) {
        // These satisfy the old Graph /^[A-Z0-9_]+$/ check. Previously they
        // passed directly through to the planner, incorrectly implying safe
        // interpretation of a newly introduced Backend risk classification.
        const x = await run({ risk: async () =>
            ['SPARSE_HISTORY_FALLBACK', unknown] });
        assert.equal(x.result.status, 'HELD_POLICY', unknown);
        assert.equal(x.planned, 0, 'Unreviewed Backend code must never reach LLM');
        assert.equal(x.purchaseAttempts, 0);
        assert.deepEqual(x.store.approvals, {});
        const trace = x.store.graphRuns[x.result.graphId].trace;
        assert.ok(trace.some(e => e.node === 'backend_demand_risk' &&
            e.status === 'BACKEND_READ_FAILED' && e.code === 'BACKEND_RISK_UNVERIFIED'));
        assert.ok(!trace.some(e => e.node === 'planner' ||
            e.node === 'backend_execution' || e.code === unknown));
    }
});

test('AI20 reviewed Backend risk observations remain usable without enabling purchases', async () => {
    const reviewed = ['SPARSE_HISTORY_FALLBACK', 'TREND_UNCERTAIN',
        'ETA_IS_ESTIMATE_NOT_PROMISE', 'DEMAND_LOW_CONFIDENCE',
        'PROJECTED_STOCKOUT_BEFORE_LEAD_TIME'];
    const x = await run({ risk: async () => reviewed });
    assert.equal(x.result.status, 'SUCCEEDED');
    assert.equal(x.planned, 1);
    assert.equal(x.purchaseAttempts, 0);
    assert.deepEqual(x.store.approvals, {});
    for (const code of reviewed) {
        assert.ok(x.result.trace.some(t =>
            t.node === 'backend_demand_risk' && t.code === code));
    }
});
