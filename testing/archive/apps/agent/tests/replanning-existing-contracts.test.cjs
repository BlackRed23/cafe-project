'use strict';
// Real PLN + ACT leaf/UnifiedToolRegistry + OBS + ANM + REP implementations
// with deterministic/test-owned source handlers and authority. NOT Graph/DB E2E.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true }
}).outputText, f);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });
const { evaluatePlanning } = require('../src/workflows/planning/planning.service.ts');
const { analyzeInventoryPerception } = require('../src/workflows/perception/inventory-perception.ts');
const { createToolRegistry } = require('../src/tools/registry/tool-registry.ts');
const { executeAndObserveActRead } = require('../src/workflows/evaluation/act-observation-handoff.ts');
const { evaluateAnomalies, hashAnomalyEvidence } = require('../src/workflows/evaluation/anomaly.service.ts');
const { evaluateReplanning } = require('../src/workflows/planning/replanning.service.ts');

test('REP integrated compatibility: actual PLN + ACT -> OBS + ANM output accepted as KEEP_PLAN proposal', async () => {
    const now = new Date();
    const readAt = new Date(now.getTime() - 60000);
    const dec = value => ({ toString: () => String(value) });
    const ingredient = { id: 'milk', baseUnit: 'ml', quantity: dec('1000'), reserved: dec('100'),
        minThreshold: dec('950'), rowVersion: 5, movementCursor: 31n,
        batches: [{ id: 'lot-1', quantityRemaining: dec('1000'),
            qualityStatus: 'AVAILABLE', expirationDate: new Date('2099-01-01T00:00:00.000Z') }] };
    const per = analyzeInventoryPerception(ingredient,
        { id: 'milk', ingredientId: 'milk', remaining: '1000', reserved: '100', version: '6' }, readAt);
    const risk = { ingredientId: 'milk', asOf: readAt.toISOString(), rowVersion: 5,
        movementCursor: '31', availableBase: per.availableQuantity,
        projectedDaysRemaining: 5, forecastConfidence: 'HIGH', demandWindowDays: 30,
        observedConsumptionMovements: 12, incomingPurchaseOrders: [],
        outstandingPurchaseRequests: [], outstandingPurchaseRequestsTruncated: false,
        pendingStocktakes: 0 };
    const planning = evaluatePlanning({ contractVersion: 'PLN_PER_BACKEND_V1',
        source: 'PER_LIVE_VERIFIED', perAcceptance: 'E2E_VERIFIED', mode: 'READ_ONLY',
        perception: [per], backendRisk: { codes: [], observations: [risk] },
        recommendations: [{ ingredientId: 'milk', baseUnit: 'ml',
            available: per.availableQuantity, minStock: per.thresholdQuantity,
            targetStock: per.thresholdQuantity, recommendedBaseQuantity: '50',
            sourceVersion: '6' }] }, now);
    assert.equal(planning.status, 'REVIEW_CANDIDATE');
    let registryReads = 0;
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (actor !== 'admin' || permission !== 'inventory.read') throw Error('FORBIDDEN');
        },
        availability: async ingredientId => { registryReads++; return {
            ingredientId, baseUnit: 'ml', quantity: 1000,
            reserved: 100, available: 900, active: true, rowVersion: 5 }; }
    }, 'BACKEND');
    const actStep = { runId: 'run-rep-actual', stepId: 'read-milk', actorId: 'admin',
        tool: 'getIngredientAvailability', input: { ingredientId: 'milk' }, version: '1.0.0' };
    const terminalEvents = [];
    const handoff = await executeAndObserveActRead(actStep, {
        registry, authorize: async (actor, permission) => {
            if (actor !== 'admin' || !['agent.run', 'inventory.read'].includes(permission))
                throw Error('FORBIDDEN');
        },
        checkpoint: async event => { terminalEvents.push(event); }
    }, { runId: actStep.runId, stepId: actStep.stepId,
        actorId: actStep.actorId, toolName: actStep.tool, expectedRowVersion: 5 });
    assert.equal(registryReads, 1);
    assert.equal(handoff.observation.observationStatus, 'SUCCESS');
    assert.deepEqual(terminalEvents.map(e => e.status), ['STARTED', 'SUCCEEDED']);
    const obs = handoff.observation;
    const anomalyInput = {
        contractVersion: 'ANM_OBSERVATION_V1', runId: actStep.runId,
        actorId: 'admin', observationId: obs.auditTraceId,
        observation: { observationStatus: obs.observationStatus, dataQuality: obs.dataQuality,
            auditTraceId: obs.auditTraceId,
            verifiedForBusiness: obs.stateUpdateProposal.verifiedForBusiness },
        source: { kind: 'OBS_RESULT', sourceId: 'source-milk', sourceVersion: '5',
            readAt: readAt.toISOString(), rowVersion: 5, movementCursor: '31',
            traceRef: obs.auditTraceId },
        entity: { ingredientId: 'milk', baseUnit: 'ml' },
        stock: { physical: '1000', eligible: '1000', reserved: '100', available: '900' }
    };
    const anomaly = await evaluateAnomalies(anomalyInput, { verify: async input => ({
        actorId: input.actorId, runId: input.runId, observationId: input.observationId,
        sourceId: input.source.sourceId, sourceVersion: input.source.sourceVersion,
        evidenceHash: hashAnomalyEvidence(input), policyRef: 'policy-test',
        recordedAt: now.toISOString(), rowVersion: 5, movementCursor: '31', priorEventIds: []
    }) }, now);
    assert.equal(anomaly.status, 'NORMAL');
    assert.equal(anomaly.evidenceLevel, 'SOURCE_ATTESTED');
    const snapshot = { ingredientId: 'milk', sourceId: 'source-milk',
        sourceVersion: '5', rowVersion: 5, movementCursor: '31', readAt: readAt.toISOString(),
        availableBase: '900', eligibleBase: '1000', physicalBase: '1000',
        reservedBase: '100', pendingStocktake: false, uncertainInbound: false,
        blockedBatchBase: '0', evidenceRef: 'evidence-test' };
    const input = { contractVersion: 'REP_V1', runId: actStep.runId, graphId: 'graph-test',
        actorId: 'admin', eventId: 'event-test',
        plan: { planId: 'plan-test', version: 1, status: 'ACTIVE', steps: [
            { stepId: 'read-milk', ingredientId: 'milk', kind: 'READ',
                status: 'COMPLETED', dependsOn: [] },
            { stepId: 'review-milk', ingredientId: 'milk', kind: 'REVIEW',
                status: 'PENDING', dependsOn: ['read-milk'] }
        ] }, planning,
        act: { status: handoff.actResult.status, attempts: handoff.actResult.attempts,
            toolName: actStep.tool, toolVersion: actStep.version },
        observation: { status: obs.observationStatus, dataQuality: obs.dataQuality,
            auditTraceId: obs.auditTraceId, runId: actStep.runId,
            actorId: 'admin', invocationId: 'read-milk', toolName: actStep.tool,
            verifiedForBusiness: obs.stateUpdateProposal.verifiedForBusiness,
            requiresFreshRead: obs.requiresFreshRead },
        anomaly, sources: [snapshot], usedReplans: 0, maxReplans: 2, priorFingerprints: [] };
    const result = await evaluateReplanning(input, now, { verify: async () => ({
        runId: input.runId, graphId: input.graphId, actorId: input.actorId,
        planId: input.plan.planId, eventId: input.eventId,
        observationTraceId: obs.auditTraceId, policyRef: 'policy-test',
        verifiedAt: now.toISOString(), sources: [structuredClone(snapshot)]
    }) });
    assert.equal(result.decision.status, 'KEEP_PLAN');
    assert.equal(result.decision.authorizedToExecute, false);
    assert.equal(result.decision.persistenceStatus, 'PROPOSAL_ONLY');
    console.log('REP_COMPAT_EVIDENCE=' + JSON.stringify({ runId: actStep.runId,
        planningStatus: planning.status, actStatus: handoff.actResult.status,
        obsStatus: obs.observationStatus, anomalyStatus: anomaly.status,
        repStatus: result.decision.status, registryReads,
        checkpointEvents: terminalEvents.map(e => e.status),
        actualGraphInvoked: false, actualBackendInvoked: false, postgresWritten: false }));
});
