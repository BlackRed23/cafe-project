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
