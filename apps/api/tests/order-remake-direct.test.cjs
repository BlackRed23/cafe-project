const test = require('node:test');
const assert = require('node:assert/strict');
const { prisma } = require('@cafe-project/database');
const { requestOrderOperation } = require('../dist/modules/order/order-operations');

test('Remake rejects another staff member and excess quantity before stock mutation', async t => {
    const order = { version: 1, stockDeductedAt: new Date(), status: 'PREPARING',
        items: [{ id: 'line', consumptionStatus: 'COMMITTED', attemptType: 'SALE', quantity: 1 }],
        operations: [{ kind: 'STATUS', status: 'APPLIED', actorId: 'assigned', payload: { to: 'PREPARING' } }] };
    const transaction = prisma.$transaction;
    t.after(() => { prisma.$transaction = transaction; });
    prisma.$transaction = fn => fn({
        $queryRaw: async () => [], order: { findUnique: async () => order },
        orderOperation: { findUnique: async () => null }
    });
    const input = { kind: 'REMAKE', requestId: 'retry', expectedVersion: 1,
        originalItemId: 'line', quantity: 2, reason: 'incorrect drink' };
    for (const [id, statusCode] of [['other', 403], ['assigned', 400]]) {
        await assert.rejects(requestOrderOperation('order', input, { role: 'STAFF', id }), { statusCode });
    }
});
