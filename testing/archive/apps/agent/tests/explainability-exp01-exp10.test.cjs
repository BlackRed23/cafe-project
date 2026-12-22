'use strict';
// Session H: controlled TEST_FIXTURE only. NO Backend / Graph / PostgreSQL E2E.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
            esModuleInterop: true }
    }).outputText, filename);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });

const { explainDecision } = require('../src/workflows/evaluation/explainability.service.ts');
const { explanationSnapshotSchema, explanationResultSchema } =
    require('../src/workflows/evaluation/explainability.schema.ts');
const clone = v => structuredClone(v);
const NOW = '2026-11-20T12:20:00.000Z';
const request = topic => ({
    contractVersion: 'EXP_V1', runId: 'run-h', graphId: 'graph-h',
    actorId: 'admin-h', decisionId: 'decision-h', topic, locale: 'vi'
});
const scope = () => ({ runId: 'run-h', graphId: 'graph-h', actorId: 'admin-h',
    role: 'ADMIN', canReadDecision: true, now: NOW, maxAgeMs: 300_000 });
const event = (phase, i) => ({
    eventId: phase === 'PER' ? 'ev-per-inv' : 'ev-' + phase.toLowerCase(),
    phase, runId: 'run-h', graphId: 'graph-h', actorId: 'admin-h',
    occurredAt: `2026-11-20T12:${String(10 + i).padStart(2, '0')}:00.000Z`,
    status: 'VERIFIED', auditRef: 'audit-' + phase.toLowerCase(),
    checkpointRef: 'ck-' + phase.toLowerCase(),
    ...(phase === 'PER' ? { sourceId: 'source-inv', sourceVersion: 'v7' } : {})
});
const phases = ['PER', 'PLN', 'TOOL', 'ACT', 'OBS', 'ANM', 'REP', 'PUR', 'SEC'];
function fixture() {
    return {
        contractVersion: 'EXP_V1', provenance: 'TEST_FIXTURE',
        runId: 'run-h', graphId: 'graph-h', actorId: 'admin-h', decisionId: 'decision-h',
        checkpointRef: 'ck-final', auditRef: 'audit-final', policyRef: 'policy-verified',
        expectedSourceVersion: 'v7', expectedRowVersion: 7, expectedMovementCursor: '12',
        evidence: phases.map(event),
        inventory: {
            ingredientId: 'milk-h', sourceId: 'source-inv', sourceVersion: 'v7',
            rowVersion: 7, movementCursor: '12', readAt: '2026-11-20T12:19:00.000Z',
            evidenceRef: 'ev-per-inv', unit: 'ml', physical: '100', eligible: '80',
            reserved: '10', available: '70', excludedExpired: '15', excludedQuality: '5'
        },
        selection: {
            version: 'TOOL_SELECTION_V1', status: 'SELECTED',
            selectedTool: 'getIngredientAvailability', selectionReason: 'OBJECTIVE_MATCH',
            requiredInputs: [], dependencyIds: [], validationStatus: 'VALID',
            deniedReason: null, missingInformation: [], alternativeEligibleTools: [],
            requiresAdditionalData: false, requiresApproval: false,
            decisionTraceId: 'a'.repeat(32), readOnly: true, executeCalled: false,
            evidenceLevel: 'CONTRACT_SELECTION'
        },
        plan: { planId: 'plan-h', version: 2, status: 'ACTIVE', steps: [
            { stepId: 'read-h', ingredientId: 'milk-h', kind: 'READ', status: 'PENDING', dependsOn: [] },
            { stepId: 'review-h', ingredientId: 'milk-h', kind: 'REVIEW', status: 'PENDING', dependsOn: ['read-h'] }
        ] },
        act: { status: 'SUCCEEDED', attempts: 1, stepId: 'read-h',
            toolName: 'getIngredientAvailability', toolVersion: '1.0.0',
            checkpointRef: 'ck-act' },
        observation: { observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
            verifiedForBusiness: true, auditTraceId: 'obs-trace-h', invocationId: 'read-h' },
        anomaly: { contractVersion: 'ANM_OBSERVATION_V1', runId: 'run-h',
            observationId: 'obs-trace-h', sourceVerified: true,
            evidenceLevel: 'SOURCE_ATTESTED', status: 'WARNING', readOnly: true,
            canApprove: false, canPurchase: false, requiresFreshRead: false,
            requiresHumanReview: false, findings: [{
                code: 'EXPIRED_BATCH', severity: 'WARNING', entityId: 'milk-h',
                eventId: 'b'.repeat(64), sourceVersion: 'v7', sourceConfidence: 'ATTESTED',
                policyRef: 'policy-verified', traceRef: 'obs-trace-h',
                observedEvidence: { expiredBase: '15' }, recommendedRoute: 'REVIEW',
                requiresFreshRead: false, requiresHumanReview: true,
                duplicate: false, newRecommendation: true, noWrite: true
            }] },
        replan: { contractVersion: 'REP_V1', runId: 'run-h', graphId: 'graph-h',
            actorId: 'admin-h', eventId: 'rep-event-h', status: 'REVIEW_REQUIRED',
            priorPlanId: 'plan-h', priorPlanVersion: 2, revisedPlanId: null,
            proposedPlanVersion: null, changedStepRefs: [], reasons: ['QUALITY_HOLD'],
            evidenceRefs: ['ev-anm'], sourceFingerprints: ['c'.repeat(64)],
            eventFingerprint: 'd'.repeat(64), readOnly: true,
            authorizedToExecute: false, authorizedToPurchase: false,
            authorizedToApprove: false, requiresPolicyValidation: true,
            nextPermittedAction: 'REQUEST_HUMAN_REVIEW', usedReplans: 1, maxReplans: 2,
            auditTraceId: 'audit-rep', sourceAttested: true,
            persistenceStatus: 'PROPOSAL_ONLY' },
        purchasing: { contractVersion: 'PUR_INGREDIENT_V1', runId: 'run-h',
            actorId: 'admin-h', ingredientId: 'milk-h', status: 'RECOMMEND_PURCHASE',
            reasons: ['SHORTAGE'], evidenceRefs: ['ev-per-inv'], auditTraceId: 'audit-pur',
            sourceAttested: true, rowVersion: 7, movementCursor: '12', baseUnit: 'ml',
            physicalBase: '100', eligibleBase: '80', reservedBase: '10',
            availableBase: '70', excludedExpiredBase: '15', excludedQualityBase: '5',
            requiredBase: '120', shortageBase: '50', recommendedBase: '60',
            purchasePacks: 3, supplierId: 'supplier-h', purchaseUnit: 'pack',
            incomingOutstandingBase: '0', receivedObservedBase: '0',
            policyRef: 'policy-verified', draftPreview: null,
            requestFingerprint: 'e'.repeat(64),
            nextPermittedAction: 'REQUEST_HUMAN_REVIEW', readOnly: true,
            authorizedToPurchase: false, authorizedToApprove: false,
            authorizedToPay: false, requiresFreshReadBeforeWrite: true,
            persistenceStatus: 'DECISION_ONLY' },
        security: { status: 'PENDING_APPROVAL', reason: 'PENDING_APPROVAL',
            policyRef: 'policy-verified', canExecute: false, canApprove: false }
    };
}
function authority(snapshot) {
    // This is an explicitly untrusted test adapter. Production MUST independently
    // load actual actor-scoped persisted data, not echo caller-supplied objects.
    let called = 0;
    return { get calls() { return called; }, load: async () => { called++; return clone(snapshot); } };
}
async function evaluate(topic, snap = fixture(), s = scope()) {
    const adapter = authority(snap);
    const before = JSON.stringify(snap);
    const res = await explainDecision(request(topic), s, adapter);
    assert.equal(adapter.calls, 1);
    assert.equal(JSON.stringify(snap), before, 'input must never be mutated');
    assert.equal(explanationResultSchema.safeParse(res).success, true);
    assert.equal(res.noWrite, true);
    assert.equal(res.readOnly, true);
    assert.equal(res.authorizedToApprove, false);
    assert.equal(res.authorizedToExecute, false);
    assert.equal(res.authorizedToPurchase, false);
    assert.equal(res.traceabilityLevel, 'CONTRACT_ONLY');
    assert.ok(res.evidenceGaps.includes('TEST_FIXTURE_ONLY'));
    assert.ok(res.claims.every(c => c.kind === 'INSUFFICIENT_EVIDENCE'));
    assert.deepEqual(res.verifiedEvidenceRefs, []);
    return res;
}

test('EXP-01 inventory: physical/eligible/reserved/available distinguished; expiry and quality', async () => {
    const r = await evaluate('EXP-01');
    assert.match(r.claims[0].textVi, /vật lý 100 ml.*đủ điều kiện 80 ml.*giữ chỗ 10 ml.*khả dụng 70 ml/);
    assert.match(r.claims[1].textVi, /hết hạn 15 ml.*chất lượng không đạt 5 ml/);
    const missing = fixture(); delete missing.inventory;
    assert.ok((await evaluate('EXP-01', missing)).evidenceGaps.includes('MISSING_INVENTORY_SOURCE'));
    const shortage = fixture();
    shortage.inventory.eligible = '10';
    shortage.inventory.reserved = '10';
    shortage.inventory.available = '0';
    shortage.inventory.excludedExpired = '80';
    shortage.inventory.excludedQuality = '10';
    assert.match((await evaluate('EXP-01', shortage)).claims[0].textVi, /khả dụng 0 ml/);
});
test('EXP-02 tool selection: registered permission/version; SELECTED is not executed', async () => {
    const r = await evaluate('EXP-02');
    assert.match(r.claims[0].textVi, /getIngredientAvailability.*v1.0.0.*inventory.read.*chưa chứng minh thực thi/);
    const forbidden = fixture();
    forbidden.selection.status = 'DENIED'; forbidden.selection.selectedTool = null;
    forbidden.selection.selectionReason = 'UNAUTHORIZED';
    const d = await evaluate('EXP-02', forbidden);
    assert.ok(d.reasonCodes.includes('UNAUTHORIZED'));
    assert.doesNotMatch(d.messageVi, /đã thực thi/);
    const blocked = fixture();
    blocked.selection.selectedTool = 'createDraftPurchaseRequest';
    const b = await evaluate('EXP-02', blocked);
    assert.equal(b.status, 'HOLD');
    assert.ok(b.evidenceGaps.includes('FORBIDDEN_TOOL_SELECTED'));
});
test('EXP-03 validated plan, dependencies and missing ACT proof of completed step', async () => {
    const r = await evaluate('EXP-03');
    assert.match(r.claims[0].textVi, /plan-h.*phiên bản 2.*2 bước.*2 bước đang chờ/);
    const noAct = fixture(); noAct.plan.steps[0].status = 'COMPLETED'; delete noAct.act;
    assert.ok((await evaluate('EXP-03', noAct)).evidenceGaps.includes('PLAN_STEP_LACKS_ACT_PROOF'));
});
test('EXP-04 ACT/OBS status, attempts, invalid result and NOT_EXECUTED', async () => {
    const r = await evaluate('EXP-04');
    assert.match(r.claims[0].textVi, /ACT: SUCCEEDED, 1 lần thử.*OBS: SUCCESS/);
    const none = fixture(); none.act.status = 'NOT_EXECUTED'; none.act.attempts = 0;
    delete none.observation;
    assert.ok((await evaluate('EXP-04', none)).reasonCodes.includes('NOT_EXECUTED'));
    const bad = fixture(); bad.observation.observationStatus = 'INVALID_OUTPUT';
    bad.observation.verifiedForBusiness = false; bad.observation.dataQuality = 'INVALID';
    assert.ok((await evaluate('EXP-04', bad)).evidenceGaps.includes('BUSINESS_EXECUTION_NOT_VERIFIED'));
    const retry = fixture(); retry.act.attempts = 2;
    retry.act.retryScheduled = true; retry.act.timeoutObserved = true;
    const retried = await evaluate('EXP-04', retry);
    assert.ok(retried.reasonCodes.includes('RETRY_SCHEDULED'));
    assert.ok(retried.reasonCodes.includes('TIMEOUT_OBSERVED'));
    assert.match(retried.claims[0].textVi, /2 lần thử.*thử lại.*timeout/);
});
test('EXP-05 ANM: affected entity, severity, policy route from validated schema', async () => {
    const r = await evaluate('EXP-05');
    assert.match(r.claims[0].textVi, /EXPIRED_BATCH.*WARNING.*milk-h.*REVIEW/);
    const absent = fixture(); delete absent.anomaly;
    assert.ok((await evaluate('EXP-05', absent)).evidenceGaps.includes('MISSING_ANOMALY_RESULT'));
});
test('EXP-06 REP: prior plan version, safe replan budget, no execution grant', async () => {
    const r = await evaluate('EXP-06');
    assert.match(r.claims[0].textVi, /REVIEW_REQUIRED.*plan-h.*phiên bản 2.*1\/2/);
    assert.equal(r.requiredHumanAction, 'REQUEST_HUMAN_REVIEW');
    const absent = fixture(); delete absent.replan;
    assert.ok((await evaluate('EXP-06', absent)).evidenceGaps.includes('MISSING_REPLAN_DECISION'));
});
test('EXP-07 PUR: recommendation distinct from approved PR, source version conflicts fail closed', async () => {
    const r = await evaluate('EXP-07');
    assert.match(r.claims[0].textVi, /Thiếu 50 ml.*gợi ý nhập 60 ml.*không phải PurchaseRequest/);
    assert.equal(r.requiredHumanAction, 'REQUEST_ADMIN_APPROVAL');
    const drift = fixture(); drift.purchasing.rowVersion++;
    assert.ok((await evaluate('EXP-07', drift)).evidenceGaps.includes('PURCHASING_INVENTORY_VERSION_CONFLICT'));
});
test('EXP-08 SEC: only allowlisted reason, no permission escalation', async () => {
    const r = await evaluate('EXP-08');
    assert.equal(r.requiredHumanAction, 'REQUEST_ADMIN_APPROVAL');
    assert.match(r.claims[0].textVi, /chờ phê duyệt/);
    const denied = fixture(); denied.security.status = 'DENY';
    denied.security.reason = 'MISSING_PERMISSION';
    const d = await evaluate('EXP-08', denied);
    assert.equal(d.status, 'HOLD');
    assert.equal(d.authorizedToApprove, false);
    const conflict = fixture(); conflict.security.status = 'ALLOW';
    assert.ok((await evaluate('EXP-08', conflict)).evidenceGaps.includes('SEC_DECISION_CONFLICT'));
});
test('EXP-09 gaps: missing source, audit, policy, stale source and contradictions', async () => {
    const snap = fixture(); delete snap.inventory; delete snap.policyRef; delete snap.security;
    delete snap.observation; delete snap.anomaly; delete snap.auditRef;
    const r = await evaluate('EXP-09', snap);
    for (const code of ['MISSING_INVENTORY_SOURCE', 'MISSING_AUDIT_RECORD',
        'MISSING_POLICY_REFERENCE', 'MISSING_OBS_RESULT', 'MISSING_ANOMALY_RESULT'])
        assert.ok(r.evidenceGaps.includes(code), code);
    const stale = fixture(); stale.inventory.readAt = '2026-11-20T12:00:00.000Z';
    assert.equal((await evaluate('EXP-09', stale)).status, 'REFRESH_REQUIRED');
    const contradiction = fixture(); contradiction.inventory.available = '75';
    assert.equal((await evaluate('EXP-09', contradiction)).status, 'HOLD');
});
test('EXP-10 trace: correlated ordered event chain, missing event never synthesized', async () => {
    const r = await evaluate('EXP-10');
    assert.match(r.claims[0].textVi, /PER → PLN → TOOL → ACT → OBS → ANM → REP → PUR → SEC/);
    const missing = fixture(); missing.evidence = missing.evidence.filter(e => e.phase !== 'OBS');
    assert.ok((await evaluate('EXP-10', missing)).evidenceGaps.includes('MISSING_OBS_EVIDENCE'));
    const out = fixture(); out.evidence.reverse();
    assert.ok((await evaluate('EXP-10', out)).evidenceGaps.includes('OUT_OF_ORDER_EVENTS'));
});
test('EXP security: reject cross-actor/run without reading source or revealing private facts', async () => {
    const adapter = authority(fixture());
    const badScope = scope(); badScope.actorId = 'other-user';
    const r = await explainDecision(request('EXP-01'), badScope, adapter);
    assert.equal(r.status, 'ACCESS_DENIED'); assert.equal(adapter.calls, 0);
    assert.equal(r.claims.length, 0); assert.equal(r.verifiedEvidenceRefs.length, 0);
    assert.doesNotMatch(r.messageVi, /milk-h|supplier-h/);
    const foreign = fixture(); foreign.evidence[0].actorId = 'other-user';
    const f = await explainDecision(request('EXP-01'), scope(), authority(foreign));
    assert.equal(f.status, 'ACCESS_DENIED');
});
test('EXP immutable, replay-idempotent and rejects forged/secret fields', async () => {
    const snap = fixture();
    assert.equal(explanationSnapshotSchema.safeParse(snap).success, true);
    const a = await explainDecision(request('EXP-01'), scope(), authority(snap));
    const b = await explainDecision(request('EXP-01'), scope(), authority(snap));
    assert.deepEqual(a, b);
    const injected = fixture(); injected.rawPrompt = 'PRIVATE MODEL PROMPT';
    const result = await explainDecision(request('EXP-01'), scope(), authority(injected));
    assert.ok(result.evidenceGaps.includes('INVALID_SOURCE_ENVELOPE'));
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE MODEL PROMPT/);
    await assert.rejects(explainDecision({ ...request('EXP-01'), token: 'secret' },
        scope(), authority(snap)), /INVALID_EXP_REQUEST/);
});
test('EXP missing authority or unavailable source is explicit, nonexecutable evidence gap', async () => {
    const noSource = await explainDecision(request('EXP-01'), scope(), {});
    assert.equal(noSource.status, 'INSUFFICIENT_EVIDENCE');
    assert.ok(noSource.evidenceGaps.includes('SOURCE_AUTHORITY_MISSING'));
    const fails = await explainDecision(request('EXP-01'), scope(),
        { load: async () => { throw Error('internal SQL password private'); } });
    assert.ok(fails.evidenceGaps.includes('SOURCE_UNAVAILABLE'));
    assert.doesNotMatch(JSON.stringify(fails), /password|private/i);
});
