'use strict';
/** Fixture-only trace export. NEVER label this as Backend / Graph / PostgreSQL E2E. */
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module'), ts = require('typescript');
const prior = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod,file)=>mod._compile(ts.transpileModule(
    fs.readFileSync(file,'utf8'), {compilerOptions:{
        target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true
    }}).outputText,file);
const { evaluateAnomalies, hashAnomalyEvidence } =
    require('../src/workflows/evaluation/anomaly.service.ts');
if(prior) Module._extensions['.ts'] = prior; else delete Module._extensions['.ts'];
const outDir=process.argv[2], runId=process.argv[3];
if(!outDir || !/^ANM-P3-[A-Za-z0-9-]+$/.test(runId) || !fs.statSync(outDir).isDirectory()) {
    throw Error('EXPLICIT_ANM_REPORT_ROOT_AND_RUN_ID_REQUIRED');
}
const at=new Date('2026-11-19T16:35:00.000Z'), deep=x=>structuredClone(x);
function seed() {
    return {
        contractVersion:'ANM_OBSERVATION_V1',runId:'run-fixture-01',
        actorId:'test-actor',observationId:'obs-fixture-01',
        observation:{observationStatus:'SUCCESS',dataQuality:'VERIFIED_SCHEMA',
            auditTraceId:'obs-audit-fixture',verifiedForBusiness:true},
        source:{kind:'BACKEND_READ',sourceId:'source-fixture-01',sourceVersion:'42',
            readAt:'2026-11-19T16:34:30.000Z',rowVersion:42,movementCursor:'900',
            traceRef:'trace-fixture-01'},
        entity:{ingredientId:'ingredient-fixture-01',baseUnit:'g'},
        stock:{physical:'100',eligible:'100',reserved:'10',available:'90'}
    };
}
const policy = {thresholdMultiplier:'2',minimumHistoryDays:30,minimumHistoryMovements:15};
function auth(options={}) {
    return { async verify(input){
        return {
            actorId:input.actorId,runId:input.runId,observationId:input.observationId,
            sourceId:input.source.sourceId,sourceVersion:input.source.sourceVersion,
            evidenceHash:hashAnomalyEvidence(input),policyRef:'test-policy-not-production',
            recordedAt:'2026-11-19T16:34:55.000Z',
            rowVersion:input.source.rowVersion,movementCursor:input.source.movementCursor,
            ...(options.consumptionPolicy ? {consumptionPolicy:options.consumptionPolicy}:{}),
            ...(options.priorEventIds ? {priorEventIds:options.priorEventIds}:{})
        };
    }};
}
async function make() {
    const traces=[], base=seed();
    async function check(id, input, expected, options={}) {
        const before=deep(input);
        const output=await evaluateAnomalies(input,auth(options),at);
        assert.equal(output.status,expected,id);
        assert.equal(output.readOnly,true,id);assert.equal(output.canPurchase,false,id);
        assert.equal(output.canApprove,false,id);assert.deepEqual(input,before,id);
        traces.push({
            id, testKind:'UNIT_CONTRACT_FIXTURE', sourceIsProduction:false,
            runId:input.runId, observationId:input.observationId,
            sourceRef:input.source.traceRef, sourceVersion:input.source.sourceVersion,
            rowVersion:input.source.rowVersion, movementCursor:input.source.movementCursor,
            graphId:null, checkpointId:null, databaseOid:null,
            expected:{status:expected}, actual:{status:output.status,
                findings:output.findings.map(f=>({
                    anomalyCode:f.code, severity:f.severity,
                    eventId:f.eventId,entityId:f.entityId,route:f.recommendedRoute,
                    duplicate:f.duplicate,newRecommendation:f.newRecommendation,
                    observedEvidence:f.observedEvidence,noWrite:f.noWrite,
                    traceRef:f.traceRef
                })),
                sourceVerifiedByFixtureStub:output.sourceVerified,
                readOnly:output.readOnly,canPurchase:output.canPurchase,
                canApprove:output.canApprove},
            assertion:'PASS',backend:'NOT_RUN',graph:'NOT_RUN',e2e:'NOT_RUN'
        });
        return output;
    }
    const a1=deep(base); a1.stock.physical='-1';
    await check('ANM-01',a1,'HOLD');
    const a2=deep(base);a2.stocktake={id:'count-fixture',expected:'100',
        counted:'90',variance:'-10',status:'PENDING',adjustmentApplied:false,
        sourceVersion:'42'};
    await check('ANM-02',a2,'REVIEW_REQUIRED');
    const a3=deep(base);a3.consumption={observedTotal:'101',windowDays:5,
        baselinePerDay:'10',historyDays:40,historyMovements:35};
    await check('ANM-03',a3,'REVIEW_REQUIRED',{consumptionPolicy:policy});
    const a4=deep(base);a4.stock.eligible='80';a4.stock.available='70';
    a4.batches=[
        {id:'lot-available',physical:'80',qualityStatus:'AVAILABLE',
            expirationDate:'2026-12-01T00:00:00.000Z',eligibleForSale:true},
        {id:'lot-expired',physical:'20',qualityStatus:'AVAILABLE',
            expirationDate:'2026-11-01T00:00:00.000Z',eligibleForSale:false,
            originRef:'receipt-fixture'}
    ];
    await check('ANM-04',a4,'REVIEW_REQUIRED');
    const a5=deep(base);a5.reconciliation={ledgerPhysical:'99',
        aggregatePhysical:'100',batchPhysical:'100',reserved:'10',
        rowVersion:42,movementCursor:'900'};
    await check('ANM-05',a5,'HOLD');
    const a6=deep(base);a6.inbound=[{purchaseOrderId:'po-fixture',
        orderedBase:'50',receivedBase:'60',goodsReceiptRefs:[],
        receiptReferences:[],conversionVerified:false,status:'RECEIVED'}];
    await check('ANM-06',a6,'HOLD');
    const a7=deep(base);a7.observation.observationStatus='REJECTED';
    a7.observation.dataQuality='UNTRUSTED';
    await check('ANM-07',a7,'HOLD');
    const a8=deep(base);a8.source.readAt='2026-11-19T15:00:00.000Z';
    await check('ANM-08',a8,'HOLD');
    const a9=deep(base);a9.stock.reserved='120';a9.stock.available='-20';
    const first=await evaluateAnomalies(a9,auth(),at);
    await check('ANM-09',a9,'HOLD',{priorEventIds:[first.findings[0].eventId]});
    await check('ANM-10',deep(base),'NORMAL');
    return traces;
}
make().then(traces=>{
    const doc={schemaVersion:'ANM_P3_FIXTURE_TRACES_V1',runId,
        generatedAt:new Date().toISOString(),
        sourceType:'TEST_FIXTURE',backendRuns:0,graphRuns:0,postgresRuns:0,
        e2ePassCount:0,caseCount:traces.length,traces};
    const json=JSON.stringify(doc,null,2)+'\n';
    const filename='ANM-P3-case-traces-'+runId+'.json';
    fs.writeFileSync(path.join(outDir,filename),json,{flag:'wx'});
    console.log(JSON.stringify({file:filename,count:traces.length,
        verdict:'FIXTURE_ONLY',sha256:createHash('sha256').update(json).digest('hex')}));
}).catch(error=>{ console.error(error);process.exitCode=1; });
