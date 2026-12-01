'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { Prisma } = require('@cafe-project/database');
const { calculateIngredientReorder } = require('../src/common/ingredient-reorder.ts');
const D = v => new Prisma.Decimal(String(v));
const now = new Date('2026-11-20T12:00:00.000Z');
const from = new Date(now.getTime() - 30 * 86400000);
const receivedAt = new Date('2026-11-01T00:00:00.000Z');
const supplier = { supplierId: 'sup-f2', purchaseUnit: 'gói', conversionQuantity: 25,
    minOrderQuantity: 2, leadTimeDays: 1, pricePerBaseUnit: 0.1,
    updatedAt: new Date('2026-11-19T00:00:00.000Z') };
const settings = { days: 7, source: 'DATABASE' };
function sample(baseUnit = 'gram') {
    return { id: 'ingredient-f2', baseUnit, quantity: D(100), reserved: D(0),
        minThreshold: D(70), rowVersion: 4, batches: [
            { id: 'fresh', quantityRemaining: D(50), receivedAt,
                qualityStatus: 'AVAILABLE', expirationDate: new Date('2099-01-01T00:00:00.000Z') },
            { id: 'old', quantityRemaining: D(20), receivedAt,
                qualityStatus: 'AVAILABLE', expirationDate: new Date('2026-01-01T00:00:00.000Z') },
            { id: 'held', quantityRemaining: D(30), receivedAt,
                qualityStatus: 'QUARANTINED', expirationDate: new Date('2099-01-02T00:00:00.000Z') }
        ] };
}
test('F2: legacy gram and canonical g both compute same trusted purchase packs', () => {
    const gram = calculateIngredientReorder(sample('gram'), [], supplier, settings, from, now);
    const g = calculateIngredientReorder(sample('g'), [], supplier, settings, from, now);
    assert.equal(gram.baseUnit, 'gram');
    assert.equal(g.baseUnit, 'g');
    assert.equal(gram.eligibleStock, 50);
    assert.equal(gram.usableStock, 50);
    assert.equal(gram.targetStock, 70);
    assert.equal(gram.quantity, 50);
    assert.equal(gram.packs, 2);
    assert.equal(gram.conversionQuantity, 25);
    assert.equal(gram.settingsSource, 'DATABASE');
    assert.equal(gram.quantity, g.quantity);
    assert.equal(gram.packs, g.packs);
});
test('F2: recalled and quarantined stock excluded despite future expiration', () => {
    const row = sample();
    row.batches[2].qualityStatus = 'RECALLED';
    const out = calculateIngredientReorder(row, [], supplier, settings, from, now);
    assert.equal(out.aggregateAvailable, 100);
    assert.equal(out.eligibleStock, 50);
    assert.equal(out.usableStock, 50);
    assert.equal(out.quantity, 50);
    assert.equal(out.packs, 2);
});
test('F2: wrong base unit remains rejected and no invented fallback is used', () => {
    const row = sample('boxes');
    assert.throws(() => calculateIngredientReorder(row, [], supplier, settings, from, now),
        /Unsupported planning snapshot/);
});
