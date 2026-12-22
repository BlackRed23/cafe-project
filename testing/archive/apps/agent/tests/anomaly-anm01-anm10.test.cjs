'use strict';
// Session C: deterministic contract fixtures. These tests are NOT live Backend/Graph/E2E.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText, file);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });
const { evaluateAnomalies, hashAnomalyEvidence } = require('../src/workflows/evaluation/anomaly.service.ts');
const { anomalyInputSchema, anomalyResultSchema } = require('../src/workflows/evaluation/anomaly.schema.ts');
const now = new Date('2026-11-19T16:35:00.000Z');
const copy = x => structuredClone(x);
function fixture() {
    return {
        contractVersion: 'ANM_OBSERVATION_V1',
        runId: 'run-c', actorId: 'staff-1', observationId: 'obs-c',
        observation: {
            observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
            auditTraceId: 'obs-verified-1', verifiedForBusiness: true
        },
        source: {
            kind: 'OBS_RESULT', sourceId: 'source-inventory-1', sourceVersion: '42',
            readAt: '2026-11-19T16:34:00.000Z', rowVersion: 42,
            movementCursor: '900', traceRef: 'trace-act-obs-1'
        },
        entity: { ingredientId: 'ingredient-1', baseUnit: 'g' },
        stock: { physical: '100', eligible: '100', reserved: '10', available: '90' }
    };
}
function authority(overrides = {}) {
    return {
        verify: async input => ({
            actorId: input.actorId, runId: input.runId,
            observationId: input.observationId, sourceId: input.source.sourceId,
            sourceVersion: input.source.sourceVersion,
            evidenceHash: hashAnomalyEvidence(input),
            rowVersion: input.source.rowVersion,
            movementCursor: input.source.movementCursor,
            recordedAt: '2026-11-19T16:34:30.000Z', policyRef: 'policy-from-backend-fixture',
            ...overrides
        })
    };
}
const evaluate = (f, a = authority()) => evaluateAnomalies(f, a, now);
const has = (r, code) => r.findings.find(x => x.code === code);
function assertSafe(result) {
    assert.equal(anomalyResultSchema.safeParse(result).success, true);
    assert.equal(result.readOnly, true);
    assert.equal(result.canApprove, false);
    assert.equal(result.canPurchase, false);
    assert.ok(result.findings.every(f => f.noWrite && f.eventId.length === 64));
}

test('ANM-01 negative inventory and derived negative availability are distinct; no clamping', async () => {
    const invalid = fixture();
    invalid.stock.physical = '-1';
    const r1 = await evaluate(invalid);
    assert.equal(r1.status, 'HOLD');
    assert.equal(has(r1, 'NEGATIVE_INVENTORY').observedEvidence.physical, '-1');
    const shortage = fixture();
    shortage.stock.reserved = '120'; shortage.stock.available = '-20';
    const r2 = await evaluate(shortage);
    assert.equal(r2.status, 'HOLD');
    assert.ok(has(r2, 'NEGATIVE_AVAILABLE_SHORTAGE'));
    assert.equal(has(r2, 'INCONSISTENT_STOCK'), undefined);
    assertSafe(r1); assertSafe(r2);
});
test('ANM-02 unapproved count variance is read-only; mutation and version drift HOLD', async () => {
    const f = fixture();
    f.stocktake = { id: 'count-1', expected: '100', counted: '90', variance: '-10',
        status: 'SUBMITTED', adjustmentApplied: false, sourceVersion: '42' };
    const before = copy(f);
    const result = await evaluate(f);
    assert.equal(result.status, 'REVIEW_REQUIRED');
    assert.equal(has(result, 'STOCKTAKE_VARIANCE').observedEvidence.variance, '-10');
    assert.deepEqual(f, before);
    f.stocktake.adjustmentApplied = true; f.stocktake.sourceVersion = '41';
    const bad = await evaluate(f);
    assert.equal(bad.status, 'HOLD');
    assert.ok(has(bad, 'UNAPPROVED_STOCKTAKE_MUTATION'));
    assert.ok(has(bad, 'STOCKTAKE_VERSION_DRIFT'));
    assertSafe(result); assertSafe(bad);
});
test('ANM-03 spike needs real policy settings; missing baseline/window/policy fail closed', async () => {
    const f = fixture();
    f.consumption = { observedTotal: '101', windowDays: 5,
        baselinePerDay: '10', historyDays: 40, historyMovements: 35 };
    const policy = { thresholdMultiplier: '2', minimumHistoryDays: 30, minimumHistoryMovements: 15 };
    const found = await evaluate(f, authority({ consumptionPolicy: policy }));
    assert.equal(found.status, 'REVIEW_REQUIRED');
    assert.equal(has(found, 'CONSUMPTION_SPIKE').observedEvidence.approvedMultiplier, '2');
    assert.equal((await evaluate(f)).status, 'INSUFFICIENT_EVIDENCE');
    f.consumption.historyDays = 2;
    assert.ok(has(await evaluate(f, authority({ consumptionPolicy: policy })),
        'CONSUMPTION_WINDOW_INADEQUATE'));
    f.consumption.historyDays = 40; f.consumption.baselinePerDay = null;
    assert.ok(has(await evaluate(f, authority({ consumptionPolicy: policy })),
        'CONSUMPTION_BASELINE_MISSING'));
    assertSafe(found);
});
test('ANM-04 expired/quarantined/recalled lot is not sellable and retains FEFO provenance', async () => {
    const f = fixture();
    f.stock = { physical: '100', eligible: '40', reserved: '10', available: '30' };
    f.batches = [
        { id: 'lot-ok', physical: '40', qualityStatus: 'AVAILABLE',
            expirationDate: '2026-12-01T00:00:00.000Z', eligibleForSale: true },
        { id: 'lot-expired', physical: '30', qualityStatus: 'AVAILABLE',
            expirationDate: '2026-11-01T00:00:00.000Z', eligibleForSale: false, originRef: 'receipt-1' },
        { id: 'lot-quarantine', physical: '20', qualityStatus: 'QUARANTINED',
            expirationDate: null, eligibleForSale: false },
        { id: 'lot-recall', physical: '10', qualityStatus: 'RECALLED',
            expirationDate: null, eligibleForSale: false }
    ];
    const result = await evaluate(f);
    for (const code of ['EXPIRED_BATCH', 'QUARANTINED_BATCH', 'RECALLED_BATCH']) assert.ok(has(result, code));
    assert.equal(has(result, 'EXPIRED_BATCH').observedEvidence.originRef, 'receipt-1');
    assert.equal(result.status, 'HOLD');
    f.batches[1].eligibleForSale = true;
    assert.ok(has(await evaluate(f), 'SELLABLE_BATCH_CONFLICT'));
    assertSafe(result);
});
test('ANM-05 authoritative same-cursor mismatch vs timing-drift distinction', async () => {
    const f = fixture();
    f.reconciliation = {
        ledgerPhysical: '99', aggregatePhysical: '100', batchPhysical: '100',
        reserved: '10', rowVersion: 42, movementCursor: '900'
    };
    const trueConflict = await evaluate(f);
    assert.ok(has(trueConflict, 'SOURCE_BALANCE_CONFLICT'));
    assert.equal(trueConflict.status, 'HOLD');
    f.reconciliation.movementCursor = '899';
    const timing = await evaluate(f);
    assert.ok(has(timing, 'RECONCILIATION_TIMING_DIFFERENCE'));
    assert.equal(timing.status, 'INSUFFICIENT_EVIDENCE');
    assertSafe(timing);
});
test('ANM-06 PO overreceipt/provenance/conversion/duplicate/status are checked', async () => {
    const f = fixture();
    f.inbound = [
        { purchaseOrderId: 'po-1', orderedBase: '50', receivedBase: '55',
            goodsReceiptRefs: [], receiptReferences: ['external-receipt-1'],
            conversionVerified: false, status: 'RECEIVED' },
        { purchaseOrderId: 'po-2', orderedBase: '50', receivedBase: '40',
            goodsReceiptRefs: ['receipt-2'], receiptReferences: ['external-receipt-1'],
            conversionVerified: true, status: 'RECEIVED' }
    ];
    const result = await evaluate(f);
    for (const code of ['PO_OVERRECEIPT', 'PO_MISSING_RECEIPT', 'PO_CONVERSION_UNVERIFIED',
        'PO_DUPLICATE_RECEIPT', 'PO_STATUS_CONFLICT']) assert.ok(has(result, code), code);
    assert.equal(result.status, 'HOLD');
    assertSafe(result);
});
test('ANM-07 malformed and spoofed observation is never admitted as trusted', async () => {
    const f = fixture();
    f.observation.observationStatus = 'INVALID_OUTPUT';
    f.observation.dataQuality = 'INVALID';
    assert.ok(has(await evaluate(f), 'INVALID_OBSERVATION'));
    const altered = fixture();
    altered.observation.verifiedForBusiness = false;
    assert.equal((await evaluate(altered)).status, 'HOLD');
    altered.adminCanApprove = true;
    await assert.rejects(evaluate(altered), /ANM_INPUT_REJECTED/);
    const malformed = fixture();
    malformed.stock.physical = 'NaN';
    assert.equal(anomalyInputSchema.safeParse(malformed).success, false);
    await assert.rejects(evaluate(malformed), /ANM_INPUT_REJECTED/);
});
test('ANM-08 stale, future, forged authority, cursor drift all HOLD', async () => {
    const f = fixture();
    f.source.readAt = '2026-11-19T16:00:00.000Z';
    assert.ok(has(await evaluate(f), 'STALE_CONTEXT'));
    f.source.readAt = '2026-11-19T16:40:00.000Z';
    assert.ok(has(await evaluate(f), 'STALE_CONTEXT'));
    f.source.readAt = '2026-11-19T16:34:00.000Z';
    const forged = await evaluate(f, authority({ actorId: 'other-actor' }));
    assert.equal(forged.status, 'HOLD');
    assert.ok(has(forged, 'SOURCE_UNVERIFIED'));
    const cursorDrift = await evaluate(f, authority({ movementCursor: '899' }));
    assert.ok(has(cursorDrift, 'SOURCE_VERSION_CONFLICT'));
    assertSafe(cursorDrift);
});
test('ANM-09 same source event dedups recommendations; a new revision re-evaluates', async () => {
    const f = fixture();
    f.stock.reserved = '120'; f.stock.available = '-20';
    const first = await evaluate(f);
    const event = has(first, 'NEGATIVE_AVAILABLE_SHORTAGE').eventId;
    const again = await evaluate(f, authority({ priorEventIds: [event] }));
    const repeated = has(again, 'NEGATIVE_AVAILABLE_SHORTAGE');
    assert.equal(repeated.duplicate, true);
    assert.equal(repeated.newRecommendation, false);
    assert.equal(again.findings.length, 1);
    f.source.sourceVersion = '43'; f.source.rowVersion = 43;
    const changed = await evaluate(f, authority({ priorEventIds: [event] }));
    assert.equal(has(changed, 'NEGATIVE_AVAILABLE_SHORTAGE').duplicate, false);
    assert.notEqual(has(changed, 'NEGATIVE_AVAILABLE_SHORTAGE').eventId, event);
    assertSafe(changed);
});
test('ANM-10 risk routing is deterministic and cannot approve/purchase/write', async () => {
    const f = fixture();
    const normal = await evaluate(f);
    assert.equal(normal.status, 'NORMAL');
    assert.deepEqual(normal.findings, []);
    const u = await evaluateAnomalies(f, undefined, now);
    assert.equal(u.status, 'HOLD');
    assert.equal(u.sourceVerified, false);
    assert.equal(u.evidenceLevel, 'UNIT_ONLY');
    f.stock.physical = '-10'; f.stock.available = '-20';
    const hold = await evaluate(f);
    assert.equal(hold.status, 'HOLD');
    assert.ok(hold.findings.every(x => x.recommendedRoute === 'HOLD' || x.severity !== 'CRITICAL'));
    assertSafe(hold); assertSafe(normal); assertSafe(u);
});
test('ANM security boundary: forged OBS flag/hash, invalid policy proof, and decimal injection', async () => {
    const f = fixture();
    const badHash = await evaluate(f, authority({ evidenceHash: '0'.repeat(64) }));
    assert.equal(badHash.status, 'HOLD');
    assert.ok(has(badHash, 'SOURCE_UNVERIFIED'));
    const invalidPolicy = await evaluate(f, authority({ policyRef: '' }));
    assert.equal(invalidPolicy.status, 'HOLD');
    const noVerifier = await evaluate(f, { verify: async () => { throw Error('down'); } });
    assert.ok(has(noVerifier, 'SOURCE_UNVERIFIED'));
    for (const value of ['-0.00001', '01.3', '1e20', 'Infinity', 100.3]) {
        const input = fixture(); input.stock.physical = value;
        await assert.rejects(evaluate(input), /ANM_INPUT_REJECTED/);
    }
    assertSafe(badHash);
});
test('ANM schema boundary: an empty observation cannot assert NORMAL', async () => {
    const f = fixture();
    delete f.stock;
    const result = await evaluate(f);
    assert.equal(result.status, 'INSUFFICIENT_EVIDENCE');
    assert.ok(has(result, 'NO_BUSINESS_EVIDENCE'));
    assertSafe(result);
});
test('ANM fixed-point arithmetic: fractional stock and 18-digit quantities stay exact', async () => {
    const f = fixture();
    f.stock = {
        physical: '999999999999999999.1234',
        eligible: '999999999999999999.1234',
        reserved: '0.0001',
        available: '999999999999999999.1233'
    };
    assert.equal((await evaluate(f)).status, 'NORMAL');
    f.stock.available = '999999999999999999.1232';
    assert.ok(has(await evaluate(f), 'INCONSISTENT_STOCK'));
});
test('ANM duplicate receipts are scoped by reference namespace', async () => {
    const f = fixture();
    f.inbound = [{
        purchaseOrderId: 'po-1', orderedBase: '10', receivedBase: '10',
        goodsReceiptRefs: ['receipt-1'], receiptReferences: ['receipt-1'],
        conversionVerified: true, status: 'RECEIVED'
    }];
    const result = await evaluate(f);
    assert.equal(result.status, 'NORMAL');
    assert.equal(has(result, 'PO_DUPLICATE_RECEIPT'), undefined);
});
