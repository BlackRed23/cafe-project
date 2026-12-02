'use strict';
/** Pure risk-payload trust boundary; no PostgreSQL connections, HTTP, LLM or writes. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
const {validateD4LiveBackendRiskPayload,projectD4ObservedRiskDemand}=
  require('../src/integrations/backend/d4-planning-evidence.ts');

const at = new Date('2026-11-21T12:00:00.000Z');
const expected={ingredientId:'milk-001',baseUnit:'ml',rowVersion:4,movementCursor:'12'};
function payload(){
 return {success:true,data:{
  ingredientId:'milk-001',asOf:at.toISOString(),baseUnit:'ml',
  rowVersion:4,movementCursor:'12',
  demand:{model:'DETERMINISTIC_LEDGER_BASELINE',evidenceWindowDays:30,
    dailyRate:5,observedMovements:14,confidence:'MEDIUM'},
  pendingStockCountItems:0,pendingPurchaseRequestItems:0,
  inboundOutstandingBase:0,incoming:[],
  providerDeliveryVerified:false,purchasingDecision:'HOLD_FOR_AUTHORIZED_REVIEW',
  policyVersionApproved:false,writesPerformed:false
 }};
}
const verify = data=>validateD4LiveBackendRiskPayload(data,expected,at);
test('actual Backend risk envelope validates; observed demand is NOT a safety policy',()=>{
 const data=verify(payload());
 assert.equal(data.ingredientId,expected.ingredientId);
 const observational=projectD4ObservedRiskDemand(data);
 assert.deepEqual(observational,{demandDailyBase:'5',demandConfidence:'MEDIUM',demandMovements:14});
 assert.equal(Object.hasOwn(observational,'safetyStockBase'),false);
 assert.equal(Object.hasOwn(observational,'supplierAvailability'),false);
});
test('LOW-confidence risk cannot be promoted into demand rate/provenance',()=>{
 const body=payload();body.data.demand.confidence='LOW';
 const observation=projectD4ObservedRiskDemand(verify(body));
 assert.deepEqual(observation,{demandConfidence:'LOW'});
});
test('zero demand movements never fabricate a trusted demand estimate',()=>{
 const body=payload();body.data.demand.observedMovements=0;body.data.demand.dailyRate=0;
 assert.deepEqual(projectD4ObservedRiskDemand(verify(body)),{demandConfidence:'MEDIUM'});
 body.data.demand.dailyRate=2;
 assert.throws(()=>verify(body),{message:'BACKEND_RISK_UNVERIFIED'});
});
for(const [label,modify] of [
 ['provider delivery claim',x=>x.data.providerDeliveryVerified=true],
 ['approved policy claim',x=>x.data.policyVersionApproved=true],
 ['backend writes claim',x=>x.data.writesPerformed=true],
 ['authorization claim',x=>x.data.purchasingDecision='APPROVED_FOR_PURCHASE'],
 ['risk model mismatch',x=>x.data.demand.model='LLM_FORECAST'],
 ['risk window mismatch',x=>x.data.demand.evidenceWindowDays=7],
 ['wrong ingredient',x=>x.data.ingredientId='other-milk'],
 ['wrong unit',x=>x.data.baseUnit='g'],
 ['changed row version',x=>x.data.rowVersion=5],
 ['changed movement cursor',x=>x.data.movementCursor='13'],
 ['stale backend snapshot',x=>x.data.asOf='2026-11-21T11:50:00.000Z'],
 ['future backend snapshot',x=>x.data.asOf='2026-11-21T12:05:00.000Z'],
 ['unreconciled incoming',x=>{x.data.inboundOutstandingBase=2;x.data.incoming=[];}],
 ['excess inbound rows',x=>{x.data.incoming=Array.from({length:6},(_,i)=>({
    purchaseOrderId:'po-'+i,unreceivedBase:0,confirmationSource:'UNVERIFIED',estimatedLate:false
 }));}]
]){
 test('reject '+label+' without fabricating authorization',()=>{
  const body=payload();modify(body);
  assert.throws(()=>verify(body),{message:'BACKEND_RISK_UNVERIFIED'});
 });
}
