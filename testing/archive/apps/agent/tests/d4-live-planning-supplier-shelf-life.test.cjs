'use strict';
/** Isolated test-only module stubs: no live DB, network or supplier contact. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});

test('ingredient shelfLifeDays=30 is NOT supplier policy, even with ACTIVE supplier mapping',async()=>{
 const target=require.resolve('../src/integrations/backend/d4-planning-evidence.ts');
 const at=new Date().toISOString();
 const stock={id:'milk-fixture',rowVersion:4,movementCursor:12n,
   quantity:{toString:()=> '3200'},reserved:{toString:()=> '0'},
   baseUnit:'ml',shelfLifeDays:30};
 let stockRead=0,supplierRead=0,backendRiskRead=0,adminVerified=0;
 const database={prisma:{
   ingredient:{findFirst:async query=>{
     assert.equal(query.where.id,'milk-fixture');
     // No need to load ingredient-specific shelf-life for supplier policy.
     assert.equal(Object.hasOwn(query.select,'shelfLifeDays'),false);
     stockRead++;return stock;
   }},
   supplierIngredient:{findMany:async query=>{
     assert.equal(query.where.ingredientId,'milk-fixture');
     supplierRead++;
     return [{supplierId:'catalog-supplier-1',minOrderQuantity:1,
       conversionQuantity:{lte:()=>false,toString:()=> '1000'},
       conversionTargetUnit:'ml',purchaseUnit:'bottle',
       pricePerBaseUnit:{lt:()=>false,toString:()=> '0.02'},
       leadTimeDays:2,isPreferred:true,updatedAt:new Date(at)}];
   }}
 }};
 const risk={success:true,data:{
   ingredientId:'milk-fixture',baseUnit:'ml',asOf:at,rowVersion:4,movementCursor:'12',
   demand:{model:'DETERMINISTIC_LEDGER_BASELINE',evidenceWindowDays:30,
     dailyRate:14,observedMovements:30,confidence:'HIGH'},
   pendingStockCountItems:0,pendingPurchaseRequestItems:0,
   inboundOutstandingBase:0,incoming:[],providerDeliveryVerified:false,
   purchasingDecision:'HOLD_FOR_AUTHORIZED_REVIEW',
   policyVersionApproved:false,writesPerformed:false
 }};
 const auth={requireAgentUser:async(actor,roles)=>{
   assert.equal(actor,'admin-fixture');assert.deepEqual(roles,['ADMIN']);
   adminVerified++;return actor;
 },requireInternalSecret:()=> 'DUMMY_TEST_ONLY'};
 const backend={backendReadBaseUrl:()=> 'http://127.0.0.1:59999',
   fetchBackendRiskJson:async (_url,token)=>{assert.equal(token,'DUMMY_TEST_ONLY');
     backendRiskRead++;return risk;}};
 const original=Module._load;
 try{
   delete require.cache[target];
   Module._load=function(request,parent,isMain){
     if(parent?.filename===target){
       if(request==='@cafe-project/database')return database;
       if(request==='../../internal-auth')return auth;
       if(request==='./demand-risk')return backend;
     }
     return original.call(this,request,parent,isMain);
   };
   const {readD4LivePlanningEvidence}=require(target);
   const result=await readD4LivePlanningEvidence('admin-fixture',{
     ingredientId:'milk-fixture',baseUnit:'ml',dataQualityStatus:'VERIFIED',
     rowVersion:4,movementCursor:'12',physicalQuantity:'3200',reservedQuantity:'0'
   });
   assert.equal(result.shelfLifeDays,null);
   assert.equal(result.safetyStockBase,undefined);
   assert.equal(result.supplierAvailability,undefined);
   assert.equal(result.supplierTerms.length,1);
   assert.equal(result.supplierTerms[0].supplierId,'catalog-supplier-1');
   assert.equal(result.demandDailyBase,'14');
   assert.equal(adminVerified,1);
   assert.equal(stockRead,1);assert.equal(supplierRead,1);assert.equal(backendRiskRead,1);
 }finally{
   Module._load=original;
   delete require.cache[target];
 }
});
