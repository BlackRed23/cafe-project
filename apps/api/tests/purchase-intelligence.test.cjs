const test = require('node:test');
const assert = require('node:assert/strict');
const { Prisma } = require('@cafe-project/database');
const {
    isValidPackConversion,
    groupAssessmentsBySupplier
} = require('../dist/modules/purchase/purchase-intelligence.service');

const makeAssessment = ({
    itemType,
    itemId,
    name,
    baseUnit = itemType === 'INGREDIENT' ? 'g' : 'chai',
    supplierId = null,
    supplierName = null,
    orderQuantity = 10,
    unitPrice = '50000.00',
    purchaseUnit = 'thùng',
    conversionQuantity = '10',
    supplierHoldReason = null,
    missingInfo = [],
    netReplenishmentBase = '10'
}) => ({
    itemType,
    itemId,
    inventoryId: itemType === 'PRODUCT' ? `inv_${itemId}` : undefined,
    name,
    baseUnit,
    stock: {
        itemType,
        itemId,
        name,
        sku: `SKU_${itemId}`,
        baseUnit,
        physical: new Prisma.Decimal(2),
        reserved: new Prisma.Decimal(0),
        eligible: new Prisma.Decimal(2),
        available: new Prisma.Decimal(2),
        threshold: new Prisma.Decimal(10),
        eligibleInboundBase: new Prisma.Decimal(0),
        allOpenInboundBase: new Prisma.Decimal(0),
        hasActivePr: false,
        activePrIds: [],
        valid: true
    },
    demand: {
        dailyRate: new Prisma.Decimal(1),
        rates7_14_30: [new Prisma.Decimal(1), new Prisma.Decimal(1), new Prisma.Decimal(1)],
        planningDays: 7,
        leadTimeDays: 2,
        horizonDays: 9,
        demandDuringHorizon: new Prisma.Decimal(9),
        targetInventory: new Prisma.Decimal(19),
        netReplenishmentBase: new Prisma.Decimal(netReplenishmentBase),
        hasHistory: true,
        notes: `Nhu cầu ${name}`
    },
    selectedSupplier: supplierId ? {
        supplierId,
        supplierName,
        mappingId: `map_${itemId}_${supplierId}`,
        mappingUpdatedAt: new Date(),
        purchaseUnit,
        conversionQuantity: new Prisma.Decimal(conversionQuantity),
        leadTimeDays: 2,
        minOrderQuantity: 1,
        orderQuantity,
        orderQuantityBase: new Prisma.Decimal(orderQuantity).mul(conversionQuantity),
        unitPrice: new Prisma.Decimal(unitPrice),
        subtotal: new Prisma.Decimal(unitPrice).mul(orderQuantity),
        shippingFeeApplied: new Prisma.Decimal(0),
        totalEstimatedCost: new Prisma.Decimal(unitPrice).mul(orderQuantity),
        isPreferred: false,
        supplyConfirmed: true,
        supplyAvailablePacks: orderQuantity + 5,
        supplyMinimumShelfLifeDays: 60,
        shelfLifeRisk: false,
        selectionReason: `NCC ${supplierName}`
    } : null,
    candidates: [],
    supplierHoldReason,
    missingInfo,
    status: missingInfo.length > 0 ? 'NEEDS_ADMIN_VERIFICATION' : 'READY',
    reasonCode: null,
    notes: `Đánh giá ${name}`
});

test('isValidPackConversion validates mass/volume conversions and packaged integer constraints', () => {
    assert.equal(isValidPackConversion('kg', 'g', new Prisma.Decimal('1000'), false), true);
    assert.equal(isValidPackConversion('kg', 'g', new Prisma.Decimal('500'), false), false);
    assert.equal(isValidPackConversion('thùng', 'chai', new Prisma.Decimal('24'), true), true);
    assert.equal(isValidPackConversion('thùng', 'chai', new Prisma.Decimal('24.5'), true), false);
});

test('groupAssessmentsBySupplier groups mixed products and ingredients by supplier and isolates missing suppliers', () => {
    const assessments = [
        makeAssessment({
            itemType: 'PRODUCT', itemId: 'p1', name: 'Trà đào đóng chai',
            supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 40, unitPrice: '15000.00'
        }),
        makeAssessment({
            itemType: 'PRODUCT', itemId: 'p2', name: 'Cà phê lon',
            supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 20, unitPrice: '18000.00'
        }),
        makeAssessment({
            itemType: 'INGREDIENT', itemId: 'i1', name: 'Đường cát',
            supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 10, unitPrice: '22000.00'
        }),
        makeAssessment({
            itemType: 'INGREDIENT', itemId: 'i2', name: 'Sữa tươi',
            supplierId: 'sup2', supplierName: 'NCC 02', orderQuantity: 20, unitPrice: '30000.00'
        }),
        makeAssessment({
            itemType: 'PRODUCT', itemId: 'p3', name: 'Bánh quy chưa có NCC',
            supplierId: null, supplierHoldReason: 'NO_ELIGIBLE_SUPPLIER', missingInfo: ['SUPPLIER', 'UNIT_PRICE'],
            netReplenishmentBase: '12'
        }),
        makeAssessment({
            itemType: 'INGREDIENT', itemId: 'i3', name: 'Bột matcha chưa có NCC',
            supplierId: null, supplierHoldReason: 'NO_ELIGIBLE_SUPPLIER', missingInfo: ['SUPPLIER', 'UNIT_PRICE'],
            netReplenishmentBase: '500'
        })
    ];

    const groups = groupAssessmentsBySupplier(assessments);
    assert.equal(groups.length, 4, 'Expected 2 supplier groups + 2 isolated missing-supplier groups');

    const g1 = groups.find(g => g.supplierId === 'sup1');
    assert.ok(g1);
    assert.equal(g1.items.length, 3);
    assert.equal(g1.totalAmount.toFixed(2), (40 * 15000 + 20 * 18000 + 10 * 22000).toFixed(2));

    const g2 = groups.find(g => g.supplierId === 'sup2');
    assert.ok(g2);
    assert.equal(g2.items.length, 1);

    const missingGroups = groups.filter(g => g.supplierId === null);
    assert.equal(missingGroups.length, 2);
    assert.ok(missingGroups.every(g => g.items.length === 1 && g.supplierHoldReason === 'NO_ELIGIBLE_SUPPLIER'));
});

test('groupAssessmentsBySupplier consolidates duplicate item lines within the same supplier', () => {
    const groups = groupAssessmentsBySupplier([
        makeAssessment({ itemType: 'PRODUCT', itemId: 'p1', name: 'Trà đào', supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 12, unitPrice: '10000.00' }),
        makeAssessment({ itemType: 'PRODUCT', itemId: 'p1', name: 'Trà đào', supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 12, unitPrice: '10000.00' })
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].items.length, 1);
    assert.equal(groups[0].items[0].quantity, 24);
    assert.equal(groups[0].totalAmount.toFixed(2), '240000.00');
});

const { resolvePurchaseRequestLineage } = require('../dist/modules/purchase/purchase.service');
const { prisma } = require('@cafe-project/database');
const { createUnifiedPurchaseRequests } = require('../dist/modules/purchase/purchase-intelligence.service');

const HASH_1 = '1'.repeat(64);
const HASH_2 = '2'.repeat(64);
const ACTION_1 = 'a'.repeat(64);
const ACTION_2 = 'b'.repeat(64);

const makeAuditRow = ({
    id,
    graphId,
    action = 'AGENT_LANGGRAPH_READONLY',
    scanSessionId = 'scan_1',
    ingredientId,
    productId,
    result = 'SUCCESS',
    fallback_used = false,
    reference_type = 'AgentGraphReadOnly'
}) => ({
    id,
    action,
    reference_type,
    reference_id: graphId,
    result,
    fallback_used,
    triggered_at: new Date('2026-12-23T05:00:00.000Z'),
    output: JSON.stringify({
        graphId,
        scanSessionId,
        ...(ingredientId ? { perception: [{ ingredientId }] } : {}),
        ...(productId ? { productEvidence: [{ productId }] } : {})
    })
});

test('AC01/AC02/AC03/AC11: resolvePurchaseRequestLineage maps direct, multi-item, preliminary, and ADMIN-triggered origins', () => {
    const { agentOrigins, itemOriginStatus } = resolvePurchaseRequestLineage({
        requestNumber: 'AI-req-1',
        aiGenerated: false, // ADMIN-triggered Agent PR (AC11)
        requestedBy: 'admin-1',
        agentProposalId: null,
        demandSourceKey: 'agent-batch:abc',
        items: [
            {
                id: 'line-1',
                ingredientId: 'ing-1',
                productId: null,
                sourceAuditId: 'audit-1',
                actionGraphId: ACTION_1,
                sourceAudit: makeAuditRow({ id: 'audit-1', graphId: HASH_1, ingredientId: 'ing-1', scanSessionId: 'scan-a' }),
                sourceItems: []
            },
            {
                id: 'line-2',
                ingredientId: null,
                productId: 'prod-1',
                sourceAuditId: 'audit-2',
                actionGraphId: null, // Preliminary PR has no Action Graph (AC03)
                sourceAudit: makeAuditRow({
                    id: 'audit-2',
                    graphId: HASH_2,
                    action: 'AGENT_LANGGRAPH_PRODUCT_READONLY',
                    productId: 'prod-1',
                    scanSessionId: 'scan-b'
                }),
                sourceItems: []
            }
        ]
    });

    assert.equal(agentOrigins.length, 2);
    assert.equal(itemOriginStatus.get('line-1'), 'DIRECT');
    assert.equal(itemOriginStatus.get('line-2'), 'DIRECT');
    assert.deepEqual(agentOrigins[0], {
        lineItemId: 'line-1',
        sourceItemId: 'line-1',
        auditId: 'audit-1',
        graphId: HASH_1,
        actionGraphId: ACTION_1,
        scanSessionId: 'scan-a',
        analyzedAt: '2026-12-23T05:00:00.000Z',
        sourceType: 'DIRECT'
    });
    assert.deepEqual(agentOrigins[1], {
        lineItemId: 'line-2',
        sourceItemId: 'line-2',
        auditId: 'audit-2',
        graphId: HASH_2,
        actionGraphId: null,
        scanSessionId: 'scan-b',
        analyzedAt: '2026-12-23T05:00:00.000Z',
        sourceType: 'DIRECT'
    });
});

test('AC09: resolvePurchaseRequestLineage traces aggregated PR back to all merged source items', () => {
    const { agentOrigins, itemOriginStatus } = resolvePurchaseRequestLineage({
        requestNumber: 'PR-MERGED-123',
        aiGenerated: false,
        requestedBy: 'admin-1',
        agentProposalId: null,
        demandSourceKey: 'aggregation:req-1',
        items: [
            {
                id: 'merged-line-1',
                ingredientId: 'ing-1',
                productId: null,
                sourceAuditId: null,
                actionGraphId: null,
                sourceAudit: null,
                sourceItems: [
                    {
                        id: 'src-line-1',
                        ingredientId: 'ing-1',
                        productId: null,
                        sourceAuditId: 'audit-1',
                        actionGraphId: ACTION_1,
                        sourceAudit: makeAuditRow({ id: 'audit-1', graphId: HASH_1, ingredientId: 'ing-1', scanSessionId: 'scan-1' })
                    },
                    {
                        id: 'src-line-2',
                        ingredientId: 'ing-1',
                        productId: null,
                        sourceAuditId: 'audit-2',
                        actionGraphId: ACTION_2,
                        sourceAudit: makeAuditRow({ id: 'audit-2', graphId: HASH_2, ingredientId: 'ing-1', scanSessionId: 'scan-2' })
                    }
                ]
            }
        ]
    });

    assert.equal(itemOriginStatus.get('merged-line-1'), 'INHERITED');
    assert.equal(agentOrigins.length, 2);
    assert.equal(agentOrigins[0].sourceType, 'INHERITED');
    assert.equal(agentOrigins[0].sourceItemId, 'src-line-1');
    assert.equal(agentOrigins[0].auditId, 'audit-1');
    assert.equal(agentOrigins[1].sourceType, 'INHERITED');
    assert.equal(agentOrigins[1].sourceItemId, 'src-line-2');
    assert.equal(agentOrigins[1].auditId, 'audit-2');
});

test('AC05/AC08/AC12/AC13: manual vs unavailable vs mismatched audit lineage classification', () => {
    const manual = resolvePurchaseRequestLineage({
        requestNumber: 'PR-manual-1',
        aiGenerated: false,
        requestedBy: 'admin-1',
        agentProposalId: null,
        demandSourceKey: null,
        items: [{ id: 'm-1', ingredientId: 'ing-1', productId: null, sourceAuditId: null, sourceAudit: null, sourceItems: [] }]
    });
    assert.equal(manual.agentOrigins.length, 0);
    assert.equal(manual.itemOriginStatus.get('m-1'), 'MANUAL');

    const historicalAi = resolvePurchaseRequestLineage({
        requestNumber: 'AI-legacy-1',
        aiGenerated: true,
        requestedBy: null,
        agentProposalId: null,
        demandSourceKey: 'audit:old',
        items: [{ id: 'h-1', ingredientId: 'ing-1', productId: null, sourceAuditId: null, sourceAudit: null, sourceItems: [] }]
    });
    assert.equal(historicalAi.agentOrigins.length, 0);
    assert.equal(historicalAi.itemOriginStatus.get('h-1'), 'UNAVAILABLE');

    const historicalAdminAi = resolvePurchaseRequestLineage({
        requestNumber: 'AI-legacy-admin',
        aiGenerated: false,
        requestedBy: 'admin-1',
        agentProposalId: null,
        demandSourceKey: 'agent-batch:old',
        items: [{ id: 'ha-1', ingredientId: 'ing-1', productId: null, sourceAuditId: null, sourceAudit: null, sourceItems: [] }]
    });
    assert.equal(historicalAdminAi.itemOriginStatus.get('ha-1'), 'UNAVAILABLE');

    // Wrong ingredient inside audit perception must be rejected (AC05/AC12)
    const mismatched = resolvePurchaseRequestLineage({
        requestNumber: 'AI-mismatch',
        aiGenerated: true,
        requestedBy: null,
        agentProposalId: null,
        demandSourceKey: null,
        items: [{
            id: 'bad-1',
            ingredientId: 'ing-1',
            productId: null,
            sourceAuditId: 'audit-wrong',
            actionGraphId: ACTION_1,
            sourceAudit: makeAuditRow({ id: 'audit-wrong', graphId: HASH_1, ingredientId: 'ing-OTHER' }),
            sourceItems: []
        }]
    });
    assert.equal(mismatched.agentOrigins.length, 0);
    assert.equal(mismatched.itemOriginStatus.get('bad-1'), 'UNAVAILABLE');
});

test('AC05/AC06/AC07: createUnifiedPurchaseRequests enforces verified origins, atomic rollback, and idempotent replay', async () => {
    const origTx = prisma.$transaction;
    let state = { prs: [], logs: [], agentLogs: { 'audit-1': makeAuditRow({ id: 'audit-1', graphId: HASH_1, ingredientId: 'ing-1' }) } };
    let failPrLog = false;

    const makeMockTx = () => ({
        $queryRaw: async () => [],
        purchaseRequest: {
            findMany: async ({ where }) => state.prs.filter(p =>
                p.demandSourceKey && p.demandSourceKey.startsWith(where.demandSourceKey.startsWith) &&
                p.requestedBy === where.requestedBy),
            create: async ({ data }) => {
                const pr = {
                    id: 'pr-' + (state.prs.length + 1),
                    requestNumber: data.requestNumber,
                    status: data.status,
                    supplierId: data.supplierId,
                    supplier: data.supplierId ? { id: data.supplierId, name: 'NCC' } : null,
                    supplierHoldReason: data.supplierHoldReason,
                    demandSourceKey: data.demandSourceKey,
                    requestedBy: data.requestedBy,
                    totalAmount: data.totalAmount,
                    items: data.items.create.map((it, idx) => ({
                        id: 'item-' + (idx + 1),
                        ingredientId: it.ingredient?.connect?.id ?? null,
                        productId: it.product?.connect?.id ?? null,
                        sourceAuditId: it.sourceAudit?.connect?.id ?? null,
                        actionGraphId: it.actionGraphId ?? null,
                        quantity: it.quantity,
                        unitPrice: it.unitPrice
                    }))
                };
                state.prs.push(pr);
                return pr;
            }
        },
        agentLog: {
            findMany: async ({ where }) => where.id.in.map(id => state.agentLogs[id]).filter(Boolean),
            create: async ({ data }) => {
                if (failPrLog) throw new Error('INJECTED_LOG_FAILURE');
                state.logs.push(data);
                return { id: 'log-' + state.logs.length, ...data };
            }
        }
    });

    prisma.$transaction = async (fn) => {
        const prevPrs = [...state.prs];
        const prevLogs = [...state.logs];
        try {
            return await fn(makeMockTx());
        } catch (err) {
            state.prs = prevPrs;
            state.logs = prevLogs;
            throw err;
        }
    };

    try {
        // AC05: missing origin when requireVerifiedOrigin is true
        await assert.rejects(
            () => createUnifiedPurchaseRequests({
                actorId: null,
                items: [{ itemType: 'INGREDIENT', itemId: 'ing-1' }],
                requireVerifiedOrigin: true,
                verify: async () => []
            }),
            err => err.code === 'GRAPH_EVIDENCE_UNVERIFIED'
        );
        assert.equal(state.prs.length, 0);

        // AC05: origin pointing to wrong item is rejected
        await assert.rejects(
            () => createUnifiedPurchaseRequests({
                actorId: null,
                items: [{ itemType: 'INGREDIENT', itemId: 'ing-1' }],
                requireVerifiedOrigin: true,
                verify: async () => [{
                    itemType: 'INGREDIENT',
                    itemId: 'ing-OTHER',
                    auditId: 'audit-1',
                    graphId: HASH_1,
                    actionGraphId: ACTION_1,
                    scanSessionId: 'scan-1'
                }]
            }),
            err => err.code === 'GRAPH_EVIDENCE_UNVERIFIED'
        );
        assert.equal(state.prs.length, 0);

        // AC05: nonexistent/invalid auditId in DB is rejected
        await assert.rejects(
            () => createUnifiedPurchaseRequests({
                actorId: null,
                items: [{ itemType: 'INGREDIENT', itemId: 'ing-1' }],
                requireVerifiedOrigin: true,
                verify: async () => [{
                    itemType: 'INGREDIENT',
                    itemId: 'ing-1',
                    auditId: 'audit-NONEXISTENT',
                    graphId: HASH_1,
                    actionGraphId: ACTION_1,
                    scanSessionId: 'scan-1'
                }]
            }),
            err => err.code === 'GRAPH_EVIDENCE_UNVERIFIED'
        );
        assert.equal(state.prs.length, 0);

        // AC06: replay returns existing PR without overwriting sourceAuditId
        state.prs.push({
            id: 'pr-existing',
            requestNumber: 'AI-existing',
            status: 'PENDING',
            supplierId: 'sup-1',
            supplier: { id: 'sup-1', name: 'NCC 1' },
            supplierHoldReason: null,
            demandSourceKey: 'audit:replay-key:0123456789abcdef',
            requestedBy: null,
            totalAmount: new Prisma.Decimal('100000.00'),
            items: [{
                id: 'item-existing',
                ingredientId: 'ing-1',
                productId: null,
                sourceAuditId: 'audit-1',
                actionGraphId: ACTION_1,
                quantity: 5,
                unitPrice: new Prisma.Decimal('20000.00')
            }]
        });
        const replayed = await createUnifiedPurchaseRequests({
            actorId: null,
            items: [{ itemType: 'INGREDIENT', itemId: 'ing-1' }],
            demandSourceKey: 'audit:replay-key',
            requireVerifiedOrigin: true,
            verify: async () => { throw new Error('SHOULD_NOT_REVERIFY_ON_REPLAY'); }
        });
        assert.equal(replayed.created.length, 1);
        assert.equal(replayed.created[0].replayed, true);
        assert.equal(state.prs.length, 1);
        assert.equal(state.prs[0].items[0].sourceAuditId, 'audit-1');
    } finally {
        prisma.$transaction = origTx;
    }
});
