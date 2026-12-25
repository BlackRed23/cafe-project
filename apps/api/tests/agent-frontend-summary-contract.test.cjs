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
    ['another-admin', { id: 'another-admin', email: 'admin2@example.invalid', role: 'ADMIN' }],
    ['staff', { id: 'staff', email: 'staff@example.invalid', role: 'STAFF' }],
    ['customer', { id: 'customer', email: 'customer@example.invalid', role: 'CUSTOMER' }],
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
test('HTTP execution summary enforces signed auth, live RBAC, ownership, and input validation without raw leaks', async () => {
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

    // RBAC: STAFF and demoted ADMIN claim denied 403
    const staffRes = await request('execution-a', sign('staff', 'STAFF'));
    assert.equal(staffRes.status, 403);
    assert.equal(staffRes.body.success, false);
    assert.equal((await request('execution-a', sign('demoted', 'ADMIN'))).status, 403);

    // Ownership: even ADMIN cannot fetch foreign or system-owned run
    for (const id of ['execution-foreign', 'execution-system']) {
        const result = await request(id, sign('admin', 'ADMIN'));
        assert.equal(result.status, 404);
        assert.equal(result.body.code, 'AGENT_EXECUTION_NOT_FOUND');
        assert.ok(!JSON.stringify(result.body).includes('another-admin'));
    }

    // Auth: anonymous 401; forged token fails closed (existing middleware returns 503)
    assert.equal((await request('execution-a')).status, 401);
    assert.equal((await request('execution-a', jwt.sign({ id: 'admin', role: 'ADMIN' }, 'wrong-key'))).status, 503);

    // Input: invalid runId 400; nonexistent authorized run 404
    const invalid = await request('@bad', sign('admin', 'ADMIN'));
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.code, 'INVALID_AGENT_RUN_ID');
    const missing = await request('missing-run', sign('admin', 'ADMIN'));
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, 'AGENT_EXECUTION_NOT_FOUND');
});

test('execution status projections and verified batch/system Graph lineage hash checks fail closed', () => {
    const failView = toAgentFrontendExecutionSummary(records.get('execution-b'));
    assert.equal(failView.errorCode, 'AGENT_EXECUTION_FAILED');
    assert.equal(failView.completedAt, '2026-11-19T11:01:00.000Z');
    assert.equal(failView.permittedActions.length, 0);
    assert.equal(failView.selectionReasonsStatus, 'NOT_PERSISTED');

    const original = records.get('execution-a');
    for (const status of ['RUNNING', 'WAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED']) {
        const view = toAgentFrontendExecutionSummary({ ...original, status });
        assert.equal(view.status, status);
        assert.ok(view.messageVi.length > 0);
        assert.ok(!JSON.stringify(view).includes(forbidden));
        assert.equal(view.permittedActions.length, 0);
    }

    // Batch child session IDs retain verified Graph lineage; malformed and foreign IDs fail closed
    for (const session of ['scan_1798010278838_7c2b6c7d0a8a4ef1_0_a1_270ab174', 'scan_1798010278838_abc_1_a2', 'scan_1798010278838_abc_1_retry1']) {
        const row = makeGraphRow('admin', session);
        assert.equal(toAgentGraphAuditSummary(row, 'admin')?.scanSessionId, session);
        assert.equal(toAgentGraphAuditSummary(row, 'another-admin'), null);
        assert.equal(toAgentGraphAuditSummary({ ...row, reference_id: 'a'.repeat(64) }, 'admin'), null);
    }
    for (const session of ['scan_1798010278838_abc_0_a0', 'scan_1798010278838_abc_0_a1_nothex00', 'scan_1798010278838_abc_0_a1_deadbeef_extra']) {
        assert.equal(toAgentGraphAuditSummary(makeGraphRow('admin', session), 'admin'), null);
    }

    // System-owned Graph projection requires explicit verified PR scope and valid hashes
    const sysRow = { ...makeGraphRow('SYSTEM_READ_ONLY', 'scan_1798010278838_abc_0_a1_deadbeef',
        { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY' }), createdBy: null };
    assert.equal(toAgentGraphAuditSummary(sysRow, 'admin'), null);
    assert.equal(toAgentGraphAuditSummary(sysRow, 'SYSTEM_READ_ONLY'), null);
    assert.equal(toAgentGraphAuditSummary(sysRow, 'SYSTEM_READ_ONLY', true)?.auditId, sysRow.id);
    assert.equal(toAgentGraphAuditSummary({ ...sysRow, reference_id: 'b'.repeat(64) }, 'SYSTEM_READ_ONLY', true), null);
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

test('UAT-01..14 ToolBusinessSummary and LOG-09/LOG-10 statuses resolve strictly from same-session evidence', () => {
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

function makeSystemGraphRow(scanSessionId, overrides = {}, inputOverrides = {}) {
    const baseRow = makeGraphRow('SYSTEM_READ_ONLY', scanSessionId, overrides);
    const parsedOutput = JSON.parse(baseRow.output);
    const inputPayload = {
        scanSessionId,
        executionPrincipal: 'SYSTEM_READ_ONLY',
        ingredientIds: parsedOutput.ingredientIds,
        productIds: parsedOutput.productIds,
        triggerType: 'SCHEDULED_CRON_SCAN',
        sourceId: 'cron_20261223',
        readOnly: true,
        ...inputOverrides
    };
    return {
        ...baseRow,
        createdBy: null,
        reference_type: overrides.reference_type ?? 'AgentGraphReadOnly',
        input: JSON.stringify(inputPayload)
    };
}

test('AG-D01 verified SYSTEM_READ_ONLY event_ graphs, forged row rejections, and frontend toSafeAuditEvent validation', () => {
    const ingSession = 'event_' + 'a1b2c3d4'.repeat(6);
    const ingRow = makeSystemGraphRow(ingSession, {
        status: 'HELD_POLICY',
        action: 'AGENT_LANGGRAPH_READONLY_HELD',
        reason: 'INVALID_BASE_UNIT',
        ingredientIds: ['ing_ice'],
        productIds: [],
        perception: [],
        trace: [
            { node: 'perception_collection', status: 'PERCEPTION_REJECTED', at: '2026-12-23T10:00:00.000Z', code: 'INVALID_BASE_UNIT' }
        ]
    }, {
        internalToken: forbidden,
        sql: 'SELECT * FROM ingredients WHERE ' + forbidden,
        stackTrace: 'Error: ' + forbidden
    });
    const ingSummary = toAgentGraphAuditSummary(ingRow, 'admin', { allowVerifiedSystemScope: true });
    assert.ok(ingSummary);
    assert.equal(ingSummary.scanSessionId, ingSession);
    assert.equal(ingSummary.auditId, ingRow.id);
    assert.deepEqual(ingSummary.ingredientIds, ['ing_ice']);
    assert.equal(ingSummary.completion.reasonCode, 'INVALID_BASE_UNIT');
    assert.equal(ingSummary.completion.originalReasonCode, 'INVALID_BASE_UNIT');
    assert.ok(!JSON.stringify(ingSummary).includes(forbidden));
    assert.equal(Object.prototype.hasOwnProperty.call(ingSummary, 'input'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(ingSummary, 'output'), false);

    // Without explicit allowVerifiedSystemScope, general projection stays closed
    assert.equal(toAgentGraphAuditSummary(ingRow, 'admin'), null);

    // AC02: Packaged product system graph
    const prodSession = 'event_' + '01234567'.repeat(6);
    const prodRow = makeSystemGraphRow(prodSession, {
        status: 'SUCCEEDED',
        action: 'AGENT_LANGGRAPH_PRODUCT_READONLY',
        inventoryObservationOnly: true,
        ingredientIds: [],
        productIds: ['prod_bottle'],
        perception: [],
        productEvidence: [{
            productId: 'prod_bottle', inventoryId: 'inv_bottle', physical: 10, reserved: 1, available: 9,
            usable: 9, minThreshold: 12, unit: 'chai', expired: 0, batchCount: 1, supplierCount: 1, openPurchaseRequestCount: 0
        }],
        trace: [
            { node: 'product_llm_selection', status: 'LLM_READ_SELECTION_VERIFIED', at: '2026-12-23T10:01:00.000Z', tool: 'getProductInventoryEvidence', nativeSelection: { httpStatus: 200, finishReason: 'tool_calls', toolCallsCount: 1, toolsExposed: ['getProductInventoryEvidence'], nativeToolCallId: 'call_p1', argumentsValidation: 'PASS' } },
            { node: 'tool_registry', status: 'BACKEND_READ_VALIDATED', at: '2026-12-23T10:01:01.000Z', tool: 'getProductInventoryEvidence' },
            { node: 'product_analysis', status: 'INVENTORY_OBSERVATION_VERIFIED', at: '2026-12-23T10:01:02.000Z' }
        ]
    });
    const prodSummary = toAgentGraphAuditSummary(prodRow, 'admin', { allowVerifiedSystemScope: true });
    assert.ok(prodSummary);
    assert.equal(prodSummary.scanSessionId, prodSession);
    assert.deepEqual(prodSummary.productIds, ['prod_bottle']);
    assert.equal(prodSummary.ingredientIds.length, 0);
    assert.equal(prodSummary.inventoryVerified, true);
    // AC05/AC07/AC08/AC13: forged system rows, hash/scope mismatches, and foreign ADMIN rows fail closed
    const session = 'event_' + 'f0e1d2c3'.repeat(6);
    const validSystem = makeSystemGraphRow(session, { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY' });

    // AC08: createdBy=null without valid system metadata
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, input: null }, 'admin', { allowVerifiedSystemScope: true }), null);
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, input: '{not-json' }, 'admin', { allowVerifiedSystemScope: true }), null);
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, reference_type: 'RECOVERY' }, 'admin', { allowVerifiedSystemScope: true }), null);
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, reference_type: undefined }, 'admin', { allowVerifiedSystemScope: true }), null);
    assert.equal(toAgentGraphAuditSummary(
        makeSystemGraphRow(session, {}, { executionPrincipal: 'ADMIN' }),
        'admin', { allowVerifiedSystemScope: true }
    ), null);
    // Input/output scope mismatch (AC13)
    assert.equal(toAgentGraphAuditSummary(
        makeSystemGraphRow(session, { ingredientIds: ['ing_matcha'] }, { ingredientIds: ['ing_other'] }),
        'admin', { allowVerifiedSystemScope: true }
    ), null);
    assert.equal(toAgentGraphAuditSummary(
        makeSystemGraphRow(session, {}, { scanSessionId: 'event_' + '11111111'.repeat(6) }),
        'admin', { allowVerifiedSystemScope: true }
    ), null);

    // AC05: mismatched graphId / reference_id / requestId / malformed event_ session
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, reference_id: 'c'.repeat(64) }, 'admin', { allowVerifiedSystemScope: true }), null);
    const badRequestOutput = JSON.parse(validSystem.output);
    badRequestOutput.requestId = '00000000-0000-5000-8000-000000000000';
    assert.equal(toAgentGraphAuditSummary({ ...validSystem, output: JSON.stringify(badRequestOutput) }, 'admin', { allowVerifiedSystemScope: true }), null);
    for (const badEvent of ['event_' + 'a'.repeat(47), 'event_' + 'a'.repeat(49), 'event_' + 'A'.repeat(48), 'event_' + 'g'.repeat(48), session + '_0']) {
        assert.equal(toAgentGraphAuditSummary(makeSystemGraphRow(badEvent), 'admin', { allowVerifiedSystemScope: true }), null);
    }

    // AC07: ADMIN A cannot view ADMIN B's manual Graph even with allowVerifiedSystemScope
    const foreignManual = makeGraphRow('another-admin', 'scan_1798010278838_foreign');
    assert.equal(toAgentGraphAuditSummary(foreignManual, 'admin', { allowVerifiedSystemScope: true }), null);
    assert.equal(toAgentGraphAuditSummary(foreignManual, 'another-admin', { allowVerifiedSystemScope: true })?.auditId, foreignManual.id);
    // AC03: frontend toSafeAuditEvent preserves valid event_ and scan_ IDs and rejects invalid ones
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const ts = require('typescript');
    const filePath = path.resolve(__dirname, '../../web/src/features/agent/agentWorkspace.presentation.ts');
    const compiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    const mod = { exports: {} };
    vm.runInNewContext(compiled, { exports: mod.exports, module: mod });
    const { toSafeAuditEvent } = mod.exports;
    const validEvent = 'event_' + '0123456789abcdef'.repeat(3);
    const validScan = 'scan_1798010278838_abc123_0_a1_270ab174';
    const validRetry = 'scan_1798010278838_abc123_1_retry1';

    assert.equal(toSafeAuditEvent({ id: 'log_1', action: 'AGENT_LANGGRAPH_READONLY', status: 'SUCCESS', scanSessionId: validEvent })?.scanSessionId, validEvent);
    assert.equal(toSafeAuditEvent({ id: 'log_2', action: 'AGENT_LANGGRAPH_READONLY', status: 'SUCCESS', scanSessionId: validScan })?.scanSessionId, validScan);
    assert.equal(toSafeAuditEvent({ id: 'log_3', action: 'AGENT_LANGGRAPH_READONLY', status: 'SUCCESS', scanSessionId: validRetry })?.scanSessionId, validRetry);

    for (const invalid of [
        'event_' + 'a'.repeat(47),
        'event_' + 'a'.repeat(49),
        'event_' + 'A'.repeat(48),
        'event_' + 'z'.repeat(48),
        validEvent + '_0',
        'Bearer secret_token_value'
    ]) {
        assert.equal(toSafeAuditEvent({ id: 'log_bad', action: 'AGENT_LANGGRAPH_READONLY', status: 'SUCCESS', scanSessionId: invalid })?.scanSessionId, null);
    }
});

test('AG-D01 workflow-runs HTTP contract: RBAC, system scope, PR lineage, and recovery completeness', async () => {
    const { prisma } = require('@cafe-project/database');
    const origIngFindMany = prisma.ingredient.findMany;
    const origProdFindMany = prisma.product.findMany;
    const origSupFindMany = prisma.supplier.findMany;
    prisma.ingredient.findMany = async () => [{ id: 'ing_matcha', name: 'Matcha' }];
    prisma.product.findMany = async () => [{ id: 'prod_bottle', name: 'Nước suối' }];
    prisma.supplier.findMany = async () => [];

    const sysIngSession = 'event_' + '12345678'.repeat(6);
    const sysProdSession = 'event_' + '87654321'.repeat(6);
    const unlinkedSession = 'event_' + 'deadbeef'.repeat(6);
    const sysIngRow = makeSystemGraphRow(sysIngSession, {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY', ingredientIds: ['ing_matcha'], productIds: []
    }, { internalToken: forbidden });
    const sysProdRow = makeSystemGraphRow(sysProdSession, {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_PRODUCT_READONLY', ingredientIds: [], productIds: ['prod_bottle'], perception: []
    });
    const unlinkedRow = makeSystemGraphRow(unlinkedSession, {
        status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY', ingredientIds: ['ing_matcha'], productIds: []
    });
    const foreignManualRow = makeGraphRow('another-admin', 'scan_1798010278838_other');
    const prSystemRow = { ...makeGraphRow('SYSTEM_READ_ONLY', 'scan_1798010278838_pr01', { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY' }), createdBy: null };

    const allGraphRows = [sysIngRow, sysProdRow, foreignManualRow];
    const mockGraphLoader = async (_actorId, _ingredientId, filter) => {
        if (filter?.auditIds) return allGraphRows.filter(r => filter.auditIds.includes(r.id));
        if (filter?.scanSessionId) return allGraphRows;
        return allGraphRows;
    };
    const mockPurchaseLoader = async (prId, ids) => prId === 'pr_verified' && ids.includes(prSystemRow.id) ? [prSystemRow] : [];
    const mockRecoveryLoader = async (recoveryId) => {
        if (recoveryId !== 'recovery-audit-1') return { links: [], rows: [] };
        return {
            links: [
                { graphId: sysIngRow.reference_id, scanSessionId: sysIngSession },
                { graphId: sysProdRow.reference_id, scanSessionId: sysProdSession }
            ],
            // Deliberately include an unlinked row to prove route rejects it
            rows: [sysIngRow, sysProdRow, unlinkedRow]
        };
    };

    const app = express();
    app.use('/api/agent', createAgentFrontendSummaryRouter(
        async id => records.get(id) ?? null,
        auth,
        mockGraphLoader,
        mockPurchaseLoader,
        mockRecoveryLoader
    ));
    app.use(errorHandler);
    const localServer = app.listen(0, '127.0.0.1');
    await new Promise(resolve => localServer.once('listening', resolve));
    const localBase = 'http://127.0.0.1:' + localServer.address().port + '/api/agent';

    const getRuns = async (query, token) => {
        const res = await fetch(localBase + '/workflow-runs' + query, {
            headers: token ? { Authorization: 'Bearer ' + token } : {},
            signal: AbortSignal.timeout(4000)
        });
        return { status: res.status, body: await res.json() };
    };

    try {
        const adminToken = sign('admin', 'ADMIN');
        const staffToken = sign('staff', 'STAFF');
        const customerToken = sign('customer', 'CUSTOMER');

        // AC06: STAFF and CUSTOMER denied 403
        assert.equal((await getRuns('?scanSessionId=' + sysIngSession, staffToken)).status, 403);
        assert.equal((await getRuns('?scanSessionId=' + sysIngSession, customerToken)).status, 403);
        assert.equal((await getRuns('?recoveryAuditId=recovery-audit-1', staffToken)).status, 403);

        // AC01: ADMIN fetches system ingredient graph by scanSessionId and by auditIds
        const bySession = await getRuns('?scanSessionId=' + sysIngSession, adminToken);
        assert.equal(bySession.status, 200);
        assert.equal(bySession.body.data.runs.length, 1);
        assert.equal(bySession.body.data.runs[0].scanSessionId, sysIngSession);
        assert.ok(!JSON.stringify(bySession.body).includes(forbidden));

        const byAuditId = await getRuns('?auditIds=' + encodeURIComponent(sysIngRow.id), adminToken);
        assert.equal(byAuditId.status, 200);
        assert.equal(byAuditId.body.data.runs.length, 1);
        assert.equal(byAuditId.body.data.runs[0].auditId, sysIngRow.id);

        // AC02: ADMIN fetches system product graph by scanSessionId
        const byProdSession = await getRuns('?scanSessionId=' + sysProdSession, adminToken);
        assert.equal(byProdSession.status, 200);
        assert.equal(byProdSession.body.data.runs.length, 1);
        assert.equal(byProdSession.body.data.runs[0].products[0].id, 'prod_bottle');

        // AC07: General listing without auditIds/scanSessionId does NOT expose system or foreign runs
        const generalList = await getRuns('', adminToken);
        assert.equal(generalList.status, 200);
        assert.equal(generalList.body.data.runs.length, 0);

        // AC07: Requesting another ADMIN's manual auditId fails closed (omitted, never returned)
        const foreignAttempt = await getRuns('?auditIds=' + encodeURIComponent(foreignManualRow.id), adminToken);
        assert.equal(foreignAttempt.status, 200);
        assert.equal(foreignAttempt.body.data.runs.length, 0);
        assert.equal(foreignAttempt.body.data.omitted, 1);

        // AC05: Invalid event_ query param returns 400
        assert.equal((await getRuns('?scanSessionId=event_short', adminToken)).status, 400);

        // AC09: PurchaseRequest lineage continues to pass
        const prLineage = await getRuns('?purchaseRequestId=pr_verified&auditIds=' + encodeURIComponent(prSystemRow.id), adminToken);
        assert.equal(prLineage.status, 200);
        assert.equal(prLineage.body.data.runs.length, 1);
        assert.equal(prLineage.body.data.runs[0].auditId, prSystemRow.id);

        // AC14 & AC16/AC17: Recovery audit returns ONLY verified linked child graphs and distinguishes missing vs invalid
        const recoveryRes = await getRuns('?recoveryAuditId=recovery-audit-1', adminToken);
        assert.equal(recoveryRes.status, 200);
        assert.equal(recoveryRes.body.data.runs.length, 2);
        assert.equal(recoveryRes.body.data.omitted, 1);
        assert.deepEqual(recoveryRes.body.data.evidenceSummary, {
            expected: 2, found: 3, verified: 2, missing: 0, invalid: 1, complete: false
        });
        assert.ok(!recoveryRes.body.message.includes('đầy đủ của phiên khôi phục'));
        assert.deepEqual(
            recoveryRes.body.data.runs.map(r => r.scanSessionId).sort(),
            [sysIngSession, sysProdSession].sort()
        );
        // Combining recoveryAuditId with other filters returns 400
        assert.equal((await getRuns('?recoveryAuditId=recovery-audit-1&scanSessionId=' + sysIngSession, adminToken)).status, 400);

        // AC16/AC17: Missing auditId vs invalid/foreign auditId
        const missingAudit = await getRuns('?auditIds=nonexistent_audit_1,' + encodeURIComponent(sysIngRow.id), adminToken);
        assert.equal(missingAudit.status, 200);
        assert.deepEqual(missingAudit.body.data.evidenceSummary, {
            expected: 2, found: 1, verified: 1, missing: 1, invalid: 0, complete: false
        });
        assert.equal(missingAudit.body.data.omitted, 0);

        assert.deepEqual(foreignAttempt.body.data.evidenceSummary, {
            expected: 1, found: 1, verified: 0, missing: 0, invalid: 1, complete: false
        });
    } finally {
        prisma.ingredient.findMany = origIngFindMany;
        prisma.product.findMany = origProdFindMany;
        prisma.supplier.findMany = origSupFindMany;
        await new Promise((resolve, reject) => localServer.close(err => err ? reject(err) : resolve()));
    }
    // AC16/AC17: recovery completeness distinguishes complete, missing, pre-graph failed, stray invalid, and not-found
    {
        const { prisma } = require('@cafe-project/database');
        const origIngFindMany = prisma.ingredient.findMany;
        const origProdFindMany = prisma.product.findMany;
        const origSupFindMany = prisma.supplier.findMany;
        prisma.ingredient.findMany = async () => [{ id: 'ing_matcha', name: 'Matcha' }];
        prisma.product.findMany = async () => [{ id: 'prod_bottle', name: 'Nước suối' }];
        prisma.supplier.findMany = async () => [];

        const s1 = 'event_' + 'aaaaaaaa'.repeat(6);
        const s2 = 'event_' + 'bbbbbbbb'.repeat(6);
        const s3 = 'event_' + 'cccccccc'.repeat(6);
        const r1 = makeSystemGraphRow(s1, { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY', ingredientIds: ['ing_matcha'], productIds: [] });
        const r2 = makeSystemGraphRow(s2, { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_PRODUCT_READONLY', ingredientIds: [], productIds: ['prod_bottle'], perception: [] });
        const stray = makeSystemGraphRow(s3, { status: 'SUCCEEDED', action: 'AGENT_LANGGRAPH_READONLY', ingredientIds: ['ing_matcha'], productIds: [] });

        const cases = {
            'rec-complete': {
                recoveryFound: true, expectedCount: 2,
                links: [{ graphId: r1.reference_id, scanSessionId: s1 }, { graphId: r2.reference_id, scanSessionId: s2 }],
                rows: [r1, r2]
            },
            'rec-missing-one': {
                recoveryFound: true, expectedCount: 2,
                links: [{ graphId: r1.reference_id, scanSessionId: s1 }, { graphId: r2.reference_id, scanSessionId: s2 }],
                rows: [r1]
            },
            'rec-missing-and-stray': {
                recoveryFound: true, expectedCount: 2,
                links: [{ graphId: r1.reference_id, scanSessionId: s1 }, { graphId: r2.reference_id, scanSessionId: s2 }],
                rows: [r1, stray]
            },
            'rec-pregraph-fail': {
                recoveryFound: true, expectedCount: 3,
                links: [{ graphId: r1.reference_id, scanSessionId: s1 }, { graphId: r2.reference_id, scanSessionId: s2 }],
                rows: [r1, r2]
            },
            'rec-not-found': {
                recoveryFound: false, expectedCount: 0, links: [], rows: []
            }
        };

        const app = express();
        app.use('/api/agent', createAgentFrontendSummaryRouter(
            async id => records.get(id) ?? null,
            auth,
            async () => [],
            async () => [],
            async id => cases[id] ?? { recoveryFound: false, expectedCount: 0, links: [], rows: [] }
        ));
        app.use(errorHandler);
        const srv = app.listen(0, '127.0.0.1');
        await new Promise(resolve => srv.once('listening', resolve));
        const url = 'http://127.0.0.1:' + srv.address().port + '/api/agent/workflow-runs?recoveryAuditId=';
        const token = sign('admin', 'ADMIN');
        const call = async id => {
            const res = await fetch(url + id, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(4000) });
            return { status: res.status, body: await res.json() };
        };

        try {
            const c1 = await call('rec-complete');
            assert.equal(c1.status, 200);
            assert.deepEqual(c1.body.data.evidenceSummary, { expected: 2, found: 2, verified: 2, missing: 0, invalid: 0, complete: true });
            assert.equal(c1.body.data.omitted, 0);

            const c2 = await call('rec-missing-one');
            assert.deepEqual(c2.body.data.evidenceSummary, { expected: 2, found: 1, verified: 1, missing: 1, invalid: 0, complete: false });
            assert.equal(c2.body.data.omitted, 0);

            const c3 = await call('rec-missing-and-stray');
            assert.deepEqual(c3.body.data.evidenceSummary, { expected: 2, found: 2, verified: 1, missing: 1, invalid: 1, complete: false });
            assert.equal(c3.body.data.omitted, 1);

            const c4 = await call('rec-pregraph-fail');
            assert.deepEqual(c4.body.data.evidenceSummary, { expected: 3, found: 2, verified: 2, missing: 1, invalid: 0, complete: false });
            assert.equal(c4.body.data.omitted, 0);

            const c5 = await call('rec-not-found');
            assert.deepEqual(c5.body.data.evidenceSummary, { expected: null, found: 0, verified: 0, missing: null, invalid: 0, complete: false });
            assert.equal(c5.body.data.omitted, 0);
        } finally {
            prisma.ingredient.findMany = origIngFindMany;
            prisma.product.findMany = origProdFindMany;
            prisma.supplier.findMany = origSupFindMany;
            await new Promise((resolve, reject) => srv.close(err => err ? reject(err) : resolve()));
        }
    }
});

// Transferred from apps/agent/tests/security-g2-hardening.test.cjs
{
    const { randomUUID } = require('node:crypto');
    const http = require('node:http');
    const { sanitizePublicAgentLog, publicAgentLogContext } = require('../../agent/src/services/security/agent-log-redaction.ts');
    const { recordBackendDenial } = require('../src/modules/auth/security-denial-audit.ts');
    const { recordAgentInternalDenial } = require('../../agent/src/services/security/agent-denial-audit.ts');

    const g2Secret = 'SEC_G2_SYNTHETIC_PRIVATE_VALUE_NOT_REAL';
    const fauxJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0LXVzZXIifQ.SYNTHETIC_ONLY_DO_NOT_USE';
    const g2Fixture = (overrides = {}) => ({
        id: randomUUID(), action: 'SCAN_INVENTORY', status: 'SUCCESS',
        result: 'STOCK_OK', reason: 'STOCK_OK', message: 'Đã quét nguyên liệu.',
        triggerType: 'MANUAL', scanSessionId: randomUUID(),
        ingredientId: 'milk-01', ingredientName: 'Milk', productId: 'latte-01', baseUnit: 'ml',
        input: { ingredientId: 'milk-01', nested: { bearer: fauxJwt, secret: g2Secret } },
        output: { ingredientId: 'milk-01', availableStock: 3, available: 3, secret: g2Secret, metadata: { internalToken: g2Secret } },
        reasoning: 'Raw AI prompt: ' + g2Secret,
        errorMessage: 'Stack trace\n  at private (' + g2Secret + ':1:1)',
        error_message: g2Secret,
        createdBy: { id: 'staff-01', name: 'Staff', email: 'private@example.invalid' },
        createdAt: new Date('2026-11-20T10:00:00.000Z'),
        ...overrides
    });

    test('SEC-10 G2 allowlist redacts secrets/JWTs, blocks prototype spoofing, enforces finite enums, and is idempotent', () => {
        const raw = g2Fixture();
        const x = sanitizePublicAgentLog(raw);
        const serialized = JSON.stringify(x);
        for (const value of [g2Secret, fauxJwt, 'private@example.invalid', 'Raw AI prompt', 'Stack trace', 'internalToken', 'metadata']) {
            assert.equal(serialized.includes(value), false, value);
        }
        assert.equal(x.id, raw.id);
        assert.equal(x.scanSessionId, raw.scanSessionId);
        assert.equal(x.action, 'SCAN_INVENTORY');
        assert.equal(x.status, 'SUCCESS');
        assert.equal(x.reason, 'STOCK_OK');
        assert.equal(x.ingredientName, 'Milk');
        assert.equal(x.input.ingredientId, 'milk-01');
        assert.equal(x.output.availableStock, 3);
        assert.equal(Object.hasOwn(x.output, 'secret'), false);
        assert.equal(x.createdBy.name, 'Staff');
        assert.equal(x.createdBy.id, 'staff-01');
        assert.equal(x.createdBy.email, undefined);
        assert.equal(x.createdAt, '2026-11-20T10:00:00.000Z');
        assert.deepEqual(sanitizePublicAgentLog(x), x);

        const suspicious = sanitizePublicAgentLog(g2Fixture({
            message: 'Authorization Bearer ' + fauxJwt, ingredientName: g2Secret,
            productName: 'at parser (private/module.ts:4:11)', reason: 'SEC_G2_PRIVATE_VALUE',
            sourceId: g2Secret, referenceId: 'internal_token_' + g2Secret
        }));
        assert.equal(suspicious.message, 'Nhật ký Agent đã được ghi nhận.');
        assert.equal(suspicious.ingredientName, null);
        assert.equal(suspicious.productName, null);
        assert.equal(suspicious.reason, null);
        assert.equal(suspicious.sourceId, null);
        assert.equal(suspicious.referenceId, null);
        assert.equal(JSON.stringify(suspicious).includes(g2Secret), false);

        const unknown = sanitizePublicAgentLog(g2Fixture({
            apiSecret: 'shortvalue', authentication: { role: 'ADMIN' }, verified: true,
            debug: { stack: 'trace' }, requestHeaders: { authorization: 'not-needed' }
        }));
        for (const key of ['apiSecret', 'authentication', 'verified', 'debug', 'requestHeaders']) {
            assert.equal(Object.hasOwn(unknown, key), false);
        }

        const protoPayload = JSON.parse('{"ingredientId":"milk-01","__proto__":{"isAdmin":true},"nested":{"token":"fake"}}');
        assert.deepEqual(publicAgentLogContext(protoPayload), { ingredientId: 'milk-01' });
        assert.equal(({}).isAdmin, undefined);

        const finiteCtx = publicAgentLogContext({
            ingredientId: 'milk-01', baseUnit: 'ml', availableStock: Infinity,
            recommendedQuantity: -1, reason: 'STOCK_OK', confidence: 'VERIFIED', credential: g2Secret
        });
        assert.deepEqual(finiteCtx, { ingredientId: 'milk-01', baseUnit: 'ml', recommendedQuantity: -1, reason: 'STOCK_OK' });
        assert.equal(JSON.stringify(finiteCtx).includes('VERIFIED'), false);

        const malformed = sanitizePublicAgentLog(g2Fixture({
            createdAt: 'not-a-date', input: [{ secret: g2Secret }], output: null,
            createdBy: { name: g2Secret, id: g2Secret }
        }));
        assert.equal(malformed.createdAt, null);
        assert.equal(malformed.input, null);
        assert.equal(malformed.output, null);
        assert.deepEqual(malformed.createdBy, { id: null, name: null });

        const correlationId = randomUUID();
        const corr = sanitizePublicAgentLog(g2Fixture({
            referenceId: correlationId,
            input: { reasonCode: 'JWT_INVALID', correlationId, operation: 'GET', timestamp: '2026-11-20T10:00:00.000Z', token: g2Secret }
        }));
        assert.equal(corr.referenceId, correlationId);
        assert.equal(corr.input.correlationId, correlationId);
        assert.equal(corr.input.reasonCode, 'JWT_INVALID');
        assert.equal(corr.input.operation, 'GET');
        assert.equal(JSON.stringify(corr).includes(g2Secret), false);
    });

    test('SEC-10 G2 real error handler hides synthetic stack traces in development HTTP response and logs', async () => {
        const marker = 'SEC_G2_SYNTHETIC_STACK_SECRET';
        const app = express();
        app.get('/g2-error', (_req, _res, next) => {
            const error = new Error(marker);
            error.stack = 'Error: ' + marker + '\n at internal (' + marker + ':3:4)';
            next(error);
        });
        app.use(errorHandler);
        const srv = http.createServer(app);
        const originalEnv = process.env.NODE_ENV;
        const originalConsole = console.error;
        const output = [];
        process.env.NODE_ENV = 'development';
        console.error = (...args) => output.push(JSON.stringify(args));
        try {
            await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
            const res = await fetch('http://127.0.0.1:' + srv.address().port + '/g2-error');
            const payload = await res.json();
            assert.equal(res.status, 500);
            assert.equal(JSON.stringify(payload).includes(marker), false);
            assert.equal(output.some(s => s.includes(marker)), false);
        } finally {
            console.error = originalConsole;
            if (originalEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = originalEnv;
            await new Promise(resolve => srv.close(resolve));
        }
    });

    test('SEC-11 G2 security denial audit stays default-off even for truthy-looking flags', async () => {
        const auditReq = Object.freeze({
            method: 'GET', baseUrl: '/api/agent',
            headers: Object.freeze({ authorization: 'Bearer SEC_G2_FAKE_MARKER' }),
            originalUrl: '/api/agent/logs?token=SEC_G2_FAKE_MARKER'
        });
        const before = process.env.SECURITY_DENIAL_AUDIT_ENABLED;
        try {
            delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
            const dflt = await recordBackendDenial(auditReq, 'JWT_MISSING_OR_MALFORMED');
            const dfltInternal = await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', 'GET');
            assert.equal(dflt.persisted, false);
            assert.equal(dfltInternal.persisted, false);
            assert.match(dflt.correlationId, /^[0-9a-f-]{36}$/);
            assert.match(dfltInternal.correlationId, /^[0-9a-f-]{36}$/);

            for (const value of ['yes', 'true', '1', 'NO', 'Yes']) {
                process.env.SECURITY_DENIAL_AUDIT_ENABLED = value;
                const a = await recordBackendDenial(auditReq, 'JWT_INVALID');
                const b = await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', 'POST');
                assert.equal(a.persisted, false, value);
                assert.equal(b.persisted, false, value);
            }
        } finally {
            if (before === undefined) delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
            else process.env.SECURITY_DENIAL_AUDIT_ENABLED = before;
        }
    });
}
