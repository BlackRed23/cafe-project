'use strict';
/** F2 unit-level source attestation; real PostgreSQL proof is separate V4. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
const {verifyAndLockAutomaticNeed,automaticNeedIdentity,
    AI_LN_STALE_SOURCE,AI_LN_DUPLICATE_NEED}=
    require('../src/modules/purchase/purchase-need.guard.ts');
const {Prisma}=require('@cafe-project/database');
const D=value=>new Prisma.Decimal(value);

function fixture(override={}) {
    const ingredient={
        id:'milk',isActive:true,deletedAt:null,rowVersion:4,
        movementCursor:12n,quantity:D(100),reserved:D(5),minThreshold:D(70),
        batches:[
            {quantityRemaining:D(60),qualityStatus:'AVAILABLE',expirationDate:new Date('2099-01-01')},
            {quantityRemaining:D(30),qualityStatus:'AVAILABLE',expirationDate:new Date('2020-01-01')},
            {quantityRemaining:D(10),qualityStatus:'QUARANTINED',expirationDate:new Date('2099-01-01')}
        ],
        ...override.ingredient
    };
    const keys=[];
    const tx={
        $queryRaw:async(_template,...values)=>{keys.push(values[0]);return[];},
        ingredient:{findUnique:async()=>ingredient},
        stockCount:{findFirst:async()=>override.stocktake??null},
        purchaseOrderItem:{findMany:async()=>override.inbound??[]},
        purchaseRequestItem:{findFirst:async()=>override.active??null}
    };
    return {tx,keys};
}
test('Backend source: eligible=60 minus reserved=5, not physical=100, attested shortage identity',async()=>{
    const f=fixture();
    const proof=await verifyAndLockAutomaticNeed(f.tx,'milk');
    assert.equal(proof.available,'55');
    assert.equal(proof.threshold,'70');
    assert.equal(proof.rowVersion,4);
    assert.equal(proof.movementCursor,'12');
    assert.equal(proof.identity,automaticNeedIdentity('milk'));
    assert.deepEqual(f.keys,['purchasing-demand:milk','milk']);
});
test('Agent run/sourceKey/cursor never creates a second canonical active shortage identity',()=>{
    assert.equal(automaticNeedIdentity('milk'),automaticNeedIdentity('milk'));
    assert.notEqual(automaticNeedIdentity('milk'),automaticNeedIdentity('espresso'));
});
test('Backend source: pending stocktake safely holds all automated PR',async()=>{
    await assert.rejects(verifyAndLockAutomaticNeed(fixture({
        stocktake:{id:'pending-count'}
    }).tx,'milk'),error=>error.statusCode===409&&error.code===AI_LN_STALE_SOURCE);
});
test('Backend source: unsettled PO remains inbound, not eligible physical stock',async()=>{
    await assert.rejects(verifyAndLockAutomaticNeed(fixture({
        inbound:[{quantityOrdered:10,quantityReceived:3,conversionToBase:D(25)}]
    }).tx,'milk'),error=>error.code===AI_LN_STALE_SOURCE);
});
test('Backend source: existing PENDING / APPROVED / SENT PR denies second source key',async()=>{
    for(const status of ['PENDING','APPROVED','SENT']){
        await assert.rejects(verifyAndLockAutomaticNeed(fixture({
            active:{requestId:'prior-'+status}
        }).tx,'milk'),error=>error.code===AI_LN_DUPLICATE_NEED,status);
    }
});
test('Backend source: no shortage must be verified from actual lot/threshold, not caller claim',async()=>{
    const lots=[{quantityRemaining:D(100),qualityStatus:'AVAILABLE',expirationDate:null}];
    await assert.rejects(verifyAndLockAutomaticNeed(fixture({
        ingredient:{batches:lots,reserved:D(0),minThreshold:D(30)}
    }).tx,'milk'),error=>error.code===AI_LN_STALE_SOURCE);
});
test('Backend source: corrupt lot balance, negative stock, unapproved zero threshold all fail closed',async()=>{
    for(const ingredient of [
        {quantity:D(99)},
        {reserved:D(61)},
        {minThreshold:D(0)},
        {quantity:D(-1)}
    ]){
        await assert.rejects(verifyAndLockAutomaticNeed(fixture({ingredient}).tx,'milk'),
            error=>error.code===AI_LN_STALE_SOURCE);
    }
});
