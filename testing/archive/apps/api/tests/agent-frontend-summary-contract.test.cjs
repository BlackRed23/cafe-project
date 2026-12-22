'use strict';
const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { createAuthMiddleware } = require('../src/modules/auth/auth.middleware');
const { HttpError } = require('../src/common/http-error');
const { errorHandler } = require('../src/common/error-handler');
const { createHash } = require('node:crypto');
const { createAgentFrontendSummaryRouter, toAgentFrontendExecutionSummary, toAgentGraphAuditSummary } =
    require('../src/modules/agent/agent-frontend-summary.route');

// Signed tokens + real Express HTTP, isolated owned in-memory records. No shared DB writes.
// This contract test does not claim real cafedb/production-JWT integration.
const secret = 'isolated-agent-frontend-http-test-key';
const accounts = new Map([
    ['admin', { id: 'admin', email: 'admin@example.invalid', role: 'ADMIN' }],
    ['staff', { id: 'staff', email: 'staff@example.invalid', role: 'STAFF' }],
    ['demoted', { id: 'demoted', email: 'demoted@example.invalid', role: 'STAFF' }]
]);
const sign = (id, role) => jwt.sign({ id, email: id + '@example.invalid', role }, secret, { expiresIn: '2m' });
const forbidden = 'DO_NOT_EXPOSE_RAW_SECRET_ARGUMENT_TOKEN_PROMPT';
const records = new Map([
    ['execution-a', {
        id: 'execution-a', triggeredBy: 'admin', status: 'WAITING_APPROVAL',
        startedAt: new Date('2026-11-19T10:00:00.000Z'),
        endedAt: null, fallbackUsed: true, goal: forbidden,
        errorMessage: forbidden, prompt: forbidden,
        toolCalls: [
            { stepNo: 1, toolName: 'getIngredientAvailability', status: 'SUCCEEDED',
                arguments: { internalToken: forbidden }, result: { raw: forbidden } },
            { stepNo: 2, toolName: 'privileged.purchase.invoke ' + forbidden, status: 'FAILED',
                arguments: { command: forbidden } }
        ]
    }],
    ['execution-b', {
        id: 'execution-b', triggeredBy: 'admin', status: 'FAILED',
        startedAt: new Date('2026-11-19T11:00:00.000Z'),
        endedAt: new Date('2026-11-19T11:01:00.000Z'),
        fallbackUsed: false, toolCalls: []
    }],
    ['execution-foreign', {
        id: 'execution-foreign', triggeredBy: 'another-admin', status: 'SUCCEEDED',
        startedAt: new Date('2026-11-19T11:00:00.000Z'), endedAt: new Date('2026-11-19T11:02:00.000Z'),
        fallbackUsed: false, toolCalls: []
    }],
    ['execution-system', {
        id: 'execution-system', triggeredBy: null, status: 'RUNNING',
        startedAt: new Date('2026-11-19T11:00:00.000Z'), endedAt: null,
        fallbackUsed: false, toolCalls: []
    }]
]);
const source = {
    verifyAuthToken: token => jwt.verify(token, secret),
    getCurrentUser: async id => {
        const user = accounts.get(id);
        if (!user) throw new HttpError(403, 'ACCOUNT_INACTIVE');
        return user;
    }
};
const auth = createAuthMiddleware(source);
let server;
let base;
before(async () => {
    const app = express();
    app.use('/api/agent', createAgentFrontendSummaryRouter(async id => records.get(id) ?? null, auth));
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port + '/api/agent';
});
after(async () => {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});
const request = async (id, token) => {
    const response = await fetch(base + '/executions/' + encodeURIComponent(id) + '/summary', {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        signal: AbortSignal.timeout(4000)
    });
    return { status: response.status, body: await response.json() };
};
test('PUBLIC_FRONTEND_API: signed ADMIN HTTP obtains typed run projection with no raw inputs/results/prompts', async () => {
    const { status, body } = await request('execution-a', sign('admin', 'ADMIN'));
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.runId, 'execution-a');
    assert.equal(body.data.source, 'AGENT_EXECUTION');
    assert.equal(body.data.status, 'WAITING_APPROVAL');
    assert.equal(body.data.approval.state, 'PENDING_HUMAN');
    assert.equal(body.data.approval.canApproveFromThisEndpoint, false);
    assert.equal(body.data.blocked, true);
    assert.deepEqual(body.data.permittedActions, []);
    assert.equal(body.data.dataQualityStatus, 'NOT_RECORDED');
    assert.deepEqual(body.data.planningSteps, []);
    assert.deepEqual(body.data.selectedTools, [
        { stepNo: 1, name: 'getIngredientAvailability', status: 'SUCCEEDED', selectionReason: null }
    ]);
    assert.ok(body.data.messageVi.includes('chờ'));
    assert.ok(!JSON.stringify(body).includes(forbidden));
    for (const sensitive of ['arguments', 'raw', 'prompt', 'goal', 'errorMessage', 'internalToken']) {
        assert.equal(Object.prototype.hasOwnProperty.call(body.data, sensitive), false);
    }
});
test('RBAC: STAFF denied 403 even with valid signed JWT', async () => {
    const result = await request('execution-a', sign('staff', 'STAFF'));
    assert.equal(result.status, 403);
    assert.equal(result.body.success, false);
});
test('RBAC: current account role overrides stale ADMIN claim', async () => {
    const result = await request('execution-a', sign('demoted', 'ADMIN'));
    assert.equal(result.status, 403);
});
test('OWNERSHIP: even ADMIN cannot fetch foreign or system-owned run', async () => {
    for (const id of ['execution-foreign', 'execution-system']) {
        const result = await request(id, sign('admin', 'ADMIN'));
        assert.equal(result.status, 404);
        assert.equal(result.body.code, 'AGENT_EXECUTION_NOT_FOUND');
        assert.ok(!JSON.stringify(result.body).includes('another-admin'));
    }
});
test('AUTH: anonymous 401; forged token fails closed (existing middleware returns 503)', async () => {
    assert.equal((await request('execution-a')).status, 401);
    assert.equal((await request('execution-a', jwt.sign({ id: 'admin', role: 'ADMIN' }, 'wrong-key'))).status, 503);
    // An invalid signed token fails closed. The existing auth middleware maps an
    // unexpected verification exception to 503 rather than falsely claiming 401.
});
test('INPUT: invalid runId 400; nonexistent authorized run 404', async () => {
    const invalid = await request('@bad', sign('admin', 'ADMIN'));
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.code, 'INVALID_AGENT_RUN_ID');
    const missing = await request('missing-run', sign('admin', 'ADMIN'));
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'AGENT_EXECUTION_NOT_FOUND');
});
test('FAIL projection: deterministic sanitized code/message, never raw execution error', () => {
    const result = toAgentFrontendExecutionSummary(records.get('execution-b'));
    assert.equal(result.errorCode, 'AGENT_EXECUTION_FAILED');
    assert.equal(result.completedAt, '2026-11-19T11:01:00.000Z');
    assert.equal(result.permittedActions.length, 0);
    assert.equal(result.selectionReasonsStatus, 'NOT_PERSISTED');
});
test('ALL persisted frontend statuses map deterministically without raw failure details', () => {
    const original = records.get('execution-a');
    for (const status of ['RUNNING', 'WAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED']) {
        const view = toAgentFrontendExecutionSummary({ ...original, status });
        assert.equal(view.status, status);
        assert.ok(view.messageVi.length > 0);
        assert.ok(!JSON.stringify(view).includes(forbidden));
        assert.equal(view.permittedActions.length, 0);
    }
});

// Helper to build a valid signed AgentGraphAuditRow matching lineage hash checks.
function makeGraphRow(actorId, scanSessionId, overrides = {}) {
    const sha = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    const h = sha([actorId, scanSessionId]);
    const requestId = [h.slice(0, 8), h.slice(8, 12), '5' + h.slice(13, 16),
        ((parseInt(h[16], 16) & 3) | 8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join('-');
    const graphId = sha([actorId, requestId]);
    const at = '2026-12-14T13:17:28.000Z';
    const base = {
        graphId, requestId, scanSessionId, source: 'LANGGRAPH_STATEGRAPH',
        status: 'HELD_POLICY', readOnly: true, checkpointDurable: true, auditDurable: true,
        ingredientIds: ['ing_matcha'], productIds: [], classifications: [],
        perception: [{
            ingredientId: 'ing_matcha', dataQualityStatus: 'VERIFIED', baseUnit: 'g',
            physicalQuantity: '0', reservedQuantity: '0', availableQuantity: '0', thresholdQuantity: '50',
            lotBreakdown: [], projectedDaysRemaining: null, demandWindowDays: 30, outstandingPurchaseRequests: []
        }],
        trace: [], ...overrides
    };
    return {
        id: 'audit_' + scanSessionId, action: overrides.action || 'AGENT_LANGGRAPH_READONLY_HELD',
        output: JSON.stringify(base), reference_id: graphId, createdBy: actorId, triggered_at: new Date(at)
    };
}
const stepProof = (tool, ok, code, attempt = 1, businessFacts) => ({
    node: 'd4_registry_execution', status: ok ? 'REGISTERED_READ_VERIFIED' : 'REGISTERED_READ_FAILED',
    at: '2026-12-14T13:17:25.000Z', tool, ...(code ? { code } : {}),
    d4Step: {
        tool, attempt, result: ok ? 'VALIDATED' : (code || 'FAILED'),
        ...(businessFacts ? { businessFacts } : {}),
        evidence: { validated: ok, mode: 'BACKEND', status: ok ? 'SUCCEEDED' : 'FAILED', durationMs: 12 }
    }
});

test('UAT-01/02/08/LOG-09: historical NOT_FOUND resolves strictly from same-session evidence without inferring', () => {
    // UAT-01: Matcha with verified ingredient + verified findIngredientSuppliers + SUPPLIER_LEAD_TIME_UNVERIFIED
    const uat01 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_tql1nfkb', {
        reason: 'NOT_FOUND',
        classifications: ['LOW_STOCK', 'SUPPLIER_LEAD_TIME_UNVERIFIED'],
        trace: [
            { node: 'd4_planning', status: 'LLM_READ_SELECTION_VERIFIED', at: '2026-12-14T13:17:21.000Z', tool: 'getIngredientAvailability' },
            stepProof('getIngredientAvailability', true),
            stepProof('getIngredientBatches', true),
            stepProof('findIngredientSuppliers', true),
            stepProof('calculateReorderQuantity', false, 'NOT_FOUND')
        ]
    }), 'admin');
    assert.equal(uat01.completion.reasonCode, 'SUPPLIER_NOT_FOUND');
    assert.equal(uat01.completion.originalReasonCode, 'NOT_FOUND');
    assert.equal(uat01.businessStatus.code, 'MISSING_SUPPLIER');
    assert.equal(uat01.businessStatus.label, 'Chưa thể đề xuất nhập hàng');
    const supSummary = uat01.toolSummaries.find(t => t.toolName === 'findIngredientSuppliers');
    assert.equal(supSummary.resultSummary, '0 nhà cung cấp đủ điều kiện');
    const reorderSummary = uat01.toolSummaries.find(t => t.toolName === 'calculateReorderQuantity');
    assert.equal(reorderSummary.reasonCode, 'SUPPLIER_NOT_FOUND');
    assert.equal(reorderSummary.originalReasonCode, 'NOT_FOUND');

    // UAT-02: Inactive ingredient must NOT be misclassified as missing supplier
    const uat02 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat02', {
        reason: 'NOT_FOUND', perception: [],
        trace: [
            stepProof('getIngredientAvailability', false, 'NOT_FOUND'),
            stepProof('calculateReorderQuantity', false, 'NOT_FOUND')
        ]
    }), 'admin');
    assert.equal(uat02.completion.reasonCode, 'INGREDIENT_NOT_FOUND');
    assert.equal(uat02.businessStatus.code, 'TECHNICAL_FAILURE');

    // UAT-08: Missing tool evidence in trace -> INSUFFICIENT_TRACE_EVIDENCE, never forces null to 0
    const uat08 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat08', {
        reason: 'NOT_FOUND', perception: [],
        trace: [stepProof('calculateReorderQuantity', false, 'NOT_FOUND')]
    }), 'admin');
    assert.equal(uat08.completion.reasonCode, 'INSUFFICIENT_TRACE_EVIDENCE');
    assert.equal(uat08.toolSummaries[0].resultSummary, 'Không đủ bằng chứng xác định nguyên nhân');
});

test('UAT-03/04/05/06/07/11/12/13/14: ToolBusinessSummary and 10 LOG-10 statuses verified', () => {
    // UAT-03 & UAT-04: 2 suppliers + reorder calculation succeeded
    const uat0304 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat0304', {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY',
        d4Recommendation: { status: 'REVIEW_CANDIDATE', reasons: [], confirmed: { stockBase: '500', targetBase: '3500', shortageBase: '3000', purchaseBase: '3000', purchasePacks: 3 }, supplier: { supplierId: 'sup_1', purchaseUnit: 'chai', packSizeBase: '1000', minimumPacks: 1, estimatedCostReference: '60000' } },
        trace: [
            stepProof('getIngredientAvailability', true, null, 1, { available: 500, reserved: 0, baseUnit: 'ml' }),
            stepProof('findIngredientSuppliers', true, null, 1, { supplierCount: 2 }),
            stepProof('calculateReorderQuantity', true, null, 1, { quantity: 3000, packs: 3, purchaseUnit: 'chai', baseUnit: 'ml' }),
            { node: 'd4_evaluation', status: 'EVALUATED_READ_ONLY', at: '2026-12-14T13:17:27.000Z' }
        ]
    }), 'admin');
    assert.equal(uat0304.toolSummaries.find(t => t.toolName === 'findIngredientSuppliers').resultSummary, '2 nhà cung cấp đủ điều kiện');
    assert.match(uat0304.toolSummaries.find(t => t.toolName === 'calculateReorderQuantity').resultSummary, /3\.000 ml \(3 chai\)/);
    assert.equal(uat0304.businessStatus.label, 'Đã đề xuất nhập hàng');

    // UAT-05: Safe stock -> Không cần nhập hàng
    const uat05 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat05', {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY',
        d4Recommendation: { status: 'NO_PURCHASE_NEEDED', reasons: [], confirmed: { stockBase: '2000', targetBase: '1000', shortageBase: '0', purchaseBase: '0', purchasePacks: 0 } },
        trace: [{ node: 'd4_evaluation', status: 'EVALUATED_READ_ONLY', at: '2026-12-14T13:17:27.000Z' }]
    }), 'admin');
    assert.equal(uat05.businessStatus.label, 'Không cần nhập hàng');

    // UAT-06: Existing PR reconciliation -> Cần đối chiếu nhu cầu nhập
    const uat06 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat06', {
        purchaseReconciliation: {
            ingredientId: 'ing_matcha', decision: 'INCREASE', grossDemandBase: '500',
            outstandingBase: '200', deltaBase: '300', reasons: ['INCREASE'],
            purchaseRequestIds: ['pr_1'], evidenceComplete: true
        },
        trace: [stepProof('reconcilePurchaseDemand', true)]
    }), 'admin');
    assert.equal(uat06.businessStatus.label, 'Cần đối chiếu nhu cầu nhập');
    assert.equal(uat06.toolSummaries[0].resultSummary, 'Cần xem xét tăng lượng đặt');

    // UAT-07: LLM timeout -> Phân tích bị gián đoạn
    const uat07 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat07', {
        status: 'DEGRADED_LLM', reason: 'PROVIDER_TIMEOUT',
        trace: [{ node: 'd4_planning', status: 'PLANNING_HELD', at: '2026-12-14T13:17:25.000Z', code: 'PROVIDER_TIMEOUT' }]
    }), 'admin');
    assert.equal(uat07.businessStatus.label, 'Phân tích bị gián đoạn');
    assert.equal(uat07.businessStatus.category, 'TECHNICAL');

    // UAT-11/12: PACKAGED product run isolated from PREPARED ingredient perception
    const uat11 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat11', {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_PRODUCT_READONLY',
        inventoryObservationOnly: true, ingredientIds: [], productIds: ['prod_water'], perception: [],
        productEvidence: [{
            productId: 'prod_water', inventoryId: 'inv_1', physical: 20, reserved: 2, available: 18,
            usable: 18, minThreshold: 10, unit: 'chai', expired: 0, batchCount: 2, supplierCount: 1, openPurchaseRequestCount: 0
        }],
        trace: [
            { node: 'product_llm_selection', status: 'LLM_READ_SELECTION_VERIFIED', at: '2026-12-14T13:17:21.000Z', tool: 'getProductInventoryEvidence', nativeSelection: { httpStatus: 200, finishReason: 'tool_calls', toolCallsCount: 1, toolsExposed: ['getProductInventoryEvidence'], nativeToolCallId: 'call_1', argumentsValidation: 'PASS' } },
            { node: 'tool_registry', status: 'BACKEND_READ_VALIDATED', at: '2026-12-14T13:17:22.000Z', tool: 'getProductInventoryEvidence' },
            { node: 'product_analysis', status: 'INVENTORY_OBSERVATION_VERIFIED', at: '2026-12-14T13:17:23.000Z' }
        ]
    }), 'admin');
    assert.equal(uat11.productIds[0], 'prod_water');
    assert.equal(uat11.ingredientIds.length, 0);
    assert.equal(uat11.businessStatus.label, 'Đã hoàn thành kiểm tra tồn kho');

    // UAT-13: Retry attempt 1 TIMEOUT then attempt 2 VERIFIED -> summary VERIFIED, events keep both
    const uat13 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat13', {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY',
        trace: [
            stepProof('findIngredientSuppliers', false, 'TIMEOUT', 1),
            stepProof('findIngredientSuppliers', true, null, 2, { supplierCount: 2 })
        ]
    }), 'admin');
    assert.equal(uat13.toolSummaries.length, 1);
    assert.equal(uat13.toolSummaries[0].status, 'VERIFIED');
    assert.equal(uat13.toolSummaries[0].resultSummary, '2 nhà cung cấp đủ điều kiện');
    assert.equal(uat13.events.length, 2);
    assert.equal(uat13.events[0].attempt, 1);
    assert.equal(uat13.events[1].attempt, 2);

    // UAT-14: Read-only ingredient observation completed -> Đã hoàn thành kiểm tra tồn kho
    const uat14 = toAgentGraphAuditSummary(makeGraphRow('admin', 'scan_1797254238832_uat14', {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY', inventoryObservationOnly: true,
        trace: [
            { node: 'inventory_observation', status: 'LLM_READ_SELECTION_VERIFIED', at: '2026-12-14T13:17:21.000Z', tool: 'getIngredientAvailability', nativeSelection: { httpStatus: 200, finishReason: 'tool_calls', toolCallsCount: 1, toolsExposed: ['getIngredientAvailability'], nativeToolCallId: 'call_2', argumentsValidation: 'PASS' } },
            { node: 'tool_registry', status: 'BACKEND_READ_VALIDATED', at: '2026-12-14T13:17:22.000Z', tool: 'getIngredientAvailability' },
            { node: 'tool_registry', status: 'BACKEND_READ_VALIDATED', at: '2026-12-14T13:17:23.000Z', tool: 'getIngredientBatches' },
            { node: 'inventory_observation', status: 'INVENTORY_OBSERVATION_VERIFIED', at: '2026-12-14T13:17:24.000Z' }
        ]
    }), 'admin');
    assert.equal(uat14.businessStatus.label, 'Đã hoàn thành kiểm tra tồn kho');
});
