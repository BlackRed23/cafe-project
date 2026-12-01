'use strict';
/**
 * Explicit opt-in REAL ACT read-only evidence. A fresh, distinct PostgreSQL DB
 * must ALREADY exist; no schema push/reset or operation on shared cafedb.
 * Uses authenticated HTTP, the existing AgentWorkflow/StateGraph/Registry,
 * Backend HTTP and Prisma; only owned isolated fixtures may be written.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const { randomUUID, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
require('dotenv').config({path:'apps/api/.env',quiet:true});
const dbName = 'act_acceptance_8a4e1ba1';
assert.equal(process.env.ACT_ISOLATED_DB_CONFIRMED,'YES','Explicit isolated DB opt-in required');
const original = new URL(process.env.DATABASE_URL);
assert.equal(original.pathname,'/cafedb','Unexpected source database configuration');
const runId='act-http-'+randomUUID();
const path='D:/KLTN/cafe-project-artifacts/reports/agent/execution/'+runId+'.json';
const evidence={runId,startedAt:new Date().toISOString(),database:dbName,
    classification:'ISOLATED_REAL_HTTP_GRAPH_REGISTRY_PRISMA',cases:[],events:[],limitations:[]};
const save=()=>{fs.mkdirSync(require('node:path').dirname(path),{recursive:true});fs.writeFileSync(path,JSON.stringify(evidence,null,2));};
const docker=(args)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:30000}).trim();
let proxyName,proxyId,proxyOwned=false,agentServer,apiServer,db;
const close=server=>server?new Promise(resolve=>server.close(resolve)):Promise.resolve();
const listen=server=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(server.address().port));});
async function port(){const server=net.createServer();return new Promise((resolve,reject)=>{server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>{const chosen=server.address().port;server.close(()=>resolve(chosen));});});}
function ownedProxy(){if(!proxyOwned)return false;
    try{const r=JSON.parse(docker(['inspect',proxyName]));return r.length===1 && r[0].Id===proxyId &&
        r[0].Config.Labels?.['act.owner']===runId;}catch{return false;}}
async function setup(){
    const target=JSON.parse(docker(['inspect','cafe_postgres','--format','{{json .NetworkSettings.Networks}}']));
    const bridge=target.bridge?.IPAddress;
    assert.match(bridge,/^\d+\.\d+\.\d+\.\d+$/);
    docker(['image','inspect','cafe-agent:local','--format','{{.Id}}']);
    const p=await port(),inside=27393;
    proxyName='act-owned-'+randomUUID().slice(0,12);
    const src=['const net=require("node:net");','net.createServer(c=>{const u=net.connect(5432,process.env.PG_TARGET);',
        'c.on("error",()=>u.destroy());u.on("error",()=>c.destroy());c.pipe(u);u.pipe(c)}).listen(',
        'Number(process.env.PROXY_LISTEN_PORT),"0.0.0.0")'].join('');
    proxyId=docker(['run','--rm','-d','--name',proxyName,'--label','act.owner='+runId,'--network','bridge',
        '-p','127.0.0.1:'+p+':'+inside,'-e','PG_TARGET='+bridge,'-e','PROXY_LISTEN_PORT='+inside,
        '--entrypoint','node','cafe-agent:local','-e',src]);
    proxyOwned=true;
    assert.ok(ownedProxy());
    original.pathname='/'+dbName;original.hostname='127.0.0.1';original.port=String(p);
    process.env.DATABASE_URL=original.toString();
    process.env.NODE_ENV='test';
    process.env.AGENT_GRAPH_READONLY='YES';
    process.env.AGENT_GRAPH_PG_READONLY='YES';
    process.env.AGENT_GRAPH_BACKEND_RISK='YES';
    process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY='agent.workflow.checkpoint.v1.'+runId;
    process.env.AGENT_INTERNAL_TOKEN=randomBytes(32).toString('base64url');
    process.env.PAYMENT_REFUND_POLICY_ENABLED='false';
    process.env.PAYMENT_REFUND_EXECUTION_ENABLED='false';
    require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
    ({prisma:db}=require('@cafe-project/database'));
    let identity;
    for(let retry=0;retry<25;retry++){
        try{[identity]=await db.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid`;break;}
        catch(error){if(retry===24)throw error;
            await new Promise(resolve=>setTimeout(resolve,250));}
    }
    assert.equal(identity.name,dbName);assert.equal(identity.oid,'46615');
    assert.notEqual(identity.name,'cafedb');
    evidence.dbIdentity=identity;
    const jwt=require('jsonwebtoken'), express=require('express');
    const admin=await db.user.create({data:{email:runId+'@example.invalid',name:'ACT Isolated Admin',role:'ADMIN'}});
    const staff=await db.user.create({data:{email:'staff-'+runId+'@example.invalid',name:'ACT Isolated Staff',role:'STAFF'}});
    const adminJwt=jwt.sign({id:admin.id,email:admin.email,role:'ADMIN'},process.env.JWT_SECRET,{expiresIn:'20m'});
    const staffJwt=jwt.sign({id:staff.id,email:staff.email,role:'STAFF'},process.env.JWT_SECRET,{expiresIn:'20m'});
    evidence.actors={adminId:admin.id,staffId:staff.id};
    const {handleRequest}=require('../src/server.ts');
    agentServer=http.createServer((req,res)=>{handleRequest(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});});
    process.env.AGENT_BASE_URL='http://127.0.0.1:'+(await listen(agentServer));
    const app=express();app.use(express.json());
    app.set('json replacer',(_k,v)=>typeof v==='bigint'?v.toString():v);
    app.use('/api/agent',require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    app.use(require('../../api/src/common/error-handler').errorHandler);
    apiServer=http.createServer(app);
    const base='http://127.0.0.1:'+(await listen(apiServer));
    process.env.API_INTERNAL_BASE_URL=base;
    const call=async(method,url,body,actor='ADMIN')=>{
        const res=await fetch(base+url,{method,headers:{'content-type':'application/json',
            ...(actor!=='NONE'?{authorization:'Bearer '+(actor==='ADMIN'?adminJwt:staffJwt)}:{})},
            ...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});
        const payload=await res.json().catch(()=>({}));
        evidence.events.push({at:new Date().toISOString(),method,url,status:res.status,actor});
        return {status:res.status,data:payload?.data??null,error:payload?.error??null};
    };
    const ok=(response,status=200)=>{assert.equal(response.status,status,JSON.stringify(response.error));return response.data;};
    const ing=ok(await call('POST','/api/ingredients',{
        sku:runId,name:runId,baseUnit:'g',costPerBaseUnit:1,minThreshold:100,
        expiryClassification:'PERISHABLE'}),201);
    ok(await call('POST',`/api/ingredients/${ing.id}/import`,{
        requestId:randomUUID(),quantity:20,unit:'g',unitCost:1,
        batchCode:runId+'-lot',expirationDate:'2099-01-01'}));
    const select=()=>db.ingredient.findUniqueOrThrow({where:{id:ing.id},select:{
        quantity:true,reserved:true,rowVersion:true,movementCursor:true}});
    const before=await select();
    let scan;
    for(let n=0;n<20;n++){
        scan=await call('POST','/api/agent/scan-inventory',{
            scope:'INGREDIENT',ingredientIds:[ing.id],triggerType:'ACT_READONLY_ACCEPTANCE'});
        if(!scan.data?.activeScanSessionId)break;
        await new Promise(resolve=>setTimeout(resolve,200));
    }
    const value=ok(scan);
    assert.equal(value.graph?.source,'LANGGRAPH_STATEGRAPH');
    assert.equal(value.graph?.checkpointDurable,true);
    assert.equal(value.sessionStatus,'GRAPH_READONLY_VERIFIED');
    const graphId=value.graph.id;
    const readCount=value.graph.trace.filter(e=>e.node==='tool_registry'&&e.status==='BACKEND_READ_VALIDATED').length;
    assert.equal(readCount,2);
    const after=await select();assert.deepEqual(after,before);
    const log=await db.agentLog.findFirstOrThrow({where:{reference_id:graphId},orderBy:{triggered_at:'desc'}});
    const checkpoint=await db.systemSetting.findUniqueOrThrow({where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
    const run=JSON.parse(checkpoint.value).state.graphRuns[graphId];
    assert.equal(run.status,'SUCCEEDED');
    assert.equal(run.actorId,admin.id);
    assert.deepEqual(run.trace,value.graph.trace);
    assert.equal(run.trace.filter(e=>e.node==='tool_registry'&&e.status==='BACKEND_READ_VALIDATED').length,2);
    const logOutput=JSON.parse(log.output);
    assert.equal(logOutput.graphId,graphId);
    assert.deepEqual(logOutput.trace,run.trace);
    assert.equal(logOutput.registeredBackendReads,2);
    const auditCountBefore=await db.agentLog.count({where:{reference_type:'AgentGraphReadOnly'}});
    const denied=await call('POST','/api/agent/scan-inventory',{
        scope:'INGREDIENT',ingredientIds:[ing.id],triggerType:'ACT_UNAUTHORIZED'},'NONE');
    assert.equal(denied.status,401);
    const staffDenied=await call('POST','/api/agent/scan-inventory',{
        scope:'INGREDIENT',ingredientIds:[ing.id],triggerType:'ACT_UNAUTHORIZED'},'STAFF');
    assert.equal(staffDenied.status,403);
    assert.equal(await db.agentLog.count({where:{reference_type:'AgentGraphReadOnly'}}),auditCountBefore);
    const metadata={graphId,executionId:run.executionId,
        trace:value.graph.trace,registeredBackendReads:readCount,
        checkpointDurable:true,agentLogId:log.id,dbBefore:{quantity:String(before.quantity),reserved:String(before.reserved),rowVersion:before.rowVersion,
            movementCursor:String(before.movementCursor)},dbAfter:{quantity:String(after.quantity),reserved:String(after.reserved),rowVersion:after.rowVersion,
            movementCursor:String(after.movementCursor)}};
    for(const id of ['ACT-01','ACT-10'])evidence.cases.push({id,verdict:'E2E_PASS_READ_ONLY',proof:metadata});
    evidence.cases.push({id:'ACT-02',verdict:'PARTIAL_ORDERED_READS',proof:metadata,
        limitation:'Two reads are ordered, but no explicit dependency input/edge was checked within Graph.'});
    evidence.cases.push({id:'ACT-08',verdict:'E2E_PASS_DENIAL',httpAnonymous:denied.status,httpStaff:staffDenied.status,
        noUnauthorizedToolDispatch:true});
    evidence.result='PASS';
}
setup().catch(error=>{evidence.result='FAIL';evidence.error=String(error.stack||error).slice(0,2200);process.exitCode=1;
    console.error(evidence.error);}).finally(async()=>{
    try{await close(apiServer);await close(agentServer);await db?.$disconnect();}
    finally{if(ownedProxy()){docker(['stop','--time','2',proxyName]);evidence.proxyStopped=true;}
        else if(proxyOwned)evidence.limitations.push('Proxy ownership changed; did not stop');
        evidence.completedAt=new Date().toISOString();save();
        console.log(JSON.stringify({runId,result:evidence.result,caseVerdicts:evidence.cases.map(c=>[c.id,c.verdict]),path}));}
});
