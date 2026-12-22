'use strict';
// Existing StateGraph + UnifiedToolRegistry, isolated test-owned repository.
// Real graph edges and real Registry handler calls, NOT real PostgreSQL E2E.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),Module=require('node:module'),ts=require('typescript');
const previous=Module._extensions['.ts'];
Module._extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,file);
let AgentWorkflow,MockAgentRepository,createToolRegistry;
try{
    ({AgentWorkflow,MockAgentRepository}=require('../fixtures/agent-workflow.ts'));
    ({createToolRegistry}=require('../src/tools/registry/tool-registry.ts'));
}finally{if(previous)Module._extensions['.ts']=previous;else delete Module._extensions['.ts'];}
const originalActFlag=process.env.AGENT_ACT_READ_EXECUTION;
process.env.AGENT_ACT_READ_EXECUTION='YES';
process.on('exit',()=>{
    if(originalActFlag===undefined)delete process.env.AGENT_ACT_READ_EXECUTION;
    else process.env.AGENT_ACT_READ_EXECUTION=originalActFlag;
});
const tools=[{name:'getIngredientAvailability',input:{ingredientId:'milk'},version:'1.0.0'},
    {name:'getIngredientBatches',input:{ingredientId:'milk'},version:'1.0.0'}];
async function fixture({failAvailability,failBatches,deny=false}={}){
    const repo=new MockAgentRepository();
    await repo.atomic(s=>{s.permissions.admin=['agent.run','inventory.read'];});
    let availabilityCalls=0,batchCalls=0,writeCalls=0;
    const registry=createToolRegistry({
        authorize:async(actor,permission)=>{if(deny||actor!=='admin'||permission!=='inventory.read')
            throw Object.assign(new Error('FORBIDDEN'),{statusCode:403});},
        availability:async id=>{availabilityCalls++;if(failAvailability)
            return failAvailability(id,availabilityCalls);
            return {ingredientId:id,baseUnit:'ml',quantity:10,reserved:0,available:10,active:true,rowVersion:1};},
        batches:async id=>{batchCalls++;if(failBatches)return failBatches(id,batchCalls);
            return {ingredientId:id,baseUnit:'ml',batches:[{id:'lot-1',quantityRemaining:10,
                expirationDate:'2099-01-01T00:00:00.000Z',receivedAt:'2026-11-19T00:00:00.000Z'}]};}
    },'BACKEND');
    const business={toolRegistry:registry,
        authorize:async(actor,permission)=>{if(deny||actor!=='admin'||!['agent.run','inventory.read'].includes(permission))
            throw Error('FORBIDDEN');},
        inventory:async()=>[{id:'milk',ingredientId:'milk',remaining:'10',reserved:'0',version:'2'}],
        recommendInventory:async()=>[{ingredientId:'milk',baseUnit:'ml',available:'10',minStock:'1',
            targetStock:'10',recommendedBaseQuantity:'0',sourceVersion:'2'}],
        sourceVersions:async()=>({}),
        atomic:async()=>{writeCalls++;throw Error('NO_WRITE');},
        createPurchase:async()=>{writeCalls++;throw Error('NO_PURCHASE');},
        purchaseReceipt:async()=>{writeCalls++;throw Error('NO_PAYMENT');}
    };
    const agent=new AgentWorkflow(repo,business,{plan:async()=>[
        {tool:'inventory.read',input:null},{tool:'inventory.recommend',input:null}
    ]},['inventory.read','inventory.recommend'],()=>new Date(),true);
    const request={requestId:randomUUID(),actorId:'admin',prompt:'ACT read-only verification',budget:2,
        mode:'PLAN',readTools:tools};
    return {agent,repo,request,get availabilityCalls(){return availabilityCalls;},
        get batchCalls(){return batchCalls;},get writeCalls(){return writeCalls;}};
}
test('ACT GRAPH-01/02/10: actual Graph read ordering, persisted checkpoint, no business writes',async()=>{
    const f=await fixture(),r=await f.agent.runLangGraph(f.request);
    assert.equal(r.status,'SUCCEEDED');assert.equal(r.toolResults.length,2);
    assert.equal(f.availabilityCalls,1);assert.equal(f.batchCalls,1);
    const registered=r.trace.filter(e=>e.node==='tool_registry'&&e.status==='BACKEND_READ_VALIDATED');
    assert.deepEqual(registered.map(e=>e.tool),tools.map(t=>t.name));
    const checkpoint=f.repo.snapshot().graphRuns[r.graphId];
    assert.equal(checkpoint.status,'SUCCEEDED');assert.deepEqual(checkpoint.trace,r.trace);
    assert.equal(f.writeCalls,0);
});
test('ACT GRAPH-04: transient Registry Backend error gets one bounded read retry',async()=>{
    const f=await fixture({failAvailability:async(id,n)=>{
        if(n===1)throw Error('503 transient');
        return {ingredientId:id,baseUnit:'ml',quantity:10,reserved:0,available:10,active:true,rowVersion:1};
    }});
    const r=await f.agent.runLangGraph(f.request);
    assert.equal(r.status,'SUCCEEDED');assert.equal(f.availabilityCalls,2);
    assert.equal(f.batchCalls,1);assert.equal(f.writeCalls,0);
    // Existing Graph does not checkpoint each failed attempt; NOT ACT04 E2E_PASS.
});
test('ACT GRAPH-05: INVALID_OUTPUT fails closed in Graph and persisted audit',async()=>{
    const f=await fixture({failAvailability:async id=>({ingredientId:id,baseUnit:'ml',
        quantity:'forged',reserved:0,available:10,active:true,rowVersion:1})});
    const r=await f.agent.runLangGraph(f.request);
    assert.equal(r.status,'HELD_POLICY');assert.equal(f.availabilityCalls,1);
    assert.equal(f.batchCalls,0);assert.equal(f.writeCalls,0);
    assert.ok(r.trace.some(e=>e.node==='act_executor'&&e.status==='ACT_HELD'&&e.code==='INVALID_OUTPUT'));
    assert.ok(r.trace.some(e=>e.node==='observation'&&e.status==='OBS_FAILED'&&e.code==='INVALID_OUTPUT'));
    assert.ok(r.trace.some(e=>e.node==='allowlisted_tools'&&e.status==='ACT_HELD'&&e.code==='INVALID_OUTPUT'));
    assert.equal(f.repo.snapshot().graphRuns[r.graphId].status,'HELD_POLICY');
});
test('ACT GRAPH-06: replay same requestId does not invoke duplicate reads',async()=>{
    const f=await fixture(),first=await f.agent.runLangGraph(f.request);
    const replay=await f.agent.runLangGraph(f.request);
    assert.equal(first.status,'SUCCEEDED');assert.equal(replay.status,'SUCCEEDED');
    assert.equal(first.graphId,replay.graphId);
    assert.equal(f.availabilityCalls,1);assert.equal(f.batchCalls,1);
    assert.equal(f.writeCalls,0);
});
test('ACT GRAPH-08: actor denied before any tool or inventory read',async()=>{
    const f=await fixture({deny:true});
    const r=await f.agent.runLangGraph(f.request);
    assert.equal(r.status,'HELD_POLICY');assert.equal(f.availabilityCalls,0);
    assert.equal(f.batchCalls,0);assert.equal(f.writeCalls,0);
    assert.deepEqual(r.trace.map(e=>e.node),['intake','audit']);
});
test('ACT GRAPH-09: second read fails after first verified, checkpoint HOLD and stop',async()=>{
    const f=await fixture({failBatches:async()=>{throw Object.assign(Error('404'),{statusCode:404});}});
    const r=await f.agent.runLangGraph(f.request);
    assert.equal(r.status,'HELD_POLICY');
    assert.equal(f.availabilityCalls,1);assert.equal(f.batchCalls,1);
    assert.equal(f.writeCalls,0);
    assert.ok(r.trace.some(e=>e.node==='tool_registry'&&e.tool==='getIngredientAvailability'));
    assert.ok(r.trace.some(e=>e.node==='act_executor'&&e.status==='ACT_HELD'&&e.code==='NOT_FOUND'));
    assert.ok(r.trace.some(e=>e.node==='observation'&&e.status==='OBS_FAILED'&&e.code==='NOT_FOUND'));
    assert.ok(r.trace.some(e=>e.node==='allowlisted_tools'&&e.status==='ACT_HELD'&&e.code==='NOT_FOUND'));
    assert.equal(r.trace.some(e=>e.node==='backend_execution'),false);
    const saved=f.repo.snapshot().graphRuns[r.graphId];
    assert.equal(saved.status,'HELD_POLICY');assert.deepEqual(saved.trace,r.trace);
});
