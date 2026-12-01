'use strict';
/**
 * Session D: ONE existing StateGraph with opt-in D2/D3 persisted adapters.
 * All authority facts in this file are TEST FIXTURES. No PostgreSQL, HTTP
 * or production source attestation is claimed by these tests.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
    } }).outputText, file);
let AgentWorkflow, MockAgentRepository, createToolRegistry, hashAnomalyEvidence;
try {
    ({ AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
    ({ hashAnomalyEvidence } = require('../src/workflows/evaluation/anomaly.service.ts'));
} finally {
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
}

const original = {
    act: process.env.AGENT_ACT_READ_EXECUTION,
    d: process.env.AGENT_SESSION_D_INTEGRATION
};
process.env.AGENT_ACT_READ_EXECUTION = 'YES';
process.env.AGENT_SESSION_D_INTEGRATION = 'YES';
process.on('exit', () => {
    for (const [prop, key] of [['act', 'AGENT_ACT_READ_EXECUTION'],
        ['d', 'AGENT_SESSION_D_INTEGRATION']]) {
        if (original[prop] === undefined) delete process.env[key];
        else process.env[key] = original[prop];
    }
});
const readTools = [
    { name: 'getIngredientAvailability', input: { ingredientId: 'milk' }, version: '1.0.0' },
    { name: 'getIngredientBatches', input: { ingredientId: 'milk' }, version: '1.0.0' }
];
const availability = () => ({ ingredientId: 'milk', baseUnit: 'ml',
    quantity: 10, reserved: 0, available: 10, active: true, rowVersion: 1 });
const batches = () => ({ ingredientId: 'milk', baseUnit: 'ml', batches: [
    { id: 'lot-1', quantityRemaining: 10, expirationDate: '2099-01-01T00:00:00.000Z',
        receivedAt: '2026-11-19T00:00:00.000Z' }
] });

async function fixture({ source, changeOutput } = {}) {
    const store = new MockAgentRepository();
    await store.atomic(s => { s.permissions.admin = ['agent.run', 'inventory.read']; });
    let calls = 0, businessWrites = 0;
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (actor !== 'admin' || permission !== 'inventory.read') throw Error('FORBIDDEN');
        },
        availability: async () => {
            calls++;
            return changeOutput ? changeOutput(availability()) : availability();
        },
        batches: async () => { calls++; return batches(); }
    }, 'BACKEND');
    const business = {
        toolRegistry: registry,
        authorize: async (actor, permission) => {
            if (actor !== 'admin' || !['agent.run', 'inventory.read'].includes(permission)) {
                throw Error('FORBIDDEN');
            }
        },
        inventory: async () => [{ id: 'milk', ingredientId: 'milk',
            remaining: '10', reserved: '0', version: '2' }],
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
    ] }, ['inventory.read', 'inventory.recommend'], () => new Date(), true, source?.(store));
    return { store, agent, get calls() { return calls; },
        get businessWrites() { return businessWrites; },
        request: { requestId: randomUUID(), actorId: 'admin',
            prompt: 'Session D test-owned READ-only graph', mode: 'PLAN',
            budget: 2, readTools: structuredClone(readTools) } };
}
/** Real source provider in production must query Backend independently.
 * Here fixed values and MockAgentRepository are deliberately fixture authority. */
function testOnlySource(store) {
    // Fixture's source snapshot must precede the Graph verification clock:
    // using a freshly generated future timestamp would correctly be STALE.
    const sourceReadAt = new Date(Date.now() - 1000).toISOString();
    const stamp = () => sourceReadAt;
    const run = scope => store.snapshot().graphRuns[scope.graphId];
    const observation = scope => run(scope)?.sessionDObservations?.['0:' + scope.invocationId];
    const anomaly = scope => run(scope)?.sessionDAnomalies?.['0:' + scope.invocationId];
    const facts = scope => {
        const obs = observation(scope);
        assert.ok(obs, 'D1 must persist the exact verified OBS decision first');
        return {
            ...scope, observationId: obs.observationId,
            observationAuditTraceId: obs.observationAuditTraceId,
            persistedObservationDigest: obs.persistedObservationDigest,
            terminalCheckpointId: obs.terminalCheckpointId,
            terminalAt: obs.terminalAt,
            source: { kind: 'BACKEND_READ', sourceId: 'source-milk',
                sourceVersion: 'v1', readAt: stamp(), rowVersion: 1,
                movementCursor: '0', traceRef: 'trace-source-1' },
            entity: { ingredientId: 'milk', baseUnit: 'ml' },
            stock: { physical: '10', eligible: '10', reserved: '0', available: '10' },
            ...(scope.toolName === 'getIngredientBatches' ? {
                batches: [{ id: 'lot-1', physical: '10', qualityStatus: 'AVAILABLE',
                    expirationDate: '2099-01-01T00:00:00.000Z',
                    eligibleForSale: true }]
            } : {})
        };
    };
    return {
        loadPersistedSource: async scope => facts(scope),
        anomalyAuthority: { verify: async input => ({
            actorId: input.actorId, runId: input.runId, observationId: input.observationId,
            sourceId: input.source.sourceId, sourceVersion: input.source.sourceVersion,
            evidenceHash: hashAnomalyEvidence(input), policyRef: 'policy-fixture',
            recordedAt: stamp(), rowVersion: 1, movementCursor: '0',
            priorEventIds: []
        }) },
        loadPersistedReplanInput: async scope => {
            const a = anomaly(scope)?.anomaly;
            const o = observation(scope);
            assert.ok(a && o, 'D2 must persist a separately verified ANM receipt');
            return {
                contractVersion: 'REP_V1', graphId: scope.graphId, runId: scope.runId,
                actorId: scope.actorId, eventId: 'event-' + scope.invocationId,
                plan: { planId: 'plan-verified', version: 1, status: 'ACTIVE',
                    steps: [
                        { stepId: 'read-milk', ingredientId: 'milk',
                            kind: 'READ', status: 'COMPLETED', dependsOn: [] },
                        { stepId: 'review-milk', ingredientId: 'milk',
                            kind: 'REVIEW', status: 'PENDING', dependsOn: ['read-milk'] }
                    ] },
                planning: { contractVersion: 'PLN_PER_BACKEND_V1',
                    status: 'REVIEW_CANDIDATE', readOnly: true,
                    authorizedToPurchase: false, authorizedToApprove: false,
                    requiresFreshReadAtIntegration: true, reasons: [],
                    candidates: [{ ingredientId: 'milk', baseUnit: 'ml',
                        rowVersion: 1, movementCursor: '0', availableBase: '10',
                        suggestedBase: '5', reviewOnly: true }] },
                act: { status: 'SUCCEEDED', attempts: 1,
                    toolName: scope.toolName, toolVersion: '1.0.0' },
                observation: { status: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
                    observationId: o.observationId,
                    auditTraceId: o.observationAuditTraceId, runId: scope.runId,
                    actorId: scope.actorId, invocationId: scope.invocationId,
                    toolName: scope.toolName, verifiedForBusiness: true,
                    requiresFreshRead: false },
                anomaly: a,
                sources: [{ ingredientId: 'milk', sourceId: 'source-milk',
                    sourceVersion: 'v1', rowVersion: 1, movementCursor: '0',
                    readAt: stamp(), physicalBase: '10', eligibleBase: '10',
                    reservedBase: '0', availableBase: '10',
                    blockedBatchBase: '0', pendingStocktake: false,
                    uncertainInbound: false, evidenceRef: 'trace-source-1' }],
                usedReplans: run(scope)?.sessionDUsedReplans ?? 0,
                maxReplans: 2, priorFingerprints: []
            };
        },
        replanAuthority: { verify: async input => ({
            runId: input.runId, graphId: input.graphId, actorId: input.actorId,
            planId: input.plan.planId, eventId: input.eventId,
            observationTraceId: input.observation.auditTraceId,
            policyRef: 'policy-fixture', verifiedAt: stamp(),
            sources: structuredClone(input.sources)
        }) }
    };
}

test('D-INT-01 opt-in graph HOLDs safely if no independently attested Backend source exists', async () => {
    const f = await fixture();
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.calls, 2);
    assert.equal(f.businessWrites, 0);
    assert.ok(result.trace.some(e => e.node === 'anomaly_classification' &&
        e.status === 'ANM_SOURCE_HELD'));
    assert.equal(result.trace.some(e => e.node === 'backend_execution'), false);
    const saved = f.store.snapshot().graphRuns[result.graphId];
    assert.equal(Object.keys(saved.sessionDObservations).length, 2);
    assert.equal(saved.sessionDAnomalies, undefined);
    assert.deepEqual(saved.trace, result.trace);
});

test('D-INT-02 ACT→OBS→ANM→REP→policy: fixture-only authenticated graph path', async () => {
    const f = await fixture({ source: testOnlySource });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'SUCCEEDED', JSON.stringify({
        trace: result.trace.slice(-12), anomalies: result.anomalies,
        replanning: result.replanning
    }));
    assert.equal(f.calls, 2);
    assert.equal(f.businessWrites, 0);
    assert.equal(result.observations.length, 2);
    assert.equal(result.anomalies.length, 2);
    assert.ok(result.anomalies.every(a => a.status === 'NORMAL' && a.sourceVerified));
    assert.equal(result.replanning.length, 2);
    assert.ok(result.replanning.every(r => r.status === 'KEEP_PLAN' && r.sourceAttested));
    assert.ok(result.trace.some(e => e.node === 'policy_revalidation' &&
        e.status === 'EXISTING_POLICY_REVALIDATED'));
    const saved = f.store.snapshot().graphRuns[result.graphId];
    assert.equal(Object.keys(saved.sessionDAnomalies).length, 2);
    assert.equal(Object.keys(saved.sessionDReplans).length, 2);
    assert.equal(Object.keys(saved.sessionDReplanLedger).length, 2);
    assert.equal(saved.sessionDUsedReplans, 0);
    assert.deepEqual(saved.trace, result.trace);
    const replay = await f.agent.runLangGraph(f.request);
    assert.equal(replay.status, 'SUCCEEDED');
    assert.equal(f.calls, 2);
    assert.deepEqual(f.store.snapshot().graphRuns[result.graphId].trace, saved.trace);
});

test('D-INT-03 ANM independent source contradiction HOLDs before REP', async () => {
    const f = await fixture({ source: store => {
        const p = testOnlySource(store);
        return { ...p, loadPersistedSource: async scope => {
            const x = await p.loadPersistedSource(scope);
            return { ...x, stock: { ...x.stock, physical: '100' } };
        } };
    } });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.replanning, undefined);
    assert.equal(result.trace.some(e => e.node === 'backend_execution'), false);
    assert.equal(f.businessWrites, 0);
});

test('D-INT-04 invalid ACT READ stops before ANM/REP or writes', async () => {
    const f = await fixture({ source: testOnlySource, changeOutput: x => ({
        ...x, quantity: 'unsafe', confidential: 'SHOULD_NOT_PERSIST' }) });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(f.calls, 1);
    assert.equal(result.anomalies, undefined);
    assert.equal(result.replanning, undefined);
    assert.equal(f.businessWrites, 0);
    assert.equal(JSON.stringify(f.store.snapshot()).includes('SHOULD_NOT_PERSIST'), false);
});

test('D-INT-05 attested ANM quality HOLD flows to REP but cannot continue execution', async () => {
    const f = await fixture({ source: store => {
        const p = testOnlySource(store);
        return { ...p, loadPersistedSource: async scope => {
            const x = await p.loadPersistedSource(scope);
            if (scope.toolName === 'getIngredientBatches') {
                x.batches[0].qualityStatus = 'QUARANTINED';
                x.batches[0].eligibleForSale = false;
            }
            return x;
        } };
    } });
    const result = await f.agent.runLangGraph(f.request);
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.anomalies.length, 2);
    assert.equal(result.anomalies[1].sourceVerified, true);
    assert.equal(result.anomalies[1].status, 'HOLD');
    assert.ok(result.anomalies[1].findingCodes.includes('QUARANTINED_BATCH'));
    assert.equal(result.replanning.length, 2);
    assert.equal(result.replanning[1].status, 'HOLD');
    assert.ok(result.trace.some(e => e.node === 'replanning_decision' &&
        e.status === 'REP_POLICY_HELD'));
    assert.equal(result.trace.some(e => e.node === 'backend_execution'), false);
    assert.equal(f.businessWrites, 0);
});
