'use strict';
// REP Session E contract fixtures; none is a live JWT/Backend/Graph/PG E2E run.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, path) => mod._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true }
}).outputText, path);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });
const { evaluateReplanning } = require('../src/workflows/planning/replanning.service.ts');
const { replanInputSchema, replanResultSchema } = require('../src/workflows/planning/replanning.schema.ts');
const now = new Date('2026-11-20T00:42:00.000Z');
const evidence = [];
const fresh = '2026-11-20T00:41:00.000Z';
let scenarioIndex = 0;
const source = (ingredientId = 'milk') => ({ ingredientId, sourceId: 'source-' + ingredientId,
    sourceVersion: 'v2', rowVersion: 2, movementCursor: '10', readAt: fresh,
    physicalBase: '100', eligibleBase: '100', reservedBase: '10', availableBase: '90',
    pendingStocktake: false, uncertainInbound: false, blockedBatchBase: '0',
    evidenceRef: 'evidence-' + ingredientId });
function fixture() {
    const id = ++scenarioIndex;
    const runId = 'run-' + id;
    const graphId = 'graph-' + id;
    const eventId = 'event-' + id;
    return {
        contractVersion: 'REP_V1', runId, graphId,
        actorId: 'admin', eventId,
        plan: { planId: 'plan-1', version: 1, status: 'ACTIVE', steps: [
            { stepId: 'read-milk', ingredientId: 'milk', kind: 'READ', status: 'COMPLETED', dependsOn: [] },
            { stepId: 'review-milk', ingredientId: 'milk', kind: 'REVIEW', status: 'PENDING', dependsOn: ['read-milk'] }
        ] },
        planning: { contractVersion: 'PLN_PER_BACKEND_V1', status: 'REVIEW_CANDIDATE',
            readOnly: true, authorizedToApprove: false, authorizedToPurchase: false,
            requiresFreshReadAtIntegration: true, reasons: [],
            candidates: [{ ingredientId: 'milk', baseUnit: 'ml', rowVersion: 2,
                movementCursor: '10', availableBase: '90', suggestedBase: '20', reviewOnly: true }] },
        act: { status: 'SUCCEEDED', attempts: 1,
            toolName: 'getIngredientAvailability', toolVersion: '1.0.0' },
        observation: { status: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
            auditTraceId: 'obs-trace1', runId, actorId: 'admin',
            invocationId: 'read-milk', toolName: 'getIngredientAvailability',
            verifiedForBusiness: true, requiresFreshRead: false },
        anomaly: { contractVersion: 'ANM_OBSERVATION_V1', runId,
            observationId: 'obs-trace1', sourceVerified: true, evidenceLevel: 'SOURCE_ATTESTED',
            status: 'NORMAL', readOnly: true, canApprove: false, canPurchase: false,
            requiresFreshRead: false, requiresHumanReview: false, findings: [] },
        sources: [source()], usedReplans: 0, maxReplans: 2, priorFingerprints: []
    };
}
function trustedAuthority(input, overrides = {}) {
    // Controlled TEST FIXTURE. Production must independently read these fields
    // from authenticated persisted Agent/Backend state (not from input).
    const snapshot = structuredClone(input.sources);
    const proof = { runId: input.runId, graphId: input.graphId, actorId: input.actorId,
        planId: input.plan.planId, eventId: input.eventId,
        observationTraceId: input.observation.auditTraceId, policyRef: 'policy-1',
        verifiedAt: fresh, sources: snapshot, ...overrides };
    return { verify: async () => structuredClone(proof) };
}
const clone = x => structuredClone(x);
async function run(input, authority = trustedAuthority(input), ledger = {}) {
    assert.equal(replanInputSchema.safeParse(input).success, true);
    const actual = await evaluateReplanning(input, now, authority, ledger);
    assert.equal(replanResultSchema.safeParse(actual.decision).success, true);
    assert.equal(actual.decision.readOnly, true);
    assert.equal(actual.decision.authorizedToExecute, false);
    assert.equal(actual.decision.authorizedToApprove, false);
    assert.equal(actual.decision.authorizedToPurchase, false);
    assert.equal(actual.decision.requiresPolicyValidation, true);
    assert.equal(actual.decision.persistenceStatus, 'PROPOSAL_ONLY');
    return actual;
}
function record(id, input, result, extra = {}) {
    evidence.push({ caseId: id, runId: input.runId, graphId: input.graphId, actorId: input.actorId,
        eventId: input.eventId, planId: input.plan.planId, planVersion: input.plan.version,
        actualStatus: result.decision.status, reasons: result.decision.reasons,
        changedStepRefs: result.decision.changedStepRefs,
        proposedVersion: result.decision.proposedPlanVersion,
        auditTraceId: result.decision.auditTraceId, sourceAttested: result.decision.sourceAttested,
        environment: 'CONTRACT_FIXTURE_ONLY', graph: 'NOT_RUN', backend: 'NOT_RUN',
        checkpoint: 'NOT_RUN', businessWriteCount: 0, ...extra });
}
after(() => console.log('REP_CASE_EVIDENCE=' + JSON.stringify(evidence)));

test('REP-01 verified unchanged plan => KEEP_PLAN (same ID/version; no tool)', async () => {
    const f = fixture(), before = clone(f);
    const r = await run(f);
    assert.equal(r.decision.status, 'KEEP_PLAN');
    assert.equal(r.decision.priorPlanId, 'plan-1');
    assert.equal(r.decision.proposedPlanVersion, null);
    assert.deepEqual(f, before);
    record('REP-01', f, r);
});

test('REP-02 failed ACT, ANM policy HOLD takes precedence; no unsafe retry/write', async () => {
    const f = fixture();
    f.act = { ...f.act, status: 'HELD_POLICY', errorCode: 'TIMEOUT', attempts: 2 };
    f.observation = { ...f.observation, status: 'FAILED', dataQuality: 'UNTRUSTED',
        verifiedForBusiness: false, errorCode: 'TIMEOUT' };
    f.anomaly.status = 'HOLD';
    const r = await run(f);
    assert.equal(r.decision.status, 'HOLD');
    assert.equal(r.decision.nextPermittedAction, 'NONE');
    record('REP-02', f, r);
});

test('REP-03 stale OBS forces authorized fresh read; no automatic plan replacement', async () => {
    const f = fixture();
    f.observation = { ...f.observation, status: 'STALE', dataQuality: 'STALE',
        verifiedForBusiness: false, requiresFreshRead: true };
    f.anomaly.status = 'INSUFFICIENT_EVIDENCE';
    const r = await run(f);
    assert.equal(r.decision.status, 'REFRESH_REQUIRED');
    assert.equal(r.decision.nextPermittedAction, 'REQUEST_AUTHORIZED_READ');
    assert.deepEqual(r.decision.changedStepRefs, []);
    record('REP-03', f, r);
});

test('REP-04 pending stocktake never changes official inventory or approval', async () => {
    const f = fixture(); f.sources[0].pendingStocktake = true;
    const r = await run(f);
    assert.equal(r.decision.status, 'REVIEW_REQUIRED');
    assert.ok(r.decision.reasons.includes('STOCKTAKE_PENDING_APPROVAL'));
    record('REP-04', f, r);
});

test('REP-05 quality-hold stock excluded; no using expired/quarantined stock', async () => {
    const f = fixture();
    Object.assign(f.sources[0], { physicalBase: '130', eligibleBase: '100',
        blockedBatchBase: '30' });
    const r = await run(f);
    assert.equal(r.decision.status, 'REVIEW_REQUIRED');
    assert.ok(r.decision.reasons.includes('INELIGIBLE_BATCH_EXCLUDED'));
    record('REP-05', f, r);
});

test('REP-06 incomplete/unverified inbound never added to physical stock', async () => {
    const f = fixture(); f.sources[0].uncertainInbound = true;
    const r = await run(f);
    assert.equal(r.decision.status, 'REVIEW_REQUIRED');
    assert.ok(r.decision.reasons.includes('INBOUND_NOT_PHYSICAL'));
    assert.equal(r.decision.sourceFingerprints.length, 1);
    record('REP-06', f, r);
});

test('REP-07 contradictory ANM evidence fails closed and remains traceable', async () => {
    const f = fixture(); f.anomaly.status = 'HOLD';
    f.anomaly.findings = [{ code: 'SOURCE_BALANCE_CONFLICT', severity: 'CRITICAL',
        entityId: 'milk', eventId: 'a'.repeat(64), sourceVersion: 'v2',
        sourceConfidence: 'ATTESTED', policyRef: 'policy-1', traceRef: 'trace-1',
        observedEvidence: { scope: 'milk' }, recommendedRoute: 'HOLD',
        requiresFreshRead: true, requiresHumanReview: true,
        duplicate: false, newRecommendation: true, noWrite: true }];
    const r = await run(f);
    assert.equal(r.decision.status, 'HOLD');
    assert.ok(r.decision.reasons.includes('SOURCE_BALANCE_CONFLICT'));
    assert.ok(r.decision.evidenceRefs.includes('trace-1'));
    record('REP-07', f, r);
});

test('REP-08 bounded replan budget and repeated source fingerprint block loop', async () => {
    const f = fixture();
    Object.assign(f.sources[0], { rowVersion: 3, movementCursor: '11',
        sourceVersion: 'v3', availableBase: '80', physicalBase: '90',
        eligibleBase: '90' });
    f.usedReplans = 2;
    const r = await run(f);
    assert.equal(r.decision.status, 'HOLD');
    assert.ok(r.decision.reasons.includes('REPLAN_BUDGET_EXHAUSTED'));
    f.usedReplans = 0;
    const key = createHash('sha256').update(JSON.stringify([
        f.plan.planId, f.sources.map(s => [s.ingredientId, s.rowVersion,
            s.movementCursor, s.availableBase])
    ])).digest('hex');
    f.priorFingerprints = [key];
    const repeated = await run(f);
    assert.equal(repeated.decision.status, 'HOLD');
    assert.ok(repeated.decision.reasons.includes('REPLAN_LOOP_DETECTED'));
    record('REP-08', f, repeated, { budgetResult: r.decision.status });
});

test('REP-09 same event replay does not create a second plan revision', async () => {
    const f = fixture();
    const first = await run(f);
    const second = await run(f, trustedAuthority(f), first.ledger);
    assert.equal(second.decision.status, 'KEEP_PLAN');
    assert.ok(second.decision.reasons.includes('DUPLICATE_EVENT_IGNORED'));
    assert.equal(second.decision.proposedPlanVersion, null);
    assert.strictEqual(second.ledger, first.ledger);
    const changed = clone(f); changed.sources[0].rowVersion = 4;
    const conflict = await run(changed, trustedAuthority(changed), first.ledger);
    assert.equal(conflict.decision.status, 'HOLD');
    assert.ok(conflict.decision.reasons.includes('REPLAY_CONFLICT'));
    record('REP-09', f, second, { conflictStatus: conflict.decision.status });
});

test('REP-10 verified newer stock proposes only affected pending steps, not execution', async () => {
    const f = fixture();
    Object.assign(f.sources[0], { rowVersion: 3, movementCursor: '11',
        sourceVersion: 'v3', availableBase: '80', physicalBase: '90', eligibleBase: '90' });
    const r = await run(f);
    assert.equal(r.decision.status, 'REPLAN_PROPOSED');
    assert.deepEqual(r.decision.changedStepRefs, ['review-milk']);
    assert.equal(r.decision.priorPlanVersion, 1);
    assert.equal(r.decision.proposedPlanVersion, 2);
    assert.equal(r.decision.revisedPlanId, null);
    assert.equal(r.decision.usedReplans, 1);
    assert.equal(r.decision.nextPermittedAction, 'SUBMIT_PLAN_FOR_VALIDATION');
    assert.match(r.decision.auditTraceId, /^rep-[a-f0-9]{32}$/);
    record('REP-10', f, r);
});

test('REP SECURITY: no independent authority => HOLD even with caller verified claims', async () => {
    const f = fixture();
    const unverified = await evaluateReplanning(f, now);
    assert.equal(unverified.decision.status, 'HOLD');
    assert.equal(unverified.decision.sourceAttested, false);
    assert.deepEqual(unverified.decision.evidenceRefs, ['obs-trace1']);
    assert.ok(unverified.decision.reasons.includes('SOURCE_AUTHORITY_UNVERIFIED'));
});

test('REP SECURITY: wrong actor/graph/source evidence proof => HOLD', async () => {
    const f = fixture();
    for (const proof of [{ actorId: 'staff' }, { graphId: 'different-graph' },
        { sources: [{ ...f.sources[0], rowVersion: 900 }] },
        { policyRef: '' }, { verifiedAt: '2026-11-19T00:00:00.000Z' }]) {
        const r = await run(f, trustedAuthority(f, proof));
        assert.equal(r.decision.status, 'HOLD');
        assert.equal(r.decision.sourceAttested, false);
    }
});

test('REP SECURITY: cross-scope/cycle/unknown policy fields rejected', async () => {
    for (const change of [
        f => { f.observation.actorId = 'staff'; },
        f => { f.anomaly.observationId = 'other-observation'; },
        f => { f.plan.steps[0].dependsOn = ['review-milk']; },
        f => { f.plan.steps[1].ingredientId = 'other-ingredient'; },
        f => { f.act.toolName = 'createDraftPurchaseRequest'; },
        f => { f.autoApprove = true; }
    ]) {
        const f = fixture(); change(f);
        await assert.rejects(evaluateReplanning(f, now, trustedAuthority(f)), /REP_INPUT_REJECTED/);
    }
});

test('REP SAFETY: unchanged source version but changed quantity must HOLD', async () => {
    const f = fixture();
    Object.assign(f.sources[0], { availableBase: '80', physicalBase: '90', eligibleBase: '90' });
    const r = await run(f);
    assert.equal(r.decision.status, 'HOLD');
    assert.ok(r.decision.reasons.includes('SAME_VERSION_QUANTITY_CONFLICT'));
});

test('REP SAFETY: stale source and forged ANM NORMAL cannot allow replan', async () => {
    const f = fixture(); f.sources[0].readAt = '2026-11-19T20:00:00.000Z';
    const r = await run(f);
    assert.equal(r.decision.status, 'REFRESH_REQUIRED');
    const tampered = fixture(); tampered.observation.status = 'FAILED';
    tampered.observation.verifiedForBusiness = false;
    tampered.act.status = 'HELD_POLICY'; tampered.act.errorCode = 'TIMEOUT';
    const held = await run(tampered);
    assert.equal(held.decision.status, 'HOLD');
    assert.ok(held.decision.reasons.includes('ANOMALY_OBS_INCONSISTENT'));
});

test('REP SAFETY: repeated missing read consumes a bounded cycle, no unbounded refresh', async () => {
    const f = fixture();
    f.observation = { ...f.observation, status: 'INSUFFICIENT_DATA',
        dataQuality: 'INSUFFICIENT', verifiedForBusiness: false, requiresFreshRead: true };
    f.anomaly.status = 'INSUFFICIENT_EVIDENCE';
    const first = await run(f);
    assert.equal(first.decision.status, 'REFRESH_REQUIRED');
    assert.equal(first.decision.usedReplans, 1);
    f.usedReplans = 2;
    const bounded = await run(f);
    assert.equal(bounded.decision.status, 'HOLD');
    assert.equal(bounded.decision.usedReplans, 2);
    assert.ok(bounded.decision.reasons.includes('REPLAN_BUDGET_EXHAUSTED'));
});

test('REP SECURITY: malformed PLN recommendation cannot silently become KEEP_PLAN', async () => {
    const f = fixture();
    f.planning.status = 'NO_SHORTAGE';
    const result = await run(f);
    assert.equal(result.decision.status, 'HOLD');
    assert.ok(result.decision.reasons.includes('PLANNING_RESULT_INCONSISTENT'));
});

test('REP-03/10 multi-ingredient drift changes only the affected pending plan step', async () => {
    const f = fixture();
    f.sources.push(source('tea'));
    f.planning.candidates.push({ ingredientId: 'tea', baseUnit: 'ml', rowVersion: 2,
        movementCursor: '10', availableBase: '90', suggestedBase: '0', reviewOnly: true });
    f.plan.steps.push({ stepId: 'read-tea', ingredientId: 'tea', kind: 'READ',
        status: 'COMPLETED', dependsOn: [] },
    { stepId: 'review-tea', ingredientId: 'tea', kind: 'REVIEW',
        status: 'PENDING', dependsOn: ['read-tea'] });
    Object.assign(f.sources[0], { rowVersion: 3, movementCursor: '11', sourceVersion: 'v3',
        physicalBase: '90', eligibleBase: '90', availableBase: '80' });
    const r = await run(f);
    assert.equal(r.decision.status, 'REPLAN_PROPOSED');
    assert.deepEqual(r.decision.changedStepRefs, ['review-milk']);
    assert.equal(r.decision.sourceFingerprints.length, 2);
});

test('REP-03 source rowVersion rollback or cursor regression cannot be promoted', async () => {
    const f = fixture();
    f.sources[0].rowVersion = 1;
    const rollback = await run(f);
    assert.equal(rollback.decision.status, 'HOLD');
    assert.ok(rollback.decision.reasons.includes('SOURCE_ROLLBACK'));
    f.sources[0].rowVersion = 2;
    f.sources[0].movementCursor = '9';
    const moved = await run(f);
    assert.equal(moved.decision.status, 'HOLD');
    assert.ok(moved.decision.reasons.includes('SOURCE_ROLLBACK'));
});
