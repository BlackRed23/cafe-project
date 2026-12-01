'use strict';
// Genuine existing AgentWorkflow/StateGraph/UnifiedToolRegistry path, but
// deterministic test-owned BusinessPort: NOT a PostgreSQL/Backend HTTP E2E claim.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), Module = require('node:module');
const ts = require('typescript');
const prior = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
    } }).outputText, filename);
let AgentWorkflow, MockAgentRepository, createToolRegistry;
try {
    ({ AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
} finally {
    if (prior) Module._extensions['.ts'] = prior;
    else delete Module._extensions['.ts'];
}

async function fixture({ boundBatches = true } = {}) {
    const store = new MockAgentRepository();
    await store.atomic(s => { s.permissions.admin = ['agent.run', 'inventory.read']; });
    let reads = 0, writes = 0;
    const registry = createToolRegistry({
        authorize: async (id, permission) => {
            if (id !== 'admin' || permission !== 'inventory.read') throw Object.assign(new Error('FORBIDDEN'), {statusCode:403});
        },
        availability: async id => { reads++; return {
            ingredientId: id, baseUnit: 'ml', quantity: 10, reserved: 0,
            available: 10, active: true, rowVersion: 1
        }; },
        ...(boundBatches ? { batches: async id => { reads++; return {
            ingredientId: id, baseUnit: 'ml', batches: [{id:'lot-a',quantityRemaining:10,
                expirationDate:'2099-01-01T00:00:00.000Z',receivedAt:'2026-11-01T00:00:00.000Z'}]
        }; } } : {})
    }, 'BACKEND');
    const business = {
        toolRegistry: registry,
        authorize: async (id, permission) => {
            if (id !== 'admin' || !['agent.run','inventory.read'].includes(permission)) throw Error('FORBIDDEN');
        },
        inventory: async () => [{ id:'milk',ingredientId:'milk',remaining:'10',reserved:'0',version:'2' }],
        recommendInventory: async () => [{ ingredientId:'milk',baseUnit:'ml',available:'10',minStock:'5',
            targetStock:'10',recommendedBaseQuantity:'0',sourceVersion:'2' }],
        sourceVersions: async () => ({}),
        atomic: async () => { writes++; throw Error('NO_WRITE'); },
        createPurchase: async () => { writes++; throw Error('NO_PURCHASE'); },
        purchaseReceipt: async () => { writes++; throw Error('NO_PAYMENT'); }
    };
    const agent = new AgentWorkflow(store, business, { plan: async () => [
        {tool:'inventory.read',input:null},{tool:'inventory.recommend',input:null}
    ] }, ['inventory.read','inventory.recommend'],()=>new Date(),true);
    const run = tools => agent.runLangGraph({actorId:'admin',requestId:randomUUID(),
        prompt:'Only safe read selection',budget:2,mode:'PLAN',readTools:tools});
    return {run, store, get reads() {return reads;}, get writes() {return writes;}};
}

test('Tool-selection integrated in existing Graph, audited BEFORE two Registry reads', async () => {
    const f=await fixture();
    const graph=await f.run([
        {name:'getIngredientAvailability',input:{ingredientId:'milk'}},
        {name:'getIngredientBatches',input:{ingredientId:'milk'}}
    ]);
    assert.equal(graph.status,'SUCCEEDED');
    assert.equal(f.reads,2);
    assert.equal(f.writes,0);
    assert.equal(graph.trace.filter(e=>e.node==='tool_selection'&&e.status==='SELECTED_READ_ONLY').length,2);
    assert.equal(graph.trace.filter(e=>e.node==='tool_registry'&&e.status==='BACKEND_READ_VALIDATED').length,2);
    assert.ok(graph.trace.findIndex(e=>e.node==='tool_selection') < graph.trace.findIndex(e=>e.node==='tool_registry'));
    const persisted=f.store.snapshot().graphRuns[graph.graphId];
    assert.ok(persisted.trace.some(e=>e.node==='tool_selection'));
    assert.equal(persisted.status,graph.status);
});

test('Graph rejects invalid selector input before any Registry read, retains HOLD audit', async () => {
    const f=await fixture();
    const graph=await f.run([{name:'getIngredientAvailability',input:{ingredientId:'milk',approve:true}}]);
    assert.equal(graph.status,'HELD_POLICY');
    assert.equal(f.reads,0);
    assert.equal(f.writes,0);
    assert.ok(graph.trace.some(e=>e.node==='tool_selection'&&e.status==='INPUT_REJECTED'));
    assert.ok(!graph.trace.some(e=>e.node==='tool_registry'));
});

test('Graph denies unbound capability at selector stage, does not attempt tool dispatch', async () => {
    const f=await fixture({boundBatches:false});
    const graph=await f.run([{name:'getIngredientBatches',input:{ingredientId:'milk'}}]);
    assert.equal(graph.status,'HELD_POLICY');
    assert.equal(f.reads,0);
    assert.equal(f.writes,0);
    assert.ok(graph.trace.some(e=>e.node==='tool_selection'&&e.status==='SELECTION_HELD'&&
        e.code==='REGISTRY_CAPABILITY_UNAVAILABLE'));
});
