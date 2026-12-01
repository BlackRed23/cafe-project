'use strict';
// JWT-authenticated LOOPBACK CONTRACT test. Express handlers emulate the exact
// existing Backend READ DTOs; NO Prisma/real Postgres E2E is claimed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { createAuthMiddleware, requireRole } = require('../../api/src/modules/auth/auth.middleware');
const { createPurchasingHttpReadAuthority } = require('../src/integrations/backend/purchasing-read');
const { evaluatePurchasing } = require('../src/workflows/purchasing/purchasing.service');

const secret = 'PUR_SESSION_F_TEST_ONLY_JWT';
const time = new Date('2026-11-20T10:00:00.000Z');
const ts = '2026-11-20T09:59:30.000Z';
const identity = { id: 'admin', role: 'ADMIN' };
const users = new Map([['admin', { id: 'admin', role: 'ADMIN', email: 'admin@example.invalid' }],
    ['staff', { id: 'staff', role: 'STAFF', email: 'staff@example.invalid' }]]);
let server, origin, calls = [], writes = 0, backendAvailable = true, sourceVersion = 4,
    sourceAvailable = 50, sourceBaseUnit = 'ml';
const token = (id, role) => jwt.sign({ id, role }, secret, { expiresIn: '10m' });
const auth = createAuthMiddleware({ verifyAuthToken: t => jwt.verify(t, secret),
    getCurrentUser: async id => {
        const account = users.get(id);
        if (!account) throw Error('UNKNOWN_ACTOR');
        return account;
    } });
before(async () => {
    const app = express();
    app.use((req, res, next) => {
        calls.push(req.method + ' ' + req.path);
        if (req.method !== 'GET') writes++;
        if (!backendAvailable) return res.status(503).json({ success: false });
        next();
    });
    app.get('/api/auth/me', auth, (req, res) => res.json(users.get(req.user.id)));
    app.get('/api/ingredients/:id', auth, requireRole(['ADMIN','STAFF']), (req, res) =>
        res.json({ success: true, data: { id: req.params.id, baseUnit: sourceBaseUnit,
            quantity: 100, reserved: 10, minThreshold: 80, rowVersion: sourceVersion, isActive: true } }));
    app.get('/api/ingredients/:id/batches', auth, requireRole(['ADMIN','STAFF']), (req, res) =>
        res.json({ success: true, data: { evaluatedAt: ts,
            ingredient: { physicalQuantity: 100, reservedQuantity: 10, usableQuantity: 60,
                availableQuantity: 50 }, batches: [
                { id: 'lot-good', quantityRemaining: 60, qualityStatus: 'AVAILABLE',
                    expirationDate: '2026-12-01T00:00:00.000Z' },
                { id: 'lot-held', quantityRemaining: 20, qualityStatus: 'RECALLED',
                    expirationDate: '2026-12-01T00:00:00.000Z' },
                { id: 'lot-expired', quantityRemaining: 20, qualityStatus: 'AVAILABLE',
                    expirationDate: '2026-11-01T00:00:00.000Z' }
            ] } }));
    app.get('/api/agent/demand-risk/:id', auth, requireRole(['ADMIN']), (req, res) =>
        res.json({ success: true, data: { ingredientId: req.params.id, asOf: ts,
            rowVersion: sourceVersion, movementCursor: '12', availableBase: sourceAvailable,
            demand: { evidenceWindowDays: 30, observedMovements: 3, confidence: 'LOW' },
            stockoutEstimateDays: 13, incoming: [], openPurchaseRequests: [],
            openPurchaseRequestsTruncated: false, pendingStockCountItems: 0,
            codes: ['EXPIRED_STOCK_PRESENT','NON_AVAILABLE_LOT_PRESENT'],
            providerDeliveryVerified: false, policyVersionApproved: false, writesPerformed: false } }));
    server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
    console.log('PUR_HTTP_EVIDENCE=' + JSON.stringify({ methodCount: calls.length,
        readCalls: calls.filter(c => c.startsWith('GET ')).length,
        businessWrites: writes, transport: 'LOOPBACK_MOCK_JWT', postgres: 'NOT_RUN' }));
});
function input(actorId = 'admin') {
    return { contractVersion: 'PUR_INGREDIENT_V1', runId: 'http-run-one', actorId,
        ingredientId: 'milk', expectedRowVersion: 4, expectedMovementCursor: '12',
        requestedRecipeId: null };
}
function authority(bearerJwt = token('admin','ADMIN')) {
    return createPurchasingHttpReadAuthority({ baseUrl: origin,
        bearerJwt, clock: () => time });
}
test('JWT loopback real GET contracts: source reconciles, missing approved policy fails closed', async () => {
    const r = await evaluatePurchasing(input(), time, authority());
    assert.equal(r.status, 'INSUFFICIENT_EVIDENCE');
    assert.equal(r.sourceAttested, true);
    assert.equal(r.availableBase, '50');
    assert.equal(r.excludedQualityBase, '20');
    assert.equal(r.excludedExpiredBase, '20');
    assert.equal(r.readOnly, true);
    assert.equal(r.authorizedToPurchase, false);
    assert.equal(writes, 0);
});
test('STAFF remains unauthorized for protected demand-risk/purchasing authority', async () => {
    const r = await evaluatePurchasing(input('staff'), time, authority(token('staff','STAFF')));
    assert.equal(r.status, 'HOLD');
    assert.equal(r.sourceAttested, false);
});
test('forged or invalid JWT cannot authorize Purchasing', async () => {
    const r = await evaluatePurchasing(input(), time, authority('invalid.jwt.value'));
    assert.equal(r.status, 'HOLD');
});
test('source drift across GET calls fails closed before any proposal', async () => {
    sourceVersion = 5;
    try { assert.equal((await evaluatePurchasing(input(), time, authority())).status, 'HOLD'); }
    finally { sourceVersion = 4; }
});
test('tampered Backend risk available quantity fails cross-source check', async () => {
    sourceAvailable = 90;
    try { assert.equal((await evaluatePurchasing(input(), time, authority())).status, 'HOLD'); }
    finally { sourceAvailable = 50; }
});
test('Backend legacy gram base unit is canonicalized to g without changing quantity', async () => {
    sourceBaseUnit = 'gram';
    try {
        const result = await evaluatePurchasing(input(), time, authority());
        assert.equal(result.status, 'INSUFFICIENT_EVIDENCE');
        assert.equal(result.baseUnit, 'g');
        assert.equal(result.availableBase, '50');
    } finally { sourceBaseUnit = 'ml'; }
});
test('Backend 503 must HOLD: no supplier dispatch or fallback business write', async () => {
    backendAvailable = false;
    try { assert.equal((await evaluatePurchasing(input(), time, authority())).status, 'HOLD'); }
    finally { backendAvailable = true; }
    assert.equal(writes, 0);
});
test('unsupported external Backend URL rejected before touching the network', () => {
    assert.throws(() => createPurchasingHttpReadAuthority({ baseUrl: 'http://evil.example',
        bearerJwt: token('admin', 'ADMIN') }));
});
