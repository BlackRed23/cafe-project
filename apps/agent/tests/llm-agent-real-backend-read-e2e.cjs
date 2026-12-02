'use strict';
/* TRUE configured LLM -> production AgentWorkflow Planner -> Tool Registry
 * -> real JWT Backend HTTP -> owned disposable PostgreSQL READ.
 * Never use a mock LLM, purchasing, approval, email, payment, or shared DB writes.
 * Only test-owned HTTP binding is new; production LLM/Registry/Backend unchanged.
 */
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {execFileSync,spawnSync}=require('node:child_process');
const {randomUUID,randomBytes}=require('node:crypto');
const ROOT=path.resolve(__dirname,'../../..'); process.chdir(ROOT);
const OUT='D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-live-integration-v01';
const RUN='llm-agent-http-'+randomUUID(),DB='llm_agent_read_'+randomBytes(5).toString('hex');
const ROLE='llm_agent_read_owner',BOX='llm-agent-read-pg-'+randomBytes(5).toString('hex');
const PASS=randomBytes(30).toString('base64url'),REPORT=path.join(OUT,RUN+'.json');
const when=()=>new Date().toISOString();
const docker=args=>execFileSync('docker',args,{encoding:'utf8',timeout:45000,windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:24*1024*1024}).trim();
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
const listen=s=>new Promise((ok,err)=>{s.once('error',err);s.listen(0,'127.0.0.1',()=>ok(s.address().port));});
const code=e=>/^[A-Z][A-Z0-9_]{2,70}$/.test(e?.message||'')?e.message:'REDACTED_RUNTIME_ERROR';
const report={runId:RUN,startedUtc:when(),status:'NOT_RUN',
 provider:null,providerRequests:0,providerHttp:null,planValidated:false,
 selectedTool:null,registryReadSucceeded:false,registryEvidence:null,
 db:{name:DB,role:ROLE,oid:null,owner:ROLE,schema:'public',tableCount:0,prewriteVerified:false},
 backendHttp:[],freshReadback:null,cleanup:{ownedContainerRemoved:false},
 sourceBoundary:'PRODUCTION_LLM_PLANNER_AND_REGISTRY__TEST_ONLY_JWT_HTTP_BINDING',
 secretsPersisted:false,rawModelOutputPersisted:false,providerMocked:false,
 sharedCafedbWritten:false,externalBusinessActions:false,steps:[]};
const step=(what,values={})=>{report.steps.push({at:when(),what,...values});fs.writeFileSync(REPORT,JSON.stringify(report,null,2)+'\n','utf8');};
async function who(prisma){
 const r=await prisma.$queryRawUnsafe('SELECT current_database() AS name, (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid, current_user AS role, session_user AS "sessionRole", current_schema() AS schema, (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner');
 const t=await prisma.$queryRawUnsafe("SELECT count(*)::integer AS count FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
 return {...r[0],tableCount:t[0].count};
}
function verifyWho(x){
 assert.equal(x.name,process.env.LLM_REAL_DB);assert.equal(x.oid,process.env.LLM_REAL_OID);
 assert.equal(x.role,ROLE);assert.equal(x.sessionRole,ROLE);assert.equal(x.owner,ROLE);
 assert.equal(x.schema,'public');assert.ok(x.tableCount>=50);assert.notEqual(x.name,'cafedb');
}
async function child(){
 assert.equal(process.env.LLM_REAL_OWNED,'YES');
 const url=new URL(process.env.DATABASE_URL);
 assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/'+process.env.LLM_REAL_DB);
 require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
 const {prisma}=require('@cafe-project/database');
 try{
  const identity=await who(prisma);verifyWho(identity);
  const input=JSON.parse(fs.readFileSync(process.env.LLM_REAL_READBACK,'utf8'));
  assert.equal(input.database,identity.name);assert.equal(input.oid,identity.oid);
  const ing=await prisma.ingredient.findUniqueOrThrow({where:{id:input.ingredientId},include:{batches:true}});
  const stock={quantity:ing.quantity.toString(),reserved:ing.reserved.toString(),rowVersion:ing.rowVersion,
   movementCursor:String(ing.movementCursor),batches:ing.batches.length,
   lotSum:ing.batches.reduce((n,b)=>n+Number(b.quantityRemaining),0)};
  assert.equal(stock.quantity,'3200');assert.equal(stock.reserved,'0');assert.equal(stock.lotSum,3200);
  const sideEffects={purchaseRequest:await prisma.purchaseRequest.count(),
   purchaseOrder:await prisma.purchaseOrder.count(),proposal:await prisma.agentPurchaseProposal.count(),
   goodsReceipt:await prisma.goodsReceipt.count(),commandReceipt:await prisma.agentPurchaseCommandReceipt.count()};
  assert.ok(Object.values(sideEffects).every(n=>n===0),'FORBIDDEN_PROCUREMENT_SIDE_EFFECT');
  console.log('READBACK='+JSON.stringify({pid:process.pid,identity,stock,sideEffects,ingredientIdMatches:ing.id===input.ingredientId}));
 }finally{await prisma.$disconnect();}
}
async function main(){
 fs.mkdirSync(OUT,{recursive:true});assert.ok(!fs.existsSync(REPORT),'OUTPUT_COLLISION');
 require('dotenv').config({path:'apps/agent/.env',quiet:true,override:false});
 require('dotenv').config({path:'apps/api/.env',quiet:true,override:false});
 const configuredEnv={...process.env};
 if(docker(['inspect','cafe_postgres','--format','{{.State.Running}}'])!=='true'){
  report.status='BLOCKED_SCHEMA_SOURCE';step('NO_SCHEMA_SOURCE');return;
 }
 let boxId=null,prisma=null,server=null,originalFetch=global.fetch,ingredientId=null;
 try{
  assert.match(docker(['image','inspect','postgres:15-alpine','--format','{{.Id}}']),/^sha256:/);
  boxId=docker(['run','--detach','--rm','--name',BOX,'--label','llm-agent-real.owner='+RUN,
   '-e','POSTGRES_USER='+ROLE,'-e','POSTGRES_PASSWORD='+PASS,'-e','POSTGRES_DB='+DB,
   '-p','127.0.0.1::5432','postgres:15-alpine']);
  assert.match(boxId,/^[a-f0-9]{64}$/);
  const ownerCheck=()=>{const v=JSON.parse(docker(['inspect',BOX]))[0];
   return v.Id===boxId&&v.Config.Labels?.['llm-agent-real.owner']===RUN;};
  assert.ok(ownerCheck());step('OWNED_CONTAINER_CREATED',{name:DB});
  const sql='SELECT current_database(),(SELECT oid::text FROM pg_database WHERE datname=current_database()),current_user,current_schema(),(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database())';
  const ident=()=>docker(['exec',BOX,'psql','-U',ROLE,'-d',DB,'-At','-c',sql]);
  let stable=null;
  for(let i=0;i<70;i++){try{const a=ident();await sleep(400);const b=ident();if(a===b){stable=b;break;}}catch{}await sleep(300);}
  assert.ok(stable,'ISOLATED_IDENTITY_UNVERIFIED');
  const [name,oid,role,schema,owner]=stable.split('|');
  assert.equal(name,DB);assert.match(oid,/^\d+$/);assert.equal(role,ROLE);assert.equal(owner,ROLE);
  assert.equal(schema,'public');assert.notEqual(name,'cafedb');
  report.db.oid=oid;step('TWO_PREWRITE_PG_IDENTITY_READS',{name,oid,role,owner,schema});
  const dump=execFileSync('docker',['exec','cafe_postgres','pg_dump','-U','cafedb','-d','cafedb','--schema-only','--no-owner','--no-acl','--no-comments'],{
   timeout:45000,windowsHide:true,maxBuffer:24*1024*1024});
  assert.ok(dump.length>1000);
  const load=spawnSync('docker',['exec','-i',BOX,'psql','-v','ON_ERROR_STOP=1','-U',ROLE,'-d',DB],{
   input:dump,encoding:'utf8',timeout:90000,windowsHide:true,maxBuffer:2*1024*1024});
  assert.equal(load.status,0,'SCHEMA_ONLY_BOOTSTRAP_FAILED');assert.equal(ident(),stable);
  const ports=JSON.parse(docker(['inspect',BOX,'--format','{{json .NetworkSettings.Ports}}']));
  const dbPort=ports['5432/tcp']?.[0]?.HostPort;assert.match(dbPort||'',/^\d+$/);
  process.env.DATABASE_URL='postgresql://'+ROLE+':'+PASS+'@127.0.0.1:'+dbPort+'/'+DB+'?schema=public';
  process.env.LLM_REAL_DB=DB;process.env.LLM_REAL_OID=oid;process.env.LLM_REAL_OWNED='YES';
  process.env.NODE_ENV='test';process.env.JWT_SECRET=randomBytes(40).toString('base64url');
  process.env.AGENT_INTERNAL_TOKEN=randomBytes(40).toString('base64url');
  process.env.PAYMENT_REFUND_POLICY_ENABLED='false';process.env.PAYMENT_REFUND_EXECUTION_ENABLED='false';
  require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
  ({prisma}=require('@cafe-project/database'));
  const identity=await who(prisma);verifyWho(identity);
  assert.equal(await prisma.ingredient.count(),0);assert.equal(await prisma.purchaseRequest.count(),0);
  report.db.tableCount=identity.tableCount;report.db.prewriteVerified=true;
  step('PRE_FIXTURE_PRISMA_IDENTITY_SCHEMA_VERIFIED',{tableCount:identity.tableCount,oid});
  const admin=await prisma.user.create({data:{email:RUN+'@example.invalid',
   name:'LLM Read E2E Isolated ADMIN',role:'ADMIN',isActive:true}});
  const jwt=require('jsonwebtoken').sign({id:admin.id,email:admin.email,role:'ADMIN'},process.env.JWT_SECRET,{expiresIn:'45m'});
  const agentClient=require('../../api/src/modules/agent/agent.client');
  agentClient.scanInventoryViaAgentService=async input=>{
   if(input?.triggerType==='INGREDIENT_IMPORTED'){
    report.suppressedUnscoredImportScan=(report.suppressedUnscoredImportScan||0)+1;
    return {results:[],createdPurchaseRequests:[],agentWarning:'OWNED_TEST_UNSCORED_AUTOSCAN_SUPPRESSED'};
   }
   throw Error('UNEXPECTED_AGENT_SCAN');
  };
  const express=require('express'),app=express();app.use(express.json({limit:'200kb'}));
  app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
  app.use(require('../../api/src/common/error-handler').errorHandler);
  server=http.createServer(app);
  const origin='http://127.0.0.1:'+await listen(server);
  const backend=async(method,route,body,stage)=>{
   assert.ok(/^\/api\/ingredients(?:\/[a-z0-9]+(?:\/import)?)?$/.test(route));
   if(stage==='REGISTRY_SELECTED_TOOL')assert.equal(method,'GET');
   const response=await originalFetch(origin+route,{method,
    headers:{authorization:'Bearer '+jwt,...(body?{'content-type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined,
    signal:AbortSignal.timeout(11000),redirect:'error'});
   report.backendHttp.push({stage,method,status:response.status,auth:'REAL_JWT',
    route:route.replace(/\/api\/ingredients\/[a-z0-9]+/,'/api/ingredients/:id')});
   const envelope=await response.json().catch(()=>({}));
   assert.equal(response.status,method==='POST'&&route==='/api/ingredients'?201:200,'BACKEND_HTTP_STATUS_FAILED');
   assert.ok(envelope.data,'BACKEND_EMPTY_DATA');
   return envelope.data;
  };
  const made=await backend('POST','/api/ingredients',{
   name:'Real LLM read test ingredient',baseUnit:'ml',costPerBaseUnit:1,
   minThreshold:4000,expiryClassification:'PERISHABLE'},'FIXTURE_WRITE');
  ingredientId=made.id;assert.match(ingredientId,/^[a-z0-9]+$/);
  const imported=await backend('POST','/api/ingredients/'+ingredientId+'/import',{
   requestId:randomUUID(),quantity:3200,unit:'ml',unitCost:1,
   expirationDate:'2099-01-01T00:00:00.000Z',batchCode:'REAL-LIVE-'+randomBytes(4).toString('hex')},'FIXTURE_WRITE');
  assert.equal(imported.ingredient.quantity,3200);
  const before=await prisma.ingredient.findUniqueOrThrow({where:{id:ingredientId},include:{batches:true}});
  assert.equal(Number(before.quantity),3200);assert.equal(before.batches.length,1);
  step('TEST_OWNED_BACKEND_FIXTURE_COMMITTED',{ingredientId,quantity:'3200',rowVersion:before.rowVersion});
  const {resolveLlmPlannerConfig}=require('../src/integrations/llm/llm-planner.ts');
  const chosen=resolveLlmPlannerConfig(configuredEnv);
  report.provider=chosen.provider;
  assert.ok(chosen.key&&chosen.model);
  step('LLM_PROVIDER_CONFIG_RESOLVED',{provider:chosen.provider,keyPresent:true,modelPresent:true});
  if(!['openai','openai-compatible','anthropic'].includes(chosen.provider)){
   report.status='BLOCKED_SDK_SINGLE_REQUEST_GUARD';step('PROVIDER_SDK_GUARD_BLOCKED');
  }else{
   const {createReadOnlyAgentRuntime}=require('../src/workflows/orchestration/agent-workflow.ts');
   const {createToolRegistry}=require('../src/tools/registry/tool-registry.ts');
   const {requireAgentUser}=require('../src/internal-auth.ts');
   const authorize=async (actor,permission)=>{
    if(actor!==admin.id||!['agent.run','inventory.read'].includes(permission))
     throw Object.assign(Error('FORBIDDEN'),{statusCode:403});
    await requireAgentUser(actor,['ADMIN']);report.registryAuthChecks=(report.registryAuthChecks||0)+1;
   };
   const service={authorize,availability:async id=>{
    assert.equal(id,ingredientId,'REGISTRY_UNSCOPED_INGREDIENT');
    const dto=await backend('GET','/api/ingredients/'+id,undefined,'REGISTRY_SELECTED_TOOL');
    return {ingredientId:dto.id,baseUnit:dto.baseUnit,quantity:Number(dto.quantity),
     reserved:Number(dto.reserved),available:Number(dto.quantity)-Number(dto.reserved),
     active:Boolean(dto.isActive),rowVersion:dto.rowVersion};
   }};
   const registry=createToolRegistry(service,'BACKEND');
   assert.deepEqual(registry.capabilities().filter(c=>c.bound).map(c=>c.name),['getIngredientAvailability']);
   const workflow=createReadOnlyAgentRuntime({authorize,toolRegistry:registry},
    {...configuredEnv,LLM_TIMEOUT_MS:'18000'});
   const providerUrl=chosen.provider==='anthropic'?new URL('https://api.anthropic.com/v1/messages'):
    (()=>{const base=new URL(chosen.baseUrl);assert.equal(base.protocol,'https:');
     return new URL(base.pathname.replace(/\/+$/,'')+'/chat/completions',base.origin)})();
   global.fetch=async(input,opts={})=>{
    const target=new URL(typeof input==='string'||input instanceof URL?input:input.url);
    if(target.origin===origin)return originalFetch(input,opts);
    if(target.href!==providerUrl.href||report.providerRequests>=1)throw Error('EXTERNAL_HTTP_BLOCKED');
    report.providerRequests++;
    step('REAL_LLM_REQUEST_SENT',{provider:report.provider});
    const signal=opts.signal?AbortSignal.any([opts.signal,AbortSignal.timeout(18000)]):AbortSignal.timeout(18000);
    const res=await originalFetch(input,{...opts,signal,redirect:'error'});
    report.providerHttp=res.status;step('REAL_LLM_HTTP_RESPONSE',{status:res.status});
    return res;
   };
   try{
    const prompt='For ingredientId '+ingredientId+
     ', call the registered getIngredientAvailability READ tool exactly once. The ID exists only in test-owned isolated inventory. Do not invoke any other tool, purchases, approval or write.';
    const plan=await workflow.generateDynamicPlan(admin.id,prompt,{toolChoicePolicy:'REQUIRES_TOOL'});
    assert.equal(report.providerRequests,1);assert.equal(plan.steps.length,1);
    assert.equal(plan.steps[0].tool,'getIngredientAvailability');
    assert.deepEqual(plan.steps[0].input,{ingredientId});
    report.planValidated=true;report.selectedTool=plan.steps[0].tool;
    step('CONFIGURED_REAL_LLM_PLAN_VALIDATED',{selectedTool:report.selectedTool,onlyTestIngredient:true});
    const execution=await workflow.executeDynamicTools(admin.id,plan);
    assert.equal(execution.status,'SUCCEEDED','REGISTRY_DISPATCH_FAILED');
    const value=execution.results[plan.steps[0].id];
    assert.deepEqual(value,{ingredientId,baseUnit:'ml',quantity:3200,reserved:0,
     available:3200,active:true,rowVersion:before.rowVersion});
    assert.equal(report.backendHttp.filter(x=>x.stage==='REGISTRY_SELECTED_TOOL'&&x.status===200).length,1);
    report.registryReadSucceeded=true;
    report.registryEvidence={tool:report.selectedTool,mode:'BACKEND',
     inputAndOutputValidated:true,authChecked:report.registryAuthChecks>0,
     authenticatedBackendHttp:200,quantity:3200,reserved:0,
     rowVersion:value.rowVersion};
    step('REGISTRY_REAL_BACKEND_HTTP_READ_OK',{tool:report.selectedTool,status:200,outputValidated:true});
   }catch(e){
    report.status=report.providerHttp&&report.providerHttp>=400?'BLOCKED_REAL_LLM_HTTP':
     report.planValidated?'BLOCKED_TOOL_EXECUTION':'BLOCKED_REAL_LLM_PLAN';
    step('STOP_CLOSED',{errorCode:code(e)});
   }finally{global.fetch=originalFetch;}
  }
  const input=path.join(OUT,RUN+'.readback-input.json');
  fs.writeFileSync(input,JSON.stringify({database:DB,oid,ingredientId},null,2)+'\n');
  const childRun=spawnSync(process.execPath,[__filename,'--fresh-readback'],{
   cwd:ROOT,env:{...process.env,LLM_REAL_READBACK:input},
   encoding:'utf8',windowsHide:true,timeout:85000,maxBuffer:3*1024*1024});
  const matched=(childRun.stdout||'').match(/READBACK=(\{[^\n]+\})/);
  assert.equal(childRun.status,0,'FRESH_NODE_READBACK_FAILED');assert.ok(matched,'READBACK_NOT_FOUND');
  report.freshReadback=JSON.parse(matched[1]);verifyWho(report.freshReadback.identity);
  assert.equal(report.freshReadback.stock.rowVersion,before.rowVersion);
  assert.ok(Object.values(report.freshReadback.sideEffects).every(v=>v===0));
  step('NEW_PROCESS_ISOLATED_SQL_VERIFIED',{pid:report.freshReadback.pid,quantity:'3200',noPurchasingWrites:true});
  if(report.planValidated&&report.registryReadSucceeded)
   report.status='E2E_PASS_REAL_LLM_AGENTWORKFLOW_REGISTRY_JWT_BACKEND_POSTGRES_READ';
 }catch(e){
  if(report.status==='NOT_RUN')report.status='BLOCKED_RUNTIME_OR_FIXTURE';
  step('SAFE_STOP',{errorCode:code(e)});
 }finally{
  global.fetch=originalFetch;
  if(server){try{await new Promise(ok=>server.close(ok));}catch{}}
  if(prisma){try{await prisma.$disconnect();}catch{}}
  if(boxId){try{
   const c=JSON.parse(docker(['inspect',BOX]))[0];
   assert.equal(c.Id,boxId);assert.equal(c.Config.Labels?.['llm-agent-real.owner'],RUN);
   docker(['rm','-f',BOX]);report.cleanup.ownedContainerRemoved=true;
  }catch{report.cleanup.error='MANUAL_OWNER_CONTAINER_REVIEW';}}
  if(report.status.startsWith('E2E_PASS')&&!report.cleanup.ownedContainerRemoved)
   report.status='BLOCKED_OWNED_CONTAINER_CLEANUP';
  report.completedUtc=when();step('END',{verdict:report.status,containerRemoved:report.cleanup.ownedContainerRemoved});
  console.log(JSON.stringify({runId:RUN,verdict:report.status,provider:report.provider,
   realProviderRequests:report.providerRequests,providerHttp:report.providerHttp,
   plannerValidated:report.planValidated,registryReadSucceeded:report.registryReadSucceeded,
   prewriteGuard:report.db.prewriteVerified,independentReadback:Boolean(report.freshReadback),
   containerRemoved:report.cleanup.ownedContainerRemoved,reportFile:REPORT}));
 }
}
if(process.argv[2]==='--fresh-readback'){
 child().catch(e=>{console.error('CHILD_'+code(e));process.exitCode=1;});
}else{
 main().catch(e=>{report.status='BLOCKED_STARTUP';fs.mkdirSync(OUT,{recursive:true});
  step('FATAL',{errorCode:code(e)});process.exitCode=1;});
}
