'use strict';
// OBS->ANM bridge contract tests with local test doubles. No live Graph/PG/HTTP E2E.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true
    } }).outputText, file);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });
const { observeActRead } = require('../src/workflows/evaluation/observation.ts');
const { evaluateObservationHandoff, digestObservation } =
    require('../src/workflows/evaluation/observation-handoff.ts');
const { hashAnomalyEvidence } = require('../src/workflows/evaluation/anomaly.service.ts');
const now = new Date('2026-11-19T16:35:00.000Z');
const clone = x => structuredClone(x);
const scope = () => ({ graphId: 'graph-01', runId: 'run-01', actorId: 'admin-01',
    invocationId: 'step-01', toolName: 'getIngredientAvailability' });
const availability = () => ({ ingredientId: 'milk-01', baseUnit: 'ml', quantity: 100,
    reserved: 10, available: 90, active: true, rowVersion: 42 });
function observe(tool='getIngredientAvailability', output=availability(), input={ingredientId:'milk-01'}) {
    const boundary = scope(); boundary.toolName = tool;
    const completed = '2026-11-19T16:34:50.000Z';
    const { decision } = observeActRead({
        schemaVersion:'1.0.0', runId:boundary.runId, invocationId:boundary.invocationId,
        actorId:boundary.actorId, toolName:tool, toolInput:input,
        expectedSchemaVersion:'1.0.0', completedAt:completed,
        source:{ observedAt:'2026-11-19T16:34:45.000Z', evidenceReferences:['trace-act-checkpoint'] },
        actResult:{ status:'SUCCEEDED', attempts:1, outcome:{
            ok:true, output, evidence:{
                tool, version:'1.0.0', actorId:boundary.actorId, mode:'BACKEND',
                startedAt:'2026-11-19T16:34:40.000Z', durationMs:10,
                attempts:1, status:'SUCCEEDED', validated:true, durable:false
            }
        }}
    }, { runId:boundary.runId, invocationId:boundary.invocationId,
        actorId:boundary.actorId, toolName:tool, receivedAt:'2026-11-19T16:34:55.000Z' });
    assert.equal(decision.observationStatus, 'SUCCESS');
    assert.equal(decision.dataQuality, 'VERIFIED_SCHEMA');
    return decision;
}
function persisted(d, s=scope()) {
    return {
        ...s, observationId:'obs-01', observationAuditTraceId:d.auditTraceId,
        persistedObservationDigest:digestObservation(d),
        terminalCheckpointId:'checkpoint-act-terminal', terminalAt:'2026-11-19T16:34:50.000Z',
        source:{ kind:'BACKEND_READ', sourceId:'inventory-milk-01', sourceVersion:'42',
            readAt:'2026-11-19T16:34:48.000Z', rowVersion:42,
            movementCursor:'900', traceRef:'checkpoint-source-milk' },
        entity:{ ingredientId:'milk-01', baseUnit:'ml' },
        stock:{ physical:'100', eligible:'100', reserved:'10', available:'90' }
    };
}
function port(d, settings={}) {
    let source = persisted(d, settings.scope || scope());
    if (settings.source) source = { ...source, ...settings.source };
    let loadCalls=0,verifyCalls=0;
    const adapter = {
        async loadPersistedSource() {
            loadCalls++;
            if (settings.loadError) throw Error('FORBIDDEN_BACKEND');
            return source;
        },
        authority: {
            async verify(input) {
                verifyCalls++;
                if (settings.verifyError) throw Error('UNAUTHORIZED');
                return {
                    actorId:input.actorId, runId:input.runId, observationId:input.observationId,
                    sourceId:input.source.sourceId, sourceVersion:input.source.sourceVersion,
                    evidenceHash:settings.forgedHash || hashAnomalyEvidence(input),
                    policyRef:'policy-test-fixture', recordedAt:'2026-11-19T16:34:55.000Z',
                    rowVersion:settings.authorityVersion ?? input.source.rowVersion,
                    movementCursor:settings.authorityCursor ?? input.source.movementCursor,
                    ...(settings.priorEventIds ? { priorEventIds:settings.priorEventIds } : {}),
                    ...(settings.consumptionPolicy ? { consumptionPolicy:settings.consumptionPolicy } : {})
                };
            }
        },
        calls:()=>({loadCalls,verifyCalls})
    };
    return adapter;
}
const run=(d, p, s=scope())=>evaluateObservationHandoff(d,s,p,now);

test('OBS→ANM-01: real OBS decision shape, independently compared stock -> NORMAL, no writes', async () => {
    const d=observe(), p=port(d), raw=clone(d);
    const r=await run(d,p);
    assert.equal(r.status,'READY'); assert.equal(r.reason,'ACCEPTED');
    assert.equal(r.analysis.status,'NORMAL');
    assert.equal(r.analysis.sourceVerified,true);
    assert.equal(r.analysis.readOnly,true);
    assert.equal(r.analysis.canApprove,false); assert.equal(r.analysis.canPurchase,false);
    assert.deepEqual(r.input.stock, persisted(d).stock);
    assert.equal(r.graphId,'graph-01');assert.equal(r.traceRef,'checkpoint-source-milk');
    assert.deepEqual(p.calls(),{loadCalls:1,verifyCalls:1});
    assert.deepEqual(d,raw);
});
test('OBS→ANM-01: negative availability in verified correlated source classified HOLD', async () => {
    const a=availability();a.reserved=120;a.available=-20;
    const d=observe('getIngredientAvailability',a);
    const p=port(d,{source:{stock:{physical:'100',eligible:'100',reserved:'120',available:'-20'}}});
    const r=await run(d,p);
    assert.equal(r.status,'READY'); assert.equal(r.analysis.status,'HOLD');
    assert.equal(r.analysis.findings[0].code,'NEGATIVE_AVAILABLE_SHORTAGE');
});
test('OBS→ANM-04: lot output lacks quality; independently verified lot evidence classifies quarantine', async () => {
    const batches=[
        {id:'lot-a',quantityRemaining:60,expirationDate:'2026-12-01T00:00:00.000Z',
            receivedAt:'2026-11-18T00:00:00.000Z'},
        {id:'lot-b',quantityRemaining:40,expirationDate:'2026-12-01T00:00:00.000Z',
            receivedAt:'2026-11-18T00:00:00.000Z'}
    ];
    const s=scope();s.toolName='getIngredientBatches';
    const d=observe(s.toolName,{ingredientId:'milk-01',baseUnit:'ml',batches});
    const p=port(d,{scope:s,source:{
        stock:{physical:'100',eligible:'60',reserved:'10',available:'50'},
        batches:[
            {id:'lot-a',physical:'60',expirationDate:batches[0].expirationDate,
                qualityStatus:'AVAILABLE',eligibleForSale:true},
            {id:'lot-b',physical:'40',expirationDate:batches[1].expirationDate,
                qualityStatus:'QUARANTINED',eligibleForSale:false,originRef:'receipt-99'}
        ]
    }});
    const r=await run(d,p,s);
    assert.equal(r.status,'READY');
    assert.ok(r.analysis.findings.some(f=>f.code==='QUARANTINED_BATCH'));
    assert.equal(r.analysis.status,'REVIEW_REQUIRED');
    assert.equal(r.analysis.readOnly,true);
});
test('OBS→ANM rejects forged VERIFIED, malformed fields and invalid severity before projection', async () => {
    const d=observe(),p=port(d);
    for(const bad of [
        {...d,dataQuality:'TEST_FIXTURE'},
        {...d,observationStatus:'INVALID_OUTPUT'},
        {...d,stateUpdateProposal:{...d.stateUpdateProposal,verifiedForBusiness:false}},
        {...d,stateUpdateProposal:{...d.stateUpdateProposal,action:'HOLD'}},
        {...d,stateUpdateProposal:{...d.stateUpdateProposal,proposedStatus:'HELD_POLICY'}}
    ]) {
        const r=await run(bad,p);
        assert.equal(r.status,'HOLD'); assert.equal(r.reason,'OBS_NOT_ACCEPTED');
    }
    const malformed={...d,severity:'BUY_NOW'};
    assert.equal((await run(malformed,p)).reason,'INVALID_OBS_DECISION');
    assert.equal(p.calls().loadCalls,0);
});
test('OBS→ANM cross-run, actor, invocation and tool injection reject without reading source', async () => {
    const d=observe(),p=port(d);
    for(const alter of [
        {runId:'run-attacker'}, {actorId:'attacker'}, {invocationId:'other-step'},
        {toolName:'getIngredientBatches'}
    ]) {
        const r=await run(d,p,{...scope(),...alter});
        assert.equal(r.status,'HOLD'); assert.equal(r.reason,'OBS_SCOPE_MISMATCH');
    }
    assert.equal(p.calls().loadCalls,0);
});
test('OBS→ANM fails closed on source identity or persisted OBS digest mismatch', async () => {
    const d=observe();
    for(const source of [
        {runId:'old-run'},{actorId:'other-actor'},
        {observationAuditTraceId:'obs-forged'},
        {persistedObservationDigest:'0'.repeat(64)}
    ]) {
        const r=await run(d,port(d,{source}));
        assert.equal(r.status,'HOLD');assert.equal(r.reason,'OBS_SCOPE_MISMATCH');
    }
});
test('OBS→ANM missing cursor/version/evidence returns explicit missing fields', async () => {
    const d=observe();
    const missingCursor=port(d,{source:{source:{...persisted(d).source,movementCursor:undefined}}});
    const r=await run(d,missingCursor);
    assert.equal(r.status,'INCOMPLETE');
    assert.deepEqual(r.missingFields,['source.movementCursor']);
    assert.equal(r.analysis,undefined);
    const noCheckpoint=await run(d,port(d,{source:{terminalCheckpointId:undefined}}));
    assert.ok(noCheckpoint.missingFields.includes('terminalCheckpointId'));
});
test('OBS→ANM invalid snapshot, unavailable server, stale timestamps fail closed', async () => {
    const d=observe();
    assert.equal((await run(d,port(d,{loadError:true}))).reason,'UNVERIFIED_SOURCE');
    const missing=await run(d,port(d,{source:{source:{...persisted(d).source,sourceVersion:'!bad'}}}));
    assert.equal(missing.status,'HOLD');
    const stale=await run(d,port(d,{source:{terminalAt:'2026-11-19T15:35:00.000Z'}}));
    assert.equal(stale.reason,'STALE_SNAPSHOT');
    const future=await run(d,port(d,{source:{source:{...persisted(d).source,
        readAt:'2026-11-19T17:35:00.000Z'}}}));
    assert.equal(future.reason,'STALE_SNAPSHOT');
});
test('OBS→ANM mismatched quantities or incompatible base units are not accepted', async () => {
    const d=observe();
    const wrong=await run(d,port(d,{source:{stock:{
        physical:'99',eligible:'99',reserved:'10',available:'89'
    }}}));
    assert.equal(wrong.reason,'SOURCE_CONTRADICTION');assert.equal(wrong.analysis,undefined);
    const unit=await run(d,port(d,{source:{entity:{ingredientId:'milk-01',baseUnit:'g'}}}));
    assert.equal(unit.reason,'SOURCE_CONTRADICTION');
});
test('OBS→ANM authenticated authority must still verify fresh version/cursor and digest', async () => {
    const d=observe();
    const drift=await run(d,port(d,{authorityCursor:'899'}));
    assert.equal(drift.status,'READY');assert.equal(drift.analysis.status,'HOLD');
    assert.ok(drift.analysis.findings.some(f=>f.code==='SOURCE_VERSION_CONFLICT'));
    const forged=await run(d,port(d,{forgedHash:'0'.repeat(64)}));
    assert.equal(forged.status,'HOLD');assert.equal(forged.reason,'UNVERIFIED_SOURCE');
    assert.equal(forged.analysis.sourceVerified,false);
});
test('OBS→ANM provenance-free batch read cannot fabricate quality or sellable stock', async () => {
    const s=scope();s.toolName='getIngredientBatches';
    const d=observe(s.toolName,{ingredientId:'milk-01',baseUnit:'ml',
        batches:[{id:'batch-1',quantityRemaining:100,expirationDate:null,
            receivedAt:'2026-11-18T00:00:00.000Z'}]});
    const p=port(d,{scope:s});
    const r=await run(d,p,s);
    assert.equal(r.status,'INCOMPLETE');assert.deepEqual(r.missingFields,['batches.qualityStatus']);
});
test('OBS→ANM-02 stocktake: verified single-batch variance stays REVIEW not adjustment', async () => {
    const s=scope();s.toolName='getStocktakeStatus';
    const observation=observe(s.toolName,{
        source:'PUBLIC_BUSINESS_STOCKTAKE_API',stocktakeId:'count-01',ingredientId:'milk-01',
        status:'PENDING',revision:4,checkedAt:'2026-11-19T16:34:48.000Z',
        pendingApproval:true,uncountedLots:0,
        unapprovedVariances:[{batchId:'lot-1',varianceBase:'-10.000',
            observedCursor:'900',openingCursor:'899',
            qualityAtOpen:'AVAILABLE',qualityCurrent:'AVAILABLE'}],
        warnings:[],requiresFreshRead:true,createsAdjustment:false,grantsApproval:false,
        decision:'REVIEW_ONLY'
    },{stocktakeId:'count-01',ingredientId:'milk-01'});
    const p=port(observation,{scope:s,source:{
        entity:{ingredientId:'milk-01',baseUnit:'ml',batchId:'lot-1'},
        stocktake:{id:'count-01',expected:'100',counted:'90',variance:'-10',
            status:'PENDING',adjustmentApplied:false,sourceVersion:'42'}
    }});
    const r=await run(observation,p,s);
    assert.equal(r.status,'READY');
    assert.equal(r.analysis.status,'REVIEW_REQUIRED');
    assert.ok(r.analysis.findings.some(x=>x.code==='STOCKTAKE_VARIANCE'));
    assert.equal(r.analysis.canApprove,false);
    assert.equal(r.analysis.canPurchase,false);
});
test('OBS→ANM-06 inbound: non-atomic receipt and supplier-unverified HOLD for further proof', async () => {
    const s=scope();s.toolName='getInboundPurchaseOrder';
    const d=observe(s.toolName,{
        source:'PUBLIC_BUSINESS_PO_AND_LOT_APIS',
        purchaseOrderId:'po-01',purchaseRequestId:'pr-01',ingredientId:'milk-01',
        purchaseOrderStatus:'PARTIALLY_RECEIVED',
        checkedAt:'2026-11-19T16:34:48.000Z',updatedAt:'2026-11-19T16:34:40.000Z',
        pendingBase:'60.000',observedReceivedBase:'40.000',
        inboundConsideration:'REVIEW_UNVERIFIED',supplierExternallyVerified:false,
        goodsReceipts:[{receiptId:'receipt-1',status:'CONFIRMED',linkedBatchIds:['lot-1']}],
        provenanceChecked:true,warnings:[],requiresFreshRead:true,
        contributesToPhysicalStock:false,createsPurchaseOrder:false,decision:'REVIEW_ONLY'
    },{purchaseOrderId:'po-01',ingredientId:'milk-01'});
    const p=port(d,{scope:s,source:{inbound:[{
        purchaseOrderId:'po-01',orderedBase:'100',receivedBase:'40',
        goodsReceiptRefs:['receipt-1'],receiptReferences:[],
        conversionVerified:true,status:'PARTIALLY_RECEIVED'
    }]}});
    const r=await run(d,p,s);
    assert.equal(r.status,'INCOMPLETE');
    assert.ok(r.missingFields.includes('inbound.supplierConfirmationVerified'));
    assert.equal(r.analysis,undefined);
    const mismatched=port(d,{scope:s,source:{inbound:[{
        purchaseOrderId:'po-01',orderedBase:'100',receivedBase:'40',
        goodsReceiptRefs:['receipt-other'],receiptReferences:[],
        conversionVerified:true,status:'PARTIALLY_RECEIVED'
    }]}});
    assert.equal((await run(d,mismatched,s)).reason,'SOURCE_CONTRADICTION');
});
test('OBS→ANM unsupported tool cannot inject fake derived ingredient consumption policy', async () => {
    const s=scope();s.toolName='getSalesHistory';
    const d=observe(s.toolName,{productId:'product-01',
        from:'2026-11-01T00:00:00.000Z',to:'2026-11-10T00:00:00.000Z',
        soldQuantity:12,includedItems:3,excludedCancelledQuantity:0,
        excludedRefundedQuantity:0,excludedUnpaidQuantity:0,
        excludedUncommittedQuantity:0,missingCommittedAtItems:0,
        complete:true,timeBasis:'OrderItem.committedAt',
        refundPolicy:'EXCLUDE_ANY_REFUNDED_ORDER'},
        {productId:'product-01',from:'2026-11-01T00:00:00.000Z',
            to:'2026-11-10T00:00:00.000Z'});
    const p=port(d,{scope:s});
    const r=await run(d,p,s);
    assert.equal(r.status,'INCOMPLETE');assert.equal(r.reason,'UNSUPPORTED_TOOL');
    assert.equal(p.calls().loadCalls,0);
});
test('OBS→ANM repeatable classification; dedup IDs only from trusted authority ledger', async () => {
    const a=availability();a.reserved=120;a.available=-20;
    const d=observe('getIngredientAvailability',a),src={stock:{
        physical:'100',eligible:'100',reserved:'120',available:'-20'
    }};
    const first=await run(d,port(d,{source:src}));
    const eventId=first.analysis.findings[0].eventId;
    const repeat=await run(d,port(d,{source:src,priorEventIds:[eventId]}));
    assert.equal(repeat.analysis.findings[0].duplicate,true);
    assert.equal(repeat.analysis.findings[0].newRecommendation,false);
    assert.deepEqual(first.input,repeat.input);
    const nextSource=persisted(d);nextSource.source.sourceVersion='43';nextSource.source.rowVersion=43;
    const changed=await run(d,port(d,{source:{source:nextSource.source,stock:src.stock}}));
    assert.equal(changed.status,'HOLD'); // OBS returned rowVersion42; cannot promote new 43 silently.
    assert.equal(changed.reason,'SOURCE_CONTRADICTION');
});
