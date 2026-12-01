'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { calculateHeldStocktakeScenario } = require('../src/workflows/perception/stocktake-scenario-continuation.ts');
const { compileAgentLangGraph, graphResult } = require('../src/workflows/orchestration/agent-langgraph.ts');
const p = {
    ingredientId: 'milk-demo', baseUnit: 'ml', physicalQuantity: '12000',
    reservedQuantity: '0', eligibleQuantity: '12000', availableQuantity: '12000',
    thresholdQuantity: '15000', belowThreshold: true,
    excludedQuantityByReason: { expired: '0', qualityHold: '0' },
    lotBreakdown: [{ id: 'lot-milk', quantityRemaining: '12000', qualityStatus: 'AVAILABLE',
        expirationDate: '2099-01-01T00:00:00.000Z', eligible: true }],
    rowVersion: 1, movementCursor: '1',
    sourceReadAt: '2026-11-21T05:00:00.000Z', dataQualityStatus: 'VERIFIED',
    warnings: ['BELOW_THRESHOLD'], requiresRevalidation: true
};
const s = {
    ingredientId: 'milk-demo', stocktakeId: 'count-milk',
    stocktakeStatus: 'PENDING_APPROVAL', stocktakeRevision: 2,
    rowVersion: 1, movementCursor: '1',
    officialBase: '12000', hypotheticalBase: '9000',
    observedVarianceBase: '-3000', targetBase: '15000', baseUnit: 'ml',
    entryRevisions: [{ batchId: 'lot-milk', revision: 1, observedCursor: '1' }],
    sourceDigest: 'a'.repeat(64)
};
const availability = { ingredientId: 'milk-demo', baseUnit: 'ml',
    quantity: 12000, reserved: 0, available: 12000, active: true, rowVersion: 1 };
const batches = { ingredientId: 'milk-demo', baseUnit: 'ml',
    batches: [{ id: 'lot-milk', quantityRemaining: 12000,
        expirationDate: '2099-01-01T00:00:00.000Z',
        receivedAt: '2026-11-20T00:00:00.000Z' }] };
const validOutcome = (tool, output) => ({
    ok: true, output, evidence: { tool, version: '1.0.0', actorId: 'admin-milk',
        mode: 'BACKEND', startedAt: new Date().toISOString(), durationMs: 1,
        attempts: 1, status: 'SUCCEEDED', validated: true, durable: false }
});
test('confirmed 12 L and hypothetical 9 L are separated under an authoritative HOLD', () => {
    const result = calculateHeldStocktakeScenario(p, s, availability, batches);
    assert.equal(result.confirmed.shortageBase, '3000');
    assert.equal(result.hypothetical.shortageBase, '6000');
    assert.equal(result.targetBasis, 'INGREDIENT_MIN_THRESHOLD_NOT_FORECAST');
    assert.equal(result.planningStatus, 'NOT_EXECUTED');
    assert.equal(result.businessExecution, 'HELD_POLICY');
    assert.equal(result.sourceVersion.movementCursor, '1');
});
test('never promote invalid status or stale registry versions to valid scenario', () => {
    for (const source of [{ ...s, stocktakeStatus: 'COMPLETED' },
        { ...s, observedVarianceBase: '-1000' }, { ...s, rowVersion: 2 }]) {
        assert.throws(() => calculateHeldStocktakeScenario(p, source, availability, batches));
    }
    assert.throws(() => calculateHeldStocktakeScenario(p, s, { ...availability, rowVersion: 2 }, batches));
    assert.throws(() => calculateHeldStocktakeScenario(p, s, availability,
        { ...batches, batches: [] }));
});
test('actual StateGraph executes only registered READ continuation and retains original HOLD', async () => {
    const checkpoints = [], selected = [], dispatched = [];
    const forbidden = () => { throw new Error('UNREACHABLE_WRITER_OR_PLANNER'); };
    const graph = compileAgentLangGraph({
        now: Date.now, authorize: async (_, permission) =>
            assert.ok(['agent.run','inventory.read'].includes(permission)),
        inventory: async () => [{ id: 'milk-demo', ingredientId: 'milk-demo',
            remaining: '12000', reserved: '0', version: '2' }],
        perceive: async () => [p],
        recommendations: async () => { throw new Error('STOCKTAKE_UNCERTAIN'); },
        stocktakeScenarioSource: async () => s,
        selectRead: async (_actor, name) => {
            selected.push(name);
            return { status: 'SELECTED', selectedTool: name, readOnly: true,
                requiresApproval: false, executeCalled: false, selectionReason: 'READ_ONLY' };
        },
        dispatchRead: async (_actor, name) => {
            dispatched.push(name);
            return validOutcome(name, name === 'getIngredientAvailability' ? availability : batches);
        },
        checkpoint: async event => checkpoints.push(event),
        plan: forbidden, resume: forbidden, execute: forbidden, inspect: forbidden, validate: forbidden
    });
    const request = { requestId: 'c8293130-bb7d-4c7d-b623-921c49202510',
        actorId: 'admin-milk', prompt: 'read-only milk shortage',
        budget: 2, mode: 'PLAN',
        readTools: ['getIngredientAvailability', 'getIngredientBatches'].map(name => ({
            name, input: { ingredientId: 'milk-demo' }, version: '1.0.0'
        })) };
    const result = graphResult(await graph.invoke({ graphId: 'graph-milk', request, status: 'RUNNING' }));
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.scenarioAnalysis?.confirmed.shortageBase, '3000');
    assert.equal(result.scenarioAnalysis?.hypothetical.shortageBase, '6000');
    assert.equal(result.trace.find(e => e.node === 'inventory_analysis').code, 'STOCKTAKE_UNCERTAIN');
    assert.equal(result.trace.filter(e => e.node === 'stocktake_scenario_tool_registry' &&
        e.status === 'BACKEND_READ_VALIDATED').length, 2);
    assert.ok(result.trace.some(e => e.node === 'audit' && e.status === 'CHECKPOINTED'));
    assert.ok(!result.trace.some(e => ['planner','backend_execution','human_approval'].includes(e.node)));
    assert.deepEqual(selected, ['getIngredientAvailability', 'getIngredientBatches']);
    assert.deepEqual(dispatched, selected);
    assert.ok(checkpoints.some(e => e.scenarioAnalysis?.sourceVersion.sourceDigest === 'a'.repeat(64)));
    assert.equal(result.execution, undefined);
    if (process.env.PART_IV_EVIDENCE_DIR) {
        const out = path.join(process.env.PART_IV_EVIDENCE_DIR, 'unit-stategraph-trace.json');
        fs.writeFileSync(out, JSON.stringify({
            evidenceClass: 'GRAPH_STATEGRAPH_WITH_TEST_DOUBLES_NOT_REAL_BACKEND_OR_POSTGRESQL',
            status: result.status, scenarioAnalysis: result.scenarioAnalysis,
            trace: result.trace, selected, dispatched, checkpoints,
            permissionBoundary: 'READ_ONLY_ANALYSIS_BUSINESS_HELD_POLICY'
        }, null, 2));
    }
});
