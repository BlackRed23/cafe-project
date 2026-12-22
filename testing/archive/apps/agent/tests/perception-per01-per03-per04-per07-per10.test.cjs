'use strict';
// Deterministic contract checks for the real perception implementation.
// These are NOT proof of live Backend HTTP/PostgreSQL PER acceptance.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const before = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
let analyzeInventoryPerception, Prisma;
try {
    ({ analyzeInventoryPerception } = require('../src/workflows/perception/inventory-perception.ts'));
    ({ Prisma } = require('@cafe-project/database'));
} finally {
    if (before) Module._extensions['.ts'] = before; else delete Module._extensions['.ts'];
}
const D = value => new Prisma.Decimal(value);
const at = new Date('2026-11-19T12:00:00.000Z');
const lot = (id, quantity, qualityStatus, expirationDate = '2026-12-01T00:00:00.000Z') => ({
    id, quantityRemaining: D(quantity), qualityStatus,
    expirationDate: expirationDate ? new Date(expirationDate) : null
});
const ingredient = (overrides = {}) => ({
    id: 'per-ingredient', baseUnit: 'ml', quantity: D('10000'),
    reserved: D('1000'), minThreshold: D('5000'),
    rowVersion: 6, movementCursor: 42n,
    batches: [
        lot('valid-1', '5000', 'AVAILABLE'),
        lot('expired-1', '3000', 'AVAILABLE', '2026-01-01T00:00:00.000Z'),
        lot('hold-1', '2000', 'QUARANTINED')
    ], ...overrides
});
const prior = (row = ingredient()) => ({
    id: row.id, ingredientId: row.id, remaining: row.quantity.toString(),
    reserved: row.reserved.toString(), version: String(row.rowVersion + 1)
});
const read = row => analyzeInventoryPerception(row, prior(row), at);

test('PER-03/PER-10: physical 10000, expired 3000, quarantined 2000, reserved 1000 -> available 4000', () => {
    const context = read(ingredient());
    assert.equal(context.physicalQuantity, '10000');
    assert.equal(context.eligibleQuantity, '5000');
    assert.equal(context.availableQuantity, '4000');
    assert.deepEqual(context.excludedQuantityByReason, { expired: '3000', qualityHold: '2000' });
    assert.equal(context.belowThreshold, true);
    assert.equal(context.lotBreakdown.filter(batch => batch.eligible).length, 1);
    assert.equal(context.movementCursor, '42');
    assert.ok(context.warnings.includes('EXPIRED_STOCK_PRESENT'));
    assert.ok(context.warnings.includes('QUALITY_HOLD'));
    assert.equal(context.requiresRevalidation, true);
});

test('PER-01: strictly below threshold, equality not below, and zero availability', () => {
    const equal = ingredient({ minThreshold: D('4000') });
    assert.equal(read(equal).belowThreshold, false);
    const absent = ingredient({ reserved: D('0'), quantity: D('0'), batches: [] });
    assert.equal(read(absent).availableQuantity, '0');
    assert.equal(read(absent).belowThreshold, true);
});

test('PER-04: distinct FEFO lots, provenance IDs, null expiry flagged, recall excluded', () => {
    const x = ingredient({ reserved: D('0'), minThreshold: D('0'), quantity: D('9.3'), batches: [
        lot('late', '4.1', 'AVAILABLE', '2026-12-19T00:00:00.000Z'),
        lot('recall', '2.2', 'RECALLED', '2026-11-20T00:00:00.000Z'),
        lot('early', '3', 'AVAILABLE', null)
    ] });
    const result = read(x);
    assert.equal(result.availableQuantity, '7.1');
    assert.equal(result.excludedQuantityByReason.qualityHold, '2.2');
    assert.deepEqual(result.lotBreakdown.map(b => b.id), ['recall', 'late', 'early']);
    assert.equal(result.lotBreakdown[0].eligible, false);
    assert.ok(result.warnings.includes('UNKNOWN_EXPIRY_LOT'));
});

test('PER-07: aggregate mismatch and reservations in ineligible stock fail closed', () => {
    const mismatch = ingredient({ quantity: D('9999') });
    assert.throws(() => read(mismatch), /ANOMALOUS_INVENTORY/);
    const overReserved = ingredient({ reserved: D('6000') });
    assert.throws(() => read(overReserved), /ANOMALOUS_INVENTORY/);
    const negative = ingredient({ batches: [lot('bad', '-1', 'AVAILABLE')] });
    assert.throws(() => read(negative), /ANOMALOUS_INVENTORY/);
});

test('PER-09: rowVersion/physical/reservation change between two reads is stale context', () => {
    const row = ingredient();
    const earlier = prior(row);
    for (const changed of [
        ingredient({ rowVersion: 7 }),
        ingredient({ quantity: D('10001') }),
        ingredient({ reserved: D('1001') })
    ]) assert.throws(() => analyzeInventoryPerception(changed, earlier, at), /STALE_CONTEXT/);
});

test('Decimal quantities preserve exact 0.1 + 0.2 without JS float rounding', () => {
    const x = ingredient({ quantity: D('0.3'), reserved: D('0.1'), minThreshold: D('0.2'),
        batches: [lot('small-1', '0.1', 'AVAILABLE'), lot('small-2', '0.2', 'AVAILABLE')] });
    const context = read(x);
    assert.equal(context.eligibleQuantity, '0.3');
    assert.equal(context.availableQuantity, '0.2');
    assert.equal(context.belowThreshold, false);
});
