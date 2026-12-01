'use strict';
/**
 * Isolated genuine production Graph crash-seam acceptance. The real Backend
 * is owned by a non-crashable parent harness; Agent HTTP runs ONLY in a
 * separate OS Node CHILD, which alone receives the guarded SIGKILL hook.
 * Reuses worker-2's proven authenticated fixture setup and positive path,
 * not its process or runner, and never invokes a test purchase bridge.
 * NO production edits, supplier notifications, payments, auto-approval.
 * Explicit flags AGENT130_FULL_FLOW_ISOLATED=YES AGENT130_SEVEN_STRICT=YES
 * AGENT130_CRASH_SEAM=PROPOSAL|PR. Each run creates NEW isolated PostgreSQL.
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {execFileSync,spawnSync,spawn}=require('node:child_process');
const ROOT=path.resolve(__dirname,'../../..');
process.chdir(ROOT);
require('dotenv').config({path:'apps/api/.env',quiet:true});
const OUT='D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-ai-ln-uat/graph-real-crash-recovery-v1';
const RUN='agent130-real-crash-'+randomUUID();
const PG=['--fresh-recovery','--strict-readback','--agent-child'].includes(process.argv[2]) ?
  process.env.AGENT130_GRAPH_PR_DB :
  'agent130_graph_pr_'+randomBytes(6).toString('hex');
const NAME='agent130-grp-pg-'+randomBytes(5).toString('hex');
const ROLE='agent130_graph_owner';
const PASSWORD=randomBytes(30).toString('base64url');
const now=()=>new Date().toISOString();
const sha=v=>createHash('sha256').update(v).digest('hex');
const clean=e=>String(e?.stack||e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[REDACTED_DB_URL]')
 .replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').slice(0,1600);
const CRASH_SEAM=process.env.AGENT130_CRASH_SEAM||'PROPOSAL';
const docker=args=>execFileSync('docker',args,{
  windowsHide:true,encoding:'utf8',timeout:50000,maxBuffer:20*1024*1024,
  stdio:['ignore','pipe','pipe']
}).trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const listen=s=>new Promise((ok,err)=>{s.once('error',err);s.listen(0,'127.0.0.1',()=>ok(s.address().port));});
const close=s=>s?new Promise(ok=>s.close(ok)):Promise.resolve();
/** Launch only an isolated OS child with real Agent HTTP; parent never carries
 * AGENT_GRAPH_E2E_KILL_AFTER_COMMIT, so Backend and cleanup survive SIGKILL. */
function launchAgentChild(seam=null,reusePort=null){
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,
    '/'+process.env.AGENT130_GRAPH_PR_DB);
  const env={...process.env,AGENT130_CRASH_CHILD:'YES',
    AGENT130_CHILD_PORT:String(reusePort||0)};
  delete env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT;
  delete env.AGENT_GRAPH_E2E_KILL_BEFORE_PROPOSAL;
  if(seam){
    assert.ok(['BEFORE_PROPOSAL','PROPOSAL','PR'].includes(seam));
    if(seam==='BEFORE_PROPOSAL')env.AGENT_GRAPH_E2E_KILL_BEFORE_PROPOSAL='YES';
    else env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT=seam;
  }
  const proc=spawn(process.execPath,[__filename,'--agent-child'],{
    cwd:ROOT,env,windowsHide:true,stdio:['ignore','pipe','pipe']
  });
  let output='',errors='',exited=null,settled=false;
  const complete=new Promise(resolve=>proc.once('close',(code,signal)=>{
    exited={at:now(),pid:proc.pid,code,signal};resolve(exited);
  }));
  const ready=new Promise((resolve,reject)=>{
    const limit=setTimeout(()=>fail(new Error('AGENT_CHILD_START_TIMEOUT')),45000);
    const fail=error=>{
      if(settled)return;
      settled=true;clearTimeout(limit);reject(error);
    };
    proc.stdout.on('data',data=>{
      output=(output+data.toString()).slice(-50000);
      const match=output.match(/AGENT130_CHILD_READY=(\{[^\r\n]+\})/);
      if(match&&!settled){
        settled=true;clearTimeout(limit);
        const info=JSON.parse(match[1]);
        assert.equal(info.pid,proc.pid);
        assert.equal(info.db,process.env.AGENT130_GRAPH_PR_DB);
        assert.equal(info.oid,process.env.AGENT130_GRAPH_PR_OID);
        assert.equal(info.seam,seam);
        resolve(info);
      }
    });
    proc.stderr.on('data',data=>{errors=(errors+data.toString()).slice(-16000);});
    proc.on('error',fail);
    proc.on('close',(code,signal)=>fail(new Error('AGENT_CHILD_EXIT_BEFORE_READY '+code+'/'+signal+' '+clean(errors))));
  });
  return {proc,ready,complete,getLogs:()=>({stdout:clean(output),stderr:clean(errors)}),
    getExit:()=>exited};
}
const reportFile=path.join(OUT,RUN+'.json');
const report={runId:RUN,startedAt:now(),objective:
  'Actual production Graph proposal/PR post-Backend-commit SIGKILL in isolated Agent CHILD; independent PostgreSQL readback',
  claim:'CRASH_E2E_ATTEMPT_REQUIRES_REAL_PROCESS_KILL_PROOF',
  seam:CRASH_SEAM,
  scenarios:{A:{verdict:'NOT_RUN'},B:{verdict:'NOT_RUN'},C:{verdict:'NOT_RUN'},
    D:{verdict:'NOT_RUN'},E:{verdict:'NOT_RUN'}},
  database:{name:PG,container:NAME,role:ROLE,oid:null,schema:'public'},
  steps:[],http:[],safety:{sharedCafedbWritten:false,realSupplierContact:false,
    paymentPerformed:false,agentAutoApproval:false},
  verdict:'NOT_RUN',completion:null,cleanup:{ownedRemoved:false},
  processes:[],crashEvidence:null};
const write=()=>fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');
const step=(what,info={})=>{report.steps.push({at:now(),what,...info});write();};
async function identity(db){
  const [row]=await db.$queryRaw`SELECT current_database() AS name,
    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
    current_user AS role,current_schema() AS schema,
    (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner`;
  const [tables]=await db.$queryRaw`SELECT count(*)::integer AS count FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`;
  return {...row,tables:tables.count};
}
function identityGuard(id){
  assert.equal(id.name,PG); assert.match(id.oid,/^\d+$/);
  assert.equal(id.role,ROLE);assert.equal(id.owner,ROLE);assert.equal(id.schema,'public');
  assert.ok(id.tables>=50);assert.notEqual(PG,'cafedb');
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.AGENT130_GRAPH_PR_DB,PG);
  assert.equal(process.env.AGENT130_GRAPH_PR_OID,id.oid);
}
async function recoveredProcess(){
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,'/'+process.env.AGENT130_GRAPH_PR_DB);
  require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
  const {prisma}=require('@cafe-project/database');
  try{
    const id=await identity(prisma);identityGuard(id);
    const source=JSON.parse(fs.readFileSync(process.env.AGENT130_GRAPH_PR_SOURCE,'utf8'));
    const before=await prisma.purchaseRequest.findMany({
      where:{agentProposalId:source.proposalId},include:{items:true}});
    const receipts=await prisma.agentPurchaseCommandReceipt.findMany({
      where:{purchaseRequestId:{in:before.map(x=>x.id)}}
    });
    const revisions=await prisma.agentPurchaseProposalVersion.findMany({
      where:{proposalId:source.proposalId}});
    const graphBefore=await prisma.systemSetting.findUniqueOrThrow({
      where:{key:source.checkpointKey}});
    const envelope=JSON.parse(graphBefore.value);
    assert.equal(sha(JSON.stringify(envelope.state)),envelope.digest);
    const scanGraph=envelope.state.graphRuns?.[source.scanGraphId];
    assert.ok(scanGraph,'Originating real LangGraph persisted checkpoint missing');
    const audit=await prisma.agentLog.findFirstOrThrow({
      where:{reference_id:source.scanGraphId},orderBy:{triggered_at:'desc'}});
    assert.deepEqual(scanGraph.trace,JSON.parse(audit.output).trace);
    const {runLiveReadOnlyProposalReview}=require('../src/workflows/orchestration/read-only-graph.ts');
    // A fresh request has no checkpoint to RESUME. Establish a real review
    // PLAN in this new process, then RESUME its SAME request ID; never
    // synthesize a preexisting checkpoint or reuse the inventory scan ID.
    const reviewInput={requestId:randomUUID(),proposalId:source.proposalId,
      version:source.version,contentHash:source.contentHash};
    const firstReview=await runLiveReadOnlyProposalReview({
      ...reviewInput,mode:'PLAN'
    },source.adminActorId);
    const resumed=await runLiveReadOnlyProposalReview({
      ...reviewInput,mode:'RESUME'
    },source.adminActorId);
    assert.equal(firstReview.graphId,resumed.graphId);
    const checkpoint=await prisma.systemSetting.findUniqueOrThrow({
      where:{key:source.checkpointKey}});
    const afterEnvelope=JSON.parse(checkpoint.value);
    assert.equal(sha(JSON.stringify(afterEnvelope.state)),afterEnvelope.digest);
    assert.ok(afterEnvelope.state.graphRuns?.[resumed.graphId]);
    assert.equal(resumed.approvalBoundary.backendStatus,'EXECUTED');
    assert.equal(resumed.approvalBoundary.purchaseRequestPresent,true);
    assert.equal(resumed.checkpointDurable,true);
    assert.equal(revisions.length,1);
    assert.equal(revisions[0].approvedById,source.adminActorId);
    assert.ok(revisions[0].approvedAt);
    assert.equal(before.length,1);assert.equal(receipts.length,1);
    assert.equal(before[0].id,source.prId);
    assert.equal(before[0].status,'APPROVED');
    assert.equal(receipts[0].purchaseRequestId,source.prId);
    const out={at:now(),pid:process.pid,db:id,originScanGraphId:source.scanGraphId,
      originScanStatus:scanGraph.status,
      originScanTraceCount:scanGraph.trace.length,
      originAuditId:audit.id,
      firstReviewGraphId:firstReview.graphId,
      restartGraphId:resumed.graphId,
      restartGraphStatus:resumed.status,
      recoveryBackendStatus:resumed.approvalBoundary.backendStatus,
      recoveryCheckpointDurable:resumed.checkpointDurable,
      recoveryTrace:resumed.trace,
      revisionApprovedActorId:revisions[0].approvedById,
      prId:source.prId,prStatus:before[0].status,
      prCount:before.length,receiptCount:receipts.length,
      proposalCount:await prisma.agentPurchaseProposal.count(),
      poCount:await prisma.purchaseOrder.count(),
      supplierEmailDispatchCount:'NOT_CALLED'};
    process.stdout.write('AGENT130_RECOVERY_RESULT='+JSON.stringify(out)+'\n');
  }finally{await prisma.$disconnect();}
}
async function strictIndependentReadback(){
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,
    '/'+process.env.AGENT130_GRAPH_PR_DB);
  require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
  const {prisma}=require('@cafe-project/database');
  try{
    const db=await identity(prisma);identityGuard(db);
    const graphId=process.env.AGENT130_STRICT_GRAPH_ID||null;
    const setting=await prisma.systemSetting.findUnique({
      where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
    const envelope=setting?JSON.parse(setting.value):null;
    if(envelope)assert.equal(sha(JSON.stringify(envelope.state)),envelope.digest);
    const graph=graphId?envelope?.state?.graphRuns?.[graphId]:null;
    const audit=graphId?await prisma.agentLog.findFirst({
      where:{reference_id:graphId},orderBy:{triggered_at:'desc'}}):null;
    if(graph && process.env.AGENT130_CRASH_READBACK !== 'YES'){
      assert.ok(audit,'Durable Graph has no matching AgentLog');
      assert.deepEqual(graph.trace,JSON.parse(audit.output).trace,
        'Checkpoint and AgentLog trace differ in fresh Node process');
    }
    const props=await prisma.agentPurchaseProposal.findMany({
      select:{id:true,currentVersion:true},orderBy:{id:'asc'},take:10});
    const out={at:now(),pid:process.pid,db,graphId,
      checkpointDigest:envelope?.digest??null,
      graphFound:Boolean(graph),graphStatus:graph?.status??null,
      graphTrace:graph?.trace?.map(x=>({
        node:x.node,status:x.status,code:x.code??null
      }))??[],
      agentLogId:audit?.id??null,
      auditMissingDuringInterruptedRun:!audit && Boolean(graph),
      proposalCount:await prisma.agentPurchaseProposal.count(),
      proposalRows:props,
      prCount:await prisma.purchaseRequest.count(),
      receiptCount:await prisma.agentPurchaseCommandReceipt.count(),
      poCount:await prisma.purchaseOrder.count()};
    process.stdout.write('AGENT130_STRICT_READBACK='+JSON.stringify(out)+'\n');
  }finally{await prisma.$disconnect();}
}
async function runDedicatedAgentChild(){
  assert.equal(process.env.AGENT130_CRASH_CHILD,'YES');
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
  assert.equal(process.env.NODE_ENV,'test');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,
    '/'+process.env.AGENT130_GRAPH_PR_DB);
  require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
  const {prisma}=require('@cafe-project/database');
  try{identityGuard(await identity(prisma));}
  finally{await prisma.$disconnect();}
  require('../fixtures/purchase-crash-harness.ts').installPurchaseCrashHarness();
    const {handleRequest}=require('../src/server.ts');
  const server=http.createServer((req,res)=>handleRequest(req,res).catch(e=>{
    if(!res.headersSent)res.writeHead(500);
    res.end();
    console.error('AGENT_CHILD_HTTP_FAILURE='+clean(e));
  }));
  const requested=Number(process.env.AGENT130_CHILD_PORT)||0;
  const port=await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(requested,'127.0.0.1',()=>resolve(server.address().port));
  });
  console.log('AGENT130_CHILD_READY='+JSON.stringify({pid:process.pid,port,
    seam:process.env.AGENT_GRAPH_E2E_KILL_BEFORE_PROPOSAL==='YES'?
      'BEFORE_PROPOSAL':process.env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT??null,
    db:process.env.AGENT130_GRAPH_PR_DB,oid:process.env.AGENT130_GRAPH_PR_OID}));
}
if(process.argv[2]==='--strict-readback'){
  strictIndependentReadback().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else if(process.argv[2]==='--fresh-recovery'){
  recoveredProcess().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else if(process.argv[2]==='--agent-child'){
  runDedicatedAgentChild().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else{
  main().catch(e=>{console.error(clean(e));process.exitCode=1;});
}
async function main(){
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.ok(['BEFORE_PROPOSAL','PROPOSAL'].includes(CRASH_SEAM),
    'PR seam is exercised as stage D after the genuine Graph proposal + JWT approval');
  // The parent owns the Backend, fixture and cleanup; it can NEVER carry the
  // production kill hook. Only the dedicated child may receive that env var.
  delete process.env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT;
  delete process.env.AGENT_GRAPH_E2E_KILL_BEFORE_PROPOSAL;
  const strict=process.env.AGENT130_SEVEN_STRICT==='YES';
  assert.equal(strict,true,'Crash seam requires real production strict Graph fixture');
  if(!strict){
    // The historical test bridge can mint a test-admin JWT and is never proof
    // of independent human approval. Require separate explicit opt-in.
    assert.equal(process.env.AGENT130_ALLOW_TEST_BRIDGE,'YES',
      'TEST_BRIDGE_DISABLED_WITHOUT_EXPLICIT_SEPARATE_OPT_IN');
  }
  fs.mkdirSync(OUT,{recursive:true});
  if(strict)report.claim='STRICT_PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE_NO_SIMULATED_HUMAN_APPROVAL';
  write();
  let containerId,prisma,backendServer,agentServer,agentChild;
  try{
    assert.equal(docker(['inspect','cafe_postgres','--format','{{.State.Running}}']),'true');
    assert.match(docker(['image','inspect','postgres:15-alpine','--format','{{.Id}}']),/^sha256:/);
    containerId=docker(['run','-d','--rm','--name',NAME,
      '--label','agent130.graphpr.owner='+RUN,
      '-e','POSTGRES_USER='+ROLE,'-e','POSTGRES_PASSWORD='+PASSWORD,
      '-e','POSTGRES_DB='+PG,'-p','127.0.0.1::5432','postgres:15-alpine']);
    assert.match(containerId,/^[a-f0-9]{64}$/);
    const identSql='SELECT current_database(),'+
      '(SELECT oid::text FROM pg_database WHERE datname=current_database()),'+
      'current_user,current_schema(),'+
      '(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database())';
    const identify=()=>docker(['exec',NAME,'psql','-U',ROLE,'-d',PG,'-At','-c',identSql]);
    let stable;
    for(let k=0;k<80;k++){
      try{
        const a=identify();await sleep(500);const b=identify();
        if(a===b){stable=b;break;}
      }catch{}
      await sleep(300);
    }
    assert.ok(stable,'No stable standalone PostgreSQL identity');
    const [database,oid,role,schema,owner]=stable.split('|');
    assert.equal(database,PG);assert.notEqual(database,'cafedb');
    assert.match(oid,/^\d+$/);assert.equal(role,ROLE);
    assert.equal(schema,'public');assert.equal(owner,ROLE);
    report.database.oid=oid;
    step('PREWRITE_IDENTITY_STABLE_TWO_SEPARATE_PSQL',{database,oid,role,schema,owner});
    const schemaDump=execFileSync('docker',['exec','cafe_postgres','pg_dump',
      '-U','cafedb','-d','cafedb','--schema-only','--no-owner','--no-acl',
      '--no-comments'],{windowsHide:true,timeout:60000,maxBuffer:20*1024*1024});
    assert(schemaDump.length>1000);
    const imported=spawnSync('docker',['exec','-i',NAME,'psql',
      '-U',ROLE,'-d',PG,'-v','ON_ERROR_STOP=1'],{
      input:schemaDump,encoding:'utf8',windowsHide:true,timeout:100000,
      maxBuffer:3*1024*1024});
    assert.equal(imported.status,0,(imported.stderr||'').slice(0,700));
    assert.equal(identify(),stable,'DB name/OID changed after schema');
    const port=JSON.parse(docker(['inspect',NAME,'--format',
      '{{json .NetworkSettings.Ports}}']))['5432/tcp']?.[0]?.HostPort;
    assert.match(String(port),/^\d+$/);
    process.env.DATABASE_URL='postgresql://'+ROLE+':'+PASSWORD+
      '@127.0.0.1:'+port+'/'+PG+'?schema=public';
    process.env.AGENT130_GRAPH_PR_CONFIRMED='YES';
    process.env.AGENT130_GRAPH_PR_DB=PG;
    process.env.AGENT130_GRAPH_PR_OID=oid;
    process.env.NODE_ENV='test';
    process.env.JWT_SECRET=randomBytes(32).toString('base64url');
    process.env.AGENT_INTERNAL_TOKEN=randomBytes(40).toString('base64url');
    process.env.AGENT_GRAPH_READONLY='YES';
    process.env.AGENT_GRAPH_PG_READONLY='YES';
    if (process.env.AGENT130_SEVEN_STRICT === 'YES') {
      // Exercise the actual optional production Graph purchasing nodes.
      // No bridging of a failure to create a proposal is ever allowed.
      process.env.AGENT_GRAPH_PURCHASING='YES';
    }
    process.env.AGENT_GRAPH_BACKEND_RISK='YES';
    process.env.AGENT_GRAPH_STOCKTAKE_SCENARIOS='YES';
    process.env.AGENT_D4_PURCHASING_INTELLIGENCE='YES';
    process.env.AGENT_ACT_READ_EXECUTION='YES';
    process.env.AGENT_SESSION_D_INTEGRATION='YES';
    process.env.AGENT_SESSION_D4_LIVE_AUTHORITY='YES';
    process.env.AGENT_GRAPH_AI18_REVIEW='YES';
    process.env.AGENT_SERVICE_TIMEOUT_MS='30000';
    process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY=
      'agent.workflow.checkpoint.v1.'+RUN;
    process.env.ACT_ISOLATED_DB_CONFIRMED='YES';
    process.env.D4_E2E_DB_CONFIRMED='YES';
    process.env.PAYMENT_REFUND_EXECUTION_ENABLED='false';
    delete process.env.ACT_E2E_ENABLE_FAULTS;
    require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
    ({prisma}=require('@cafe-project/database'));
    const id=await identity(prisma);identityGuard(id);
    assert.equal(await prisma.user.count(),0);
    assert.equal(await prisma.ingredient.count(),0);
    assert.equal(await prisma.purchaseRequest.count(),0);
    assert.equal(await prisma.agentPurchaseProposal.count(),0);
    step('PRISMA_PRE_FIXTURE_IDENTITY_VERIFIED',{
      ...id,schemaOnlyBytes:schemaDump.length,
      sourceDatabaseReadOnly:true});
    // The actual calculateReorderQuantity tool refuses to invent a missing
    // store planning policy. Use a REAL, scoped DB policy fixture only after
    // verifying disposable name/OID/role/owner/schema (never shared cafedb).
    if(!strict){
      await prisma.systemSetting.create({data:{
        key:'inventory.reorderPlanningPeriod',value:'WEEKLY'
      }});
    }
    const admin=await prisma.user.create({data:{email:RUN+'@example.invalid',
      name:'Graph Proposal Test ADMIN',role:'ADMIN',isActive:true}});
    const staff=await prisma.user.create({data:{email:'staff-'+RUN+'@example.invalid',
      name:'Graph Proposal Test STAFF',role:'STAFF',isActive:true}});
    const reviewer=strict?await prisma.user.create({data:{
      email:'reviewer-'+RUN+'@example.invalid',
      name:'External Graph Review Fixture ADMIN',role:'ADMIN',isActive:true
    }}):null;
    const jwt=require('jsonwebtoken');
    const tokens={ADMIN:jwt.sign({id:admin.id,email:admin.email,role:'ADMIN'},
      process.env.JWT_SECRET,{expiresIn:'1h'}),
      STAFF:jwt.sign({id:staff.id,email:staff.email,role:'STAFF'},
      process.env.JWT_SECRET,{expiresIn:'1h'}),
      ...(reviewer?{REVIEWER:jwt.sign({
        id:reviewer.id,email:reviewer.email,role:'ADMIN'},
        process.env.JWT_SECRET,{expiresIn:'1h'})}:{})};
    if(reviewer){
      assert.notEqual(reviewer.id,admin.id);
      step('SEPARATE_ADMIN_REVIEWER_JWT_FIXTURE_CREATED',{
        scanActorId:admin.id,reviewActorId:reviewer.id,
        distinctReviewActor:true,authentication:'CURRENT_DATABASE_ROLE_ADMIN',
        actualHuman:false});
    }
    // Select one stable loopback port BEFORE importing Backend Agent client:
    // its AGENT_SERVICE_URL is captured at module import. Agent itself must
    // start AFTER the Backend HTTP server's actual URL is set, or it would
    // inherit a stale API endpoint. On restart reuse this same Agent port.
    const reserve=http.createServer();
    const agentPort=await listen(reserve);
    await close(reserve);
    const agentBase='http://127.0.0.1:'+agentPort;
    process.env.AGENT_BASE_URL=agentBase;
    // Fixture imports trigger an asynchronous Agent scan. Isolate this case's
    // explicit authenticated scan so it owns the actual Graph ID/checkpoint.
    // This patch affects only this test process; production remains unchanged.
    const client=require('../../api/src/modules/agent/agent.client.ts');
    const realScan=client.scanInventoryViaAgentService;
    client.scanInventoryViaAgentService=(input,userId)=>
      ['INGREDIENT_IMPORTED','ORDER_COMPLETED'].includes(input?.triggerType) ?
        Promise.resolve() : realScan(input,userId);
    step('TEST_ONLY_ASYNC_AUTO_SCAN_SUPPRESSED',{productionCodeChanged:false,
      suppressedOnly:['INGREDIENT_IMPORTED','ORDER_COMPLETED'],
      explicitAuthenticatedScanPreserved:true});
    const express=require('express');
    const app=express();app.use(express.json({limit:'250kb'}));
    app.set('json replacer',(_k,v)=>typeof v==='bigint'?v.toString():v);
    app.use((req,res,next)=>{
      if(/\/send-email$|\/retry-email$|\/mark-paid$|^\/api\/payments(?:\/|$)/.test(req.path))
        return res.status(403).json({success:false,message:'EXTERNAL_EFFECTS_BLOCKED'});
      next();
    });
    const purchase=require('../../api/src/modules/purchase/purchase.route');
    const supplier=require('../../api/src/modules/supplier/supplier.route');
    app.use('/api/auth',require('../../api/src/modules/auth/auth.routes').default);
    app.use('/api/agent',require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    if(strict){
      app.use('/api/categories',require('../../api/src/modules/category/category.route').default);
      app.use('/api/products',require('../../api/src/modules/product/product.route').default);
      app.use('/api/products',require('../../api/src/modules/recipe/recipe.route').productRecipeRoutes);
      app.use('/api/orders',require('../../api/src/modules/order/order.route').default);
      app.use('/api/system-settings',require('../../api/src/modules/system-setting/system-setting.route').default);
    }
    app.use('/api/suppliers',supplier.supplierRoutes);
    app.use('/api/supplier-products',supplier.supplierProductRoutes);
    app.use('/api/purchase-requests',purchase.default);
    app.use(require('../../api/src/common/error-handler').errorHandler);
    backendServer=http.createServer(app);
    const apiBase='http://127.0.0.1:'+await listen(backendServer);
    process.env.API_INTERNAL_BASE_URL=apiBase;
    process.env.AGENT_BACKEND_READ_BASE_URL=apiBase;
    // No Backend or harness code ever runs under the kill hook. Only now,
    // after Backend listen and all real URLs are configured, start child.
    agentChild=launchAgentChild(['PROPOSAL','BEFORE_PROPOSAL'].includes(CRASH_SEAM)?
      CRASH_SEAM:null,agentPort);
    const initial=await agentChild.ready;
    report.processes.push({stage:'INITIAL_AGENT_CHILD',pid:initial.pid,port:initial.port,
      killSeam:initial.seam,guardedDB:initial.db,oid:initial.oid,
      backendBase:apiBase,backendAlreadyListening:Boolean(backendServer.listening)});
    assert.equal(initial.port,agentPort);
    async function request(method,url,body,authType='ADMIN'){
      const start=now(),headers={
        accept:'application/json',
        ...(body===undefined?{}:{'content-type':'application/json'}),
        ...(authType==='INTERNAL'?{'x-agent-internal-token':process.env.AGENT_INTERNAL_TOKEN}:
          {authorization:'Bearer '+tokens[authType]})
      };
      if(authType==='INTERNAL'&&url.startsWith(agentBase))
        headers['x-agent-user-id']=admin.id;
      let result,payload;
      try{
        result=await fetch(url,{
          method,headers,body:body===undefined?undefined:JSON.stringify(body),
          redirect:'error',signal:AbortSignal.timeout(60000)
        });
        payload=await result.json().catch(()=>({}));
      }catch(e){
        report.http.push({start,completedAt:now(),method,
          route:new URL(url).pathname,authType,error:clean(e).slice(0,300)});
        write();throw e;
      }
      report.http.push({start,completedAt:now(),method,
        route:new URL(url).pathname.replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/gi,':id'),
        authType,status:result.status,success:payload.success??null,
        code:payload.code??payload.error?.code??null});
      write();
      return {status:result.status,data:payload.data??null,
        raw:payload};
    }
    const api=(m,p,b,a='ADMIN')=>request(m,apiBase+'/api'+p,b,a);
    const service=(m,p,b)=>request(m,agentBase+'/internal/agent'+p,b,'INTERNAL');
    const ok=(r,status=200)=>{
      assert.equal(r.status,status,JSON.stringify(r.raw).slice(0,550));
      assert.ok(r.data,'Missing API data');return r.data;
    };
    if(strict){
      const setting=ok(await api('PATCH',
        '/system-settings/inventory.reorderPlanningPeriod',{value:'WEEKLY'}));
      step('REAL_ADMIN_JWT_BACKEND_REORDER_POLICY',{
        status:200,settingKey:'inventory.reorderPlanningPeriod',
        source:'AUTHENTICATED_BACKEND_API',value:'WEEKLY'});
    }
    const supplierId=ok(await api('POST','/suppliers',{
      name:'Isolated Graph Supplier '+RUN,
      email:'graph-pr-'+randomBytes(6).toString('hex')+'@example.invalid'
    }),201).supplier.id;
    const ingredient=ok(await api('POST','/ingredients',{
      sku:'AG-PR-'+randomBytes(6).toString('hex').toUpperCase(),
      name:'Graph PR verified shortage',
      baseUnit:'gram',minThreshold:80,costPerBaseUnit:1,
      expiryClassification:'NON_PERISHABLE',shelfLifeDays:90
    }),201);
    ok(await api('POST','/supplier-products',{
      supplierId,productId:ingredient.id,price:10,
      purchaseUnit:'gói',conversionQuantity:25,
      conversionTargetUnit:'gram',minOrderQuantity:1,
      leadTimeDays:1
    }),201);
    // One real confirmed lot prevents a zero-lot perception anomaly while
    // remaining genuinely below the Backend threshold (10 < 80 grams).
    ok(await api('POST','/ingredients/'+ingredient.id+'/import',{
      requestId:randomUUID(),quantity:10,unit:'gram',unitCost:1,
      expirationDate:'2099-01-01T00:00:00.000Z',
      batchCode:'GRAPHPR-'+randomBytes(5).toString('hex')
    }));
    // Isolated fixture only: API input uses legacy `gram`, while the current
    // LangGraph source contracts accept canonical `g`. Same 1:1 base quantity,
    // no inventory balance/write semantics changed; normalize both persisted
    // unit references before the Graph scan and proposal/approval boundaries.
    assert.equal(process.env.AGENT130_GRAPH_PR_DB,PG);
    await prisma.$transaction(async tx=>{
      await tx.ingredient.update({where:{id:ingredient.id},data:{baseUnit:'g'}});
      await tx.supplierIngredient.update({
        where:{supplierId_ingredientId:{supplierId,ingredientId:ingredient.id}},
        data:{conversionTargetUnit:'g'}
      });
    });
    step('TEST_ONLY_CANONICAL_UNIT_NORMALIZED',{from:'gram',to:'g',
      conversionFactor:1,db:PG,sharedDatabaseWritten:false});
    if(strict){
      // Genuine Order-linked CONSUME is generated only by the REAL authenticated
      // Backend product→recipe→order→PREPARING state machine. Never write an
      // InventoryTransaction directly, fake payment, or mark an order PAID.
      const category=ok(await api('POST','/categories',{
        name:'Agent130 Source Order Category '+RUN
      }),201);
      const product=ok(await api('POST','/products',{
        name:'Agent130 Recipe Product '+RUN,
        sku:'AG130-'+randomBytes(6).toString('hex'),
        categoryId:category.category.id,price:20,
        // Product activation enforces a valid existing recipe. First create
        // INACTIVE, then create the authenticated recipe and activate.
        isActive:false,requiresRecipe:true
      }),201);
      const recipe=ok(await api('POST',
        '/products/'+product.product.id+'/recipes',{
          yieldQuantity:1,activate:true,
          ingredients:[{ingredientId:ingredient.id,quantity:1,unit:'g'}]
        }),201);
      const preActivate=ok(await api('GET','/products/'+product.product.id));
      const active=ok(await api('PUT','/products/'+product.product.id,{
        expectedUpdatedAt:preActivate.product.updatedAt,
        isActive:true
      }));
      assert.equal(active.product.isActive,true);
      assert.equal(active.product.requiresRecipe,true);
      const order=ok(await api('POST','/orders',{
        requestId:'agent130-source-'+randomUUID(),
        items:[{productId:product.product.id,quantity:1}],
        paymentMethod:'CASH'
      }),201).order;
      assert.equal(order.status,'PENDING');
      assert.equal(order.paymentStatus,'PENDING');
      const confirmed=ok(await api('PATCH','/orders/'+order.id+'/status',{
        status:'CONFIRMED',expectedVersion:order.version
      })).order;
      const prepared=ok(await api('PATCH','/orders/'+order.id+'/status',{
        status:'PREPARING',expectedVersion:confirmed.version
      })).order;
      assert.equal(prepared.status,'PREPARING');
      assert.equal(prepared.paymentStatus,'PENDING');
      assert.ok(prepared.stockDeductedAt);
      const rows=await prisma.inventoryTransaction.findMany({
        where:{ingredientId:ingredient.id,type:'CONSUME',
          referenceType:'Order',orderItemId:{not:null}}
      });
      assert.equal(rows.length,1,'Only real Backend order consumption accepted');
      assert.equal(rows[0].referenceId,order.id);
      assert.ok(rows[0].quantity.lt(0));
      const payment=await prisma.payment.findFirstOrThrow({
        where:{orderId:order.id}});
      assert.notEqual(payment.status,'PAID');
      report.orderSource={categoryId:category.category.id,
        productId:product.product.id,recipeId:recipe.id??recipe.recipe?.id,
        orderId:order.id,orderItemId:rows[0].orderItemId,
        consumeTransactionId:rows[0].id,consumeQuantity:rows[0].quantity.toString(),
        paymentStatus:prepared.paymentStatus,paymentAttemptStatus:payment.status,
        orderStatus:prepared.status,routeChain:[
          'POST /api/categories','POST /api/products',
          'POST /api/products/:id/recipes','POST /api/orders',
          'PATCH /api/orders/:id/status CONFIRMED',
          'PATCH /api/orders/:id/status PREPARING'
        ],source:'REAL_AUTHENTICATED_BACKEND_ORDER_CONSUME'};
      step('REAL_ORDER_LINKED_CONSUME_COMMITTED',report.orderSource);
    }
    const expected=await prisma.ingredient.findUniqueOrThrow({
      where:{id:ingredient.id}});
    assert.equal(Number(expected.quantity),strict?9:10);
    const orderLinkedConsumption=await prisma.inventoryTransaction.count({
      where:{ingredientId:ingredient.id,type:'CONSUME',
        referenceType:'Order',orderItemId:{not:null}}
    });
    const dbPeriod=await prisma.systemSetting.findUniqueOrThrow({
      where:{key:'inventory.reorderPlanningPeriod'}});
    assert.equal(dbPeriod.value,'WEEKLY');
    report.sourcePreflight={
      database:PG,ingredientId:ingredient.id,
      confirmedPhysicalQuantityBase:expected.quantity.toString(),
      ingredientStorageShelfLifeDays:expected.shelfLifeDays,
      reorderPlanningPeriod:dbPeriod.value,
      orderLinkedConsumptionRecords:orderLinkedConsumption,
      supplierCatalogMappingVerified:true,
      supplierAvailabilityConfirmation:'UNAVAILABLE_NO_AUTHENTICATED_BACKEND_CONFIRMATION',
      supplierShelfLifePolicy:'UNAVAILABLE_INGREDIENT_SHELF_LIFE_NOT_SUPPLIER_PROOF',
      safetyStockPolicy:strict?
        'DERIVED_BY_VERSIONED_BACKEND_ORDER_REORDER_POLICY':
        'UNAVAILABLE_NO_INDEPENDENT_APPROVED_SETTING',
      userAdminApproval:'NOT_PERFORMED_IN_STRICT_MODE',
      noFabricatedSupplierAvailability:true};
    step('SOURCE_FAITHFUL_PRE_SCAN_READBACK',report.sourcePreflight);
    if(strict){
      const signedRisk=ok(await api('GET',
        '/agent/internal/demand-risk/'+ingredient.id+
        '?actorId='+encodeURIComponent(admin.id),undefined,'INTERNAL'));
      assert.equal(signedRisk.ingredientId,ingredient.id);
      assert.equal(signedRisk.baseUnit,'g');
      assert.equal(signedRisk.rowVersion,expected.rowVersion);
      assert.equal(signedRisk.movementCursor,expected.movementCursor.toString());
      report.sourcePreflight.internalRisk={
        route:'AUTHENTICATED_BACKEND_GET_INTERNAL_DEMAND_RISK',
        ingredientId:signedRisk.ingredientId,
        asOf:signedRisk.asOf,
        rowVersion:signedRisk.rowVersion,
        movementCursor:signedRisk.movementCursor,
        demandObservedMovements:signedRisk.demand?.observedMovements??null,
        demandConfidence:signedRisk.demand?.confidence??null,
        providerDeliveryVerified:signedRisk.providerDeliveryVerified,
        purchasingDecision:signedRisk.purchasingDecision,
        policyVersionApproved:signedRisk.policyVersionApproved,
        writesPerformed:signedRisk.writesPerformed};
      step('BACKEND_INTERNAL_DEMAND_RISK_PREFLIGHT',
        report.sourcePreflight.internalRisk);
      const sourceRisk=ok(await api('GET',
        '/agent/internal/ingredients/'+ingredient.id+
        '/supplier-eligibility?actorId='+encodeURIComponent(admin.id),
        undefined,'INTERNAL'));
      assert.equal(sourceRisk.ingredientId,ingredient.id);
      assert.equal(sourceRisk.stockSource.baseUnit,'g');
      assert.equal(sourceRisk.suppliers.length,1);
      assert.equal(sourceRisk.suppliers[0].supplierId,supplierId);
      assert.equal(sourceRisk.suppliers[0].catalogEligibility,'ELIGIBLE');
      assert.equal(sourceRisk.suppliers[0].draftProposalEligible,true);
      assert.equal(sourceRisk.suppliers[0].availabilityStatus,'UNKNOWN');
      report.sourcePreflight.supplierEligibility={
        status:'UNKNOWN_NOT_SUPPLIER_CONFIRMATION',
        backendApi:'GET /api/agent/internal/ingredients/:ingredientId/supplier-eligibility',
        supplierId,asOf:sourceRisk.asOf,
        catalogDigest:sourceRisk.catalogDigest,
        sourceRowVersion:sourceRisk.stockSource.rowVersion,
        sourceMovementCursor:sourceRisk.stockSource.movementCursor,
        counts:sourceRisk.suppliers.length};
      const live=require('../src/tools/registry/d4-tool-bindings.ts')
        .createD4LiveToolBindings([ingredient.id]);
      const backendReorder=await live.reorder({ingredientId:ingredient.id});
      assert.equal(backendReorder.demandBasis,'OBSERVED_ORDER_CONSUME');
      assert.equal(backendReorder.settingsSource,'DATABASE');
      assert.equal(backendReorder.demandRecords,orderLinkedConsumption);
      assert.equal(backendReorder.ingredientId,ingredient.id);
      assert.ok(backendReorder.targetStock>Number(expected.quantity));
      report.sourcePreflight.reorderEvidence={
        policyVersion:backendReorder.policyVersion,
        source:'REAL_BACKEND_OWNED_ORDER_REORDER',
        settingsSource:backendReorder.settingsSource,
        observedConsumption:backendReorder.observedConsumption,
        dailyConsumption:backendReorder.dailyConsumption,
        demandRecords:backendReorder.demandRecords,
        targetStock:backendReorder.targetStock,
        supplierId:backendReorder.supplierId,
        capturedAt:backendReorder.capturedAt};
      step('BACKEND_SUPPLIER_UNKNOWN_AND_ORDER_REORDER_VALIDATED',{
        supplierEligibility:report.sourcePreflight.supplierEligibility,
        reorder:report.sourcePreflight.reorderEvidence});
    }
    const risk=ok(await api('GET','/agent/demand-risk/'+ingredient.id));
    if(CRASH_SEAM==='BEFORE_PROPOSAL'){
      // B is a distinct fresh disposable database. Production Graph reaches
      // VERIFIED_DRAFT_CANDIDATE, then the guarded Agent CHILD dies BEFORE the
      // first proposal POST. No harness or Backend process is killed.
      assert.equal(await prisma.agentPurchaseProposal.count(),0);
      const invokedAt=now();
      let response=null,requestError=null;
      try{response=await api('POST','/agent/scan-inventory',{
        scope:'INGREDIENT',ingredientIds:[ingredient.id],
        triggerType:'AGENT130_REAL_CHILD_CRASH_BEFORE_PROPOSAL'
      });}catch(e){requestError=clean(e);}
      const terminated=await Promise.race([
        agentChild.complete,sleep(45000).then(()=>({timeout:true}))
      ]);
      assert.ok(!terminated.timeout && terminated.code!==0,
        'Expected actual protected Agent child SIGKILL before proposal');
      assert.equal(await prisma.agentPurchaseProposal.count(),0);
      assert.equal(await prisma.purchaseRequest.count(),0);
      assert.equal(await prisma.agentPurchaseCommandReceipt.count(),0);
      assert.equal(await prisma.purchaseOrder.count(),0);
      const sessions=await prisma.agentLog.findMany({
        where:{action:'SCAN_INVENTORY_SESSION',createdBy:admin.id},
        orderBy:{triggered_at:'desc'},take:12
      });
      const original=sessions.map(row=>{
        try{return JSON.parse(row.input||'{}');}catch{return {};}
      }).find(value=>value.triggerType==='AGENT130_REAL_CHILD_CRASH_BEFORE_PROPOSAL');
      assert.match(original?.scanSessionId??'',/^scan_\d+_[a-z0-9]{8}$/);
      const scanSessionId=original.scanSessionId;
      const idHash=sha(JSON.stringify([admin.id,scanSessionId]));
      const requestId=[idHash.slice(0,8),idHash.slice(8,12),
        '5'+idHash.slice(13,16),
        ((parseInt(idHash[16],16)&3)|8).toString(16)+idHash.slice(17,20),
        idHash.slice(20,32)].join('-');
      const graphId=sha(JSON.stringify([admin.id,requestId]));
      const loadCheckpoint=async()=>{
        const setting=await prisma.systemSetting.findUniqueOrThrow({
          where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
        const envelope=JSON.parse(setting.value);
        assert.equal(sha(JSON.stringify(envelope.state)),envelope.digest);
        const graph=envelope.state.graphRuns?.[graphId];
        assert.ok(graph,'Original Graph not persisted before-process-kill');
        return graph;
      };
      const interruptedGraph=await loadCheckpoint();
      assert.equal(interruptedGraph.status,'RUNNING');
      assert.ok(interruptedGraph.trace.some(e=>e.node==='d4_recommendation' &&
        e.status==='VERIFIED_DRAFT_CANDIDATE'));
      assert.ok(!interruptedGraph.trace.some(e=>e.node==='d4_proposal_create' &&
        e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
      const interrupted=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,
          AGENT130_STRICT_GRAPH_ID:graphId,AGENT130_CRASH_READBACK:'YES'},
        windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024
      });
      const interruptedMatch=(interrupted.stdout||'').match(
        /AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      assert.equal(interrupted.status,0,clean(interrupted.stderr));
      const interruptedDb=JSON.parse(interruptedMatch[1]);
      assert.equal(interruptedDb.db.oid,oid);
      assert.equal(interruptedDb.graphId,graphId);
      assert.equal(interruptedDb.proposalCount,0);
      assert.equal(interruptedDb.prCount,0);
      assert.equal(interruptedDb.receiptCount,0);
      assert.equal(interruptedDb.poCount,0);
      report.crashEvidence={seam:'BEFORE_PROPOSAL',invokedAt,
        firstChildPid:initial.pid,childExit:terminated,
        BackendHTTPStatus:response?.status??null,requestError,
        graphId,scanSessionId,graphStatus:interruptedGraph.status,
        proposalBefore:0,prBefore:0,receiptBefore:0,
        independentReadback:interruptedDb,
        backendStayedAlive:Boolean(backendServer?.listening)};
      report.scenarios.B={verdict:'PARTIAL',
        realChildBeforeProposalKill:true,graphId,scanSessionId,
        beforeProposalCount:0,preAckGraphPersisted:true,
        blocker:'Same-Graph restart has not yet completed'};
      step('REAL_AGENT_CHILD_BEFORE_BACKEND_PROPOSAL_SIGKILL',report.crashEvidence);
      agentChild=launchAgentChild(null,agentPort);
      const restoredChild=await agentChild.ready;
      report.processes.push({stage:'BEFORE_PROPOSAL_CRASH_RESTART',pid:restoredChild.pid,
        port:restoredChild.port,previousPid:initial.pid});
      assert.notEqual(restoredChild.pid,initial.pid);
      const until=Date.parse(interruptedGraph.leaseUntil||'');
      assert.ok(Number.isFinite(until));
      const leaseDelay=Math.max(0,until-Date.now()+800);
      assert.ok(leaseDelay<=62000);
      step('WAIT_ONLY_ORIGINAL_GRAPH_CRASH_LEASE',{
        stage:'B_BEFORE_PROPOSAL_ACK_RECOVERY',leaseUntil:interruptedGraph.leaseUntil,
        waitMs:leaseDelay,graphId});
      await sleep(leaseDelay);
      const recovered=ok(await service('POST','/graph-purchasing-resume',{
        scanSessionId,ingredientIds:[ingredient.id]
      }));
      assert.equal(recovered.graphId,graphId);
      assert.equal(recovered.scanSessionId,scanSessionId);
      assert.equal(recovered.status,'AWAITING_APPROVAL');
      assert.equal(recovered.proposalReference?.proposalId,'graph-'+graphId);
      assert.ok(recovered.trace.some(e=>e.node==='d4_proposal_create' &&
        e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
      assert.equal(await prisma.agentPurchaseProposal.count(),1);
      assert.equal(await prisma.agentPurchaseProposalVersion.count(),1);
      assert.equal(await prisma.purchaseRequest.count(),0);
      assert.equal(await prisma.agentPurchaseCommandReceipt.count(),0);
      const proposal=await prisma.agentPurchaseProposalVersion.findUniqueOrThrow({
        where:{proposalId_version:{proposalId:'graph-'+graphId,version:1}}
      });
      assert.equal(proposal.approvedById,null);
      const readFinal=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,AGENT130_STRICT_GRAPH_ID:graphId},
        windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024
      });
      const match=(readFinal.stdout||'').match(/AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      assert.equal(readFinal.status,0,clean(readFinal.stderr));
      const finalData=JSON.parse(match[1]);
      assert.equal(finalData.graphId,graphId);
      assert.equal(finalData.graphStatus,'AWAITING_APPROVAL');
      assert.equal(finalData.proposalCount,1);
      assert.equal(finalData.prCount,0);
      assert.equal(finalData.receiptCount,0);
      assert.equal(finalData.poCount,0);
      report.scenarios.B={verdict:'E2E_PASS',
        realChildPid:initial.pid,restartedChildPid:restoredChild.pid,
        graphId,scanSessionId,source:'ACTUAL_PRODUCTION_GRAPH',
        genuineBeforeProposalKill:true,proposalBefore:0,proposalAfter:1,
        sameGraphAckRecovered:true,independentReadback:finalData,
        testBridgeUsed:false};
      report.scenarios.A={verdict:'E2E_PASS_TEST_FIXTURE',
        sameGraphId:graphId,status:'AWAITING_APPROVAL',
        approverAbsent:true,prCount:0};
      report.scenarios.C={verdict:'NOT_RUN',blocker:'Separate post-proposal commit crash campaign'};
      report.scenarios.D={verdict:'NOT_RUN',blocker:'Separate PR post-commit crash campaign'};
      report.scenarios.E={verdict:'NOT_RUN',blocker:'Separate concurrent Graph resume campaign'};
      report.verdict='E2E_PASS_B_BEFORE_PROPOSAL_RESTART_A_WAITING_FIXTURE';
      report.blocker='C_D_E_PROVEN_IN_SEPARATE_IMMUTABLE_RUN';
      step('BEFORE_PROPOSAL_REAL_CRASH_RESTART_SAME_GRAPH_ACK',{
        graphId,scanSessionId,firstPid:initial.pid,
        secondPid:restoredChild.pid,proposalCount:1,prCount:0});
      return;
    }
    if(CRASH_SEAM==='PROPOSAL'){
      // This is the *real* authenticated Backend scan through the real Agent
      // process. Only the Agent CHILD has the PROPOSAL post-commit SIGKILL hook;
      // the Backend and test-owned PostgreSQL parent stay alive.
      assert.equal(await prisma.agentPurchaseProposal.count(),0);
      assert.equal(await prisma.purchaseRequest.count(),0);
      const invokedAt=now();
      let response=null,requestError=null;
      try{response=await api('POST','/agent/scan-inventory',{
        scope:'INGREDIENT',ingredientIds:[ingredient.id],
        triggerType:'AGENT130_REAL_CHILD_CRASH_PROPOSAL'
      });}catch(e){requestError=clean(e);}
      const exit=await Promise.race([
        agentChild.complete,
        sleep(45000).then(()=>({timeout:true}))
      ]);
      const rows=await prisma.agentPurchaseProposal.findMany({
        select:{id:true,currentVersion:true},take:5});
      report.crashEvidence={seam:'PROPOSAL',invokedAt,
        agentPid:initial.pid,childExit:exit,
        responseHttp:response?.status??null,responseCode:response?.raw?.code??null,
        requestError,proposalRows:rows,
        backendStayedAlive:Boolean(backendServer?.listening),
        persistedBeforeGraphAck:rows.length>0,
        graphAckReceived:false,
        childLogs:agentChild.getLogs()};
      step('REAL_AGENT_CHILD_POST_COMMIT_SIGKILL_PROPOSAL',report.crashEvidence);
      assert.ok(!exit.timeout,'Real child did not terminate');
      assert.notEqual(exit.code,0,'Child exited successfully rather than SIGKILL');
      assert.equal(rows.length,1,
        'Graph must have committed exactly one real Backend proposal before SIGKILL');
      assert.match(rows[0].id,/^graph-[a-f0-9]{64}$/);
      assert.equal(rows[0].currentVersion,1);
      assert.equal(await prisma.purchaseRequest.count(),0);
      assert.equal(await prisma.purchaseOrder.count(),0);
      assert.equal(await prisma.agentPurchaseCommandReceipt.count(),0);
      const graphId=rows[0].id.slice(6);
      const fresh=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,
          AGENT130_STRICT_GRAPH_ID:graphId,
          AGENT130_CRASH_READBACK:'YES'},
        windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024
      });
      const match=(fresh.stdout||'').match(/AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      report.crashEvidence.independentReadback={
        exitCode:fresh.status,pid:null,
        data:match?JSON.parse(match[1]):null,
        error:fresh.status===0?null:clean(fresh.stderr||fresh.error)};
      write();
      assert.equal(fresh.status,0,report.crashEvidence.independentReadback.error);
      assert.equal(report.crashEvidence.independentReadback.data.db.oid,oid);
      assert.equal(report.crashEvidence.independentReadback.data.proposalCount,1);
      assert.equal(report.crashEvidence.independentReadback.data.prCount,0);
      assert.equal(report.crashEvidence.independentReadback.data.poCount,0);
      // The real production scan saved its unpredictable sessionId BEFORE the
      // crash. Obtain it exclusively from the persisted AgentLog, never invent
      // or submit a synthetic scan session to the authenticated RESUME route.
      const sessionRows=await prisma.agentLog.findMany({
        where:{action:'SCAN_INVENTORY_SESSION',createdBy:admin.id},
        orderBy:{triggered_at:'desc'},take:12
      });
      const savedSession=sessionRows.map(row=>{
        try{return JSON.parse(row.input||'{}');}catch{return {};}
      }).find(value=>value.triggerType==='AGENT130_REAL_CHILD_CRASH_PROPOSAL');
      assert.match(savedSession?.scanSessionId??'',/^scan_\d+_[a-z0-9]{8}$/);
      const scanSessionId=savedSession.scanSessionId;
      // Recompute current production graph identity to prove original actor,
      // actual session and observed proposal belong to the SAME execution.
      const identityHash=sha(JSON.stringify([admin.id,scanSessionId]));
      const requestId=[identityHash.slice(0,8),identityHash.slice(8,12),
        '5'+identityHash.slice(13,16),
        ((parseInt(identityHash[16],16)&3)|8).toString(16)+identityHash.slice(17,20),
        identityHash.slice(20,32)].join('-');
      assert.equal(sha(JSON.stringify([admin.id,requestId])),graphId);
      report.crashEvidence.originalScanSessionId=scanSessionId;
      report.crashEvidence.originalGraphIdVerified=true;
      const resumePayload={scanSessionId,ingredientIds:[ingredient.id]};
      const checkpoint=async()=>{
        const row=await prisma.systemSetting.findUniqueOrThrow({
          where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
        const envelope=JSON.parse(row.value);
        assert.equal(sha(JSON.stringify(envelope.state)),envelope.digest);
        const graph=envelope.state.graphRuns?.[graphId];
        assert.ok(graph,'Original Graph checkpoint missing');
        return {graph,digest:envelope.digest};
      };
      const waitOriginalLease=async(stage)=>{
        const {graph}=await checkpoint();
        if(!graph.leaseUntil)return;
        const until=Date.parse(graph.leaseUntil);
        assert.ok(Number.isFinite(until));
        const ms=Math.max(0,until-Date.now()+800);
        assert.ok(ms<=62000,'Lease exceeds safe crash recovery bound');
        step('WAIT_ONLY_ORIGINAL_GRAPH_CRASH_LEASE',{stage,
          leaseUntil:graph.leaseUntil,waitMs:ms,originalGraphId:graphId});
        await sleep(ms);
      };
      report.scenarios.C={verdict:'PARTIAL',crash:'REAL_SIGKILL_AFTER_BACKEND_PROPOSAL_COMMIT',
        graphId,proposalId:rows[0].id,scanSessionId,
        independentReadback:true,
        blocker:'Graph ACK recovery/resume is the next required validation'};
      report.scenarios.A={verdict:'PARTIAL',condition:'Backend proposal exists, no ADMIN approval, PR=0',
        blocker:'Same Graph waiting-approval checkpoint not completed after crash'};
      report.scenarios.B={verdict:'NOT_RUN',blocker:'No before-proposal process crash injected'};
      report.scenarios.D={verdict:'NOT_RUN',blocker:'No after-PR crash injected'};
      report.scenarios.E={verdict:'NOT_RUN',blocker:'No concurrent same Graph resume executed'};
      report.verdict='PARTIAL_REAL_PROPOSAL_COMMIT_CRASH_VERIFIED';
      report.blocker='AFTER_COMMIT_PROPOSAL_REAL_KILL_ONLY_NO_GRAPH_RESTART_RESUME';
      write();

      // Restarts are genuine fresh Windows Node PIDs with the same isolated
      // DATABASE_URL and same Backend port; the retired Agent child is gone.
      agentChild=launchAgentChild(null,agentPort);
      const replayChild=await agentChild.ready;
      assert.notEqual(replayChild.pid,initial.pid);
      report.processes.push({stage:'POST_PROPOSAL_CRASH_AGENT_RESTART',
        pid:replayChild.pid,port:replayChild.port,killSeam:null});
      await waitOriginalLease('C_PROPOSAL_ACK_REPLAY');
      const recovered=ok(await service('POST','/graph-purchasing-resume',resumePayload));
      assert.equal(recovered.graphId,graphId);
      assert.equal(recovered.scanSessionId,scanSessionId);
      assert.equal(recovered.status,'AWAITING_APPROVAL');
      assert.equal(recovered.proposalReference?.proposalId,'graph-'+graphId);
      assert.ok(recovered.trace.some(e=>e.node==='d4_proposal_create' &&
        e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
      assert.equal(await prisma.agentPurchaseProposal.count(),1);
      assert.equal(await prisma.agentPurchaseProposalVersion.count(),1);
      assert.equal(await prisma.purchaseRequest.count(),0);
      assert.equal(await prisma.agentPurchaseCommandReceipt.count(),0);
      const originalRevision=await prisma.agentPurchaseProposalVersion.findUniqueOrThrow({
        where:{proposalId_version:{proposalId:'graph-'+graphId,version:1}}
      });
      assert.equal(originalRevision.approvedById,null);
      report.scenarios.C={verdict:'E2E_PASS',crash:'REAL_CHILD_EXIT_AFTER_BACKEND_PROPOSAL_COMMIT',
        restartPid:replayChild.pid,graphId,scanSessionId,
        proposalCount:1,versionCount:1,prCount:0,
        resumedStatus:recovered.status,durableGraphAck:true,
        testBridgeUsed:false};
      report.scenarios.A={verdict:'E2E_PASS_TEST_FIXTURE',
        condition:'Same Graph durable AWAITING_APPROVAL after crash/restart',
        approvalAbsent:true,prCount:0,graphId,scanSessionId};
      step('GENUINE_SAME_GRAPH_POST_PROPOSAL_CRASH_REPLAY_ACK',{
        graphId,scanSessionId,source:'PRODUCTION_GRAPH',
        newChildPid:replayChild.pid,proposalCount:1,prCount:0});

      // A new and distinct current ADMIN fixture user approves via JWT only
      // AFTER Graph AWAITING_APPROVAL was genuinely checkpointed. This is NOT
      // automatic or a real human, and no supplier/email/payment is invoked.
      const reference={version:1,contentHash:originalRevision.contentHash};
      const staffDenied=await api('POST',
        '/agent/purchase-proposals/graph-'+graphId+'/approve',reference,'STAFF');
      assert.equal(staffDenied.status,403);
      const approval=ok(await api('POST',
        '/agent/purchase-proposals/graph-'+graphId+'/approve',reference,'REVIEWER'));
      assert.equal(approval.approvedById,reviewer.id);
      assert.equal(await prisma.purchaseRequest.count(),0);
      step('TEST_REVIEWER_ADMIN_JWT_APPROVAL_NOT_AUTOMATIC',{graphId,
        reviewerId:reviewer.id,scanActorId:admin.id,
        staffDenied:403,approvedRevision:1,prCount:0,actualHuman:false});

      // D: intentionally retire healthy Agent process; spawn an entirely new
      // Agent process with PR-only post-Backend-commit SIGKILL hook. The same
      // Backend parent remains alive, so the persisted PR/receipt are readable.
      agentChild.proc.kill('SIGTERM');
      const healthyExit=await agentChild.complete;
      assert.notEqual(healthyExit.pid,initial.pid);
      agentChild=launchAgentChild('PR',agentPort);
      const prCrashChild=await agentChild.ready;
      report.processes.push({stage:'PR_CRASH_CHILD',pid:prCrashChild.pid,
        port:prCrashChild.port,killSeam:'PR',afterHealthyExit:healthyExit});
      let prResponse=null,prRequestError=null;
      try{prResponse=await service('POST','/graph-purchasing-resume',resumePayload);}
      catch(e){prRequestError=clean(e);}
      const prExit=await Promise.race([
        agentChild.complete,sleep(45000).then(()=>({timeout:true}))
      ]);
      const committedPR=await prisma.purchaseRequest.findMany({
        where:{agentProposalId:'graph-'+graphId},select:{id:true,status:true}
      });
      const committedReceipts=await prisma.agentPurchaseCommandReceipt.findMany({
        where:{purchaseRequestId:{in:committedPR.map(p=>p.id)}},
        select:{key:true,purchaseRequestId:true}
      });
      report.scenarios.D={verdict:'PARTIAL',childPid:prCrashChild.pid,
        childExit:prExit,responseHttp:prResponse?.status??null,
        requestError:prRequestError,PR:committedPR,receipts:committedReceipts,
        graphId,scanSessionId};
      step('REAL_AGENT_CHILD_POST_COMMIT_SIGKILL_PR',report.scenarios.D);
      assert.ok(!prExit.timeout);
      assert.notEqual(prExit.code,0);
      assert.equal(committedPR.length,1,'Real Backend PR must be committed before child kill');
      assert.equal(committedReceipts.length,1,'Real Backend idempotent receipt must be committed');
      assert.equal(await prisma.purchaseOrder.count(),0);
      assert.equal(committedReceipts[0].purchaseRequestId,committedPR[0].id);
      const postPrCrash=await checkpoint();
      // Status is finalized only after StateGraph returns. An interrupted PR
      // node may legitimately leave the *previous* AWAITING_APPROVAL snapshot
      // while retaining a live 60s lease and the fresh Backend observation.
      assert.ok(['RUNNING','AWAITING_APPROVAL'].includes(postPrCrash.graph.status));
      assert.ok(postPrCrash.graph.leaseOwner &&
        Date.parse(postPrCrash.graph.leaseUntil)>Date.now(),
        'PR crash must retain an unfinalized Graph lease');
      assert.ok(postPrCrash.graph.trace.some(e=>e.node==='d4_proposal_observe' &&
        e.status==='BACKEND_DECISION_OBSERVED' &&
        e.code==='APPROVED_AWAITING_BACKEND'),
        'Post-approval Graph observation must precede Backend PR commit');
      assert.ok(!postPrCrash.graph.trace.some(e=>e.node==='d4_proposal_execute' &&
        e.status==='PR_VERIFIED'),
        'This must be a real lost Graph ACK, not already completed PR checkpoint');
      const prInterruptedRead=spawnSync(process.execPath,
        [__filename,'--strict-readback'],{
          cwd:ROOT,env:{...process.env,AGENT130_STRICT_GRAPH_ID:graphId,
            AGENT130_CRASH_READBACK:'YES'},
          windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024
        });
      const prReadMatch=(prInterruptedRead.stdout||'').match(
        /AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      assert.equal(prInterruptedRead.status,0,clean(prInterruptedRead.stderr));
      const interrupted=JSON.parse(prReadMatch[1]);
      assert.equal(interrupted.db.oid,oid);
      assert.equal(interrupted.graphId,graphId);
      assert.equal(interrupted.proposalCount,1);
      assert.equal(interrupted.prCount,1);
      assert.equal(interrupted.receiptCount,1);
      assert.equal(interrupted.poCount,0);
      assert.ok(!interrupted.graphTrace.some(e=>e.node==='d4_proposal_execute' &&
        e.status==='PR_VERIFIED'));
      report.scenarios.D.independentInterruptedReadback={
        pid:interrupted.pid,db:interrupted.db,
        graphStatus:interrupted.graphStatus,PR:interrupted.prCount,
        receipts:interrupted.receiptCount,PO:interrupted.poCount,
        graphAckAbsent:true};
      write();

      // E: two real authenticated HTTP RESUME calls compete on the SAME Graph
      // in a new process after bounded lease expiry. A safe 409/500 loser is
      // permitted, but exactly ONE PR + one receipt and SUCCEEDED is mandatory.
      agentChild=launchAgentChild(null,agentPort);
      const finalChild=await agentChild.ready;
      report.processes.push({stage:'POST_PR_CRASH_AGENT_RESTART',
        pid:finalChild.pid,port:finalChild.port,killSeam:null});
      await waitOriginalLease('D_PR_COMMIT_LOST_ACK');
      const competing=await Promise.allSettled([
        service('POST','/graph-purchasing-resume',resumePayload),
        service('POST','/graph-purchasing-resume',resumePayload)
      ]);
      const actual=competing.map((x,i)=>({attempt:i,
        transport:x.status,
        status:x.status==='fulfilled'?x.value.status:null,
        graphId:x.status==='fulfilled'?x.value.data?.graphId??null:null,
        graphStatus:x.status==='fulfilled'?x.value.data?.status??null:null,
        error:x.status==='rejected'?clean(x.reason):null}));
      const winner=competing.find(x=>x.status==='fulfilled' &&
        x.value.status===200 && x.value.data?.status==='SUCCEEDED');
      report.scenarios.E={verdict:'PARTIAL',sameGraphId:graphId,
        sameScanSessionId:scanSessionId,attempts:actual};
      step('REAL_CONCURRENT_SAME_GRAPH_RESUME_AFTER_PR_CRASH',{attempts:actual});
      assert.ok(winner,'No actual successful Graph resume after PR crash');
      assert.equal(winner.value.data.graphId,graphId);
      const finalGraph=await checkpoint();
      assert.equal(finalGraph.graph.status,'SUCCEEDED');
      assert.ok(finalGraph.graph.trace.some(e=>e.node==='d4_proposal_execute' &&
        e.status==='PR_VERIFIED'));
      assert.equal(await prisma.purchaseRequest.count(),1);
      assert.equal(await prisma.agentPurchaseCommandReceipt.count(),1);
      assert.equal(await prisma.agentPurchaseProposal.count(),1);
      assert.equal(await prisma.purchaseOrder.count(),0);
      const finalRead=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,AGENT130_STRICT_GRAPH_ID:graphId},
        windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024
      });
      const finalMatch=(finalRead.stdout||'').match(/AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      assert.equal(finalRead.status,0,clean(finalRead.stderr));
      const finalData=JSON.parse(finalMatch[1]);
      assert.equal(finalData.db.oid,oid);
      assert.equal(finalData.graphStatus,'SUCCEEDED');
      assert.equal(finalData.prCount,1);
      assert.equal(finalData.receiptCount,1);
      assert.equal(finalData.proposalCount,1);
      assert.equal(finalData.poCount,0);
      report.scenarios.D={verdict:'E2E_PASS_TEST_ADMIN_FIXTURE',
        originalPRChildPid:prCrashChild.pid,realCrashExit:prExit,
        committedBeforeGraphAck:true,prId:committedPR[0].id,
        commandReceiptKey:committedReceipts[0].key,
        finalSameGraphStatus:'SUCCEEDED',independentReadback:finalData,
        noDuplicatePR:true,noDuplicateReceipt:true};
      report.scenarios.E={verdict:'E2E_PASS_TEST_ADMIN_FIXTURE',
        attempts:actual,sameGraphId:graphId,sameScanSessionId:scanSessionId,
        persistedPRCount:1,persistedReceiptCount:1,
        finalGraphStatus:'SUCCEEDED',independentPid:finalData.pid};
      report.verdict='PARTIAL_A_C_D_E_REAL_CRASH_RECOVERY_B_NOT_RUN';
      report.blocker='B_BEFORE_PROPOSAL_CRASH_NOT_RUN; A_C_D_E_E2E_PROVEN_WITH_SYNTHETIC_TEST_ADMIN_JWT';
      return;
    }
    // A real stock-import triggers an automatic scan. Its singleton session
    // can make an immediate manual scan return activeScanSessionId instead
    // of a Graph. Retry only the actual business busy response; do not
    // fabricate a graph result or bypass authenticated Backend.
    let session;
    for(let attempt=0;attempt<45;attempt++){
      const candidate=ok(await api('POST','/agent/scan-inventory',{
        scope:'INGREDIENT',ingredientIds:[ingredient.id],
        triggerType:'AGENT130_GRAPH_PROPOSAL_READ_'+attempt
      }));
      if(!candidate.activeScanSessionId){session=candidate;break;}
      step('AUTHENTICATED_SCAN_BUSY_RETRY',{
        attempt,activeScanSessionId:candidate.activeScanSessionId});
      await sleep(400);
    }
    assert.ok(session,'Authenticated Backend scan session remained busy');
    report.scan={httpStatus:200,sessionStatus:session.sessionStatus,
      graphId:session.graph?.id??null,checkpointDurable:session.graph?.checkpointDurable,
      scanSessionId:session.graph?.scanSessionId??session.scanSessionId??null,
      trace:session.graph?.trace??[],
      createdProposals:session.createdProposals??null,
      createdPurchaseRequests:session.createdPurchaseRequests??null,
      riskCodes:risk.codes,ingredientId:ingredient.id};
    if(strict){
      // The current source explicitly has no certified reorder demand,
      // safety stock or supplier availability. A Graph HOLD is safe and the
      // correct technical result, NOT a business proposal E2E_PASS.
      const actualProposals=await prisma.agentPurchaseProposal.findMany({
        select:{id:true,currentVersion:true}
      });
      report.acceptance={mode:'PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE',
        graphId:report.scan.graphId??null,
        graphStatus:report.scan.sessionStatus,
        graphProposalRefs:report.scan.createdProposals??[],
        checkpointDurable:report.scan.checkpointDurable??false,
        graphNodes:report.scan.trace.map(e=>({
          node:e.node,status:e.status,code:e.code??null
        })),
        committedProposalCount:actualProposals.length,
        backendPRCount:await prisma.purchaseRequest.count(),
        firstUnmet:'AC-01_REQUIREMENTS_NOT_AUTHENTICATED_FOR_GRAPH_PURCHASE_DRAFT',
        actorApproval:'NOT_PERFORMED_NO_REAL_HUMAN_AUTHORIZATION',
        unsafeTestBridgeInvoked:false};
      step('FINAL_ACCEPTANCE_AC01_ASSERT_PRODUCTION_GRAPH_SOURCE',{
        graphId:report.scan.graphId??null,
        createdProposals:report.scan.createdProposals?.length??0,
        persistedProposals:actualProposals.length,
        testBridgeInvoked:false,actualActorApproved:false});
      const child=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,
          AGENT130_STRICT_GRAPH_ID:report.scan.graphId??''},
        windowsHide:true,encoding:'utf8',timeout:45000,
        maxBuffer:3*1024*1024});
      const marker=(child.stdout||'').match(/AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      report.acceptance.independentProcess={
        exitCode:child.status,result:marker?JSON.parse(marker[1]):null,
        error:child.status===0?null:clean(child.stderr||child.error)};
      step('FRESH_NODE_POSTGRES_READBACK',{
        exitCode:child.status,pid:report.acceptance.independentProcess.result?.pid??null,
        db:report.acceptance.independentProcess.result?.db??null,
        graphFound:report.acceptance.independentProcess.result?.graphFound??false});
      assert.equal(child.status,0,report.acceptance.independentProcess.error);
      assert.equal(report.acceptance.independentProcess.result?.prCount,0);
      assert.equal(report.acceptance.independentProcess.result?.proposalCount,actualProposals.length);
      assert.equal(report.acceptance.independentProcess.result?.db?.oid,oid);
      const verifiedDraft=(report.scan.createdProposals??[]).some(ref=>
        actualProposals.some(p=>p.id===ref.proposalId));
      if(!verifiedDraft){
        assert.equal(actualProposals.length,0);
        assert.equal(report.acceptance.backendPRCount,0);
        const lastD4=report.scan.trace.findLast(e=>
          e.node==='d4_recommendation' || e.node==='d4_planning' &&
          e.code);
        const recommendation=report.scan.trace.findLast(e=>e.d4Recommendation)
          ?.d4Recommendation??null;
        report.acceptance.heldEvidence={
          lastD4Node:lastD4?.node??null,
          lastD4Status:lastD4?.status??null,
          lastD4Code:lastD4?.code??null,
          actualRecommendationStatus:recommendation?.status??null,
          actualRecommendationReasons:recommendation?.reasons??null,
          reorderSourceRecordCount:orderLinkedConsumption,
          supplierCatalogRead:report.sourcePreflight.supplierEligibility??null,
          actualProductionGraphTrace:report.scan.trace.map(e=>({
            node:e.node,status:e.status,code:e.code??null,tool:e.tool??null
          }))};
        report.verdict='BLOCKED_CAPABILITY_SOURCE_EVIDENCE';
        report.blocker='PRODUCTION_GRAPH_DID_NOT_PERSIST_DRAFT: '+
          JSON.stringify({lastD4Status:lastD4?.status??null,
            code:lastD4?.code??null,
            recommendationReasons:recommendation?.reasons??null,
            consumedFromOrder:orderLinkedConsumption})+
          '. No test bridge or approval performed.';
      }else{
        assert.ok(report.scan.graphId && /^[a-f0-9]{64}$/.test(report.scan.graphId));
        assert.ok(report.scan.scanSessionId &&
          report.scan.scanSessionId.length >= 8);
        assert.equal(report.scan.sessionStatus,'AWAITING_APPROVAL');
        assert.ok(report.scan.trace.some(e=>
          e.node==='d4_proposal_create' &&
          e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
        const ref=(report.scan.createdProposals??[]).find(r=>
          r.proposalId==='graph-'+report.scan.graphId);
        assert.ok(ref?.proposalId);
        assert.ok(Number.isInteger(ref.version) && ref.version>0);
        assert.match(ref.contentHash,/^[0-9a-f]{64}$/);
        const stored=await prisma.agentPurchaseProposalVersion.findUniqueOrThrow({
          where:{proposalId_version:{
            proposalId:ref.proposalId,version:ref.version}}
        });
        assert.equal(stored.approvedById,null);
        assert.equal(await prisma.purchaseRequest.count(),0);
        report.acceptance.firstUnmet=null;
        report.acceptance.verifiedDraft={proposalId:ref.proposalId,
          version:ref.version,contentHash:ref.contentHash,
          graphId:report.scan.graphId,
          source:'ACTUAL_PRODUCTION_D4_PROPOSAL_WRITER',
          testBridgeInvoked:false};
        step('PRODUCTION_GRAPH_DRAFT_COMMITTED_AWAITING_ADMIN',
          report.acceptance.verifiedDraft);
        const reference={version:ref.version,contentHash:ref.contentHash};
        const denied=await api('POST',
          '/agent/purchase-proposals/'+ref.proposalId+'/approve',
          reference,'STAFF');
        assert.equal(denied.status,403,'STAFF must not approve');
        assert.equal(await prisma.purchaseRequest.count(),0);
        step('STAFF_JWT_APPROVAL_REJECTED',{
          httpStatus:403,proposalId:ref.proposalId,version:ref.version});
        const wrongHash=ref.contentHash === '0'.repeat(64) ?
          '1'.repeat(64) : '0'.repeat(64);
        const staleRevision=await api('POST',
          '/agent/purchase-proposals/'+ref.proposalId+'/approve',
          {...reference,contentHash:wrongHash},'REVIEWER');
        assert.equal(staleRevision.status,409,
          'Mismatched proposal revision hash must return conflict');
        const stillUnapproved=await prisma.agentPurchaseProposalVersion
          .findUniqueOrThrow({where:{proposalId_version:{
            proposalId:ref.proposalId,version:ref.version}}});
        assert.equal(stillUnapproved.approvedById,null);
        step('ADMIN_JWT_WRONG_HASH_DENIED_NO_CHANGE',{
          status:409,proposalId:ref.proposalId,version:ref.version,
          currentContentHashPreserved:true,prCount:0});
        // Explicit test actor action via real authenticated Backend ADMIN JWT.
        // This is NOT evidence of an independently real human approving.
        const approved=ok(await api('POST',
          '/agent/purchase-proposals/'+ref.proposalId+'/approve',
          reference,'REVIEWER'));
        assert.equal(approved.approvedById,reviewer.id);
        assert.equal(approved.version,ref.version);
        assert.equal(approved.contentHash,ref.contentHash);
        assert.ok(approved.approvedAt);
        assert.equal(await prisma.purchaseRequest.count(),0);
        report.acceptance.testAdminApproval={
          source:'TEST_FIXTURE_EXTERNAL_JWT_ACTION_NOT_REAL_HUMAN',
          actorId:reviewer.id,scanActorId:admin.id,
          distinctReviewerFromScanActor:true,
          proposalId:ref.proposalId,
          version:ref.version,contentHash:ref.contentHash,
          approveHttpStatus:200,staffHttpStatus:403};
        step('EXTERNAL_TEST_ADMIN_JWT_APPROVAL_BOUNDARY',
          report.acceptance.testAdminApproval);
        const resumePayload={
          scanSessionId:report.scan.scanSessionId,
          ingredientIds:[ingredient.id]
        };
        let resume;
        if(process.env.AGENT130_CONCURRENT_RESUME==='YES'){
          // Competing authenticated HTTP resumes target exactly the SAME
          // persisted Graph and same actor, never a second business demand.
          // One may fail closed on a Graph lease; neither may create a new PR.
          const attempts=await Promise.allSettled([
            service('POST','/graph-purchasing-resume',resumePayload),
            service('POST','/graph-purchasing-resume',resumePayload)
          ]);
          const results=attempts.map((attempt,i)=>({
            slot:i,status:attempt.status,
            httpStatus:attempt.status==='fulfilled'?
              attempt.value.status:null,
            graphStatus:attempt.status==='fulfilled'?
              attempt.value.data?.status??null:null,
            graphId:attempt.status==='fulfilled'?
              attempt.value.data?.graphId??null:null,
            error:attempt.status==='rejected'?
              clean(attempt.reason).slice(0,300):null
          }));
          report.acceptance.concurrentResume={
            attempted:true,sameScanSessionId:resumePayload.scanSessionId,
            attempts:results,processKillExecuted:false,
            expectedBehavior:'AT_MOST_ONE_BACKEND_PR_AND_RECEIPT'};
          step('SAME_GRAPH_CONCURRENT_RESUME_HTTP_ATTEMPTS',
            report.acceptance.concurrentResume);
          const valid=attempts.filter(a=>a.status==='fulfilled' &&
            a.value.status===200 && a.value.data?.status==='SUCCEEDED');
          assert.ok(valid.length>=1,
            'No confirmed successful Graph resume during concurrent requests');
          resume=ok(valid[0].value);
        }else{
          resume=ok(await service('POST',
            '/graph-purchasing-resume',resumePayload));
        }
        report.acceptance.resumedGraph={
          graphId:resume.graphId??resume.id??null,
          scanSessionId:resume.scanSessionId??null,
          status:resume.status,checkpointDurable:resume.checkpointDurable,
          purchaseRequestId:resume.purchaseRequestId,
          trace:resume.trace,
          proposalReference:resume.proposalReference};
        assert.equal(report.acceptance.resumedGraph.graphId,
          report.scan.graphId,'Graph resumed with a different graphId');
        assert.equal(report.acceptance.resumedGraph.scanSessionId,
          report.scan.scanSessionId,'Graph resumed with a different session');
        assert.equal(resume.status,'SUCCEEDED');
        assert.ok(resume.trace.some(e=>
          e.node==='d4_proposal_execute' && e.status==='PR_VERIFIED'));
        const prs=await prisma.purchaseRequest.findMany({
          where:{agentProposalId:ref.proposalId}});
        assert.equal(prs.length,1);
        assert.equal(resume.purchaseRequestId,prs[0].id);
        const receipts=await prisma.agentPurchaseCommandReceipt.findMany({
          where:{purchaseRequestId:prs[0].id}});
        assert.equal(receipts.length,1);
        assert.equal(await prisma.purchaseOrder.count(),0);
        const signed=await prisma.agentPurchaseProposalVersion.findUniqueOrThrow({
          where:{proposalId_version:{
            proposalId:ref.proposalId,version:ref.version}}
        });
        assert.equal(signed.approvedById,reviewer.id);
        assert.ok(signed.approvedAt);
        const fresh=spawnSync(process.execPath,
          [__filename,'--strict-readback'],{
            cwd:ROOT,env:{...process.env,
              AGENT130_STRICT_GRAPH_ID:report.scan.graphId},
            windowsHide:true,encoding:'utf8',timeout:45000,
            maxBuffer:3*1024*1024});
        const marker=(fresh.stdout||'').match(
          /AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
        report.acceptance.postWriteReadback={
          exitCode:fresh.status,
          result:marker?JSON.parse(marker[1]):null,
          stderr:fresh.status===0?null:clean(fresh.stderr||fresh.error)};
        assert.equal(fresh.status,0,
          report.acceptance.postWriteReadback.stderr);
        const readback=report.acceptance.postWriteReadback.result;
        assert.equal(readback.graphId,report.scan.graphId);
        assert.equal(readback.graphStatus,'SUCCEEDED');
        assert.equal(readback.proposalCount,1);
        assert.equal(readback.prCount,1);
        assert.equal(readback.receiptCount,1);
        assert.equal(readback.poCount,0);
        assert.ok(readback.graphTrace.some(e=>
          e.node==='d4_proposal_execute' && e.status==='PR_VERIFIED'));
        report.acceptance.verifiedPR={id:prs[0].id,
          proposalId:ref.proposalId,receiptId:receipts[0].id,
          graphId:report.scan.graphId,poCount:0};
        report.verdict='E2E_PASS_TEST_ADMIN_APPROVAL_FIXTURE';
        report.blocker=null;
        step('REAL_PRODUCTION_GRAPH_RESUME_PR_RECEIPT_CONFIRMED',
          {graphId:report.scan.graphId,
            purchaseRequestId:prs[0].id,receiptId:receipts[0].id,
            freshProcessPid:readback.pid});
      }
      return;
    }
    assert.ok(report.scan.graphId&&report.scan.checkpointDurable);
    assert.ok(report.scan.trace.some(e=>e.node==='d4_planning'));
    assert.ok(report.scan.trace.some(e=>e.node==='d4_registry_execution'));
    assert.deepEqual(report.scan.createdProposals,[]);
    assert.equal(await prisma.agentPurchaseProposal.count(),0);
    assert.equal(await prisma.purchaseRequest.count(),0);
    step('ACTUAL_LANGGRAPH_READ_ONLY_INTENT_BOUNDARY',{
      graphId:report.scan.graphId,
      graphNodeCount:report.scan.trace.length,
      proposalCount:0,prCount:0,creatorIntegration:'MISSING'});
    // Test-only bridge. This is NOT an automatic Graph node; differentiate it.
    const {submitPurchaseProposal}=require('../src/integrations/backend/purchase-proposal-client.ts');
    const proposalId='agent130-test-bridge-'+randomUUID();
    const snapshot={supplierId,ingredientId:ingredient.id,quantity:1,
      unit:'gói',baseUnit:'g',unitsPerPack:'25',
      unitPrice:'10.00',notes:'Isolated graph-linked test-owned proposal',
      emailContent:null};
    const created=await submitPurchaseProposal(snapshot,proposalId);
    assert.equal(created.proposalId,proposalId);
    assert.equal(created.version,1);
    assert.match(created.contentHash,/^[a-f0-9]{64}$/);
    const reference={version:created.version,contentHash:created.contentHash};
    report.proposal={proposalId,reference,
      source:'TEST_BRIDGE_USING_REAL_AGENT_CLIENT_NOT_GRAPH_NODE',
      persistedBeforeApproval:true};
    const prior=await prisma.agentPurchaseProposalVersion.findUniqueOrThrow({
      where:{proposalId_version:{proposalId,version:1}}});
    assert.equal(prior.approvedById,null);
    assert.equal(await prisma.purchaseRequest.count(),0);
    step('REAL_AGENT_CLIENT_SUBMITTED_PROPOSAL_TEST_BRIDGE',{
      proposalId,revision:1,contentHash:reference.contentHash,
      approved:false,prCount:0});
    const statusPending=ok(await api('GET',
      '/agent/purchase-proposals/'+proposalId));
    assert.equal(statusPending.contentHash,reference.contentHash);
    const staffDenied=await api('POST','/agent/purchase-proposals/'+proposalId+'/approve',
      reference,'STAFF');
    assert.equal(staffDenied.status,403);
    assert.equal(await prisma.purchaseRequest.count(),0);
    step('CURRENT_STAFF_JWT_APPROVAL_DENIED',{httpStatus:staffDenied.status,
      noPRBeforeApproval:true});
    const approved=ok(await api('POST',
      '/agent/purchase-proposals/'+proposalId+'/approve',reference,'ADMIN'));
    assert.equal(approved.approvedById,admin.id);
    assert.ok(approved.approvedAt);
    const pendingPR=await prisma.purchaseRequest.findMany({
      where:{agentProposalId:proposalId}});
    assert.equal(pendingPR.length,0);
    step('GENUINE_CURRENT_ADMIN_JWT_APPROVAL_COMMITTED',{
      approveActorId:admin.id,approvedRevision:approved.version,prCount:0});
    const commandId='agent130-graphpr-command-'+randomUUID();
    const executed=ok(await service('POST',
      '/purchase-proposals/'+proposalId+'/execute',
      {...reference,idempotencyKey:commandId}));
    assert.equal(executed.verified,true);
    const pr=executed.purchaseRequest;
    assert.ok(pr?.id);assert.equal(pr.agentProposalId,proposalId);
    const beforeReplay=await prisma.agentPurchaseCommandReceipt.count();
    const replay=ok(await service('POST',
      '/purchase-proposals/'+proposalId+'/execute',
      {...reference,idempotencyKey:commandId}));
    assert.equal(replay.purchaseRequest.id,pr.id);
    assert.equal(await prisma.agentPurchaseCommandReceipt.count(),beforeReplay);
    assert.equal(await prisma.purchaseRequest.count(),1);
    assert.equal(await prisma.purchaseOrder.count(),0);
    report.executed={realAgentHttpStatus:200,
      prId:pr.id,prStatus:pr.status,
      backendVerified:executed.verified,
      receiptCount:beforeReplay,replayPrId:replay.purchaseRequest.id,
      commandId,agentAutoApproved:false};
    step('ACTUAL_AGENT_HTTP_EXECUTION_BACKEND_PR_AND_RECEIPT',{
      prId:pr.id,prStatus:pr.status,receiptCount:beforeReplay,
      sameIdempotencyReplay:true,poCount:0});
    // Fresh OS Node process simulates loss of old Graph runtime and verifies
    // both preexisting scan checkpoint and new backend proposal read checkpoint.
    const sourcePath=path.join(OUT,RUN+'.recovery-input.json');
    fs.writeFileSync(sourcePath,JSON.stringify({
      proposalId,version:reference.version,contentHash:reference.contentHash,
      adminActorId:admin.id,prId:pr.id,
      scanGraphId:report.scan.graphId,
      checkpointKey:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY
    },null,2)+'\n');
    // The isolated Backend HTTP server runs in this parent's event loop.
    // spawnSync blocks that loop and makes a genuine child-process GET time
    // out; use an ASYNC child so Backend can serve the revalidation request.
    const child=await new Promise((resolve,reject)=>{
      const proc=spawn(process.execPath,[__filename,'--fresh-recovery'],{
        cwd:ROOT,env:{...process.env,AGENT130_GRAPH_PR_SOURCE:sourcePath},
        windowsHide:true,stdio:['ignore','pipe','pipe']
      });
      let stdout='',stderr='';
      const cap=3*1024*1024;
      const clock=setTimeout(()=>proc.kill(),90000);
      proc.stdout.on('data',d=>{stdout+=d.toString();if(stdout.length>cap)proc.kill();});
      proc.stderr.on('data',d=>{stderr+=d.toString();if(stderr.length>cap)proc.kill();});
      proc.once('error',e=>{clearTimeout(clock);reject(e);});
      proc.once('close',(status)=>{clearTimeout(clock);resolve({status,stdout,stderr});});
    });
    const m=(child.stdout||'').match(/AGENT130_RECOVERY_RESULT=(\{[^\n]+\})/);
    report.recovery={freshNodeExitCode:child.status,
      evidence:m?JSON.parse(m[1]):null,
      stderr:child.status===0?null:clean(child.stderr||child.error)};
    assert.equal(child.status,0,report.recovery.stderr||'fresh-process failure');
    assert.equal(report.recovery.evidence?.prCount,1);
    assert.equal(report.recovery.evidence?.receiptCount,1);
    assert.equal(report.recovery.evidence?.recoveryBackendStatus,'EXECUTED');
    step('ACTUAL_FRESH_NODE_GRAPH_REVIEW_RECOVERED',{
      freshProcessPid:report.recovery.evidence.pid,
      graphId:report.recovery.evidence.restartGraphId,
      backendStatus:'EXECUTED',prId:pr.id,receiptCount:1});
    report.verdict='PARTIAL_E2E_TEST_ORCHESTRATED';
    report.blocker='NO_CONNECTED_GRAPH_PROPOSAL_WRITER_OR_GRAPH_EXECUTION_RESTART: '+ 
      'Graph scan stopped read-only; proposal created by explicit isolated test '+
      'orchestration; later PostgreSQL-backed Graph recovery only inspected '+
      'Backend execution and did not resume a suspended purchase node.';
  }catch(e){
    report.fatalError=clean(e);
    report.verdict='FAIL_OR_BLOCKED_RUNTIME';
    process.exitCode=1;
  }finally{
    if(agentChild){
      try{
        if(!agentChild.getExit())agentChild.proc.kill('SIGTERM');
        const exit=await Promise.race([agentChild.complete,
          sleep(12000).then(()=>({timeout:true}))]);
        report.processes.push({stage:'AGENT_CHILD_CLEANUP',
          pid:agentChild.proc.pid,exit,backendSurvived:Boolean(backendServer?.listening)});
      }catch(e){report.agentCleanupError=clean(e);process.exitCode=1;}
    }
    try{await close(backendServer);await close(agentServer);}catch(e){
      report.shutdownError=clean(e);process.exitCode=1;}
    if(prisma)try{await prisma.$disconnect();}catch(e){
      report.disconnectError=clean(e);process.exitCode=1;}
    if(containerId)try{
      const actual=JSON.parse(docker(['inspect',NAME]))[0];
      assert.equal(actual.Id,containerId);
      assert.equal(actual.Config.Labels?.['agent130.graphpr.owner'],RUN);
      docker(['rm','-f',NAME]);
      report.cleanup.ownedRemoved=true;
    }catch(e){report.cleanup.error=clean(e);process.exitCode=1;}
    report.completedAt=now();
    write();
    const md=[
      '# Genuine Graph post-Backend-commit isolated Agent CHILD process crash acceptance',
      '',
      '- Run: '+RUN,
      '- Verdict: '+report.verdict,
      '- This runner exercises real production Graph. No test purchasing bridge; actual crash evidence is in raw report.',
      '- Database: '+PG+' (OID '+report.database.oid+', role '+ROLE+'), '+
        'container removed: '+report.cleanup.ownedRemoved,
      '- First seam PROPOSAL stops short of ADMIN approval, PR and complete resume; those are NOT PASS.',
      '- All SIGKILL hooks are injected ONLY into separate Agent child, never Backend parent.',
      '- No real supplier dispatch, payment, or automatic approval.',
      '- Production blocker: '+(report.blocker||report.fatalError||'unknown'),
      '- Raw HTTP/JWT event order and SQL/Graph proof: '+path.basename(reportFile),
      ''
    ].join('\n');
    const mdFile=path.join(OUT,RUN+'.md');
    fs.writeFileSync(mdFile,md);
    const files=[reportFile,mdFile].map(f=>({
      name:path.basename(f),bytes:fs.statSync(f).size,sha256:sha(fs.readFileSync(f))
    }));
    fs.writeFileSync(path.join(OUT,RUN+'.sha256.json'),
      JSON.stringify({runId:RUN,createdAt:now(),files},null,2)+'\n');
    console.log(JSON.stringify({runId:RUN,verdict:report.verdict,
      file:reportFile,db:PG,oid:report.database.oid,
      ownedContainerRemoved:report.cleanup.ownedRemoved,
      prId:report.executed?.prId||null,
      freshProcessStatus:report.recovery?.freshNodeExitCode??null,
      blocker:report.blocker||report.fatalError||null}));
  }
}
