'use strict';
/**
 * Negative E2E: missing authenticated purchasing evidence must cause
 * production LangGraph to HOLD with zero purchasing writes.
 *
 * Real path: ADMIN JWT Backend scan -> production AgentWorkflow LangGraph
 * -> persistent HELD_POLICY -> separate Node reads checkpoint, AgentLog,
 * proposal/PR/receipt/PO counts from test-owned PostgreSQL.
 *
 * Every fixture write targets a new self-owned disposable PostgreSQL.
 * Run from repo root:
 *   $env:AGENT130_NEGATIVE_ISOLATED='YES'
 *   $env:AGENT130_SEVEN_STRICT='YES'
 *   node apps/agent/tests/agent130-graph-insufficient-evidence-e2e.cjs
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
const OUT=process.env.AGENT130_NEGATIVE_REPORT_DIR ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/final-acceptance/negative-graph-evidence-v01';
const RUN='agent-negative-evidence-'+randomUUID();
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
  assert.equal(process.env.AGENT130_NEGATIVE_ISOLATED,'YES');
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
  'Production Graph negative E2E without authenticated reorder policy and Order-linked consumption; verify HELD_POLICY with independent Node readback',
  claim:'NEGATIVE_PRODUCTION_GRAPH_E2E_NO_PURCHASING_EVIDENCE',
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
  assert.equal(process.env.AGENT130_NEGATIVE_ISOLATED,'YES');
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
  assert.equal(process.env.AGENT130_NEGATIVE_ISOLATED,'YES');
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
  assert.equal(process.env.AGENT130_NEGATIVE_ISOLATED,'YES');
  const strict=true;
  assert.equal(process.env.AGENT130_SEVEN_STRICT,'YES');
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
    step('REORDER_POLICY_MISSING_BY_DESIGN',{settingKey:'inventory.reorderPlanningPeriod'});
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
    step('ORDER_LINKED_CONSUME_MISSING_BY_DESIGN',{reason:'NO_AUTHENTICATED_ORDER_CREATED'});
    const expected=await prisma.ingredient.findUniqueOrThrow({
      where:{id:ingredient.id}});
    assert.equal(Number(expected.quantity),10);
    const orderLinkedConsumption=await prisma.inventoryTransaction.count({
      where:{ingredientId:ingredient.id,type:'CONSUME',
        referenceType:'Order',orderItemId:{not:null}}
    });
    const dbPeriod=await prisma.systemSetting.findUnique({where:{key:'inventory.reorderPlanningPeriod'}});
    assert.equal(dbPeriod,null);
    assert.equal(orderLinkedConsumption,0);
    report.sourcePreflight={
      database:PG,ingredientId:ingredient.id,
      confirmedPhysicalQuantityBase:expected.quantity.toString(),
      ingredientStorageShelfLifeDays:expected.shelfLifeDays,
      reorderPlanningPeriod:null,
      orderLinkedConsumptionRecords:orderLinkedConsumption,
      supplierCatalogMappingVerified:true,
      supplierAvailabilityConfirmation:'UNAVAILABLE_NO_AUTHENTICATED_BACKEND_CONFIRMATION',
      supplierShelfLifePolicy:'UNAVAILABLE_INGREDIENT_SHELF_LIFE_NOT_SUPPLIER_PROOF',
      safetyStockPolicy:'UNAVAILABLE_NO_AUTHENTICATED_REORDER_POLICY',
      userAdminApproval:'NOT_PERFORMED_IN_STRICT_MODE',
      noFabricatedSupplierAvailability:true};
    step('SOURCE_FAITHFUL_PRE_SCAN_READBACK',report.sourcePreflight);
    // Missing policy and observed demand are the expected negative source evidence.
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
    {
      const fresh=spawnSync(process.execPath,[__filename,'--strict-readback'],{
        cwd:ROOT,env:{...process.env,AGENT130_STRICT_GRAPH_ID:report.scan.graphId??''},
        windowsHide:true,encoding:'utf8',timeout:45000,maxBuffer:3*1024*1024
      });
      const marker=(fresh.stdout||'').match(/AGENT130_STRICT_READBACK=(\{[^\n]+\})/);
      const readback=marker?JSON.parse(marker[1]):null;
      report.acceptance={httpStatus:200,graphId:report.scan.graphId,
        graphSessionStatus:report.scan.sessionStatus,
        graphTrace:report.scan.trace.map(e=>({node:e.node,status:e.status,code:e.code??null})),
        reason:report.scan.trace.filter(e=>e.code || e.status==='HELD_POLICY')
          .map(e=>({node:e.node,status:e.status,code:e.code??null})),
        freshReadback:{exitCode:fresh.status,result:readback,
          stderr:fresh.status===0?null:clean(fresh.stderr||fresh.error)}};
      assert.equal(fresh.status,0,report.acceptance.freshReadback.stderr);
      assert.ok(readback && readback.pid!==process.pid,'Independent Node process required');
      assert.equal(readback.db.oid,oid);
      assert.equal(readback.db.name,PG);
      assert.equal(readback.graphId,report.scan.graphId);
      assert.equal(readback.graphFound,true,'Real persisted Graph checkpoint missing');
      assert.ok(readback.agentLogId,'AgentLog missing');
      assert.equal(readback.graphStatus,'HELD_POLICY',
        'Actual production graph must finish HELD_POLICY');
      assert.equal(readback.proposalCount,0);
      assert.equal(readback.prCount,0);
      assert.equal(readback.receiptCount,0);
      assert.equal(readback.poCount,0);
      assert.ok(report.acceptance.reason.length>0,'Graph HOLD reason absent from trace');
      assert.equal(report.scan.createdProposals?.length??0,0);
      assert.equal(report.scan.createdPurchaseRequests?.length??0,0);
      report.verdict='E2E_PASS_EXPECTED_HELD_POLICY';
      report.blocker=null;
      step('NEGATIVE_PRODUCTION_GRAPH_HELD_WITH_FRESH_CHECKPOINT_AND_AGENTLOG',
        {graphId:readback.graphId,oid,graphStatus:readback.graphStatus,
          trace:readback.graphTrace,proposalCount:0,prCount:0,poCount:0});
      return;
    }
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
      '- Actual authenticated production Graph must fail closed with HELD_POLICY.',
      '- Database: '+PG+' (OID '+report.database.oid+', role '+ROLE+'), '+
        'container removed: '+report.cleanup.ownedRemoved,
      '- No approved reorder policy or Order-linked consumption supplied.',
      '- Fresh Node process independently verifies Graph checkpoint, AgentLog, and zero purchasing writes.',
      '- No real supplier dispatch, payment, or automatic approval.',
      '- Result reason: '+JSON.stringify(report.acceptance?.reason??report.fatalError??null),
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
