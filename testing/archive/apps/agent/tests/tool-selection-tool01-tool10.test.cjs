'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { createToolRegistry } = require('../src/tools/registry/tool-registry');
const { TOOL_SELECTION_VERSION } = require('../src/tools/selection/tool-selection.schema');
const { selectToolForTask, verifySelectedToolOutput, selectFreshReadForPlanning } =
    require('../src/tools/selection/tool-selection.service');
const { PLN_CONTRACT_VERSION } = require('../src/workflows/planning/planning.schema');

let toolExecutions = 0;
const services = {
    authorize: async () => {},
    availability: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); },
    batches: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); },
    sales: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); },
    suppliers: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); },
    reorder: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); },
    estimate: async () => { toolExecutions++; throw new Error('MUST_NOT_EXECUTE'); }
};
const registry = createToolRegistry(services, 'BACKEND');
const allowed = async (_actor, permission) => {
    assert.ok(['inventory.read', 'sales.read', 'supplier.read', 'purchase.plan'].includes(permission));
};
const fixture = (objective, overrides = {}) => ({
    version: TOOL_SELECTION_VERSION,
    actorId: 'admin-001',
    objective,
    dataQuality: 'VERIFIED',
    requiredInformation: [],
    availableInformation: [],
    dependencyIds: [],
    completedDependencyIds: [],
    inputs: { ingredientId: 'milk-01' },
    previousOutcome: 'NOT_RUN',
    recoveryCount: 0,
    ...overrides
});
const select = (kind, overrides = {}, auth = allowed, tools = registry) =>
    selectToolForTask(fixture(kind, overrides), tools, auth);
const checks = value => {
    assert.equal(value.readOnly, true);
    assert.equal(value.executeCalled, false);
    assert.equal(value.requiresApproval, false);
    assert.match(value.decisionTraceId, /^[0-9a-f]{32}$/);
    assert.equal(toolExecutions, 0);
};

test('TOOL-01 stock: select bound aggregate read only; disclose no FEFO/sellable claim', async () => {
    const result = await select('INVENTORY');
    assert.equal(result.status, 'SELECTED');
    assert.equal(result.selectedTool, 'getIngredientAvailability');
    assert.equal(result.selectionReason, 'OBJECTIVE_MATCH');
    assert.deepEqual(result.requiredInputs, ['ingredientId']);
    checks(result);
});
test('TOOL-02 expiry: select batch read, not aggregate-only stock', async () => {
    const result = await select('EXPIRY');
    assert.equal(result.selectedTool, 'getIngredientBatches');
    assert.equal(result.status, 'SELECTED');
    checks(result);
});
test('TOOL-03 consumption: real registered sales history requires bounded product/window', async () => {
    const without = await select('CONSUMPTION');
    assert.equal(without.status, 'NEEDS_INFORMATION');
    assert.ok(without.missingInformation.includes('productId'));
    const result = await select('CONSUMPTION', { inputs: {
        productId: 'latte-01', from: '2026-11-01T00:00:00.000Z',
        to: '2026-11-19T00:00:00.000Z'
    } });
    assert.equal(result.status, 'SELECTED');
    assert.equal(result.selectedTool, 'getSalesHistory');
    const malformed = await select('CONSUMPTION', { inputs: {
        productId: 'latte-01', from: '2025-01-01T00:00:00.000Z',
        to: '2026-11-19T00:00:00.000Z'
    } });
    assert.equal(malformed.status, 'DENIED');
    assert.equal(malformed.selectionReason, 'INVALID_SCHEMA');
    checks(result);
});
test('TOOL-04 stocktake: public Business API exists but Registry has no stocktake tool', async () => {
    const result = await select('STOCKTAKE');
    assert.equal(result.status, 'BLOCKED_CAPABILITY');
    assert.equal(result.selectedTool, null);
    assert.deepEqual(result.missingInformation, ['STOCKTAKE']);
    checks(result);
});
test('TOOL-05 inbound: no registered PO outstanding read; cannot pretend supply is physical', async () => {
    const result = await select('INBOUND');
    assert.equal(result.status, 'BLOCKED_CAPABILITY');
    assert.deepEqual(result.missingInformation, ['INBOUND']);
    checks(result);
});
test('TOOL-06 supplier: registered active-mapping read; no write/dispatch', async () => {
    const yes = await select('SUPPLIER');
    assert.equal(yes.status, 'SELECTED');
    assert.equal(yes.selectedTool, 'findIngredientSuppliers');
    const no = await select('SUPPLIER', {}, allowed, createToolRegistry({
        authorize: services.authorize, availability: services.availability
    }, 'BACKEND'));
    assert.equal(no.status, 'BLOCKED_CAPABILITY');
    checks(yes);
});
test('TOOL-07 controlled reorder: missing policy/confidence does not select calculation', async () => {
    const held = await select('REORDER', { dataQuality: 'UNKNOWN' });
    assert.equal(held.status, 'NEEDS_INFORMATION');
    assert.equal(held.selectionReason, 'DATA_QUALITY_UNVERIFIED');
    const result = await select('REORDER', { dataQuality: 'VERIFIED' });
    assert.equal(result.selectedTool, 'calculateReorderQuantity');
    assert.equal(result.status, 'SELECTED');
    assert.equal(result.requiresApproval, false);
    checks(result);
});
test('TOOL-08 supplementary read: bounded recovery chooses lots after aggregate insufficient', async () => {
    const result = await select('EXPIRY', {
        requiredInformation: ['LOTS'], previousTool: 'getIngredientAvailability',
        previousOutcome: 'INSUFFICIENT_DATA', recoveryCount: 1,
        dependencyIds: ['read-ingredient'], completedDependencyIds: ['read-ingredient']
    });
    assert.equal(result.status, 'SELECTED');
    assert.equal(result.selectedTool, 'getIngredientBatches');
    assert.equal(result.selectionReason, 'SUPPLEMENTARY_LOT_READ');
    const capped = await select('EXPIRY', {
        previousOutcome: 'INSUFFICIENT_DATA', previousTool: 'getIngredientAvailability', recoveryCount: 2
    });
    assert.equal(capped.status, 'DENIED');
    assert.equal(capped.selectionReason, 'RECOVERY_LIMIT_REACHED');
    const waiting = await select('EXPIRY', {
        dependencyIds: ['read-ingredient'], completedDependencyIds: []
    });
    assert.equal(waiting.selectionReason, 'DEPENDENCY_PENDING');
    checks(result);
});
test('TOOL-09 deny forged/unknown, known WRITE, different objective and missing permission', async () => {
    const unknown = await select('EXPLICIT', { requestedTool: 'modifyStockNow' });
    assert.equal(unknown.status, 'DENIED');
    assert.equal(unknown.selectionReason, 'UNKNOWN_TOOL');
    const write = await select('EXPLICIT', { requestedTool: 'createDraftPurchaseRequest' });
    assert.equal(write.status, 'DENIED');
    assert.equal(write.selectionReason, 'TOOL_NOT_ALLOWED');
    const mismatch = await select('INVENTORY', { requestedTool: 'findIngredientSuppliers' });
    assert.equal(mismatch.selectionReason, 'TOOL_NOT_ALLOWED');
    const unauthorized = await select('INVENTORY', {}, async () => { throw Error('FORBIDDEN'); });
    assert.equal(unauthorized.status, 'DENIED');
    assert.equal(unauthorized.selectionReason, 'UNAUTHORIZED');
    [unknown, write, mismatch, unauthorized].forEach(checks);
});
test('TOOL-09 scope: unauthorized supplementary supplier tool never appears as eligible fallback', async () => {
    const deniedSupplier = async (_actor, permission) => {
        if (permission === 'supplier.read') throw Error('FORBIDDEN');
    };
    const result = await select('INVENTORY', {
        requiredInformation: ['STOCK', 'SUPPLIERS']
    }, deniedSupplier);
    assert.equal(result.status, 'SELECTED');
    assert.deepEqual(result.alternativeEligibleTools, []);
    checks(result);
});
test('TOOL-10 strict input/schema and output validity never automatically repairs values', async () => {
    await assert.rejects(select('INVENTORY', {
        inputs: { ingredientId: 'milk-01', inventedPrivilege: true }
    }), /TOOL_INPUT_REJECTED/);
    const knownExtra = await select('INVENTORY', {
        inputs: { ingredientId: 'milk-01', supplierId: 'supplier-01' }
    });
    assert.equal(knownExtra.status, 'DENIED');
    assert.equal(knownExtra.selectionReason, 'INVALID_SCHEMA');
    const wrong = verifySelectedToolOutput('getIngredientAvailability', {
        ingredientId: 'milk-01', baseUnit: 'ml', quantity: 'bad',
        reserved: 0, available: 1, active: true, rowVersion: 1,
        secretExtra: 'must-not-pass'
    });
    assert.deepEqual(wrong, { valid: false, code: 'INVALID_OUTPUT' });
    assert.deepEqual(verifySelectedToolOutput('notInRegistry', {}), { valid: false, code: 'UNKNOWN_TOOL' });
    assert.deepEqual(verifySelectedToolOutput('createDraftPurchaseRequest', {}), { valid: false, code: 'TOOL_NOT_ALLOWED' });
    assert.deepEqual(verifySelectedToolOutput('getIngredientAvailability', {
        ingredientId: 'milk-01', baseUnit: 'ml', quantity: 10,
        reserved: 2, available: 8, active: true, rowVersion: 1
    }), { valid: true });
    assert.equal(toolExecutions, 0);
});
test('Autonomy contract: three different requests select different necessary read evidence', async () => {
    const a = await select('INVENTORY');
    const b = await select('EXPIRY');
    const c = await select('INBOUND');
    assert.deepEqual([a.selectedTool, b.selectedTool, c.selectedTool],
        ['getIngredientAvailability', 'getIngredientBatches', null]);
    assert.equal(c.status, 'BLOCKED_CAPABILITY');
    const available = await select('INVENTORY', { availableInformation: ['STOCK'] });
    assert.equal(available.status, 'NO_TOOL_REQUIRED');
    checks(a); checks(b); checks(c);
});
test('Recovery safety: failed/invalid actual output requires review, never claims retry executed', async () => {
    for (const previousOutcome of ['INVALID_OUTPUT', 'TIMEOUT']) {
        const r = await select('INVENTORY', { previousTool: 'getIngredientAvailability',
            previousOutcome, recoveryCount: 1 });
        assert.equal(r.status, 'NEEDS_INFORMATION');
        assert.equal(r.selectedTool, null);
        checks(r);
    }
    const noPrior = await select('EXPIRY', {
        previousOutcome: 'INSUFFICIENT_DATA', recoveryCount: 1
    });
    assert.equal(noPrior.status, 'NEEDS_INFORMATION');
    assert.ok(noPrior.missingInformation.includes('PREVIOUS_TOOL'));
    const forgedPrior = await select('EXPIRY', {
        previousTool: 'unregistered-failed-tool',
        previousOutcome: 'INSUFFICIENT_DATA', recoveryCount: 1
    });
    assert.equal(forgedPrior.status, 'DENIED');
    assert.equal(forgedPrior.selectionReason, 'UNKNOWN_TOOL');
});
test('PLN → TOOL boundary: verified shape yields read-only revalidation; HOLD yields none', async () => {
    const plan = {
        contractVersion: PLN_CONTRACT_VERSION, status: 'REVIEW_CANDIDATE',
        readOnly: true, authorizedToPurchase: false, authorizedToApprove: false,
        requiresFreshReadAtIntegration: true, reasons: [],
        candidates: [{ ingredientId: 'milk-01', baseUnit: 'ml', rowVersion: 5,
            movementCursor: '100', availableBase: '500', suggestedBase: '400', reviewOnly: true }]
    };
    const choices = await selectFreshReadForPlanning(plan, 'admin-001', registry, allowed);
    assert.deepEqual(choices.map(x => x.selectedTool), ['getIngredientAvailability']);
    assert.deepEqual(await selectFreshReadForPlanning({
        ...plan, status: 'HOLD', reasons: ['STOCKTAKE_UNCERTAIN'],
        candidates: plan.candidates.map(c => ({...c, suggestedBase: null}))
    }, 'admin-001', registry, allowed), []);
    await assert.rejects(selectFreshReadForPlanning({
        ...plan, authorizedToPurchase: true
    }, 'admin-001', registry, allowed), /PLN_RESULT_REJECTED/);
    choices.forEach(checks);
});
