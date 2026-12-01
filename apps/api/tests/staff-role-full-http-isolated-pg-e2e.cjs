'use strict';
// Standalone P1 fixture: NOT included in npm test. No source or shared DB writes.
// Opt-in STAFF_P1_ISOLATED_E2E=YES + STAFF_P1_SCHEMA_READ_APPROVED=YES.
// Authenticated STAFF HTTP, fresh test-owned Docker PostgreSQL and separate readback process.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {randomBytes,randomUUID}=require('node:crypto');
const {execFileSync,spawnSync,spawn}=require('node:child_process');
const ROOT=path.resolve(fs.realpathSync(path.resolve(__dirname,'../src')),'../../..');
const REPORT='D:/KLTN/cafe-project-artifacts/reports/staff-access-audit';
const HEX=randomBytes(5).toString('hex'),RUN='staff-p1-'+HEX;
const DB='staffp1_'+HEX,CONTAINER='staffp1-pg-'+HEX,ROLE='staffp1_owner';
const LABEL='cafe.staffp1.owner';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const safe=e=>String(e?.stack||e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi,'[DB_URL_REDACTED]').replace(/Bearer\s+\S+/gi,'Bearer [REDACTED]').slice(0,800);
function docker(args,other={}){
 return execFileSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:other.timeout||60000,
 maxBuffer:other.maxBuffer||22000000,stdio:['ignore','pipe','pipe']}).trim();
}
const report={run:RUN,db:{name:DB,container:CONTAINER,role:ROLE,oid:null},startedAt:new Date().toISOString(),
 scenarios:Object.fromEntries(['IMPORT','WASTE','STOCKTAKE','ORDER_STATUS','MANUAL_CASH_PAYMENT','PO_RECEIPT'].map(x=>[x,{status:'NOT_RUN'}])),
 observations:[],sharedDbWrites:false};
const reportFile=path.join(REPORT,'STAFF-P1-ISOLATED-'+RUN+'.json');
function save(){fs.mkdirSync(REPORT,{recursive:true});fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');}
function note(key,data){report.observations.push({key,...data});save();}
function mark(name,status,details={}){report.scenarios[name]={status,...details};save();}
function owns(id){
 try{const [o]=JSON.parse(docker(['inspect',CONTAINER]));
 return o?.Id===id&&o?.Config?.Labels?.[LABEL]===RUN&&o?.State?.Running===true&&o?.Config?.Image==='postgres:15-alpine';}
 catch{return false;}
}
const sqlIdentity="SELECT current_database(),(SELECT oid::text FROM pg_database WHERE datname=current_database()),current_user,(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),current_schema(),(SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE')";
function pgIdentity(){return docker(['exec',CONTAINER,'psql','-U',ROLE,'-d',DB,'-X','-At','-F','|','-c',sqlIdentity]).split('|');}
function assertIdentity(id,oid,empty=false){
 assert.equal(id.length,6);assert.equal(id[0],DB);assert.notEqual(id[0],'cafedb');
 assert.match(id[1],/^\d+$/);if(oid)assert.equal(id[1],oid);
 assert.equal(id[2],ROLE);assert.equal(id[3],ROLE);assert.equal(id[4],'public');
 if(empty)assert.equal(id[5],'0');else assert(Number(id[5])>=45);
}
function setEnv(password,port,oid){
 assert.match(String(port),/^\d+$/);assert.match(oid,/^\d+$/);
 process.env.DATABASE_URL='postgresql://'+ROLE+':'+encodeURIComponent(password)+'@127.0.0.1:'+port+'/'+DB+'?schema=public';
 process.env.STAFF_P1_DB=DB;process.env.STAFF_P1_OID=oid;
 process.env.NODE_ENV='test';process.env.JWT_SECRET=randomBytes(32).toString('hex');
 process.env.AGENT_INTERNAL_TOKEN=randomBytes(32).toString('hex');
 process.env.AGENT_GRAPH_READONLY='YES';process.env.AGENT_GRAPH_PG_READONLY='YES';
 process.env.PAYMENT_REFUND_EXECUTION_ENABLED='false';
 process.env.ENABLE_PAYMENT_EXPIRE_CRON='false';process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL='false';
 const u=new URL(process.env.DATABASE_URL);
 assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/'+DB);assert.notEqual(u.port,'5432');
}
function registerTs(){process.chdir(ROOT);require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});}
function childGuard(){
 assert.equal(process.env.NODE_ENV,'test');
 assert.match(process.env.STAFF_P1_DB||'',/^staffp1_[a-f0-9]{10}$/);
 assert.match(process.env.STAFF_P1_OID||'',/^\d+$/);
 const u=new URL(process.env.DATABASE_URL);
 assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/'+process.env.STAFF_P1_DB);
}
async function dbGuard(prisma){
 childGuard();
 const rows=await prisma.$queryRawUnsafe("SELECT current_database() AS name,(SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,current_user AS role,(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS owner,current_schema() AS schema");
 const row=rows[0];
 assert.equal(row.name,process.env.STAFF_P1_DB);assert.equal(row.oid,process.env.STAFF_P1_OID);
 assert.equal(row.role,ROLE);assert.equal(row.owner,ROLE);assert.equal(row.schema,'public');
}
async function independent(){
 childGuard();registerTs();const {prisma}=require('@cafe-project/database');
 try{
 await dbGuard(prisma);
 const x=JSON.parse(process.env.STAFF_P1_CHECK);
 const out={scenario:x.name,independentProcess:process.pid};
 if(x.ingredientId){
  const ing=await prisma.ingredient.findUniqueOrThrow({where:{id:x.ingredientId}});
  assert.equal(Number(ing.quantity),x.quantity);out.ingredientQuantity=Number(ing.quantity);
  const lots=await prisma.ingredientBatch.count({where:{ingredientId:x.ingredientId}});
  assert(lots>0);out.lotCount=lots;
  if(x.transactionTypes)for(const type of x.transactionTypes){
   const count=await prisma.inventoryTransaction.count({where:{ingredientId:x.ingredientId,type}});
   assert(count>0,'MISSING_LEDGER_'+type);
  }
 }
 if(x.stockCountId){
  const s=await prisma.stockCount.findUniqueOrThrow({where:{id:x.stockCountId}});
  assert.equal(s.status,x.stockStatus);assert.equal(s.approvedById,null);
  const entries=await prisma.stocktakeEntry.findMany({where:{stockCountId:s.id}});
  assert(entries.some(e=>e.countedAt!==null));out.stocktakeStatus=s.status;
 }
 if(x.orderId){
  const o=await prisma.order.findUniqueOrThrow({where:{id:x.orderId}});
  assert.equal(o.status,x.orderStatus);
  if(x.paymentStatus)assert.equal(o.paymentStatus,x.paymentStatus);
  out.orderStatus=o.status;out.paymentStatus=o.paymentStatus;
  if(x.paymentStatus==='PAID'){
   assert.equal(o.paymentMethod,'CASH','NO_NON_CASH_PAYMENT_ALLOWED');
   const payments=await prisma.payment.findMany({where:{orderId:o.id},select:{method:true,status:true}});
   assert(payments.some(p=>p.method==='CASH'&&p.status==='PAID'),'CASH_PAID_PAYMENT_RECORD_MISSING');
   out.cashPaymentRecordConfirmed=true;
  }
 }
 process.stdout.write('STAFF_P1_READBACK='+JSON.stringify(out)+'\n');
 }finally{await prisma.$disconnect();}
}
async function apiChild(){
 childGuard();registerTs();
 const express=require('express'),app=express();app.use(express.json({limit:'250kb'}));
 app.set('json replacer',(_key,v)=>typeof v==='bigint'?v.toString():v);
 app.use((req,res,next)=>{
  if(/^\/api\/payments(\/|$)/.test(req.path)||/\/(send-email|retry-email|mark-paid|refunds)(\/|$)/.test(req.path))
   return res.status(403).json({success:false,message:'EXTERNAL_EFFECT_BLOCKED'});
  next();
 });
 app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
 app.use('/api/stocktakes',require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
 app.use('/api/categories',require('../../api/src/modules/category/category.route').default);
 app.use('/api/products',require('../../api/src/modules/product/product.route').default);
 app.use('/api/products',require('../../api/src/modules/recipe/recipe.route').productRecipeRoutes);
 app.use('/api/orders',require('../../api/src/modules/order/order.route').default);
 app.use('/api/purchase-orders',require('../../api/src/modules/purchase/purchase.route').purchaseOrderRoutes);
 app.get('/health',(_req,res)=>res.json({ok:true}));
 app.use(require('../../api/src/common/error-handler').errorHandler);
 const server=http.createServer(app);
 await new Promise((yes,no)=>{server.once('error',no);server.listen(Number(process.env.STAFF_P1_HTTP_PORT),'127.0.0.1',yes);});
 process.stdout.write('STAFF_P1_HTTP_READY\n');
 process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
}
async function port(){const s=http.createServer();
 await new Promise((yes,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',yes);});
 const p=s.address().port;await new Promise(yes=>s.close(yes));return p;}
async function run(){
 assert.equal(process.env.STAFF_P1_ISOLATED_E2E,'YES','EXPLICIT_TEST_OWNED_WRITE_OPT_IN_REQUIRED');
 assert.equal(process.env.STAFF_P1_SCHEMA_READ_APPROVED,'YES','SCHEMA_ONLY_SOURCE_READ_OPT_IN_REQUIRED');
 assert.match(DB,/^staffp1_[a-f0-9]{10}$/);
 assert.equal(process.env.NODE_ENV==='production',false);
 assert.match(docker(['image','inspect','postgres:15-alpine','--format','{{.Id}}']),/^sha256:/);
 assert.equal(docker(['inspect','cafe_postgres','--format','{{.State.Running}}']),'true');
 save();
 let containerId=null,created=false,prisma,backend;
 try{
  const password=randomBytes(32).toString('hex');
  containerId=docker(['run','-d','--rm','--name',CONTAINER,'--label',LABEL+'='+RUN,
   '-p','127.0.0.1::5432','-e','POSTGRES_USER='+ROLE,'-e','POSTGRES_DB='+DB,
   '-e','POSTGRES_PASSWORD='+password,'postgres:15-alpine'],{timeout:70000});
  created=true;assert.match(containerId,/^[a-f0-9]{64}$/);assert(owns(containerId));
  let stable=null;
  for(let i=0;i<90;i++){
   try{
    const a=pgIdentity();assertIdentity(a,null,true);
    await sleep(160);
    const b=pgIdentity();assertIdentity(b,a[1],true);
    if(JSON.stringify(a)===JSON.stringify(b)){stable=a;break;}
   }catch{} await sleep(350);
  }
  assert(stable,'DEDICATED_POSTGRES_IDENTITY_NOT_STABLE');
  assertIdentity(stable,null,true);
  const oid=stable[1];report.db.oid=oid;
  note('PRE_FIXTURE_IDENTITY',{name:DB,oid,role:ROLE,owner:ROLE,schema:'public',tables:0});
  // Read-only schema extraction: never pg_restore/DDL or mutate shared cafe_postgres.
  const schema=docker(['exec','cafe_postgres','pg_dump','-U','cafedb','-d','cafedb',
   '--schema-only','--no-owner','--no-acl','--no-comments'],{timeout:90000});
  assert(schema.includes('CREATE TABLE'),'SOURCE_SCHEMA_SNAPSHOT_INVALID');
  assert(owns(containerId));assertIdentity(pgIdentity(),oid,true);
  const schemaResult=spawnSync('docker',['exec','-i',CONTAINER,'psql','-U',ROLE,'-d',DB,
   '-X','-v','ON_ERROR_STOP=1'],{input:schema+'\n',encoding:'utf8',
   timeout:120000,windowsHide:true,maxBuffer:2000000});
  assert.equal(schemaResult.status,0,'DEDICATED_SCHEMA_IMPORT_FAILED '+safe(schemaResult.stderr));
  assertIdentity(pgIdentity(),oid,false);assert(owns(containerId));
  const dockerPort=docker(['port',CONTAINER,'5432/tcp']);
  assert.match(dockerPort,/^127\.0\.0\.1:\d+$/);
  setEnv(password,dockerPort.split(':')[1],oid);
  registerTs();
  ({prisma}=require('@cafe-project/database'));
  await dbGuard(prisma);
  assert.equal(await prisma.user.count(),0);assert.equal(await prisma.ingredient.count(),0);
  assert.equal(await prisma.order.count(),0);assert.equal(await prisma.purchaseOrder.count(),0);
  note('DEDICATED_SCHEMA_READY',{db:DB,oid,tables:Number(pgIdentity()[5]),portBoundToLoopback:true});
  const admin=await prisma.user.create({data:{name:'P1 fixture ADMIN',email:RUN+'-a@example.invalid',
   role:'ADMIN',isActive:true}});
  const staff=await prisma.user.create({data:{name:'P1 fixture STAFF',email:RUN+'-s@example.invalid',
   role:'STAFF',isActive:true}});
  const jwt=require('jsonwebtoken');
  const tokens={
   ADMIN:jwt.sign({id:admin.id,email:admin.email,role:'ADMIN'},process.env.JWT_SECRET,{expiresIn:'1h'}),
   STAFF:jwt.sign({id:staff.id,email:staff.email,role:'STAFF'},process.env.JWT_SECRET,{expiresIn:'1h'})
  };
  const httpPort=await port();
  backend=spawn(process.execPath,[__filename,'--http-child'],{
   cwd:ROOT,env:{...process.env,STAFF_P1_HTTP_PORT:String(httpPort)},
   windowsHide:true,stdio:['ignore','pipe','pipe']});
  let childErr='';backend.stderr.on('data',buf=>{childErr+=(String(buf)).slice(0,300);});
  let ready=false;
  for(let i=0;i<65;i++){
   if(backend.exitCode!==null)break;
   try{
    const r=await fetch('http://127.0.0.1:'+httpPort+'/health',{signal:AbortSignal.timeout(700)});
    if(r.ok){ready=true;break;}
   }catch{} await sleep(300);
  }
  assert(ready,'ACTUAL_BACKEND_CHILD_NOT_READY '+safe(childErr));
  const base='http://127.0.0.1:'+httpPort+'/api';
  async function api(method,url,payload,actor='STAFF'){
   assert(['ADMIN','STAFF'].includes(actor));
   const response=await fetch(base+url,{
    method,headers:{Authorization:'Bearer '+tokens[actor],accept:'application/json',
     ...(payload===undefined?{}:{'content-type':'application/json'})},
    body:payload===undefined?undefined:JSON.stringify(payload),
    signal:AbortSignal.timeout(20000),redirect:'error'
   });
   const result=await response.json();
   note('JWT_HTTP',{actor,method,route:url,status:response.status,
    keys:Object.keys(result?.data||{}).slice(0,15)});
   if(!response.ok||result.success!==true)
    throw new Error('REAL_HTTP_REJECTED '+method+' '+url+' '+response.status+' '+String(result.message||'').slice(0,130));
   return result.data;
  }
  function readback(name,values){
   const child=spawnSync(process.execPath,[__filename,'--readback'],{
    cwd:ROOT,env:{...process.env,STAFF_P1_CHECK:JSON.stringify({name,...values})},
    encoding:'utf8',timeout:60000,windowsHide:true,maxBuffer:150000});
   assert.equal(child.status,0,'FRESH_OS_POSTGRES_READBACK_FAILED '+safe(child.stderr));
   const line=child.stdout.split(/\r?\n/).find(v=>v.startsWith('STAFF_P1_READBACK='));
   assert(line,'MISSING_READBACK_RESULT');
   const proof=JSON.parse(line.slice('STAFF_P1_READBACK='.length));
   assert.equal(proof.scenario,name);assert.notEqual(proof.independentProcess,process.pid);
   note('INDEPENDENT_POSTGRES_READBACK',proof);
   return proof;
  }
  async function scenario(name,fn){
   try{const evidence=await fn();mark(name,'PASS',{evidence});}
   catch(e){mark(name,'PARTIAL',{blocker:safe(e)});}
  }
  const tag='P1-'+HEX;
  const ing=await api('POST','/ingredients',{
   sku:tag+'-ingredient',name:tag+' Ingredient',baseUnit:'g',minThreshold:5,
   costPerBaseUnit:1,expiryClassification:'NON_PERISHABLE'},'ADMIN');
  const ingredientId=ing.id;
  let batchId=null,expectedQty=0,orderId=null;
  await scenario('IMPORT',async()=>{
   const v=await api('POST','/ingredients/'+ingredientId+'/import',{
    requestId:randomUUID(),quantity:30,unit:'g',unitCost:1,
    batchCode:tag+'-batch',expirationDate:'2099-01-01T00:00:00.000Z',
    note:'P1 isolated test synthetic incoming stock'},'STAFF');
   assert(v.batch?.id,'BACKEND_DID_NOT_RETURN_IMPORT_BATCH');batchId=v.batch.id;
   expectedQty=30;
   return {batchId,...readback('IMPORT',{ingredientId,quantity:expectedQty,transactionTypes:['IMPORT']})};
  });
  if(report.scenarios.IMPORT.status==='PASS'){
   await scenario('WASTE',async()=>{
    await api('POST','/ingredients/'+ingredientId+'/waste',{
     quantity:3,unit:'g',wasteReason:'DAMAGED',batchId,
     note:'P1 isolated synthetic waste'},'STAFF');
    expectedQty=27;
    return readback('WASTE',{ingredientId,quantity:expectedQty,
     transactionTypes:['IMPORT','WASTE']});
   });
   if(report.scenarios.WASTE.status==='PASS'){
    await scenario('STOCKTAKE',async()=>{
     const created=await api('POST','/stocktakes',{requestId:randomUUID(),
      ingredientIds:[ingredientId],assignedCounterId:staff.id,note:'P1 isolated STAFF count'},'STAFF');
     const stockCountId=created.session.id;
     const view=await api('GET','/stocktakes/'+stockCountId);
     const entry=view.entries.find(row=>row.batchId===batchId);
     const current=view.current.find(row=>row.ingredientId===ingredientId);
     assert(entry&&current,'LOT_OR_CURSOR_MISSING');
     await api('POST','/stocktakes/'+stockCountId+'/entries',{
      requestId:randomUUID(),batchId,expectedCursor:current.cursor,
      expectedRevision:entry.revision,actualQty:expectedQty,
      reason:'isolation fixture counted physical amount',reasonCategory:'COUNTED'},'STAFF');
     const submitted=await api('POST','/stocktakes/'+stockCountId+'/submit',{
      requestId:randomUUID()},'STAFF');
     assert.equal(submitted.session.status,'PENDING_APPROVAL');
     return readback('STOCKTAKE',{ingredientId,quantity:expectedQty,stockCountId,
      stockStatus:'PENDING_APPROVAL'});
    });
   }
  }
  // Real ADMIN prepares catalog/recipe, while STAFF performs order state transitions
  // and only CASH acknowledgement; no gateway or refund endpoint is mounted.
  try{
   const category=await api('POST','/categories',{name:tag+' Category'},'ADMIN');
   const product=await api('POST','/products',{sku:tag+'-product',name:tag+' Product',
    price:20000,categoryId:category.category.id,isActive:false,requiresRecipe:true},'ADMIN');
   const id=product.product.id;
   await api('POST','/products/'+id+'/recipes',{yieldQuantity:1,activate:true,
    ingredients:[{ingredientId,quantity:1,unit:'g'}]},'ADMIN');
   const p=await api('GET','/products/'+id,undefined,'ADMIN');
   await api('PUT','/products/'+id,{expectedUpdatedAt:p.product.updatedAt,isActive:true},'ADMIN');
   const order=await api('POST','/orders',{requestId:'staff-p1-'+randomUUID(),
    items:[{productId:id,quantity:1}],paymentMethod:'CASH'},'STAFF');
   orderId=order.order.id;
   await scenario('ORDER_STATUS',async()=>{
    const first=await api('PATCH','/orders/'+orderId+'/status',{
     status:'CONFIRMED',expectedVersion:order.order.version},'STAFF');
    const prepared=await api('PATCH','/orders/'+orderId+'/status',{
     status:'PREPARING',expectedVersion:first.order.version},'STAFF');
    assert.equal(prepared.order.status,'PREPARING');
    // Order recipe legitimately consumes 1 g through the actual Backend.
    expectedQty-=1;
    return readback('ORDER_STATUS',{ingredientId,quantity:expectedQty,
     orderId,orderStatus:'PREPARING',paymentStatus:'PENDING',
     transactionTypes:['CONSUME']});
   });
   if(report.scenarios.ORDER_STATUS.status==='PASS')
    await scenario('MANUAL_CASH_PAYMENT',async()=>{
     await api('POST','/orders/'+orderId+'/confirm-payment',{note:'cash accepted in isolated fixture'},'STAFF');
     return readback('MANUAL_CASH_PAYMENT',{ingredientId,quantity:expectedQty,
      orderId,orderStatus:'PREPARING',paymentStatus:'PAID'});
    });
  }catch(e){
   for(const name of ['ORDER_STATUS','MANUAL_CASH_PAYMENT'])
    if(report.scenarios[name].status==='NOT_RUN')mark(name,'PARTIAL',{blocker:'REAL_ORDER_BOOTSTRAP: '+safe(e)});
  }
  mark('PO_RECEIPT','NOT_RUN',{reason:'Legitimate isolated supplier+ADMIN-approved PR+PO fixtures not created; never fake supplier confirmation or business approval'});
  report.finishedAt=new Date().toISOString();
  save();
 }catch(e){
  report.fatal=safe(e);
  note('GUARD_OR_RUNTIME_FAILURE',{error:report.fatal});
  process.exitCode=1;
 }finally{
  if(backend){backend.kill('SIGTERM');await sleep(300);if(backend.exitCode===null)backend.kill('SIGKILL');}
  if(prisma)await prisma.$disconnect().catch(()=>{});
  if(created&&owns(containerId)){
   try{docker(['stop','-t','2',CONTAINER],{timeout:40000});report.cleanedOwnContainer=true;}
   catch(e){report.cleanupError=safe(e);process.exitCode=1;}
  }else if(created){report.cleanupError='OWNERSHIP_CHANGED_REFUSED_TO_DELETE';process.exitCode=1;}
  save();
  if(['IMPORT','WASTE','STOCKTAKE','ORDER_STATUS','MANUAL_CASH_PAYMENT'].some(name=>report.scenarios[name].status!=='PASS'))process.exitCode=1;
  process.stdout.write('STAFF_P1_REPORT='+reportFile+'\n');
 }
}
if(process.argv.includes('--readback')){
 independent().catch(e=>{process.stderr.write(safe(e)+'\n');process.exitCode=1;});
}else if(process.argv.includes('--http-child')){
 apiChild().catch(e=>{process.stderr.write(safe(e)+'\n');process.exitCode=1;});
}else{
 run().catch(e=>{process.stderr.write(safe(e)+'\n');process.exitCode=1;});
}
