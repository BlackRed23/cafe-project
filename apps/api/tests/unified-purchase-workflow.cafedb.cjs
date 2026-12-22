const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

assert.equal(process.env.NODE_ENV, 'test');
assert.ok(process.env.CAFE_REGRESSION_PG_URL && process.env.DATABASE_URL === process.env.CAFE_REGRESSION_PG_URL);
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');

const { prisma, Prisma, prepareInventoryAlert } = require('@cafe-project/database');
const {
    createUnifiedPurchaseRequests,
    planUnifiedPurchaseRequests
} = require('../dist/modules/purchase/purchase-intelligence.service');
const { purchaseService } = require('../dist/modules/purchase/purchase.service');
const { purchaseOrderService } = require('../dist/modules/purchase/purchase-order.service');
const { readAutomaticPurchasePlan } = require('../dist/modules/purchase/automatic-purchase-draft.service');

const prefix = `upw_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

test('PR-01 to PR-17 Unified Purchase Intelligence, Supplier Aggregation, Idempotency & Lifecycle on PostgreSQL', async () => {
    const admin = await prisma.user.findFirst({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
    assert.ok(admin, 'Expected active ADMIN user');

    const cleanup = { categoryIds: [], supplierIds: [], productIds: [], ingredientIds: [], prIds: [] };
    const futureExpiry = new Date(Date.now() + 180 * 86400000);

    try {
        const category = await prisma.category.create({ data: { name: `${prefix}_cat` } });
        cleanup.categoryIds.push(category.id);

        const sup1 = await prisma.supplier.create({ data: { name: `${prefix}_sup1`, email: `${prefix}_1@sup.local`, status: 'ACTIVE' } });
        const sup2 = await prisma.supplier.create({ data: { name: `${prefix}_sup2`, email: `${prefix}_2@sup.local`, status: 'ACTIVE' } });
        cleanup.supplierIds.push(sup1.id, sup2.id);

        const createProduct = async (code, qty, minThreshold, supplier, moq = 1, pack = 1, price = '15000') => {
            const p = await prisma.product.create({
                data: {
                    name: `${prefix}_${code}`, sku: `${prefix}_${code}`.toUpperCase(),
                    price: new Prisma.Decimal('25000'), categoryId: category.id,
                    requiresRecipe: false, isActive: true, servingUnit: 'chai'
                }
            });
            cleanup.productIds.push(p.id);
            const inv = await prisma.inventory.create({
                data: { productId: p.id, quantity: qty, reservedStock: 0, minThreshold, unit: 'chai' }
            });
            await prisma.inventoryBatch.create({
                data: { inventoryId: inv.id, batchCode: `${prefix}_B_${code}`, quantity: qty, expirationDate: futureExpiry }
            });
            if (supplier) {
                const mapping = await prisma.supplierProduct.create({
                    data: {
                        supplierId: supplier.id, productId: p.id, price: new Prisma.Decimal(price),
                        minOrderQuantity: moq, leadTimeDays: 2, purchaseUnit: 'thùng',
                        conversionQuantity: pack, conversionTargetUnit: 'chai', isPreferred: true
                    }
                });
                await prisma.supplierSupplyEvidence.create({ data: {
                    mappingId: mapping.id, supplierId: supplier.id, mappingUpdatedAt: mapping.updatedAt,
                    itemType: 'ingredientId' in mapping ? 'INGREDIENT' : 'PRODUCT',
                    itemId: mapping.ingredientId ?? mapping.productId, kind: 'POLICY', minimumShelfLifeDays: 30,
                    evidenceReference: prefix + '_policy_' + code, recordedById: admin.id
                } });
                await prisma.supplierSupplyEvidence.create({
                    data: {
                        mappingId: mapping.id, itemType: 'PRODUCT', itemId: p.id,
                        supplierId: supplier.id, mappingUpdatedAt: mapping.updatedAt,
                        kind: 'CONFIRMATION',
                        evidenceReference: `${prefix}_ev_${code}`, recordedAt: new Date(),
                        deliveryAt: new Date(Date.now() + 2 * 86400000),
                        validUntil: new Date(Date.now() + 7 * 86400000),
                        availablePacks: 100, minimumShelfLifeDays: 90, recordedById: admin.id
                    }
                });
            }
            return p;
        };

        const createIngredient = async (code, qty, minThreshold, supplier, moq = 1, conv = 1000, pricePerBase = '100') => {
            const ing = await prisma.ingredient.create({
                data: {
                    name: `${prefix}_${code}`, sku: `${prefix}_${code}`.toUpperCase(),
                    baseUnit: 'g', expiryClassification:'PERISHABLE', quantity: new Prisma.Decimal(qty), reserved: new Prisma.Decimal(0),
                    minThreshold: new Prisma.Decimal(minThreshold), costPerBaseUnit: new Prisma.Decimal(pricePerBase),
                    isActive: true
                }
            });
            cleanup.ingredientIds.push(ing.id);
            await prisma.ingredientBatch.create({
                data: {
                    ingredientId: ing.id, batchCode: `${prefix}_IB_${code}`,
                    quantityInitial: new Prisma.Decimal(qty), quantityRemaining: new Prisma.Decimal(qty),
                    unitCost: new Prisma.Decimal(pricePerBase), qualityStatus: 'AVAILABLE', expirationDate: futureExpiry
                }
            });
            if (supplier) {
                const mapping = await prisma.supplierIngredient.create({
                    data: {
                        supplierId: supplier.id, ingredientId: ing.id,
                        pricePerBaseUnit: new Prisma.Decimal(pricePerBase),
                        purchaseUnit: 'kg', conversionQuantity: new Prisma.Decimal(conv),
                        conversionTargetUnit: 'g', minOrderQuantity: moq, leadTimeDays: 2, isPreferred: true
                    }
                });
                await prisma.supplierSupplyEvidence.create({ data: {
                    mappingId: mapping.id, supplierId: supplier.id, mappingUpdatedAt: mapping.updatedAt,
                    itemType: 'ingredientId' in mapping ? 'INGREDIENT' : 'PRODUCT',
                    itemId: mapping.ingredientId ?? mapping.productId, kind: 'POLICY', minimumShelfLifeDays: 30,
                    evidenceReference: prefix + '_policy_' + code, recordedById: admin.id
                } });
                await prisma.supplierSupplyEvidence.create({
                    data: {
                        mappingId: mapping.id, itemType: 'INGREDIENT', itemId: ing.id,
                        supplierId: supplier.id, mappingUpdatedAt: mapping.updatedAt,
                        kind: 'CONFIRMATION',
                        evidenceReference: `${prefix}_ev_${code}`, recordedAt: new Date(),
                        deliveryAt: new Date(Date.now() + 2 * 86400000),
                        validUntil: new Date(Date.now() + 7 * 86400000),
                        availablePacks: 100, minimumShelfLifeDays: 90, recordedById: admin.id
                    }
                });
            }
            return ing;
        };

        // PR-01..06: 2 products + 1 ingredient for sup1 (with MOQ & pack), 1 ingredient for sup2, 1 missing supplier, 1 safe stock
        const pA = await createProduct('PA', 2, 10, sup1, 12, 6, '15000');
        const pB = await createProduct('PB', 1, 10, sup1, 10, 5, '12000');
        const iC = await createIngredient('IC', 500, 2000, sup1, 2, 1000, '80');
        const iD = await createIngredient('ID', 100, 1000, sup2, 1, 1000, '90');
        const pNoSup = await createProduct('PNOSUP', 1, 10, null);
        const pSafe = await createProduct('PSAFE', 50, 10, sup1);

        const sourceKey = `${prefix}:batch1`;
        const items = [
            { itemType: 'PRODUCT', itemId: pA.id },
            { itemType: 'PRODUCT', itemId: pB.id },
            { itemType: 'INGREDIENT', itemId: iC.id },
            { itemType: 'INGREDIENT', itemId: iD.id },
            { itemType: 'PRODUCT', itemId: pNoSup.id },
            { itemType: 'PRODUCT', itemId: pSafe.id }
        ];

        if (process.env.CAFE_LIVE_GRAPH === 'YES') {
            const express = require('express');
            const app = express();
            app.use(express.json());
            let dropped = 0;
            if (process.env.CAFE_DROP_COMMIT_RESPONSE === 'YES') {
                app.post('/api/agent/internal/unified-purchase-requests', (req,res,next) => {
                    const send = res.json.bind(res);
                    res.json = body => {
                        if (!body.success || !body.data?.created?.length) return send(body);
                        dropped++;
                        res.destroy();
                        return res;
                    };
                    next();
                });
            }
            app.use('/api/agent', require('../dist/modules/agent/agent.route').default);
            app.use((err, req, res, next) => {
                console.error('HTTP failure', req.path, err.code, err.statusCode);
                res.status(err.statusCode || 500).json({ success:false, code:err.code });
            });
            const server = app.listen(0, '127.0.0.1');
            await require('node:events').once(server, 'listening');
            try {
                process.env.AGENT_BACKEND_READ_BASE_URL = 'http://127.0.0.1:' + server.address().port;
                if (process.env.CAFE_SCHEDULED_GRAPH === 'YES') {
                    const {runScheduledReadOnlyAnalysis} = require('../../agent/dist/services/restricted-analysis');
                    const summary = await runScheduledReadOnlyAnalysis({graphReadOnlyEnabled:true, includeNearThreshold:false});
                    const requests = await prisma.purchaseRequest.findMany({where:{aiGenerated:true},include:{items:true}});
                    cleanup.prIds.push(...requests.map(row=>row.id));
                    console.log('Scheduled result',summary.status,summary.scans.map(s=>[s.status,s.purchase?.reasonCode]));
                    assert.equal(summary.status,'VERIFIED');
                    assert.equal(requests.length,3);
                    assert.equal(requests.find(p=>p.supplierId===sup1.id).items.length,3);
                    assert.equal(requests.find(p=>p.supplierId===sup2.id).items.length,1);
                    assert.equal(requests.find(p=>p.supplierId===null).items[0].productId,pNoSup.id);
                    assert.ok(requests.every(p=>p.status==='PENDING'));
                    assert.equal(await prisma.purchaseOrder.count(),0);
                    if (process.env.CAFE_DROP_COMMIT_RESPONSE === 'YES') {
                        assert.equal(dropped,1);
                        assert.equal(await prisma.agentLog.count({where:{action:'AGENT_SCAN_RECOVERY',result:'COMPLETED'}}),2);
                        console.log('Post-commit response dropped once; both supplier PRs reconciled.');
                    }
                    return;
                }
                const graphs = require('../../agent/dist/workflows/orchestration/read-only-graph');
                const {runPendingPurchaseBatch} = require('../../agent/dist/workflows/orchestration/pending-purchase-graph');
                const reads = [];
                for (const {itemType,itemId} of items.slice(0,4)) {
                    const scanSessionId = 'scan_' + Date.now() + '_' + randomUUID().replaceAll('-','').slice(0,16);
                    const scope = {scope:itemType, triggerType:'MANUAL_ADMIN_SCAN', inventoryObservationOnly:true, purchasePlanning:true};
                    const graph = itemType === 'PRODUCT'
                        ? await graphs.runLiveProductReadOnlyGraph({...scope,productIds:[itemId]},admin.id,scanSessionId,false)
                        : await graphs.runLiveReadOnlyGraph({...scope,ingredientIds:[itemId]},admin.id,scanSessionId);
                    console.log('Graph result', graph.graphId, graph.status, graph.reason, graph.purchasePlan?.decision);
                    assert.equal(graph.status,'SUCCEEDED');
                    assert.equal(graph.checkpointDurable,true);
                    assert.equal(graph.purchasePlan?.decision,'READY');
                    reads.push({graphId:graph.graphId,auditId:graph.log.id,scanSessionId,plan:graph.purchasePlan});
                }
                const results = await runPendingPurchaseBatch(admin.id,reads);
                assert.equal(results.size,4);
                const counts = new Map();
                for (const result of results.values()) {
                    assert.equal(result.state,'CREATED',result.reasonCode);
                    const id = result.request.purchaseRequestId;
                    counts.set(id,(counts.get(id) || 0)+1);
                }
                cleanup.prIds.push(...counts.keys());
                assert.deepEqual([...counts.values()].sort(),[1,3]);
                console.log('Verified graph PR groups', [...counts.entries()]);
                return;
            } finally { await new Promise(resolve=>server.close(resolve)); }
        }
        // PR-11: Concurrent workers with same items
        const [r1, r2] = await Promise.all([
            createUnifiedPurchaseRequests({ actorId: null, items, demandSourceKey: sourceKey }),
            createUnifiedPurchaseRequests({ actorId: null, items, demandSourceKey: sourceKey })
        ]);
        const createdIds = [...new Set([...r1.created, ...r2.created].map(c => c.purchaseRequestId))];
        cleanup.prIds.push(...createdIds);

        // Expect 3 PRs: sup1 (3 lines), sup2 (1 line), pNoSup (1 line with supplierId=null)
        assert.equal(r1.created.length, 3);
        assert.equal(createdIds.length, 3);
        assert.deepEqual(r1.created.map(p=>p.purchaseRequestId).sort(), r2.created.map(p=>p.purchaseRequestId).sort());
        assert.equal([...r1.created,...r2.created].filter(p=>p.replayed).length, 3);
        assert.ok(r1.created.every(pr => pr.status === 'PENDING'));
        const sup1Pr = r1.created.find(c => c.supplierId === sup1.id);
        assert.ok(sup1Pr);
        assert.equal(sup1Pr.itemCount, 3, 'PR-04: Products and ingredient from sup1 grouped into 1 PR');

        const pALine = sup1Pr.items.find(i => i.itemId === pA.id);
        assert.equal(pALine.quantity % 6, 0, 'PR-06: Package size multiple');
        assert.ok(pALine.quantity >= 12, 'PR-06: MOQ satisfied');

        const noSupPr = r1.created.find(c => c.supplierId === null);
        assert.ok(noSupPr);
        assert.equal(noSupPr.supplierHoldReason, 'NO_ELIGIBLE_SUPPLIER', 'PR-07: Missing supplier recorded');

        assert.ok(r1.skipped.some(s => s.itemId === pSafe.id && s.status === 'NO_SHORTAGE'), 'PR-15: No shortage');

        // PR-08 & PR-10: Repeated event with different sourceKey does not duplicate
        const r3 = await createUnifiedPurchaseRequests({ actorId: null, items, demandSourceKey: `${prefix}:batch2` });
        assert.equal(r3.created.length, 0);
        assert.equal(r3.skipped.filter(s => s.status === 'ACTIVE_PR_EXISTS').length, 5);

        // PR-14: Reconciliation on sup2 PR after inventory restoration
        const sup2Pr = r1.created.find(c => c.supplierId === sup2.id);
        await prisma.ingredient.update({ where: { id: iD.id }, data: { quantity: new Prisma.Decimal(5000), rowVersion: { increment: 1 } } });
        await prisma.ingredientBatch.updateMany({ where: { ingredientId: iD.id }, data: { quantityRemaining: new Prisma.Decimal(5000) } });
        const recon = await readAutomaticPurchasePlan('INGREDIENT', iD.id);
        assert.equal(recon.decision, 'EXISTING');
        assert.equal(recon.review.reconciliation.decision, 'CANCEL');

        // Partial replay must not suppress a newly eligible line, even for the same supplier.
        const later = await createProduct('LATER', 1, 10, sup1, 1, 1);
        const expanded = await createUnifiedPurchaseRequests({ actorId: null, demandSourceKey: sourceKey,
            items: [items[0], { itemType: 'PRODUCT', itemId: later.id }] });
        assert.equal(expanded.created.filter(pr => pr.replayed).length, 1);
        const added = expanded.created.filter(pr => !pr.replayed);
        assert.equal(added.length, 1);
        assert.deepEqual(added[0].items.map(line => line.itemId), [later.id]);
        cleanup.prIds.push(added[0].purchaseRequestId);
        const actor = { id: admin.id, role: 'ADMIN' };
        await assert.rejects(purchaseService.approve(noSupPr.purchaseRequestId, admin.id), { statusCode: 409 });
        await purchaseService.approve(sup1Pr.purchaseRequestId, admin.id);
        const review = await purchaseOrderService.checkCreate(sup1Pr.purchaseRequestId, actor);
        const mixed = await purchaseOrderService.create({ requestId: randomUUID(), previewHash: review.previewHash, currency:'VND',
            purchaseRequestId: sup1Pr.purchaseRequestId }, actor);
        assert.equal(mixed.order.items.length, 3);
        assert.equal(mixed.order.status, 'CREATED');
        const manual = { requestId: randomUUID(), reason:'QA', evidenceReference:prefix, source:'ADMIN_ATTESTATION' };
        await assert.rejects(purchaseOrderService.confirm(mixed.order.id, manual, { ...actor, role:'STAFF' }), {statusCode:403});
        await assert.rejects(purchaseOrderService.confirm(mixed.order.id, { ...manual, evidenceReference:' ' }, actor), {statusCode:400});
        if (process.env.CAFE_TEST_SMTP !== 'loopback') {
            const confirmed = await purchaseOrderService.confirm(mixed.order.id, manual, actor);
            assert.equal(confirmed.order.status, 'CONFIRMED');
            assert.equal(confirmed.order.confirmedById, actor.id);
            assert.ok(confirmed.order.confirmedAt);
            assert.equal((await purchaseOrderService.confirm(mixed.order.id, manual, actor)).replayed, true);
            const pr = await prisma.purchaseRequest.findUniqueOrThrow({where:{id:sup1Pr.purchaseRequestId}});
            assert.equal(pr.status,'SENT');
            assert.equal(pr.emailSentAt,null);
            const line = mixed.order.items.find(i => i.ingredientId === iC.id);
            const receipt = {requestId:randomUUID(),items:[{purchaseOrderItemId:line.id,receivedQuantity:1,
                batches:[{batchCode:prefix+'_no_date',quantity:1}]}]};
            await assert.rejects(purchaseOrderService.receive(mixed.order.id,receipt,actor), {statusCode:400});
            assert.equal(await prisma.goodsReceipt.count({where:{idempotencyKey:receipt.requestId}}),0);
            await prisma.ingredient.update({where:{id:iC.id},data:{expiryClassification:'NON_PERISHABLE'}});
            const partial = await purchaseOrderService.receive(mixed.order.id,receipt,actor);
            assert.equal(partial.order.status,'PARTIALLY_RECEIVED');
            const replay = await purchaseOrderService.receive(mixed.order.id,receipt,actor);
            assert.equal(replay.replayed,true);
            assert.equal(replay.isStockSafe,false);
            const lots = await prisma.ingredientBatch.findMany({where:{ingredientId:iC.id,batchCode:prefix+'_no_date'}});
            assert.equal(lots.length,1);
            assert.equal(lots[0].expirationDate,null);
            const first = await prisma.goodsReceipt.findUniqueOrThrow({where:{idempotencyKey:receipt.requestId}});
            const a = {triggerType:'PURCHASE_RECEIVED',sourceId:first.id,actorId:admin.id};
            await prepareInventoryAlert(prisma,'INGREDIENT',iC.id,a);
            const { ingredientService } = require('../dist/modules/ingredient/ingredient.service');
            const imported = await ingredientService.importStock(iC.id,{
                requestId:randomUUID(),batchCode:prefix+'_direct',quantity:1,unitCost:80
            },admin.id);
            const b = {triggerType:'INGREDIENT_IMPORTED',sourceId:imported.batch.id,actorId:admin.id};
            await prepareInventoryAlert(prisma,'INGREDIENT',iC.id,b);
            assert.equal(await prepareInventoryAlert(prisma,'INGREDIENT',iC.id,a),false);
            const state = await prisma.systemSetting.findUniqueOrThrow({where:{key:'agent.inventory-alert.v1.INGREDIENT.'+iC.id}});
            assert.equal(JSON.parse(state.value).eventKey,JSON.stringify([b.triggerType,b.sourceId,b.actorId]));
        }
        if (process.env.CAFE_TEST_SMTP === 'loopback') {
            const smtp = require('node:net').createServer(socket => {
                socket.setEncoding('utf8');
                socket.write('220 localhost QA\r\n');
                let buffer = '', body = false;
                socket.on('data', text => {
                    buffer += text;
                    while (buffer.includes('\r\n')) {
                        const end = buffer.indexOf('\r\n'), line = buffer.slice(0,end);
                        buffer = buffer.slice(end+2);
                        if (body && line !== '.') continue;
                        if (body) { body = false; delivered++; socket.write('250 Accepted\r\n'); }
                        else if (/^EHLO /.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
                        else if (/^AUTH PLAIN /.test(line)) socket.write('235 OK\r\n');
                        else if (line === 'DATA') {body = true; socket.write('354 Send data\r\n');}
                        else if (line === 'QUIT') socket.end('221 Bye\r\n');
                        else socket.write('250 OK\r\n');
                    }
                });
            });
            let delivered = 0;
            smtp.listen(0,'127.0.0.1');
            await require('node:events').once(smtp,'listening');
            let fixtureEmail;
            try {
                Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.address().port),
                    SMTP_USER:'orders@cafe.local',SMTP_PASS:randomUUID(),SMTP_FROM:'orders@cafe.local',PURCHASE_ORDER_SMTP_ENABLED:'YES'});
                assert.equal(await prisma.purchaseOrderEmailAccount.count(),0);
                const setting = await prisma.systemSetting.create({data:{key:'store.email',value:'orders@cafe.local'}});
                fixtureEmail = setting.key;
                const id = mixed.order.id;
                const preview = await purchaseOrderService.emailPreview(id,actor);
                assert.ok(preview.canSend,preview.blockedReason);
                const submit = {requestId:randomUUID(),previewHash:preview.previewHash,confirm:true};
                await purchaseOrderService.sendEmail(id,submit,actor);
                await purchaseOrderService.sendEmail(id,submit,actor);
                assert.equal(delivered,1);
                await purchaseOrderService.confirm(id,{requestId:randomUUID(),reason:'QA receipt lifecycle',
                    evidenceReference:prefix,source:'ADMIN_ATTESTATION'},actor);
                const line = mixed.order.items.find(i=>i.quantityOrdered>1);
                assert.ok(line);
                const receipt = { requestId: randomUUID(), items:[{purchaseOrderItemId:line.id,receivedQuantity:1,
                    batches:[{batchCode:prefix+'_lot',expirationDate:futureExpiry.toISOString(),quantity:1}]}] };
                await purchaseOrderService.receive(id,receipt,actor);
                await purchaseOrderService.receive(id,receipt,actor);
                const saved = await prisma.purchaseOrderItem.findUniqueOrThrow({where:{id:line.id}});
                assert.equal(saved.quantityReceived,1);
                console.log('Loopback SMTP and partial receipt replay verified',id);
            } finally {
                smtp.close();
                if (fixtureEmail) await prisma.systemSetting.deleteMany({where:{key:fixtureEmail,value:'orders@cafe.local'}});
            }
        }
        // PR-16 & PR-17: Approve sup2 PR -> Create PO -> Partial receipt
        await prisma.ingredient.update({ where: { id: iD.id }, data: { quantity: new Prisma.Decimal(100), rowVersion: { increment: 1 } } });
        await prisma.ingredientBatch.updateMany({ where: { ingredientId: iD.id }, data: { quantityRemaining: new Prisma.Decimal(100) } });
        await purchaseService.approve(sup2Pr.purchaseRequestId, admin.id);
        const poRes = await purchaseOrderService.create({
            requestId: `${prefix}_po_1`,
            purchaseRequestId: sup2Pr.purchaseRequestId
        }, { id: admin.id, role: 'ADMIN' });
        assert.equal(poRes.order.status, 'CREATED');
        await purchaseOrderService.confirm(poRes.order.id,{...manual,requestId:randomUUID()},actor);
        await prisma.ingredient.update({where:{id:iD.id},data:{reserved:100}});
        const receiveD = {requestId:randomUUID(),items:[{purchaseOrderItemId:poRes.order.items[0].id,
            receivedQuantity:1,batches:[{batchCode:prefix+'_reserved',quantity:1,expirationDate:futureExpiry.toISOString()}]}]};
        const receivedD = await purchaseOrderService.receive(poRes.order.id,receiveD,actor);
        assert.equal(receivedD.isStockSafe,false);
        const stockD = await prisma.ingredient.findUniqueOrThrow({where:{id:iD.id}});
        assert.ok(stockD.quantity.gt(stockD.minThreshold));
        assert.ok(stockD.quantity.minus(stockD.reserved).eq(stockD.minThreshold));
        await prisma.ingredient.update({where:{id:iD.id},data:{reserved:0}});
        assert.equal((await purchaseOrderService.receive(poRes.order.id,receiveD,actor)).isStockSafe,true);

        // PR-13: Reject noSupPr and verify new replenishment is allowed
        await purchaseService.reject(noSupPr.purchaseRequestId, { reason: 'Test reset' }, admin.id);
        const r4 = await createUnifiedPurchaseRequests({
            actorId: null,
            items: [{ itemType: 'PRODUCT', itemId: pNoSup.id }],
            demandSourceKey: `${prefix}:batch3`
        });
        cleanup.prIds.push(...r4.created.map(c => c.purchaseRequestId));
        assert.equal(r4.created.length, 1, 'PR-13: New replenishment allowed after rejection');

        const preview = await planUnifiedPurchaseRequests({ items: [{ itemType: 'PRODUCT', itemId: pSafe.id }] });
        assert.equal(preview.assessments[0].status, 'NO_SHORTAGE');
    } finally {
        if (cleanup.prIds.length) {
            await prisma.agentLog.deleteMany({ where: { reference_id: { in: cleanup.prIds } } }).catch(() => {});
            await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrder: { purchaseRequestId: { in: cleanup.prIds } } } }).catch(() => {});
            await prisma.purchaseOrder.deleteMany({ where: { purchaseRequestId: { in: cleanup.prIds } } }).catch(() => {});
            await prisma.purchaseRequest.deleteMany({ where: { id: { in: cleanup.prIds } } }).catch(() => {});
        }
        if (cleanup.ingredientIds.length) {
            await prisma.supplierSupplyEvidence.deleteMany({ where: { itemId: { in: cleanup.ingredientIds } } }).catch(() => {});
            await prisma.supplierIngredient.deleteMany({ where: { ingredientId: { in: cleanup.ingredientIds } } }).catch(() => {});
            await prisma.ingredientBatch.deleteMany({ where: { ingredientId: { in: cleanup.ingredientIds } } }).catch(() => {});
            await prisma.ingredient.deleteMany({ where: { id: { in: cleanup.ingredientIds } } }).catch(() => {});
        }
        if (cleanup.productIds.length) {
            await prisma.supplierSupplyEvidence.deleteMany({ where: { itemId: { in: cleanup.productIds } } }).catch(() => {});
            await prisma.supplierProduct.deleteMany({ where: { productId: { in: cleanup.productIds } } }).catch(() => {});
            await prisma.inventoryBatch.deleteMany({ where: { inventory: { productId: { in: cleanup.productIds } } } }).catch(() => {});
            await prisma.inventory.deleteMany({ where: { productId: { in: cleanup.productIds } } }).catch(() => {});
            await prisma.product.deleteMany({ where: { id: { in: cleanup.productIds } } }).catch(() => {});
        }
        if (cleanup.supplierIds.length) {
            await prisma.supplier.deleteMany({ where: { id: { in: cleanup.supplierIds } } }).catch(() => {});
        }
        if (cleanup.categoryIds.length) {
            await prisma.category.deleteMany({ where: { id: { in: cleanup.categoryIds } } }).catch(() => {});
        }
    }
});
