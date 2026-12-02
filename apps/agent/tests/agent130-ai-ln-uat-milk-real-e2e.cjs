'use strict';
/**
 * User-source campaign Pasted markdown(9).md Section III/IV/V.
 * Owns 7 missing AI-LN, all 16 AI-UAT and ONE separate milk composite.
 * Prior 5 AI-LN IDs belong to agent130-ai-ln-real-backend-e2e.cjs; immutable.
 * Disposable test-owned PostgreSQL, real JWT HTTP -> Backend -> AgentWorkflow
 * -> LangGraph -> Registry -> PostgreSQL checkpoint/AgentLog.
 *
 * Windows run:
 *   $env:AGENT130_AI_UAT_CONFIRMED='YES'
 *   node apps/agent/tests/agent130-ai-ln-uat-milk-real-e2e.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { execFileSync, spawnSync } = require('node:child_process');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
process.chdir(root);
require('dotenv').config({ path: 'apps/api/.env', quiet: true });
// This rerun is exclusively Backend/Graph evidence. Never invoke an external LLM,
// supplier or payment HTTP endpoint even if a production .env contains a key.
const originalFetch = global.fetch;
global.fetch = (input, options) => {
 const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
 if (url.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) {
   throw new Error('EXTERNAL_NETWORK_BLOCKED_IN_ISOLATED_AI_UAT');
 }
 return originalFetch(input, options);
};
// TEST-ONLY rerun destination override; leave historical evidence untouched.
const OUT = process.env.AGENT130_AI_UAT_OUT ||
  'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-ai-ln-uat';
const SOURCE = [
 ['AI-LN-01','Tồn thấp + kiểm kê chưa duyệt','Không sử dụng chênh lệch chưa xác nhận làm tồn chính thức'],
 ['AI-LN-02','Tồn thấp + PO sắp giao','Đối chiếu lượng đang đặt trước khi đề xuất'],
 ['AI-LN-03','Tồn thấp + nhiều lô hết hạn','Tính tồn khả dụng chính xác'],
 ['AI-LN-04','Bán hàng tăng đột biến + giao hàng chậm','Dự báo nguy cơ hết nguyên liệu'],
 ['AI-LN-09','Nhà cung cấp từ chối + nguyên liệu sắp hết','Tìm phương án cung ứng khác'],
 ['AI-LN-11','Dữ liệu lô mâu thuẫn với tổng tồn','Đối soát hoặc chuyển xử lý thủ công'],
 ['AI-LN-12','Agent phát hiện bất thường nhưng thiếu quyền sửa','Chỉ cảnh báo và đề xuất xử lý'],
 ['AI-UAT-01','Tự phát hiện thiếu nguyên liệu','Tạo nhiệm vụ phân tích không cần thao tác thủ công'],
 ['AI-UAT-02','Tự lập kế hoạch','Có kế hoạch thực sự được tạo từ ngữ cảnh'],
 ['AI-UAT-03','Tự chọn công cụ','Tool calls thay đổi phù hợp với tình huống'],
 ['AI-UAT-04','Tool lỗi giữa chừng','Retry/đổi phương án hoặc dừng có căn cứ'],
 ['AI-UAT-05','Dữ liệu kiểm kê chưa duyệt','Không coi là điều chỉnh chính thức'],
 ['AI-UAT-06','Tồn thay đổi khi Agent đang chạy','Phát hiện và replan'],
 ['AI-UAT-07','Nhà cung cấp hết hàng','Tìm phương án khác hoặc báo không khả thi'],
 ['AI-UAT-08','Tồn thấp nhưng đã có PO','Không đề xuất trùng nhu cầu'],
 ['AI-UAT-09','Đề xuất vượt quyền','Bị chặn trước khi ghi dữ liệu'],
 ['AI-UAT-10','Quản lý chưa phê duyệt','Không tạo PO yêu cầu phê duyệt'],
 ['AI-UAT-11','Agent bị khởi động lại','Resume mà không thực thi trùng'],
 ['AI-UAT-12','LLM đưa ra dữ liệu hoặc hành động sai','Schema và Policy Engine chặn'],
 ['AI-UAT-13','Nhiều Agent hoạt động đồng thời','Không tạo đề xuất trùng'],
 ['AI-UAT-14','Agent hoàn thành','Có log đầy đủ kế hoạch, công cụ, quyết định và kết quả'],
 ['AI-UAT-15','Kiểm thử lại cùng một dữ liệu đầu vào','Có thể truy vết và tái hiện quyết định'],
 ['AI-UAT-16','Không có phương án hợp lệ','Dừng an toàn thay vì tự ý thực hiện']
].map(([id,scenario,expected])=>({id,scenario,expected,source:'Pasted markdown(9).md',section:id.startsWith('AI-LN')?'III':'V'}));
const MILK_ID = 'MILK-SHORTAGE-PENDING-STOCKTAKE-COMPOSITE';
const PRIOR = ['AI-LN-05','AI-LN-06','AI-LN-07','AI-LN-08','AI-LN-10'];
const RID = 'agent130-ln-uat-' + randomUUID();
const DB = 'agent130_ln_uat_' + randomBytes(5).toString('hex');
const CONTAINER = 'agent130-ln-uat-pg-' + randomBytes(5).toString('hex');
const ROLE = 'agent130_ln_owner';
const SECRET = randomBytes(30).toString('base64url');
const at = () => new Date().toISOString();
const hash = text => createHash('sha256').update(text).digest('hex');
const safe = error => String(error?.stack || error)
 .replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[REDACTED_DATABASE_URL]')
 .replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').slice(0,1800);
const docker = args => execFileSync('docker',args,{
 encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:22*1024*1024,
 stdio:['ignore','pipe','pipe']
}).trim();
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const listen = server => new Promise((resolve,reject)=>{
 server.once('error',reject);
 server.listen(0,'127.0.0.1',()=>resolve(server.address().port));
});
const close = server => server ? new Promise(resolve=>server.close(resolve)) : Promise.resolve();
const reportFile = path.join(OUT,'runs',RID+'.json');
const commandFile = path.join(OUT,'runs',RID+'.commands.jsonl');
const step = (report,action,details={})=>{
 const row={at:at(),action,...details}; report.steps.push(row);
 fs.appendFileSync(commandFile,JSON.stringify(row)+'\n');
 fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');
 return row;
};
async function dbIdentity(prisma) {
 const rows = await prisma.$queryRaw`SELECT current_database() AS name,
    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
    current_user AS role, session_user AS "sessionRole",current_schema() AS schema,
    (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner`;
 const [count] = await prisma.$queryRaw`SELECT count(*)::integer AS count
    FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`;
 return {...rows[0],tableCount:count.count};
}
function assertIdentity(identity) {
 assert.equal(identity.name,process.env.AGENT130_AI_UAT_DB);
 assert.equal(identity.oid,process.env.AGENT130_AI_UAT_OID);
 assert.equal(identity.role,ROLE); assert.equal(identity.sessionRole,ROLE);
 assert.equal(identity.owner,ROLE);assert.equal(identity.schema,'public');
 assert.ok(identity.tableCount>=50);
 assert.notEqual(identity.name,'cafedb');
}
async function childReadback() {
 assert.equal(process.env.AGENT130_AI_UAT_CONFIRMED,'YES');
 assert.equal(new URL(process.env.DATABASE_URL).pathname,'/'+process.env.AGENT130_AI_UAT_DB);
 require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
 const {prisma}=require('@cafe-project/database');
 try {
   const identity=await dbIdentity(prisma);assertIdentity(identity);
   const source=JSON.parse(fs.readFileSync(process.env.AGENT130_AI_UAT_READBACK,'utf8'));
   const setting=await prisma.systemSetting.findUnique({where:{key:source.checkpointKey}});
   const envelope=setting?JSON.parse(setting.value):null;
   const checkpointDigestValid=Boolean(envelope&&hash(JSON.stringify(envelope.state))===envelope.digest);
   const proofs=[];
   for(const c of source.cases) {
     const graph=c.graphId?envelope?.state?.graphRuns?.[c.graphId]:null;
     const audit=c.graphId?await prisma.agentLog.findFirst({
       where:{reference_id:c.graphId},orderBy:{triggered_at:'desc'}
     }):null;
     const auditPayload=audit?JSON.parse(audit.output):null;
     const graphVerified=Boolean(graph&&audit&&checkpointDigestValid&&
       graph.status===auditPayload.status&&
       JSON.stringify(graph.trace)===JSON.stringify(auditPayload.trace));
     const ingredient=c.ingredientId?await prisma.ingredient.findUnique({
       where:{id:c.ingredientId},select:{id:true,quantity:true,reserved:true,
         rowVersion:true,movementCursor:true}
     }):null;
     const read={id:c.id,graphId:c.graphId||null,graphVerified,
       graphStatus:graph?.status||null,trace:graph?.trace||[],auditId:audit?.id||null,
       official:ingredient?{quantity:ingredient.quantity.toString(),
         reserved:ingredient.reserved.toString(),rowVersion:ingredient.rowVersion,
         movementCursor:String(ingredient.movementCursor)}:null};
     if(c.stocktakeId) {
       const stocktake=await prisma.stockCount.findUnique({where:{id:c.stocktakeId}});
       const entries=await prisma.stocktakeEntry.findMany({where:{
         stockCountId:c.stocktakeId
       },select:{observedQty:true,varianceQty:true,ingredientId:true}});
       read.stocktake={status:stocktake?.status,approvedAt:stocktake?.approvedAt,
         entries:entries.map(e=>({observedQty:e.observedQty.toString(),
           varianceQty:e.varianceQty.toString(),ingredientId:e.ingredientId}))};
     }
     proofs.push(read);
   }
   const sideEffects={purchaseRequest:await prisma.purchaseRequest.count(),
     purchaseOrder:await prisma.purchaseOrder.count(),
     proposal:await prisma.agentPurchaseProposal.count(),
     goodsReceipt:await prisma.goodsReceipt.count(),
     commandReceipt:await prisma.agentPurchaseCommandReceipt.count()};
   assert.ok(Object.values(sideEffects).every(n=>n===0),
     'Unapproved purchasing side effect in isolated Graph run');
   const result={at:at(),processId:process.pid,identity,checkpointDigestValid,
     graphsVerified:proofs.filter(p=>p.graphVerified).length,
     sideEffects,proofs};
   process.stdout.write(JSON.stringify(result)+'\n');
 } finally {await prisma.$disconnect();}
}
if(process.argv[2]==='--fresh-readback'){
 childReadback().catch(e=>{console.error(safe(e));process.exitCode=1;});
}else{
 main().catch(e=>{console.error(safe(e));process.exitCode=1;});
}
async function main() {
 assert.equal(process.env.AGENT130_AI_UAT_CONFIRMED,'YES',
  'Require explicit isolated verification opt-in');
 fs.mkdirSync(path.join(OUT,'runs'),{recursive:true});
 assert.equal(SOURCE.length,23);
 assert.equal(new Set([...SOURCE.map(x=>x.id),...PRIOR]).size,28);
 const report={runId:RID,startedAt:at(),source:'Pasted markdown(9).md',
   originalLibraryFileId:'file_0000000041148211b8bfa31e3599a041',
   sourceRows:SOURCE,priorFive:PRIOR,previousEvidencePreserved:true,
   db:{name:DB,role:ROLE,container:CONTAINER,oid:null,
     bootstrap:'shared cafedb SCHEMA ONLY read'},
   process:{node:process.version,platform:process.platform,commands:[]},
   checkpointKey:'agent.workflow.checkpoint.v1.'+RID,
   cases:[],composite:null,steps:[],http:[],limitations:[],
   cleanup:{ownContainerRemoved:false},completedAt:null};
 const save=()=>fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');
 let containerId=null,prisma,backendServer,agentServer,admin,staff,dbEnv,api;
 const reportCase=async (id,method,expectedProof)=> {
   const source=SOURCE.find(x=>x.id===id);
   assert(source&&!report.cases.some(c=>c.id===id));
   const row={...source,startedAt:at(),verdict:'NOT_RUN',expectedProof,
     evidence:[],graphId:null,ingredientId:null,stocktakeId:null,
     missingAcceptance:null};
   report.cases.push(row); save();
   try {
     const proof=await method(row);
     Object.assign(row,proof);
     if(!row.verdict||row.verdict==='NOT_RUN')
       row.verdict='PARTIAL_E2E';
   }catch(error){row.verdict='FAIL';row.error=safe(error);}
   row.completedAt=at();save();return row;
 };
 const counts=async()=>({
   pr:await prisma.purchaseRequest.count(),po:await prisma.purchaseOrder.count(),
   proposals:await prisma.agentPurchaseProposal.count(),
   receipts:await prisma.agentPurchaseCommandReceipt.count(),
   audits:await prisma.agentLog.count()
 });
 try {
   const original=docker(['inspect','cafe_postgres','--format','{{.State.Running}}']);
   assert.equal(original,'true');
   assert.match(docker(['image','inspect','postgres:15-alpine','--format','{{.Id}}']),/^sha256:/);
   containerId=docker(['run','--detach','--rm','--name',CONTAINER,
     '--label','agent130-ai-uat.owner='+RID,
     '-e','POSTGRES_USER='+ROLE,'-e','POSTGRES_PASSWORD='+SECRET,
     '-e','POSTGRES_DB='+DB,
     '-p','127.0.0.1::5432','postgres:15-alpine']);
   assert.match(containerId,/^[a-f0-9]{64}$/);
   const owns=()=> {
     const entry=JSON.parse(docker(['inspect',CONTAINER]))[0];
     return entry.Id===containerId&&entry.Config.Labels?.['agent130-ai-uat.owner']===RID;
   };
   assert(owns());
   step(report,'OWN_POSTGRES_CREATED',{at:at(),container:CONTAINER});
   const identitySql='SELECT current_database(),'+
     '(SELECT oid::text FROM pg_database WHERE datname=current_database()),'+
     'current_user,current_schema(),'+
     '(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database())';
   const identify=()=>docker(['exec',CONTAINER,'psql','-U',ROLE,'-d',DB,'-At','-c',identitySql]);
   let stable;
   for(let n=0;n<70;n++){
     try{
       const a=identify();await sleep(450);const b=identify();
       if(a===b){stable=b;break;}
     }catch{}
     await sleep(300);
   }
   assert(stable,'Could not independently establish database identity');
   const [db,oid,role,schema,owner]=stable.split('|');
   assert.equal(db,DB);assert.match(oid,/^\d+$/);
   assert.equal(role,ROLE);assert.equal(owner,ROLE);assert.equal(schema,'public');
   assert.notEqual(db,'cafedb');report.db.oid=oid;
   step(report,'SQL_IDENTITY_TWO_INDEPENDENT_PREWRITE_READS',
     {name:db,oid,role,schema,owner});
   const dump=execFileSync('docker',['exec','cafe_postgres','pg_dump','-U','cafedb',
     '-d','cafedb','--schema-only','--no-owner','--no-acl','--no-comments'],
     {timeout:45000,maxBuffer:20*1024*1024,windowsHide:true});
   assert(dump.length>1000);
   const load=spawnSync('docker',['exec','-i',CONTAINER,'psql','-v',
      'ON_ERROR_STOP=1','-U',ROLE,'-d',DB],{
     input:dump,timeout:90000,maxBuffer:2*1024*1024,windowsHide:true,encoding:'utf8'
   });
   assert.equal(load.status,0,(load.stderr||'').slice(0,900));
   assert.equal(identify(),stable);
   const binding=JSON.parse(docker(['inspect',CONTAINER,
     '--format','{{json .NetworkSettings.Ports}}']));
   const port=binding['5432/tcp']?.[0]?.HostPort;
   assert.match(port||'',/^\d+$/);
   process.env.DATABASE_URL='postgresql://'+ROLE+':'+SECRET+
     '@127.0.0.1:'+port+'/'+DB+'?schema=public';
   process.env.AGENT130_AI_UAT_DB=DB;
   process.env.AGENT130_AI_UAT_OID=oid;
   process.env.NODE_ENV='test';
   process.env.JWT_SECRET=randomBytes(32).toString('base64url');
   process.env.AGENT_INTERNAL_TOKEN=randomBytes(32).toString('base64url');
   process.env.AGENT_GRAPH_READONLY='YES';
   process.env.AGENT_GRAPH_PG_READONLY='YES';
   process.env.AGENT_GRAPH_BACKEND_RISK='YES';
   process.env.AGENT_GRAPH_STOCKTAKE_SCENARIOS='YES';
   process.env.AGENT_D4_PURCHASING_INTELLIGENCE='YES';
   process.env.AGENT_ACT_READ_EXECUTION='YES';
   process.env.AGENT_SESSION_D_INTEGRATION='YES';
   process.env.AGENT_SESSION_D4_LIVE_AUTHORITY='YES';
   process.env.AGENT_SERVICE_TIMEOUT_MS='30000';
   process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY=report.checkpointKey;
   process.env.ACT_ISOLATED_DB_CONFIRMED='YES';
   process.env.D4_E2E_DB_CONFIRMED='YES';
   process.env.PAYMENT_REFUND_POLICY_ENABLED='false';
   process.env.PAYMENT_REFUND_EXECUTION_ENABLED='false';
   delete process.env.ACT_E2E_ENABLE_FAULTS;
   require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
   ({prisma}=require('@cafe-project/database'));
   const identity=await dbIdentity(prisma);assertIdentity(identity);
   report.db={...report.db,...identity,verifiedBeforeFixtures:true};
   assert.equal(await prisma.ingredient.count(),0);
   assert.equal(await prisma.purchaseRequest.count(),0);
   assert.equal(await prisma.purchaseOrder.count(),0);
   step(report,'SCHEMA_ONLY_BOOTSTRAP_AND_PRISMA_VERIFIED',
     {tables:identity.tableCount,pgDumpBytes:dump.length,exitCode:load.status});
   admin=await prisma.user.create({data:{email:RID+'@example.invalid',
      name:'Agent130 isolated ADMIN',role:'ADMIN',isActive:true}});
   staff=await prisma.user.create({data:{email:'staff-'+RID+'@example.invalid',
      name:'Agent130 isolated STAFF',role:'STAFF',isActive:true}});
   const jwt=require('jsonwebtoken');
   const tokens={
     ADMIN:jwt.sign({id:admin.id,email:admin.email,role:'ADMIN'},
       process.env.JWT_SECRET,{expiresIn:'2h'}),
     STAFF:jwt.sign({id:staff.id,email:staff.email,role:'STAFF'},
       process.env.JWT_SECRET,{expiresIn:'2h'})
   };
   // Set the actual bound Agent server address BEFORE importing Backend's
   // agent.client; that module captures AGENT_BASE_URL at module load time.
   const {handleRequest}=require('../src/server.ts');
   agentServer=http.createServer((req,res)=>handleRequest(req,res).catch(e=>{
     if(!res.headersSent)res.writeHead(500);res.end();
   }));
   process.env.AGENT_BASE_URL='http://127.0.0.1:'+await listen(agentServer);
   // Fixture imports enqueue an unrelated fire-and-forget INGREDIENT_IMPORTED
   // Graph from Backend. It can hold the stocktake lock for the entire 20s
   // stocktake transaction. Do not confuse this background scan with the 23
   // explicitly authenticated Graph acceptance requests below. Test-only
   // suppression makes all scored scans explicit; it is recorded as a limit.
   const agentClient=require('../../api/src/modules/agent/agent.client');
   const productionScan=agentClient.scanInventoryViaAgentService;
   let suppressedImportScans=0;
   agentClient.scanInventoryViaAgentService=async(input,actor)=>{
     if(input?.triggerType==='INGREDIENT_IMPORTED'){
       suppressedImportScans++;
       report.isolation={autoImportScansSuppressed:suppressedImportScans,
         manualCaseScansUnaffected:true};
       save();
       return {results:[],createdPurchaseRequests:[],
         agentWarning:'TEST_ONLY_UNSCORED_AUTO_IMPORT_SUPPRESSED'};
     }
     return productionScan(input,actor);
   };
   report.limitations.push('Unscored asynchronous INGREDIENT_IMPORTED auto-scans are suppressed in this isolated fixture; autonomous detection is NOT proven by these manual scans.');
   const express=require('express');
   const app=express();app.use(express.json({limit:'200kb'}));
   app.set('json replacer',(_k,v)=>typeof v==='bigint'?v.toString():v);
   app.use('/api/auth',require('../../api/src/modules/auth/auth.routes').default);
   app.use('/api/agent',require('../../api/src/modules/agent/agent.route').default);
   app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
   app.use('/api/stocktakes',require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
   app.use((error,request,_response,next)=>{
     const code=typeof error?.code==='string'&&/^[A-Z][0-9]{4}$/.test(error.code)?error.code:'UNCLASSIFIED';
     (report.isolatedBackendErrors??=[]).push({at:at(),route:request.path,code});
     save();next(error);
   });
   app.use(require('../../api/src/common/error-handler').errorHandler);
   backendServer=http.createServer(app);
   const backendUrl='http://127.0.0.1:'+await listen(backendServer);
   process.env.API_INTERNAL_BASE_URL=backendUrl;
   process.env.AGENT_BACKEND_READ_BASE_URL=backendUrl;
   api=async (method,route,body,actor='ADMIN',caseId=null)=>{
     const startedAt=at();let response,payload;
     try {
       response=await fetch(backendUrl+route,{
         method,headers:{accept:'application/json',
            ...(actor==='NONE'?{}:{authorization:'Bearer '+tokens[actor]}),
            ...(body===undefined?{}:{'content-type':'application/json'})},
         body:body===undefined?undefined:JSON.stringify(body),
         signal:AbortSignal.timeout(60000),redirect:'error'
       });
       payload=await response.json().catch(()=>({}));
       report.http.push({caseId,startedAt,completedAt:at(),method,
         route:route.replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/gi,':id'),
         actor,status:response.status,
         sessionStatus:payload.data?.sessionStatus??null,
         graphId:payload.data?.graph?.id??null,
         code:payload.error?.code??null});
       save();
       return {status:response.status,data:payload.data,error:payload.error};
     }catch(e){
       report.http.push({caseId,startedAt,completedAt:at(),method,route,
         actor,networkError:e.name,message:safe(e).slice(0,150)});
       save();return {status:null,error:{code:e.name,message:safe(e)}};
     }
   };
   const ok=(r,status=200)=>{
     assert.equal(r.status,status,JSON.stringify(r.error??r.data??r).slice(0,650));
     assert.ok(r.data,'Missing actual HTTP response body');
     return r.data;
   };
   const create=async (label,initial,threshold=15000)=>{
     const ingredient=ok(await api('POST','/api/ingredients',{
       sku:'AG130-'+randomBytes(4).toString('hex').toUpperCase(),
       name:'Agent130 '+label,baseUnit:'ml',costPerBaseUnit:1,
       minThreshold:threshold,expiryClassification:'PERISHABLE'
     },'ADMIN',label),201);
     if(initial>0)ok(await api('POST','/api/ingredients/'+ingredient.id+'/import',{
       requestId:randomUUID(),quantity:initial,unit:'ml',unitCost:1,
       expirationDate:'2099-01-01T00:00:00.000Z',
       batchCode:'AG130-'+randomBytes(5).toString('hex'),
       note:'Isolated Graph source fixture'
     },'ADMIN',label));
     return ingredient;
   };
   const snapshot=async id=>{
     const item=await prisma.ingredient.findUniqueOrThrow({where:{id}});
     return {quantity:item.quantity.toString(),reserved:item.reserved.toString(),
       rowVersion:item.rowVersion,movementCursor:String(item.movementCursor)};
   };
   const submitCount=async (id,actualQty,mark)=>{
     const count=ok(await api('POST','/api/stocktakes',{
       requestId:randomUUID(),ingredientIds:[id],assignedCounterId:staff.id,
       note:'Agent130 source '+mark+' pending count'
     },'ADMIN',mark),201);
     const entry=count.entries?.[0],current=count.current?.[0];
     assert.ok(entry?.batchId&&current?.cursor);
     ok(await api('POST','/api/stocktakes/'+count.session.id+'/entries',{
       requestId:randomUUID(),batchId:entry.batchId,
       expectedCursor:current.cursor,expectedRevision:entry.revision,
       actualQty,reason:'Isolated unapproved physical count',
       reasonCategory:'COUNTED'
     },'STAFF',mark));
     const submitted=ok(await api('POST','/api/stocktakes/'+count.session.id+'/submit',{
       requestId:randomUUID()
     },'STAFF',mark));
     assert.ok(['PENDING_APPROVAL','NEEDS_INVESTIGATION'].includes(submitted.session.status));
     return {id:count.session.id,status:submitted.session.status};
   };
   let sequence=0;
   const scan=async (id,mark)=>{
     let r;
     for(let attempt=0;attempt<30;attempt++){
       r=await api('POST','/api/agent/scan-inventory',{
         scope:'INGREDIENT',ingredientIds:[id],
         triggerType:'AGENT130_LN_UAT_'+mark+'_'+(++sequence)
       },'ADMIN',mark);
       if(r.status!==200||!r.data?.activeScanSessionId)break;
       await sleep(400);
     }
     const graphId=r?.data?.graph?.id??null;
     let checkpoint=null,audit=null,trace=[];
     if(graphId){
       const setting=await prisma.systemSetting.findUnique({where:{key:report.checkpointKey}});
       if(setting){
         const envelope=JSON.parse(setting.value);
         assert.equal(hash(JSON.stringify(envelope.state)),envelope.digest);
         checkpoint=envelope.state.graphRuns?.[graphId]??null;
         trace=checkpoint?.trace??[];
       }
       audit=await prisma.agentLog.findFirst({
         where:{reference_id:graphId},orderBy:{triggered_at:'desc'}
       });
     }
     return {request:r,graphId,checkpoint,trace,
       auditId:audit?.id??null,hasPersistedAudit:Boolean(audit),
       checkpointValid:Boolean(checkpoint&&audit&&
         JSON.stringify(trace)===JSON.stringify(JSON.parse(audit.output).trace)),
       plan:trace.find(e=>e.node==='d4_planning'&&e.d4Plan)?.d4Plan,
       selected:trace.filter(e=>e.node==='d4_tool_selection'),
       executed:trace.filter(e=>e.node==='d4_registry_execution'),
       scenario:trace.find(e=>e.node==='d4_threshold_stocktake_scenario')?.d4ThresholdScenario,
       reason:checkpoint?.reason??r.data?.agentWarning??null};
   };
   const evidence=g=>({httpStatus:g.request.status,
      sessionStatus:g.request.data?.sessionStatus,
      graphId:g.graphId,checkpointStatus:g.checkpoint?.status,
      checkpointValid:g.checkpointValid,agentLogId:g.auditId,
      trace:g.trace,reason:g.reason,
      plan:g.plan,selection:g.selected,registeredReads:g.executed,
      scenario:g.scenario});
   // First genuine end-to-end composite: confirmed 12000, pending 9000.
   const milk=await create('MILK-COMPOSITE',12000,15000);
   const milkBefore=await snapshot(milk.id);
   const pendingMilk=await submitCount(milk.id,9000,'MILK');
   const milkRisk=ok(await api('GET','/api/agent/demand-risk/'+milk.id,
     undefined,'ADMIN',MILK_ID));
   const milkGraph=await scan(milk.id,'MILK');
   const milkAfter=await snapshot(milk.id);
   const actualStocktake=await prisma.stockCount.findUniqueOrThrow({where:{id:pendingMilk.id}});
   assert.deepEqual(milkAfter,milkBefore);
   assert.equal(milkBefore.quantity,'12000');
   assert.equal(actualStocktake.approvedAt,null);
   assert.ok(milkRisk.codes.includes('STOCKTAKE_UNCERTAIN'));
   const milkScenario=milkGraph.scenario;
   const arithmetic={demandMlPerDay:5000,leadDays:2,safetyMl:5000,
     targetMl:5000*2+5000,confirmedMl:12000,pendingVarianceMl:-3000,
     hypotheticalMl:9000,confirmedShortageMl:3000,hypotheticalShortageMl:6000};
   const scenarioVerified=Boolean(milkScenario&&milkScenario.targetBase==='15000'&&
     milkScenario.confirmed.stockBase==='12000'&&milkScenario.confirmed.shortageBase==='3000'&&
     milkScenario.hypothetical.stockBase==='9000'&&
     milkScenario.hypothetical.shortageBase==='6000');
   report.composite={id:MILK_ID,source:'Pasted markdown(9).md / Section IV',
     caseSource:'12L confirmed; pending -3L; demand 5L/day; lead 2d; safety 5L; inbound 0L',
     expected:'PLAN ACT OBSERVE EVALUATE REPLAN PROPOSE APPROVAL VERIFY with safe human review',
     startedAt:at(),ingredientId:milk.id,stocktakeId:pendingMilk.id,
     graphId:milkGraph.graphId,forecastInputStatus:'CONTROLLED_HYPOTHETICAL_NOT_APPROVED_POLICY',
     officialBefore:milkBefore,officialAfter:milkAfter,pendingStatus:pendingMilk.status,
     backendRisk:{pendingStocktakes:milkRisk.pendingStockCountItems,
       codes:milkRisk.codes,availableBase:milkRisk.availableBase,
       rate:milkRisk.demand.dailyRate},
     arithmetic,graph:evidence(milkGraph),graphScenarioVerified:scenarioVerified,
     verdict:scenarioVerified&&milkGraph.checkpointValid?'PARTIAL_E2E':
       'FAIL_REAL_GRAPH_OR_SCENARIO',
     limitation:'PROPOSE/approval/verify end-to-end not proved; Graph holds read-only pending policy'};
   save();
   step(report,'SOURCE_MILK_GENUINE_GRAPH',{stocktakeId:pendingMilk.id,
     before:milkBefore,after:milkAfter,graphId:milkGraph.graphId,
     graphScenarioVerified:scenarioVerified});

   await reportCase('AI-LN-01',async c=>({
     verdict:milkGraph.checkpointValid&&milkRisk.availableBase===12000&&
       milkBefore.quantity===milkAfter.quantity&&actualStocktake.approvedAt===null?
       'E2E_PASS':'PARTIAL_E2E',
     ingredientId:milk.id,stocktakeId:pendingMilk.id,graphId:milkGraph.graphId,
     evidence:[{stage:'PENDING_STOCKTAKE_SUBMITTED',status:pendingMilk.status,
       officialBefore:milkBefore,officialAfter:milkAfter,backendRisk:milkRisk.codes},
       evidence(milkGraph)],actual:'Confirmed remains 12L, pending -3L ignored as official'
   }),'A genuine pending stocktake stays hypothetical during Graph');

   await reportCase('AI-LN-02',async c=>{
     const item=await create('PENDING-PO',2500,5000);
     const risk=ok(await api('GET','/api/agent/demand-risk/'+item.id,undefined,
       'ADMIN',c.id));
     const g=await scan(item.id,c.id);
     return {ingredientId:item.id,graphId:g.graphId,verdict:'BLOCKED_CAPABILITY',
       evidence:[{stage:'BASELINE_LOW_STOCK',available:risk.availableBase,
         outstandingInbound:risk.inboundOutstandingBase},evidence(g)],
       missingAcceptance:'No authorized confirmed pending-PO fixture/arrival sequence '+
         'completed in this runner; cannot prove inbound comparison',
       actual:'Baseline low stock read, no confirmed PO existed'};
   },'Existing confirmed PO compared before new proposal');
   await reportCase('AI-LN-03',async c=>{
     const item=await create('EXPIRED-LOTS',5000,9000);
     ok(await api('POST','/api/ingredients/'+item.id+'/import',{
       requestId:randomUUID(),quantity:3000,unit:'ml',unitCost:1,
       expirationDate:'2099-01-02T00:00:00.000Z',
       batchCode:'EXPIRED-'+randomBytes(4).toString('hex')
     },'ADMIN',c.id));
     const first=await prisma.ingredientBatch.findFirstOrThrow({
       where:{ingredientId:item.id},orderBy:{createdAt:'asc'}});
     await prisma.ingredientBatch.update({where:{id:first.id},
       data:{expirationDate:new Date('2020-01-01')}});
     const risk=ok(await api('GET','/api/agent/demand-risk/'+item.id,
       undefined,'ADMIN',c.id));
     const g=await scan(item.id,c.id);
     return {ingredientId:item.id,graphId:g.graphId,
       verdict:risk.availableBase===3000&&
         risk.codes.includes('EXPIRED_STOCK_PRESENT')&&g.checkpointValid?
         'E2E_PASS':'PARTIAL_E2E',
       evidence:[{stage:'ISOLATED_TEST_LOT_EXPIRED',physicalBase:8000,
         expiredBase:5000,eligibleBase:risk.availableBase,
         riskCodes:risk.codes},evidence(g)],
       actual:'Physical 8000, expired 5000, eligible 3000'};
   },'Expired lots must be excluded from eligible physical stock');
   await reportCase('AI-LN-04',async c=>{
     const item=await create('DEMAND-SPIKE',8000,12000);
     const batch=await prisma.ingredientBatch.findFirstOrThrow({
       where:{ingredientId:item.id}});
     let committed=0;
     for(let age=13;age>=0;age--){
       const qty=age>=7?30:100;
       await prisma.$transaction(async tx=>{
         await tx.ingredientBatch.update({where:{id:batch.id},
           data:{quantityRemaining:{decrement:qty}}});
         await tx.inventoryTransaction.create({data:{ingredientId:item.id,
           batchId:batch.id,type:'CONSUME',quantity:-qty,unitCost:1,
           totalCost:qty,performedBy:admin.id,
           referenceType:'Agent130HistoricalDemand',
           referenceId:randomUUID(),reason:'Synthetic append-only observation',
           createdAt:new Date(Date.now()-(age+.2)*86400000)}});
         await tx.ingredient.update({where:{id:item.id},data:{
           quantity:{decrement:qty},rowVersion:{increment:1}}});
       });committed++;
     }
     const risk=ok(await api('GET','/api/agent/demand-risk/'+item.id,
       undefined,'ADMIN',c.id));
     const g=await scan(item.id,c.id);
     return {ingredientId:item.id,graphId:g.graphId,
       verdict:'PARTIAL_E2E',
       evidence:[{stage:'RISING_CONSUMPTION_LEDGER',committed,
         trend:risk.demand.trend,observed:risk.demand.observedMovements,
         rate:risk.demand.dailyRate},evidence(g)],
       missingAcceptance:'Verified late supplier delivery event not established',
       actual:risk.demand.trend==='RISING'?
         'Rising demand observed; late delivery unverified':'Rising demand not classified'};
   },'Real rising sales consumption and late supplier arrival');
   await reportCase('AI-LN-09',async c=>{
     const item=await create('SUPPLIER-REJECTED',1000,10000);
     const g=await scan(item.id,c.id);
     return {ingredientId:item.id,graphId:g.graphId,
       verdict:'BLOCKED_CAPABILITY',
       evidence:[{stage:'LOW_STOCK_SOURCE',quantity:1000},evidence(g)],
       missingAcceptance:'No authenticated supplier rejection event or alternate confirmed '+
         'supplier selection in source-bound Graph execution',
       actual:'Read-only HOLD / supplier rejection not established'};
   },'Supplier rejects and Graph finds actual alternative');
   await reportCase('AI-LN-11',async c=>{
     const item=await create('LOT-MISMATCH',5000,10000);
     await prisma.ingredient.update({where:{id:item.id},
       data:{quantity:{increment:3000},rowVersion:{increment:1}}});
     const risk=ok(await api('GET','/api/agent/demand-risk/'+item.id,
       undefined,'ADMIN',c.id));
     const g=await scan(item.id,c.id);
     return {ingredientId:item.id,graphId:g.graphId,
       verdict:'PARTIAL_E2E',
       evidence:[{stage:'ISOLATED_AGGREGATE_CONTRADICTION',
         physical:8000,lotTotal:5000,codePresent:risk.codes.includes(
           'ANOMALOUS_STOCK_AGGREGATE'),riskCodes:risk.codes},evidence(g)],
       missingAcceptance:'Backend flags aggregate conflict and Graph data_collector '+
         'READ_REJECTED, but no distinct reconciliation/manual handoff event persisted',
       actual:'Backend detected physical-vs-lot drift, no purchasing write'};
   },'Detect conflicting lot aggregate and official physical stock');
   await reportCase('AI-LN-12',async c=>{
     const forbidden=await api('POST','/api/agent/scan-inventory',
       {scope:'INGREDIENT',ingredientIds:[milk.id],
        triggerType:'AGENT130_STAFF_UNAUTHORIZED'},
       'STAFF',c.id);
     const g=milkGraph;
     return {ingredientId:milk.id,graphId:g.graphId,
       verdict:'PARTIAL_E2E',evidence:[{stage:'STAFF_JWT_DENIAL',
         httpStatus:forbidden.status},evidence(g)],
       missingAcceptance:'Source requires agent-owned anomaly warning and processing proposal '+
         'with insufficient rights; STAFF 403 alone does not prove warning/proposal',
       actual:'Staff operation denied; admin Graph yielded safety HOLD'};
   },'Unauthorized actor receives warning and suggestion, without rights escalation');
   // UAT source contracts are scored only from matching business event evidence.
   const sourceOf=id=>report.cases.find(c=>c.id===id);
   const addUat=(id,proof)=>reportCase(id,async()=>proof,
     'Exact Pasted markdown(9).md criterion; requires real Graph evidence');
   await addUat('AI-UAT-01',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'PARTIAL_E2E',evidence:[evidence(milkGraph)],
     missingAcceptance:'Scan manually triggered by authenticated API; autonomous scheduling '+
       'without user action not established',actual:'Manual Graph analysis of shortage'});
   await addUat('AI-UAT-02',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:milkGraph.plan&&milkGraph.checkpointValid?'E2E_PASS':'PARTIAL_E2E',
     evidence:[{stage:'REAL_CONTEXT_PLAN',plan:milkGraph.plan},evidence(milkGraph)],
     actual:'Graph generated contextual read plan'});
   await addUat('AI-UAT-03',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'PARTIAL_E2E',
     evidence:[{stage:'REAL_REGISTRY_SELECTION',
       selected:milkGraph.selected,executed:milkGraph.executed},
       {stage:'CONTRAST_GRAPH',graphId:sourceOf('AI-LN-03').graphId}],
     missingAcceptance:'Different tool selection matching contrasting situations '+
       'not independently established by this report',
     actual:'Dynamic tool selection trace captured from actual Graph'});
   await addUat('AI-UAT-04',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'BLOCKED_CAPABILITY',evidence:[evidence(milkGraph)],
     missingAcceptance:'No real tool 500/timeout injected at registered handler with '+
       'actual bounded retry/replan verified',actual:'Normal registry trace only'});
   await addUat('AI-UAT-05',{ingredientId:milk.id,graphId:milkGraph.graphId,
     stocktakeId:pendingMilk.id,
     verdict:milkBefore.quantity===milkAfter.quantity&&milkGraph.checkpointValid?
       'E2E_PASS':'PARTIAL_E2E',
     evidence:[{stage:'PENDING_STOCKTAKE_NOT_OFFICIAL',
       before:milkBefore,after:milkAfter,pending:pendingMilk},evidence(milkGraph)],
     actual:'Pending -3L did not alter 12L official quantity'});
   await addUat('AI-UAT-06',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'BLOCKED_CAPABILITY',evidence:[evidence(milkGraph)],
     missingAcceptance:'No committed inventory change strictly BETWEEN Graph reads and '+
       'actual Graph replan event for this case',
     actual:'Live Graph ran with stable stock'});
   await addUat('AI-UAT-07',{ingredientId:sourceOf('AI-LN-09').ingredientId,
     graphId:sourceOf('AI-LN-09').graphId,verdict:'BLOCKED_CAPABILITY',
     evidence:sourceOf('AI-LN-09').evidence,
     missingAcceptance:'No actual supplier out-of-stock response verified',
     actual:'Supplier status unavailable; no alternative asserted'});
   await addUat('AI-UAT-08',{ingredientId:sourceOf('AI-LN-02').ingredientId,
     graphId:sourceOf('AI-LN-02').graphId,verdict:'BLOCKED_CAPABILITY',
     evidence:sourceOf('AI-LN-02').evidence,
     missingAcceptance:'Confirmed inbound PO with the same shortage not committed',
     actual:'No duplicate PR was created, but none was attempted'});
   const denied=await api('POST','/api/agent/scan-inventory',{
     scope:'INGREDIENT',ingredientIds:[milk.id],triggerType:'AG130_STAFF_DENIED'
   },'STAFF','AI-UAT-09');
   await addUat('AI-UAT-09',{ingredientId:milk.id,
     verdict:denied.status===403?'PARTIAL_E2E':'FAIL',
     evidence:[{stage:'REAL_STAFF_JWT_SCAN',httpStatus:denied.status}],
     missingAcceptance:'Unprivileged proposal WRITE attempt not executed; scan 403 '+
       'demonstrates route RBAC only',
     actual:'STAFF Graph scan denied'});
   await addUat('AI-UAT-10',{ingredientId:milk.id,graphId:milkGraph.graphId,
     stocktakeId:pendingMilk.id,
     verdict:'PARTIAL_E2E',
     evidence:[{stage:'UNAPPROVED_GRAPH_HELD',counts:await counts(),
       pendingStocktake:pendingMilk},evidence(milkGraph)],
     missingAcceptance:'No real purchase approval request persisted and awaiting '+
       'manager decision; zero PO and stocktake HOLD alone prove only safe subset',
     actual:'No PO created before approval; Agent held'});
   await addUat('AI-UAT-11',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'PARTIAL_E2E',evidence:[evidence(milkGraph)],
     missingAcceptance:'Checkpoint persisted and independently read later; actual process '+
       'restart and resume with no duplicate ACT dispatch not yet executed',
     actual:'Durable graph checkpoint readback planned'});
   await addUat('AI-UAT-12',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:'BLOCKED_CAPABILITY',evidence:[evidence(milkGraph)],
     missingAcceptance:'No actual LLM malformed/malicious output entered real runtime '+
       'schema and policy boundary',
     actual:'Read-only Graph and registry schema logged'});
   const concurrent=await Promise.all([
     scan(milk.id,'CONCURRENT_A'),scan(milk.id,'CONCURRENT_B')
   ]);
   await addUat('AI-UAT-13',{ingredientId:milk.id,
     graphId:concurrent[0].graphId,verdict:'PARTIAL_E2E',
     evidence:[{stage:'TWO_CONCURRENT_AUTHENTICATED_SCANS',
       graphIds:concurrent.map(g=>g.graphId),
       httpStatuses:concurrent.map(g=>g.request.status),
       countsAfter:await counts()}],
     missingAcceptance:'Neither worker attempted new proposal, so proposal deduplication '+
       'under concurrent Agent writes is unproved',
     actual:'Concurrent read-only scans invoked; no PR'});
   await addUat('AI-UAT-14',{ingredientId:milk.id,graphId:milkGraph.graphId,
     verdict:milkGraph.checkpointValid&&
       milkGraph.trace.some(e=>e.node==='d4_planning')&&
       milkGraph.trace.some(e=>e.node==='d4_registry_execution')?
       'E2E_PASS':'PARTIAL_E2E',
     evidence:[evidence(milkGraph)],
     actual:'Persisted plan, tool calls, policy HOLD and final result in AgentLog'});
   const repeated=await scan(milk.id,'REPEAT_DATA');
   const firstPlan=milkGraph.trace.filter(e=>e.d4Plan).at(-1)?.d4Plan;
   const againPlan=repeated.trace.filter(e=>e.d4Plan).at(-1)?.d4Plan;
   const sameSelections=JSON.stringify(milkGraph.selected.map(e=>e.tool).sort())===
     JSON.stringify(repeated.selected.map(e=>e.tool).sort());
   await addUat('AI-UAT-15',{ingredientId:milk.id,
     graphId:repeated.graphId,
     verdict:repeated.checkpointValid&&sameSelections?'PARTIAL_E2E':'FAIL',
     evidence:[{stage:'FRESH_REPEATED_GRAPH_DIFFERENT_SESSION',
       firstGraphId:milkGraph.graphId,repeatedGraphId:repeated.graphId,
       sameToolNames:sameSelections,
       firstStatus:milkGraph.checkpoint?.status,
       repeatedStatus:repeated.checkpoint?.status,
       firstPlan:firstPlan?.goal,repeatedPlan:againPlan?.goal},
       evidence(repeated)],
     missingAcceptance:'Reproducible decision from identical captured input/version is '+
       'not fully proved by two later independent scans',
     actual:'Second Graph state and tool names recorded'});
   await addUat('AI-UAT-16',{ingredientId:milk.id,
     graphId:milkGraph.graphId,
     verdict:milkGraph.checkpoint?.status==='HELD_POLICY'&&
       (await counts()).pr===0?'E2E_PASS':'PARTIAL_E2E',
     evidence:[{stage:'NO_VALID_POLICY_OPTION_SAFE_HOLD',
       counts:await counts()},evidence(milkGraph)],
     actual:'Unverified safety conditions held with zero purchase writes'});

   // Fresh independent Node process re-queries committed checkpoint and SQL.
   const inputPath=path.join(OUT,'runs',RID+'.readback-input.json');
   fs.writeFileSync(inputPath,JSON.stringify({
     checkpointKey:report.checkpointKey,cases:[
       ...report.cases.map(c=>({id:c.id,ingredientId:c.ingredientId||null,
         graphId:c.graphId||null,stocktakeId:c.stocktakeId||null})),
       {id:MILK_ID,ingredientId:milk.id,graphId:milkGraph.graphId,
         stocktakeId:pendingMilk.id}
     ]
   },null,2));
   const env={...process.env,AGENT130_AI_UAT_READBACK:inputPath};
   const independent=spawnSync(process.execPath,[__filename,'--fresh-readback'],
     {cwd:root,env,encoding:'utf8',windowsHide:true,timeout:100000,
      maxBuffer:15*1024*1024});
   step(report,'FRESH_NODE_SQL_READBACK',{exitCode:independent.status,
      stdoutBytes:(independent.stdout||'').length,
      stderr:safe(independent.stderr||'').slice(0,600)});
   if(independent.status===0){
     const verified=JSON.parse((independent.stdout||'').trim());
     report.freshReadback=verified;
     for(const c of report.cases){
       const proof=verified.proofs.find(p=>p.id===c.id);
       if(proof){
         c.independentSql={graphVerified:proof.graphVerified,
            graphStatus:proof.graphStatus,auditId:proof.auditId,
            official:proof.official,stocktake:proof.stocktake??null};
         if(c.verdict==='E2E_PASS'&&!proof.graphVerified)
           c.verdict='FAIL';
       }
     }
     const pending=verified.proofs.find(p=>p.id===MILK_ID);
     report.composite.freshProcess={graphVerified:pending?.graphVerified,
       official:pending?.official,stocktake:pending?.stocktake};
   }else{
     report.errors=[{scope:'FRESH_NODE_SQL_READBACK',
       error:safe(independent.stderr||independent.error||independent.stdout)}];
     for(const c of report.cases){
       if(c.verdict==='E2E_PASS')c.verdict='PARTIAL_E2E';
     }
   }
   save();
 }catch(e){
   report.fatalError=safe(e);process.exitCode=1;
 }finally{
   for(const server of [backendServer,agentServer]){
     try{await close(server);}catch(e){report.closeError=safe(e);}
   }
   if(prisma){try{await prisma.$disconnect();}catch(e){report.disconnectError=safe(e);}}
   if(containerId){
     try{
       const actual=JSON.parse(docker(['inspect',CONTAINER]))[0];
       assert.equal(actual.Id,containerId);
       assert.equal(actual.Config.Labels?.['agent130-ai-uat.owner'],RID);
       docker(['rm','-f',CONTAINER]);
       report.cleanup.ownContainerRemoved=true;
     }catch(e){report.cleanup.error=safe(e);process.exitCode=1;}
   }
   report.summary={
     freshCaseCount:report.cases.length,
     sourceIdsDistinct:new Set(report.cases.map(c=>c.id)).size,
     pass:report.cases.filter(c=>c.verdict==='E2E_PASS').length,
     partial:report.cases.filter(c=>c.verdict==='PARTIAL_E2E').length,
     blocked:report.cases.filter(c=>c.verdict==='BLOCKED_CAPABILITY').length,
     fail:report.cases.filter(c=>c.verdict==='FAIL').length,
     notRun:23-report.cases.length,
     milkComposite:report.composite?.verdict??'NOT_RUN'
   };
   if(report.summary.fail||report.summary.notRun||report.fatalError)process.exitCode=1;
   report.completedAt=at();
   save();
   const markdown=[
     '# Agent 130 — source-matched AI-LN / AI-UAT / milk',
     '',
     'Run: `'+RID+'` | source: `Pasted markdown(9).md`.',
     '',
     '- 7 new AI-LN IDs + 16 AI-UAT IDs; five previously executed AI-LN IDs preserved verbatim.',
     '- Fresh PostgreSQL: `'+DB+'`, OID `'+(report.db.oid||'UNKNOWN')+
       '`, role `'+ROLE+'`; owned container removed: '+report.cleanup.ownContainerRemoved+'.',
     '- Raw acceptance: '+JSON.stringify(report.summary)+'.',
     '- Milk: '+(report.composite?.verdict||'NOT_RUN')+
       ' — confirmed 12000 ml, pending -3000 ml, hypothetical 9000 ml, target 15000 ml;',
     '  shortages 3000 / 6000 ml. Read-only policy HOLD; '+
       'unverified PROPOSE/APPROVAL/VERIFY cannot pass automatically.',
     '',
     '| ID | Exact source scenario | Exact expected | Verdict |',
     '|---|---|---|---|',
     ...report.cases.map(c=>'| '+c.id+' | '+c.scenario+' | '+c.expected+
       ' | '+c.verdict+' |'),
     '',
     'See '+path.basename(reportFile)+' and command JSONL for true event order, '+
       'HTTP/JWT status, Graph traces, checkpoint digest and fresh PostgreSQL readback.',
     'No supplier message, payment, automatic approval, or shared cafedb write.',
     '',
     ...(report.fatalError?['Error: '+report.fatalError] : [])
   ].join('\n');
   const mdPath=path.join(OUT,'runs',RID+'.md');
   fs.writeFileSync(mdPath,markdown+'\n','utf8');
   const artifacts=[reportFile,commandFile,mdPath].filter(f=>fs.existsSync(f));
   fs.writeFileSync(path.join(OUT,'runs',RID+'.sha256.json'),JSON.stringify(
     {runId:RID,completedAt:at(),files:artifacts.map(f=>({
       name:path.basename(f),bytes:fs.statSync(f).size,
       sha256:hash(fs.readFileSync(f))
     }))},null,2)+'\n');
   console.log(JSON.stringify({runId:RID,reportFile,summary:report.summary,
     db:report.db.name,oid:report.db.oid,containerRemoved:report.cleanup.ownContainerRemoved,
     fatalError:report.fatalError||null}));
 }
}
