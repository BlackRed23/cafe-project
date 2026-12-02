'use strict';
// V4-R3: rerun real PostgreSQL after lock ordering + scoped regression.
// NEVER modifies V1/V2/V3 or earlier R2 raw data.
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
assert.equal(process.env.AI_LN_F2_V4_R3_WRITE,'YES');
const repo='D:/KLTN/source/cafe-project';
const folder='D:/KLTN/cafe-project-artifacts/reports/agent/cross-business/ai-ln07-f2-backend-v4-20261121';
const r2=folder+'/retest-r3';
fs.mkdirSync(r2,{recursive:true});
const now=()=>new Date().toISOString();
const sha=b=>createHash('sha256').update(b).digest('hex');
const put=(name,value)=>{
    const file=path.join(r2,name);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');
    return file;
};
const codePaths=[
    'apps/api/src/modules/purchase/purchase.repository.ts',
    'apps/api/src/modules/purchase/purchase.service.ts',
    'apps/api/src/modules/purchase/purchase-need.guard.ts',
    'apps/api/src/modules/agent/purchase-proposal.service.ts',
    'apps/api/tests/purchase-proposal.test.cjs',
    'apps/api/tests/purchase-receipt-validation.test.cjs',
    'apps/api/tests/purchasing-f2-ai-ln-need.test.cjs',
    'apps/api/tests/ai-ln-f2-g2-adapter.cjs'
];
const hashes=()=>Object.fromEntries(codePaths.map(f=>[f,sha(fs.readFileSync(path.join(repo,f)))]));
const before=hashes();
const old=JSON.parse(fs.readFileSync(folder+'/F2-V4-ACCEPTANCE-MANIFEST.json','utf8'));
assert.equal(old.backendVerdict,'BACKEND_DEDUP_PASS');
const rawRuns=fs.readdirSync(folder+'/runs')
    .filter(name=>/^AI-LN-[0-9a-f-]{36}\.json$/.test(name))
    .map(name=>folder+'/runs/'+name)
    .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
assert(rawRuns.length>=3,'Expected separate post-lock PostgreSQL V4 run');
const latestRunFile=rawRuns[0];
const latest=JSON.parse(fs.readFileSync(latestRunFile,'utf8'));
const real07=latest.cases.find(c=>c.id==='AI-LN-07');
const proposal07=latest.cases.find(c=>c.id==='AI-LN-07-APPROVED-PROPOSAL-BYPASS');
assert.equal(latest.cleanup?.removed,true);
assert.equal(latest.database?.owner,'ailn');
assert.equal(latest.database?.sharedCafedbWritten,false);
assert.equal(latest.independentReadback?.dbIdentity?.name,latest.database.name);
assert.equal(latest.independentReadback?.dbIdentity?.oid,latest.database.oid);
assert.equal(real07?.verdict,'BACKEND_DEDUP_PASS');
assert.deepEqual([...real07.statuses].sort(),[201,409]);
assert.equal(real07.newActivePurchaseRequests,1);
assert(real07.lockWaiters>=2);
assert.equal(latest.independentReadback.backend07.linkedCount,1);
assert.equal(proposal07?.verdict,'BACKEND_PROPOSAL_DEDUP_PASS');
assert.deepEqual([...proposal07.statuses].sort(),[200,409]);
assert.equal(latest.independentReadback.backend07Proposal.requests.length,1);
assert.equal(latest.independentReadback.backend07Proposal.receipts.length,1);
const latestTrace=path.relative(folder,latestRunFile).replace(/\\/g,'/');
const latestPostgres=path.relative(folder,latest.independentReadbackFile).replace(/\\/g,'/');
const rows=[];
function command(label,cmd,args){
    const at=now(),isNpm=cmd==='npm.cmd',line=cmd+' '+args.join(' ');
    const res=spawnSync(isNpm?'cmd.exe':cmd,
        isNpm?['/d','/s','/c','npm '+args.join(' ')]:args,
        {cwd:repo,windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:20*1024*1024});
    const stdout=(res.stdout||'')+(res.stderr||'');
    const n=key=>Number((stdout.match(new RegExp('(?:^|\\n)[^\\n]*\\b'+key+' (\\d+)'))||[])[1]??0);
    const row={label,at,command:line,expected:'exit 0',actual:'exit '+String(res.status??-1),
        exitCode:res.status??-1,pass:n('pass'),fail:n('fail'),
        skip:n('skip'),tests:n('tests'),evidence:'commands/'+label+'.log'};
    put(row.evidence,'# TIMESTAMP '+at+'\n# COMMAND '+line+'\n# EXPECTED exit 0\n# ACTUAL '+row.actual+
        '\n# EXIT_CODE '+row.exitCode+'\n# EVIDENCE '+row.evidence+'\n'+stdout);
    rows.push(row);
}
command('00-git-revision','git',['rev-parse','HEAD']);
command('01-f2-focused','node',['--test',
    'apps/api/tests/purchasing-f2-ai-ln-need.test.cjs',
    'apps/api/tests/purchase-proposal.test.cjs']);
command('02-f2-scoped','node',['--test',
    'apps/api/tests/purchasing-f2-reorder-eligibility.test.cjs',
    'apps/api/tests/purchase-proposal.test.cjs',
    'apps/api/tests/purchase-receipt-validation.test.cjs',
    'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
    'apps/agent/tests/purchasing-pur-http-read.test.cjs']);
command('03-ai-ln-focused','node',['--test',
    'apps/agent/tests/ai-ln-cross-business.test.cjs',
    'apps/agent/tests/ai-ln-graph-bridge.test.cjs']);
command('04-g2-nonobsolete','node',['--test',
    'apps/agent/tests/security-g2-audit-guard.test.cjs',
    'apps/agent/tests/security-g2-hardening.test.cjs',
    'apps/agent/tests/security-tool-boundaries.test.cjs']);
command('05-g2-f2-fixture-adapter','node',['--test',
    'apps/api/tests/ai-ln-f2-g2-adapter.cjs']);
command('06-d4-scoped','node',['--test',
    'apps/agent/tests/langgraph-agent-workflow.test.cjs',
    'apps/agent/tests/langgraph-ai18-backend-review.test.cjs',
    'apps/agent/tests/langgraph-backend-risk-safety.test.cjs',
    'apps/agent/tests/langgraph-joint-readonly.test.cjs',
    'apps/agent/tests/session-d4-live-authority.test.cjs']);
command('07-api-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/api']);
command('08-api-build','npm.cmd',['run','build','-w','@cafe-project/api']);
command('09-agent-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/agent']);
command('10-agent-build','npm.cmd',['run','build','-w','@cafe-project/agent']);
assert.deepEqual(hashes(),before,'F2 source changed during retest');
const header='\n\n---\n\n## V4-R3 verified retest addendum ('+now()+')\n\n';
const table=rows.map(r=>'| '+[r.at,r.command,r.exitCode,
    (r.tests?r.pass+'/'+r.tests:'n/a'),r.fail,r.skip,
    'retest-r3/'+r.evidence].join(' | ')+' |').join('\n');
const summary='Original V4 Backend real PostgreSQL result remains BACKEND_DEDUP_PASS; HTTP 201/409, one PR, two lock waiters; proposal HTTP 200/409, one PR and receipt. Raw trace '+old.runTrace+
    ', independent PostgreSQL '+old.independentPostgresql+
    '. NEW post-lock V4 REAL isolated PostgreSQL verification (fresh DB) '+
    latest.database.name+' OID '+latest.database.oid+' owner '+latest.database.owner+
    ', two waiters='+real07.lockWaiters+', HTTP='+real07.statuses.join('/')+
    ', one PR, proposal HTTP='+proposal07.statuses.join('/')+
    ', one approved PR+receipt, two independent Graph READ checkpoints. New runId '+
    latest.runId+'. Trace '+latestTrace+', independent readback '+latestPostgres+
    '; test container removed '+latest.cleanup.completedAt+'.\n\n'+
    'Fixed F2 receipt-only VM loader new helper import; no source security bypass. G2 original security-auth-approval.test.cjs remains 15/18 PASS, 3 FAIL due its outdated in-memory Ingredient fixture missing authoritative stock/lot fields. Original G2 source NOT MODIFIED. Separate F2 fixture adapter executes same tests with complete fake authority input and must be reported separately, never as original G2 PASS.\n\n'+
    'Exact commands (UTC), exits, test counts and raw logs:\n\n'+
    '| Timestamp | Command | Exit | Pass/Total | Fail | Skip | Evidence |\n|---|---|---:|---:|---:|---:|---|\n'+table+'\n';
const notes={
    '00-BASELINE.md':'V3 unchanged; V4 initial failure logs also preserved; F2 receipt mock adjustment and G2 handoff described below.\n',
    '01-BUSINESS-IDENTITY-CONTRACT.md':'F2 source now acquires advisory ingredient lock THEN Ingredient row FOR UPDATE for both PR and proposal writers. This prevents inventory state mutation in the verification-to-insert gap, preserving the same source identity across two Agent runs. No schema migration.\n',
    '02-IMPLEMENTATION-CHANGE-LOG.md':'F2 purchase-need.guard.ts now implements lockAutomaticIngredientSource: advisory then Ingredient row FOR UPDATE; purchase-proposal.service.ts obtains it BEFORE stockStillCurrent. F2 unit source-guard fixture asserts lock ordering. Real new DB acceptance repeated.\n',
    '03-DEFECT-FIX-RETEST.md':'Fresh isolated PostgreSQL after lock order returned BACKEND_DEDUP_PASS. Source readback and full commands recorded below.\n',
    '04-REAL-CONCURRENCY-E2E.md':'NEW genuine database run after row-lock patch independently confirmed two advisory lock waiters, HTTP 201/409, only one PR, and two approved proposal routes 200/409. Not full LangGraph WRITE.\n',
    '05-POSTGRESQL-BEFORE-AFTER.md':'NEW isolated DB name/OID/owner, creation/counts and independent readback available from '+latestTrace+' and '+latestPostgres+'. R2 raw preserved.\n',
    '06-REGRESSION-TEST-LOG.md':'Original F2 62/63 and G2 43/46 failures retained for provenance. R2 retest counts below supersede F2 failure; G2 original three fixture failures remain pending owner handoff.\n',
    '07-D4-G2-HANDOFF.md':'G2 owner must add quantity,reserved,minThreshold,rowVersion,movementCursor,batches to the test Ingredient fake, plus findMany purchaseOrderItem, stockCount/purchaseRequestItem and agentLog fake. See F2 adapter code. No G2 production or test file edited here.\n',
    '08-FINAL-ACCEPTANCE.md':'BACKEND_DEDUP_PASS reverified after row lock via real JWT HTTP/PG and proposal service. Full AI-LN Graph WRITE E2E remains unverified, direct G2 original mock 3 FAIL; F2 adapted fixture separate. Never elevate full E2E.\n'
};
for(const [name,note] of Object.entries(notes)){
    const p=path.join(folder,name);
    assert(fs.existsSync(p),name);
    const content=fs.readFileSync(p,'utf8');
    if(!content.includes('## V4-R3 verified retest addendum')){
        fs.appendFileSync(p,header+note+'\n'+summary);
    }
}
const result={schemaVersion:'AI_LN_F2_V4_R3_RETEST',at:now(),backend:'BACKEND_DEDUP_PASS',
    sourceSha256:before,fullGraphE2ePass:0,sourceRevision:old.head,
    sourceRealRun:latestTrace,sourcePgReadback:latestPostgres,
    isolatedPostLockRunId:latest.runId,isolatedDatabase:latest.database,
    isolatedCleanup:latest.cleanup,backendHttp:real07.statuses,
    proposalHttp:proposal07.statuses,lockWaiters:real07.lockWaiters,
    originalG2Unmodified:{pass:15,total:18,fail:3,
        evidence:'../commands/04-g2-security.log'},
    commands:rows,fullRegression:'NOT_RUN_OTHER_OWNERS_DIRTY'};
put('V4-R3-RETEST-MANIFEST.json',result);
const walk=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>{
    const q=path.join(p,e.name);return e.isDirectory()?walk(q):[q];
});
const sums=walk(folder).filter(p=>path.basename(p)!=='SHA256SUMS.txt')
    .map(p=>({name:path.relative(folder,p).replace(/\\/g,'/'),
        hash:sha(fs.readFileSync(p))})).sort((a,b)=>a.name.localeCompare(b.name));
fs.writeFileSync(folder+'/SHA256SUMS.txt',
    sums.map(x=>x.hash+'  '+x.name).join('\n')+'\n');
const failed=rows.filter(x=>x.exitCode!==0);
console.log('F2_V4_R3='+JSON.stringify({
    root:folder,backend:'BACKEND_DEDUP_PASS',
    directG2Original:'15/18; 3 outdated fixture FAIL',
    counts:rows.map(x=>({label:x.label,pass:x.pass,tests:x.tests,
        fail:x.fail,skip:x.skip,exit:x.exitCode})),
    failedCommands:failed.length,hashes:sums.length}));
if(failed.length)process.exitCode=1;
