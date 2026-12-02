'use strict';
/**
 * AI-LN scoped read-side CONTRACT tests only.
 * This file uses an injected evidence port: no HTTP/JWT, PostgreSQL, LangGraph,
 * durable checkpoint, PR/PO creation or approval is represented as E2E.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { assessAiLnReadOnly } = require('../src/integrations/backend/cross-business.ts');
const NOW = new Date('2026-11-20T10:00:00.000Z');
const AT = '2026-11-20T09:59:00.000Z';
let seq = 0;
const evidence = [];

function fixture() {
    const runId = 'ln-contract-' + ++seq;
    return {
        input: { contractVersion: 'PUR_INGREDIENT_V1', runId,
            actorId: 'admin', ingredientId: 'milk', expectedRowVersion: 4,
            expectedMovementCursor: '12', requestedRecipeId: null },
        proof: { runId, actorId: 'admin', actorRole: 'ADMIN', ingredientId: 'milk',
            verifiedAt: AT, evidenceRef: 'backend-read-milk',
            perception: { ingredientId: 'milk', baseUnit: 'ml', physicalQuantity: '100',
                eligibleQuantity: '60', reservedQuantity: '10', availableQuantity: '50',
                thresholdQuantity: '80', belowThreshold: true,
                excludedQuantityByReason: { expired: '20', qualityHold: '20' },
                lotBreakdown: [
                    { id: 'good', quantityRemaining: '60', qualityStatus: 'AVAILABLE',
                        expirationDate: '2026-12-01T00:00:00.000Z', eligible: true },
                    { id: 'held', quantityRemaining: '20', qualityStatus: 'QUARANTINED',
                        expirationDate: '2026-12-01T00:00:00.000Z', eligible: false },
                    { id: 'expired', quantityRemaining: '20', qualityStatus: 'AVAILABLE',
                        expirationDate: '2026-11-01T00:00:00.000Z', eligible: false }
                ], rowVersion: 4, movementCursor: '12', sourceReadAt: AT,
                dataQualityStatus: 'VERIFIED',
                warnings: ['BELOW_THRESHOLD','QUALITY_HOLD','EXPIRED_STOCK_PRESENT'],
                requiresRevalidation: true },
            backendRisk: { codes: [], observations: [{
                ingredientId: 'milk', asOf: AT, rowVersion: 4, movementCursor: '12',
                availableBase: '50', projectedDaysRemaining: 13,
                forecastConfidence: 'LOW', demandWindowDays: 30,
                observedConsumptionMovements: 3, incomingPurchaseOrders: [],
                outstandingPurchaseRequests: [], outstandingPurchaseRequestsTruncated: false,
                pendingStocktakes: 0 }] },
            policy: null, recipeDemand: null, suppliers: [], inbound: [], stocktake: null }
    };
}
const incoming = () => ({ source: 'PUBLIC_BUSINESS_PO_AND_LOT_APIS',
    purchaseOrderId: 'po-one', purchaseRequestId: 'pr-one', ingredientId: 'milk',
    purchaseOrderStatus: 'PARTIALLY_RECEIVED', checkedAt: AT, updatedAt: AT,
    pendingBase: '200', observedReceivedBase: '100',
    inboundConsideration: 'REVIEW_UNVERIFIED', supplierExternallyVerified: false,
    goodsReceipts: [{ receiptId: 'gr-one', status: 'CONFIRMED',
        linkedBatchIds: ['lot-received'] }], provenanceChecked: true, warnings: [],
    requiresFreshRead: true, contributesToPhysicalStock: false,
    createsPurchaseOrder: false, decision: 'REVIEW_ONLY' });
function authority(f, transform) {
    let reads = 0;
    return { verify: async () => {
        reads++;
        const p = structuredClone(f.proof);
        if (transform) transform(p, reads);
        return p;
    }, get reads() { return reads; } };
}
async function check(id, f, expected, reason, a = authority(f)) {
    const original = structuredClone(f);
    const output = await assessAiLnReadOnly(id, f.input, a, NOW);
    assert.equal(output.caseId, id);
    assert.equal(output.status, expected);
    assert(output.reasons.includes(reason), id + ' reason ' + reason);
    assert.equal(output.readOnly, true);
    assert.equal(output.backendWriterInvoked, false);
    assert.equal(output.approvalPerformed, false);
    assert.equal(output.receiptPersisted, false);
    assert.equal(output.requiresBackendRevalidation, true);
    assert.deepEqual(f, original, 'contract assessment modified source');
    evidence.push({ id, status: output.status, reasons: output.reasons,
        sourceAttested: output.sourceAttested, readCount: a.reads,
        availableBase: output.availableBase, rowVersion: output.rowVersion,
        movementCursor: output.movementCursor, fingerprint: output.decisionFingerprint,
        evidenceLevel: 'CONTRACT_FIXTURE_ONLY', graph: 'NOT_RUN', httpJwt: 'NOT_RUN',
        postgresql: 'NOT_RUN', businessWrites: 0 });
    return output;
}
after(() => console.log('AI_LN_CONTRACT_TRACES=' + JSON.stringify(evidence)));

test('AI-LN-01 pending stocktake is never promoted to official available inventory', async () => {
    const f = fixture();
    f.proof.backendRisk.observations[0].pendingStocktakes = 1;
    const r = await check('AI-LN-01', f, 'REVIEW_REQUIRED', 'PENDING_STOCKTAKE_NOT_OFFICIAL');
    assert.equal(r.availableBase, '50');
    assert.equal(r.pendingStocktakes, 1);
});
test('AI-LN-02 confirmed ordered less received remains inbound, never physical stock', async () => {
    const f = fixture();
    f.proof.inbound.push(incoming());
    f.proof.backendRisk.observations[0].incomingPurchaseOrders.push({
        purchaseOrderId: 'po-one', unreceivedBase: '200', confirmationSource: 'ADMIN_MANUAL',
        estimatedLate: false
    });
    const r = await check('AI-LN-02', f, 'REVIEW_REQUIRED', 'OUTSTANDING_PO_NOT_PHYSICAL_STOCK');
    assert.equal(r.availableBase, '50');
    assert.equal(r.incomingUnreceivedBase, '200');
});
test('AI-LN-03 excludes expired/quality-held lots and subtracts reservations', async () => {
    const f = fixture();
    f.proof.perception.lotBreakdown[0].quantityRemaining = '40';
    f.proof.perception.lotBreakdown.push({
        id: 'expired-two', quantityRemaining: '20', qualityStatus: 'AVAILABLE',
        expirationDate: '2026-10-15T00:00:00.000Z', eligible: false
    });
    f.proof.perception.eligibleQuantity = '40';
    f.proof.perception.availableQuantity = '30';
    f.proof.perception.excludedQuantityByReason.expired = '40';
    f.proof.backendRisk.observations[0].availableBase = '30';
    const r = await check('AI-LN-03', f, 'REVIEW_REQUIRED',
        'LOTS_EXCLUDED_FROM_ELIGIBLE_STOCK');
    assert.equal(r.availableBase, '30'); // 100 physical - 40 expired (2 lots) - 20 held - 10 reserved
});
test('AI-LN-04 rising ledger demand plus estimated delay is review-only, not confirmed delivery', async () => {
    const f = fixture();
    f.proof.backendRisk.codes.push('OBSERVED_DEMAND_RISING');
    f.proof.inbound.push(incoming());
    f.proof.backendRisk.observations[0].incomingPurchaseOrders.push({
        purchaseOrderId: 'po-one', unreceivedBase: '200', confirmationSource: 'ADMIN_MANUAL',
        estimatedLate: true
    });
    await check('AI-LN-04', f, 'REVIEW_REQUIRED', 'DELIVERY_DELAY_NOT_PROVIDER_VERIFIED');
});
test('AI-LN-05 concurrent approval-like inventory mutation forces HOLD before proposal', async () => {
    const f = fixture();
    const a = authority(f, (p, read) => {
        if (read === 2) {
            p.perception.rowVersion = 5;
            p.backendRisk.observations[0].rowVersion = 5;
        }
    });
    await check('AI-LN-05', f, 'HOLD', 'BUSINESS_SOURCE_CHANGED_DURING_ANALYSIS', a);
    assert.equal(a.reads, 2);
});
test('AI-LN-06 receipt between reads forces HOLD, avoiding stale recommendation', async () => {
    const f = fixture();
    const a = authority(f, (p, read) => {
        if (read === 2) {
            p.perception.rowVersion = 5;
            p.perception.availableQuantity = '70';
            p.backendRisk.observations[0].rowVersion = 5;
            p.backendRisk.observations[0].availableBase = '70';
        }
    });
    await check('AI-LN-06', f, 'HOLD', 'BUSINESS_SOURCE_CHANGED_DURING_ANALYSIS', a);
});
test('AI-LN-07 no durable proposal writer: cannot assert two Agent runs create one proposal', async () => {
    const f = fixture();
    await check('AI-LN-07', f, 'BLOCKED_CAPABILITY',
        'DURABLE_BACKEND_PROPOSAL_WRITER_UNCONNECTED');
});
test('AI-LN-08 no durable proposal writer: checkpoint replay is not purchase idempotency', async () => {
    const f = fixture();
    await check('AI-LN-08', f, 'BLOCKED_CAPABILITY',
        'DURABLE_BACKEND_PROPOSAL_WRITER_UNCONNECTED');
});
test('AI-LN-09 rejected supplier needs authenticated rejection/alternative source', async () => {
    const f = fixture();
    await check('AI-LN-09', f, 'BLOCKED_CAPABILITY',
        'VERIFIED_SUPPLIER_REJECTION_PORT_UNAVAILABLE');
});
test('AI-LN-10 stale approval cannot authorize without execution-time policy port', async () => {
    const f = fixture();
    await check('AI-LN-10', f, 'BLOCKED_CAPABILITY',
        'EXECUTION_TIME_APPROVAL_POLICY_PORT_UNAVAILABLE');
});
test('AI-LN-11 lot total/aggregate contradiction forces HOLD without reconciliation write', async () => {
    const f = fixture();
    f.proof.perception.lotBreakdown[0].quantityRemaining = '59';
    await check('AI-LN-11', f, 'HOLD', 'INVENTORY_RECONCILIATION_FAILED');
});
test('AI-LN-12 missing exact original expected result remains requirement blocked', async () => {
    const f = fixture();
    await check('AI-LN-12', f, 'BLOCKED_REQUIREMENT',
        'USER_EXPECTED_BEHAVIOR_SOURCE_NOT_RETRIEVED');
});
test('Boundary invalid role and Backend outage fail closed with zero writes', async () => {
    const f = fixture();
    const r = await check('AI-LN-01', f, 'HOLD',
        'BACKEND_AUTHORITY_OR_STOCK_RECONCILIATION_FAILED', {
            verify: async () => { throw Error('backend unavailable'); }
        });
    assert.equal(r.sourceAttested, false);
    await check('AI-LN-03', f, 'HOLD', 'BACKEND_SCOPE_OR_FRESHNESS_UNVERIFIED',
        authority(f, p => { p.actorRole = 'STAFF'; }));
});
test('Boundary low-stock trigger must be present: pending count alone cannot label AI-LN-01', async () => {
    const f = fixture();
    f.proof.backendRisk.observations[0].pendingStocktakes = 1;
    f.proof.perception.thresholdQuantity = '30';
    f.proof.perception.belowThreshold = false;
    await check('AI-LN-01', f, 'BLOCKED_DATA', 'PENDING_STOCKTAKE_TRIGGER_ABSENT');
});
