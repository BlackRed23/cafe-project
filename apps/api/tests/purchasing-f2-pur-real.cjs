'use strict';
// Session F2 case correlation over real HTTP -> current JWT -> Backend -> Prisma
// -> a dedicated PostgreSQL container. All mutable business fixtures use Backend
// routes; only synthetic TEST ACTORS were provisioned directly in Prisma.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
require('ts-node').register({ project: 'apps/api/tsconfig.json', transpileOnly: true });
const { ingredientService } = require('../src/modules/ingredient/ingredient.service.ts');
const { evaluatePurchasing } = require('../../agent/src/workflows/purchasing/purchasing.service.ts');
const { createPurchasingHttpReadAuthority } = require('../../agent/src/integrations/backend/purchasing-read.ts');

const url = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, '55452');
assert.equal(url.pathname, '/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED, 'YES');
assert.match(process.env.PUR_F2_RUN_ID || '', /^PUR-F2-20261120-[A-Za-z0-9-]{8,60}$/);
assert.match(process.env.JWT_SECRET || '', /^[A-Za-z0-9_-]{32,}$/);
const reportRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2';
const evidencePath = path.join(reportRoot, 'F2-PUR01-12-REAL-CASE-EVIDENCE.json');
const runId = process.env.PUR_F2_RUN_ID;
const db = new PrismaClient();
const nh = JSON.parse(fs.readFileSync(path.join(reportRoot,'F2-NH-FULL-HTTP-REAL-EVIDENCE.json'),'utf8'));
assert.equal(nh.database, 'pur_f2_20261120');
assert.equal(nh.scenarios.length, 28);
assert.ok(nh.scenarios.every(s => s.verdict === 'PASS'));
const nhCase = id => {
    const row = nh.scenarios.find(x => x.id === id);
    assert.ok(row && row.verdict === 'PASS', 'NH acceptance not verified: ' + id);
    return row;
};
const evidence = { runId, startedAt: new Date().toISOString(), database: null,
    transport: 'REAL_HTTP_JWT_BACKEND_PRISMA_POSTGRESQL',
    policy: 'AGENT_RECOMMENDATION_ONLY_NO_AUTO_APPROVAL',
    sourceNHRunId: nh.run, sourceNHHttpRequests: nh.requests.length,
    cases: [], http: [], setup: [], externalCommunication: 'NONE', payments: 'NONE' };
let admin, staff, actorIds;
const apiUrl = 'http://127.0.0.1:5015/api';
const json = value => JSON.stringify(value, (_k,v) => typeof v === 'bigint' ? v.toString() : v);
const bodySummary = value => {
    // Compact outcome, no supplier contacts or credentials in raw HTTP ledger.
    const data = value?.data;
    return data ? { id: data?.id || data?.purchaseRequest?.id || data?.order?.id ||
            data?.supplier?.id || data?.product?.id || data?.category?.id || null,
        status: data?.status || data?.purchaseRequest?.status || data?.order?.status || null,
        keys: Object.keys(data).slice(0, 16) } : { error: value?.error || value?.message || null };
};
async function api(method, route, body, role = 'ADMIN', stage = 'BUSINESS') {
    const res = await fetch(apiUrl + route, {
        method, headers: { 'Content-Type': 'application/json',
            Authorization: 'Bearer ' + (role === 'STAFF' ? staff : admin) },
        ...(body === undefined ? {} : { body: json(body) }),
        signal: AbortSignal.timeout(20000), redirect: 'error'
    });
    const txt = await res.text();
    let response;
    try { response = JSON.parse(txt); } catch { response = { error: txt.slice(0, 200) }; }
    const row = { requestId: 'PUR-H' + (evidence.http.length + 1),
        stage, method, endpoint: route, jwtRole: role, httpStatus: res.status,
        responseSummary: bodySummary(response), at: new Date().toISOString() };
    evidence.http.push(row);
    return { http: row, status: res.status, response, data: response?.data };
}
const ok = (r, expected = 200) => {
    assert.equal(r.status, expected, json(r).slice(0, 550));
    assert.ok(r.data != null, 'Missing authoritative Backend response.data');
    return r.data;
};
const uuid = () => randomUUID();
const attemptId = randomUUID().slice(0,8);
evidence.attemptId = attemptId;
const tag = s => runId + '-' + attemptId + '-' + s;
const counts = async () => ({
    ingredient: await db.ingredient.count(), purchaseRequest: await db.purchaseRequest.count(),
    purchaseOrder: await db.purchaseOrder.count(), goodsReceipt: await db.goodsReceipt.count(),
    ledger: await db.inventoryTransaction.count(), lot: await db.ingredientBatch.count(),
    agentProposal: await db.agentPurchaseProposal.count()
});
const stock = async id => {
    const ingredient = await db.ingredient.findUniqueOrThrow({where:{id}});
    const lots = await db.ingredientBatch.findMany({where:{ingredientId:id},orderBy:{id:'asc'}});
    const ledger = await db.inventoryTransaction.findMany({where:{ingredientId:id},orderBy:{id:'asc'}});
    return { ingredientId:id, rowVersion:ingredient.rowVersion,
        movementCursor:ingredient.movementCursor.toString(),
        physical:Number(ingredient.quantity),reserved:Number(ingredient.reserved),
        lotCount:lots.length, lotQuantity:lots.reduce((n,b)=>n+Number(b.quantityRemaining),0),
        ledgerCount:ledger.length, ledgerNet:ledger.reduce((n,r)=>n+Number(r.quantity),0),
        lotStates:lots.map(l=>({id:l.id,qty:Number(l.quantityRemaining),
            quality:l.qualityStatus,expires:l.expirationDate?.toISOString()??null})),
        ledgerRefs:ledger.map(x=>({id:x.id,type:x.type,quantity:Number(x.quantity),
            referenceType:x.referenceType,referenceId:x.referenceId})) };
};
async function record(caseId, expected, fn) {
    const start = evidence.http.length;
    const before = await counts();
    const entry = { caseId, expected, before, backendEvidenceRefs:[],
        rawTracePath: 'F2-PUR01-12-REAL-CASE-EVIDENCE.json',
        runId, executedAt: new Date().toISOString() };
    try {
        const val = await fn();
        Object.assign(entry, val);
        entry.verdict = val.verdict || 'E2E_PASS';
        delete entry.expectedUntrusted;
    } catch (error) {
        entry.verdict = 'FAIL'; entry.error = String(error.stack || error.message).slice(0,1600);
    }
    entry.after = await counts();
    entry.httpRefs = evidence.http.slice(start).map(r=>r.requestId);
    entry.httpStatuses = evidence.http.slice(start).map(r=>r.httpStatus);
    evidence.cases.push(entry);
    fs.writeFileSync(evidencePath, json(evidence));
    console.log(caseId + ' ' + entry.verdict +
        (entry.error ? ' ' + entry.error.slice(0, 200).replace(/\s+/g,' ') : ''));
}
const setup = async (name, execute) => {
    const before = await counts(), start = evidence.http.length;
    const value = await execute();
    evidence.setup.push({ name, before, after: await counts(),
        httpRefs: evidence.http.slice(start).map(r=>r.requestId) });
    return value;
};
let ingredient, supplier, lots;

async function main() {
    const [identity] = await db.$queryRaw`SELECT current_database() AS name,
        (SELECT oid::int FROM pg_database WHERE datname=current_database()) AS oid`;
    assert.equal(identity.name,'pur_f2_20261120');
    assert.equal(identity.oid,16384);
    evidence.database=identity;
    const users = await db.user.findMany({where:{email:{startsWith:runId.toLowerCase()}},
        select:{id:true,email:true,role:true,isActive:true}});
    assert.equal(users.length,2);
    const getActor = role => users.find(u=>u.role===role&&u.isActive);
    assert.ok(getActor('ADMIN')&&getActor('STAFF'));
    actorIds={ADMIN:getActor('ADMIN').id,STAFF:getActor('STAFF').id};
    admin=jwt.sign({id:actorIds.ADMIN,role:'ADMIN',email:getActor('ADMIN').email},
        process.env.JWT_SECRET,{expiresIn:'2h'});
    staff=jwt.sign({id:actorIds.STAFF,role:'STAFF',email:getActor('STAFF').email},
        process.env.JWT_SECRET,{expiresIn:'2h'});
    assert.equal((await api('GET','/auth/me',undefined,'ADMIN','SETUP')).status,200);

    const fixture = await setup('PUR-01/04 ingredient + 3 physical lot imports and quarantine, Backend HTTP',async()=>{
        const i=ok(await api('POST','/ingredients',{sku:tag('ingredient'),name:tag('Synthetic Ingredient'),
            baseUnit:'gram',minThreshold:70,costPerBaseUnit:1,
            expiryClassification:'NON_PERISHABLE'},'ADMIN','SETUP'),201);
        const batches=[];
        for(const [name,qty,expiry] of [['fresh',50,'2099-01-01T00:00:00.000Z'],
          ['expired',20,'2026-01-01T00:00:00.000Z'],
          ['quality',30,'2099-01-02T00:00:00.000Z']]){
            const data=ok(await api('POST','/ingredients/'+i.id+'/import',{
                requestId:uuid(),quantity:qty,unit:'gram',unitCost:1,
                expirationDate:expiry,batchCode:tag(name),note:tag('test import')},'ADMIN','SETUP'));
            batches.push({kind:name,id:data.batch.id});
        }
        ok(await api('POST','/ingredients/'+i.id+'/batches/'+batches[2].id+'/quarantine',{
            requestId:uuid(), reason:tag('quality hold test')},'ADMIN','SETUP'));
        return {ingredient:i,batches};
    });
    ingredient=fixture.ingredient;lots=fixture.batches;
    await record('PUR-01','Physical, eligible, reserved and available sourced from real lots and risk Backend',async()=>{
        const before=await stock(ingredient.id);
        const dto=ok(await api('GET','/ingredients/'+ingredient.id));
        const batch=ok(await api('GET','/ingredients/'+ingredient.id+'/batches'));
        const risk=ok(await api('GET','/agent/demand-risk/'+ingredient.id));
        assert.equal(before.physical,100);assert.equal(before.lotQuantity,100);
        assert.equal(dto.physicalQuantity,100);assert.equal(dto.reserved,0);
        assert.equal(dto.availableQuantity,50);
        assert.equal(batch.ingredient.usableQuantity,50);
        assert.equal(risk.availableBase,50);assert.equal(risk.rowVersion,before.rowVersion);
        assert.equal(risk.movementCursor,before.movementCursor);
        assert.equal(dto.minThreshold,70);
        return {actual:{physical:100,eligible:50,reserved:0,available:50,threshold:70,
            shortageAgainstThreshold:20,rowVersion:before.rowVersion,
            cursor:before.movementCursor}, beforeStock:before,
            afterStock:await stock(ingredient.id), assertions:9, backendEvidenceRefs:[ingredient.id]};
    });
    await record('PUR-04','Actual expired/quality-held lots excluded; FEFO list and no stock mutation',async()=>{
        const before=await stock(ingredient.id);
        const batch=ok(await api('GET','/ingredients/'+ingredient.id+'/batches'));
        const map=new Map(batch.batches.map(x=>[x.id,x]));
        assert.equal(map.get(lots[0].id).qualityStatus,'AVAILABLE');
        assert.equal(map.get(lots[1].id).expiryStatus,'EXPIRED');
        assert.equal(map.get(lots[2].id).qualityStatus,'QUARANTINED');
        assert.equal(batch.ingredient.usableQuantity,50);
        assert.equal(Number(map.get(lots[1].id).usableQuantity),0);
        assert.equal(Number(map.get(lots[2].id).usableQuantity),0);
        assert.deepEqual(await stock(ingredient.id),before);
        return {actual:{eligible:50,expired:20,quarantined:30,
            orderedLotIds:batch.batches.map(x=>x.id)},beforeStock:before,
            afterStock:await stock(ingredient.id),assertions:6,
            backendEvidenceRefs:[ingredient.id,...lots.map(x=>x.id)]};
    });

    await record('PUR-02','Backend policies and supplier pack arithmetic; separate read API not published',async()=>{
        const set=ok(await api('PATCH','/system-settings/inventory.reorderPlanningPeriod',
            {value:'WEEKLY'}));
        assert.equal(set.setting.value,'WEEKLY');assert.ok(set.setting.updatedAt);
        const s=ok(await api('POST','/suppliers',{
            name:tag('supply'), email:'pur-f2-'+uuid().slice(0,10)+'@example.invalid'},'ADMIN','SETUP'),201).supplier;
        supplier=s;
        ok(await api('POST','/supplier-products',{
            supplierId:s.id, productId:ingredient.id,price:10,purchaseUnit:'gói',
            conversionQuantity:25,conversionTargetUnit:'gram',
            minOrderQuantity:2,leadTimeDays:1},'ADMIN','SETUP'),201);
        const backend=await ingredientService.calculateReorderQuantity({ingredientId:ingredient.id});
        assert.equal(backend.settingsSource,'DATABASE');
        assert.equal(backend.usableStock,50);assert.equal(backend.targetStock,70);
        assert.equal(backend.packs,2);assert.equal(backend.quantity,50);
        assert.equal(backend.conversionQuantity,25);assert.equal(backend.minOrderQuantity,2);
        const read=ok(await api('GET','/system-settings/inventory.reorderPlanningPeriod'));
        assert.equal(read.setting.value,'WEEKLY');
        return { verdict:'PARTIAL',reason:'NO_PUBLIC_BACKEND_REORDER_QUANTITY_READ_ENDPOINT_OR_EXPLICIT_POLICY_APPROVAL',
            actual:{supplierId:s.id,settingsSource:backend.settingsSource,
              available:backend.usableStock,requiredShortageBase:20,recommendedBase:backend.quantity,
              packs:backend.packs,packSizeBase:backend.conversionQuantity,minOrderQuantity:backend.minOrderQuantity,
              endpointPolicy:'PATCH/GET system-settings; reorder executed through existing Backend service in test'},
            assertions:7,backendEvidenceRefs:[ingredient.id,s.id]};
    });
    await record('PUR-06','Supplier ACTIVE/INACTIVE eligibility independently read by authorized ADMIN',async()=>{
        const path='/purchase-requests/ingredients/'+ingredient.id+'/eligible-suppliers';
        const active=ok(await api('GET',path));
        assert.equal(active.status,'READY');assert.ok(active.eligible.some(x=>x.supplierId===supplier.id));
        const forbidden=await api('GET',path,undefined,'STAFF');assert.equal(forbidden.status,403);
        ok(await api('PUT','/suppliers/'+supplier.id,{status:'INACTIVE'}));
        const inactive=ok(await api('GET',path));
        assert.equal(inactive.status,'NEEDS_SUPPLIER');assert.equal(inactive.eligible.length,0);
        ok(await api('PUT','/suppliers/'+supplier.id,{status:'ACTIVE'}));
        const restored=ok(await api('GET',path));assert.equal(restored.status,'READY');
        return {actual:{active:active.status,inactive:inactive.status,restored:restored.status,
            staffGet:403},assertions:6,backendEvidenceRefs:[ingredient.id,supplier.id]};
    });
    await record('PUR-03','Authoritative recipe revision and yield, requested product quantity',async()=>{
        const cat=ok(await api('POST','/categories',{name:tag('recipe category')},'ADMIN','SETUP'),201).category;
        const product=ok(await api('POST','/products',{name:tag('product'),
            price:25000,categoryId:cat.id,unit:'gram',requiresRecipe:false},'ADMIN','SETUP'),201).product;
        const created=ok(await api('POST','/products/'+product.id+'/recipes',{
            yieldQuantity:2,activate:true,ingredients:[{
                ingredientId:ingredient.id,quantity:10,unit:'gram'}]},'ADMIN','SETUP'),201);
        const actual=ok(await api('GET','/products/'+product.id+'/recipes/active'));
        assert.equal(actual.id,created.id);assert.equal(actual.isActive,true);
        assert.equal(actual.yieldQuantity,2);assert.equal(actual.ingredients.length,1);
        assert.equal(actual.ingredients[0].ingredientId,ingredient.id);
        assert.equal(actual.ingredients[0].quantityBase,10);
        const servings=4;
        const required=actual.ingredients[0].quantityBase * servings / actual.yieldQuantity;
        assert.equal(required,20);
        const persisted=await db.recipe.findUniqueOrThrow({where:{id:actual.id},include:{ingredients:true}});
        assert.equal(Number(persisted.ingredients[0].quantityBase),10);
        return {verdict:'PARTIAL',reason:'NO_PUBLISHED_AUTHORIZED_BACKEND_RECIPE_DEMAND_FOR_SERVING_QUANTITY',
            actual:{productId:product.id,recipeId:actual.id,yieldQuantity:2,
               perRecipeBase:10,requestedProductQuantity:4,derivedNeedBase:20,
               unit:actual.ingredients[0].baseUnit,source:'REAL_AUTHORIZED_BACKEND_RECIPE_DTO'},
            assertions:8,backendEvidenceRefs:[product.id,actual.id,ingredient.id]};
    });
    await record('PUR-07','Real JWT stock validation by Agent PUR; absence of approved policy fails closed',async()=>{
        const before=await counts();
        const risk=ok(await api('GET','/agent/demand-risk/'+ingredient.id));
        const input={contractVersion:'PUR_INGREDIENT_V1',runId:tag('agent-decision'),
            actorId:actorIds.ADMIN,ingredientId:ingredient.id,
            expectedRowVersion:risk.rowVersion,expectedMovementCursor:risk.movementCursor,
            requestedRecipeId:null};
        const decision=await evaluatePurchasing(input,new Date(),
            createPurchasingHttpReadAuthority({baseUrl:'http://127.0.0.1:5015',bearerJwt:admin}));
        assert.equal(decision.status,'INSUFFICIENT_EVIDENCE');
        assert.equal(decision.sourceAttested,true);
        assert.equal(decision.baseUnit,'g');
        assert.equal(decision.physicalBase,'100');
        assert.equal(decision.availableBase,'50');
        assert.equal(decision.authorizedToPurchase,false);
        assert.equal(decision.draftPreview,null);
        assert.deepEqual(await counts(),before);
        return {verdict:'PARTIAL',reason:'MISSING_BACKEND_APPROVED_PURCHASING_POLICY_SUPPLIER_SNAPSHOT',
            actual:{status:decision.status,reasonCodes:decision.reasons,
             sourceAttested:decision.sourceAttested,readOnly:decision.readOnly,
             quantityAvailableBase:decision.availableBase,noWrite:true,
             auditTraceId:decision.auditTraceId},assertions:8,backendEvidenceRefs:[ingredient.id]};
    });
    const poInfo=async orderId=>db.purchaseOrder.findUniqueOrThrow({
        where:{id:orderId},include:{items:true,receipts:true,events:true}});
    await record('PUR-05','Real partial inbound is not credited as physical/eligible inventory',async()=>{
        const source=nhCase('NH-16');const order=await poInfo(source.actual.orderId);
        const ingredientId=order.items[0].ingredientId;
        const s=await stock(ingredientId);
        const res=ok(await api('GET','/purchase-orders/'+order.id));
        assert.equal(res.id,order.id);
        assert.equal(order.status,'PARTIALLY_RECEIVED');
        assert.equal(s.physical,7);
        assert.equal(order.items[0].quantityOrdered,10);
        assert.equal(order.items[0].quantityReceived,7);
        assert.equal(s.physical+3,10);
        assert.equal(s.ledgerNet,7);
        return {actual:{orderId:order.id,ingredientId,physical:s.physical,
            eligibleBase:s.physical,reservedBase:s.reserved,outstandingBase:3,
            receivedBase:7,poStatus:order.status},beforeStock:s,afterStock:await stock(ingredientId),
            assertions:7,backendEvidenceRefs:[order.id,ingredientId,source.actual.orderId]};
    });
    await record('PUR-08','Persisted PR draft/create with authorized ADMIN; no PO before approval',async()=>{
        const source=nhCase('NH-01');const pr=await db.purchaseRequest.findUniqueOrThrow({
            where:{id:source.actual.requestId},include:{items:true}});
        assert.equal(pr.status,'PENDING');assert.equal(pr.requestedBy,actorIds.ADMIN);
        assert.equal(pr.approvedAt,null);
        assert.equal(await db.purchaseOrder.count({where:{purchaseRequestId:pr.id}}),0);
        assert.equal((await api('GET','/purchase-requests/'+pr.id,undefined,'STAFF')).status,200);
        return {actual:{purchaseRequestId:pr.id,status:pr.status,adminId:pr.requestedBy,
            itemCount:pr.items.length,poCount:0},assertions:5,backendEvidenceRefs:[pr.id]};
    });
    await record('PUR-09','STAFF denied ADMIN PR approval; active ADMIN decision persists',async()=>{
        const source=nhCase('NH-02');const pr=await db.purchaseRequest.findUniqueOrThrow({
            where:{id:source.actual.id}});
        const old=nh.requests.find(x=>x.url==='/purchase-requests/'+pr.id+'/approve'&&x.role==='STAFF');
        assert.ok(old&&old.status===403,'NH original denied JWT evidence missing');
        assert.equal(pr.status,'APPROVED');assert.equal(pr.approvedBy,actorIds.ADMIN);
        assert.ok(pr.approvedAt);assert.equal(await db.purchaseOrder.count({where:{purchaseRequestId:pr.id}}),0);
        const again=await api('PATCH','/purchase-requests/'+pr.id+'/approve',{},'STAFF');
        assert.equal(again.status,403);
        return {actual:{purchaseRequestId:pr.id,approvedBy:pr.approvedBy,
            approvedAt:pr.approvedAt.toISOString(),staffDeniedStatuses:[old.status,again.status],
            noAutoPO:true},assertions:6,backendEvidenceRefs:[pr.id,old.id]};
    });
    await record('PUR-10','Durable concurrency and replay backed by PG receipts/events',async()=>{
        const n21=nhCase('NH-21'),n16=nhCase('NH-16');
        assert.equal(n21.actual.createdOnce,true);
        assert.ok(n21.actual.waiters>=2);
        assert.ok(n16.actual.waiting>=2);
        assert.deepEqual([...n16.actual.statuses].sort(),[201,409]);
        const pr=await db.purchaseRequest.findUniqueOrThrow({where:{id:n21.actual.purchaseRequestId}});
        const po=await poInfo(n16.actual.orderId);
        assert.equal(po.receipts.length,1);
        assert.equal(await db.goodsReceipt.count({where:{purchaseOrderId:po.id}}),1);
        assert.ok(await db.purchaseOrderEvent.count({where:{purchaseOrderId:po.id}})>=1);
        return {verdict:'PARTIAL',reason:'BACKEND_PROCESS_RESTART_REPLAY_TO_BE_VALIDATED_SEPARATELY',
            actual:{dedupedPRId:pr.id,lockWaiters:n21.actual.waiters,
             receiptRaceStatuses:n16.actual.statuses,receiptCount:po.receipts.length,
             sourceNHRun:nh.run},assertions:7,backendEvidenceRefs:[pr.id,po.id]};
    });
    await record('PUR-11','Exact real GoodsReceipt, partial PO, inventory IMPORT and ledger reconciliation',async()=>{
        const id=nhCase('NH-16').actual.orderId, po=await poInfo(id), ingredientId=po.items[0].ingredientId;
        const dto=ok(await api('GET','/purchase-orders/'+id));
        const s=await stock(ingredientId);
        assert.equal(po.status,'PARTIALLY_RECEIVED');assert.equal(dto.status,'PARTIALLY_RECEIVED');
        assert.equal(po.receipts.length,1);assert.equal(po.items[0].quantityOrdered,10);
        assert.equal(po.items[0].quantityReceived,7);assert.equal(s.physical,7);
        assert.equal(s.lotQuantity,7);assert.equal(s.ledgerNet,7);
        assert.equal(s.ledgerRefs.filter(l=>l.type==='IMPORT').length,1);
        return {actual:{poId:id,goodsReceiptIds:po.receipts.map(r=>r.id),
            ingredientId,poStatus:po.status,received:7,outstanding:3,
            inventoryBase:s.physical,ledgerBase:s.ledgerNet,cursor:s.movementCursor},
            beforeStock:s,afterStock:await stock(ingredientId),assertions:9,
            backendEvidenceRefs:[id,...po.receipts.map(r=>r.id),ingredientId]};
    });
    await record('PUR-12','Allowed complete ADMIN PR->PO->GoodsReceipt->stock lifecycle, no external',async()=>{
        const source=nhCase('NH-09'),po=await poInfo(source.actual.orderId);
        const pr=await db.purchaseRequest.findUniqueOrThrow({where:{id:po.purchaseRequestId}});
        const ingredientId=po.items[0].ingredientId;
        const s=await stock(ingredientId);
        const httpPO=ok(await api('GET','/purchase-orders/'+po.id));
        assert.equal(httpPO.id,po.id);assert.equal(pr.approvedBy,actorIds.ADMIN);
        assert.ok(pr.approvedAt);assert.equal(po.status,'RECEIVED');
        assert.equal(po.receipts.length,1);assert.equal(po.items[0].quantityReceived,10);
        assert.equal(s.physical,10);assert.equal(s.lotQuantity,10);assert.equal(s.ledgerNet,10);
        assert.ok(po.events.length>0);
        const payments=await db.payment.count({where:{}});
        assert.equal(payments,0);
        return {verdict:'PARTIAL',reason:'RECOMMENDATION_TO_BACKEND_PR_BRIDGE_NOT_ACTUALLY_CONNECTED',
            actual:{purchaseRequestId:pr.id,approvalBy:pr.approvedBy,
            approvedAt:pr.approvedAt.toISOString(),poId:po.id,status:po.status,
            goodsReceiptId:po.receipts[0].id,ingredientId,physicalBase:10,
            ledgerBase:10,auditEvents:po.events.map(e=>e.id),payments:0,
            supplierContacted:false},assertions:10,
            backendEvidenceRefs:[pr.id,po.id,po.receipts[0].id,ingredientId]};
    });
    evidence.finishedAt=new Date().toISOString();
    evidence.caseSummary={total:evidence.cases.length,
        e2ePass:evidence.cases.filter(x=>x.verdict==='E2E_PASS').length,
        partial:evidence.cases.filter(x=>x.verdict==='PARTIAL').length,
        fail:evidence.cases.filter(x=>x.verdict==='FAIL').length};
    fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2));
    console.log('F2_PUR_CASE_TOTALS='+JSON.stringify(evidence.caseSummary));
    if(evidence.caseSummary.fail)process.exitCode=1;
}
main().catch(e=>{evidence.fatal=String(e.stack||e).slice(0,1500);
    console.error('F2_PUR_FATAL',e.message);process.exitCode=2;})
    .finally(async()=>{fs.writeFileSync(evidencePath,JSON.stringify(evidence,null,2));
        await db.$disconnect();});
