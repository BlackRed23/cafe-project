const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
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

test('purchase-intelligence pure helpers: isValidPackConversion and groupAssessmentsBySupplier', () => {
    assert.equal(isValidPackConversion('kg', 'g', new Prisma.Decimal('1000'), false), true);
    assert.equal(isValidPackConversion('kg', 'g', new Prisma.Decimal('500'), false), false);
    assert.equal(isValidPackConversion('thùng', 'chai', new Prisma.Decimal('24'), true), true);
    assert.equal(isValidPackConversion('thùng', 'chai', new Prisma.Decimal('24.5'), true), false);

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

    const dupGroups = groupAssessmentsBySupplier([
        makeAssessment({ itemType: 'PRODUCT', itemId: 'p1', name: 'Trà đào', supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 12, unitPrice: '10000.00' }),
        makeAssessment({ itemType: 'PRODUCT', itemId: 'p1', name: 'Trà đào', supplierId: 'sup1', supplierName: 'NCC 01', orderQuantity: 12, unitPrice: '10000.00' })
    ]);
    assert.equal(dupGroups.length, 1);
    assert.equal(dupGroups[0].items.length, 1);
    assert.equal(dupGroups[0].items[0].quantity, 24);
    assert.equal(dupGroups[0].totalAmount.toFixed(2), '240000.00');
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

test('AC01/AC02/AC03/AC09/AC11: resolvePurchaseRequestLineage maps direct, multi-item, preliminary, ADMIN and aggregated merged origins', () => {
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

    const merged = resolvePurchaseRequestLineage({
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

    assert.equal(merged.itemOriginStatus.get('merged-line-1'), 'INHERITED');
    assert.equal(merged.agentOrigins.length, 2);
    assert.equal(merged.agentOrigins[0].sourceType, 'INHERITED');
    assert.equal(merged.agentOrigins[0].sourceItemId, 'src-line-1');
    assert.equal(merged.agentOrigins[0].auditId, 'audit-1');
    assert.equal(merged.agentOrigins[1].sourceType, 'INHERITED');
    assert.equal(merged.agentOrigins[1].sourceItemId, 'src-line-2');
    assert.equal(merged.agentOrigins[1].auditId, 'audit-2');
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

// Transferred from purchasing-f2-reorder-eligibility.test.cjs
{
    const { calculateIngredientReorder } = require('../src/common/ingredient-reorder.ts');
    const D = v => new Prisma.Decimal(String(v));
    const now = new Date('2026-11-20T12:00:00.000Z');
    const from = new Date(now.getTime() - 30 * 86400000);
    const receivedAt = new Date('2026-11-01T00:00:00.000Z');
    const supplier = { supplierId: 'sup-f2', purchaseUnit: 'gói', conversionQuantity: 25,
        minOrderQuantity: 2, leadTimeDays: 1, pricePerBaseUnit: 0.1,
        updatedAt: new Date('2026-11-19T00:00:00.000Z') };
    const settings = { days: 7, source: 'DATABASE' };
    const sample = (baseUnit = 'gram') => ({
        id: 'ingredient-f2', baseUnit, quantity: D(100), reserved: D(0),
        minThreshold: D(70), rowVersion: 4, batches: [
            { id: 'fresh', quantityRemaining: D(50), receivedAt,
                qualityStatus: 'AVAILABLE', expirationDate: new Date('2099-01-01T00:00:00.000Z') },
            { id: 'old', quantityRemaining: D(20), receivedAt,
                qualityStatus: 'AVAILABLE', expirationDate: new Date('2026-01-01T00:00:00.000Z') },
            { id: 'held', quantityRemaining: D(30), receivedAt,
                qualityStatus: 'QUARANTINED', expirationDate: new Date('2099-01-02T00:00:00.000Z') }
        ]
    });

    test('F2: calculateIngredientReorder canonicalizes gram/g, rejects invalid baseUnit, and excludes expired/quarantined/recalled stock', () => {
        const gram = calculateIngredientReorder(sample('gram'), [], supplier, settings, from, now);
        const g = calculateIngredientReorder(sample('g'), [], supplier, settings, from, now);
        assert.equal(gram.eligibleStock, 50);
        assert.equal(gram.packs, 2);
        assert.equal(gram.quantity, g.quantity);
        assert.equal(gram.packs, g.packs);
        assert.throws(() => calculateIngredientReorder(sample('boxes'), [], supplier, settings, from, now),
            /Unsupported planning snapshot/);

        const row = sample();
        row.batches[2].qualityStatus = 'RECALLED';
        const out = calculateIngredientReorder(row, [], supplier, settings, from, now);
        assert.equal(out.aggregateAvailable, 100);
        assert.equal(out.eligibleStock, 50);
        assert.equal(out.usableStock, 50);
        assert.equal(out.quantity, 50);
        assert.equal(out.packs, 2);
    });
}

// Transferred from staff-po-receipt-context.test.cjs
{
    const fs = require('node:fs');
    const path = require('node:path');
    const vm = require('node:vm');
    const http = require('node:http');
    const { createRequire } = require('node:module');
    const apiRequire = createRequire(path.resolve(__dirname, '../package.json'));
    const ts = apiRequire('typescript');
    const express = apiRequire('express');
    const source = fs.realpathSync(path.resolve(__dirname, '../src'));
    const selections = [];
    let receiptPosts = 0;
    let discrepancyPosts = 0;
    let adminDetailCalls = 0;
    const seedOrder = {
        id: 'po-123', status: 'PARTIALLY_RECEIVED', supplierId: 'PRIVATE-ID',
        supplierName: 'PRIVATE NAME', recipientEmail: 'PRIVATE@invalid.test',
        totalAmount: 250000, currency: 'VND', purchaseRequestId: 'PR-PRIVATE',
        items: [{ id: 'line-1', ingredientId: 'ingredient-1', quantityOrdered: 15,
            quantityReceived: 6, unit: 'kg', conversionToBase: { toString: () => '1000' },
            unitPrice: '50000', currency: 'VND' }]
    };
    const db = {
        purchaseOrder: {
            async findUnique({ where, select }) {
                selections.push(select);
                if (where.id !== seedOrder.id) return null;
                assert.deepEqual(Object.keys(select).sort(), ['id', 'items', 'status']);
                assert.deepEqual(Object.keys(select.items.select).sort(), [
                    'conversionToBase', 'id', 'ingredientId', 'quantityOrdered',
                    'quantityReceived', 'requestItem', 'unit'
                ]);
                assert.deepEqual(Object.keys(select.items.select.requestItem.select.ingredient.select).sort(), [
                    'expiryClassification', 'expiryClassificationRequired'
                ]);
                return {
                    id: seedOrder.id, status: seedOrder.status,
                    items: seedOrder.items.map(({ id, ingredientId, quantityOrdered, quantityReceived, unit, conversionToBase }) =>
                        ({ id, ingredientId, quantityOrdered, quantityReceived, unit, conversionToBase,
                           requestItem: { ingredient: { expiryClassification: 'PERISHABLE', expiryClassificationRequired: true } } }))
                };
            }
        },
        goodsReceipt: {
            async findMany({ where, select }) {
                assert.ok(['staff-1', 'admin-1'].includes(where.receivedBy));
                assert.equal(where.purchaseOrderId, 'po-123');
                assert.deepEqual(Object.keys(select), ['idempotencyKey']);
                return [{ idempotencyKey: where.receivedBy === 'staff-1' ? 'own-receipt-uuid' : 'admin-receipt-uuid' }];
            }
        },
        purchaseDeliveryDiscrepancy: {
            async findMany({ where, select }) {
                assert.ok(['staff-1', 'admin-1'].includes(where.actorId));
                assert.equal(where.purchaseOrderId, 'po-123');
                assert.deepEqual(Object.keys(select), ['requestId']);
                return [{ requestId: where.actorId === 'staff-1' ? 'own-discrepancy-uuid' : 'admin-discrepancy-uuid' }];
            }
        }
    };
    class LocalHttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
    const sendSuccess = (res, code, message, data) => res.status(code).json({ success: true, message, data });
    const sendError = (res, code, message) => res.status(code).json({ success: false, message, data: null });
    function compile(relative, mocks) {
        const file = path.join(source, relative);
        const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }
        }).outputText;
        const exports = {};
        vm.runInNewContext(output, { exports, require: name => {
            if (Object.hasOwn(mocks, name)) return mocks[name];
            if (name === 'express') return express;
            throw new Error(`Disallowed test import: ${relative} -> ${name}`);
        }, console, process: { env: {} } }, { filename: file });
        return exports;
    }
    const auth = compile('modules/auth/auth.middleware.ts', {
        '../../common/http-error': { HttpError: LocalHttpError },
        '../../common/response': { sendError },
        './security-denial-audit': { recordBackendDenial: async () => {} },
    });
    const principals = new Map([
        ['staff-token', { id: 'staff-1', role: 'STAFF', email: 'staff@test.invalid' }],
        ['customer-token', { id: 'cust-1', role: 'CUSTOMER', email: 'customer@test.invalid' }],
        ['admin-token', { id: 'admin-1', role: 'ADMIN', email: 'admin@test.invalid' }],
    ]);
    const authenticate = auth.createAuthMiddleware({
        verifyAuthToken(token) { if (!principals.has(token)) throw new LocalHttpError(401, 'Bad token'); return principals.get(token); },
        async getCurrentUser(id) {
            const actor = [...principals.values()].find(a => a.id === id);
            if (!actor) throw new LocalHttpError(401, 'No current user');
            return actor;
        }
    });
    const receiptViews = compile('modules/purchase/purchase-receipt-context.service.ts', {
        '@cafe-project/database': { prisma: db },
        '../../common/http-error': { HttpError: LocalHttpError }
    });
    const purchaseOrderService = {
        async get(_id, actor) { adminDetailCalls++; assert.equal(actor.role, 'ADMIN'); return seedOrder; },
        async receive(_id, input) { receiptPosts++; return { order: { ...seedOrder, receipts: [{ id: 'receipt-1', idempotencyKey: input.requestId, receivedBy: 'staff-1', supplierInvoiceNo: 'HIDDEN-INVOICE' }] }, purchaseRequest: { totalAmount: 9000, supplier: { email: 'HIDDEN-SUPPLIER' } }, replayed: false, isStockSafe: true }; },
        async discrepancy(_id, input) { discrepancyPosts++; return { replayed: false, discrepancy: { id: 'discrepancy-1', requestId: input.requestId, purchaseOrderItemId: 'line-1', status: 'HELD', observedQuantity: { toString: () => '4' }, acceptedQuantity: { toString: () => '0' }, rejectedQuantity: { toString: () => '4' }, reason: 'PRIVATE-REASON', evidence: { secret: 'PRIVATE-EVIDENCE' }, actorId: 'staff-1' } }; }
    };
    const route = compile('modules/purchase/purchase.route.ts', {
        '../../common/async-handler': { asyncHandler: fn => (req, res, next) => void Promise.resolve(fn(req, res, next)).catch(next) },
        '../../common/validate': { validateBody: () => (_req, _res, next) => next() },
        '../auth/auth.middleware': { authenticate, requireRole: auth.requireRole },
        './purchase.controller': {}, './purchase.validator': {}, '../email/email.controller': {},
        './purchase-order.service': { purchaseOrderService },
        './purchase-receipt-context.service': { purchaseReceiptContextService: receiptViews.purchaseReceiptContextService, staffReceiptResult: receiptViews.staffReceiptResult, staffDiscrepancyResult: receiptViews.staffDiscrepancyResult },
        './purchase-order.validator': {}, '../../common/response': { sendSuccess }, '@cafe-project/database': { prisma: db }
    }).purchaseOrderRoutes;
    const app = express();
    app.use(express.json());
    app.use('/api/purchase-orders', route);
    app.use((error, _req, res, _next) => sendError(res, error.statusCode || 500, error.message));
    const { request: inProcReq } = require('./in-process-http.cjs');
    const req = async (url, token, method = 'GET') => {
        const headers = token ? { authorization: `Bearer ${token}` } : {};
        if (method === 'POST') headers['content-type'] = 'application/json';
        const res = await inProcReq(app, url, { method, headers, ...(method === 'POST' ? { body: JSON.stringify({ requestId: 'my-write-uuid' }) } : {}) });
        return { status: res.status, body: await res.json() };
    };
    const contextPath = '/api/purchase-orders/po-123/receipt-context';

    test('STAFF 200 returns only receipt-safe fields; CUSTOMER 403 and unauthenticated 401 do zero reads', async () => {
        const response = await req(contextPath, 'staff-token');
        assert.equal(response.status, 200);
        const result = response.body.data;
        assert.deepEqual(Object.keys(result).sort(), ['canReceive', 'discrepancyRequestIds', 'discrepancyRequirements', 'items', 'orderId', 'receiptRequestIds', 'receiptRequirements', 'status']);
        assert.equal(result.items[0].remainingQuantity, 9);
        const data = JSON.stringify(result);
        for (const secret of ['PRIVATE-ID', 'PRIVATE NAME', 'PRIVATE@invalid.test', '250000', '50000', 'PR-PRIVATE', 'supplierId', 'unitPrice', 'invoice', 'recipientEmail', 'currency']) {
            assert.equal(data.includes(secret), false, `Sensitive field leaked: ${secret}`);
        }
        const prior = selections.length;
        assert.equal((await req(contextPath, 'customer-token')).status, 403);
        assert.equal((await req(contextPath)).status, 401);
        assert.equal(selections.length, prior);
    });

    test('ADMIN full detail stays separate; STAFF full detail denied; unknown PO returns 404 without disclosure', async () => {
        assert.equal((await req('/api/purchase-orders/po-123', 'staff-token')).status, 403);
        const admin = await req('/api/purchase-orders/po-123', 'admin-token');
        assert.equal(admin.status, 200);
        assert.equal(admin.body.data.supplierName, 'PRIVATE NAME');
        assert.equal(adminDetailCalls, 1);
        assert.equal((await req(contextPath, 'admin-token')).status, 200);
        const notFound = await req('/api/purchase-orders/missing/receipt-context', 'staff-token');
        assert.equal(notFound.status, 404);
        assert.equal(notFound.body.data, null);
    });

    test('STAFF and ADMIN POST receipt/discrepancy preserve respective authorization and response shapes', async () => {
        const receipt = await req('/api/purchase-orders/po-123/receipts', 'staff-token', 'POST');
        const discrepancy = await req('/api/purchase-orders/po-123/discrepancies', 'staff-token', 'POST');
        assert.equal(receipt.status, 201);
        assert.equal(discrepancy.status, 201);
        for (const [payload, secrets] of [[receipt.body.data, ['HIDDEN-SUPPLIER','HIDDEN-INVOICE','PRIVATE NAME','unitPrice','purchaseRequest','supplier']], [discrepancy.body.data,['PRIVATE-REASON','PRIVATE-EVIDENCE','evidence','actorId']]]) {
            const data = JSON.stringify(payload);
            for (const secret of secrets) assert.equal(data.includes(secret), false, 'Leak: ' + secret);
        }
        assert.equal((await req('/api/purchase-orders/po-123/receipts', 'customer-token', 'POST')).status, 403);
        assert.equal((await req('/api/purchase-orders/po-123/discrepancies', undefined, 'POST')).status, 401);
        assert.equal(receiptPosts, 1);
        assert.equal(discrepancyPosts, 1);

        const adminReceipt = await req('/api/purchase-orders/po-123/receipts', 'admin-token', 'POST');
        const adminDisc = await req('/api/purchase-orders/po-123/discrepancies', 'admin-token', 'POST');
        assert.equal(adminReceipt.status, 201);
        assert.equal(adminDisc.status, 201);
        assert.equal(adminReceipt.body.data.order.supplierName, 'PRIVATE NAME');
        assert.equal(adminReceipt.body.data.purchaseRequest.supplier.email, 'HIDDEN-SUPPLIER');
        assert.equal(adminDisc.body.data.discrepancy.reason, 'PRIVATE-REASON');
    });
}
