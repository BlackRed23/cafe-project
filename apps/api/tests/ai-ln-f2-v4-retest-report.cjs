'use strict';
// V4-R2: retest after F2-owned fixture update; NEVER modifies V1/V2/V3.
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
assert.equal(process.env.AI_LN_F2_V4_R2_WRITE,'YES');
const repo='D:/KLTN/source/cafe-project';
const folder='D:/KLTN/cafe-project-artifacts/reports/agent/cross-business/ai-ln07-f2-backend-v4-20261121';
const r2=folder+'/retest-r2';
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
const cases=old.currentCases;
assert.equal(old.backendVerdict,'BACKEND_DEDUP_PASS');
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
const header='\n\n---\n\n## V4-R2 verified retest addendum ('+now()+')\n\n';
const table=rows.map(r=>'| '+[r.at,r.command,r.exitCode,
    (r.tests?r.pass+'/'+r.tests:'n/a'),r.fail,r.skip,
    'retest-r2/'+r.evidence].join(' | ')+' |').join('\n');
const summary='Original V4 Backend real PostgreSQL result remains BACKEND_DEDUP_PASS; HTTP 201/409, one PR, two lock waiters; proposal HTTP 200/409, one PR and receipt. Raw trace '+old.runTrace+
    ', independent PostgreSQL '+old.independentPostgresql+
    '. No new DB write was needed for F2 fixture-only retest.\n\n'+
    'Fixed F2 receipt-only VM loader new helper import; no source security bypass. G2 original security-auth-approval.test.cjs remains 15/18 PASS, 3 FAIL due its outdated in-memory Ingredient fixture missing authoritative stock/lot fields. Original G2 source NOT MODIFIED. Separate F2 fixture adapter executes same tests with complete fake authority input and must be reported separately, never as original G2 PASS.\n\n'+
    'Exact commands (UTC), exits, test counts and raw logs:\n\n'+
    '| Timestamp | Command | Exit | Pass/Total | Fail | Skip | Evidence |\n|---|---|---:|---:|---:|---:|---|\n'+table+'\n';
const notes={
    '00-BASELINE.md':'V3 unchanged; V4 initial failure logs also preserved; F2 receipt mock adjustment and G2 handoff described below.\n',
    '01-BUSINESS-IDENTITY-CONTRACT.md':'No change to canonical single-site ingredient LOW_STOCK need. Mock input is not authority in production.\n',
    '02-IMPLEMENTATION-CHANGE-LOG.md':'F2-owned purchase-receipt-validation.test.cjs adds expected purchase-need.guard import stub for receipt-only test; new F2-only ai-ln-f2-g2-adapter.cjs adapts G2 in-memory fixture without editing owner source. Production guard unchanged.\n',
    '03-DEFECT-FIX-RETEST.md':'Real Backend defect remains fixed in isolated V4; F2 scoped regression repeated after fixture correction.\n',
    '04-REAL-CONCURRENCY-E2E.md':'No new DB concurrency run after test-only fixture changes; source Backend bytes were not modified after V4 final real run.\n',
    '05-POSTGRESQL-BEFORE-AFTER.md':'Original V4 independent readback and container cleanup are retained; no shared database write.\n',
    '06-REGRESSION-TEST-LOG.md':'Original F2 62/63 and G2 43/46 failures retained for provenance. R2 retest counts below supersede F2 failure; G2 original three fixture failures remain pending owner handoff.\n',
    '07-D4-G2-HANDOFF.md':'G2 owner must add quantity,reserved,minThreshold,rowVersion,movementCursor,batches to the test Ingredient fake, plus findMany purchaseOrderItem, stockCount/purchaseRequestItem and agentLog fake. See F2 adapter code. No G2 production or test file edited here.\n',
    '08-FINAL-ACCEPTANCE.md':'Backend duplicate fixed with 1 real PR. Full AI-LN Graph WRITE E2E remains unverified; direct G2 original mock 3 FAIL, adapted F2 fixture separate. Never elevate full E2E.\n'
};
for(const [name,note] of Object.entries(notes)){
    const p=path.join(folder,name);
    assert(fs.existsSync(p),name);
    const content=fs.readFileSync(p,'utf8');
    if(!content.includes('## V4-R2 verified retest addendum')){
        fs.appendFileSync(p,header+note+'\n'+summary);
    }
}
const result={schemaVersion:'AI_LN_F2_V4_R2_RETEST',at:now(),backend:'BACKEND_DEDUP_PASS',
    sourceSha256:before,fullGraphE2ePass:0,sourceRevision:old.head,
    sourceRealRun:old.runTrace,sourcePgReadback:old.independentPostgresql,
    originalG2Unmodified:{pass:15,total:18,fail:3,
        evidence:'../commands/04-g2-security.log'},
    commands:rows,fullRegression:'NOT_RUN_OTHER_OWNERS_DIRTY'};
put('V4-R2-RETEST-MANIFEST.json',result);
const walk=p=>fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>{
    const q=path.join(p,e.name);return e.isDirectory()?walk(q):[q];
});
const sums=walk(folder).filter(p=>path.basename(p)!=='SHA256SUMS.txt')
    .map(p=>({name:path.relative(folder,p).replace(/\\/g,'/'),
        hash:sha(fs.readFileSync(p))})).sort((a,b)=>a.name.localeCompare(b.name));
fs.writeFileSync(folder+'/SHA256SUMS.txt',
    sums.map(x=>x.hash+'  '+x.name).join('\n')+'\n');
const failed=rows.filter(x=>x.exitCode!==0);
console.log('F2_V4_R2='+JSON.stringify({
    root:folder,backend:'BACKEND_DEDUP_PASS',
    directG2Original:'15/18; 3 outdated fixture FAIL',
    counts:rows.map(x=>({label:x.label,pass:x.pass,tests:x.tests,
        fail:x.fail,skip:x.skip,exit:x.exitCode})),
    failedCommands:failed.length,hashes:sums.length}));
if(failed.length)process.exitCode=1;
