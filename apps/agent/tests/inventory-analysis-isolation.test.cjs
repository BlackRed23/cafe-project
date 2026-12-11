'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

require('ts-node').register({
    transpileOnly: true,
    project: path.join(__dirname, '..', 'tsconfig.json')
});

const {
    isToolAllowedForPurpose,
    assertToolAllowedForInventoryAnalysis,
    FORBIDDEN_PURCHASE_TOOLS
} = require('../src/tools/selection/inventory-analysis-allowlist');
const { selectToolForTask } = require('../src/tools/selection/tool-selection.service');
const { TOOL_SELECTION_VERSION } = require('../src/tools/selection/tool-selection.schema');
const { createToolRegistry } = require('../src/tools/registry/tool-registry');
const { verifyInventoryAnalysisResult } = require('../src/workflows/evaluation/inventory-analysis-verifier');
const { compileAgentLangGraph, graphResult } = require('../src/workflows/orchestration/agent-langgraph');
const { validInventoryAnalysisSessionId } = require('../src/services/inventory-analysis-session');
const { computeAnalysisConfigHash } = require('../src/services/inventory-analysis.service');

test('1. LangGraph routes PACKAGED/PREPARED_INVENTORY_ANALYSIS to isolated verification branch without altering legacy inventoryObservationOnly', async () => {
    const events = [];
    const graph = compileAgentLangGraph({
        now: () => Date.parse('2026-12-11T12:00:00.000Z'),
        authorize: async () => true,
        inventory: async () => [],
        recommendations: async () => [],
        plan: async () => { throw new Error('SHOULD_NOT_PLAN'); },
        resume: async () => { throw new Error('SHOULD_NOT_RESUME'); },
        execute: async () => { throw new Error('SHOULD_NOT_EXECUTE'); },
        inspect: async () => { throw new Error('SHOULD_NOT_INSPECT'); },
        validate: () => undefined,
        dispatchRead: async () => ({
            ok: false, error: 'BLOCKED',
            evidence: { tool: 'none', version: '1.0.0', actorId: 'admin-1', mode: 'MOCK', startedAt: new Date().toISOString(), durationMs: 0, attempts: 0, status: 'FAILED', validated: false, durable: false }
        }),
        inventoryAnalysis: async ({ purpose }) => ({
            evidence: [{
                evidenceRef: 'ev_stock_prod1',
                kind: 'PACKAGED_STOCK',
                itemId: 'prod-1',
                itemName: 'Cà phê lon',
                itemType: 'PRODUCT',
                sourceId: 'inventory:inv-1',
                sourceVersion: 'a'.repeat(64),
                rowVersion: null,
                movementCursor: null,
                readAt: '2026-12-11T12:00:00.000Z',
                provenance: 'BACKEND_ATTESTED',
                metrics: { available: 0, minThreshold: 10, physical: 0, reserved: 0 }
            }],
            candidateFindings: [{
                itemId: 'prod-1',
                itemName: 'Cà phê lon',
                itemType: 'PRODUCT',
                ruleCode: 'OUT_OF_STOCK',
                severity: 'CRITICAL',
                titleVi: 'Hết hàng',
                detailVi: 'Tồn khả dụng = 0',
                evidenceRefs: ['ev_stock_prod1']
            }],
            candidateRecommendations: [{
                itemId: 'prod-1',
                itemName: 'Cà phê lon',
                itemType: 'PRODUCT',
                ruleCode: 'OUT_OF_STOCK',
                actionVi: 'Tạm ngừng mở bán và kiểm tra kho thực tế.',
                rationaleVi: 'Tồn khả dụng bằng 0.',
                evidenceRefs: ['ev_stock_prod1']
            }],
            auditRef: 'audit-1',
            checkpointRef: 'ckpt-1',
            limitations: purpose === 'PACKAGED_INVENTORY_ANALYSIS' ? [] : ['test']
        }),
        checkpoint: async event => { events.push(event); }
    });

    const state = await graph.invoke({
        request: {
            requestId: 'inv_1700000000000_0123456789abcdef',
            actorId: 'admin-1',
            prompt: 'Analyze packaged inventory',
            budget: 0,
            mode: 'PLAN',
            purpose: 'PACKAGED_INVENTORY_ANALYSIS'
        },
        graphId: 'b'.repeat(64),
        status: 'RUNNING'
    });

    const out = graphResult(state);
    assert.equal(out.status, 'SUCCEEDED');
    assert.ok(out.inventoryAnalysisResult);
    assert.equal(out.inventoryAnalysisResult.verificationStatus, 'VERIFIED');
    assert.equal(out.inventoryAnalysisResult.scope, 'PRODUCT');
    const nodes = events.map(e => e.node);
    assert.ok(nodes.includes('inventory_analysis_purpose'));
    assert.ok(nodes.includes('evidence_verification'));
    assert.ok(nodes.includes('audit'));
    assert.ok(!nodes.includes('purchase_planning'));
    assert.ok(!nodes.includes('d4_planning'));
});

test('2. Server-enforced allowlist hard-blocks all purchasing tools in both inventory analysis purposes', async () => {
    const blockedTools = [
        'getPurchaseDraftPlan',
        'findIngredientSuppliers',
        'calculateReorderQuantity',
        'estimatePurchaseCost',
        'getOpenPurchaseRequests',
        'reconcilePurchaseDemand',
        'createDraftPurchaseRequest'
    ];
    for (const purpose of ['PACKAGED_INVENTORY_ANALYSIS', 'PREPARED_INVENTORY_ANALYSIS']) {
        for (const tool of blockedTools) {
            assert.equal(FORBIDDEN_PURCHASE_TOOLS.has(tool), true);
            assert.equal(isToolAllowedForPurpose(purpose, tool), false);
            assert.throws(() => assertToolAllowedForInventoryAnalysis(purpose, tool), /TOOL_DENIED_BY_PURPOSE/);
        }
    }

    const registry = createToolRegistry({
        authorize: async () => true,
        suppliers: async () => [],
        availability: async () => ({ ingredientId: 'ing-1', baseUnit: 'g', quantity: 10, reserved: 0, available: 10, active: true, rowVersion: 1 }),
        purchaseDraftPlan: async () => ({})
    }, 'MOCK');

    const deniedSupplier = await selectToolForTask({
        version: TOOL_SELECTION_VERSION,
        actorId: 'admin-1',
        purpose: 'PREPARED_INVENTORY_ANALYSIS',
        objective: 'SUPPLIER',
        dataQuality: 'VERIFIED',
        requiredInformation: ['SUPPLIERS'],
        availableInformation: [],
        dependencyIds: [],
        completedDependencyIds: [],
        inputs: { ingredientId: 'ing-1' },
        previousOutcome: 'NOT_RUN',
        recoveryCount: 0
    }, registry, async () => true);
    assert.equal(deniedSupplier.status, 'DENIED');
    assert.equal(deniedSupplier.selectionReason, 'TOOL_NOT_ALLOWED');

    const deniedDraft = await selectToolForTask({
        version: TOOL_SELECTION_VERSION,
        actorId: 'admin-1',
        purpose: 'PACKAGED_INVENTORY_ANALYSIS',
        objective: 'EXPLICIT',
        requestedTool: 'getPurchaseDraftPlan',
        dataQuality: 'VERIFIED',
        requiredInformation: ['STOCK'],
        availableInformation: [],
        dependencyIds: [],
        completedDependencyIds: [],
        inputs: { productId: 'prod-1' },
        previousOutcome: 'NOT_RUN',
        recoveryCount: 0
    }, registry, async () => true);
    assert.equal(deniedDraft.status, 'DENIED');
    assert.equal(deniedDraft.selectionReason, 'TOOL_NOT_ALLOWED');
});

test('3. Semantic verifier rejects false-alarm stockout (100 stock, 10 threshold, 5/day), blocks PR actions, and flags STALE data', () => {
    const evidence = [{
        evidenceRef: 'ev_stock_safe',
        kind: 'PACKAGED_STOCK',
        itemId: 'prod-safe',
        itemName: 'Nước suối',
        itemType: 'PRODUCT',
        sourceId: 'inventory:inv-safe',
        sourceVersion: '1'.repeat(64),
        rowVersion: 3,
        movementCursor: '100',
        readAt: '2026-12-11T12:00:00.000Z',
        provenance: 'BACKEND_ATTESTED',
        metrics: { available: 100, minThreshold: 10, dailyRate7d: 5, coverageDays: 20 }
    }];

    // False-alarm stockout + forbidden PR creation recommendation -> both MUST be UNVERIFIED
    const rejected = verifyInventoryAnalysisResult({
        analysisId: 'inv_1',
        purpose: 'PACKAGED_INVENTORY_ANALYSIS',
        graphId: 'c'.repeat(64),
        analyzedAt: '2026-12-11T12:00:00.000Z',
        auditRef: 'audit-2',
        checkpointRef: 'ckpt-2',
        evidence,
        candidateFindings: [{
            itemId: 'prod-safe',
            itemName: 'Nước suối',
            itemType: 'PRODUCT',
            ruleCode: 'STOCKOUT_RISK',
            severity: 'CRITICAL',
            titleVi: 'Nguy cơ thiếu hàng nghiêm trọng',
            detailVi: 'LLM kết luận sai.',
            evidenceRefs: ['ev_stock_safe']
        }],
        candidateRecommendations: [{
            itemId: 'prod-safe',
            itemName: 'Nước suối',
            itemType: 'PRODUCT',
            ruleCode: 'SAFE_STOCK',
            actionVi: 'Tạo PR mua thêm 500 chai ngay lập tức.',
            rationaleVi: 'Đặt mua sớm.',
            evidenceRefs: ['ev_stock_safe']
        }]
    });
    assert.equal(rejected.findings[0].verificationStatus, 'UNVERIFIED');
    assert.equal(rejected.recommendations[0].verificationStatus, 'UNVERIFIED');
    assert.equal(rejected.verificationStatus, 'UNVERIFIED');

    // Changed rowVersion / sourceVersion -> MUST be STALE
    const stale = verifyInventoryAnalysisResult({
        analysisId: 'inv_2',
        purpose: 'PACKAGED_INVENTORY_ANALYSIS',
        graphId: 'd'.repeat(64),
        analyzedAt: '2026-12-11T12:00:00.000Z',
        auditRef: 'audit-3',
        checkpointRef: 'ckpt-3',
        evidence,
        candidateFindings: [{
            itemId: 'prod-safe',
            itemName: 'Nước suối',
            itemType: 'PRODUCT',
            ruleCode: 'SAFE_STOCK',
            severity: 'INFO',
            titleVi: 'Tồn an toàn',
            detailVi: 'Đủ hàng.',
            evidenceRefs: ['ev_stock_safe']
        }],
        candidateRecommendations: [],
        freshness: { 'prod-safe': { sourceVersion: '2'.repeat(64), rowVersion: 4 } }
    });
    assert.equal(stale.findings[0].verificationStatus, 'STALE');
    assert.equal(stale.verificationStatus, 'STALE');
});

test('4. Session ID namespace, config hash sensitivity, and zero purchase imports in inventory analysis modules', () => {
    assert.equal(validInventoryAnalysisSessionId('inv_1700000000000_0123456789abcdef'), true);
    assert.equal(validInventoryAnalysisSessionId('scan_1700000000000_0123456789abcdef'), false);

    const h1 = computeAnalysisConfigHash('PACKAGED_INVENTORY_ANALYSIS');
    const h2 = computeAnalysisConfigHash('PREPARED_INVENTORY_ANALYSIS');
    assert.notEqual(h1, h2);

    const isolatedFiles = [
        path.join(__dirname, '../src/services/inventory-analysis-session.ts'),
        path.join(__dirname, '../src/services/inventory-analysis.service.ts'),
        path.join(__dirname, '../src/workflows/evaluation/inventory-analysis-verifier.ts'),
        path.join(__dirname, '../../api/src/modules/agent/inventory-analysis-evidence.service.ts')
    ];
    for (const file of isolatedFiles) {
        const src = fs.readFileSync(file, 'utf8');
        assert.equal(/purchase-scan-session|optimized-purchase-batch|procurement-milp|automatic-purchase-draft|purchase-order\.service/.test(src), false, `Forbidden purchase import found in ${file}`);
    }
});
