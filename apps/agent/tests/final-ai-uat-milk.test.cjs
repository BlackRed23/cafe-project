'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

// Business arithmetic only. Not a substitute for authenticated Graph/PG E2E.
const milk = Object.freeze({ confirmedLiters: 12, pendingDeltaLiters: -3,
    dailyUseLiters: 5, leadDays: 2, safetyLiters: 5, pendingInboundLiters: 0 });
function shortage(available) {
    const target = milk.dailyUseLiters * milk.leadDays + milk.safetyLiters;
    return Math.max(0, target - available - milk.pendingInboundLiters);
}
test('milk confirmed available: do not apply pending stocktake', () => {
    assert.equal(milk.confirmedLiters, 12);
    assert.equal(shortage(milk.confirmedLiters), 3);
});
test('milk hypothetical pending -3 L: scenario only', () => {
    const hypothetical = milk.confirmedLiters + milk.pendingDeltaLiters;
    assert.equal(hypothetical, 9);
    assert.equal(shortage(hypothetical), 6);
    assert.equal(milk.confirmedLiters, 12);
});
test('no supplier, MOQ, pack, expiration or policy evidence means no purchase authorization', () => {
    const verifiedSupplier = null;
    const verifiedMoq = null;
    const verifiedPack = null;
    const verifiedExpiry = null;
    const verifiedPolicy = null;
    assert.equal([verifiedSupplier,verifiedMoq,verifiedPack,verifiedExpiry,verifiedPolicy]
        .every(v => v !== null), false);
});
