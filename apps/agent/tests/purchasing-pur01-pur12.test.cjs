'use strict';
// Session F CONTRACT_FIXTURE_ONLY. NO Backend HTTP, Graph, Prisma or supplier writes.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { evaluatePurchasing } = require('../src/workflows/purchasing/purchasing.service.ts');
const { purchasingResultSchema, purchasingAuthorityProofSchema } = require('../src/workflows/purchasing/purchasing.schema.ts');
const NOW = new Date('2026-11-20T10:00:00.000Z');
const READ_AT = '2026-11-20T09:59:00.000Z';
const evidence = [];
let seq = 0;

function make() {
    const runId = 'pur-run-' + ++seq;
    const input = { contractVersion: 'PUR_INGREDIENT_V1', runId, actorId: 'admin',
        ingredientId: 'milk', expectedRowVersion: 4, expectedMovementCursor: '12',
        requestedRecipeId: null };
    const proof = { runId, actorId: 'admin', actorRole: 'ADMIN', ingredientId: 'milk',
        verifiedAt: READ_AT, evidenceRef: 'backend-read-milk',
        perception: { ingredientId: 'milk', baseUnit: 'ml',
            physicalQuantity: '100', eligibleQuantity: '60', reservedQuantity: '10',
            availableQuantity: '50', thresholdQuantity: '80', belowThreshold: true,
            excludedQuantityByReason: { expired: '20', qualityHold: '20' },
            lotBreakdown: [
                { id: 'lot-good', quantityRemaining: '60', qualityStatus: 'AVAILABLE',
                    expirationDate: '2026-12-01T00:00:00.000Z', eligible: true },
                { id: 'lot-held', quantityRemaining: '20', qualityStatus: 'QUARANTINED',
                    expirationDate: '2026-12-01T00:00:00.000Z', eligible: false },
                { id: 'lot-expired', quantityRemaining: '20', qualityStatus: 'AVAILABLE',
                    expirationDate: '2026-11-01T00:00:00.000Z', eligible: false }
            ], rowVersion: 4, movementCursor: '12', sourceReadAt: READ_AT,
            dataQualityStatus: 'VERIFIED', warnings: ['BELOW_THRESHOLD', 'QUALITY_HOLD', 'EXPIRED_STOCK_PRESENT'],
            requiresRevalidation: true },
        backendRisk: { codes: [], observations: [{ ingredientId: 'milk', asOf: READ_AT,
            rowVersion: 4, movementCursor: '12', availableBase: '50',
            projectedDaysRemaining: 13, forecastConfidence: 'LOW',
            demandWindowDays: 30, observedConsumptionMovements: 3,
            incomingPurchaseOrders: [], outstandingPurchaseRequests: [],
            outstandingPurchaseRequestsTruncated: false, pendingStocktakes: 0 }] },
        policy: { reference: 'policy-milk-target', source: 'DATABASE', targetStockBase: '110' },
        recipeDemand: null,
        suppliers: [{ supplierId: 'supplier-one', ingredientId: 'milk', status: 'ACTIVE',
            deleted: false, conversionTargetUnit: 'ml', purchaseUnit: 'pack',
            conversionToBase: '25', minOrderQuantity: 2,
            unitPrice: '10.00', evidenceRef: 'supplier-link-one' }],
        inbound: [], stocktake: null };
    return { input, proof };
}

const inbound = () => ({ source: 'PUBLIC_BUSINESS_PO_AND_LOT_APIS',
    purchaseOrderId: 'po-one', purchaseRequestId: 'pr-one', ingredientId: 'milk',
    purchaseOrderStatus: 'PARTIALLY_RECEIVED', checkedAt: READ_AT, updatedAt: READ_AT,
    pendingBase: '200', observedReceivedBase: '100', inboundConsideration: 'REVIEW_UNVERIFIED',
    supplierExternallyVerified: false, goodsReceipts: [{ receiptId: 'gr-one',
        status: 'CONFIRMED', linkedBatchIds: ['lot-received'] }],
    provenanceChecked: true, warnings: [], requiresFreshRead: true,
    contributesToPhysicalStock: false, createsPurchaseOrder: false, decision: 'REVIEW_ONLY' });
const stocktake = () => ({ source: 'PUBLIC_BUSINESS_STOCKTAKE_API',
    stocktakeId: 'stk-one', ingredientId: 'milk', status: 'PENDING_APPROVAL',
    revision: 2, checkedAt: READ_AT, pendingApproval: true, uncountedLots: 0,
    unapprovedVariances: [{ batchId: 'lot-good', varianceBase: '-1',
        observedCursor: '12', openingCursor: '11',
        qualityAtOpen: 'AVAILABLE', qualityCurrent: 'AVAILABLE' }],
    warnings: [], requiresFreshRead: true, createsAdjustment: false,
    grantsApproval: false, decision: 'REVIEW_ONLY' });

async function run(f, authority = { verify: async () => structuredClone(f.proof) }) {
    const before = structuredClone(f);
    const result = await evaluatePurchasing(f.input, NOW, authority);
    assert.equal(purchasingResultSchema.safeParse(result).success, true);
    assert.equal(result.readOnly, true);
    assert.equal(result.persistenceStatus, 'DECISION_ONLY');
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(result.authorizedToApprove, false);
    assert.equal(result.authorizedToPay, false);
    assert.deepEqual(f, before);
    return result;
}
function record(id, f, r, assertions) {
    evidence.push({ caseId: id, runId: f.input.runId, status: r.status,
        reasons: r.reasons, evidenceRefs: r.evidenceRefs, auditTraceId: r.auditTraceId,
        availableBase: r.availableBase, shortageBase: r.shortageBase,
        recommendedBase: r.recommendedBase, purchasePacks: r.purchasePacks,
        sourceAttested: r.sourceAttested, assertions, environment: 'CONTRACT_FIXTURE_ONLY',
        backendHTTP: 'NOT_RUN', PostgreSQL: 'NOT_RUN', graph: 'NOT_RUN', businessWrites: 0 });
}
after(() => console.log('PUR_CASE_EVIDENCE=' + JSON.stringify(evidence)));

test('PUR-01 shortage relies on eligible minus reserved; physical is not available', async () => {
    const f = make(), r = await run(f);
    assert.equal(r.status, 'RECOMMEND_PURCHASE');
    assert.equal(r.physicalBase, '100'); assert.equal(r.eligibleBase, '60');
    assert.equal(r.reservedBase, '10'); assert.equal(r.availableBase, '50');
    assert.equal(r.shortageBase, '60'); record('PUR-01', f, r, 5);
});
test('PUR-02 deterministic shortage and MOQ/pack rounding, never guessed sales', async () => {
    const f = make(), r = await run(f);
    assert.equal(r.requiredBase, '110'); assert.equal(r.purchasePacks, 3);
    assert.equal(r.recommendedBase, '75'); assert.equal(r.policyRef, 'policy-milk-target');
    record('PUR-02', f, r, 4);
});
test('PUR-03 Backend-authenticated recipe demand overrides smaller target', async () => {
    const f = make(); f.input.requestedRecipeId = 'recipe-latte';
    f.proof.recipeDemand = { recipeId: 'recipe-latte', quantityBase: '170', baseUnit: 'ml',
        source: 'AUTHORITATIVE_BACKEND_RECIPE', evidenceRef: 'recipe-calculation-latte' };
    const r = await run(f);
    assert.equal(r.shortageBase, '120'); assert.equal(r.purchasePacks, 5);
    assert.equal(r.recommendedBase, '125'); assert(r.evidenceRefs.includes('recipe-calculation-latte'));
    record('PUR-03', f, r, 4);
});
test('PUR-04 FEFO eligibility excludes expired/quarantined; forged lot is HOLD', async () => {
    const f = make(), r = await run(f);
    assert.equal(r.excludedExpiredBase, '20'); assert.equal(r.excludedQualityBase, '20');
    const forged = make(); forged.proof.perception.lotBreakdown[2].eligible = true;
    assert.equal((await run(forged)).status, 'HOLD'); record('PUR-04', f, r, 3);
});
test('PUR-05 outstanding inbound never increases physical/eligible stock', async () => {
    const f = make(); f.proof.inbound.push(inbound());
    f.proof.backendRisk.observations[0].incomingPurchaseOrders.push({
        purchaseOrderId: 'po-one', unreceivedBase: '200', confirmationSource: 'ADMIN_MANUAL', estimatedLate: false });
    const r = await run(f);
    assert.equal(r.status, 'REVIEW_REQUIRED'); assert.equal(r.incomingOutstandingBase, '200');
    assert.equal(r.receivedObservedBase, '100'); assert.equal(r.availableBase, '50');
    record('PUR-05', f, r, 4);
});
test('PUR-06 no active mapped supplier requires review, never fabricates terms', async () => {
    const f = make(); f.proof.suppliers[0].status = 'INACTIVE';
    const r = await run(f);
    assert.equal(r.status, 'REVIEW_REQUIRED'); assert(r.reasons.includes('NO_ELIGIBLE_SUPPLIER'));
    assert.equal(r.draftPreview, null); record('PUR-06', f, r, 3);
});
test('PUR-07 proposal carries source, quantity and supplier but cannot write', async () => {
    const f = make(), r = await run(f);
    assert.equal(r.status, 'RECOMMEND_PURCHASE'); assert.equal(r.sourceAttested, true);
    assert(r.evidenceRefs.includes('backend-read-milk'));
    assert(r.evidenceRefs.includes('supplier-link-one'));
    record('PUR-07', f, r, 4);
});
test('PUR-08 Backend proposal payload is preview only; no PR or approval action', async () => {
    const f = make(), r = await run(f);
    assert.deepEqual(r.draftPreview, { ingredientId: 'milk', supplierId: 'supplier-one',
        quantity: 3, unit: 'pack', baseUnit: 'ml', unitsPerPack: '25', unitPrice: '10.00' });
    assert.equal(r.persistenceStatus, 'DECISION_ONLY');
    record('PUR-08', f, r, 2);
});
test('PUR-09 even STAFF cannot approve; external ADMIN gate is required', async () => {
    const f = make(); f.proof.actorRole = 'STAFF';
    const r = await run(f);
    assert.equal(r.authorizedToApprove, false); assert.equal(r.authorizedToPurchase, false);
    assert.equal(r.nextPermittedAction, 'REQUEST_HUMAN_REVIEW');
    record('PUR-09', f, r, 3);
});
test('PUR-10 deterministic fingerprint on replay; changed source identity differs', async () => {
    const f = make(), a = await run(f), b = await run(f);
    assert.equal(a.requestFingerprint, b.requestFingerprint);
    assert.equal(a.auditTraceId, b.auditTraceId);
    const equivalentNewRun = make(), acrossRun = await run(equivalentNewRun);
    assert.equal(a.requestFingerprint, acrossRun.requestFingerprint);
    assert.notEqual(a.auditTraceId, acrossRun.auditTraceId);
    const newer = make(); newer.input.runId = f.input.runId;
    newer.proof.runId = f.input.runId;
    newer.input.expectedRowVersion = 5; newer.proof.perception.rowVersion = 5;
    newer.proof.backendRisk.observations[0].rowVersion = 5;
    assert.notEqual(a.requestFingerprint, (await run(newer)).requestFingerprint);
    record('PUR-10', f, a, 3);
});
test('PUR-11 partial PO receipt provenance is review-only; no double count', async () => {
    const f = make(); f.proof.inbound = [inbound()];
    const r = await run(f);
    assert.equal(r.status, 'REVIEW_REQUIRED'); assert.equal(r.availableBase, '50');
    assert.equal(r.receivedObservedBase, '100'); assert.equal(r.incomingOutstandingBase, '200');
    record('PUR-11', f, r, 4);
});
test('PUR-12 existing open PR means awaiting ADMIN, not duplicate automatic PR', async () => {
    const f = make(); f.proof.backendRisk.observations[0].outstandingPurchaseRequests = [
        { id: 'pr-one', status: 'PENDING', demandHashPresent: true } ];
    const r = await run(f);
    assert.equal(r.status, 'AWAITING_APPROVAL');
    assert.equal(r.nextPermittedAction, 'REVIEW_EXISTING_PURCHASE_REQUEST');
    assert.equal(r.draftPreview, null); record('PUR-12', f, r, 3);
});

test('BOUNDARY: no purchasing policy/demand evidence => INSUFFICIENT_EVIDENCE', async () => {
    const f = make(); f.proof.policy = null;
    assert.equal((await run(f)).status, 'INSUFFICIENT_EVIDENCE');
});
test('BOUNDARY: recipe request without trusted Backend quantity => INSUFFICIENT_EVIDENCE', async () => {
    const f = make(); f.input.requestedRecipeId = 'recipe-latte';
    assert.equal((await run(f)).status, 'INSUFFICIENT_EVIDENCE');
});
test('BOUNDARY: no shortage results in NO_PURCHASE_NEEDED and no draft', async () => {
    const f = make(); f.proof.perception.thresholdQuantity = '40';
    f.proof.perception.belowThreshold = false; f.proof.policy.targetStockBase = '40';
    const r = await run(f);
    assert.equal(r.status, 'NO_PURCHASE_NEEDED'); assert.equal(r.shortageBase, '0');
    assert.equal(r.draftPreview, null);
});
test('BOUNDARY: pending stocktake unapproved variance requires review', async () => {
    const f = make(); f.proof.stocktake = stocktake();
    f.proof.backendRisk.observations[0].pendingStocktakes = 1;
    assert.equal((await run(f)).status, 'REVIEW_REQUIRED');
});
test('BOUNDARY: invalid recipe unit, stale source or wrong identity HOLD', async () => {
    const a = make(); a.input.requestedRecipeId = 'recipe-one';
    a.proof.recipeDemand = { recipeId: 'recipe-one', quantityBase: '40', baseUnit: 'g',
        source: 'AUTHORITATIVE_BACKEND_RECIPE', evidenceRef: 'recipe-evidence' };
    assert.equal((await run(a)).status, 'HOLD');
    const b = make(); b.proof.verifiedAt = '2026-11-19T00:00:00.000Z';
    assert.equal((await run(b)).status, 'HOLD');
    const c = make(); c.proof.actorId = 'someone-else';
    assert.equal((await run(c)).status, 'HOLD');
});
test('BOUNDARY: no authority, invalid proof and Backend outage fail closed', async () => {
    const f = make();
    assert.equal((await run(f, undefined)).sourceAttested, true); // default fixture authority
    assert.equal((await evaluatePurchasing(f.input, NOW)).status, 'HOLD');
    assert.equal((await run(f, { verify: async () => { throw Error('backend down'); } })).status, 'HOLD');
    assert.equal((await run(f, { verify: async () => ({ ...f.proof, actorRole: 'INTRUDER' }) })).status, 'HOLD');
    assert.equal(purchasingAuthorityProofSchema.safeParse(f.proof).success, true);
});
test('BOUNDARY: missing supplier price or ambiguous suppliers do not auto-select', async () => {
    const f = make(); f.proof.suppliers[0].unitPrice = null;
    assert.equal((await run(f)).status, 'REVIEW_REQUIRED');
    const g = make(); g.proof.suppliers.push({ ...g.proof.suppliers[0], supplierId: 'supplier-two',
        evidenceRef: 'supplier-link-two' });
    assert.equal((await run(g)).status, 'REVIEW_REQUIRED');
});
test('BOUNDARY: tampered aggregate/lot and stale Backend versions HOLD', async () => {
    const f = make(); f.proof.perception.lotBreakdown[0].quantityRemaining = '59';
    assert.equal((await run(f)).status, 'HOLD');
    const g = make(); g.proof.backendRisk.observations[0].movementCursor = '13';
    assert.equal((await run(g)).status, 'HOLD');
});
test('BOUNDARY: truncated PR results HOLD, no duplicate write', async () => {
    const f = make(); f.proof.backendRisk.observations[0].outstandingPurchaseRequestsTruncated = true;
    assert.equal((await run(f)).status, 'HOLD');
});
test('BOUNDARY: PO risk and receipt outstanding quantities drift => HOLD', async () => {
    const f = make(); f.proof.inbound.push(inbound());
    f.proof.backendRisk.observations[0].incomingPurchaseOrders.push({
        purchaseOrderId: 'po-one', unreceivedBase: '199',
        confirmationSource: 'ADMIN_MANUAL', estimatedLate: false });
    const r = await run(f);
    assert.equal(r.status, 'HOLD');
    assert(r.reasons.includes('INBOUND_SNAPSHOT_INCONSISTENT'));
});
