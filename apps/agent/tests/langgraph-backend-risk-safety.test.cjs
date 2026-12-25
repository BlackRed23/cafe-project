'use strict';
// Fast LangGraph backend risk & safety regressions.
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

test('Backend risk: active inbound/PR and unverified/unknown codes HOLD before planner and approval', async () => {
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

    const errRun = await run({ risk: async () => { throw Error('Unverified private API response 500'); } });
    assert.equal(errRun.result.status, 'HELD_POLICY');
    assert.equal(errRun.planned, 0);
    assert.equal(errRun.purchaseAttempts, 0);
    assert.ok(errRun.result.trace.some(e => e.code === 'BACKEND_RISK_UNVERIFIED'));
    assert.ok(!JSON.stringify(errRun.result).includes('private API response'));

    for (const unknown of ['SNAPSHOT_INTEGRITY_UNVERIFIED', 'REVOKED_SUPPLIER_REQUIRES_HOLD', 'PURCHASE_APPROVED_BY_MODEL']) {
        const u = await run({ risk: async () => ['SPARSE_HISTORY_FALLBACK', unknown] });
        assert.equal(u.result.status, 'HELD_POLICY', unknown);
        assert.equal(u.planned, 0, 'Unreviewed Backend code must never reach LLM');
        assert.equal(u.purchaseAttempts, 0);
        assert.deepEqual(u.store.approvals, {});
        const ut = u.store.graphRuns[u.result.graphId].trace;
        assert.ok(ut.some(e => e.node === 'backend_demand_risk' &&
            e.status === 'BACKEND_READ_FAILED' && e.code === 'BACKEND_RISK_UNVERIFIED'));
        assert.ok(!ut.some(e => e.node === 'planner' || e.node === 'backend_execution' || e.code === unknown));
    }
});

test('Validated Backend tool read, FEFO expiry observation, and reviewed risk codes never authorize purchase', async () => {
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

    const reviewed = ['SPARSE_HISTORY_FALLBACK', 'TREND_UNCERTAIN',
        'ETA_IS_ESTIMATE_NOT_PROMISE', 'DEMAND_LOW_CONFIDENCE',
        'PROJECTED_STOCKOUT_BEFORE_LEAD_TIME'];
    const r = await run({ risk: async () => reviewed });
    assert.equal(r.result.status, 'SUCCEEDED');
    assert.equal(r.planned, 1);
    assert.equal(r.purchaseAttempts, 0);
    assert.deepEqual(r.store.approvals, {});
    for (const code of reviewed) {
        assert.ok(r.result.trace.some(t => t.node === 'backend_demand_risk' && t.code === code));
    }
});

test('Registry write tool, planner purchase injection, and unknown ToolRegistry tool fail closed', async () => {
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
    const unknown = await run({ risk: async () => [], toolRequests: [
        { name: 'secret.database.write', input: { ingredientId: 'milk' }, version: '1.0.0' }
    ] });
    assert.equal(unknown.result.status, 'HELD_POLICY');
    assert.ok(unknown.result.toolResults.some(t => !t.ok && t.error === 'UNKNOWN_TOOL'));
    assert.equal(unknown.purchaseAttempts, 0);
    assert.deepEqual(unknown.store.approvals, {});
});

test('AI14/16/24 lot evidence HOLD and malformed live-planner JSON never execute a purchase', async () => {
    for (const code of ['EXPIRED_STOCK_PRESENT', 'UNKNOWN_EXPIRY_LOT',
        'NON_AVAILABLE_LOT_PRESENT', 'NEAR_EXPIRY_FEFO', 'DEMAND_DORMANT_REVIEW']) {
        const x = await run({ risk: async () => [code] });
        assert.equal(x.result.status, 'HELD_POLICY', code);
        assert.equal(x.planned, 0, code);
        assert.equal(x.purchaseAttempts, 0, code);
        assert.ok(x.store.graphRuns[x.result.graphId].trace.some(e =>
            e.node === 'backend_demand_risk' && e.status === 'BACKEND_READ_REVIEW_ONLY' && e.code === code));
        assert.ok(x.result.trace.some(e => e.node === 'backend_demand_risk' && e.status === 'POLICY_HOLD'));
        assert.deepEqual(x.store.approvals, {});
    }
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

// Transferred from apps/agent/tests/act-real-graph-registry.test.cjs (denied actor covered by SEC-04/12)
{
    const actTools = [
        { name: 'getIngredientAvailability', input: { ingredientId: 'milk' }, version: '1.0.0' },
        { name: 'getIngredientBatches', input: { ingredientId: 'milk' }, version: '1.0.0' }
    ];
    async function withActEnabled(fn) {
        const prev = process.env.AGENT_ACT_READ_EXECUTION;
        process.env.AGENT_ACT_READ_EXECUTION = 'YES';
        try { return await fn(); }
        finally {
            if (prev === undefined) delete process.env.AGENT_ACT_READ_EXECUTION;
            else process.env.AGENT_ACT_READ_EXECUTION = prev;
        }
    }
    async function actFixture({ failAvailability, failBatches } = {}) {
        const repo = new MockAgentRepository();
        await repo.atomic(s => { s.permissions.admin = ['agent.run', 'inventory.read']; });
        let availabilityCalls = 0, batchCalls = 0, writeCalls = 0;
        const registry = createToolRegistry({
            authorize: async (actor, permission) => {
                if (actor !== 'admin' || permission !== 'inventory.read')
                    throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            },
            availability: async id => {
                availabilityCalls++;
                if (failAvailability) return failAvailability(id, availabilityCalls);
                return { ingredientId: id, baseUnit: 'ml', quantity: 10, reserved: 0, available: 10, active: true, rowVersion: 1 };
            },
            batches: async id => {
                batchCalls++;
                if (failBatches) return failBatches(id, batchCalls);
                return { ingredientId: id, baseUnit: 'ml', batches: [{ id: 'lot-1', quantityRemaining: 10,
                    expirationDate: '2099-01-01T00:00:00.000Z', receivedAt: '2026-11-19T00:00:00.000Z' }] };
            }
        }, 'BACKEND');
        const business = {
            toolRegistry: registry,
            authorize: async (actor, permission) => {
                if (actor !== 'admin' || !['agent.run', 'inventory.read'].includes(permission)) throw Error('FORBIDDEN');
            },
            inventory: async () => [{ id: 'milk', ingredientId: 'milk', remaining: '10', reserved: '0', version: '2' }],
            recommendInventory: async () => [{ ingredientId: 'milk', baseUnit: 'ml', available: '10', minStock: '1',
                targetStock: '10', recommendedBaseQuantity: '0', sourceVersion: '2' }],
            sourceVersions: async () => ({}),
            atomic: async () => { writeCalls++; throw Error('NO_WRITE'); },
            createPurchase: async () => { writeCalls++; throw Error('NO_PURCHASE'); },
            purchaseReceipt: async () => { writeCalls++; throw Error('NO_PAYMENT'); }
        };
        const agent = new AgentWorkflow(repo, business, { plan: async () => [
            { tool: 'inventory.read', input: null }, { tool: 'inventory.recommend', input: null }
        ] }, ['inventory.read', 'inventory.recommend'], () => new Date(), true);
        const request = { requestId: randomUUID(), actorId: 'admin', prompt: 'ACT read-only verification', budget: 2,
            mode: 'PLAN', readTools: actTools };
        return { agent, repo, request, get availabilityCalls() { return availabilityCalls; },
            get batchCalls() { return batchCalls; }, get writeCalls() { return writeCalls; } };
    }

    test('ACT GRAPH-01/02/10: actual Graph read ordering, persisted checkpoint, no business writes', () => withActEnabled(async () => {
        const f = await actFixture(), r = await f.agent.runLangGraph(f.request);
        assert.equal(r.status, 'SUCCEEDED'); assert.equal(r.toolResults.length, 2);
        assert.equal(f.availabilityCalls, 1); assert.equal(f.batchCalls, 1);
        const registered = r.trace.filter(e => e.node === 'tool_registry' && e.status === 'BACKEND_READ_VALIDATED');
        assert.deepEqual(registered.map(e => e.tool), actTools.map(t => t.name));
        const checkpoint = f.repo.snapshot().graphRuns[r.graphId];
        assert.equal(checkpoint.status, 'SUCCEEDED'); assert.deepEqual(checkpoint.trace, r.trace);
        assert.equal(f.writeCalls, 0);
    }));

    test('ACT GRAPH-04: transient Registry Backend error gets one bounded read retry', () => withActEnabled(async () => {
        const f = await actFixture({ failAvailability: async (id, n) => {
            if (n === 1) throw Error('503 transient');
            return { ingredientId: id, baseUnit: 'ml', quantity: 10, reserved: 0, available: 10, active: true, rowVersion: 1 };
        } });
        const r = await f.agent.runLangGraph(f.request);
        assert.equal(r.status, 'SUCCEEDED'); assert.equal(f.availabilityCalls, 2);
        assert.equal(f.batchCalls, 1); assert.equal(f.writeCalls, 0);
    }));

    test('ACT GRAPH-05/09: INVALID_OUTPUT and second-read failure checkpoint HOLD and stop', () => withActEnabled(async () => {
        const f1 = await actFixture({ failAvailability: async id => ({ ingredientId: id, baseUnit: 'ml',
            quantity: 'forged', reserved: 0, available: 10, active: true, rowVersion: 1 }) });
        const r1 = await f1.agent.runLangGraph(f1.request);
        assert.equal(r1.status, 'HELD_POLICY'); assert.equal(f1.availabilityCalls, 1);
        assert.equal(f1.batchCalls, 0); assert.equal(f1.writeCalls, 0);
        assert.ok(r1.trace.some(e => e.node === 'act_executor' && e.status === 'ACT_HELD' && e.code === 'INVALID_OUTPUT'));
        assert.ok(r1.trace.some(e => e.node === 'observation' && e.status === 'OBS_FAILED' && e.code === 'INVALID_OUTPUT'));
        assert.ok(r1.trace.some(e => e.node === 'allowlisted_tools' && e.status === 'ACT_HELD' && e.code === 'INVALID_OUTPUT'));
        assert.equal(f1.repo.snapshot().graphRuns[r1.graphId].status, 'HELD_POLICY');

        const f2 = await actFixture({ failBatches: async () => { throw Object.assign(Error('404'), { statusCode: 404 }); } });
        const r2 = await f2.agent.runLangGraph(f2.request);
        assert.equal(r2.status, 'HELD_POLICY'); assert.equal(f2.availabilityCalls, 1);
        assert.equal(f2.batchCalls, 1); assert.equal(f2.writeCalls, 0);
        assert.ok(r2.trace.some(e => e.node === 'tool_registry' && e.tool === 'getIngredientAvailability'));
        assert.ok(r2.trace.some(e => e.node === 'act_executor' && e.status === 'ACT_HELD' && e.code === 'NOT_FOUND'));
        assert.ok(r2.trace.some(e => e.node === 'observation' && e.status === 'OBS_FAILED' && e.code === 'NOT_FOUND'));
        assert.ok(r2.trace.some(e => e.node === 'allowlisted_tools' && e.status === 'ACT_HELD' && e.code === 'NOT_FOUND'));
        assert.equal(r2.trace.some(e => e.node === 'backend_execution'), false);
        assert.equal(f2.repo.snapshot().graphRuns[r2.graphId].status, 'HELD_POLICY');
        assert.deepEqual(f2.repo.snapshot().graphRuns[r2.graphId].trace, r2.trace);
    }));

    test('ACT GRAPH-06: replay same requestId does not invoke duplicate reads', () => withActEnabled(async () => {
        const f = await actFixture(), first = await f.agent.runLangGraph(f.request);
        const replay = await f.agent.runLangGraph(f.request);
        assert.equal(first.status, 'SUCCEEDED'); assert.equal(replay.status, 'SUCCEEDED');
        assert.equal(first.graphId, replay.graphId);
        assert.equal(f.availabilityCalls, 1); assert.equal(f.batchCalls, 1);
        assert.equal(f.writeCalls, 0);
    }));
}
