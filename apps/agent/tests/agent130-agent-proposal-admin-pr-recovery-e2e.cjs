'use strict';
/**
 * Test-only orchestration of production components. Not an automatic
 * Graph->Proposal connector. Do not label the result FULL_GRAPH_E2E.
 *
 * Real path:
 * ADMIN JWT Backend scan -> genuine AgentWorkflow LangGraph READ/Registry
 * -> TEST orchestration invokes real Agent purchase-proposal client
 * -> Backend persists exact proposal -> independently signed ADMIN JWT approves
 * -> authenticated Agent HTTP execute -> Backend creates PR/command receipt
 * -> fresh process recovers Backend status through real PostgreSQL Graph.
 *
 * Every fixture write targets a new self-owned disposable PostgreSQL.
 * Run from repo root:
 *   $env:AGENT130_FULL_FLOW_ISOLATED='YES'
 *   node apps/agent/tests/agent130-agent-proposal-admin-pr-recovery-e2e.cjs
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
const OUT=process.env.AGENT130_GRAPH_PR_REPORT_DIR ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-ai-ln-uat/graph-proposal-admin-pr';
const RUN='agent-proposal-recovery-'+randomUUID();
const PG=['--fresh-recovery','--strict-readback','--crash-readback'].includes(process.argv[2]) ?
  process.env.AGENT130_GRAPH_PR_DB :
  'agent130_graph_pr_'+randomBytes(6).toString('hex');
const NAME='agent130-grp-pg-'+randomBytes(5).toString('hex');
const ROLE='agent130_graph_owner';
const PASSWORD=randomBytes(30).toString('base64url');
const now=()=>new Date().toISOString();
const sha=v=>createHash('sha256').update(v).digest('hex');
const clean=e=>String(e?.stack||e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[REDACTED_DB_URL]')
 .replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').slice(0,1600);
const docker=args=>execFileSync('docker',args,{
  windowsHide:true,encoding:'utf8',timeout:50000,maxBuffer:20*1024*1024,
  stdio:['ignore','pipe','pipe']
}).trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const listen=s=>new Promise((ok,err)=>{s.once('error',err);s.listen(0,'127.0.0.1',()=>ok(s.address().port));});
const close=s=>s?new Promise(ok=>s.close(ok)):Promise.resolve();
const reserveLoopbackPort=async()=>{
  const probe=http.createServer((_req,res)=>res.end());
  const port=await listen(probe);
  await close(probe);
  return port;
};
async function launchOwnedAgentChild(port,mode,attempt){
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.match(process.env.AGENT130_GRAPH_PR_DB??'',/^agent130_graph_pr_[a-f0-9]{12}$/);
  assert.ok(mode===null || mode==='PR');
  const stdoutFile=path.join(OUT,'os-agent-'+attempt+'-'+(mode??'normal')+'.stdout.log');
  const stderrFile=path.join(OUT,'os-agent-'+attempt+'-'+(mode??'normal')+'.stderr.log');
  const stdout=fs.openSync(stdoutFile,'wx'),stderr=fs.openSync(stderrFile,'wx');
  const env={...process.env,AGENT130_AGENT_OS_CHILD:'YES',
    AGENT130_AGENT_CHILD_PORT:String(port)};
  delete env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT;
  if(mode==='PR')env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT='PR';
  let child;
  try{
    child=spawn(process.execPath,
      [path.join(__dirname,'agent130-graph-agent-http-child.cjs')],
      {cwd:ROOT,env,windowsHide:true,stdio:['ignore',stdout,stderr]});
  }finally{fs.closeSync(stdout);fs.closeSync(stderr);}
  if(!child.pid)throw new Error('OS_AGENT_PROCESS_NOT_STARTED');
  let healthy=false;
  for(let count=0;count<100;count++){
    if(child.exitCode!==null)break;
    try{
      const probe=await fetch('http://127.0.0.1:'+port+'/health',{
        signal:AbortSignal.timeout(1000)});
      if(probe.status===200 && (await probe.json()).status==='OK'){
        healthy=true;break;
      }
    }catch{}
    await sleep(200);
  }
  if(!healthy){
    if(child.exitCode===null)child.kill('SIGTERM');
    throw new Error('OS_AGENT_PROCESS_HEALTH_NOT_VERIFIED');
  }
  const ready=fs.readFileSync(stdoutFile,'utf8').split(/\r?\n/)
    .find(line=>line.startsWith('AGENT130_CHILD_READY='));
  if(!ready)throw new Error('OS_AGENT_CHILD_DB_IDENTITY_NOT_REPORTED');
  const identity=JSON.parse(ready.slice('AGENT130_CHILD_READY='.length));
  assert.equal(identity.pid,child.pid);
  assert.equal(identity.name,process.env.AGENT130_GRAPH_PR_DB);
  assert.equal(identity.oid,process.env.AGENT130_GRAPH_PR_OID);
  assert.equal(identity.role,'agent130_graph_owner');
  assert.equal(identity.owner,'agent130_graph_owner');
  assert.equal(identity.crashMode,mode??'OFF');
  return {child,stdoutFile,stderrFile,identity,mode,at:now()};
}
async function awaitOwnedChildExit(owned,maxWaitMs=20000){
  const child=owned.child;
  if(child.exitCode!==null || child.signalCode!==null)
    return {exitCode:child.exitCode,signal:child.signalCode,
      processPid:child.pid};
  const exit=new Promise(resolve=>{
    child.once('exit',(code,signal)=>resolve({
      exitCode:code,signal,processPid:child.pid}));
  });
  return Promise.race([exit,sleep(maxWaitMs).then(()=>null)]);
}
async function stopOwnedAgentChild(owned){
  if(!owned)return null;
  const child=owned.child;
  if(child.exitCode===null && child.signalCode===null)
    child.kill('SIGTERM');
  let stopped=await awaitOwnedChildExit(owned,10000);
  if(!stopped){
    child.kill('SIGKILL');
    stopped=await awaitOwnedChildExit(owned,7000);
  }
  if(!stopped)throw new Error('OWNED_AGENT_CHILD_CLEANUP_UNVERIFIED');
  return stopped;
}
const reportFile=path.join(OUT,RUN+'.json');
const report={runId:RUN,startedAt:now(),objective:
  'Actual Graph read + test-only proposal bridge + ADMIN JWT approval + Agent service execute + fresh process status recover',
  claim:'PARTIAL_E2E_TEST_ORCHESTRATED_BRIDGE_NOT_FULL_GRAPH_E2E',
  database:{name:PG,container:NAME,role:ROLE,oid:null,schema:'public'},
  steps:[],http:[],safety:{sharedCafedbWritten:false,realSupplierContact:false,
    paymentPerformed:false,agentAutoApproval:false},
  verdict:'NOT_RUN',completion:null,cleanup:{ownedRemoved:false}};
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
    if(graph){
      assert.ok(audit,'Durable Graph has no matching AgentLog');
      assert.deepEqual(graph.trace,JSON.parse(audit.output).trace,
        'Checkpoint and AgentLog trace differ in fresh Node process');
    }
    const out={at:now(),pid:process.pid,db,graphId,
      checkpointDigest:envelope?.digest??null,
      graphFound:Boolean(graph),graphStatus:graph?.status??null,
      graphTrace:graph?.trace?.map(x=>({
        node:x.node,status:x.status,code:x.code??null
      }))??[],
      agentLogId:audit?.id??null,
      proposalCount:await prisma.agentPurchaseProposal.count(),
      prCount:await prisma.purchaseRequest.count(),
      receiptCount:await prisma.agentPurchaseCommandReceipt.count(),
      poCount:await prisma.purchaseOrder.count()};
    process.stdout.write('AGENT130_STRICT_READBACK='+JSON.stringify(out)+'\n');
  }finally{await prisma.$disconnect();}
}
/** Crash checkpoint readback is intentionally NOT required to match the last
 * AgentLog: process death occurs BEFORE an audit emission can be committed.
 * A later terminal recovery must restore the correlated AgentLog. */
async function crashIndependentReadback(){
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  assert.equal(process.env.AGENT130_GRAPH_PR_CONFIRMED,'YES');
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
  assert.equal(new URL(process.env.DATABASE_URL).pathname,
    '/'+process.env.AGENT130_GRAPH_PR_DB);
  require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
  const {prisma}=require('@cafe-project/database');
  try{
    const db=await identity(prisma);
    identityGuard(db);
    const graphId=process.env.AGENT130_STRICT_GRAPH_ID;
    assert.match(graphId??'',/^[0-9a-f]{64}$/);
    const setting=await prisma.systemSetting.findUniqueOrThrow({
      where:{key:process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY}});
    const envelope=JSON.parse(setting.value);
    assert.equal(sha(JSON.stringify(envelope.state)),envelope.digest);
    const graph=envelope.state.graphRuns?.[graphId];
    assert.ok(graph,'Lost original Graph ID');
    const audit=await prisma.agentLog.findFirst({
      where:{reference_id:graphId},orderBy:{triggered_at:'desc'}});
    let correlatedAuditTrace=false;
    try{correlatedAuditTrace=Boolean(audit && JSON.stringify(graph.trace)===
      JSON.stringify(JSON.parse(audit.output).trace));}
    catch{}
    const prs=await prisma.purchaseRequest.findMany({
      where:{agentProposalId:'graph-'+graphId},
      select:{id:true,agentProposalId:true,agentProposalVersion:true}});
    const receipts=await prisma.agentPurchaseCommandReceipt.findMany({
      where:{purchaseRequestId:{in:prs.map(x=>x.id)}},
      select:{id:true,purchaseRequestId:true}});
    const output={at:now(),pid:process.pid,db,graphId,
      graphStatus:graph.status,checkpointDigest:envelope.digest,
      leaseOwner:graph.leaseOwner??null,leaseUntil:graph.leaseUntil??null,
      traceCount:graph.trace.length,
      checkpointPrVerified:graph.trace.some(e=>
        e.node==='d4_proposal_execute' && e.status==='PR_VERIFIED'),
      checkpointPrId:graph.purchaseRequestId??null,
      proposalId:graph.purchaseProposal?.proposalId??null,
      matchingAgentLogId:audit?.id??null,
      correlatedAuditTrace,
      proposalCount:await prisma.agentPurchaseProposal.count(),
      prCount:await prisma.purchaseRequest.count(),
      receiptCount:await prisma.agentPurchaseCommandReceipt.count(),
      poCount:await prisma.purchaseOrder.count(),
      purchaseRequests:prs,receipts};
    process.stdout.write('AGENT130_CRASH_READBACK='+JSON.stringify(output)+'\n');
  }finally{await prisma.$disconnect();}
}
if(process.argv[2]==='--crash-readback'){
  crashIndependentReadback().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else if(process.argv[2]==='--strict-readback'){
  strictIndependentReadback().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else if(process.argv[2]==='--fresh-recovery'){
  recoveredProcess().catch(e=>{console.error(clean(e));process.exitCode=1;});
}else{
  main().catch(e=>{console.error(clean(e));process.exitCode=1;});
}
async function main(){
  assert.equal(process.env.AGENT130_FULL_FLOW_ISOLATED,'YES');
  const strict=process.env.AGENT130_SEVEN_STRICT==='YES';
  const osCrash=strict&&process.env.AGENT130_CRASH_PR==='YES';
  if(osCrash){
    assert.equal(process.env.AGENT130_CONCURRENT_RESUME,'YES',
      'Crash replay requires concurrent resume acceptance');
    assert.equal(process.env.AGENT_GRAPH_E2E_KILL_AFTER_COMMIT,undefined,
      'Never enable child-only kill flag in combined parent process');
  }
  if(!strict){
    // The historical test bridge can mint a test-admin JWT and is never proof
    // of independent human approval. Require separate explicit opt-in.
    assert.equal(process.env.AGENT130_ALLOW_TEST_BRIDGE,'YES',
      'TEST_BRIDGE_DISABLED_WITHOUT_EXPLICIT_SEPARATE_OPT_IN');
  }
  fs.mkdirSync(OUT,{recursive:true});
  if(strict)report.claim='STRICT_PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE_NO_SIMULATED_HUMAN_APPROVAL';
  write();
  let containerId,prisma,backendServer,agentServer,ownedAgent=null;
  let childPort=null;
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
    let agentBase;
    if(osCrash){
      childPort=await reserveLoopbackPort();
      agentBase='http://127.0.0.1:'+childPort;
    }else{
      const {handleRequest}=require('../src/server.ts');
      agentServer=http.createServer((req,res)=>
        handleRequest(req,res).catch(()=>{
          if(!res.headersSent)res.writeHead(500);res.end();
        }));
      agentBase='http://127.0.0.1:'+await listen(agentServer);
    }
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
    if(osCrash){
      ownedAgent=await launchOwnedAgentChild(childPort,null,'initial-plan');
      report.osCrash={mode:'REAL_AGENT_OS_PROCESS_PR',
        initialAgent:{pid:ownedAgent.identity.pid,port:childPort,
          db:ownedAgent.identity.name,oid:ownedAgent.identity.oid,
          stdoutFile:path.basename(ownedAgent.stdoutFile),
          stderrFile:path.basename(ownedAgent.stderrFile)},
        killed:false,concurrentAfterRestart:false};
      step('GUARDED_AGENT_OS_CHILD_STARTED',report.osCrash.initialAgent);
    }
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
        if(osCrash){
          assert.ok(ownedAgent && childPort);
          const normalExit=await stopOwnedAgentChild(ownedAgent);
          assert.equal(normalExit.exitCode,0,
            'Initial planning Agent OS child did not stop cleanly');
          step('INITIAL_AGENT_OS_PROCESS_STOPPED_BEFORE_PR_TEST',{
            pid:normalExit.processPid,exitCode:normalExit.exitCode,
            graphId:report.scan.graphId,approvedByTestReviewer:reviewer.id});
          ownedAgent=await launchOwnedAgentChild(childPort,'PR',
            'kill-after-backend-pr');
          report.osCrash.killAgent={
            pid:ownedAgent.identity.pid,
            crashMode:'PR',port:childPort,
            stdoutFile:path.basename(ownedAgent.stdoutFile),
            stderrFile:path.basename(ownedAgent.stderrFile)};
          step('NEW_AGENT_OS_PROCESS_WITH_GUARDED_PR_KILL_HOOK',
            report.osCrash.killAgent);
          // Real authenticated HTTP RESUME must reach real Backend PR COMMIT.
          // Only the CHILD has AGENT_GRAPH_E2E_KILL_AFTER_COMMIT=PR; the parent
          // remains alive to read PostgreSQL and independently prove the seam.
          let killedResume;
          try{
            const response=await service('POST',
              '/graph-purchasing-resume',resumePayload);
            killedResume={httpStatus:response.status,
              graphStatus:response.data?.status??null,
              unexpectedlyReturned:true};
          }catch(error){
            killedResume={at:now(),httpStatus:null,
              transportError:clean(error).slice(0,400),
              unexpectedlyReturned:false};
          }
          const terminal=await awaitOwnedChildExit(ownedAgent,20000);
          report.osCrash.killResult={
            ...killedResume,processExit:terminal,
            processPid:ownedAgent.identity.pid};
          step('REAL_OS_CHILD_TERMINATED_DURING_GRAPH_PR_RESUME',
            report.osCrash.killResult);
          assert.ok(terminal,'Owned Agent OS process never terminated');
          assert.ok(terminal.signal!==null || terminal.exitCode!==0,
            'PR crash seam expected nonzero OS-process termination');
          assert.equal(killedResume.unexpectedlyReturned,false,
            'Graph returned instead of crashing after verified Backend PR commit');
          const beforeRestart=spawnSync(process.execPath,
            [__filename,'--crash-readback'],{
              cwd:ROOT,env:{...process.env,
                AGENT130_STRICT_GRAPH_ID:report.scan.graphId},
              windowsHide:true,encoding:'utf8',timeout:45000,
              maxBuffer:3*1024*1024});
          const checkpointMarker=(beforeRestart.stdout||'').match(
            /AGENT130_CRASH_READBACK=(\{[^\n]+\})/);
          report.osCrash.beforeRestartReadback={
            exitCode:beforeRestart.status,
            result:checkpointMarker?JSON.parse(checkpointMarker[1]):null,
            error:beforeRestart.status===0?null:
              clean(beforeRestart.stderr||beforeRestart.error)};
          assert.equal(beforeRestart.status,0,
            report.osCrash.beforeRestartReadback.error);
          const persisted=report.osCrash.beforeRestartReadback.result;
          assert.equal(persisted.graphId,report.scan.graphId);
          assert.equal(persisted.db.name,PG);
          assert.equal(persisted.db.oid,oid);
          assert.equal(persisted.proposalCount,1);
          assert.equal(persisted.prCount,1);
          assert.equal(persisted.receiptCount,1);
          assert.equal(persisted.poCount,0);
          assert.equal(persisted.checkpointPrVerified,false,
            'PR_VERIFIED checkpoint appeared before the process kill');
          assert.equal(persisted.checkpointPrId,null);
          step('BACKEND_PR_COMMITTED_BEFORE_DURABLE_GRAPH_PR_VERIFIED',{
            independentNodePid:persisted.pid,
            db:persisted.db.name,oid:persisted.db.oid,
            graphStatus:persisted.graphStatus,
            leaseUntil:persisted.leaseUntil,
            checkpointPrVerified:persisted.checkpointPrVerified,
            prCount:persisted.prCount,receiptCount:persisted.receiptCount,
            poCount:persisted.poCount,
            correlatedAgentLog:persisted.correlatedAuditTrace});
          ownedAgent=await launchOwnedAgentChild(childPort,null,'restarted');
          report.osCrash.restartedAgent={
            pid:ownedAgent.identity.pid,port:childPort,
            stdoutFile:path.basename(ownedAgent.stdoutFile),
            stderrFile:path.basename(ownedAgent.stderrFile)};
          assert.notEqual(report.osCrash.restartedAgent.pid,
            report.osCrash.killAgent.pid);
          step('REAL_NEW_AGENT_OS_PROCESS_RESTARTED',
            report.osCrash.restartedAgent);
          // Durable Graph lease is 60 seconds after the interrupted request.
          // Never tamper with that checkpoint/lease to force a restart; wait
          // boundedly for the real production recovery gate to become eligible.
          const leaseExpires=Date.parse(persisted.leaseUntil??'');
          assert.ok(Number.isFinite(leaseExpires),'Missing crash lease expiry');
          const startLeaseWait=now();
          const maxLeaseWait=Date.now()+75000;
          while(Date.now() <= leaseExpires+100 && Date.now()<maxLeaseWait){
            await sleep(Math.min(1500,Math.max(100,
              leaseExpires+150-Date.now())));
          }
          assert.ok(Date.now()>leaseExpires,
            'Graph crash lease did not expire within bounded wait');
          report.osCrash.leaseRecovery={
            startedAt:startLeaseWait,completedAt:now(),
            leaseUntil:persisted.leaseUntil,
            leaseOwnerWasNotModified:true};
          step('UNCHANGED_DURABLE_CRASH_LEASE_EXPIRED',
            report.osCrash.leaseRecovery);
          report.osCrash.killed=true;
        }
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
            expectedBehavior:'AT_MOST_ONE_BACKEND_PR_AND_RECEIPT, ONE SUCCESS AND BOUNDED 409 LEASE CONFLICT OR CACHED SUCCESS'};
          step('SAME_GRAPH_CONCURRENT_RESUME_HTTP_ATTEMPTS',
            report.acceptance.concurrentResume);
          const valid=attempts.filter(a=>a.status==='fulfilled' &&
            a.value.status===200 && a.value.data?.status==='SUCCEEDED');
          assert.ok(valid.length>=1,
            'No confirmed successful Graph resume during concurrent requests');
          const invalid=results.filter(x=>
            x.status!=='fulfilled' ||
            ![200,409].includes(x.httpStatus) ||
            x.httpStatus===200 && x.graphStatus!=='SUCCEEDED');
          if(invalid.length){
            report.acceptance.concurrentResume.verdict='FAIL_UNBOUNDED_CONCURRENT_HTTP_RESPONSE';
            step('CONCURRENT_HTTP_SEMANTICS_DEFECT',{invalid});
            throw new Error('CONCURRENT_RESUME_UNBOUNDED_RESPONSE');
          }
          report.acceptance.concurrentResume.verdict=
            results.every(x=>x.httpStatus===200) ?
              'CONCURRENT_BOTH_CACHED_SUCCEEDED' :
              'CONCURRENT_ONE_SUCCEEDED_OTHER_409_LEASE_DENIED';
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
    if(ownedAgent)try{
      report.cleanup.agentChildExit=await stopOwnedAgentChild(ownedAgent);
      report.cleanup.agentChildStopped=true;
    }catch(e){report.cleanup.agentChildCleanupError=clean(e);
      process.exitCode=1;}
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
      '# Graph → proposal → ADMIN JWT → PR: guarded integrated-component acceptance',
      '',
      '- Run: '+RUN,
      '- Verdict: '+report.verdict,
      '- This is **NOT** full automatic Graph E2E; TEST bridge creates proposal after a genuine read-only Graph.',
      '- Database: '+PG+' (OID '+report.database.oid+', role '+ROLE+'), '+
        'container removed: '+report.cleanup.ownedRemoved,
      '- Genuine current ADMIN JWT approval required. STAFF JWT approval rejected.',
      '- Agent service executes approved proposal via verified Backend receipt; '+
        'fresh OS Node process re-reads committed PR and checkpoints.',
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
