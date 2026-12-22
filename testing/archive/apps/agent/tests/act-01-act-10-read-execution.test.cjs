'use strict';
// ACT leaf policy/real UnifiedToolRegistry, deterministic test-owned handlers.
// NOT an AgentWorkflow Graph + HTTP + PostgreSQL E2E acceptance.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
    } }).outputText, file);
let executeActReadStep, createToolRegistry;
try {
    ({ executeActReadStep } = require('../src/workflows/execution/act-read-step.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
} finally {
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
}
const valid = id => ({ingredientId:id,baseUnit:'g',quantity:10,reserved:0,
    available:10,active:true,rowVersion:2});
const batch = id => ({ingredientId:id,baseUnit:'g',batches:[{id:'lot1',quantityRemaining:10,
    expirationDate:'2099-01-01T00:00:00.000Z',receivedAt:'2026-11-19T00:00:00.000Z'}]});
const step = extra => ({runId:randomUUID(),stepId:'step-1',actorId:'admin',
    tool:'getIngredientAvailability',input:{ingredientId:'milk'},...extra});
function fixture({availability, batches, deny, checkpoint, sourceVersion}={}) {
    let reads=0, writes=0;
    const events=[];
    const registry=createToolRegistry({
        authorize:async(id,permission)=>{
            if(deny || id!=='admin' || permission!=='inventory.read')
                throw Object.assign(new Error('FORBIDDEN'),{statusCode:403});
        },
        availability: async id=>{reads++;return availability ? availability(id,reads):valid(id);},
        batches:async id=>{reads++;return batches ? batches(id,reads):batch(id);},
        // Deliberate witness: Registry must never invoke any WRITE capability.
        createPurchase:async()=>{writes++;throw Error('WRITE_FORBIDDEN');}
    },'BACKEND');
    const boundary={registry,authorize:async(id,permission)=>{
        if(deny || id!=='admin' || !['agent.run','inventory.read'].includes(permission))
            throw Error('FORBIDDEN');
    },checkpoint:async e=>{await checkpoint?.(e);events.push(e);},
    ...(sourceVersion?{sourceVersion}:{} )};
    return {boundary,events,get reads(){return reads;},get writes(){return writes;}};
}
test('ACT-01 valid registered READ executes once and checkpoints validated outcome',async()=>{
    const f=fixture(),s=step(),r=await executeActReadStep(s,f.boundary);
    assert.equal(r.status,'SUCCEEDED');assert.equal(r.attempts,1);
    assert.equal(r.outcome.output.quantity,10);assert.equal(f.reads,1);
    assert.deepEqual(f.events.map(e=>e.status),['STARTED','SUCCEEDED']);
    assert.ok(f.events.every(e=>e.runId===s.runId&&e.actorId==='admin'));
});
test('ACT-02 prerequisite checked before dependent Registry read',async()=>{
    const f=fixture(),s=step(),first=await executeActReadStep(s,f.boundary);
    assert.equal(first.status,'SUCCEEDED');
    const blocked=await executeActReadStep(step({stepId:'step-2',tool:'getIngredientBatches',
        dependencies:['step-1']}),f.boundary);
    assert.equal(blocked.code,'DEPENDENCY_NOT_VERIFIED');assert.equal(f.reads,1);
    const second=await executeActReadStep(step({stepId:'step-2',tool:'getIngredientBatches',
        dependencies:['step-1'],completedDependencies:['step-1']}),f.boundary);
    assert.equal(second.status,'SUCCEEDED');assert.equal(f.reads,2);
});
test('ACT-03 timeout bounded at two READ attempts and held',async()=>{
    const f=fixture();let calls=0;
    f.boundary.registry={...f.boundary.registry,dispatch:async(...args)=>{
        calls++;return {ok:false,error:'TIMEOUT',evidence:{attempts:1}};
    }};
    const r=await executeActReadStep(step(),f.boundary);
    assert.equal(r.status,'HELD_POLICY');assert.equal(r.code,'TIMEOUT');
    assert.equal(r.attempts,2);assert.equal(calls,2);
    assert.deepEqual(f.events.map(e=>e.status),['STARTED','RETRY_SCHEDULED','STARTED','HELD']);
});
test('ACT-04 transient Backend failure retries one READ and succeeds',async()=>{
    const f=fixture({availability:async (id,n)=>{if(n===1)throw Error('503');return valid(id);}});
    const r=await executeActReadStep(step(),f.boundary);
    assert.equal(r.status,'SUCCEEDED');assert.equal(r.attempts,2);
    assert.equal(f.reads,2);assert.equal(f.events[1].code,'BACKEND_FAILURE');
});
test('ACT-05 invalid Backend output cannot be trusted or retried',async()=>{
    const f=fixture({availability:async id=>({...valid(id),quantity:'pretend'})});
    const r=await executeActReadStep(step(),f.boundary);
    assert.equal(r.code,'INVALID_OUTPUT');assert.equal(r.attempts,1);
    assert.equal(f.reads,1);assert.equal(f.events.at(-1).status,'HELD');
});
test('ACT-06 duplicate/purchase attempt has zero privileged side effects',async()=>{
    const f=fixture(),s=step({tool:'createDraftPurchaseRequest',input:{}});
    const a=await executeActReadStep(s,f.boundary);
    const b=await executeActReadStep(s,f.boundary);
    assert.equal(a.code,'TOOL_DENIED');assert.equal(b.code,'TOOL_DENIED');
    assert.equal(f.writes,0);assert.equal(f.reads,0);
});
test('ACT-07 stale source version blocks tool before invocation',async()=>{
    const f=fixture({sourceVersion:async()=> 'version-3'});
    const r=await executeActReadStep(step({expectedSourceVersion:'version-2'}),f.boundary);
    assert.equal(r.code,'STALE_CONTEXT');assert.equal(f.reads,0);
});
test('ACT-08 unauthorized actor blocked, no tool handler or retry',async()=>{
    const f=fixture({deny:true});
    const r=await executeActReadStep(step({actorId:'staff'}),f.boundary);
    assert.equal(r.code,'FORBIDDEN');assert.equal(r.attempts,0);
    assert.equal(f.reads,0);assert.equal(f.events.length,1);
});
test('ACT-09 non-recoverable failure prevents downstream step and writes',async()=>{
    const f=fixture({availability:async()=>{throw Object.assign(Error('404'),{statusCode:404});}});
    const r=await executeActReadStep(step(),f.boundary);
    assert.equal(r.code,'NOT_FOUND');assert.equal(r.attempts,1);
    const second=await executeActReadStep(step({stepId:'step-2',tool:'getIngredientBatches',
        dependencies:['step-1']}),f.boundary);
    assert.equal(second.code,'DEPENDENCY_NOT_VERIFIED');
    assert.equal(f.reads,1);assert.equal(f.writes,0);
});
test('ACT-10 missing durable checkpoint prevents dispatch or false success',async()=>{
    const f=fixture({checkpoint:async e=>{if(e.status==='STARTED')throw Error('CHECKPOINT_UNAVAILABLE');}});
    await assert.rejects(executeActReadStep(step(),f.boundary),/CHECKPOINT_UNAVAILABLE/);
    assert.equal(f.reads,0);assert.equal(f.writes,0);
    const good=fixture(),r=await executeActReadStep(step(),good.boundary);
    assert.equal(r.status,'SUCCEEDED');assert.equal(good.events.at(-1).status,'SUCCEEDED');
});
