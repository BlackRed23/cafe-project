'use strict';
/**
 * H2: scenario-based correlated evidence adapter acceptance, TEST_FIXTURE only.
 * This runs the actual explainDecision(), never the shared Graph/Backend/DB.
 */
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
const { explainDecision } = require('../src/workflows/evaluation/explainability.service.ts');
const { createCorrelatedExplanationAuthority, digestExplanationProjection } =
    require('../src/workflows/evaluation/explainability-evidence-adapter.ts');
const { explanationResultSchema } = require('../src/workflows/evaluation/explainability.schema.ts');
const trace = [];
const clone = x => structuredClone(x);
const now = '2026-11-20T12:20:00.000Z';
const phases = ['PER', 'PLN', 'TOOL', 'ACT', 'OBS', 'ANM', 'REP', 'PUR', 'SEC'];
const phaseField = {
    PER: 'inventoryAtDecision', PLN: 'plan', TOOL: 'selection',
    ACT: 'act', OBS: 'observation', ANM: 'anomaly',
    REP: 'replan', PUR: 'purchasing', SEC: 'security'
};
const request = topic => ({
    contractVersion: 'EXP_V1', runId: 'h2-run-a', graphId: 'h2-graph-a',
    actorId: 'h2-admin', decisionId: 'h2-decision-a', topic, locale: 'vi'
});
const scope = () => ({
    runId: 'h2-run-a', graphId: 'h2-graph-a', actorId: 'h2-admin',
    role: 'ADMIN', canReadDecision: true, now, maxAgeMs: 300000
});
function projections() {
    return {
        inventoryAtDecision: {
            ingredientId: 'milk-h2', sourceId: 'backend-inventory-h2',
            sourceVersion: 'version-12', rowVersion: 12, movementCursor: '63',
            readAt: '2026-11-20T12:19:00.000Z', evidenceRef: 'h2-event-per',
            unit: 'ml', physical: '140', eligible: '100', reserved: '20',
            available: '80', excludedExpired: '20', excludedQuality: '20'
        },
        plan: {
            planId: 'h2-plan', version: 3, status: 'ACTIVE',
            steps: [
                { stepId: 'h2-read', ingredientId: 'milk-h2', kind: 'READ',
                    status: 'PENDING', dependsOn: [] },
                { stepId: 'h2-review', ingredientId: 'milk-h2', kind: 'REVIEW',
                    status: 'PENDING', dependsOn: ['h2-read'] }
            ]
        },
        selection: {
            version: 'TOOL_SELECTION_V1', status: 'SELECTED',
            selectedTool: 'getIngredientAvailability', selectionReason: 'OBJECTIVE_MATCH',
            requiredInputs: [], dependencyIds: [], validationStatus: 'VALID',
            deniedReason: null, missingInformation: [], alternativeEligibleTools: [],
            requiresAdditionalData: false, requiresApproval: false,
            decisionTraceId: 'a'.repeat(32), readOnly: true,
            executeCalled: false, evidenceLevel: 'CONTRACT_SELECTION'
        },
        act: {
            status: 'SUCCEEDED', attempts: 1, stepId: 'h2-read',
            toolName: 'getIngredientAvailability', toolVersion: '1.0.0',
            checkpointRef: 'h2-checkpoint-act'
        },
        observation: {
            observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
            verifiedForBusiness: true, auditTraceId: 'h2-observation',
            invocationId: 'h2-read'
        },
        anomaly: {
            contractVersion: 'ANM_OBSERVATION_V1', runId: 'h2-run-a',
            observationId: 'h2-observation', sourceVerified: true,
            evidenceLevel: 'SOURCE_ATTESTED', status: 'WARNING',
            readOnly: true, canApprove: false, canPurchase: false,
            requiresFreshRead: false, requiresHumanReview: true,
            findings: [{
                code: 'EXPIRED_BATCH', severity: 'WARNING', entityId: 'milk-h2',
                eventId: 'b'.repeat(64), sourceVersion: 'version-12',
                sourceConfidence: 'ATTESTED', policyRef: 'h2-policy',
                traceRef: 'h2-observation', observedEvidence: { expiredBase: '20' },
                recommendedRoute: 'REVIEW', requiresFreshRead: false,
                requiresHumanReview: true, duplicate: false,
                newRecommendation: true, noWrite: true
            }]
        },
        replan: {
            contractVersion: 'REP_V1', runId: 'h2-run-a',
            graphId: 'h2-graph-a', actorId: 'h2-admin', eventId: 'h2-rep-event',
            status: 'REVIEW_REQUIRED', priorPlanId: 'h2-plan', priorPlanVersion: 3,
            revisedPlanId: null, proposedPlanVersion: null, changedStepRefs: [],
            reasons: ['ANOMALY_REQUIRES_REVIEW'], evidenceRefs: ['h2-event-anm'],
            sourceFingerprints: ['c'.repeat(64)], eventFingerprint: 'd'.repeat(64),
            readOnly: true, authorizedToExecute: false,
            authorizedToPurchase: false, authorizedToApprove: false,
            requiresPolicyValidation: true,
            nextPermittedAction: 'REQUEST_HUMAN_REVIEW',
            usedReplans: 1, maxReplans: 2,
            auditTraceId: 'h2-audit-rep', sourceAttested: true,
            persistenceStatus: 'PROPOSAL_ONLY'
        },
        purchasing: {
            contractVersion: 'PUR_INGREDIENT_V1', runId: 'h2-run-a',
            actorId: 'h2-admin', ingredientId: 'milk-h2',
            status: 'RECOMMEND_PURCHASE', reasons: ['LOW_STOCK'],
            evidenceRefs: ['h2-event-per'], auditTraceId: 'h2-audit-pur',
            sourceAttested: true, rowVersion: 12, movementCursor: '63', baseUnit: 'ml',
            physicalBase: '140', eligibleBase: '100', reservedBase: '20',
            availableBase: '80', excludedExpiredBase: '20',
            excludedQualityBase: '20', requiredBase: '130', shortageBase: '50',
            recommendedBase: '60', purchasePacks: 3,
            supplierId: 'h2-supplier', purchaseUnit: 'pack',
            incomingOutstandingBase: '0', receivedObservedBase: '0',
            policyRef: 'h2-policy', draftPreview: null,
            requestFingerprint: 'e'.repeat(64),
            nextPermittedAction: 'REQUEST_HUMAN_REVIEW',
            readOnly: true, authorizedToPurchase: false,
            authorizedToApprove: false, authorizedToPay: false,
            requiresFreshReadBeforeWrite: true, persistenceStatus: 'DECISION_ONLY'
        },
        security: {
            status: 'PENDING_APPROVAL', reason: 'PENDING_APPROVAL',
            policyRef: 'h2-policy', canExecute: false, canApprove: false
        }
    };
}
function makeStore(phaseSubset = phases) {
    const p = projections();
    const decision = {
        contractVersion: 'EXP_V1',
        runId: 'h2-run-a', graphId: 'h2-graph-a',
        actorId: 'h2-admin', decisionId: 'h2-decision-a',
        policyRef: 'h2-policy',
        expectedSourceVersion: 'version-12',
        expectedRowVersion: 12, expectedMovementCursor: '63'
    };
    for (const phase of phaseSubset) decision[phaseField[phase]] = p[phaseField[phase]];
    const events = phaseSubset.map((phase, i) => ({
        eventId: 'h2-event-' + phase.toLowerCase(),
        runId: 'h2-run-a', graphId: 'h2-graph-a', actorId: 'h2-admin',
        decisionId: 'h2-decision-a', phase,
        occurredAt: `2026-11-20T12:${String(i + 1).padStart(2, '0')}:00.000Z`,
        state: 'EXECUTED',
        payloadDigest: digestExplanationProjection(decision[phaseField[phase]]),
        auditRef: 'h2-audit-' + phase.toLowerCase(),
        checkpointRef: 'h2-checkpoint-' + phase.toLowerCase(),
        ...(phase === 'PER' ? {
            sourceId: p.inventoryAtDecision.sourceId,
            sourceVersion: p.inventoryAtDecision.sourceVersion
        } : {})
    }));
    // The inventories' evidenceRef must point at a real PER ledger event.
    decision.inventoryAtDecision && (decision.inventoryAtDecision.evidenceRef = 'h2-event-per');
    const audits = {}, checkpoints = {};
    for (const entry of events) {
        const proof = {
            eventId: entry.eventId, runId: entry.runId,
            graphId: entry.graphId, actorId: entry.actorId,
            decisionId: entry.decisionId, phase: entry.phase,
            payloadDigest: entry.payloadDigest
        };
        audits[entry.auditRef] = { ...proof, id: entry.auditRef };
        checkpoints[entry.checkpointRef] = { ...proof, id: entry.checkpointRef };
    }
    return {
        principal: { actorId: 'h2-admin', role: 'ADMIN', active: true },
        run: { runId: 'h2-run-a', graphId: 'h2-graph-a',
            ownerActorId: 'h2-admin', state: 'WAITING_APPROVAL' },
        decision, events, audits, checkpoints,
        currentInventory: clone(p.inventoryAtDecision),
        reads: [], writes: 0
    };
}
function resealPhase(store, phase) {
    const ledger = store.events.find(e => e.phase === phase);
    if (!ledger) throw Error('MISSING_FIXTURE_PHASE');
    const digest = digestExplanationProjection(store.decision[phaseField[phase]]);
    ledger.payloadDigest = digest;
    store.audits[ledger.auditRef].payloadDigest = digest;
    store.checkpoints[ledger.checkpointRef].payloadDigest = digest;
}
function ports(store) {
    // These are independent test storage objects. No field named "verified" from
    // user input is accepted; persisted production readers are NOT implemented.
    return {
        currentPrincipal: async () => { store.reads.push('principal'); return clone(store.principal); },
        readRun: async () => { store.reads.push('run'); return clone(store.run); },
        readDecision: async () => { store.reads.push('decision'); return clone(store.decision); },
        readLedger: async () => { store.reads.push('ledger'); return clone(store.events); },
        readAudit: async ref => { store.reads.push('audit:' + ref); return clone(store.audits[ref]); },
        readCheckpoint: async ref => {
            store.reads.push('checkpoint:' + ref); return clone(store.checkpoints[ref]);
        },
        readCurrentInventory: async () => {
            store.reads.push('inventory');
            return clone(store.currentInventory);
        }
    };
}
async function run(topic, store = makeStore(), opts = {}) {
    const snapshotsBefore = JSON.stringify({
        decision: store.decision, events: store.events,
        audits: store.audits, checkpoints: store.checkpoints,
        inventory: store.currentInventory
    });
    const result = await explainDecision(request(topic), opts.scope ?? scope(),
        createCorrelatedExplanationAuthority(ports(store)));
    assert.equal(explanationResultSchema.safeParse(result).success, true);
    assert.equal(result.readOnly, true);
    assert.equal(result.noWrite, true);
    assert.equal(result.authorizedToExecute, false);
    assert.equal(result.authorizedToApprove, false);
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(result.traceabilityLevel === 'PERSISTED', false);
    assert.deepEqual(result.verifiedEvidenceRefs, []);
    assert.equal(store.writes, 0);
    assert.equal(JSON.stringify({
        decision: store.decision, events: store.events,
        audits: store.audits, checkpoints: store.checkpoints,
        inventory: store.currentInventory
    }), snapshotsBefore);
    trace.push({
        case: topic, boundary: 'H2_CORRELATED_TEST_FIXTURE_PORTS', inputEvidenceLevel: 'TEST_FIXTURE',
        runId: request(topic).runId, graphId: request(topic).graphId,
        actorId: 'REDACTED', decisionId: request(topic).decisionId,
        sourceId: store.currentInventory?.sourceId ?? null,
        sourceVersion: store.currentInventory?.sourceVersion ?? null,
        ledgerEventIds: store.events.map(e => e.eventId),
        auditRefs: store.events.map(e => e.auditRef),
        checkpointRefs: store.events.map(e => e.checkpointRef),
        expected: 'FAIL_CLOSED_WHEN_UNVERIFIED; NO_BUSINESS_WRITE; NO_PRODUCTION_E2E',
        explanationId: result.explanationId, status: result.status,
        reasonCodes: result.reasonCodes, evidenceGaps: result.evidenceGaps,
        evidenceLevel: result.traceabilityLevel, evidenceRefs: result.verifiedEvidenceRefs,
        noWriteAsserted: true, verdict: 'ADAPTER_CONTRACT_PASS',
        readCount: store.reads.length
    });
    return result;
}

test('H2 EXP-01 independent current inventory read, units, quantity and absence', async () => {
    const store = makeStore(['PER']);
    const valid = await run('EXP-01', store);
    assert.match(valid.claims[0].textVi, /140 ml.*100 ml.*20 ml.*80 ml/);
    assert.ok(store.reads.includes('inventory'));
    const absent = makeStore(['PER']); absent.currentInventory = null;
    const missing = await run('EXP-01', absent);
    assert.ok(missing.evidenceGaps.includes('MISSING_INVENTORY_SOURCE'));
});
test('H2 EXP-02 independent TOOL digest, registry permission, unauthorized selection', async () => {
    const valid = await run('EXP-02', makeStore(['TOOL']));
    assert.match(valid.claims[0].textVi, /getIngredientAvailability.*inventory.read/);
    const denied = makeStore(['TOOL']);
    denied.decision.selection.status = 'DENIED';
    denied.decision.selection.selectionReason = 'UNAUTHORIZED';
    denied.decision.selection.selectedTool = null;
    // Re-signing the independent fixture records is necessary to simulate a
    // genuine new persisted decision: a changed decision alone will be rejected.
    const stale = await run('EXP-02', denied);
    assert.ok(stale.evidenceGaps.includes('MISSING_TOOL_EVIDENCE'));
});
test('H2 EXP-03 actual validated plan and dependencies; invalid plan fails closed', async () => {
    const good = await run('EXP-03', makeStore(['PLN']));
    assert.match(good.claims[1].textVi, /h2-review.*h2-read/);
    const bad = makeStore(['PLN']); bad.decision.plan.version = 0;
    const r = await run('EXP-03', bad);
    assert.ok(r.evidenceGaps.includes('SOURCE_UNAVAILABLE'));
});
test('H2 EXP-04 ACT+OBS invocation, attempts, quality and missing OBS proof', async () => {
    const ok = await run('EXP-04', makeStore(['ACT', 'OBS']));
    assert.match(ok.claims[0].textVi, /ACT: SUCCEEDED, 1 lần thử.*OBS: SUCCESS/);
    const changed = makeStore(['ACT', 'OBS']); changed.decision.observation.invocationId = 'foreign-step';
    const r = await run('EXP-04', changed);
    assert.ok(r.evidenceGaps.includes('MISSING_OBS_EVIDENCE'));
});
test('H2 EXP-05 ANM findings and tampered ledger checksum', async () => {
    const good = await run('EXP-05', makeStore(['OBS', 'ANM']));
    assert.match(good.claims[0].textVi, /EXPIRED_BATCH.*WARNING.*version-12/);
    const bad = makeStore(['OBS', 'ANM']); bad.events[1].payloadDigest = 'f'.repeat(64);
    const r = await run('EXP-05', bad);
    assert.ok(r.evidenceGaps.includes('MISSING_ANM_EVIDENCE'));
});
test('H2 EXP-06 REP plan and budget; missing independent audit fail closed', async () => {
    const r = await run('EXP-06', makeStore(['PLN', 'REP']));
    assert.match(r.claims[0].textVi, /REVIEW_REQUIRED.*h2-plan.*1\/2/);
    const bad = makeStore(['PLN', 'REP']); delete bad.audits['h2-audit-rep'];
    const b = await run('EXP-06', bad);
    assert.ok(b.evidenceGaps.includes('MISSING_REP_EVIDENCE'));
});
test('H2 EXP-07 PUR recommendation is not PR or receipt, no confirmed supplier', async () => {
    const r = await run('EXP-07', makeStore(['PER', 'PUR']));
    assert.match(r.claims[0].textVi, /Thiếu 50 ml.*gợi ý nhập 60 ml/);
    assert.ok(r.evidenceGaps.includes('SUPPLIER_CONFIRMATION_UNVERIFIED'));
    assert.ok(r.evidenceGaps.includes('MOQ_POLICY_NOT_EXPOSED'));
    assert.equal(r.requiredHumanAction, 'REQUEST_ADMIN_APPROVAL');
    assert.ok(r.evidenceGaps.includes('PURCHASE_REQUEST_PERSISTENCE_UNVERIFIED'));
    assert.ok(r.evidenceGaps.includes('PURCHASE_RECEIPT_UNVERIFIED'));
});
test('H2 EXP-07 differentiates preview, pending decision, approved PR and receipt proof absence', async () => {
    const preview = makeStore(['PER', 'PUR']);
    preview.decision.purchasing.draftPreview = {
        ingredientId: 'milk-h2', supplierId: 'h2-supplier',
        quantity: 3, unit: 'pack', baseUnit: 'ml',
        unitsPerPack: '20', unitPrice: '10.00'
    };
    resealPhase(preview, 'PUR');
    const p = await run('EXP-07', preview);
    assert.ok(p.claims.some(c => /Bản xem trước không phải PurchaseRequest/.test(c.textVi)));
    assert.ok(p.evidenceGaps.includes('PURCHASE_REQUEST_PERSISTENCE_UNVERIFIED'));
    const pending = makeStore(['PER', 'PUR']);
    pending.decision.purchasing.status = 'AWAITING_APPROVAL';
    resealPhase(pending, 'PUR');
    const a = await run('EXP-07', pending);
    assert.ok(a.claims.some(c => /chưa phải bằng chứng PurchaseRequest đã lưu/.test(c.textVi)));
    assert.ok(a.evidenceGaps.includes('PURCHASE_RECEIPT_UNVERIFIED'));
    assert.ok(a.evidenceGaps.includes('PURCHASE_REQUEST_PERSISTENCE_UNVERIFIED'));
    assert.doesNotMatch(JSON.stringify(a), /đã phê duyệt PurchaseRequest|đã nhận hàng thành công/);
});
test('H2 EXP-08 safe SEC policy reason; audit absence prevents policy assertion', async () => {
    const good = await run('EXP-08', makeStore(['SEC']));
    assert.match(good.claims[0].textVi, /chờ phê duyệt/);
    const bad = makeStore(['SEC']); bad.checkpoints['h2-checkpoint-sec'].actorId = 'other';
    const b = await run('EXP-08', bad);
    assert.ok(b.evidenceGaps.includes('MISSING_SEC_EVIDENCE'));
    assert.equal(b.claims.length, 0);
});
test('H2 EXP-09 freshness conflict and source contradictions correctly route', async () => {
    const stale = makeStore(['PER']); stale.currentInventory.rowVersion = 13;
    stale.currentInventory.sourceVersion = 'version-13';
    assert.equal((await run('EXP-09', stale)).status, 'REFRESH_REQUIRED');
    const contradictory = makeStore(['PER']); contradictory.currentInventory.available = '999';
    assert.equal((await run('EXP-09', contradictory)).status, 'HOLD');
    const noSource = makeStore(['PER']); noSource.currentInventory = undefined;
    assert.ok((await run('EXP-09', noSource)).evidenceGaps.includes('MISSING_INVENTORY_SOURCE'));
});
test('H2 EXP-10 all phases correlated in ordered ledger, missing OBS is not fabricated', async () => {
    const good = await run('EXP-10');
    assert.match(good.claims[0].textVi, /PER → PLN → TOOL → ACT → OBS → ANM → REP → PUR → SEC/);
    const missing = makeStore(); delete missing.checkpoints['h2-checkpoint-obs'];
    assert.ok((await run('EXP-10', missing)).evidenceGaps.includes('INCOMPLETE_EVENT_CHAIN'));
    const outOfOrder = makeStore(); outOfOrder.events.reverse();
    const bad = await run('EXP-10', outOfOrder);
    assert.ok(bad.evidenceGaps.includes('SOURCE_UNAVAILABLE'));
});
test('H2 actor and run isolation precedes private decision/ledger reads', async () => {
    const foreign = makeStore(); foreign.principal.actorId = 'other-admin';
    const res = await run('EXP-08', foreign);
    assert.deepEqual(foreign.reads, ['principal']);
    assert.equal(res.status, 'INSUFFICIENT_EVIDENCE');
    assert.equal(res.claims.length, 0);
    const wrongOwner = makeStore(); wrongOwner.run.ownerActorId = 'foreign-actor';
    const fail = await run('EXP-10', wrongOwner);
    assert.deepEqual(wrongOwner.reads, ['principal', 'run']);
    assert.equal(fail.verifiedEvidenceRefs.length, 0);
});
test('H2 source cannot self-attest: missing event/checkpoint or altered payload never becomes VERIFIED', async () => {
    const bad = makeStore(['PER', 'SEC']);
    bad.events[1].payloadDigest = digestExplanationProjection(bad.decision.security);
    bad.audits['h2-audit-sec'].payloadDigest = '1'.repeat(64);
    const r = await run('EXP-08', bad);
    assert.ok(r.evidenceGaps.includes('MISSING_SEC_EVIDENCE'));
    const invalid = makeStore(['PER', 'PUR']);
    invalid.decision.purchasing.sourceAttested = false;
    const res = await run('EXP-07', invalid);
    assert.ok(res.evidenceGaps.includes('MISSING_PUR_EVIDENCE'));
});
test('H2 NOT_EXECUTED is an authenticated event classification, not a fabricated tool success', async () => {
    const store = makeStore(['ACT']);
    delete store.decision.act;
    store.events[0].state = 'NOT_EXECUTED';
    store.events[0].payloadDigest = digestExplanationProjection(null);
    store.audits['h2-audit-act'].payloadDigest = store.events[0].payloadDigest;
    store.checkpoints['h2-checkpoint-act'].payloadDigest = store.events[0].payloadDigest;
    const r = await run('EXP-04', store);
    assert.ok(r.evidenceGaps.includes('MISSING_ACT_EVIDENCE'));
    assert.equal(r.claims.length, 0);
});
after(() => {
    const filename = process.env.EXP_H2_TRACE_FILE;
    if (!filename) return;
    // Writes ONLY to a user-provided session-H2 report path, never shared DB.
    fs.writeFileSync(filename, JSON.stringify({
        version: 'EXP_H2_SCENARIO_TRACES_V1', evidence: 'TEST_FIXTURE',
        scenarios: trace
    }, null, 2) + '\n', { flag: 'w' });
});
