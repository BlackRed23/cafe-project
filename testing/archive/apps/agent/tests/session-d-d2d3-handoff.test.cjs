'use strict';
// D2/D3 adapters with TEST-OWNED in-memory persisted-reader doubles.
// These tests do not verify Graph, authenticated HTTP or PostgreSQL persistence.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const prior = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
    } }).outputText, file);
after(() => { if (prior) Module._extensions['.ts'] = prior;
    else delete Module._extensions['.ts']; });

const { hashAnomalyEvidence } = require('../src/workflows/evaluation/anomaly.service.ts');
const { replanInputSchema } = require('../src/workflows/planning/replanning.schema.ts');
const {
    handoffDurableObservationToAnomaly, handoffDurableAnomalyToReplanning
} = require('../src/workflows/evaluation/observation-anomaly-replanning.ts');

const now = new Date('2026-11-20T00:42:00.000Z');
const readAt = '2026-11-20T00:41:00.000Z';
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clone = value => structuredClone(value);
const scope = () => ({ graphId: 'graph-1', runId: 'run-1', actorId: 'actor-admin',
    invocationId: 'read-milk', toolName: 'getIngredientAvailability' });

function observation() {
    const s = scope();
    return {
        schemaVersion: '1.0.0', observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
        trustedResult: { ingredientId: 'milk', baseUnit: 'ml', quantity: 100,
            reserved: 10, available: 90, active: true, rowVersion: 2 },
        evidenceReferences: [], warnings: [], requiresFreshRead: false,
        requiresHumanReview: false, auditTraceId: 'obs-trace1',
        stateUpdateProposal: { action: 'PROPOSE_OBSERVATION', runId: s.runId,
            invocationId: s.invocationId, actorId: s.actorId, toolName: s.toolName,
            attemptNumber: 1, proposedStatus: 'OBSERVED', verifiedForBusiness: true }
    };
}
function obsData(d = observation()) {
    const s = scope();
    const o = { ...s, observationId: d.auditTraceId,
        observationAuditTraceId: d.auditTraceId,
        persistedObservationDigest: sha(d),
        terminalCheckpointId: 'terminal-commit-1', terminalAt: readAt,
        recordedAt: readAt, decision: d };
    const snapshot = { ...s, observationId: o.observationId,
        observationAuditTraceId: o.observationAuditTraceId,
        persistedObservationDigest: o.persistedObservationDigest,
        terminalCheckpointId: o.terminalCheckpointId, terminalAt: o.terminalAt,
        source: { kind: 'BACKEND_READ', sourceId: 'source-milk',
            sourceVersion: 'v2', readAt, rowVersion: 2, movementCursor: '10',
            traceRef: 'trace-source-1' },
        entity: { ingredientId: 'milk', baseUnit: 'ml' },
        stock: { physical: '100', eligible: '100', reserved: '10', available: '90' } };
    return { o, snapshot };
}
function obsPorts(data = obsData()) {
    const calls = { observation: 0, source: 0, authority: 0 };
    return {
        loadPersistedObservation: async () => { calls.observation++; return clone(data.o); },
        loadPersistedSource: async () => { calls.source++; return clone(data.snapshot); },
        anomalyAuthority: { verify: async input => {
            calls.authority++;
            return { actorId: input.actorId, runId: input.runId,
                observationId: input.observationId, sourceId: input.source.sourceId,
                sourceVersion: input.source.sourceVersion,
                evidenceHash: hashAnomalyEvidence(input), policyRef: 'policy-1',
                recordedAt: readAt, rowVersion: input.source.rowVersion,
                movementCursor: input.source.movementCursor, priorEventIds: [] };
        } },
        calls
    };
}

function planning() {
    return { contractVersion: 'PLN_PER_BACKEND_V1', status: 'REVIEW_CANDIDATE',
        readOnly: true, authorizedToPurchase: false, authorizedToApprove: false,
        requiresFreshReadAtIntegration: true, reasons: [], candidates: [{
            ingredientId: 'milk', baseUnit: 'ml', rowVersion: 2, movementCursor: '10',
            availableBase: '90', suggestedBase: '20', reviewOnly: true
        }] };
}
function replanSource() {
    return { ingredientId: 'milk', sourceId: 'source-milk', sourceVersion: 'v2',
        rowVersion: 2, movementCursor: '10', readAt, physicalBase: '100',
        eligibleBase: '100', reservedBase: '10', availableBase: '90',
        blockedBatchBase: '0', pendingStocktake: false, uncertainInbound: false,
        evidenceRef: 'trace-source-1' };
}
function repContext(anomaly) {
    const s = scope();
    return { contractVersion: 'REP_V1', runId: s.runId, graphId: s.graphId,
        actorId: s.actorId, eventId: 'event-1',
        plan: { planId: 'plan-1', version: 1, status: 'ACTIVE', steps: [
            { stepId: 'read-milk', ingredientId: 'milk', kind: 'READ', status: 'COMPLETED', dependsOn: [] },
            { stepId: 'review-milk', ingredientId: 'milk', kind: 'REVIEW', status: 'PENDING',
                dependsOn: ['read-milk'] }
        ] }, planning: planning(),
        act: { status: 'SUCCEEDED', attempts: 1, toolName: s.toolName, toolVersion: '1.0.0' },
        observation: { status: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
            observationId: anomaly.observationId,
            auditTraceId: anomaly.observationId, runId: s.runId, actorId: s.actorId,
            invocationId: s.invocationId, toolName: s.toolName,
            verifiedForBusiness: true, requiresFreshRead: false },
        anomaly, sources: [replanSource()], usedReplans: 0, maxReplans: 2,
        priorFingerprints: [] };
}
function repData(anomaly) {
    return {
        record: { ...scope(), observationId: anomaly.observationId,
            observationAuditTraceId: anomaly.observationId,
            checkpointId: 'checkpoint-anomaly-1', recordedAt: readAt,
            anomalyDigest: sha(anomaly), anomaly },
        context: repContext(anomaly), ledger: {}
    };
}
function repPorts(data) {
    const calls = { anomaly: 0, context: 0, ledger: 0, anomalyProof: 0, replanProof: 0 };
    return {
        loadPersistedAnomaly: async () => { calls.anomaly++; return clone(data.record); },
        loadPersistedReplanInput: async () => { calls.context++; return clone(data.context); },
        loadPersistedReplanLedger: async () => { calls.ledger++; return clone(data.ledger); },
        verifyPersistedAnomaly: async row => {
            calls.anomalyProof++;
            return { graphId: row.graphId, runId: row.runId, actorId: row.actorId,
                invocationId: row.invocationId, toolName: row.toolName,
                observationId: row.observationId,
                observationAuditTraceId: row.observationAuditTraceId,
                checkpointId: row.checkpointId, anomalyDigest: row.anomalyDigest,
                verifiedAt: readAt };
        },
        replanAuthority: { verify: async input => {
            calls.replanProof++;
            return { runId: input.runId, graphId: input.graphId,
                actorId: input.actorId, planId: input.plan.planId,
                eventId: input.eventId, observationTraceId: input.observation.auditTraceId,
                policyRef: 'policy-1', verifiedAt: readAt,
                sources: clone(input.sources) };
        } },
        calls
    };
}

async function normalAnomaly() {
    const ready = await handoffDurableObservationToAnomaly(scope(), obsPorts(), now);
    assert.equal(ready.status, 'READY');
    assert.equal(ready.analysis?.status, 'NORMAL');
    return ready.analysis;
}

test('D3 distinct persisted observationId and OBS auditTraceId remain correlated without aliasing', async () => {
    const verified = await normalAnomaly();
    const uniqueObservationId = 'obs-persisted-record-123';
    const traceId = verified.observationId;
    const anomaly = { ...verified, observationId: uniqueObservationId };
    const data = repData(anomaly);
    data.record.observationAuditTraceId = traceId;
    data.context.observation.observationId = uniqueObservationId;
    data.context.observation.auditTraceId = traceId;
    const result = await handoffDurableAnomalyToReplanning(scope(), repPorts(data), now);
    assert.equal(result.status, 'READY');
    assert.equal(result.reason, 'ACCEPTED');
    assert.equal(result.decision.status, 'KEEP_PLAN');
    assert.equal(result.decision.sourceAttested, true);
    // Each identity must come from its independent persisted record.
    const forged = clone(data);
    forged.context.observation.observationId = traceId;
    const blocked = await handoffDurableAnomalyToReplanning(scope(), repPorts(forged), now);
    assert.equal(blocked.status, 'HOLD');
    assert.equal(blocked.reason, 'DURABLE_RECORD_MISMATCH');
});

test('D2 committed OBS + separate Backend source + authority => verified read-only ANM', async () => {
    const p = obsPorts();
    const r = await handoffDurableObservationToAnomaly(scope(), p, now);
    assert.equal(r.status, 'READY');
    assert.equal(r.analysis.status, 'NORMAL');
    assert.equal(r.analysis.sourceVerified, true);
    assert.equal(r.analysis.readOnly, true);
    assert.equal(r.analysis.canPurchase, false);
    assert.deepEqual(p.calls, { observation: 1, source: 1, authority: 1 });
});

test('D2 absent persisted OBS/Backend or authority => HOLD without synthetic proof', async () => {
    const missing = await handoffDurableObservationToAnomaly(scope(), {
        loadPersistedObservation: async () => null,
        loadPersistedSource: async () => null,
        anomalyAuthority: { verify: async () => { throw Error('FORBIDDEN'); } }
    }, now);
    assert.equal(missing.status, 'HOLD');
    assert.equal(missing.reason, 'UNVERIFIED_SOURCE');
    const noAuthority = await handoffDurableObservationToAnomaly(scope(), {
        ...obsPorts(), anomalyAuthority: undefined
    }, now);
    assert.equal(noAuthority.status, 'HOLD');
    assert.equal(noAuthority.analysis, undefined);
});

test('D2 independent snapshot correlation/digest and freshness failures fail closed', async () => {
    const cases = [
        d => { d.o.actorId = 'other-actor'; },
        d => { d.o.persistedObservationDigest = 'b'.repeat(64); },
        d => { d.snapshot.terminalCheckpointId = 'other-terminal'; },
        d => { d.o.recordedAt = '2026-11-19T00:00:00.000Z'; }
    ];
    for (const alter of cases) {
        const data = obsData(); alter(data);
        const r = await handoffDurableObservationToAnomaly(scope(), obsPorts(data), now);
        assert.equal(r.status, 'HOLD');
        assert.equal(r.analysis, undefined);
    }
});

test('D2 authority fingerprint mismatch => failed attestation, not a trusted anomaly', async () => {
    const ports = obsPorts();
    ports.anomalyAuthority.verify = async input => ({ actorId: input.actorId,
        runId: input.runId, observationId: input.observationId,
        sourceId: input.source.sourceId, sourceVersion: input.source.sourceVersion,
        evidenceHash: 'a'.repeat(64), policyRef: 'policy-1',
        recordedAt: readAt, rowVersion: 2, movementCursor: '10' });
    const r = await handoffDurableObservationToAnomaly(scope(), ports, now);
    assert.equal(r.status, 'HOLD');
    assert.equal(r.analysis.sourceVerified, false);
    assert.equal(r.analysis.status, 'HOLD');
});

test('D3 persisted verified ANM -> REP KEEP_PLAN proposal; no business execution', async () => {
    const anomaly = await normalAnomaly();
    const ports = repPorts(repData(anomaly));
    const r = await handoffDurableAnomalyToReplanning(scope(), ports, now);
    assert.equal(r.status, 'READY');
    assert.equal(r.decision.status, 'KEEP_PLAN');
    assert.equal(r.decision.sourceAttested, true);
    assert.equal(r.decision.persistenceStatus, 'PROPOSAL_ONLY');
    assert.equal(r.decision.authorizedToExecute, false);
    assert.equal(r.decision.authorizedToPurchase, false);
    assert.equal(r.decision.authorizedToApprove, false);
    assert.deepEqual(ports.calls, { anomaly: 1, context: 1, ledger: 1,
        anomalyProof: 1, replanProof: 1 });
});

test('D3 a trusted ANM policy HOLD takes precedence over repeat planning', async () => {
    const anomaly = await normalAnomaly();
    anomaly.status = 'HOLD';
    const r = await handoffDurableAnomalyToReplanning(scope(), repPorts(repData(anomaly)), now);
    assert.equal(r.status, 'READY');
    assert.equal(r.decision.status, 'HOLD');
    assert.ok(r.decision.reasons.includes('ANOMALY_POLICY_HOLD'));
});

test('D3 ANM/OBS identity mismatch, lost checkpoint and tampering => HOLD', async () => {
    const anomaly = await normalAnomaly();
    for (const alter of [
        d => { d.record.observationId = 'obs-other'; },
        d => { d.record.observationAuditTraceId = 'obs-other'; },
        d => { d.record.anomalyDigest = '0'.repeat(64); },
        d => { d.context.anomaly.status = 'HOLD'; },
        d => { d.context.observation.invocationId = 'other-invocation'; }
    ]) {
        const data = repData(anomaly); alter(data);
        const r = await handoffDurableAnomalyToReplanning(scope(), repPorts(data), now);
        assert.equal(r.status, 'HOLD');
        assert.equal(r.decision, undefined);
    }
});

test('D3 missing/mismatched durable proof or source verifier => HOLD even on duplicate event', async () => {
    const anomaly = await normalAnomaly();
    const data = repData(anomaly);
    data.ledger['run-1:plan-1:event-1'] = {
        fingerprint: sha(replanInputSchema.parse(data.context)), planVersion: 1
    };
    const ports = repPorts(data);
    ports.replanAuthority.verify = async () => { throw Error('UNAUTHORIZED'); };
    const denied = await handoffDurableAnomalyToReplanning(scope(), ports, now);
    assert.equal(denied.status, 'HOLD');
    assert.equal(denied.reason, 'SOURCE_AUTHORITY_UNVERIFIED');
    ports.replanAuthority.verify = repPorts(data).replanAuthority.verify;
    ports.verifyPersistedAnomaly = async row => ({ ...row, verifiedAt: readAt });
    const forged = await handoffDurableAnomalyToReplanning(scope(), ports, now);
    assert.equal(forged.status, 'HOLD');
    assert.equal(forged.reason, 'SOURCE_AUTHORITY_UNVERIFIED');
});

test('D3 verified duplicate event is no-op, prior ledger preserved', async () => {
    const anomaly = await normalAnomaly();
    const data = repData(anomaly);
    data.ledger['run-1:plan-1:event-1'] = {
        fingerprint: sha(replanInputSchema.parse(data.context)), planVersion: 1
    };
    const p = repPorts(data);
    const r = await handoffDurableAnomalyToReplanning(scope(), p, now);
    assert.equal(r.status, 'READY');
    assert.equal(r.decision.status, 'KEEP_PLAN');
    assert.ok(r.decision.reasons.includes('DUPLICATE_EVENT_IGNORED'));
    assert.equal(r.decision.proposedPlanVersion, null);
    assert.deepEqual(r.proposedLedger, data.ledger);
    assert.equal(p.calls.anomalyProof, 1);
    assert.equal(p.calls.replanProof, 1);
});

test('D3 exhausted refresh/replan budget stays HOLD even with attested newer snapshot', async () => {
    const anomaly = await normalAnomaly();
    const data = repData(anomaly);
    Object.assign(data.context.sources[0], { sourceVersion: 'v3',
        rowVersion: 3, movementCursor: '11', physicalBase: '90',
        eligibleBase: '90', availableBase: '80' });
    data.context.usedReplans = 2;
    const r = await handoffDurableAnomalyToReplanning(scope(), repPorts(data), now);
    assert.equal(r.status, 'READY');
    assert.equal(r.decision.status, 'HOLD');
    assert.ok(r.decision.reasons.includes('REPLAN_BUDGET_EXHAUSTED'));
    assert.equal(r.decision.proposedPlanVersion, null);
});
