const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

// Require explicit disposable PostgreSQL URL; never fall back to apps/api/.env (cafedb).
const pgUrl = process.env.CAFE_REGRESSION_PG_URL || process.env.DATABASE_URL;
assert.ok(pgUrl, 'Disposable CAFE_REGRESSION_PG_URL is required for PostgreSQL suite');
const parsedPgUrl = new URL(pgUrl);
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(parsedPgUrl.hostname.toLowerCase()), `Refusing non-loopback PG host: ${parsedPgUrl.hostname}`);
assert.notEqual(parsedPgUrl.pathname.replace(/^\//, '').toLowerCase(), 'cafedb', 'Refusing business database cafedb');
process.env.DATABASE_URL = pgUrl;

const {
    prisma,
    Prisma,
    savePurchaseReconciliationProposal,
    loadVerifiedReconciliationProposals,
    clearPurchaseReconciliationProposal
} = require('@cafe-project/database');
const { readAutomaticPurchasePlan } = require('../dist/modules/purchase/automatic-purchase-draft.service');
const { purchaseService } = require('../dist/modules/purchase/purchase.service');
const { purchaseOrderService } = require('../dist/modules/purchase/purchase-order.service');
const { poDecisionSchema } = require('../dist/modules/purchase/purchase-order.validator');
const { markPurchaseRequestPaidSchema } = require('../dist/modules/purchase/purchase.validator');
const { getInventories } = require('../dist/modules/inventory/inventory.service');
const { simulateSaleService } = require('../dist/modules/simulate-sale/simulate-sale.service');
const { TOOL_CONTRACTS } = require('../../agent/dist/tools/contracts/tool-contracts');

const prefix = `recon_t_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

async function findAdminUser() {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true, email: true } });
    assert.ok(admin, 'Expected an active ADMIN user in PostgreSQL');
    return admin;
}

test('TC01-TC12 Purchase Request Reconciliation & Cancel Proposal on real PostgreSQL', async () => {
    const [dbIdentity] = await prisma.$queryRaw`SELECT current_database() AS db`;
    assert.ok(dbIdentity && String(dbIdentity.db).toLowerCase() !== 'cafedb', 'Refusing write to business database cafedb');
    const admin = await findAdminUser();
    const created = {
        categoryIds: [],
        supplierIds: [],
        productIds: [],
        inventoryIds: [],
        prIds: [],
        poIds: [],
        orderIds: [],
        alertKeys: []
    };

    const futureExpiry = new Date(Date.now() + 180 * 86400000);

    try {
        const category = await prisma.category.create({
            data: { name: `${prefix}_cat` }
        });
        created.categoryIds.push(category.id);

        const supplier = await prisma.supplier.create({
            data: { name: `${prefix}_sup`, email: `${prefix}@supplier.local`, status: 'ACTIVE' }
        });
        created.supplierIds.push(supplier.id);

        const createPackagedProduct = async (suffix, qty, minThreshold, withSupplier = true) => {
            const product = await prisma.product.create({
                data: {
                    name: `${prefix}_${suffix}`,
                    sku: `${prefix.toUpperCase()}_${suffix.toUpperCase()}`,
                    price: new Prisma.Decimal('25000'),
                    categoryId: category.id,
                    requiresRecipe: false,
                    isActive: true,
                    servingUnit: 'gói'
                }
            });
            created.productIds.push(product.id);
            const inventory = await prisma.inventory.create({
                data: {
                    productId: product.id,
                    quantity: qty,
                    reservedStock: 0,
                    minThreshold,
                    unit: 'gói'
                }
            });
            created.inventoryIds.push(inventory.id);
            const batch = await prisma.inventoryBatch.create({
                data: {
                    inventoryId: inventory.id,
                    batchCode: `${prefix}_B_${suffix}`,
                    quantity: qty,
                    expirationDate: futureExpiry
                }
            });
            if (withSupplier) {
                await prisma.supplierProduct.create({
                    data: {
                        supplierId: supplier.id,
                        productId: product.id,
                        price: new Prisma.Decimal('15000'),
                        minOrderQuantity: 10,
                        leadTimeDays: 2,
                        isPreferred: true,
                        purchaseUnit: 'thùng',
                        conversionQuantity: 10,
                        conversionTargetUnit: 'gói'
                    }
                });
            }
            created.alertKeys.push(`agent.inventory-alert.v1.PRODUCT.${product.id}`);
            created.alertKeys.push(`agent.inventory-alert.v1.PRODUCT.${product.id}.warning`);
            return { product, inventory, batch };
        };

        const createPr = async ({ supplierId, status = 'PENDING', items }) => {
            const pr = await prisma.purchaseRequest.create({
                data: {
                    requestNumber: `PR-${prefix}-${randomUUID().slice(0, 8)}`,
                    status,
                    supplierId: supplierId ?? null,
                    aiGenerated: true,
                    totalAmount: new Prisma.Decimal('150000'),
                    items: {
                        create: items.map(item => ({
                            productId: item.productId,
                            inventoryId: item.inventoryId,
                            quantity: item.quantity,
                            unitPrice: new Prisma.Decimal('15000')
                        }))
                    }
                },
                include: { items: true }
            });
            created.prIds.push(pr.id);
            return pr;
        };

        // --- TC01: Restore when stock sufficient and NO PR -> STOCK_SUFFICIENT, no unnecessary Agent dispatch ---
        {
            const { product } = await createPackagedProduct('tc01', 100, 20, true);
            const sim = await simulateSaleService.run({ productId: product.id, quantity: 10 }, admin.id);
            assert.ok(sim.transactionId, 'TC01: expected simulation transactionId');
            const restored = await simulateSaleService.restoreBatch({ transactionIds: [sim.transactionId] }, admin.id);
            assert.equal(restored.succeededCount, 1);
            assert.equal(restored.agentEvaluation.status, 'STOCK_SUFFICIENT', 'TC01: stock sufficient without PR must not dispatch Agent');
        }

        // --- TC02 + TC08 + TC09 + TC11: Restore -> stock sufficient (140 > 30), PENDING PR -> CANCEL -> ADMIN confirm -> REJECTED + UI sync ---
        {
            const { product, inventory } = await createPackagedProduct('tc02', 140, 30, true);
            const pr = await createPr({
                supplierId: supplier.id,
                status: 'PENDING',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 40 }]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            // Validate Agent tool contract
            const parsedPlan = TOOL_CONTRACTS.getPurchaseDraftPlan.output.parse(plan);
            assert.equal(parsedPlan.decision, 'EXISTING');
            const recon = parsedPlan.review?.reconciliation;
            assert.ok(recon, 'TC02: expected structured reconciliation');
            assert.equal(recon.decision, 'CANCEL');
            assert.equal(recon.canCancelEntirePr, true);
            assert.equal(recon.recalculatedDemandBase, '0');
            assert.equal(recon.recommendedQuantityBase, '0');
            assert.equal(recon.currentPrQuantityBase, '40');
            assert.equal(recon.availableStock, '140');
            assert.equal(recon.minThreshold, '30');
            assert.equal(recon.dataCompleteness, 'PRELIMINARY_NO_SALES_HISTORY');
            assert.ok(recon.stateVersion && /^[a-f0-9]{64}$/.test(recon.stateVersion));

            // Persist proposal (as restricted-analysis does)
            const proposal = {
                proposalId: `recon_${randomUUID().replace(/-/g, '')}`,
                itemType: 'PRODUCT',
                itemId: product.id,
                purchaseRequestId: pr.id,
                purchaseRequestNumber: pr.requestNumber,
                purchaseRequestStatus: 'PENDING',
                availableStock: recon.availableStock,
                minThreshold: recon.minThreshold,
                recalculatedDemandBase: recon.recalculatedDemandBase,
                currentPrQuantityBase: recon.currentPrQuantityBase,
                recommendedQuantityBase: recon.recommendedQuantityBase,
                baseUnit: parsedPlan.review.baseUnit,
                inboundQuantityBase: recon.inboundBase,
                inboundEvidence: recon.inboundEvidence,
                decision: recon.decision,
                canCancelEntirePr: recon.canCancelEntirePr,
                multiItemPr: recon.multiItemPr,
                reason: recon.decisionReason,
                dataCompleteness: recon.dataCompleteness,
                evaluatedAt: recon.evaluatedAt,
                graphId: null,
                batchId: 'simrb_test_tc02',
                scanSessionId: 'event_test_tc02',
                stateVersion: recon.stateVersion
            };
            const save1 = await savePurchaseReconciliationProposal(prisma, proposal);
            assert.equal(save1.deduplicated, false);
            // TC11: deduplication when identical stateVersion & decision saved repeatedly (e.g. 30 restores)
            const save2 = await savePurchaseReconciliationProposal(prisma, { ...proposal, proposalId: `recon_${randomUUID().replace(/-/g, '')}` });
            assert.equal(save2.deduplicated, true, 'TC11: duplicate proposal for same PR + stateVersion must be deduplicated');

            // Verify Inventory API reflects CANCEL proposal while keeping hasOpenPurchaseRequest = true
            const invListBefore = await getInventories();
            const invRowBefore = invListBefore.find(row => row.productId === product.id);
            assert.ok(invRowBefore);
            assert.equal(invRowBefore.hasOpenPurchaseRequest, true, 'TC02: hasOpenPurchaseRequest must stay true until ADMIN confirms');
            assert.equal(invRowBefore.openPurchaseRequestReconciliationState, 'CANCEL');
            assert.equal(invRowBefore.openPurchaseRequestProposal?.decision, 'CANCEL');

            // Verify PR Detail API reflects non-stale CANCEL proposal
            const prBefore = await purchaseService.get(pr.id);
            assert.equal(prBefore.reconciliationProposal?.decision, 'CANCEL');
            assert.equal(prBefore.reconciliationProposal?.isStale, false);

            // TC08: ADMIN confirms cancel via reject()
            const rejectedPr = await purchaseService.reject(pr.id, {
                reason: 'ADMIN xác nhận hủy theo đề xuất AI Agent',
                proposalId: proposal.proposalId,
                expectedStateVersion: proposal.stateVersion
            }, admin.id);
            assert.equal(rejectedPr.status, 'REJECTED');
            assert.equal(rejectedPr.reconciliationProposal, null, 'TC09: REJECTED PR must not show active proposal');

            // Verify PR still exists in DB (not deleted) and PR_CANCEL_CONFIRMED logged
            const dbPr = await prisma.purchaseRequest.findUnique({ where: { id: pr.id } });
            assert.ok(dbPr && dbPr.status === 'REJECTED');
            const confirmLog = await prisma.agentLog.findFirst({
                where: { action: 'PR_CANCEL_CONFIRMED', reference_id: pr.id },
                orderBy: { triggered_at: 'desc' }
            });
            assert.ok(confirmLog, 'TC08: expected PR_CANCEL_CONFIRMED audit log');

            // TC09: Inventory UI API now shows hasOpenPurchaseRequest = false
            const invListAfter = await getInventories();
            const invRowAfter = invListAfter.find(row => row.productId === product.id);
            assert.ok(invRowAfter);
            assert.equal(invRowAfter.hasOpenPurchaseRequest, false, 'TC09: Inventory must clear open PR after cancel');
        }

        // --- TC03: Partial restore -> still short, PR is higher than new demand -> DECREASE ---
        {
            const { product, inventory } = await createPackagedProduct('tc03', 20, 30, true);
            await createPr({
                supplierId: supplier.id,
                status: 'PENDING',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 50 }]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            const recon = plan.review?.reconciliation;
            assert.equal(recon.decision, 'DECREASE', 'TC03: expected DECREASE when new demand (10) < PR qty (50)');
            assert.equal(recon.recommendedQuantityBase, '10');
            assert.equal(recon.canCancelEntirePr, false);
        }

        // --- TC04: Stock above threshold (50 > 30) BUT real sales forecast > 20 -> NOT CANCEL ---
        {
            const { product, inventory, batch } = await createPackagedProduct('tc04', 50, 30, true);
            await createPr({
                supplierId: supplier.id,
                status: 'PENDING',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 40 }]
            });
            // Insert real paid completed Order + OrderItem + ORDER ledger transaction 2 days ago (qty -70 -> 7d avg = 10/day -> horizon >= 50)
            const twoDaysAgo = new Date(Date.now() - 2 * 86400000);
            const order = await prisma.order.create({
                data: {
                    userId: admin.id,
                    status: 'COMPLETED',
                    paymentStatus: 'PAID',
                    totalAmount: new Prisma.Decimal('1750000'),
                    stockDeductedAt: twoDaysAgo,
                    createdAt: twoDaysAgo,
                    items: {
                        create: [{
                            productId: product.id,
                            quantity: 70,
                            price: new Prisma.Decimal('25000'),
                            consumptionStatus: 'COMMITTED',
                            committedAt: twoDaysAgo
                        }]
                    }
                },
                include: { items: true }
            });
            created.orderIds.push(order.id);
            await prisma.inventoryTransaction.create({
                data: {
                    productId: product.id,
                    legacyBatchId: batch.id,
                    type: 'ORDER',
                    quantity: new Prisma.Decimal('-70'),
                    referenceType: 'Order',
                    referenceId: order.id,
                    orderItemId: order.items[0].id,
                    performedBy: admin.id,
                    createdAt: twoDaysAgo
                }
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            const recon = plan.review?.reconciliation;
            assert.notEqual(recon.decision, 'CANCEL', 'TC04: must NOT recommend CANCEL when forecast demand > 0');
            assert.ok(Number(recon.recalculatedDemandBase) > 0, 'TC04: recalculated demand must be > 0');
        }

        // --- TC05: Preliminary PR without supplier -> still reconciles base demand ---
        {
            const { product, inventory } = await createPackagedProduct('tc05', 80, 20, false);
            await createPr({
                supplierId: null,
                status: 'PENDING',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 20 }]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            const recon = plan.review?.reconciliation;
            assert.equal(recon.decision, 'CANCEL', 'TC05: missing supplier must not block base demand reconciliation');
            assert.equal(recon.dataCompleteness, 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER');
        }

        // --- TC06: APPROVED PR or active PO -> REVIEW only, reject blocked ---
        {
            const { product, inventory } = await createPackagedProduct('tc06', 100, 20, true);
            const approvedPr = await createPr({
                supplierId: supplier.id,
                status: 'APPROVED',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 30 }]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            assert.equal(plan.review?.reconciliation?.decision, 'REVIEW', 'TC06: APPROVED PR must only propose REVIEW');
            assert.equal(plan.review?.reconciliation?.canCancelEntirePr, false);
            await assert.rejects(
                () => purchaseService.reject(approvedPr.id, { reason: 'Try reject approved' }, admin.id),
                (err) => err.statusCode === 409
            );
        }

        // --- TC07: Multi-item PR where another item still has shortage -> DECREASE (not CANCEL entire PR) ---
        {
            const itemA = await createPackagedProduct('tc07a', 120, 20, true); // sufficient
            const itemB = await createPackagedProduct('tc07b', 5, 30, true);   // still short!
            await createPr({
                supplierId: supplier.id,
                status: 'PENDING',
                items: [
                    { productId: itemA.product.id, inventoryId: itemA.inventory.id, quantity: 20 },
                    { productId: itemB.product.id, inventoryId: itemB.inventory.id, quantity: 30 }
                ]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', itemA.product.id);
            const recon = plan.review?.reconciliation;
            assert.equal(recon.multiItemPr, true);
            assert.equal(recon.canCancelEntirePr, false, 'TC07: must not cancel entire PR when itemB still needs restock');
            assert.equal(recon.decision, 'DECREASE');
        }

        // --- TC10: Stock changes BEFORE ADMIN confirms cancel -> STALE detected & blocked ---
        {
            const { product, inventory, batch } = await createPackagedProduct('tc10', 100, 20, true);
            const pr = await createPr({
                supplierId: supplier.id,
                status: 'PENDING',
                items: [{ productId: product.id, inventoryId: inventory.id, quantity: 30 }]
            });
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            const recon = plan.review.reconciliation;
            assert.equal(recon.decision, 'CANCEL');
            const proposalId = `recon_${randomUUID().replace(/-/g, '')}`;
            await savePurchaseReconciliationProposal(prisma, {
                proposalId,
                itemType: 'PRODUCT',
                itemId: product.id,
                purchaseRequestId: pr.id,
                purchaseRequestNumber: pr.requestNumber,
                purchaseRequestStatus: 'PENDING',
                availableStock: recon.availableStock,
                minThreshold: recon.minThreshold,
                recalculatedDemandBase: recon.recalculatedDemandBase,
                currentPrQuantityBase: recon.currentPrQuantityBase,
                recommendedQuantityBase: recon.recommendedQuantityBase,
                baseUnit: plan.review.baseUnit,
                inboundQuantityBase: recon.inboundBase,
                inboundEvidence: recon.inboundEvidence,
                decision: 'CANCEL',
                canCancelEntirePr: true,
                multiItemPr: false,
                reason: recon.decisionReason,
                dataCompleteness: recon.dataCompleteness,
                evaluatedAt: recon.evaluatedAt,
                graphId: null,
                batchId: null,
                scanSessionId: null,
                stateVersion: recon.stateVersion
            });

            // Now mutate stock BEFORE admin confirms!
            await prisma.inventory.update({ where: { id: inventory.id }, data: { quantity: 10 } });
            await prisma.inventoryBatch.update({ where: { id: batch.id }, data: { quantity: 10 } });

            // PR detail API must mark proposal as stale
            const verifiedMap = await loadVerifiedReconciliationProposals(prisma, [pr.id]);
            assert.equal(verifiedMap.get(pr.id)?.isStale, true, 'TC10: proposal must be marked stale after stock mutation');

            // Confirming stale proposal via reject() must fail with 409 PR_RECONCILIATION_STALE
            await assert.rejects(
                () => purchaseService.reject(pr.id, {
                    reason: 'Confirm stale cancel',
                    proposalId,
                    expectedStateVersion: recon.stateVersion
                }, admin.id),
                (err) => err.statusCode === 409 && err.code === 'PR_RECONCILIATION_STALE'
            );
            const staleLog = await prisma.agentLog.findFirst({
                where: { action: 'PR_RECONCILIATION_STALE', reference_id: pr.id }
            });
            assert.ok(staleLog, 'TC10: expected PR_RECONCILIATION_STALE audit log');
            const stillPending = await prisma.purchaseRequest.findUnique({ where: { id: pr.id } });
            assert.equal(stillPending.status, 'PENDING', 'TC10: PR must remain PENDING when stale cancel is blocked');
        }

        // --- TC12: Regression - low stock with NO open PR -> READY with purchase plan candidates ---
        {
            const { product } = await createPackagedProduct('tc12', 10, 30, true);
            const plan = await readAutomaticPurchasePlan('PRODUCT', product.id);
            const parsed = TOOL_CONTRACTS.getPurchaseDraftPlan.output.parse(plan);
            assert.equal(parsed.decision, 'READY', 'TC12: low stock without PR must remain READY');
            assert.ok(parsed.plan && parsed.plan.quantity >= 20);
            assert.ok(Array.isArray(parsed.candidates) && parsed.candidates.length >= 1);
        }
    } finally {
        // Clean up only our isolated test fixtures
        for (const prId of created.prIds) {
            await clearPurchaseReconciliationProposal(prisma, prId).catch(() => {});
        }
        if (created.alertKeys.length) {
            await prisma.systemSetting.deleteMany({ where: { key: { in: created.alertKeys } } }).catch(() => {});
        }
        if (created.prIds.length) {
            await prisma.agentLog.deleteMany({ where: { reference_id: { in: created.prIds } } }).catch(() => {});
            await prisma.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: { in: created.prIds } } }).catch(() => {});
            await prisma.purchaseRequest.deleteMany({ where: { id: { in: created.prIds } } }).catch(() => {});
        }
        if (created.productIds.length) {
            await prisma.agentLog.deleteMany({ where: { reference_id: { in: created.productIds } } }).catch(() => {});
            await prisma.inventoryTransaction.deleteMany({ where: { productId: { in: created.productIds } } }).catch(() => {});
            await prisma.supplierProduct.deleteMany({ where: { productId: { in: created.productIds } } }).catch(() => {});
        }
        if (created.orderIds.length) {
            await prisma.orderItem.deleteMany({ where: { orderId: { in: created.orderIds } } }).catch(() => {});
            await prisma.order.deleteMany({ where: { id: { in: created.orderIds } } }).catch(() => {});
        }
        if (created.inventoryIds.length) {
            await prisma.inventoryBatch.deleteMany({ where: { inventoryId: { in: created.inventoryIds } } }).catch(() => {});
            await prisma.inventory.deleteMany({ where: { id: { in: created.inventoryIds } } }).catch(() => {});
        }
        if (created.productIds.length) {
            await prisma.product.deleteMany({ where: { id: { in: created.productIds } } }).catch(() => {});
        }
        if (created.supplierIds.length) {
            await prisma.supplier.deleteMany({ where: { id: { in: created.supplierIds } } }).catch(() => {});
        }
        if (created.categoryIds.length) {
            await prisma.category.deleteMany({ where: { id: { in: created.categoryIds } } }).catch(() => {});
        }
    }
});

after(async () => {
    await prisma.$disconnect();
});

// BF-052: PO supplier response (confirm / reject) on real disposable PostgreSQL
test('BF-052: PO confirm/reject enforces ADMIN RBAC, SMTP/evidence guards, atomic PR/PO updates, idempotency, and rollback on real PostgreSQL', async () => {
    const [dbIdentity] = await prisma.$queryRaw`SELECT current_database() AS db`;
    assert.ok(dbIdentity && String(dbIdentity.db).toLowerCase() !== 'cafedb', 'Refusing write to business database cafedb');
    const admin = await findAdminUser();
    const adminActor = { id: admin.id, role: 'ADMIN' };
    const staffActor = { id: 'staff-bf052', role: 'STAFF' };
    const customerActor = { id: 'cust-bf052', role: 'CUSTOMER' };

    const tag = `bf052_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
    const supplier = await prisma.supplier.create({
        data: { name: `${tag}_sup`, email: `${tag}@supplier.local`, status: 'ACTIVE' }
    });
    const ingredient = await prisma.ingredient.create({
        data: { sku: `${tag.toUpperCase()}_ING`, name: `${tag}_ing`, baseUnit: 'g', quantity: 0, reserved: 0, minThreshold: 10, isActive: true }
    });
    const prIds = [];
    const poIds = [];

    const makePrAndPo = async (suffix, { poStatus = 'SMTP_SUBMITTED', qtyReceived = 0 } = {}) => {
        const pr = await prisma.purchaseRequest.create({
            data: {
                requestNumber: `${tag}_PR_${suffix}`,
                status: 'APPROVED',
                supplierId: supplier.id,
                requestedBy: admin.id,
                approvedBy: admin.id,
                approvedAt: new Date(),
                totalAmount: new Prisma.Decimal('100000.00'),
                items: {
                    create: [{ ingredientId: ingredient.id, quantity: 10, unitPrice: new Prisma.Decimal('10000.00') }]
                }
            },
            include: { items: true }
        });
        prIds.push(pr.id);
        const po = await prisma.purchaseOrder.create({
            data: {
                code: `${tag.toUpperCase()}_PO_${suffix}`,
                purchaseRequestId: pr.id,
                supplierId: supplier.id,
                supplierName: supplier.name,
                recipientEmail: supplier.email,
                currency: 'VND',
                status: poStatus,
                createdById: admin.id,
                items: {
                    create: [{
                        purchaseRequestItemId: pr.items[0].id,
                        ingredientId: ingredient.id,
                        quantityOrdered: 10,
                        quantityReceived: qtyReceived,
                        unit: 'kg',
                        conversionToBase: new Prisma.Decimal('1000'),
                        unitPrice: new Prisma.Decimal('10000.00'),
                        currency: 'VND'
                    }]
                }
            }
        });
        poIds.push(po.id);
        return { pr, po };
    };

    try {
        // Validator contract: poDecisionSchema rejects non-UUID / empty reason / unknown fields
        assert.equal(poDecisionSchema.safeParse({ requestId: 'not-uuid', reason: 'ok', evidenceReference: 'ref' }).success, false);
        assert.equal(poDecisionSchema.safeParse({ requestId: randomUUID(), reason: '  ', evidenceReference: 'ref' }).success, false);
        assert.equal(poDecisionSchema.safeParse({ requestId: randomUUID(), reason: 'ok', evidenceReference: 'ref', extra: 1 }).success, false);

        // RBAC: non-ADMIN denied 403 before DB reads; missing PO returns 404
        const baseDecision = (overrides = {}) => ({
            requestId: randomUUID(),
            reason: 'NCC xac nhan giao dung han',
            evidenceReference: `EMAIL-${randomUUID().slice(0, 8)}`,
            source: 'ADMIN_ATTESTATION',
            ...overrides
        });
        await assert.rejects(() => purchaseOrderService.confirm('missing-po', baseDecision(), staffActor), (e) => e.statusCode === 403);
        await assert.rejects(() => purchaseOrderService.reject('missing-po', baseDecision(), customerActor), (e) => e.statusCode === 403);
        await assert.rejects(() => purchaseOrderService.confirm('missing-po', baseDecision(), adminActor), (e) => e.statusCode === 404);

        // 1) SMTP_SUBMITTED without SMTP_ACCEPTED blocked with 409 PO_EMAIL_NOT_SENT; stale observedAt / missing sourceIdentity rollback cleanly
        const { pr: pr1, po: po1 } = await makePrAndPo('1', { poStatus: 'SMTP_SUBMITTED' });
        await assert.rejects(
            () => purchaseOrderService.confirm(po1.id, baseDecision(), adminActor),
            (e) => e.statusCode === 409 && e.code === 'PO_EMAIL_NOT_SENT'
        );

        // Add SMTP_ACCEPTED dispatch attempt
        await prisma.purchaseDispatchAttempt.create({
            data: {
                requestId: randomUUID(),
                purchaseOrderId: po1.id,
                attemptNumber: 1,
                dispatchIdentity: `${tag}-disp-1`,
                recipientSnapshot: supplier.email,
                mode: 'SMTP',
                providerReference: 'msg-001',
                providerStatus: 'SMTP_ACCEPTED',
                requestedById: admin.id
            }
        });

        // Missing sourceIdentity for SUPPLIER_DOCUMENT and stale observedAt fail 409 and leave PO/PR untouched
        await assert.rejects(
            () => purchaseOrderService.confirm(po1.id, baseDecision({ source: 'SUPPLIER_DOCUMENT' }), adminActor),
            (e) => e.statusCode === 409
        );
        await assert.rejects(
            () => purchaseOrderService.confirm(po1.id, baseDecision({ observedAt: '2020-01-01T00:00:00.000Z' }), adminActor),
            (e) => e.statusCode === 409
        );
        assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po1.id } })).status, 'SMTP_SUBMITTED');
        assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr1.id } })).status, 'APPROVED');

        // Valid confirm -> atomic PO CONFIRMED + PR SENT + evidence + event; idempotent replay & payload conflict 409
        const confirmReq = baseDecision({ source: 'SUPPLIER_DOCUMENT', sourceIdentity: 'supplier-sales@local' });
        const confirmed = await purchaseOrderService.confirm(po1.id, confirmReq, adminActor);
        assert.equal(confirmed.replayed, false);
        assert.equal(confirmed.externalConfirmation, 'ADMIN_ATTESTATION_NOT_INDEPENDENTLY_VERIFIED');
        assert.equal(confirmed.order.status, 'CONFIRMED');
        assert.equal(confirmed.order.confirmedById, admin.id);
        assert.equal(confirmed.order.confirmationSource, 'SUPPLIER_DOCUMENT');
        assert.equal(confirmed.order.confirmationReference, confirmReq.evidenceReference);
        assert.equal(confirmed.order.supplierEvidence.length, 1);
        assert.equal(confirmed.order.supplierEvidence[0].verificationStatus, 'NOT_VERIFIED_EXTERNAL');
        assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr1.id } })).status, 'SENT');

        const replayedConfirm = await purchaseOrderService.confirm(po1.id, confirmReq, adminActor);
        assert.equal(replayedConfirm.replayed, true);
        assert.equal(replayedConfirm.order.events.filter((ev) => ev.type === 'MANUAL_CONFIRM').length, 1);
        await assert.rejects(
            () => purchaseOrderService.confirm(po1.id, { ...confirmReq, reason: 'different reason' }, adminActor),
            (e) => e.statusCode === 409
        );

        // 2) Reject from CONFIRMED (qtyReceived === 0) -> atomic PO REJECTED + PR APPROVED; replay & conflict
        const rejectReq = baseDecision({ reason: 'NCC bao het hang', evidenceReference: `REJ-${randomUUID().slice(0, 8)}` });
        const rejected = await purchaseOrderService.reject(po1.id, rejectReq, adminActor);
        assert.equal(rejected.replayed, false);
        assert.equal(rejected.order.status, 'REJECTED');
        assert.equal(rejected.order.rejectionReason, 'NCC bao het hang');
        assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr1.id } })).status, 'APPROVED');
        assert.equal((await purchaseOrderService.reject(po1.id, rejectReq, adminActor)).replayed, true);
        await assert.rejects(
            () => purchaseOrderService.reject(po1.id, { ...rejectReq, reason: 'tampered' }, adminActor),
            (e) => e.statusCode === 409
        );

        // 3) Reject blocked when SMTP SUBMISSION_RESERVED or when quantityReceived > 0
        const { pr: pr2, po: po2 } = await makePrAndPo('2', { poStatus: 'DISPATCH_UNKNOWN', qtyReceived: 0 });
        await prisma.purchaseDispatchAttempt.create({
            data: {
                requestId: randomUUID(),
                purchaseOrderId: po2.id,
                attemptNumber: 1,
                dispatchIdentity: `${tag}-disp-2`,
                recipientSnapshot: supplier.email,
                mode: 'SMTP',
                providerStatus: 'SUBMISSION_RESERVED',
                requestedById: admin.id
            }
        });
        await assert.rejects(() => purchaseOrderService.reject(po2.id, baseDecision(), adminActor), (e) => e.statusCode === 409);
        assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po2.id } })).status, 'DISPATCH_UNKNOWN');
        assert.equal((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: pr2.id } })).status, 'APPROVED');

        const { po: po3 } = await makePrAndPo('3', { poStatus: 'CONFIRMED', qtyReceived: 2 });
        await assert.rejects(() => purchaseOrderService.reject(po3.id, baseDecision(), adminActor), (e) => e.statusCode === 409);
    } finally {
        if (poIds.length) {
            await prisma.purchaseSupplierEvidence.deleteMany({ where: { purchaseOrderId: { in: poIds } } }).catch(() => {});
            await prisma.purchaseOrderEvent.deleteMany({ where: { purchaseOrderId: { in: poIds } } }).catch(() => {});
            await prisma.purchaseDispatchAttempt.deleteMany({ where: { purchaseOrderId: { in: poIds } } }).catch(() => {});
            await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: { in: poIds } } }).catch(() => {});
            await prisma.purchaseOrder.deleteMany({ where: { id: { in: poIds } } }).catch(() => {});
        }
        if (prIds.length) {
            await prisma.purchaseRequestItem.deleteMany({ where: { purchaseRequestId: { in: prIds } } }).catch(() => {});
            await prisma.purchaseRequest.deleteMany({ where: { id: { in: prIds } } }).catch(() => {});
        }
        await prisma.ingredient.delete({ where: { id: ingredient.id } }).catch(() => {});
        await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => {});
    }
});

// BF-058: PR markPaid and complete on real disposable PostgreSQL
test('BF-058: PR markPaid and complete enforce status transitions, receivedAmount snapshot, paymentNote validation, and independent status/paymentStatus on real PostgreSQL', async () => {
    const [dbIdentity] = await prisma.$queryRaw`SELECT current_database() AS db`;
    assert.ok(dbIdentity && String(dbIdentity.db).toLowerCase() !== 'cafedb', 'Refusing write to business database cafedb');
    const admin = await findAdminUser();
    const tag = `bf058_${randomUUID().replace(/-/g, '').slice(0, 8)}`;

    // Validator contract: paymentNote max 1000 chars trimmed, allows null/undefined
    assert.equal(markPurchaseRequestPaidSchema.safeParse({ paymentNote: '  CK Vietcombank #123  ' }).success, true);
    assert.equal(markPurchaseRequestPaidSchema.safeParse({ paymentNote: null }).success, true);
    assert.equal(markPurchaseRequestPaidSchema.safeParse({ paymentNote: 'x'.repeat(1001) }).success, false);

    // Missing PR returns 404 for both markPaid and complete
    await assert.rejects(() => purchaseService.markPaid('missing-pr-bf058', {}), (e) => e.statusCode === 404);
    await assert.rejects(() => purchaseService.complete('missing-pr-bf058'), (e) => e.statusCode === 404);

    const supplier = await prisma.supplier.create({
        data: { name: `${tag}_sup`, email: `${tag}@supplier.local`, status: 'ACTIVE' }
    });
    const prIds = [];
    const makePr = async (suffix, status, receivedAmount = '0.00') => {
        const pr = await prisma.purchaseRequest.create({
            data: {
                requestNumber: `${tag}_PR_${suffix}`,
                status,
                supplierId: supplier.id,
                requestedBy: admin.id,
                totalAmount: new Prisma.Decimal('250000.00'),
                receivedAmount: new Prisma.Decimal(receivedAmount)
            }
        });
        prIds.push(pr.id);
        return pr;
    };

    try {
        // Non-RECEIVED PR (SENT) cannot be marked paid or completed (HTTP 400), DB untouched
        const sentPr = await makePr('sent', 'SENT', '0.00');
        await assert.rejects(() => purchaseService.markPaid(sentPr.id, { paymentNote: 'early' }), (e) => e.statusCode === 400);
        await assert.rejects(() => purchaseService.complete(sentPr.id), (e) => e.statusCode === 400);
        const sentAfter = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: sentPr.id } });
        assert.equal(sentAfter.status, 'SENT');
        assert.equal(sentAfter.paymentStatus, 'UNPAID');
        assert.equal(Number(sentAfter.amountPaid), 0);

        // Path A: complete RECEIVED -> COMPLETED while still UNPAID (independent fields), then markPaid on COMPLETED
        const prA = await makePr('a', 'RECEIVED', '185000.00');
        const completedA = await purchaseService.complete(prA.id);
        assert.equal(completedA.status, 'COMPLETED');
        assert.equal(completedA.paymentStatus, 'UNPAID');
        assert.equal(Number(completedA.amountPaid), 0);
        // Sequential second complete fails 400
        await assert.rejects(() => purchaseService.complete(prA.id), (e) => e.statusCode === 400);

        const paidA = await purchaseService.markPaid(prA.id, { paymentNote: '  CK sau dong phieu  ' });
        assert.equal(paidA.status, 'COMPLETED');
        assert.equal(paidA.paymentStatus, 'PAID');
        assert.ok(paidA.paidAt);
        assert.equal(paidA.paymentNote, 'CK sau dong phieu');
        assert.equal(Number(paidA.amountPaid), 185000);
        const dbA = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: prA.id } });
        assert.equal(dbA.paymentStatus, 'PAID');
        assert.equal(dbA.amountPaid.toFixed(2), '185000.00');

        // Path B: markPaid on RECEIVED keeps status RECEIVED, blank note -> null, repeat markPaid updates note while preserving amountPaid
        const prB = await makePr('b', 'RECEIVED', '92500.50');
        const paidB1 = await purchaseService.markPaid(prB.id, { paymentNote: '   ' });
        assert.equal(paidB1.status, 'RECEIVED');
        assert.equal(paidB1.paymentStatus, 'PAID');
        assert.equal(paidB1.paymentNote, null);
        assert.equal(Number(paidB1.amountPaid), 92500.5);
        const paidB2 = await purchaseService.markPaid(prB.id, { paymentNote: 'Bo sung ma GD' });
        assert.equal(paidB2.paymentNote, 'Bo sung ma GD');
        assert.equal(Number(paidB2.amountPaid), 92500.5);
        const closedB = await purchaseService.complete(prB.id);
        assert.equal(closedB.status, 'COMPLETED');
        assert.equal(closedB.paymentStatus, 'PAID');
    } finally {
        if (prIds.length) {
            await prisma.purchaseRequest.deleteMany({ where: { id: { in: prIds } } }).catch(() => {});
        }
        await prisma.supplier.delete({ where: { id: supplier.id } }).catch(() => {});
    }
});
