'use strict';
// D1 integration: the EXISTING StateGraph, ACT leaf, OBS handoff and test-owned
// repository. This is not PostgreSQL/HTTP acceptance evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true
    } }).outputText, file);
let AgentWorkflow, MockAgentRepository, createToolRegistry;
try {
    ({ AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
} finally {
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
}
const originalFlag = process.env.AGENT_ACT_READ_EXECUTION;
process.env.AGENT_ACT_READ_EXECUTION = 'YES';
process.on('exit', () => {
    if (originalFlag === undefined) delete process.env.AGENT_ACT_READ_EXECUTION;
    else process.env.AGENT_ACT_READ_EXECUTION = originalFlag;
});

const requested = [
    { name: 'getIngredientAvailability', input: { ingredientId: 'milk' }, version: '1.0.0' },
    { name: 'getIngredientBatches', input: { ingredientId: 'milk' }, version: '1.0.0' }
];
const validAvailability = () => ({ ingredientId: 'milk', baseUnit: 'ml', quantity: 10,
    reserved: 0, available: 10, active: true, rowVersion: 1 });
const validBatches = () => ({ ingredientId: 'milk', baseUnit: 'ml', batches: [
    { id: 'milk-lot', quantityRemaining: 10, expirationDate: '2099-01-01T00:00:00.000Z',
        receivedAt: '2026-11-19T00:00:00.000Z' }
] });

async function fixture({ availability, batches, deny = false, mode = 'BACKEND', repo } = {}) {
    const store = repo ?? new MockAgentRepository();
    await store.atomic(s => { s.permissions.admin = ['agent.run', 'inventory.read']; });
    let availabilityCalls = 0, batchCalls = 0, businessWrites = 0;
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (deny || actor !== 'admin' || permission !== 'inventory.read') throw Error('FORBIDDEN');
        },
        availability: async () => { availabilityCalls++; return availability
            ? availability(availabilityCalls) : validAvailability(); },
        batches: async () => { batchCalls++; return batches ? batches(batchCalls) : validBatches(); }
    }, mode);
    const business = {
        toolRegistry: registry,
        authorize: async (actor, permission) => {
            if (deny || actor !== 'admin' || !['agent.run', 'inventory.read'].includes(permission)) {
                throw Error('FORBIDDEN');
            }
        },
        inventory: async () => [{ id: 'milk', ingredientId: 'milk', remaining: '10',
            reserved: '0', version: '2' }],
        recommendInventory: async () => [{ ingredientId: 'milk', baseUnit: 'ml',
            available: '10', minStock: '1', targetStock: '10',
            recommendedBaseQuantity: '0', sourceVersion: '2' }],
        sourceVersions: async () => ({}),
        atomic: async () => { businessWrites++; throw Error('NO_MUTATION'); },
        createPurchase: async () => { businessWrites++; throw Error('NO_PURCHASE'); },
        purchaseReceipt: async () => { businessWrites++; throw Error('NO_PURCHASE'); }
    };
    const agent = new AgentWorkflow(store, business, { plan: async () => [
        { tool: 'inventory.read', input: null },
        { tool: 'inventory.recommend', input: null }
    ] }, ['inventory.read', 'inventory.recommend'], () => new Date(), true);
    const request = { requestId: randomUUID(), actorId: 'admin',
        prompt: 'D1 authenticated inventory inspection', budget: 2,
        mode: 'PLAN', readTools: structuredClone(requested) };
    return { agent, store, request, get availabilityCalls() { return availabilityCalls; },
        get batchCalls() { return batchCalls; }, get businessWrites() { return businessWrites; } };
}

test('D1-01 Graph executes ACT once per step, persists OBS proof, then validates observations', async () => {
    const f = await fixture();
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'SUCCEEDED');
    assert.equal(f.availabilityCalls, 1);
    assert.equal(f.batchCalls, 1);
    assert.equal(f.businessWrites, 0);
    assert.deepEqual(result.observations.map(o => o.status), ['SUCCESS', 'SUCCESS']);
    assert.ok(result.observations.every(o => o.verifiedForBusiness && o.quality === 'VERIFIED_SCHEMA'));
    assert.ok(result.trace.some(e => e.node === 'observation_validation' &&
        e.status === 'OBSERVATIONS_ACCEPTED'));
    const saved = f.store.snapshot().graphRuns[result.graphId];
    assert.equal(saved.status, 'SUCCEEDED');
    assert.equal(Object.keys(saved.observationLedger).length, 2);
    assert.deepEqual(saved.trace.filter(e => e.node === 'observation').map(e => e.status),
        ['OBS_SUCCESS', 'OBS_SUCCESS']);
    assert.ok(saved.trace.filter(e => e.node === 'observation').every(e =>
        typeof e.observationTraceId === 'string' && !JSON.stringify(e).includes('quantityRemaining')));
    assert.deepEqual(saved.trace, result.trace);
});

test('D1-02 invalid ACT output produces durable OBS_FAILED and prevents second tool', async () => {
    const f = await fixture({ availability: () => ({ ...validAvailability(), quantity: 'invalid',
        secret: 'NEVER_PERSIST' }) });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.availabilityCalls, 1);
    assert.equal(f.batchCalls, 0);
    assert.equal(result.observations[0].status, 'FAILED');
    assert.equal(result.observations[0].code, 'INVALID_OUTPUT');
    const saved = f.store.snapshot().graphRuns[result.graphId];
    assert.ok(saved.trace.some(e => e.node === 'observation' && e.status === 'OBS_FAILED'));
    assert.equal(JSON.stringify(saved).includes('NEVER_PERSIST'), false);
    assert.equal(f.businessWrites, 0);
});

test('D1-03 OBS insufficient batch proof enforces Graph policy HOLD', async () => {
    const f = await fixture({ availability: () => ({ ...validAvailability(), quantity: 0,
        available: 0 }), batches: () => ({ ...validBatches(), batches: [] }) });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.availabilityCalls, 1);
    assert.equal(f.batchCalls, 1);
    assert.deepEqual(result.observations.map(o => o.status), ['SUCCESS', 'INSUFFICIENT_DATA']);
    assert.ok(result.trace.some(e => e.node === 'observation_validation' &&
        e.status === 'OBS_POLICY_HELD'));
    assert.equal(f.businessWrites, 0);
});

test('D1-04 fixture-only Registry evidence cannot pass observation gate', async () => {
    const f = await fixture({ mode: 'MOCK' });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.availabilityCalls, 1);
    assert.equal(f.batchCalls, 0);
    assert.equal(result.observations[0].quality, 'TEST_FIXTURE');
    assert.equal(result.observations[0].verifiedForBusiness, false);
    assert.equal(f.businessWrites, 0);
});

test('D1-05 denied principal and exact-version ACT HOLD do not expose OBS success', async () => {
    const denied = await fixture({ deny: true });
    const rejected = await denied.agent.runLangGraph(denied.request);
    assert.equal(rejected.status, 'HELD_POLICY');
    assert.equal(denied.availabilityCalls, 0);
    assert.equal(rejected.observations, undefined);
    const mismatch = await fixture();
    mismatch.request.readTools[0].version = '2.0.0';
    const held = await mismatch.agent.runLangGraph(mismatch.request);
    assert.equal(held.status, 'HELD_POLICY');
    assert.equal(mismatch.availabilityCalls, 0);
    assert.ok(held.trace.some(e => e.node === 'act_executor' &&
        e.status === 'ACT_HELD' && e.code === 'VERSION_MISMATCH'));
    assert.equal(mismatch.businessWrites, 0);
});

test('D1-06 duplicate terminal PLAN does not re-execute ACT or OBS', async () => {
    const f = await fixture();
    const first = await f.agent.runLangGraph(f.request);
    const before = f.store.snapshot().graphRuns[first.graphId].trace;
    const repeated = await f.agent.runLangGraph(f.request);
    assert.equal(repeated.graphId, first.graphId);
    assert.equal(repeated.status, 'SUCCEEDED');
    assert.equal(f.availabilityCalls, 1);
    assert.equal(f.batchCalls, 1);
    assert.deepEqual(f.store.snapshot().graphRuns[first.graphId].trace, before);
});

test('D1-07 authorized RESUME after HOLD resets OBS ledger, isolates ACT cycles', async () => {
    let malformed = true;
    const f = await fixture({ availability: () => malformed
        ? { ...validAvailability(), quantity: 'bad' } : validAvailability() });
    const first = await f.agent.runLangGraph(f.request);
    assert.equal(first.status, 'HELD_POLICY');
    malformed = false;
    const resumed = await f.agent.runLangGraph({ ...f.request, mode: 'RESUME' });
    assert.equal(resumed.status, 'SUCCEEDED');
    assert.equal(f.availabilityCalls, 2);
    assert.equal(f.batchCalls, 1);
    const run = f.store.snapshot().graphRuns[first.graphId];
    assert.equal(run.actCycle, 1);
    assert.equal(Object.keys(run.observationLedger).length, 2);
    assert.deepEqual(run.trace.filter(e => e.node === 'act_executor' && e.stepId === 'act-1')
        .filter(e => e.status === 'ACT_STARTED').map(e => e.actCycle), [0, 1]);
});

test('D1-08 failed ACT_START checkpoint prevents handler and OBS persistence', async () => {
    const store = new MockAgentRepository();
    const atomic = store.atomic.bind(store);
    store.atomic = async (work, ...args) => atomic(async state => {
        const result = await work(state);
        if (Object.values(state.graphRuns ?? {}).some(run =>
            run.trace.some(e => e.node === 'act_executor' && e.status === 'ACT_STARTED'))) {
            throw Error('TEST_CHECKPOINT_FAILURE');
        }
        return result;
    }, ...args);
    const f = await fixture({ repo: store });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.availabilityCalls, 0);
    assert.equal(f.batchCalls, 0);
    assert.equal(f.store.snapshot().graphRuns[result.graphId].trace.some(e =>
        e.node === 'observation'), false);
});
