'use strict';
// Must run AFTER a fresh F2 Backend process is started on :5015.
// Replay previously committed requests from the NH real acceptance run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const url = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55452');
assert.equal(url.pathname,'/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED,'YES');
const root='D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2';
const runId=process.env.PUR_F2_RUN_ID;
assert.match(runId||'',/^PUR-F2-20261120-[A-Za-z0-9-]{8,60}$/);
const source=JSON.parse(fs.readFileSync(path.join(root,'F2-NH-FULL-HTTP-REAL-EVIDENCE.json'),'utf8'));
const matchCase=id=>source.scenarios.find(x=>x.id===id&&x.verdict==='PASS');
assert.ok(matchCase('NH-16')&&matchCase('NH-21'));
const poId=matchCase('NH-16').actual.orderId;
const prId=matchCase('NH-21').actual.purchaseRequestId;
const originalReceipt=source.requests.find(x=>x.status===201&&x.method==='POST'&&
    x.url==='/purchase-orders/'+poId+'/receipts');
const originalPR=source.requests.find(x=>x.status===201&&x.method==='POST'&&
    x.url==='/purchase-requests'&&x.body?.demandSourceKey&&
    String(x.response?.data?.purchaseRequest?.id)===prId);
assert.ok(originalReceipt&&originalPR,'Original persisted successful HTTP requests required');
const db=new PrismaClient();
const out={runId,database:'pur_f2_20261120',stage:'POST_BACKEND_RESTART_REPLAY',
    sourceNHRun:source.run,originalReceiptRequestId:originalReceipt.id,
    originalPRRequestId:originalPR.id,HTTP:[],status:'NOT_RUN'};
const j=x=>JSON.stringify(x,(_k,v)=>typeof v==='bigint'?v.toString():v);
async function main(){
    const [identity]=await db.$queryRaw`SELECT current_database() AS name,
      (SELECT oid::int FROM pg_database WHERE datname=current_database()) AS oid`;
    assert.equal(identity.name,'pur_f2_20261120');assert.equal(identity.oid,16384);
    const users=await db.user.findMany({where:{email:{startsWith:runId.toLowerCase()}},
        select:{id:true,email:true,role:true,isActive:true}});
    const admin=users.find(x=>x.role==='ADMIN'),staff=users.find(x=>x.role==='STAFF');
    assert.ok(admin?.isActive&&staff?.isActive);
    const tokens={ADMIN:jwt.sign({id:admin.id,role:'ADMIN',email:admin.email},
        process.env.JWT_SECRET,{expiresIn:'1h'}),
        STAFF:jwt.sign({id:staff.id,role:'STAFF',email:staff.email},
        process.env.JWT_SECRET,{expiresIn:'1h'})};
    const state=async()=>{
        const order=await db.purchaseOrder.findUniqueOrThrow({where:{id:poId},include:{items:true}});
        const i=await db.ingredient.findUniqueOrThrow({where:{id:order.items[0].ingredientId}});
        return {poId,prId,poStatus:order.status,poReceived:order.items[0].quantityReceived,
            physical:i.quantity.toString(),cursor:i.movementCursor.toString(),
            receiptCount:await db.goodsReceipt.count({where:{purchaseOrderId:poId}}),
            ledgerCount:await db.inventoryTransaction.count({where:{ingredientId:i.id}}),
            prCount:await db.purchaseRequest.count({where:{id:prId}}),
            poEventCount:await db.purchaseOrderEvent.count({where:{purchaseOrderId:poId}})};
    };
    async function api(row,body,role){
        const res=await fetch('http://127.0.0.1:5015/api'+row.url,{
            method:row.method,headers:{'content-type':'application/json',
                Authorization:'Bearer '+tokens[role]},
            body:j(body),signal:AbortSignal.timeout(30000)});
        const raw=await res.text();
        const parsed=JSON.parse(raw);
        out.HTTP.push({route:row.url,method:row.method,role,status:res.status,
            originalTraceId:row.id,responseId:parsed?.data?.purchaseRequest?.id||
                parsed?.data?.order?.id||null,replayed:parsed?.data?.replayed??null});
        return {status:res.status,data:parsed?.data};
    }
    out.before=await state();
    const pr=await api(originalPR,originalPR.body,'ADMIN');
    assert.equal(pr.status,201);
    assert.equal(pr.data.purchaseRequest.id,prId);
    const receipt=await api(originalReceipt,originalReceipt.body,'STAFF');
    assert.equal(receipt.status,201);
    assert.equal(receipt.data.replayed,true);
    const mismatched={...originalReceipt.body,note:'F2 conflicting replay payload'};
    const conflict=await api(originalReceipt,mismatched,'STAFF');
    assert.equal(conflict.status,409);
    out.after=await state();
    assert.deepEqual(out.after,out.before);
    out.status='E2E_PASS';out.assertions=6;
    out.why='Real Backend process restarted; identical durable PR and GoodsReceipt replay unchanged, conflicting receipt key 409, PG state identical';
    console.log('F2_POST_RESTART_REPLAY_PASS='+j({prId,poId,statuses:out.HTTP.map(x=>x.status),
        sameState:true}));
}
main().catch(e=>{out.status='FAIL';out.error=String(e.stack||e).slice(0,1600);
    console.error('F2_REPLAY_FAIL',e.message);process.exitCode=1;})
    .finally(async()=>{out.finishedAt=new Date().toISOString();
        fs.writeFileSync(path.join(root,'F2-PUR10-POST-RESTART-REPLAY.json'),JSON.stringify(out,null,2));
        await db.$disconnect();});
