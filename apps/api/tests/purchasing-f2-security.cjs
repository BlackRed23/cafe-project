'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const u = new URL(process.env.DATABASE_URL || 'http://invalid');
assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'55452');
assert.equal(u.pathname,'/pur_f2_20261120');
assert.equal(process.env.PUR_F2_DB_CONFIRMED,'YES');
const root='D:/KLTN/cafe-project-artifacts/reports/agent/purchasing/f2';
const runId=process.env.PUR_F2_RUN_ID;
const nh=JSON.parse(fs.readFileSync(root+'/F2-NH-FULL-HTTP-REAL-EVIDENCE.json','utf8'));
const orderId=nh.scenarios.find(x=>x.id==='NH-16').actual.orderId;
const stocktakeId=nh.scenarios.find(x=>x.id==='NH-19').actual.stocktakeId;
const db=new PrismaClient();
const evidence={runId,database:'pur_f2_20261120',requests:[],businessWrites:0};
async function main(){
    const users=await db.user.findMany({where:{email:{startsWith:runId.toLowerCase()}},
        select:{id:true,email:true,role:true,isActive:true}});
    const tokens={};
    for(const role of ['ADMIN','STAFF']){
        const actor=users.find(u=>u.role===role);
        assert.ok(actor?.isActive);
        tokens[role]=jwt.sign({id:actor.id,role:actor.role,email:actor.email},
            process.env.JWT_SECRET,{expiresIn:'1h'});
    }
    const before={purchaseRequests:await db.purchaseRequest.count(),
        purchaseOrders:await db.purchaseOrder.count(),receipts:await db.goodsReceipt.count(),
        movements:await db.inventoryTransaction.count()};
    const request=async(method,route,role,body,expected)=>{
        const r=await fetch('http://127.0.0.1:5015/api'+route,{
            method,headers:{authorization:'Bearer '+tokens[role],
                'Content-Type':'application/json'},
            ...(body===undefined?{}:{body:JSON.stringify(body)}),
            signal:AbortSignal.timeout(20000)});
        evidence.requests.push({method,route,role,status:r.status,expected});
        assert.equal(r.status,expected,role+' '+method+' '+route);
    };
    await request('GET','/purchase-orders/'+orderId,'STAFF',undefined,403);
    await request('GET','/purchase-orders/'+orderId,'ADMIN',undefined,200);
    await request('POST','/stocktakes/'+stocktakeId+'/approve','STAFF',{},403);
    await request('POST','/agent/purchase-proposals/nonexistent-f2/approve','STAFF',{},403);
    await request('POST','/purchase-orders/'+orderId+'/receipts','STAFF',{},400);
    const order=await db.purchaseOrder.findUniqueOrThrow({where:{id:orderId},include:{items:true}});
    await request('GET','/agent/demand-risk/'+order.items[0].ingredientId,'STAFF',undefined,403);
    await request('GET','/agent/demand-risk/'+order.items[0].ingredientId,'ADMIN',undefined,200);
    evidence.before=before;
    evidence.after={purchaseRequests:await db.purchaseRequest.count(),
        purchaseOrders:await db.purchaseOrder.count(),receipts:await db.goodsReceipt.count(),
        movements:await db.inventoryTransaction.count()};
    assert.deepEqual(evidence.after,evidence.before);
    evidence.verdict='E2E_PASS';evidence.assertions=8;
    console.log('F2_SECURITY='+evidence.requests.map(x=>x.role+':'+x.status).join(','));
}
main().catch(e=>{evidence.verdict='FAIL';evidence.error=String(e.stack||e).slice(0,1400);
    console.error('F2_SECURITY_FAILED',e.message);process.exitCode=1;})
    .finally(async()=>{evidence.finishedAt=new Date().toISOString();
        fs.writeFileSync(root+'/F2-SECURITY-JWT-EVIDENCE.json',JSON.stringify(evidence,null,2));
        await db.$disconnect();});
