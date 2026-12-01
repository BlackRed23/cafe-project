// Source exact UTF-8 copy: historical AI-LN v4 scoped runner, not full Graph acceptance.
'use strict';
/**
 * AI-LN continuation isolated Backend/Agent acceptance.
 *
 * This is NOT an endpoint enabling production writes. It creates one NEW,
 * owned, disposable PostgreSQL container, imports SCHEMA ONLY using pg_dump
 * against shared cafedb (strictly read-only), then launches a separate real
 * Express Backend process with current JWT middleware and Prisma.
 *
 * It never writes shared cafedb or reuses D4/F2 acceptance databases.
 * It does not send real mail, pay or auto-approve. APPROVAL in AI-LN-08
 * is explicitly performed by a TEST-owned current ADMIN actor.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const outRoot = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-130-source-matched-v01/group-ai-ln-uat';
const uuid = () => randomUUID();
const stamp = () => new Date().toISOString();
const safe = value => JSON.parse(JSON.stringify(value, (_k, v) => typeof v === 'bigint' ? v.toString() : v));
const failClean = error => String(error?.stack || error).replace(
    /postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URL]').slice(0, 2500);
function run(cmd, args, options = {}) {
    const p = spawnSync(cmd,args,{windowsHide:true, encoding:'utf8', timeout:40000,
        maxBuffer:8*1024*1024, ...options});
    if (p.status !== 0) throw Error('INFRA_COMMAND_FAILED ' + cmd + ' ' +
        args.filter(a=>!String(a).includes('PASSWORD=')).join(' ') + ' ' +
        (p.stderr || '').slice(0, 700));
    return (p.stdout || '').trim();
}
function docker(args) { return run('docker', args); }
function sleep(ms) { return new Promise(r => setTimeout(r,ms)); }
async function freePort() {
    const s = net.createServer();
    await new Promise((ok,err) => { s.once('error',err);s.listen(0,'127.0.0.1',ok); });
    const port=s.address().port;
    await new Promise(ok=>s.close(ok));
    return port;
}
function appServer() {
    const url = new URL(process.env.DATABASE_URL || 'http://invalid');
    assert.equal(url.hostname,'127.0.0.1');
    assert.match(url.pathname,/^\/ailn_f2_e2e_20261121_[a-f0-9]{8}$/);
    assert.equal(process.env.AI_LN_ISOLATED_DB_CONFIRMED,'YES');
    assert.match(process.env.AI_LN_EXPECTED_OID || '',/^\d+$/);
    process.env.NODE_ENV='test';
    process.env.ENABLE_PAYMENT_EXPIRE_CRON='false';
    process.env.ENABLE_UNPAID_ORDER_AUTO_CANCEL='false';
    require('ts-node').register({project:'apps/api/tsconfig.json',transpileOnly:true});
    const express = require('express');
    const {errorHandler}=require('../../api/src/common/error-handler');
    const app=express();
    app.set('json replacer', (_k,v)=>typeof v==='bigint'?v.toString():v);
    app.use(express.json({limit:'200kb'}));
    app.use((req,res,next)=>{
        if (/\/send-email$|\/retry-email$|\/mark-paid$|^\/api\/payments(?:\/|$)/.test(req.path))
            return res.status(403).json({success:false,code:'AI_LN_NO_EXTERNAL_EFFECTS'});
        // Deliberate TEST-only lost-ack injection: real service commits before
        // Express sends the response; destroy connection after handler returns.
        if (req.headers['x-ai-ln-lost-ack']==='YES' &&
            /^\/api\/agent\/internal\/purchase-proposals\/[^/]+\/execute$/.test(req.path)) {
            res.end = function () { this.socket?.destroy();return this; };
        }
        next();
    });
    const buying=require('../../api/src/modules/purchase/purchase.route');
    const supplier=require('../../api/src/modules/supplier/supplier.route');
    app.use('/api/ingredients',require('../../api/src/modules/ingredient/ingredient.route').ingredientRoutes);
    app.use('/api/stocktakes',require('../../api/src/modules/inventory/stocktake.route').stocktakeRoutes);
    app.use('/api/suppliers',supplier.supplierRoutes);
    app.use('/api/supplier-products',supplier.supplierProductRoutes);
    app.use('/api/purchase-requests',buying.default);
    app.use('/api/purchase-orders',buying.purchaseOrderRoutes);
    app.use('/api/agent',require('../../api/src/modules/agent/agent.route').default);
    app.use('/api/auth',require('../../api/src/modules/auth/auth.routes').default);
    app.get('/health',(_req,res)=>res.json({success:true,mode:'AI_LN_E2E_ISOLATED'}));
    app.use(errorHandler);
    const port=Number(process.env.AI_LN_HTTP_PORT);
    const server=app.listen(port,'127.0.0.1',()=>console.log('AI_LN_HTTP_READY='+port));
    process.on('SIGTERM',()=>server.close(()=>process.exit()));
}
async function agentRestartRead() {
    // Called from a truly NEW process with only persisted DB/checkpoint state.
    require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
    const {prisma}=require('@cafe-project/database');
    try {
        const [db]=await prisma.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid`;
        assert.equal(db.name,process.env.AI_LN_DB_NAME);
        assert.equal(db.oid,process.env.AI_LN_EXPECTED_OID);
        const {runLiveReadOnlyProposalReview}=
            require('../src/workflows/orchestration/read-only-graph.ts');
        const r=await runLiveReadOnlyProposalReview({
            requestId:process.env.AI_LN_PROPOSAL_REVIEW_REQUEST, mode:'PLAN',
            proposalId:process.env.AI_LN_PROPOSAL_ID, version:Number(process.env.AI_LN_PROPOSAL_VERSION),
            contentHash:process.env.AI_LN_PROPOSAL_HASH
        },process.env.AI_LN_ADMIN_ACTOR);
        const receipts=await prisma.agentPurchaseCommandReceipt.findMany({
            where:{purchaseRequestId:process.env.AI_LN_PR_ID},select:{key:true,purchaseRequestId:true}
        });
        const request=await prisma.purchaseRequest.findUniqueOrThrow({
            where:{id:process.env.AI_LN_PR_ID}
        });
        assert.equal(receipts.length,1);
        assert.equal(request.id,receipts[0].purchaseRequestId);
        assert.equal(r.approvalBoundary.backendStatus,'EXECUTED');
        assert.equal(r.approvalBoundary.purchaseRequestPresent,true);
        assert.equal(r.checkpointDurable,true);
        console.log('AI_LN_RECOVERED='+JSON.stringify({
            graphId:r.graphId,status:r.status,checkpointDurable:r.checkpointDurable,
            proposalId:r.approvalBoundary.proposalId,backendStatus:r.approvalBoundary.backendStatus,
            receiptCount:receipts.length,purchaseRequestId:request.id
        }));
    } finally {await prisma.$disconnect();}
}
async function independentReadback() {
    // Fresh Node process; never trusts the original test runner's Prisma cache.
    const {PrismaClient}=require('@prisma/client');
    const db=new PrismaClient();
    try {
        const evidence=JSON.parse(fs.readFileSync(process.env.AI_LN_READBACK_SOURCE,'utf8'));
        const [who]=await db.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS actor`;
        assert.equal(who.name,process.env.AI_LN_DB_NAME);
        assert.equal(who.oid,process.env.AI_LN_EXPECTED_OID);
        assert.equal(who.actor,'ailn');
        const c=id=>evidence.cases.find(x=>x.id===id);
        const c07=c('AI-LN-07'),c08=c('AI-LN-08'),c10=c('AI-LN-10'),c05=c('AI-LN-05');
        const independent=c('AI-LN-07-INDEPENDENT-DEMAND-CONTROL');
        const replay=c('AI-LN-07-SAME-KEY-REPLAY');
        const security=c('AI-LN-07-ROLE-APPROVAL');
        const proposals=c('AI-LN-07-APPROVED-PROPOSAL-BYPASS');
        const matching=await db.purchaseRequest.findMany({
            where:{demandSourceKey:{in:c07.keys}},
            select:{id:true,demandSourceKey:true,status:true,items:{
                select:{ingredientId:true}
            }}
        });
        const graphSetting=await db.systemSetting.findUnique({
            where:{key:'agent.workflow.checkpoint.v1'}
        });
        const states=graphSetting?JSON.parse(graphSetting.value).state.graphRuns:{};
        const graphRuns=c07.independentAgentRuns.map(r=>({
            graphId:r.graphId,checkpointFound:Boolean(states[r.graphId]),
            actorPreserved:states[r.graphId]?.actorId===evidence.setup[0].actorId,
            status:states[r.graphId]?.status??null,
            agentLogCount:0
        }));
        for (const graph of graphRuns) {
            graph.agentLogCount=await db.agentLog.count({
                where:{reference_id:graph.graphId}
            });
        }
        const result08=c08?.requestId?{
            purchaseRequestId:c08.requestId,
            matchingPrCount:await db.purchaseRequest.count({
                where:{agentProposalId:c08.proposalId}
            }),
            receiptCount:await db.agentPurchaseCommandReceipt.count({
                where:{purchaseRequestId:c08.requestId}
            }),
            graphCheckpointFound:Boolean(states[c08.graphId]),
            agentLogCount:await db.agentLog.count({
                where:{reference_id:c08.graphId}
            })
        }:null;
        const result05=c05?.sessionId?{
            stocktakeStatus:(await db.stockCount.findUnique({
                where:{id:c05.sessionId},select:{status:true}
            }))?.status??null,
            adjustmentCount:await db.inventoryTransaction.count({
                where:{ingredientId:c05.ingredientId,type:'ADJUSTMENT'}
            })
        }:null;
        const result10=c10?.proposalId?{
            proposalId:c10.proposalId,
            linkedPrCount:await db.purchaseRequest.count({
                where:{agentProposalId:c10.proposalId}
            }),
            commandReceiptCount:await db.agentPurchaseCommandReceipt.count({
                where:{purchaseRequest:{
                    agentProposalId:c10.proposalId
                }}
            })
        }:null;
        const controlMatching=await db.purchaseRequest.findMany({
            where:{id:{in:independent?.ids??[]}},
            select:{id:true,status:true,items:{select:{ingredientId:true}}}
        });
        const replayOriginal=await db.purchaseRequest.findUnique({
            where:{id:replay?.existingPrId??'NONEXISTENT'}
        });
        const unauthorizedApproved=await db.purchaseRequest.findUnique({
            where:{id:c07.requestIds?.[0]??'NONEXISTENT'},
            select:{approvedAt:true,status:true}
        });
        const competingProposals=await db.purchaseRequest.findMany({
            where:{agentProposalId:{in:proposals?.proposalIds??[]}},
            select:{id:true,agentProposalId:true,status:true}
        });
        const competingReceipts=await db.agentPurchaseCommandReceipt.findMany({
            where:{purchaseRequestId:{in:competingProposals.map(x=>x.id)}},
            select:{key:true,purchaseRequestId:true}
        });
        const proposalAudit=await db.agentLog.findMany({
            where:{action:{in:['AI_LN_APPROVED_PROPOSAL_PR_CREATED',
                'AI_LN_APPROVED_PROPOSAL_PR_HELD']}},
            select:{action:true,result:true,reference_id:true,createdBy:true}
        });
        const out={
            at:stamp(),dbIdentity:who,
            backend07:{sourceNeed:c07.observedSourceNeed,
                linkedCount:matching.length,
                requestIds:matching.map(x=>x.id),
                statuses:matching.map(x=>x.status),graphRuns},
            backend07Controls:{
                sameKeyOriginalId:replayOriginal?.id??null,
                sameKeyReturnedId:replay?.sameKeyReturnedPrId??null,
                independentPurposePrCount:controlMatching.length,
                independentPrIds:controlMatching.map(x=>x.id),
                independentStatus:controlMatching.map(x=>x.status),
                unauthorizedPrStatus:unauthorizedApproved?.status??null,
                unauthorizedApprovedAt:unauthorizedApproved?.approvedAt??null,
                staffCreateStatus:security?.createHttp??null,
                staffApproveStatus:security?.approveHttp??null
            },
            backend07Proposal:{
                requests:competingProposals,receipts:competingReceipts,
                audit:proposalAudit
            },
            backend08:result08,backend05:result05,backend10:result10,
            global:{purchaseRequest:await db.purchaseRequest.count(),
                purchaseOrder:await db.purchaseOrder.count(),
                goodsReceipt:await db.goodsReceipt.count(),
                agentLog:await db.agentLog.count()},
            sourceRunSha256:createHash('sha256').update(
                fs.readFileSync(process.env.AI_LN_READBACK_SOURCE)).digest('hex')
        };
        const firstSucceeded=evidence.http.find(x=>x.method==='POST'&&
            x.route==='/purchase-requests'&&x.status===201);
        const duplicates=await db.agentLog.findMany({where:{
            action:{in:['AI_LN_AUTOMATIC_SHORTAGE_PR_CREATED','AI_LN_AUTOMATIC_SHORTAGE_PR_HELD']}
        },select:{id:true,action:true,result:true,reference_id:true,input:true,output:true}});
        out.backend07.dedupAudit=duplicates.map(x=>({
            id:x.id,action:x.action,result:x.result,referenceId:x.reference_id,
            input:x.input,output:x.output
        }));
        assert.equal(matching.length,1);
        assert.equal(firstSucceeded?.status,201);
        assert(duplicates.some(x=>x.action==='AI_LN_AUTOMATIC_SHORTAGE_PR_CREATED'));
        assert(duplicates.some(x=>x.action==='AI_LN_AUTOMATIC_SHORTAGE_PR_HELD'));
        assert(graphRuns.every(x=>x.checkpointFound&&x.actorPreserved&&x.agentLogCount>0));
        assert.equal(controlMatching.length,2);
        assert.equal(replayOriginal?.id,replay?.sameKeyReturnedPrId);
        assert.equal(unauthorizedApproved?.status,'PENDING');
        assert.equal(unauthorizedApproved?.approvedAt,null);
        assert.equal(security?.createHttp,403);
        assert.equal(security?.approveHttp,403);
        assert.equal(competingProposals.length,1);
        assert.equal(competingReceipts.length,1);
        assert(proposalAudit.some(x=>x.action==='AI_LN_APPROVED_PROPOSAL_PR_CREATED'));
        assert(proposalAudit.some(x=>x.action==='AI_LN_APPROVED_PROPOSAL_PR_HELD'));
        if(result08)assert.equal(result08.matchingPrCount,1);
        if(result10)assert.equal(result10.linkedPrCount,0);
        console.log('AI_LN_INDEPENDENT_READBACK='+JSON.stringify(out));
    }finally{await db.$disconnect();}
}
if (process.argv.includes('--backend-child')) appServer();
else if (process.argv.includes('--agent-recovery-child')) {
    agentRestartRead().catch(e=>{console.error('AI_LN_RECOVERY_FAILED='+failClean(e));process.exitCode=1;});
}else if(process.argv.includes('--independent-readback-child')){
    independentReadback().catch(e=>{console.error('AI_LN_READBACK_FAILED='+failClean(e));process.exitCode=1;});
} else {
    main().catch(e=>{console.error('AI_LN_REAL_RUN_FAILED='+failClean(e));process.exitCode=1;});
}

async function main() {
    assert.equal(process.env.AI_LN_E2E_RUN,'YES','Explicit opt-in required for disposable isolated E2E');
    fs.mkdirSync(outRoot,{recursive:true});
    const runId='AI-LN-'+uuid();
    const reportFile=path.join(outRoot,'runs',runId+'.json');
    fs.mkdirSync(path.dirname(reportFile),{recursive:true});
    const tag=runId.slice(0,17);
    const dbName='ailn_f2_e2e_20261121_'+randomBytes(4).toString('hex');
    const container='ai-ln-e2e-'+randomBytes(5).toString('hex');
    const password=randomBytes(28).toString('base64url');
    const jwtSecret=randomBytes(36).toString('base64url');
    const serviceToken=randomBytes(56).toString('base64url');
    const report={
        schemaVersion:'AI_LN_ISOLATED_REAL_INTEGRATION_V2',runId,createdAt:stamp(),
        database:{name:dbName,oid:null,owner:'ailn',isolated:true,ownerContainer:container,
            sourceSchema:'SCHEMA_ONLY_PG_DUMP_SHARED_CAFEDB_NO_BUSINESS_DATA',
            migrationReplay:'NOT_RUN',sharedCafedbWritten:false},
        transport:'REAL_AUTHENTICATED_HTTP_JWT_BACKEND_PRISMA_POSTGRES',
        cases:[],http:[],setup:[],limitations:[],cleanup:{removed:false},
        noSupplierContact:true,noPayment:true,noAutoApproval:true
    };
    const persist=()=>fs.writeFileSync(reportFile,JSON.stringify(report,null,2)+'\n');
    let server=null,db=null,env=null,started=false;
    const stopServer=async()=>{
        if(!server||server.exitCode!==null)return;
        server.kill('SIGTERM');
        for(let i=0;i<30&&server.exitCode===null;i++)await sleep(100);
        if(server.exitCode===null)server.kill('SIGKILL');
        server=null;
    };
    try {
        const pgPort=await freePort();
        docker(['run','--detach','--name',container,
            '--label','db-isolation=AI-LN-OWNED','--label','ai-ln-run='+runId,
            '-e','POSTGRES_USER=ailn','-e','POSTGRES_PASSWORD='+password,
            '-e','POSTGRES_DB='+dbName,
            '-p','127.0.0.1:'+pgPort+':5432','postgres:15-alpine']);
        started=true;
        let ready=false;
        for(let i=0;i<60;i++) {
            const r=spawnSync('docker',['exec',container,'pg_isready','-U','ailn','-d',dbName],
                {encoding:'utf8',windowsHide:true,timeout:2000});
            if(r.status===0){ready=true;break;}
            await sleep(350);
        }
        assert(ready,'Dedicated AI-LN PostgreSQL not ready');
        const ident=()=>docker(['exec',container,'psql','-U','ailn','-d',dbName,'-At','-c',
            'SELECT current_database(), (SELECT oid::text FROM pg_database WHERE datname=current_database()), current_user']);
        // Docker's entrypoint starts a TEMPORARY local PG during init then
        // intentionally shuts it down before normal server launch. pg_isready
        // can briefly succeed against that temporary server. Wait for the
        // stable post-init identity across two separate reads.
        let identityText='';
        for(let i=0;i<65;i++) {
            try {
                const a=ident();
                await sleep(600);
                const b=ident();
                if(a===b){identityText=b;break;}
            }catch{}
            await sleep(350);
        }
        assert(identityText,'Isolated database identity did not stabilize');
        const first=identityText.split('|');
        assert.equal(first[0],dbName);assert.equal(first[2],'ailn');
        assert.match(first[1],/^\d+$/);
        assert.notEqual(dbName,'cafedb');
        report.database.oid=first[1];
        report.database.host='127.0.0.1';
        report.database.port=pgPort;
        report.database.ownerVerifiedBeforeSchemaBootstrap=true;
        persist();
        // Metadata/schema-only export; source cafedb never receives SQL writes.
        await new Promise((resolve,reject)=>{
            const dump=spawn('docker',['exec','cafe_postgres','pg_dump',
                '-U','cafedb','-d','cafedb','--schema-only','--no-owner','--no-acl'],
                {windowsHide:true});
            const load=spawn('docker',['exec','-i',container,'psql','-U','ailn','-d',dbName,
                '-v','ON_ERROR_STOP=1','-q'],{windowsHide:true});
            let derr='',lerr='',dc=null,lc=null;
            dump.stderr.on('data',x=>{derr+=x.toString().slice(0,1000);});
            load.stderr.on('data',x=>{lerr+=x.toString().slice(0,1000);});
            dump.stdout.pipe(load.stdin);
            const finish=()=>{if(dc===null||lc===null)return;dc===0&&lc===0?
                resolve():reject(Error('SCHEMA_ONLY_BOOTSTRAP_FAILED '+dc+'/'+lc+' '+derr+' '+lerr));};
            dump.on('error',reject);load.on('error',reject);
            dump.on('close',code=>{dc=code;finish();});
            load.on('close',code=>{lc=code;finish();});
        });
        const tableCount=Number(docker(['exec',container,'psql','-U','ailn','-d',dbName,'-At',
            '-c',"SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"]));
        assert(tableCount>=50,'Schema-only bootstrap incomplete');
        assert.equal(ident(),first.join('|'),'Database identity changed during schema bootstrap');
        report.database.publicTables=tableCount;
        report.database.schemaCompatibility='SCHEMA_ONLY_BOOTSTRAP_NOT_MIGRATION_REPLAY';
        const conn='postgresql://ailn:'+password+'@127.0.0.1:'+pgPort+'/'+dbName+'?schema=public';
        const httpPort=await freePort();
        env={...process.env,DATABASE_URL:conn,
            JWT_SECRET:jwtSecret,AGENT_INTERNAL_TOKEN:serviceToken,
            AI_LN_ISOLATED_DB_CONFIRMED:'YES',AI_LN_EXPECTED_OID:first[1],
            AI_LN_DB_NAME:dbName,AI_LN_HTTP_PORT:String(httpPort),
            AGENT_BACKEND_READ_BASE_URL:'http://127.0.0.1:'+httpPort,
            API_INTERNAL_BASE_URL:'http://127.0.0.1:'+httpPort,
            AGENT_GRAPH_READONLY:'YES',AGENT_GRAPH_PG_READONLY:'YES',
            AGENT_GRAPH_BACKEND_RISK:'YES',
            AGENT_GRAPH_AI18_REVIEW:'YES',
            AGENT_GRAPH_PG_CHECKPOINT_KEY:'agent.workflow.checkpoint.v1',
            NODE_ENV:'test'
        };
        Object.assign(process.env,env);
        const {PrismaClient}=require('@prisma/client');
        db=new PrismaClient();
        const [identity]=await db.$queryRaw`SELECT current_database() AS name,
            (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid,
            current_user AS owner`;
        assert.equal(identity.name,dbName);assert.equal(identity.oid,first[1]);
        assert.equal(identity.owner,'ailn');
        const counts=async()=>({
            purchaseRequest:await db.purchaseRequest.count(),
            purchaseOrder:await db.purchaseOrder.count(),
            goodsReceipt:await db.goodsReceipt.count(),
            proposal:await db.agentPurchaseProposal.count(),
            receipt:await db.agentPurchaseCommandReceipt.count(),
            agentLog:await db.agentLog.count(),
            ingredient:await db.ingredient.count(),
            inventoryTransaction:await db.inventoryTransaction.count()
        });
        const initial=await counts();
        assert(Object.values(initial).every(n=>n===0),'Fresh test DB must contain no business data');
        const actor=await db.user.create({data:{
            email:tag.toLowerCase()+'@example.invalid',name:'AI-LN E2E TEST ADMIN',
            role:'ADMIN',isActive:true
        }});
        const staffActor=await db.user.create({data:{
            email:tag.toLowerCase()+'-staff@example.invalid',
            name:'AI-LN E2E TEST STAFF',role:'STAFF',isActive:true
        }});
        report.setup.push({stage:'SYNTHETIC_TEST_ACTOR_ONLY',database:identity,
            actorId:actor.id,staffActorId:staffActor.id,roles:['ADMIN','STAFF'],
            before:initial,after:await counts()});
        persist();
        const jwt=require('jsonwebtoken');
        const token=jwt.sign({id:actor.id,role:'ADMIN',email:actor.email},jwtSecret,{expiresIn:'1h'});
        const staffToken=jwt.sign({id:staffActor.id,role:'STAFF',email:staffActor.email},
            jwtSecret,{expiresIn:'1h'});
        const apiBase='http://127.0.0.1:'+httpPort;
        server=spawn(process.execPath,[__filename,'--backend-child'],{
            cwd:process.cwd(),env,windowsHide:true,stdio:['ignore','pipe','pipe']
        });
        let childStdErr='';
        server.stderr.on('data',chunk=>{childStdErr+=chunk.toString().slice(0,400);});
        server.stdout.on('data',()=>{});
        let connected=false;
        for(let i=0;i<70;i++){
            if(server.exitCode!==null)break;
            try {
                const health=await fetch(apiBase+'/health',{signal:AbortSignal.timeout(700)});
                if(health.ok){connected=true;break;}
            }catch{}
            await sleep(300);
        }
        assert(connected,'Real Backend failed to start '+childStdErr.slice(0,800));
        async function api(method, route, body, opts={}) {
            const headers={
                ...(opts.internal?{'x-agent-internal-token':serviceToken}:
                    {Authorization:'Bearer '+(opts.role==='STAFF'?staffToken:token)}),
                accept:'application/json', ...(body!==undefined?{'content-type':'application/json'}:{})
            };
            if(opts.lostAck)headers['x-ai-ln-lost-ack']='YES';
            const entry={time:stamp(),method,route,
                actorType:opts.internal?'INTERNAL_SERVICE':opts.role==='STAFF'?'JWT_STAFF':'JWT_ADMIN',
                requestId:uuid(),lostAck:Boolean(opts.lostAck)};
            let response,raw;
            try {
                response=await fetch(apiBase+'/api'+route,{
                    method,headers,body:body===undefined?undefined:JSON.stringify(body),
                    signal:AbortSignal.timeout(15000),redirect:'error'
                });
                raw=await response.text();
                entry.status=response.status;
                entry.resultKeys=Object.keys(JSON.parse(raw)?.data || {}).slice(0,12);
                entry.body=raw.length<1000?JSON.parse(raw):{omitted:true};
            }catch(error) {
                entry.networkFailure=error?.name||'NETWORK_FAILURE';
                entry.message='REDACTED_REQUEST_OR_RESPONSE';
            }
            report.http.push(entry);persist();
            return {status:entry.status??null,
                data:raw?JSON.parse(raw)?.data:undefined,
                networkFailure:entry.networkFailure??null,traceId:entry.requestId};
        }
        const ok=(r,status=200)=>{
            assert.equal(r.status,status,JSON.stringify(r).slice(0,400));
            assert(r.data);return r.data;
        };
        const supplier=ok(await api('POST','/suppliers',{name:tag+' Supplier',
            email:tag.toLowerCase()+'-s@example.invalid'}),201).supplier;
        const ingredient=ok(await api('POST','/ingredients',{
            sku:tag+'-ingredient',name:tag+' Ingredient',baseUnit:'g',minThreshold:80,
            costPerBaseUnit:1,expiryClassification:'NON_PERISHABLE'
        }),201);
        report.setup.push({stage:'AUTHORIZED_BACKEND_FIXTURE',supplierId:supplier.id,
            ingredientId:ingredient.id,after:await counts()});
        // Dedicated helper: no free text/supplier messages, official Backend import only.
        const importStock=(qty,mark)=>api('POST','/ingredients/'+ingredient.id+'/import',{
            requestId:uuid(),quantity:qty,unit:'g',unitCost:1,
            expirationDate:'2099-01-01T00:00:00.000Z',batchCode:tag+'-'+mark,
            note:'AI-LN isolated test'
        });
        ok(await importStock(40,'opening'));
        const stock=async()=> {
            const row=await db.ingredient.findUniqueOrThrow({where:{id:ingredient.id}});
            const lots=await db.ingredientBatch.findMany({where:{ingredientId:ingredient.id}});
            return {rowVersion:row.rowVersion,movementCursor:row.movementCursor.toString(),
                physical:Number(row.quantity),reserved:Number(row.reserved),
                lotCount:lots.length,lotTotal:lots.reduce((a,b)=>a+Number(b.quantityRemaining),0)};
        };
        // AI-LN-06: two genuine JWT Backend snapshots; authorized receipt/import
        // is committed exactly between reads, then reused PUR authority HOLDs.
        const before06=await stock();
        const risk06=ok(await api('GET','/agent/demand-risk/'+ingredient.id));
        require('ts-node').register({project:'apps/agent/tsconfig.json',transpileOnly:true});
        const {createAiLnBackendJwtReader}=require('../src/integrations/backend/cross-business.ts');
        let riskReads=0, intervening=null;
        const read=createAiLnBackendJwtReader({
            baseUrl:apiBase,bearerJwt:token,
            fetchImpl:async(url,init)=>{
                const reply=await fetch(url,init);
                if(String(url).includes('/api/agent/demand-risk/')&&++riskReads===1){
                    intervening=ok(await importStock(15,'mid-run'));
                }
                return reply;
            }
        });
        const decision06=await read('AI-LN-06',{
            contractVersion:'PUR_INGREDIENT_V1',runId:'ailn-race-'+uuid(),
            actorId:actor.id,ingredientId:ingredient.id,
            expectedRowVersion:risk06.rowVersion,
            expectedMovementCursor:risk06.movementCursor,requestedRecipeId:null
        });
        const after06=await stock();
        const case06={
            id:'AI-LN-06',expected:'HOLD with real authenticated source drift, no stale purchase',
            actual:decision06.status,reasons:decision06.reasons,
            before:before06,after:after06,authorizedImportCommitted:Boolean(intervening),
            jwtHttpReads:riskReads,readOnly:decision06.readOnly,
            noAgentBusinessWrite:decision06.backendWriterInvoked===false,
            graph:'NOT_INTEGRATED',idempotency:'NOT_TESTED',
            verdict:decision06.status==='HOLD'&&after06.rowVersion>before06.rowVersion &&
                intervening?'BACKEND_PASS':'FAIL'
        };
        report.cases.push(case06);persist();

        // AI-LN-05: real STAFF stocktake submission and test-ADMIN approval
        // BETWEEN the Agent's two independently authorized Backend source reads.
        // Approval is a test-actor business event, NEVER performed by the Agent.
        const case05={id:'AI-LN-05',
            expected:'Committed ADMIN stocktake approval invalidates stale Agent stock snapshot',
            verdict:'PARTIAL',blocker:null};
        try {
            const ing05=ok(await api('POST','/ingredients',{
                sku:tag+'-stocktake',name:tag+' Stocktake Ingredient',
                baseUnit:'g',minThreshold:40,costPerBaseUnit:1,
                expiryClassification:'NON_PERISHABLE'
            }),201);
            const receipt05=ok(await api('POST','/ingredients/'+ing05.id+'/import',{
                requestId:uuid(),quantity:10,unit:'g',unitCost:1,
                expirationDate:'2099-01-01T00:00:00.000Z',
                batchCode:tag+'-stocktake-lot'
            }));
            const session=ok(await api('POST','/stocktakes',{
                requestId:uuid(),ingredientIds:[ing05.id],
                assignedCounterId:staffActor.id,note:'AI-LN-05 isolated count'
            },{role:'STAFF'}),201);
            const sessionId=session.session.id;
            const countView=ok(await api('GET','/stocktakes/'+sessionId,
                undefined,{role:'STAFF'}));
            const entry=countView.entries.find(x=>x.batchId===receipt05.batch.id);
            const current=countView.current.find(x=>x.ingredientId===ing05.id);
            assert(entry&&current);
            ok(await api('POST','/stocktakes/'+sessionId+'/entries',{
                requestId:uuid(),batchId:receipt05.batch.id,
                expectedCursor:current.cursor,expectedRevision:entry.revision,
                actualQty:15,reason:'AI-LN physical count',
                reasonCategory:'COUNTED'
            },{role:'STAFF'}));
            const submitted=ok(await api('POST','/stocktakes/'+sessionId+'/submit',{
                requestId:uuid()
            },{role:'STAFF'}));
            assert.equal(submitted.session.status,'PENDING_APPROVAL');
            const rowBefore=await db.ingredient.findUniqueOrThrow({where:{id:ing05.id}});
            const pendingRisk=ok(await api('GET','/agent/demand-risk/'+ing05.id));
            let approval05=null, reads05=0;
            const read05=createAiLnBackendJwtReader({
                baseUrl:apiBase,bearerJwt:token,
                fetchImpl:async(url,options)=>{
                    const response=await fetch(url,options);
                    if(String(url).includes('/api/agent/demand-risk/')&&++reads05===1){
                        approval05=ok(await api('POST','/stocktakes/'+sessionId+'/approve',{
                            requestId:uuid()
                        }));
                    }
                    return response;
                }
            });
            const decision=await read05('AI-LN-05',{
                contractVersion:'PUR_INGREDIENT_V1',runId:'ailn-stocktake-'+uuid(),
                actorId:actor.id,ingredientId:ing05.id,
                expectedRowVersion:pendingRisk.rowVersion,
                expectedMovementCursor:pendingRisk.movementCursor,requestedRecipeId:null
            });
            const rowAfter=await db.ingredient.findUniqueOrThrow({where:{id:ing05.id}});
            const persisted=await db.stockCount.findUniqueOrThrow({where:{id:sessionId}});
            const adjustment=await db.inventoryTransaction.findMany({
                where:{ingredientId:ing05.id,type:'ADJUSTMENT'}
            });
            Object.assign(case05,{
                sessionId,ingredientId:ing05.id,
                before:{physical:Number(rowBefore.quantity),rowVersion:rowBefore.rowVersion,
                    cursor:rowBefore.movementCursor.toString(),status:'PENDING_APPROVAL'},
                after:{physical:Number(rowAfter.quantity),rowVersion:rowAfter.rowVersion,
                    cursor:rowAfter.movementCursor.toString(),status:persisted.status},
                decisionStatus:decision.status,decisionReasons:decision.reasons,
                backendRiskReadCount:reads05,adjustmentCount:adjustment.length,
                verifiedTestAdminApproval:approval05?.session?.status==='COMPLETED',
                graph:'NOT_SAME_IN_FLIGHT_GRAPH_RUN',
                verdict:decision.status==='HOLD'&&rowAfter.rowVersion>rowBefore.rowVersion&&
                    persisted.status==='COMPLETED'&&adjustment.length===1?
                    'BACKEND_PASS':'PARTIAL',
                blocker:null
            });
        }catch(error){case05.blocker=failClean(error);}
        report.cases.push(case05);persist();

        // AI-LN-07: real concurrent requests with two independent source keys.
        // Same verified ingredient shortage/source snapshot, but Backend cannot
        // attest that these keys are the SAME business need. Treat as observed
        // dedup-policy gap; preserve independent-demand policy in F2.
        const {runAiLnVerifiedGraphReadCase}=
            require('../src/integrations/backend/graph-bridge.ts');
        const integrationBefore=await counts();
        try {
            const joined=await runAiLnVerifiedGraphReadCase({
                caseId:'AI-LN-07',actorId:actor.id,ingredientId:ingredient.id,
                scanSessionId:'AI-LN-07-bridge-'+uuid(),
                backendBaseUrl:apiBase,bearerJwt:token
            });
            const audit=await db.agentLog.findUniqueOrThrow({where:{id:joined.auditLogId}});
            const check=await db.systemSetting.findUniqueOrThrow({
                where:{key:'agent.workflow.checkpoint.v1'}
            });
            const current=JSON.parse(check.value).state.graphRuns[joined.graphId];
            assert(current&&current.status===joined.graphStatus);
            assert.equal(audit.reference_id,joined.graphId);
            assert.equal(joined.purchaseAttempted,false);
            report.integration={
                stage:'READ_ONLY_GRAPH_TO_CROSS_BUSINESS_GATE',
                verdict:'GRAPH_BACKEND_READ_GATE_PASS',
                graphId:joined.graphId,graphStatus:joined.graphStatus,
                bridgeStatus:joined.status,decisionStatus:joined.decision?.status??null,
                checkpointPersisted:true,auditLogId:joined.auditLogId,
                noPurchaseAttempted:true,noApprovalAttempted:true,
                before:integrationBefore,after:await counts(),
                limitation:'NOT_INTERNAL_GRAPH_NODE; NO_PURCHASE_WRITER'
            };
        }catch(error){
            report.integration={
                stage:'READ_ONLY_GRAPH_TO_CROSS_BUSINESS_GATE',verdict:'PARTIAL',
                blocker:failClean(error),before:integrationBefore,after:await counts()
            };
        }
        persist();
        const {runLiveReadOnlyGraph}=require('../src/workflows/orchestration/read-only-graph.ts');
        const independentGraph=[];
        for (const label of ['agent-one','agent-two']) {
            try {
                const graph=await runLiveReadOnlyGraph({
                    scope:'INGREDIENT',ingredientIds:[ingredient.id]
                },actor.id,'AI-LN-07-'+label+'-'+uuid());
                independentGraph.push({
                    label,graphId:graph.graphId,requestId:graph.requestId,
                    status:graph.status,checkpointDurable:graph.checkpointDurable,
                    auditLogId:graph.log?.id ?? null,
                    traceCount:graph.trace?.length??0
                });
            }catch(error) {
                independentGraph.push({label,error:failClean(error)});
            }
        }
        const before07=await counts();
        const pre07=await stock();
        const needHash=createHash('sha256').update(JSON.stringify([
            ingredient.id,pre07.rowVersion,pre07.movementCursor,80,pre07.physical
        ])).digest('hex');
        const reqBody=n=>({supplierId:supplier.id,
            demandSourceKey:'ailn-agent-'+n+'-'+uuid(),aiGenerated:true,
            notes:'AI-LN SAME shortage source fingerprint '+needHash.slice(0,16),
            items:[{ingredientId:ingredient.id,quantity:5,unitPrice:5}]
        });
        const left=reqBody('one'),right=reqBody('two');
        // Actually force both requests to overlap on Backend's existing
        // ingredient advisory lock. Promise.all alone is not DB contention.
        let unlockHolder, signalReady;
        const holderGate=new Promise(resolve=>{unlockHolder=resolve;});
        const holderReady=new Promise(resolve=>{signalReady=resolve;});
        const holder=db.$transaction(async(tx)=>{
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'purchasing-demand:'+ingredient.id}))::text`;
            signalReady();
            await holderGate;
        },{timeout:20000});
        await holderReady;
        const pairPending=[
            api('POST','/purchase-requests',left),
            api('POST','/purchase-requests',right)
        ];
        let lockWaiters=0;
        try {
            for(let i=0;i<80;i++){
                const activity=await db.$queryRaw`SELECT pid,wait_event_type,wait_event FROM pg_stat_activity
                    WHERE datname=current_database() AND wait_event_type='Lock'
                    AND query LIKE '%pg_advisory_xact_lock%'`;
                lockWaiters=Math.max(lockWaiters,activity.length);
                if(lockWaiters>=2)break;
                await sleep(50);
            }
        } finally {
            unlockHolder();
            await holder;
        }
        const pair=await Promise.all(pairPending);
        const prs=await db.purchaseRequest.findMany({
            where:{demandSourceKey:{in:[left.demandSourceKey,right.demandSourceKey]}},
            include:{items:true}
        });
        const case07={
            id:'AI-LN-07',expected:'Same Backend-attested LOW_STOCK event -> exactly one PR; different key gets safe conflict',
            observedSourceNeed:needHash,sourceBefore:pre07,
            independentAgentRuns:independentGraph,
            keys:[left.demandSourceKey,right.demandSourceKey],
            statuses:pair.map(x=>x.status),requestIds:prs.map(x=>x.id),
            lockWaiters,overlapVerified:lockWaiters>=2,
            after:await counts(),before:before07,
            newActivePurchaseRequests:prs.length,
            graph:'NOT_CONNECTED_TO_PURCHASING_WRITER',
            crossKeyBusinessIdentity:'BACKEND_STOCK_LOT_STOCKTAKE_PO_AND_ACTIVE_PR_GUARD',
            verdict:prs.length===1&&pair.filter(r=>r.status===201).length===1&&
                pair.filter(r=>r.status===409).length===1&&lockWaiters>=2?
                'BACKEND_DEDUP_PASS':'FAIL',
            blocker:prs.length!==1?'BACKEND_CROSS_KEY_DEDUP_REGRESSION':
                'GRAPH_PURCHASING_WRITE_STILL_DISCONNECTED'
        };
        report.cases.push(case07);persist();

        // Unmodified Backend control: the SAME key is an idempotent replay,
        // while reusing that key with altered content must conflict. Both
        // checks are independent of the cross-key business-identity defect.
        const replayBefore=await counts();
        const original=prs[0];
        const replayBody=original.demandSourceKey===left.demandSourceKey?left:right;
        const sameReplay=await api('POST','/purchase-requests',replayBody);
        const changedReplay=await api('POST','/purchase-requests',{
            ...replayBody,items:[{ingredientId:ingredient.id,quantity:6,unitPrice:5}]
        });
        const replayAfter=await counts();
        report.cases.push({
            id:'AI-LN-07-SAME-KEY-REPLAY',
            expected:'Same key/payload returns existing PR; altered payload 409',
            sameKeyHttp:sameReplay.status,sameKeyReturnedPrId:sameReplay.data?.purchaseRequest?.id??null,
            changedPayloadHttp:changedReplay.status,
            existingPrId:original?.id??null,
            before:replayBefore,after:replayAfter,
            verdict:sameReplay.status===201&&
                sameReplay.data?.purchaseRequest?.id===original?.id&&
                changedReplay.status===409&&
                replayAfter.purchaseRequest===replayBefore.purchaseRequest?
                'BACKEND_PASS':'FAIL'
        });persist();

        // Same ingredient, DISTINCT, separately stated purchasing purposes.
        // These are synthetic, caller-declared independent demands, NOT
        // Backend-attested identity. Current business policy intentionally
        // preserves this path (NH-21R), so do not impose ingredient uniqueness.
        const independentIng=ok(await api('POST','/ingredients',{
            sku:tag+'-independent',name:tag+' Independent Demand Ingredient',
            baseUnit:'g',minThreshold:20,costPerBaseUnit:1,
            expiryClassification:'NON_PERISHABLE'
        }),201);
        const independentBefore=await counts();
        const independentPayload=purpose=>({
            supplierId:supplier.id,aiGenerated:false,
            demandSourceKey:'ailn-independent-'+purpose+'-'+uuid(),
            notes:'TEST_INDEPENDENT_'+purpose,
            items:[{ingredientId:independentIng.id,quantity:7,unitPrice:3}]
        });
        const separateA=independentPayload('BASELINE_SERVICE'),
            separateB=independentPayload('SPECIAL_EVENT');
        const separate=await Promise.all([
            api('POST','/purchase-requests',separateA),
            api('POST','/purchase-requests',separateB)
        ]);
        const independentPersisted=await db.purchaseRequest.findMany({
            where:{demandSourceKey:{in:[separateA.demandSourceKey,separateB.demandSourceKey]}},
            include:{items:true}
        });
        report.cases.push({
            id:'AI-LN-07-INDEPENDENT-DEMAND-CONTROL',
            expected:'Two separately sourced legitimate purposes remain possible under current policy',
            purposes:['BASELINE_SERVICE','SPECIAL_EVENT'],
            provenance:'CALLER_DECLARED_PURPOSE_NOT_BACKEND_ATTESTED',
            ingredientId:independentIng.id,
            statuses:separate.map(r=>r.status),
            ids:independentPersisted.map(p=>p.id),
            before:independentBefore,after:await counts(),
            verdict:separate.every(r=>r.status===201)&&independentPersisted.length===2?
                'BACKEND_COMPATIBILITY_PASS':'FAIL',
            limitation:'This does not prove cryptographically independent business need.'
        });persist();

        // An independently signed current STAFF JWT cannot create or approve
        // purchasing requests. Admin decisions are explicit; never automatic.
        const authBefore=await counts();
        const deniedCreate=await api('POST','/purchase-requests',{
            ...independentPayload('UNAUTHORIZED_STAFF')
        },{role:'STAFF'});
        const deniedApprove=await api('PATCH','/purchase-requests/'+prs[0].id+'/approve',
            {},{role:'STAFF'});
        const afterDenied=await counts();
        const prStatus=await db.purchaseRequest.findUniqueOrThrow({
            where:{id:prs[0].id},select:{status:true,approvedAt:true}
        });
        report.cases.push({
            id:'AI-LN-07-ROLE-APPROVAL',
            expected:'STAFF denied creation/approval, PR stays PENDING and unapproved',
            createHttp:deniedCreate.status,approveHttp:deniedApprove.status,
            prStatus:prStatus.status,approvedAt:prStatus.approvedAt,
            before:authBefore,after:afterDenied,
            verdict:deniedCreate.status===403&&deniedApprove.status===403&&
                afterDenied.purchaseRequest===authBefore.purchaseRequest&&
                prStatus.status==='PENDING'&&!prStatus.approvedAt?
                'BACKEND_SECURITY_PASS':'FAIL'
        });persist();

        // A stale caller demand key/aiGenerated flag is not shortage proof.
        // The Backend must independently read official lot/available stock.
        const sufficient=ok(await api('POST','/ingredients',{
            sku:tag+'-sufficient',name:tag+' Sufficient Stock Ingredient',
            baseUnit:'g',minThreshold:20,costPerBaseUnit:1,
            expiryClassification:'NON_PERISHABLE'
        }),201);
        ok(await api('POST','/ingredients/'+sufficient.id+'/import',{
            requestId:uuid(),quantity:50,unit:'g',unitCost:1,
            expirationDate:'2099-01-01T00:00:00.000Z',
            batchCode:tag+'-sufficient-lot'
        }));
        const enoughBefore=await counts();
        const unsafe=await api('POST','/purchase-requests',{
            supplierId:supplier.id,demandSourceKey:'ai-ln-agent-stale-'+uuid(),
            aiGenerated:true,notes:'Untrusted Agent still claims old shortage',
            items:[{ingredientId:sufficient.id,quantity:4,unitPrice:3}]
        });
        const enoughAfter=await counts();
        report.cases.push({
            id:'AI-LN-07-FRESH-STOCK-REVALIDATION',
            expected:'Actual eligible stock 50 >= threshold 20; reject stale Agent source',
            before:enoughBefore,after:enoughAfter,
            http:unsafe.status,code:unsafe.data?.code??null,
            ingredientId:sufficient.id,
            verdict:unsafe.status===409&&enoughAfter.purchaseRequest===enoughBefore.purchaseRequest?
                'BACKEND_SOURCE_FENCE_PASS':'FAIL'
        });persist();

        // Critical second writer: TWO DISTINCT proposals with separate
        // idempotency keys, approved by the same genuine test ADMIN, must not
        // each commit a PR for one verified low-stock ingredient.
        const proposalIng=ok(await api('POST','/ingredients',{
            sku:tag+'-two-proposals',name:tag+' Two Proposals Ingredient',
            baseUnit:'gram',minThreshold:80,costPerBaseUnit:1,
            expiryClassification:'NON_PERISHABLE'
        }),201);
        ok(await api('POST','/supplier-products',{
            supplierId:supplier.id,productId:proposalIng.id,price:10,
            purchaseUnit:'gói',conversionQuantity:25,
            conversionTargetUnit:'gram',minOrderQuantity:1,leadTimeDays:1
        }),201);
        const identicalSnapshot={
            supplierId:supplier.id,ingredientId:proposalIng.id,
            quantity:1,unit:'gói',baseUnit:'gram',unitsPerPack:'25',
            unitPrice:'10.00',notes:'Same Backend shortage, different proposalId',
            emailContent:null
        };
        const proposalIds=['ai-ln-f2-proposal-a-'+uuid(),'ai-ln-f2-proposal-b-'+uuid()];
        const newProposals=[];
        for(const id of proposalIds) {
            const p=ok(await api('POST','/agent/internal/purchase-proposals',{
                proposalId:id,snapshot:identicalSnapshot
            },{internal:true}),201);
            const ref={version:p.version,contentHash:p.contentHash};
            ok(await api('POST','/agent/purchase-proposals/'+id+'/approve',ref));
            newProposals.push({id,ref,commandId:'ai-ln-f2-command-'+uuid()});
        }
        const proposalBefore=await counts();
        const twoExecute=await Promise.all(newProposals.map(p=>api('POST',
            '/agent/internal/purchase-proposals/'+p.id+'/execute',
            {...p.ref,idempotencyKey:p.commandId},{internal:true}
        )));
        const proposalRequests=await db.purchaseRequest.findMany({
            where:{agentProposalId:{in:proposalIds}}
        });
        const proposalReceipts=await db.agentPurchaseCommandReceipt.findMany({
            where:{purchaseRequestId:{in:proposalRequests.map(p=>p.id)}}
        });
        const twoProposalCase={
            id:'AI-LN-07-APPROVED-PROPOSAL-BYPASS',
            expected:'Two separately approved proposal IDs for one shortage -> one committed PR/receipt; other 409 HOLD with audit',
            ingredientId:proposalIng.id,proposalIds,
            statuses:twoExecute.map(x=>x.status),
            requestIds:proposalRequests.map(x=>x.id),
            receiptKeys:proposalReceipts.map(x=>x.key),
            before:proposalBefore,after:await counts(),
            verdict:proposalRequests.length===1&&proposalReceipts.length===1&&
                twoExecute.filter(x=>x.status===200).length===1&&
                twoExecute.filter(x=>x.status===409).length===1?
                'BACKEND_PROPOSAL_DEDUP_PASS':'FAIL'
        };
        report.cases.push(twoProposalCase);persist();
        // Supplier+ingredient 07 request may exist; test 08 uses an independent
        // second ingredient, allowing real proposal create->ADMIN approve->execute.
        const ing08=ok(await api('POST','/ingredients',{
            sku:tag+'-proposal',name:tag+' Proposal Ingredient',baseUnit:'gram',
            minThreshold:80,costPerBaseUnit:1,expiryClassification:'NON_PERISHABLE'
        }),201);
        // Proposal service requires SupplierIngredient terms. Add the real
        // test-owned mapping with controlled public API where supported.
        const map08=await api('POST','/supplier-products',{
            supplierId:supplier.id,productId:ing08.id,price:10,
            purchaseUnit:'gói',conversionQuantity:25,
            conversionTargetUnit:'gram',minOrderQuantity:1,leadTimeDays:1
        });
        const proposalId='ai-ln-proposal-'+uuid();
        let case08={id:'AI-LN-08',expected:'Post-commit lost acknowledgement; fresh Agent process reads exact DB receipt and Graph checkpoint',
            setupMapStatus:map08.status,verdict:'PARTIAL',blocker:null};
        if(map08.status===201){
            const snapshot={
                supplierId:supplier.id,ingredientId:ing08.id,
                quantity:1,unit:'gói',baseUnit:'gram',unitsPerPack:'25',
                unitPrice:'10.00',notes:'AI-LN test-owned draft',emailContent:null
            };
            const persisted=ok(await api('POST','/agent/internal/purchase-proposals',
                {proposalId,snapshot},{internal:true}),201);
            const ref={version:persisted.version,contentHash:persisted.contentHash};
            const approve=await api('POST','/agent/purchase-proposals/'+proposalId+'/approve',ref);
            case08.approveHttp=approve.status;
            if(approve.status===200){
                const commandId='ai-ln-command-'+uuid();
                const before=await counts();
                const dropped=await api('POST','/agent/internal/purchase-proposals/'+proposalId+'/execute',
                    {...ref,idempotencyKey:commandId},{internal:true,lostAck:true});
                const created=await db.purchaseRequest.findUnique({
                    where:{agentProposalId_agentProposalVersion:{agentProposalId:proposalId,
                        agentProposalVersion:ref.version}}
                });
                const receipts=await db.agentPurchaseCommandReceipt.findMany({
                    where:{purchaseRequestId:created?.id||'NONEXISTENT'}
                });
                case08={...case08,requestId:created?.id??null,proposalId,
                    revision:ref.version,hash:ref.contentHash,
                    responseDropped:Boolean(dropped.networkFailure),
                    before,afterLostAck:await counts(),receiptCount:receipts.length,
                    actual:created?.status??'NOT_PERSISTED'};
                if(created&&receipts.length===1&&dropped.networkFailure){
                    // Simulate process restart after losing the WRITE response.
                    const childEnv={...env,
                        AI_LN_PROPOSAL_REVIEW_REQUEST:uuid(),AI_LN_PROPOSAL_ID:proposalId,
                        AI_LN_PROPOSAL_VERSION:String(ref.version),AI_LN_PROPOSAL_HASH:ref.contentHash,
                        AI_LN_ADMIN_ACTOR:actor.id,AI_LN_PR_ID:created.id};
                    const recovered=spawnSync(process.execPath,[__filename,'--agent-recovery-child'],{
                        cwd:process.cwd(),env:childEnv,encoding:'utf8',windowsHide:true,
                        timeout:90000,maxBuffer:1000000
                    });
                    const match=(recovered.stdout||'').match(/AI_LN_RECOVERED=(\{[^\n]+\})/);
                    case08.agentRestartExit=recovered.status;
                    case08.recovery=match?JSON.parse(match[1]):null;
                    case08.agentRecoveryError=recovered.status===0?null:(recovered.stderr||'').slice(0,600);
                    // Replay original command through authentic internal Backend,
                    // then read independently that no second PR/receipt was made.
                    const replay=await api('POST','/agent/internal/purchase-proposals/'+proposalId+'/execute',
                        {...ref,idempotencyKey:commandId},{internal:true});
                    const after=await counts();
                    const same=await db.purchaseRequest.findMany({where:{agentProposalId:proposalId}});
                    const checkpoint=await db.systemSetting.findUnique({
                        where:{key:'agent.workflow.checkpoint.v1'}
                    });
                    case08={...case08,replayHttp:replay.status,
                        replayPrId:replay.data?.purchaseRequest?.id??null,
                        finalRequests:same.map(x=>x.id),afterReplay:after,
                        checkpointPersisted:Boolean(checkpoint),
                        graphId:case08.recovery?.graphId??null,
                        verdict:recovered.status===0&&replay.status===200&&same.length===1&&
                            same[0].id===created.id&&after.receipt===before.receipt+1&&
                            case08.recovery?.checkpointDurable?'BACKEND_GRAPH_RECOVERY_PASS':'PARTIAL',
                        blocker:null};
                }else case08.blocker='LOST_ACK_OR_COMMITTED_RECEIPT_NOT_PROVED';
            } else case08.blocker='ADMIN_APPROVAL_UNVERIFIED';
        } else case08.blocker='SUPPLIER_INGREDIENT_TERMS_SETUP_UNVERIFIED';
        report.cases.push(case08);persist();

        // AI-LN-10: test ADMIN approves exact version/hash, then a real
        // authorized stock import changes the source before execution. The
        // Backend transaction must revalidate instead of trusting old approval.
        const case10={id:'AI-LN-10',
            expected:'Current stock/policy revalidation after approved proposal; stale execute must 409 and create no PR',
            verdict:'PARTIAL',blocker:null};
        try {
            const ing10=ok(await api('POST','/ingredients',{
                sku:tag+'-changed-stock',name:tag+' Changed Stock',
                baseUnit:'gram',minThreshold:80,costPerBaseUnit:1,
                expiryClassification:'NON_PERISHABLE'
            }),201);
            ok(await api('POST','/supplier-products',{
                supplierId:supplier.id,productId:ing10.id,price:10,
                purchaseUnit:'gói',conversionQuantity:25,
                conversionTargetUnit:'gram',minOrderQuantity:1,leadTimeDays:1
            }),201);
            const proposal10='ai-ln-stockpolicy-'+uuid();
            const created=ok(await api('POST','/agent/internal/purchase-proposals',{
                proposalId:proposal10,snapshot:{
                    supplierId:supplier.id,ingredientId:ing10.id,
                    quantity:1,unit:'gói',baseUnit:'gram',unitsPerPack:'25',
                    unitPrice:'10.00',notes:'AI-LN10 isolated stock drift',
                    emailContent:null
                }
            },{internal:true}),201);
            const reference={version:created.version,contentHash:created.contentHash};
            const approved=ok(await api('POST','/agent/purchase-proposals/'+proposal10+'/approve',
                reference));
            const before=await counts();
            await sleep(80); // ensure committed stock updatedAt > approved proposal creation time
            const stockImport=ok(await api('POST','/ingredients/'+ing10.id+'/import',{
                requestId:uuid(),quantity:9,unit:'gram',unitCost:1,
                batchCode:tag+'-stale-10',
                expirationDate:'2099-01-01T00:00:00.000Z'
            }));
            const result=await api('POST','/agent/internal/purchase-proposals/'+proposal10+'/execute',{
                ...reference,idempotencyKey:'ai-ln-stale-execute-'+uuid()
            },{internal:true});
            const after=await counts();
            const persisted=await db.purchaseRequest.findMany({
                where:{agentProposalId:proposal10}
            });
            const revisions=await db.agentPurchaseProposalVersion.findMany({
                where:{proposalId:proposal10}
            });
            Object.assign(case10,{
                proposalId:proposal10,originalVersion:reference.version,
                approvedByActor:revisions[0]?.approvedById??null,
                realImportId:stockImport?.transaction?.id??null,
                before,after,executeHttp:result.status,
                executeReason:result.status===409?'STALE_APPROVAL_OR_STOCK_POLICY':'UNEXPECTED',
                persistedRequestIds:persisted.map(x=>x.id),
                checkpoint:'GRAPH_POLICY_WRITE_HANDOFF_NOT_CONNECTED',
                verdict:result.status===409&&persisted.length===0&&
                    revisions[0]?.approvedById===actor.id&&
                    after.receipt===before.receipt&&after.purchaseRequest===before.purchaseRequest?
                    'BACKEND_POLICY_HOLD_PASS':'PARTIAL',
                blocker:null
            });
        }catch(error){case10.blocker=failClean(error);}
        report.cases.push(case10);persist();

        // Independent post-run evidence from a fresh Node process BEFORE the
        // uniquely-owned disposable container is removed.
        const verified=spawnSync(process.execPath,[__filename,'--independent-readback-child'],{
            cwd:process.cwd(),env:{...env,AI_LN_READBACK_SOURCE:reportFile},
            encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:3*1024*1024
        });
        const found=(verified.stdout||'').match(/AI_LN_INDEPENDENT_READBACK=(\{[^\n]+\})/);
        if(verified.status===0&&found){
            report.independentReadback=JSON.parse(found[1]);
            const sidecar=path.join(outRoot,'runs',runId+'-INDEPENDENT-READBACK.json');
            fs.writeFileSync(sidecar,JSON.stringify(report.independentReadback,null,2)+'\n');
            report.independentReadbackFile=sidecar;
        }else{
            report.independentReadbackError=(verified.stderr||'').slice(0,1300);
            report.independentReadbackExit=verified.status;
        }
        report.finishedAt=stamp();
        report.conclusion={
            aiLnFullE2ePass:0,backendGraphRecoveryPass:report.cases.filter(c=>
                c.verdict==='BACKEND_GRAPH_RECOVERY_PASS').length,
            verifiedBackendPass:report.cases.filter(c=>c.verdict==='BACKEND_PASS').length,
            verifiedBackendPolicyHold:report.cases.filter(c=>
                c.verdict==='BACKEND_POLICY_HOLD_PASS').length,
            fail:report.cases.filter(c=>c.verdict==='FAIL').length,
            blockedRequirement:'AI-LN-12',
            graphPurchasingIntegration:'NOT_CONNECTED',
            duplicateNeedAuthority:'NOT_DEFINED_OR_VERIFIED_BY_EXISTING_BACKEND'
        };
        persist();
        console.log('AI_LN_RESULT='+JSON.stringify({runId,database:dbName,oid:first[1],
            cases:report.cases.map(c=>({id:c.id,verdict:c.verdict,blocker:c.blocker||null})),
            reportFile}));
    } finally {
        if(db)await db.$disconnect().catch(()=>{});
        await stopServer();
        if(started) {
            try {
                assert.equal(docker(['inspect',container,'--format',
                    '{{index .Config.Labels "db-isolation"}}']),'AI-LN-OWNED');
                docker(['rm','-f',container]);
                report.cleanup.removed=true;
            }catch(error){report.cleanup.error='MANUAL_REVIEW_REQUIRED';}
        }
        report.cleanup.completedAt=stamp();
        persist();
    }
}
