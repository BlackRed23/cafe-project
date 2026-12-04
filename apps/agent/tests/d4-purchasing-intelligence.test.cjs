'use strict';
// Deterministic Registry BACKEND-mode fixture only. No HTTP, JWT, DB or purchasing writes.
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { buildD4Plan, evaluateD4Plan } = require('../src/workflows/planning/d4-purchasing-intelligence.ts');
const { createToolRegistry } = require('../src/tools/registry/tool-registry.ts');

function fixture() {
    const now = new Date().toISOString();
    const p = { ingredientId: 'milk-demo', baseUnit: 'ml', physicalQuantity: '12000',
        reservedQuantity: '0', eligibleQuantity: '12000', availableQuantity: '12000',
        thresholdQuantity: '15000', belowThreshold: true,
        excludedQuantityByReason: { expired: '0', qualityHold: '0' },
        lotBreakdown: [{ id: 'lot-milk', quantityRemaining: '12000',
            qualityStatus: 'AVAILABLE', expirationDate: '2099-01-01T00:00:00.000Z', eligible: true }],
        rowVersion: 5, movementCursor: '18', sourceReadAt: now,
        dataQualityStatus: 'VERIFIED', warnings: ['BELOW_THRESHOLD'], requiresRevalidation: true,
        pendingStocktakes: 1 };
    const stocktake = { ingredientId: 'milk-demo', stocktakeId: 'stocktake-milk',
        stocktakeStatus: 'PENDING_APPROVAL', stocktakeRevision: 4,
        rowVersion: 5, movementCursor: '18', officialBase: '12000',
        hypotheticalBase: '9000', observedVarianceBase: '-3000', targetBase: '15000',
        baseUnit: 'ml', entryRevisions: [{ batchId: 'lot-milk', revision: 1, observedCursor: '18' }],
        sourceDigest: 'a'.repeat(64) };
    const context = { actorId: 'admin-milk', perception: p,
        demandDailyBase: '5000', leadTimeDays: 2, safetyStockBase: '5000',
        stocktake, incomingBase: '0', activePurchaseRequests: 0,
        purchaseOrderIds: [], supplierShelfLifeDays: 14,
        provenance: { source: 'GRAPH_AUTHENTICATED_BACKEND', verifiedAt: now,
            rowVersion: 5, movementCursor: '18', demandBasis: 'OBSERVED_ORDER_CONSUME',
            demandRecords: 30, policyRef: 'policy-milk' }, now };
    const output = {
        getIngredientAvailability: { ingredientId: 'milk-demo', baseUnit: 'ml',
            quantity: 12000, reserved: 0, available: 12000, active: true, rowVersion: 5 },
        getIngredientBatches: { ingredientId: 'milk-demo', baseUnit: 'ml',
            batches: [{ id: 'lot-milk', quantityRemaining: 12000,
                expirationDate: '2099-01-01T00:00:00.000Z', receivedAt: now }] },
        findIngredientSuppliers: [{ supplierId: 'supplier-milk', ingredientId: 'milk-demo',
            purchaseUnit: 'bottle', conversionQuantity: 1000, baseUnit: 'ml', pricePerBaseUnit: 0.02 }],
        calculateReorderQuantity: { ingredientId: 'milk-demo', supplierId: 'supplier-milk',
            baseUnit: 'ml', quantity: 3000, packs: 3, purchaseUnit: 'bottle',
            conversionQuantity: 1000, minOrderQuantity: 2,
            aggregateAvailable: 12000, eligibleStock: 12000, usableStock: 12000,
            unknownExpiryStock: 0, observedConsumption: 150000, dailyConsumption: 5000,
            demandRecords: 30, demandBasis: 'OBSERVED_ORDER_CONSUME',
            demandFrom: new Date(Date.parse(now) - 30 * 86400000).toISOString(), demandTo: now,
            targetStock: 15000, planningDays: 2, leadTimeDays: 2, safetyDays: 1,
            ingredientVersion: 5, supplierUpdatedAt: now, capturedAt: now,
            settingsSource: 'DATABASE', estimatedCost: '60.00',
            policyVersion: 'OBSERVED_CONSUMPTION_V1',
            reservationPolicy: 'ALL_RESERVED_FROM_ELIGIBLE', priceKind: 'REFERENCE' },
        getStocktakeStatus: { source: 'PUBLIC_BUSINESS_STOCKTAKE_API', stocktakeId: 'stocktake-milk',
            ingredientId: 'milk-demo', status: 'PENDING_APPROVAL', revision: 4,
            checkedAt: now, pendingApproval: true, uncountedLots: 0,
            unapprovedVariances: [{ batchId: 'lot-milk', varianceBase: '-3000.000',
                observedCursor: '18', openingCursor: '18',
                qualityAtOpen: 'AVAILABLE', qualityCurrent: 'AVAILABLE' }],
            warnings: [], requiresFreshRead: true, createsAdjustment: false,
            grantsApproval: false, decision: 'REVIEW_ONLY' },
        getInboundPurchaseOrder: { source: 'PUBLIC_BUSINESS_PO_AND_LOT_APIS',
            purchaseOrderId: 'po-milk', purchaseRequestId: 'pr-milk', ingredientId: 'milk-demo',
            purchaseOrderStatus: 'PARTIALLY_RECEIVED', checkedAt: now, updatedAt: now,
            pendingBase: '2000', observedReceivedBase: '1000',
            inboundConsideration: 'REVIEW_UNVERIFIED', supplierExternallyVerified: false,
            goodsReceipts: [{ receiptId: 'receipt-milk', status: 'CONFIRMED',
                linkedBatchIds: ['lot-milk'] }],
            provenanceChecked: true, warnings: [], requiresFreshRead: true,
            contributesToPhysicalStock: false, createsPurchaseOrder: false,
            decision: 'REVIEW_ONLY' }
    };
    let writes = 0;
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (actor !== 'admin-milk' || !['inventory.read','supplier.read','purchase.plan','purchase.read'].includes(permission)) {
                throw new Error('FORBIDDEN');
            }
        },
        availability: async () => output.getIngredientAvailability,
        batches: async () => output.getIngredientBatches,
        suppliers: async () => output.findIngredientSuppliers,
        reorder: async () => output.calculateReorderQuantity,
        stocktake: async () => output.getStocktakeStatus,
        inbound: async () => output.getInboundPurchaseOrder,
    }, 'BACKEND');
    const observations = async plan => {
        const results = {};
        for (const step of plan.steps) {
            results[step.id] = await registry.dispatch(context.actorId, step.tool, step.input, step.version);
        }
        return results;
    };
    return { context, output, registry, observations, get writes() { return writes; } };
}

test('D4 context selects actual Registry capabilities by goal and pending stocktake', async () => {
    const f = fixture();
    const before = structuredClone(f.context);
    const plan = buildD4Plan(f.context, f.registry.capabilities());
    assert.equal(plan.status, 'READY');
    assert.deepEqual(plan.steps.map(s => s.tool), [
        'getIngredientAvailability', 'getIngredientBatches', 'getStocktakeStatus',
        'findIngredientSuppliers', 'calculateReorderQuantity']);
    assert.equal(plan.steps[1].dependsOn[0], plan.steps[0].id);
    assert.equal(plan.steps.every(s => s.version === '1.0.0'), true);
    const result = evaluateD4Plan(f.context, plan, await f.observations(plan));
    assert.deepEqual(result.confirmed, {
        stockBase: '12000', targetBase: '15000', shortageBase: '3000',
        purchasePacks: 3, purchaseBase: '3000' });
    assert.deepEqual(result.hypothetical, {
        stockBase: '9000', targetBase: '15000', shortageBase: '6000',
        purchasePacks: 6, purchaseBase: '6000' });
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes('PENDING_STOCKTAKE_HUMAN_REVIEW'));
    assert.equal(result.verifiedTools.length, 5);
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(result.authorizedToApprove, false);
    assert.equal(result.businessExecution, 'HELD_POLICY');
    assert.equal(f.writes, 0);
    assert.deepEqual(f.context, before);
});

test('Missing provenance, unbound capability and forged perception must HOLD before dispatch', () => {
    const f = fixture();
    assert.equal(buildD4Plan({ ...f.context, provenance: undefined }, f.registry.capabilities()).status, 'HOLD');
    const partial = buildD4Plan(f.context, f.registry.capabilities().filter(c => c.name !== 'getStocktakeStatus'));
    assert.equal(partial.status, 'HOLD');
    assert.ok(partial.steps.some(s => s.tool === 'getIngredientAvailability'));
    assert.ok(!partial.steps.some(s => s.tool === 'getStocktakeStatus'));
    assert.equal(buildD4Plan({ ...f.context, perception: { ...f.context.perception,
        availableQuantity: '14000' } }, f.registry.capabilities()).status, 'HOLD');
    assert.equal(buildD4Plan(f.context, f.registry.capabilities().map(c => ({ ...c, mode: 'MOCK' }))).steps.length, 0);
});

test('missing inbound PO list is not a duplicate inbound source', () => {
    const f = fixture();
    const { purchaseOrderIds: _missing, ...withoutPOs } = f.context;
    for (const context of [withoutPOs, { ...f.context, purchaseOrderIds: [] }]) {
        const plan = buildD4Plan(context, f.registry.capabilities());
        assert.equal(plan.reasons.includes('DUPLICATE_INBOUND_SOURCE'), false);
        assert.equal(plan.steps.some(s => s.tool === 'getInboundPurchaseOrder'), false);
    }
    const duplicate = buildD4Plan({ ...f.context,
        purchaseOrderIds: ['po-milk', 'po-milk'] }, f.registry.capabilities());
    assert.equal(duplicate.status, 'HOLD');
    assert.ok(duplicate.reasons.includes('DUPLICATE_INBOUND_SOURCE'));
});

test('live missing provenance still records pending-stocktake HOLD reason without calculating demand', async () => {
    const f = fixture();
    const context = { ...f.context, provenance: undefined,
        demandDailyBase: '0', safetyStockBase: '0' };
    const plan = buildD4Plan(context, f.registry.capabilities());
    const result = evaluateD4Plan(context, plan, await f.observations(plan));
    assert.equal(result.status, 'HOLD');
    assert.equal(result.confirmed, null);
    assert.equal(result.hypothetical, null);
    assert.ok(result.reasons.includes('PENDING_STOCKTAKE_HUMAN_REVIEW'));
    assert.ok(result.reasons.includes('TRUSTED_PROVENANCE_MISSING_OR_STALE'));
    assert.equal(result.authorizedToPurchase, false);
});

test('missing bound Reorder/Stocktake preserves usable read evidence but cannot recommend', async () => {
    const f = fixture();
    const limited = f.registry.capabilities().filter(c =>
        !['calculateReorderQuantity','getStocktakeStatus'].includes(c.name));
    const plan = buildD4Plan(f.context, limited);
    assert.equal(plan.status, 'HOLD');
    assert.deepEqual(plan.steps.map(s => s.tool), [
        'getIngredientAvailability','getIngredientBatches','findIngredientSuppliers']);
    const decision = evaluateD4Plan(f.context, plan, await f.observations(plan));
    assert.deepEqual(decision.verifiedTools, plan.steps.map(s => s.tool));
    assert.equal(decision.status, 'HOLD');
    assert.equal(decision.confirmed.shortageBase, '3000');
    assert.equal(decision.hypothetical.shortageBase, '6000');
    assert.equal(decision.confirmed.purchaseBase, null);
    assert.equal(decision.hypothetical.purchasePacks, null);
    assert.equal(decision.authorizedToPurchase, false);
});

test('stale Registry version or changed stocktake revision fails closed', async () => {
    const f = fixture();
    const plan = buildD4Plan(f.context, f.registry.capabilities());
    const results = await f.observations(plan);
    results[plan.steps[0].id].output.rowVersion++;
    assert.equal(evaluateD4Plan(f.context, plan, results).status, 'HOLD');
    assert.ok(evaluateD4Plan(f.context, plan, results).reasons.includes('PER_REGISTRY_STALE_CONTEXT'));
    results[plan.steps[0].id].output.rowVersion--;
    const altered = { ...f.context, stocktake: { ...f.context.stocktake, stocktakeRevision: 10 } };
    assert.ok(evaluateD4Plan(altered, plan, results).reasons.includes('STOCKTAKE_BACKEND_EVIDENCE_MISMATCH'));
});

test('one transient failure returns bounded read retry, not a purchase authorization', async () => {
    const f = fixture();
    const plan = buildD4Plan(f.context, f.registry.capabilities());
    const results = await f.observations(plan);
    const key = plan.steps.find(s => s.tool === 'findIngredientSuppliers').id;
    results[key] = { ok: false, error: 'TIMEOUT', evidence: {
        ...results[key].evidence, status: 'FAILED', validated: false, attempts: 1 } };
    const result = evaluateD4Plan(f.context, plan, results);
    assert.equal(result.status, 'HOLD');
    assert.equal(result.confirmed.shortageBase, '3000');
    assert.equal(result.confirmed.purchasePacks, null);
    assert.equal(result.replan.step.id, key);
    assert.equal(result.replan.maxRetries, 1);
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(evaluateD4Plan(f.context, { ...plan, replanCount: 1 }, results).replan, null);
});

test('supplier pack/MOQ and expiry cap affect recommendation without writing', async () => {
    const f = fixture();
    f.output.calculateReorderQuantity.minOrderQuantity = 5;
    const plan = buildD4Plan(f.context, f.registry.capabilities());
    const recommended = evaluateD4Plan(f.context, plan, await f.observations(plan));
    assert.equal(recommended.confirmed.purchasePacks, 5);
    assert.equal(recommended.confirmed.purchaseBase, '5000');
    assert.equal(recommended.hypothetical.purchasePacks, 6);
    const shortShelf = { ...f.context, supplierShelfLifeDays: 1 };
    const risk = evaluateD4Plan(shortShelf, plan, await f.observations(plan));
    assert.ok(risk.reasons.includes('EXPIRY_SURPLUS_RISK'));
    assert.equal(risk.status, 'HOLD');
});

test('Backend reorder horizon disagreement cannot authorize a conflicting D4 purchase quantity', async () => {
    const f = fixture();
    f.output.calculateReorderQuantity.targetStock = 55000;
    const plan = buildD4Plan(f.context, f.registry.capabilities());
    const result = evaluateD4Plan(f.context, plan, await f.observations(plan));
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes('REORDER_TARGET_POLICY_MISMATCH'));
    assert.equal(result.confirmed.shortageBase, '3000');
    assert.equal(result.hypothetical.shortageBase, '6000');
    assert.equal(result.confirmed.purchasePacks, null);
    assert.equal(result.supplier, null);
    assert.equal(result.authorizedToPurchase, false);
});

test('outstanding PR and unverified inbound cannot inflate official stock', async () => {
    const f = fixture();
    const context = { ...f.context, incomingBase: '2000', activePurchaseRequests: 1 };
    const plan = buildD4Plan(context, f.registry.capabilities());
    assert.equal(plan.status, 'HOLD');
    assert.ok(plan.reasons.includes('INBOUND_SOURCE_MISSING'));
    assert.ok(plan.steps.length >= 3);
});

test('BACKEND policy attested + supplier UNKNOWN yields draft review candidate, never purchase authority', async () => {
    const f = fixture();
    const context = {
        ...f.context,
        perception: { ...f.context.perception, pendingStocktakes: 0 },
        stocktake: null,
        supplierShelfLifeDays: null,
        supplierAvailability: {
            supplierId: 'supplier-milk', status: 'UNKNOWN',
            source: 'BACKEND_SUPPLIER_ELIGIBILITY', checkedAt: f.context.now
        },
        reorderPolicy: {
            targetStock: '15000', dailyConsumption: '5000', demandRecords: 30,
            supplierId: 'supplier-milk', policyVersion: 'OBSERVED_CONSUMPTION_V1',
            settingsSource: 'DATABASE', planningPeriod: 'CUSTOM', planningDays: 2, safetyDays: 1,
            policyUpdatedAt: f.context.now
        }
    };
    const plan = buildD4Plan(context, f.registry.capabilities());
    assert.equal(plan.status, 'READY');
    const result = evaluateD4Plan(context, plan, await f.observations(plan));
    assert.equal(result.status, 'REVIEW_CANDIDATE');
    assert.deepEqual(result.reasons, []);
    assert.equal(result.confirmed.purchasePacks, 3);
    assert.ok(result.reviewWarnings.includes('SUPPLIER_AVAILABILITY_UNKNOWN_REQUIRES_ADMIN_REVIEW'));
    assert.ok(result.reviewWarnings.includes('SUPPLIER_EXPIRY_POLICY_UNKNOWN_REQUIRES_ADMIN_REVIEW'));
    assert.equal(result.authorizedToPurchase, false);
    assert.equal(result.authorizedToApprove, false);
    assert.equal(result.businessExecution, 'HELD_POLICY');
    assert.equal(f.writes, 0);
    const unavailable = evaluateD4Plan({ ...context,
        supplierAvailability: { ...context.supplierAvailability,
            status: 'UNAVAILABLE', source: 'BACKEND_SUPPLIER_CONFIRMATION' }
    }, plan, await f.observations(plan));
    assert.equal(unavailable.status, 'HOLD');
});

test('validated inbound PO is review-only and never reduces either shortage scenario', async () => {
    const f = fixture();
    const context = { ...f.context, incomingBase: '2000', purchaseOrderIds: ['po-milk'] };
    const plan = buildD4Plan(context, f.registry.capabilities());
    assert.equal(plan.status, 'READY');
    assert.ok(plan.steps.some(s => s.tool === 'getInboundPurchaseOrder'));
    assert.ok(plan.steps.findIndex(s => s.tool === 'getInboundPurchaseOrder') <
        plan.steps.findIndex(s => s.tool === 'calculateReorderQuantity'));
    const result = evaluateD4Plan(context, plan, await f.observations(plan));
    assert.equal(result.status, 'HOLD');
    assert.ok(result.reasons.includes('INBOUND_NOT_PHYSICAL'), JSON.stringify(result.reasons));
    assert.equal(result.confirmed.stockBase, '12000');
    assert.equal(result.confirmed.shortageBase, '3000');
    assert.equal(result.hypothetical.shortageBase, '6000');
    assert.equal(result.authorizedToPurchase, false);
});
