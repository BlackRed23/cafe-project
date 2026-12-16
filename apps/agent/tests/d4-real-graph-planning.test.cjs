'use strict';
/**
 * Real AgentWorkflow -> actual LangGraph StateGraph -> actual UnifiedToolRegistry
 * using isolated, test-owned memory and authenticated policy test doubles.
 * NOT HTTP/JWT or PostgreSQL E2E; never treat fixture tool data as Backend live.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { AgentWorkflow, MockAgentRepository } = require('../fixtures/agent-workflow.ts');
const { createToolRegistry } = require('../src/tools/registry/tool-registry.ts');

async function fixture({ stocktake = false, suppliers = true, inbound = false,
    deny = false, toolFailure = false, drift = false,
    supplierUnavailable = false, unverifiedForecast = false,
    supplierConfirmed = false, purchaseFlow = false, crashAfterPrCommit = false,
    demandRisk, llmSelection = null } = {}) {
    const now = new Date().toISOString();
    const actor = 'admin-d4';
    const ingredientId = 'milk-d4';
    const stock = { id: ingredientId, ingredientId, remaining: '12000',
        reserved: '0', version: '6' };
    const p = {
        ingredientId, baseUnit: 'ml', physicalQuantity: '12000',
        reservedQuantity: '0', eligibleQuantity: '12000', availableQuantity: '12000',
        thresholdQuantity: '15000', belowThreshold: true,
        excludedQuantityByReason: { expired: '0', qualityHold: '0' },
        lotBreakdown: [{ id: 'lot-d4', quantityRemaining: '12000',
            qualityStatus: 'AVAILABLE', expirationDate: '2099-01-01T00:00:00.000Z',
            eligible: true }], rowVersion: 5, movementCursor: '18',
        sourceReadAt: now, dataQualityStatus: 'VERIFIED',
        warnings: ['BELOW_THRESHOLD'], requiresRevalidation: true,
        pendingStocktakes: stocktake ? 1 : 0
    };
    const pending = stocktake ? {
        ingredientId, stocktakeId: 'count-d4', stocktakeStatus: 'PENDING_APPROVAL',
        stocktakeRevision: 2, rowVersion: 5, movementCursor: '18',
        officialBase: '12000', hypotheticalBase: '9000',
        observedVarianceBase: '-3000', targetBase: '15000', baseUnit: 'ml',
        entryRevisions: [{ batchId: 'lot-d4', revision: 1, observedCursor: '18' }],
        sourceDigest: 'a'.repeat(64)
    } : null;
    const context = {
        actorId: actor, perception: p, demandDailyBase: '5000',
        leadTimeDays: 2, safetyStockBase: '5000',
        stocktake: pending, incomingBase: inbound ? '2000' : '0',
        activePurchaseRequests: 0, purchaseOrderIds: inbound ? ['po-d4'] : [],
        supplierShelfLifeDays: 14, now,
        ...(supplierUnavailable ? { supplierAvailability: {
            supplierId: 'supplier-d4', status: 'UNAVAILABLE',
            checkedAt: now, source: 'BACKEND_SUPPLIER_CONFIRMATION'
        } } : supplierConfirmed ? { supplierAvailability: {
            supplierId: 'supplier-d4', status: 'VERIFIED_AVAILABLE',
            checkedAt: now, source: 'BACKEND_SUPPLIER_CONFIRMATION'
        } } : {}),
        provenance: { source: 'GRAPH_AUTHENTICATED_BACKEND', verifiedAt: now,
            rowVersion: 5, movementCursor: '18', demandBasis: 'OBSERVED_ORDER_CONSUME',
            demandRecords: 30, policyRef: 'policy-d4' }
    };
    if (unverifiedForecast) delete context.provenance;
    let calls = [];
    let writes = 0;
    let contextReads = 0;
    let proposal = null, approved = false, purchaseRequestId = null;
    let createCalls = 0, executeCalls = 0;
    const llmCalls = [];
    const supplierList = suppliers ? [{ supplierId: 'supplier-d4', ingredientId,
        purchaseUnit: 'bottle', conversionQuantity: 1000, baseUnit: 'ml',
        pricePerBaseUnit: .02 }] : [];
    const backend = {
        authorize: async (_who, permission) => {
            if (deny || !['inventory.read', 'supplier.read', 'purchase.plan'].includes(permission)) {
                throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            }
        },
        availability: async id => {
            calls.push('getIngredientAvailability');
            return { ingredientId: id, baseUnit: 'ml', quantity: 12000,
                reserved: 0, available: 12000, active: true, rowVersion: 5 };
        },
        batches: async id => {
            calls.push('getIngredientBatches');
            return { ingredientId: id, baseUnit: 'ml',
                batches: [{ id: 'lot-d4', quantityRemaining: 12000,
                    expirationDate: '2099-01-01T00:00:00.000Z', receivedAt: now }] };
        },
        suppliers: async () => {
            calls.push('findIngredientSuppliers');
            if (toolFailure) throw Object.assign(new Error('SERVICE_UNAVAILABLE'), { statusCode: 503 });
            return supplierList;
        },
        reorder: async () => {
            calls.push('calculateReorderQuantity');
            return { ingredientId, supplierId: 'supplier-d4', baseUnit: 'ml',
                quantity: 3000, packs: 3, purchaseUnit: 'bottle',
                conversionQuantity: 1000, minOrderQuantity: 2,
                aggregateAvailable: 12000, eligibleStock: 12000, usableStock: 12000,
                unknownExpiryStock: 0, observedConsumption: 150000, dailyConsumption: 5000,
                demandRecords: 30, demandBasis: 'OBSERVED_ORDER_CONSUME',
                demandFrom: new Date(Date.parse(now) - 30 * 86400000).toISOString(),
                demandTo: now, targetStock: 15000, planningDays: 2, leadTimeDays: 2,
                safetyDays: 1, ingredientVersion: 5, supplierUpdatedAt: now,
                capturedAt: now, settingsSource: 'DATABASE', estimatedCost: '60.00',
                policyVersion: 'OBSERVED_CONSUMPTION_V1',
                reservationPolicy: 'ALL_RESERVED_FROM_ELIGIBLE', priceKind: 'REFERENCE' };
        },
        stocktake: async () => {
            calls.push('getStocktakeStatus');
            return { source: 'PUBLIC_BUSINESS_STOCKTAKE_API',
                stocktakeId: 'count-d4', ingredientId, status: 'PENDING_APPROVAL',
                revision: 2, checkedAt: now, pendingApproval: true, uncountedLots: 0,
                unapprovedVariances: [{ batchId: 'lot-d4', varianceBase: '-3000.000',
                    observedCursor: '18', openingCursor: '18',
                    qualityAtOpen: 'AVAILABLE', qualityCurrent: 'AVAILABLE' }],
                warnings: [], requiresFreshRead: true, createsAdjustment: false,
                grantsApproval: false, decision: 'REVIEW_ONLY' };
        }
    };
    const registry = createToolRegistry(backend, 'BACKEND');
    const repo = new MockAgentRepository();
    await repo.atomic(s => { s.permissions[actor] = ['agent.run', 'inventory.read']; });
    const business = {
        demandRisk, toolRegistry: registry,
        authorize: async (_who, permission) => {
            if (deny || _who !== actor ||
                !['agent.run', 'inventory.read', 'supplier.read', 'purchase.plan'].includes(permission)) {
                throw new Error('FORBIDDEN');
            }
        },
        inventory: async () => [stock],
        perceiveInventory: async () => [p],
        recommendInventory: async () => {
            if (stocktake) throw new Error('STOCKTAKE_UNCERTAIN');
            return [{ ingredientId, baseUnit: 'ml', available: '12000',
                minStock: '15000', targetStock: '15000',
                recommendedBaseQuantity: '3000', sourceVersion: '6' }];
        },
        sourceVersions: async () => ({}),
        atomic: async () => { writes++; throw Error('NO_WRITES'); },
        purchaseReceipt: async () => { writes++; throw Error('NO_WRITES'); },
        createPurchase: async () => { writes++; throw Error('NO_WRITES'); }
        ,...(purchaseFlow ? {
            createD4Proposal: async (who, graphId, ctx, recommendation) => {
                assert.equal(who, actor);
                assert.equal(ctx.perception.ingredientId, ingredientId);
                assert.equal(recommendation.status, 'REVIEW_CANDIDATE');
                createCalls++;
                const proposed = { proposalId: 'graph-'+graphId, version: 1,
                    contentHash: 'a'.repeat(64) };
                if (proposal) assert.deepEqual(proposal, proposed);
                else proposal = proposed;
                return proposed;
            },
            inspectProposal: async (who, reference) => {
                assert.equal(who, actor);assert.deepEqual(reference, proposal);
                const status = purchaseRequestId ? 'EXECUTED' :
                    approved ? 'APPROVED_AWAITING_BACKEND' : 'PENDING_APPROVAL';
                return { ...proposal, backendStatus: status, observedAt: new Date().toISOString(),
                    httpStatus: 200, approved, rejected: false,
                    purchaseRequestPresent: Boolean(purchaseRequestId),
                    decisionActorId: approved ? actor : null,
                    decisionAt: approved ? new Date().toISOString() : null,
                    rejectionReasonHash: null, writesPerformed: false };
            },
            executeD4ApprovedProposal: async (_who, graphId, ref) => {
                assert.equal(_who,actor);assert.equal(ref.proposalId,'graph-'+graphId);
                if (!approved) throw Error('APPROVAL_REQUIRED');
                executeCalls++;
                purchaseRequestId ??= 'pr-d4';
                if (crashAfterPrCommit && executeCalls===1) throw Error('NETWORK_LOST_AFTER_COMMIT');
                return { purchaseRequestId };
            }
        } : {})
    };
    const provider = {
        plan: async () => { throw Error('NO_LEGACY_PLAN'); },
        ...(llmSelection ? { planDynamic: async (prompt, tools, policy) => {
            llmCalls.push({ tools: tools.map(tool => tool.name), policy: policy.toolChoicePolicy });
            const step = llmSelection === 'INVALID' ?
                { tool: 'createDraftPurchaseRequest', input: {} } :
                { tool: llmSelection, input: { ingredientId } };
            return { goal: 'Select trusted read', steps: [
                { id: 'llm-first', ...step, dependsOn: [] }
            ] };
        } } : {})
    };
    const agent = new AgentWorkflow(repo, business, provider,
        ['inventory.read', 'inventory.recommend'], () => new Date(), true,
    undefined, undefined, async () => {
        contextReads++;
        return drift && contextReads > 1
            ? { ...context, activePurchaseRequests: 1 } : context;
    });
    const request = { actorId: actor, requestId: randomUUID(), prompt: 'Verified milk purchasing analysis',
        budget: 2, mode: 'PLAN', d4Intelligence: true,
        ...(purchaseFlow ? { purchaseFlow: true } : {}) };
    return { agent, repo, request, context, get calls(){return calls.slice();},
        get writes(){return writes;}, get contextReads(){return contextReads;}, llmCalls,
        approve: () => { approved = true; },
        get proposalCreateCalls(){return createCalls;},
        get prExecuteCalls(){return executeCalls;},
        get prCount(){return Number(Boolean(purchaseRequestId));} };
}

async function run(opts) {
    const f = await fixture(opts);
    const result = await f.agent.runLangGraph(f.request);
    const stored = f.repo.snapshot().graphRuns[result.graphId];
    assert.ok(stored);
    assert.equal(stored.status, result.status);
    assert.deepEqual(stored.trace, result.trace);
    assert.equal(f.writes, 0);
    assert.ok(!result.trace.some(e => ['planner', 'human_approval',
        'backend_execution'].includes(e.node)));
    if (process.env.D4_GRAPH_TRACE_OUT) {
        fs.mkdirSync(path.dirname(process.env.D4_GRAPH_TRACE_OUT), {recursive:true});
        fs.appendFileSync(process.env.D4_GRAPH_TRACE_OUT, JSON.stringify({
            evidenceType: 'ISOLATED_MEMORY_REAL_LANGGRAPH_REGISTRY_NOT_POSTGRESQL',
            requestId: f.request.requestId, graphId: result.graphId, status: result.status,
            registryHandlersInvoked: f.calls, businessWrites: f.writes,
            checkpointTraceEqualsGraph: true, plan: result.d4Plan ?? null,
            recommendation: result.d4Recommendation ?? null, trace: stored.trace
        }) + '\n');
    }
    if (process.env.D4_DEBUG === 'YES') {
        console.error(JSON.stringify({ status: result.status, calls: f.calls,
            nodes: result.trace.map(e => [e.node,e.status,e.code,e.tool]),
            plan: result.d4Plan, recommendation: result.d4Recommendation }, null, 2));
    }
    return { f, result, stored };
}

test('D4 real StateGraph holds uncertain legacy stocktake before procurement analysis', async () => {
    const { f, result, stored } = await run({ stocktake: true });
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.d4Recommendation, undefined);
    assert.equal(result.d4ThresholdScenario, undefined);
    assert.deepEqual(f.calls, []);
    assert.ok(stored.trace.some(e => e.code === 'STOCKTAKE_UNCERTAIN'));
    assert.ok(!stored.trace.some(e => e.node === 'd4_registry_execution'));
    assert.equal(f.writes, 0);
});

test('D4 opt-in LLM-selected independent READ executes first inside the SAME StateGraph', async () => {
    const previous = process.env.AGENT_GRAPH_LLM_READ_PLANNER;
    process.env.AGENT_GRAPH_LLM_READ_PLANNER = 'YES';
    try {
        const { f, result, stored } = await run({ llmSelection: 'findIngredientSuppliers' });
        assert.equal(f.llmCalls.length, 1);
        assert.equal(f.llmCalls[0].policy, 'REQUIRES_TOOL');
        assert.ok(f.llmCalls[0].tools.includes('findIngredientSuppliers'));
        assert.equal(result.d4Plan.steps[0].tool, 'findIngredientSuppliers');
        assert.equal(f.calls[0], 'findIngredientSuppliers');
        assert.ok(stored.trace.some(event => event.node === 'd4_planning' &&
            event.status === 'LLM_READ_SELECTION_VERIFIED' &&
            event.tool === 'findIngredientSuppliers'));
        assert.ok(stored.trace.some(event => event.node === 'd4_registry_execution' &&
            event.tool === 'findIngredientSuppliers' &&
            event.status === 'REGISTERED_READ_VERIFIED'));
        assert.ok(!f.calls.includes('getStocktakeStatus'));
        assert.equal(f.writes, 0);
        assert.equal(result.status, 'HELD_POLICY');
    } finally {
        if (previous === undefined) delete process.env.AGENT_GRAPH_LLM_READ_PLANNER;
        else process.env.AGENT_GRAPH_LLM_READ_PLANNER = previous;
    }
});

test('D4 opt-in rejects an LLM WRITE tool before any procurement dispatch', async () => {
    const previous = process.env.AGENT_GRAPH_LLM_READ_PLANNER;
    process.env.AGENT_GRAPH_LLM_READ_PLANNER = 'YES';
    try {
        const { f, result, stored } = await run({ llmSelection: 'INVALID' });
        assert.equal(f.llmCalls.length, 1);
        assert.ok(stored.trace.some(event => event.node === 'd4_planning' &&
            event.status === 'PLANNING_HELD'));
        assert.ok(!stored.trace.some(event => event.status === 'LLM_READ_SELECTION_VERIFIED'));
        assert.equal(result.status, 'HELD_POLICY');
        assert.equal(f.writes, 0);
    } finally {
        if (previous === undefined) delete process.env.AGENT_GRAPH_LLM_READ_PLANNER;
        else process.env.AGENT_GRAPH_LLM_READ_PLANNER = previous;
    }
});

test('D4 no pending stocktake has different selected tools and no hypothetical inventory', async () => {
    const { f, result } = await run({stocktake:false});
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.d4Recommendation.hypothetical, null);
    assert.equal(result.d4Recommendation.confirmed.shortageBase, '3000');
    assert.ok(!f.calls.includes('getStocktakeStatus'));
    assert.equal(result.d4Plan.steps.length, 4);
});

test('D4 verified inventory holds without verified demand forecast or a hypothetical stocktake', async () => {
    const { f, result } = await run({ unverifiedForecast:true });
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.d4Plan.status, 'HOLD');
    assert.equal(result.d4Recommendation.confirmed, null);
    assert.ok(result.d4Recommendation.reasons.includes('TRUSTED_PROVENANCE_MISSING_OR_STALE'));
    assert.equal(result.d4ThresholdScenario, undefined);
    assert.equal(result.d4Recommendation.authorizedToPurchase, false);
    assert.equal(f.writes, 0);
    assert.ok(!f.calls.includes('getStocktakeStatus'));
});

test('D4 missing supplier never mints purchase order or approval', async () => {
    const { result } = await run({suppliers:false});
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.d4Recommendation.supplier, null);
});

test('D4 verified supplier unavailable removes reorder step and requires replanning', async () => {
    const { result, f } = await run({supplierUnavailable:true,stocktake:false});
    assert.equal(result.status, 'HELD_POLICY');
    assert.ok(!f.calls.includes('calculateReorderQuantity'));
    assert.ok(result.d4Plan.reasons.includes('SUPPLIER_UNAVAILABLE_REPLAN_REQUIRED'));
    assert.equal(result.d4Recommendation.supplier, null);
});

test('D4 risk failure ends in audit before registry or proposal creation', async () => {
    const { f, result } = await run({ demandRisk: async () => { throw Error('UNAVAILABLE'); } });
    assert.equal(result.status, 'HELD_POLICY');
    assert.equal(result.trace.find(event => event.node === 'inventory_analysis').edge, 'backend_demand_risk');
    assert.equal(result.trace.at(-2).edge, 'audit');
    assert.equal(result.trace.at(-1).node, 'audit');
    assert.equal(f.contextReads, 0);
    assert.equal(f.writes, 0);
});

test('D4 resume preserves the exhausted retry budget', async () => {
    const { f, result } = await run({ toolFailure: true });
    const resumed = await f.agent.runLangGraph({ ...f.request, mode: 'RESUME' });
    assert.equal(resumed.graphId, result.graphId);
    assert.equal(resumed.status, 'HELD_POLICY');
    assert.equal(resumed.trace.some(event => event.node === 'd4_replanning'), false);
    const durable = f.repo.snapshot().graphRuns[result.graphId];
    assert.equal(durable.trace.filter(event => event.node === 'd4_replanning').length, 1);
    assert.equal(resumed.d4Plan.replanCount, 1);
    assert.equal(f.writes, 0);
});

test('D4 tool failure rechecks/replans at most once then HOLD', async () => {
    const { f, result } = await run({toolFailure:true});
    assert.equal(result.status, 'HELD_POLICY');
    assert.ok(f.calls.filter(s => s === 'findIngredientSuppliers').length <= 2);
    assert.ok(result.trace.some(e => e.node === 'd4_replanning'));
    assert.equal(result.d4Recommendation.authorizedToPurchase, false);
});

test('D4 failed LLM-selected supplier read preserves independent inventory reads', async () => {
    const previous = process.env.AGENT_GRAPH_LLM_READ_PLANNER;
    process.env.AGENT_GRAPH_LLM_READ_PLANNER = 'YES';
    try {
        const { f, result, stored } = await run({
            llmSelection: 'findIngredientSuppliers', toolFailure: true
        });
        assert.equal(f.calls[0], 'findIngredientSuppliers');
        assert.equal(result.status, 'HELD_POLICY');
        for (const tool of ['getIngredientAvailability', 'getIngredientBatches']) {
            assert.ok(f.calls.includes(tool), `Independent read omitted: ${tool}`);
            assert.ok(stored.trace.some(e => e.tool === tool && e.status === 'REGISTERED_READ_VERIFIED'));
        }
        assert.ok(f.calls.filter(tool => tool === 'findIngredientSuppliers').length <= 2);
        assert.equal(result.d4Recommendation.authorizedToPurchase, false);
        assert.equal(f.writes, 0);
    } finally {
        if (previous === undefined) delete process.env.AGENT_GRAPH_LLM_READ_PLANNER;
        else process.env.AGENT_GRAPH_LLM_READ_PLANNER = previous;
    }
});

test('D4 mid-run source drift stops before a business write', async () => {
    const { result } = await run({drift:true});
    assert.equal(result.status, 'HELD_POLICY');
    assert.ok(result.trace.some(e => e.status === 'SOURCE_CHANGED_REPLAN_REQUIRED'));
    assert.equal(result.d4Recommendation, undefined);
});

test('D4 denied actor never queries Registry or inventory', async () => {
    const { f, result } = await run({deny:true});
    assert.equal(result.status, 'HELD_POLICY');
    assert.deepEqual(f.calls, []);
    assert.equal(result.trace[0].node, 'intake');
});

test('D4 repeated PLAN is durable replay, never executes tools twice', async () => {
    const { f, result } = await run();
    const calls = f.calls.length;
    const replay = await f.agent.runLangGraph(f.request);
    assert.equal(replay.graphId, result.graphId);
    assert.equal(f.calls.length, calls);
    assert.equal(replay.status, 'HELD_POLICY');
    assert.deepEqual(replay.d4Plan, result.d4Plan);
    assert.deepEqual(replay.d4Recommendation, result.d4Recommendation);
    assert.deepEqual(replay.d4ThresholdScenario, result.d4ThresholdScenario);
});

test('Opt-in actual StateGraph owns draft, observes distinct ADMIN approval and verifies one PR on same graphId', async () => {
    const old = [process.env.AGENT_GRAPH_PURCHASING, process.env.AGENT_GRAPH_PG_READONLY];
    process.env.AGENT_GRAPH_PURCHASING = 'YES';
    process.env.AGENT_GRAPH_PG_READONLY = 'YES';
    try {
        const f = await fixture({ stocktake:false, supplierConfirmed:true, purchaseFlow:true });
        const planned = await f.agent.runLangGraph(f.request);
        assert.equal(planned.status,'AWAITING_APPROVAL');
        assert.equal(f.proposalCreateCalls,1);
        assert.equal(f.prCount,0);
        assert.equal(planned.proposalReference?.proposalId,'graph-'+planned.graphId);
        assert.ok(planned.trace.some(x=>x.node==='d4_proposal_create' &&
            x.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
        const cached=await f.agent.runLangGraph(f.request);
        assert.equal(cached.graphId,planned.graphId);
        assert.equal(f.proposalCreateCalls,1);
        f.approve();
        const resumed=await f.agent.runLangGraph({...f.request,mode:'RESUME'});
        assert.equal(resumed.graphId,planned.graphId);
        assert.equal(resumed.trace.findLast(event => event.node === 'intake').edge, 'd4_proposal_observe');
        assert.equal(resumed.status,'SUCCEEDED');
        assert.equal(f.prCount,1);
        assert.equal(f.prExecuteCalls,1);
        assert.equal(resumed.purchaseRequestId,'pr-d4');
        assert.ok(resumed.trace.some(x=>x.node==='d4_proposal_execute' && x.status==='PR_VERIFIED'));
        const store=f.repo.snapshot().graphRuns[planned.graphId];
        assert.equal(store.status,'SUCCEEDED');
        assert.equal(store.purchaseProposal.proposalId,'graph-'+planned.graphId);
        assert.equal(store.purchaseRequestId,'pr-d4');
        assert.deepEqual(store.trace,resumed.trace);
    } finally {
        [process.env.AGENT_GRAPH_PURCHASING,process.env.AGENT_GRAPH_PG_READONLY]=old;
    }
});

test('Opt-in StateGraph recovers a lost commit response via same reference and no duplicate PR', async () => {
    const old = [process.env.AGENT_GRAPH_PURCHASING, process.env.AGENT_GRAPH_PG_READONLY];
    process.env.AGENT_GRAPH_PURCHASING='YES';
    process.env.AGENT_GRAPH_PG_READONLY='YES';
    try {
        const f=await fixture({stocktake:false,supplierConfirmed:true,purchaseFlow:true,
            crashAfterPrCommit:true});
        const planned=await f.agent.runLangGraph(f.request);
        assert.equal(planned.status,'AWAITING_APPROVAL');
        f.approve();
        const held=await f.agent.runLangGraph({...f.request,mode:'RESUME'});
        assert.equal(held.status,'HELD_POLICY');
        assert.equal(f.prCount,1);
        assert.ok(!held.trace.some(x=>x.status==='PR_VERIFIED'));
        const recovered=await f.agent.runLangGraph({...f.request,mode:'RESUME'});
        assert.equal(recovered.status,'SUCCEEDED');
        assert.equal(recovered.graphId,planned.graphId);
        assert.equal(f.prCount,1);
        assert.equal(f.proposalCreateCalls,1);
        assert.equal(f.prExecuteCalls,2);
    }finally{
        [process.env.AGENT_GRAPH_PURCHASING,process.env.AGENT_GRAPH_PG_READONLY]=old;
    }
});
