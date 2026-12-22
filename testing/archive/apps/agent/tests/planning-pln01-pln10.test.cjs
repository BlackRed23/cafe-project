'use strict';
// Contract-only PLN acceptance. These fixtures are NOT live PER or PLN E2E evidence.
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
const { evaluatePlanning } = require('../src/workflows/planning/planning.service.ts');
const { analyzeInventoryPerception } = require('../src/workflows/perception/inventory-perception.ts');
const { PLN_CONTRACT_VERSION } = require('../src/workflows/planning/planning.schema.ts');

const now = new Date('2026-11-19T12:01:00.000Z');
const readAt = new Date('2026-11-19T12:00:00.000Z');
const dec = value => ({ toString: () => String(value) });
const lot = (id, remaining, qualityStatus = 'AVAILABLE', expirationDate = '2026-12-01T00:00:00.000Z') => ({
    id, quantityRemaining: dec(remaining), qualityStatus,
    expirationDate: expirationDate ? new Date(expirationDate) : null
});

function ingredient(ingredientId = 'i-01', opts = {}) {
    const batches = opts.batches ?? [lot(ingredientId + '-lot', '1000')];
    const total = batches.reduce((sum, item) => sum + BigInt(item.quantityRemaining.toString()), 0n).toString();
    const row = {
        id: ingredientId, baseUnit: 'g', quantity: dec(total),
        reserved: dec(opts.reserved ?? '100'), minThreshold: dec(opts.threshold ?? '950'),
        rowVersion: opts.rowVersion ?? 5, movementCursor: 31n, batches
    };
    const prior = {
        id: row.id, ingredientId: row.id, remaining: total, reserved: row.reserved.toString(),
        version: String(row.rowVersion + 1)
    };
    const per = analyzeInventoryPerception(row, prior, readAt);
    const risk = {
        ingredientId: row.id, asOf: readAt.toISOString(),
        rowVersion: row.rowVersion, movementCursor: '31',
        availableBase: per.availableQuantity,
        projectedDaysRemaining: 5, forecastConfidence: 'HIGH',
        demandWindowDays: 30, observedConsumptionMovements: 12,
        incomingPurchaseOrders: [], outstandingPurchaseRequests: [],
        outstandingPurchaseRequestsTruncated: false, pendingStocktakes: 0
    };
    const recommend = {
        ingredientId: row.id, baseUnit: 'g',
        available: per.availableQuantity, minStock: per.thresholdQuantity,
        targetStock: per.thresholdQuantity,
        recommendedBaseQuantity: per.belowThreshold ? '50' : '0',
        sourceVersion: String(row.rowVersion + 1)
    };
    return { per, risk, recommend };
}
function fixture(opts = {}) {
    const rows = opts.rows ?? [ingredient()];
    return {
        contractVersion: PLN_CONTRACT_VERSION, source: 'PER_LIVE_VERIFIED',
        perAcceptance: 'E2E_VERIFIED', mode: 'READ_ONLY',
        perception: rows.map(row => row.per),
        backendRisk: { codes: [], observations: rows.map(row => row.risk) },
        recommendations: rows.map(row => row.recommend)
    };
}
function clone(value) { return structuredClone(value); }
const decide = input => evaluatePlanning(input, now);

test('PLN-01: exact threshold equality -> NO_SHORTAGE; no action capability', () => {
    const row = ingredient('equal', { threshold: '900' });
    const result = decide(fixture({ rows: [row] }));
    assert.equal(result.status, 'NO_SHORTAGE');
    assert.equal(result.candidates[0].suggestedBase, '0');
    assert.equal(result.authorizedToApprove, false);
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(result.readOnly, true);
});

test('PLN-02: shortfall produces review-only candidate with pinned evidence cursor', () => {
    const result = decide(fixture());
    assert.equal(result.status, 'REVIEW_CANDIDATE');
    assert.deepEqual(result.reasons, []);
    assert.deepEqual(result.candidates, [{
        ingredientId: 'i-01', baseUnit: 'g', rowVersion: 5, movementCursor: '31',
        availableBase: '900', suggestedBase: '50', reviewOnly: true
    }]);
    assert.equal(result.requiresFreshReadAtIntegration, true);
});

test('PLN-03: PARTIAL PER or contract fixtures never yield actionable inventory evidence', () => {
    for (const changes of [{ perAcceptance: 'PARTIAL' }, { source: 'CONTRACT_FIXTURE' }]) {
        const result = decide({ ...fixture(), ...changes });
        assert.equal(result.status, 'HOLD');
        assert.deepEqual(result.reasons, ['PER_ACCEPTANCE_NOT_VERIFIED']);
        assert.equal(result.candidates[0].suggestedBase, null);
    }
});

test('PLN-04: expired and quarantined lots are not usable, even without risk codes', () => {
    const row = ingredient('quality', { threshold: '950', batches: [
        lot('eligible', '1000'), lot('expired', '200', 'AVAILABLE', '2026-11-01T00:00:00.000Z'),
        lot('quarantine', '300', 'QUARANTINED')
    ] });
    const result = decide(fixture({ rows: [row] }));
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes('EXPIRED_STOCK_PRESENT'));
    assert.ok(result.reasons.includes('NON_AVAILABLE_LOT_PRESENT'));
    assert.equal(result.candidates[0].availableBase, '900');
    assert.equal(result.candidates[0].suggestedBase, null);
});

test('PLN-05: fabricated reservation, lot eligibility or physical sums rejected', () => {
    const badReserved = fixture();
    badReserved.perception[0].reservedQuantity = '1200';
    assert.throws(() => decide(badReserved), /PLN_EVIDENCE_REJECTED/);
    const badLot = fixture();
    badLot.perception[0].lotBreakdown[0].eligible = false;
    assert.throws(() => decide(badLot), /PLN_EVIDENCE_REJECTED/);
    const badPhysical = fixture();
    badPhysical.perception[0].physicalQuantity = '1001';
    assert.throws(() => decide(badPhysical), /PLN_EVIDENCE_REJECTED/);
});

test('PLN-06: wrong rowVersion, movement cursor, quantity or recommendation source fail closed', () => {
    for (const modify of [
        f => { f.backendRisk.observations[0].rowVersion++; },
        f => { f.backendRisk.observations[0].movementCursor = '999'; },
        f => { f.backendRisk.observations[0].availableBase = '901'; },
        f => { f.recommendations[0].sourceVersion = '7'; },
        f => { f.recommendations[0].available = '901'; }
    ]) {
        const input = fixture(); modify(input);
        assert.throws(() => decide(input), /PLN_EVIDENCE_REJECTED/);
    }
});

test('PLN-07: stale and future PER/Backend timestamps HOLD regardless of stock', () => {
    const stale = fixture();
    stale.backendRisk.observations[0].asOf = '2026-11-19T11:54:00.000Z';
    const future = fixture();
    future.perception[0].sourceReadAt = '2026-11-19T12:02:00.000Z';
    for (const f of [stale, future]) {
        const result = decide(f);
        assert.equal(result.status, 'HOLD');
        assert.ok(result.reasons.includes('STALE_CONTEXT'));
        assert.equal(result.candidates[0].suggestedBase, null);
    }
});

test('PLN-08: existing PR, unreceived PO and open stocktake always trigger HOLD', () => {
    const f = fixture();
    Object.assign(f.backendRisk.observations[0], {
        pendingStocktakes: 1,
        outstandingPurchaseRequests: [{ id: 'pr-existing', status: 'PENDING', demandHashPresent: true }],
        incomingPurchaseOrders: [{ purchaseOrderId: 'po-open', unreceivedBase: '500',
            confirmationSource: 'BACKEND_READ', estimatedLate: false }]
    });
    const result = decide(f);
    assert.equal(result.status, 'HOLD');
    for (const code of ['STOCKTAKE_UNCERTAIN', 'EXISTING_PURCHASE_REQUEST', 'INBOUND_NOT_PHYSICAL']) {
        assert.ok(result.reasons.includes(code));
    }
    assert.equal(result.candidates[0].suggestedBase, null);
});

test('PLN-09: uncertain demand, unknown Backend risk and missing forecast fail closed', () => {
    const uncertain = fixture();
    uncertain.backendRisk.observations[0].forecastConfidence = 'LOW';
    uncertain.backendRisk.observations[0].observedConsumptionMovements = 0;
    uncertain.backendRisk.observations[0].projectedDaysRemaining = null;
    const result = decide(uncertain);
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes('DEMAND_LOW_CONFIDENCE'));
    assert.ok(result.reasons.includes('FORECAST_UNAVAILABLE'));
    const unknown = fixture();
    unknown.backendRisk.codes.push('NEW_UNREVIEWED_BACKEND_SIGNAL');
    assert.throws(() => decide(unknown), /PLN_EVIDENCE_REJECTED/);
});

test('PLN-10: multi-ingredient map is complete, deterministic, and not mutating input', () => {
    const input = fixture({ rows: [ingredient('one'), ingredient('two', { threshold: '900' })] });
    const before = clone(input);
    const first = decide(input), second = decide(input);
    assert.deepEqual(first, second);
    assert.deepEqual(input, before);
    assert.deepEqual(first.candidates.map(c => c.ingredientId), ['one', 'two']);
    assert.equal(first.status, 'REVIEW_CANDIDATE');
    const mismatch = clone(input);
    mismatch.backendRisk.observations[1].ingredientId = 'one';
    assert.throws(() => decide(mismatch), /PLN_EVIDENCE_REJECTED/);
    const unknown = clone(input);
    unknown.elevateRole = 'ADMIN';
    assert.throws(() => decide(unknown), /PLN_EVIDENCE_REJECTED/);
});

test('PLN security: invalid contract version, write mode, duplicates, malformed quantities rejected', () => {
    for (const change of [
        f => { f.contractVersion = 'PLN_PER_BACKEND_V2'; },
        f => { f.mode = 'WRITE'; },
        f => { f.perception.push(clone(f.perception[0])); },
        f => { f.recommendations[0].recommendedBaseQuantity = '-5'; },
        f => { f.perception[0].lotBreakdown.push(clone(f.perception[0].lotBreakdown[0])); },
        f => { f.perception[0].warnings.push('NEW_UNREVIEWED_PER_SIGNAL'); },
        f => { f.perception[0].incomingPurchaseOrders = [{ purchaseOrderId: 'spoof',
            unreceivedBase: '500', confirmationSource: 'fake', estimatedLate: false }]; },
        f => { f.perception[0].backendReadAt = '2026-11-19T11:50:00.000Z'; }
    ]) {
        const f = fixture(); change(f);
        assert.throws(() => decide(f), /PLN_EVIDENCE_REJECTED/);
    }
});
