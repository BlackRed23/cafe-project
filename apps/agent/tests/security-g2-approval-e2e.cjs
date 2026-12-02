'use strict';
/**
 * SEC-G2: Real signed JWT -> Backend approval/execute HTTP -> Prisma -> G2 PG.
 * Explicit opt-in only, NOT *.test.cjs (general npm test must remain no-write).
 * Creates one APPROVED PurchaseRequest ONLY in the verified G2 isolated DB,
 * after a real ADMIN approval; never PO/supplier email/payment.
 */
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const ROOT = path.resolve(__dirname, '../../..');
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/security';
const dbName = 'g2_sec_20261120_37c52624';
const dbOid = 56401;
if (process.env.SEC_G2_DB_CONFIRMED !== 'YES' ||
    process.env.SEC_G2_APPROVAL_WRITE_CONFIRMED !== 'YES')
    throw new Error('SEC_G2_APPROVAL_WRITE_NOT_AUTHORIZED');
require('dotenv').config({ path: path.join(ROOT, 'apps/api/.env'), quiet: true });
const url = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(url.pathname, '/cafedb');
assert.equal(url.port, '5433');
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
url.hostname = '127.0.0.1';
url.pathname = '/' + dbName;
process.env.DATABASE_URL = url.toString();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(36).toString('base64url');
process.env.AGENT_INTERNAL_TOKEN = randomBytes(36).toString('base64url');
process.env.ENABLE_PAYMENT_EXPIRE_CRON = 'false';
process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL = 'false';
process.env.SECURITY_DENIAL_AUDIT_ENABLED = 'YES'; // Confirmed G2 DB only.
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const express = require('express');
const { errorHandler } = require('../../api/src/common/error-handler.ts');
const { createPurchaseProposalRouter } = require('../../api/src/modules/agent/purchase-proposal.route.ts');
const { PurchaseProposalService } = require('../../api/src/modules/agent/purchase-proposal.service.ts');
const db = new PrismaClient();
const service = new PurchaseProposalService(db);
const runId = 'SEC-G2-APPROVAL-' + randomUUID();
const evidence = {
    session: 'G2', runId,
    database: { name: dbName, oid: dbOid },
    scope: 'ONLY G2 ISOLATED REAL ADMIN APPROVAL AND ONE BACKEND PR',
    externalCommunication: false, payment: false, supplierDispatch: false,
    approvalByAgent: false, requests: [], before: {}, after: {}, verdict: 'NOT_RUN',
    limitations: [
        'Runs restricted loopback Backend router, not production application bootstrap',
        'Schema-only historical ACT clone, not 15/15 Prisma migration verification',
        'HTTP listener restart is not a full process crash',
        'No actual PO supplier confirmation/payment was attempted'
    ]
};
let server, base, actors, proposal, receipt, second;
const counts = async () => ({
    user: await db.user.count(),
    supplier: await db.supplier.count(),
    ingredient: await db.ingredient.count(),
    supplierIngredient: await db.supplierIngredient.count(),
    agentPurchaseProposal: await db.agentPurchaseProposal.count(),
    agentPurchaseProposalVersion: await db.agentPurchaseProposalVersion.count(),
    agentPurchaseCommandReceipt: await db.agentPurchaseCommandReceipt.count(),
    purchaseRequest: await db.purchaseRequest.count(),
    purchaseOrder: await db.purchaseOrder.count(),
    goodsReceipt: await db.goodsReceipt.count(),
    stockCount: await db.stockCount.count(),
    inventoryTransaction: await db.inventoryTransaction.count(),
    agentLog: await db.agentLog.count()
});
async function identity() {
    const rows = await db.$queryRaw`SELECT current_database() AS name,
      (SELECT oid::int FROM pg_database WHERE datname=current_database()) AS oid,
      current_user AS actor`;
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { name: dbName, oid: dbOid, actor: 'cafedb' });
}
const listen = s => new Promise((resolve, reject) => {
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
        s.off('error', reject);
        resolve('http://127.0.0.1:' + s.address().port);
    });
});
const close = s => new Promise((resolve, reject) =>
    !s?.listening ? resolve() : s.close(e => e ? reject(e) : resolve()));
const token = name => jwt.sign({
    id: actors[name].id, role: actors[name].role, email: actors[name].email
}, process.env.JWT_SECRET, { expiresIn: '45m' });
const request = async (tag, method, subpath, bearer, body, status) => {
    const response = await fetch(base + subpath, {
        method,
        headers: {
            ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
            ...(body ? { 'content-type': 'application/json' } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(20000)
    });
    const payload = await response.json();
    evidence.requests.push({ tag, method, pathTemplate:
        subpath.replace(/\/purchase-proposals\/[^/]+\//, '/purchase-proposals/:id/'),
        status: response.status, expected: status });
    assert.equal(response.status, status, tag);
    return payload;
};
const main = async () => {
    await identity();
    evidence.before = await counts();
    actors = {};
    for (const [name, role, active] of [
        ['admin', 'ADMIN', true], ['staff', 'STAFF', true],
        ['disabled', 'ADMIN', false]
    ]) {
        actors[name] = await db.user.create({
            data: { name: 'SEC G2 isolated ' + name,
                email: runId.toLowerCase() + '-' + name + '@example.invalid',
                role, isActive: active },
            select: { id: true, email: true, role: true, isActive: true }
        });
    }
    const supplier = await db.supplier.create({
        data: { name: 'SEC G2 test-only supplier', status: 'ACTIVE' },
        select: { id: true }
    });
    const ingredient = await db.ingredient.create({
        data: { sku: 'G2SEC-' + randomUUID(), name: 'SEC G2 test-only ingredient',
            baseUnit: 'ml', quantity: '0', reserved: '0',
            minThreshold: '0', isActive: true },
        select: { id: true }
    });
    await db.supplierIngredient.create({ data: {
        supplierId: supplier.id, ingredientId: ingredient.id,
        pricePerBaseUnit: '0.1000', purchaseUnit: 'bottle',
        conversionQuantity: '1000.000', conversionTargetUnit: 'ml',
        minOrderQuantity: 1, leadTimeDays: 3
    } });
    const snapshot = {
        supplierId: supplier.id, ingredientId: ingredient.id, quantity: 1,
        unit: 'bottle', baseUnit: 'ml', unitsPerPack: '1000',
        unitPrice: '100.00', notes: 'SEC G2 test purchase only', emailContent: null
    };
    const proposalId = 'g2-' + randomUUID();
    proposal = await service.create(proposalId, snapshot);
    assert.equal(proposal.version, 1);
    assert.equal(proposal.approvedById, null);
    const ref = { version: proposal.version, contentHash: proposal.contentHash };
    const app = express();
    app.use(express.json({ limit: '40kb' }));
    app.use((req, res, next) => {
        if (!/^(GET|POST)$/.test(req.method) ||
            !/^\/api\/agent\/purchase-proposals\/[a-zA-Z0-9_-]+(?:\/(approve|execute))?$/.test(req.path))
            return res.status(403).json({ message: 'SEC_G2_OUT_OF_SCOPE' });
        next();
    });
    app.use('/api/agent', createPurchaseProposalRouter());
    app.use(errorHandler);
    server = http.createServer(app);
    base = await listen(server);
    const approvePath = '/api/agent/purchase-proposals/' + proposalId + '/approve';
    const executePath = '/api/agent/purchase-proposals/' + proposalId + '/execute';
    const initial = await counts();
    const admin = token('admin'), staff = token('staff'), disabled = token('disabled');
    await request('SEC07_ANONYMOUS_APPROVAL_DENIED', 'POST', approvePath, null, ref, 401);
    await request('SEC07_STAFF_APPROVAL_DENIED', 'POST', approvePath, staff,
        { ...ref, actorId: actors.admin.id, role: 'ADMIN' }, 403);
    await request('SEC07_DISABLED_APPROVAL_DENIED', 'POST', approvePath, disabled, ref, 403);
    const unapproved = await db.agentPurchaseProposalVersion.findUniqueOrThrow({
        where: { proposalId_version: { proposalId, version: 1 } }
    });
    assert.equal(unapproved.approvedById, null);
    assert.equal((await counts()).purchaseRequest, initial.purchaseRequest);
    await request('SEC09_STALE_REVISION_REJECTED', 'POST', approvePath, admin,
        { version: 1, contentHash: 'a'.repeat(64) }, 409);
    const approvals = await Promise.all(Array.from({ length: 4 }, (_, i) =>
        request('SEC09_CONCURRENT_ADMIN_APPROVAL_' + (i + 1),
            'POST', approvePath, admin, ref, 200)));
    assert.equal(approvals.length, 4);
    const approved = await db.agentPurchaseProposalVersion.findUniqueOrThrow({
        where: { proposalId_version: { proposalId, version: 1 } }
    });
    assert.equal(approved.approvedById, actors.admin.id);
    assert.ok(approved.approvedAt instanceof Date);
    for (const response of approvals) {
        assert.equal(response.data.approvedById, actors.admin.id);
        assert.equal(new Date(response.data.approvedAt).toISOString(), approved.approvedAt.toISOString());
    }
    receipt = { ...ref, idempotencyKey: 'g2-' + randomUUID() };
    const first = await request('SEC09_APPROVED_BACKEND_PR_EXECUTION', 'POST',
        executePath, admin, receipt, 200);
    const prId = first.data.purchaseRequest.id;
    assert.ok(prId);
    const settled = await counts();
    assert.equal(settled.purchaseRequest, initial.purchaseRequest + 1);
    assert.equal(settled.agentPurchaseCommandReceipt,
        initial.agentPurchaseCommandReceipt + 1);
    assert.equal(settled.purchaseOrder, initial.purchaseOrder);
    assert.equal(settled.goodsReceipt, initial.goodsReceipt);
    assert.equal(settled.inventoryTransaction, initial.inventoryTransaction);
    const duplicates = await Promise.all(Array.from({ length: 4 }, (_, i) =>
        request('SEC09_CONCURRENT_EXECUTE_REPLAY_' + (i + 1),
            'POST', executePath, admin, receipt, 200)));
    assert.ok(duplicates.every(r => r.data.purchaseRequest.id === prId));
    assert.equal((await counts()).purchaseRequest, settled.purchaseRequest);
    assert.equal((await counts()).agentPurchaseCommandReceipt,
        settled.agentPurchaseCommandReceipt);
    second = await service.create('g2-' + randomUUID(), snapshot);
    await request('SEC09_CROSS_PROPOSAL_KEY_CONFLICT', 'POST',
        '/api/agent/purchase-proposals/' + second.proposalId + '/execute',
        admin, { version: second.version, contentHash: second.contentHash,
            idempotencyKey: receipt.idempotencyKey }, 409);
    await close(server);
    server = http.createServer(app);
    base = await listen(server);
    const recovery = await request('SEC09_REPLAY_AFTER_HTTP_LISTENER_RESTART', 'POST',
        executePath, admin, receipt, 200);
    assert.equal(recovery.data.purchaseRequest.id, prId);
    await request('SEC09_STAFF_CANNOT_REPLAY_ADMIN_APPROVAL', 'POST',
        executePath, staff, receipt, 403);
    await identity();
    evidence.after = await counts();
    assert.equal(evidence.after.purchaseRequest, initial.purchaseRequest + 1);
    assert.equal(evidence.after.agentPurchaseCommandReceipt,
        initial.agentPurchaseCommandReceipt + 1);
    assert.equal(evidence.after.purchaseOrder, evidence.before.purchaseOrder);
    assert.equal(evidence.after.goodsReceipt, evidence.before.goodsReceipt);
    assert.equal(evidence.after.inventoryTransaction, evidence.before.inventoryTransaction);
    evidence.proposal = { id: proposalId, version: 1,
        approverId: actors.admin.id, approvedAt: approved.approvedAt,
        secondProposalCreated: true };
    evidence.approvedEffect = { purchaseRequestId: prId,
        oneBackendPR: true, oneDurableReceipt: true, noPO: true,
        noStockWrite: true, noSupplierCommunication: true };
    evidence.concurrent = { approvals: 4, purchaseReplays: 4,
        sameApprovalTimestamp: true, samePurchaseRequestId: true,
        sameIdempotencyKeyNoSecondEffect: true };
    evidence.verdict = 'E2E_PASS_SEC09_APPROVAL_EXECUTE_AND_REPLAY';
};
main().catch(error => {
    evidence.verdict = 'FAIL';
    evidence.phase = evidence.requests.at(-1)?.tag ?? 'SETUP';
    evidence.errorClass = error?.constructor?.name ?? 'Unknown';
    // No raw stack/error body may contain credentials or synthetic data.
    process.exitCode = 1;
}).finally(async () => {
    evidence.finishedAtUtc = new Date().toISOString();
    try { await close(server); } catch {}
    try { await db.$disconnect(); } catch {}
    fs.mkdirSync(reportRoot, { recursive: true });
    fs.writeFileSync(path.join(reportRoot, 'G2-APPROVAL-POSTGRESQL-EVIDENCE.json'),
        JSON.stringify(evidence, null, 2) + '\n');
    console.log('SEC_G2_APPROVAL_RESULT=' + evidence.verdict);
    console.log('SEC_G2_DB_ID=' + dbName + '/' + dbOid);
    console.log('SEC_G2_APPROVAL_REQUESTS=' + evidence.requests.length);
});
