'use strict';
// F2 TEST FIXTURE SETUP ONLY. Never point at shared cafedb or modify existing users.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PrismaClient } = require('@prisma/client');

const dbUrl = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(dbUrl.hostname, '127.0.0.1');
assert.equal(dbUrl.port, '55452');
assert.equal(dbUrl.pathname, '/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED, 'YES');
const runId = process.env.PUR_F2_RUN_ID;
assert.match(runId || '', /^PUR-F2-20261120-[A-Za-z0-9-]{8,60}$/);
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2';
fs.mkdirSync(reportRoot, { recursive: true });
const db = new PrismaClient();

async function main() {
    const [identity] = await db.$queryRaw`SELECT current_database() AS name,
      (SELECT oid::int FROM pg_database WHERE datname=current_database()) AS oid`;
    assert.equal(identity.name, 'pur_f2_20261120');
    assert.equal(identity.oid, 16384);
    const initial = {
        user: await db.user.count(), ingredient: await db.ingredient.count(),
        purchaseRequest: await db.purchaseRequest.count(),
        purchaseOrder: await db.purchaseOrder.count(), goodsReceipt: await db.goodsReceipt.count(),
        inventoryTransaction: await db.inventoryTransaction.count()
    };
    assert.ok(Object.values(initial).every(n => n === 0),
        'F2 actor bootstrap requires unused, empty isolated DB');
    const actors = {};
    for (const role of ['ADMIN', 'STAFF']) {
        const user = await db.user.create({
            data: { email: `${runId.toLowerCase()}-${role.toLowerCase()}@example.invalid`,
                name: `PUR F2 synthetic ${role}`, role, isActive: true },
            select: { id: true, email: true, role: true, isActive: true }
        });
        actors[role] = user;
    }
    const after = { user: await db.user.count(), ingredient: await db.ingredient.count(),
        purchaseRequest: await db.purchaseRequest.count(),
        purchaseOrder: await db.purchaseOrder.count(), goodsReceipt: await db.goodsReceipt.count(),
        inventoryTransaction: await db.inventoryTransaction.count() };
    assert.equal(after.user, 2);
    assert.ok(['ingredient','purchaseRequest','purchaseOrder','goodsReceipt','inventoryTransaction']
        .every(k => after[k] === 0));
    const evidence = { runId, database: identity, stage: 'TEST_ACTOR_FIXTURE_ONLY',
        before: initial, after, actors, businessWrites: 0, privilegedActorUse: 'JWT_LOGIN_TEST_ONLY' };
    fs.writeFileSync(`${reportRoot}/F2-ACTOR-BOOTSTRAP.json`, JSON.stringify(evidence, null, 2));
    console.log('F2_ACTOR_BOOTSTRAP=' + JSON.stringify(evidence));
}
main().catch(e => { console.error('F2_SEED_FAILED', e.message);process.exitCode = 2; })
    .finally(async () => db.$disconnect());
