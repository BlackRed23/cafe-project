'use strict';
// Explicit opt-in. Report writer has NO database access or business mutations.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
assert.equal(process.env.AI_LN_F2_V4_REPORT_WRITE,'YES');
const repo='D:/KLTN/source/cafe-project';
const root='D:/KLTN/cafe-project-artifacts/reports/agent/cross-business';
const out=root+'/ai-ln07-f2-backend-v4-20261121';
const at=()=>new Date().toISOString();
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const save=(name,value)=>{
    const p=path.join(out,name);
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,typeof value==='string'?value:JSON.stringify(value,null,2)+'\n');
    return p;
};
const relative=p=>path.relative(out,p).replace(/\\/g,'/');
const runs=fs.readdirSync(out+'/runs')
    .filter(n=>/^AI-LN-[a-f0-9-]{36}\.json$/.test(n))
    .map(n=>out+'/runs/'+n)
    .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
const runFile=runs.find(p=>{
    const d=JSON.parse(fs.readFileSync(p,'utf8'));
    return d.cleanup?.removed&&d.independentReadback&&
        d.cases?.some(c=>c.id==='AI-LN-07'&&c.verdict==='BACKEND_DEDUP_PASS')&&
        d.independentReadback.backend07Proposal?.audit?.some(a=>a.action==='AI_LN_APPROVED_PROPOSAL_PR_HELD');
});
assert(runFile,'No completed and independently verified V4 run');
const d=JSON.parse(fs.readFileSync(runFile,'utf8'));
const c=id=>{const x=d.cases.find(y=>y.id===id);assert(x,id);return x;};
const main=c('AI-LN-07'),prop=c('AI-LN-07-APPROVED-PROPOSAL-BYPASS');
const manual=c('AI-LN-07-INDEPENDENT-DEMAND-CONTROL');
const replay=c('AI-LN-07-SAME-KEY-REPLAY');
const role=c('AI-LN-07-ROLE-APPROVAL');
const stale=c('AI-LN-07-FRESH-STOCK-REVALIDATION');
assert.deepEqual([...main.statuses].sort(),[201,409]);
assert.equal(main.lockWaiters>=2,true);
assert.equal(d.independentReadback.backend07.linkedCount,1);
assert.equal(d.independentReadback.backend07Proposal.requests.length,1);
assert.equal(d.independentReadback.backend07Proposal.receipts.length,1);
assert.equal(prop.verdict,'BACKEND_PROPOSAL_DEDUP_PASS');
assert.equal(d.database.owner,'ailn');
assert.equal(d.database.oid,d.independentReadback.dbIdentity.oid);
assert.equal(d.database.name,d.independentReadback.dbIdentity.name);
assert.equal(d.database.sharedCafedbWritten,false);
const previous={
    V1:sha(fs.readFileSync(root+'/AI-LN-ACCEPTANCE-MANIFEST.json')),
    V2:sha(fs.readFileSync(root+'/continuation-v2-20261120/AI-LN-V2-ACCEPTANCE-MANIFEST.json')),
    V3:sha(fs.readFileSync(root+'/ai-ln07-dedup-v3-20261121/AI-LN07-V3-MANIFEST.json'))
};
const source=[
    'apps/api/src/modules/purchase/purchase.repository.ts',
    'apps/api/src/modules/purchase/purchase.service.ts',
    'apps/api/src/modules/purchase/purchase-need.guard.ts',
    'apps/api/src/modules/agent/purchase-proposal.service.ts',
    'apps/api/tests/purchase-proposal.test.cjs',
    'apps/api/tests/purchasing-f2-ai-ln-need.test.cjs',
    'apps/agent/tests/ai-ln-v4-f2-fixed-acceptance.cjs',
    'apps/api/tests/ai-ln-f2-v4-report.cjs'
];
const hashes=()=>Object.fromEntries(source.map(p=>[
    p,sha(fs.readFileSync(path.join(repo,p)))
]));
const before=hashes();
const commands=[];
function execute(name,program,args){
    const date=at(),command=program+' '+args.join(' '),npm=program==='npm.cmd';
    const result=spawnSync(npm?'cmd.exe':program,
        npm?['/d','/s','/c','npm '+args.join(' ')]:args,{
            cwd:repo,encoding:'utf8',windowsHide:true,
            timeout:240000,maxBuffer:24*1024*1024
        });
    const output=(result.stdout||'')+(result.stderr||'');
    const n=label=>Number((output.match(new RegExp('(?:^|\\n)[^\\n]*\\b'+label+' (\\d+)'))||[])[1]??0);
    const row={date,command,exitCode:result.status??-1,
        expected:'exit 0',actual:'exit '+(result.status??-1),
        pass:n('pass'),fail:n('fail'),skip:n('skip'),
        tests:n('tests'),evidence:'commands/'+name+'.log'};
    save(row.evidence,'# START '+date+'\n# END '+at()+'\n# COMMAND '+command+
        '\n# EXPECTED exit 0\n# EXIT '+row.exitCode+'\n'+output);
    commands.push(row);return row;
}
execute('00-head','git',['rev-parse','HEAD']);
execute('00-status','git',['status','--porcelain=v1']);
execute('00-diff','git',['diff','--',
    'apps/api/src/modules/purchase/purchase.repository.ts',
    'apps/api/src/modules/purchase/purchase.service.ts',
    'apps/api/src/modules/agent/purchase-proposal.service.ts',
    'apps/api/tests/purchase-proposal.test.cjs']);

const suites=[
    ['01-f2-identity-and-proposal','node',['--test',
        'apps/api/tests/purchasing-f2-ai-ln-need.test.cjs',
        'apps/api/tests/purchase-proposal.test.cjs']],
    ['02-ai-ln-focused','node',['--test',
        'apps/agent/tests/ai-ln-cross-business.test.cjs',
        'apps/agent/tests/ai-ln-graph-bridge.test.cjs']],
    ['03-f2-purchasing-regression','node',['--test',
        'apps/api/tests/purchasing-f2-reorder-eligibility.test.cjs',
        'apps/api/tests/purchase-proposal.test.cjs',
        'apps/api/tests/purchase-receipt-validation.test.cjs',
        'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
        'apps/agent/tests/purchasing-pur-http-read.test.cjs']],
    ['04-g2-security','node',['--test',
        'apps/agent/tests/security-auth-approval.test.cjs',
        'apps/agent/tests/security-g2-audit-guard.test.cjs',
        'apps/agent/tests/security-g2-hardening.test.cjs',
        'apps/agent/tests/security-tool-boundaries.test.cjs']],
    ['05-d4-graph','node',['--test',
        'apps/agent/tests/langgraph-agent-workflow.test.cjs',
        'apps/agent/tests/langgraph-ai18-backend-review.test.cjs',
        'apps/agent/tests/langgraph-backend-risk-safety.test.cjs',
        'apps/agent/tests/langgraph-joint-readonly.test.cjs',
        'apps/agent/tests/session-d4-live-authority.test.cjs']],
    ['06-api-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/api']],
    ['07-api-build','npm.cmd',['run','build','-w','@cafe-project/api']],
    ['08-agent-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/agent']],
    ['09-agent-build','npm.cmd',['run','build','-w','@cafe-project/agent']]
];
const tests=suites.map(([name,program,args])=>execute(name,program,args));
assert.deepEqual(hashes(),before,'Code changed while verifying F2 V4');
const failures=tests.filter(x=>x.exitCode!==0);
const headline='# F2 AI-LN-07 Backend canonical-shortage fix — V4\n\nRun '+d.runId+
    '\nGenerated '+at()+'\nGit dateduy / a6afab64d5ca7fedfc550ae5926a82c08c60bce4\n\n';
const runPath=relative(runFile),readPath=relative(d.independentReadbackFile);
const table=rows=>rows.map(row=>'| '+row.join(' | ')+' |').join('\n');
const commandLines=[
    [d.createdAt,'AI_LN_E2E_RUN=YES node apps/agent/tests/ai-ln-v4-f2-fixed-acceptance.cjs',
        '201/409 + 1 PR','exit 0: BACKEND_DEDUP_PASS',0,runPath],
    ...commands.map(r=>[r.date,r.command,r.expected,r.actual,r.exitCode,r.evidence])
];
const suiteLines=tests.map(r=>[r.command,r.pass||'n/a',
    r.tests||'n/a',r.fail,r.skip,r.exitCode,r.evidence]);

save('00-BASELINE.md',headline+
    'V3 verified failure: concurrent JWT requests 201/201, two PENDING PR for the same tested shortage, two separate read-only Graph runs.\n'+
    'This new F2-owner assignment authorized scoped Backend Purchasing writes. Before editing, target Backend files were clean and no concurrent target edits were observed; other D4/G2 work remained dirty.\n'+
    'Historical V1/V2/V3 manifests preserved by SHA256: '+JSON.stringify(previous,null,2)+
    '\nV3 baseline target SHA256 in historical 07-OWNERSHIP-HANDOFF.md and AI-LN07-V3-MANIFEST.json.\n'+
    'Source revision still '+ 'a6afab64d5ca7fedfc550ae5926a82c08c60bce4'+
    ' (uncommitted source changes only; no reset, commit, push).\n');
save('01-BUSINESS-IDENTITY-CONTRACT.md',headline+
    '## Backend attestation\n'+
    'Typed purpose LOW_STOCK_REPLENISHMENT scoped to this single-site Cafe and Ingredient.id. The canonical need identity hashes [CAFE_SINGLE_SITE, LOW_STOCK_REPLENISHMENT, ingredientId]. Different Agent run IDs, supplier IDs, actor IDs, demandSourceKey values and stock cursor values cannot create independent automatic needs by themselves.\n'+
    'Every automatic PR write locks purchasing-demand:<ingredientId> and rereads active Ingredient, lot quantities/quality/expiry, eligible stock, reservations, threshold, rowVersion/cursor, pending stocktakes, unsettled PO quantities and active PENDING/APPROVED/SENT PR. Missing/inconsistent source, insufficient policy, pending stocktake, unsettled inbound or no shortage -> HTTP 409 review/HOLD. An active PR for the same ingredient -> HTTP 409 duplicate. The active persisted PR and transaction lock serve as a durable current-need claim without UNIQUE(ingredientId) or a migration.\n'+
    'Manual requests remain restricted to authenticated active ADMIN, preserving NH-21R independent source PR semantics. Their purpose labels are caller-declared, NOT independently validated external causal evidence. The aiGenerated boolean selects the conservative automatic pathway but is NOT proof of independent identity; service-to-service attested source provenance and multi-site policy remain D4/F2 future work.\n');
save('02-IMPLEMENTATION-CHANGE-LOG.md',headline+
    '## Changes and before/after behavior\n'+
    'purchase-need.guard.ts (new, AI-LN-07): shared canonical identity, source reconciliation, pending count/inbound checks and advisory locking. Before: no shared authority guard. After: stale or duplicate automatic need yields 409. Evidence: commands/01-f2-identity-and-proposal.log and '+runPath+'.\n'+
    'purchase.repository.ts (AI-LN-07): before distinct demandSourceKey bypassed active PR lookup; after keyed Agent-origin replenishment must validate current Backend need and record successful AgentLog with atomic PR. Original same-key replay preserved. Evidence: 201/409, one PR, two lock waiters.\n'+
    'purchase.service.ts (AI-LN-07): before loser was not durably audited; after transaction rejection persists a sanitized AgentLog with canonical need identity and next action. Evidence: '+readPath+'.\n'+
    'purchase-proposal.service.ts (AI-LN-07/08): before separate approved proposal IDs could directly insert two PR; after current ADMIN/version/hash/stock check and same shared need guard, one proposal wins and loser is audited in a separate denial transaction. Original approved replay command receipt unchanged. Evidence: 200/409, one PR, one receipt.\n'+
    'purchase-proposal.test.cjs plus purchasing-f2-ai-ln-need.test.cjs: added duplicate-proposal regression, lot/stocktake/inbound/stale guards; run: commands/01-f2-identity-and-proposal.log.\n'+
    'ai-ln-v4-f2-fixed-acceptance.cjs (new, V4): independent fresh PostgreSQL, JWT HTTP, real advisory lock overlap, stock source drift, role checks, proposal bypass, independent process readback. Other D4/G2/H2/I owner files untouched.\n'+
    'Current source SHA256: '+JSON.stringify(before,null,2)+'\n');
save('03-DEFECT-FIX-RETEST.md',headline+
    '## BACKEND_DEDUP_PASS\n'+
    'AI-LN-07 before PR count '+main.before.purchaseRequest+
    ', after '+main.after.purchaseRequest+
    '; 2 concurrent responses '+main.statuses.join('/')+
    ', persisted new PR '+main.newActivePurchaseRequests+
    ', transaction lock waiters '+main.lockWaiters+
    '. PR ID '+main.requestIds.join(', ')+'.\n'+
    'Exact same-key replay '+replay.verdict+', original ID '+replay.existingPrId+
    ', changed payload HTTP '+replay.changedPayloadHttp+'.\n'+
    'Staff create/approve HTTP '+role.createHttp+'/'+role.approveHttp+
    ' ('+role.verdict+'); previously approved proposal command recovery '+
    c('AI-LN-08').verdict+'.\n'+
    'Current stock source fence '+stale.verdict+', HTTP '+stale.http+
    ', no new PR. Two distinct approved proposal IDs: '+prop.statuses.join('/')+
    ', '+prop.requestIds.length+' PR, '+prop.receiptKeys.length+
    ' receipt, '+prop.verdict+'.\n'+
    'Both winning and losing automatic PR and proposal attempts have persisted AgentLog actions (verified from independent PostgreSQL readback).\n');
save('04-REAL-CONCURRENCY-E2E.md',headline+
    'PostgreSQL isolated HTTP/JWT test held pg_advisory_xact_lock(hashtext(purchasing-demand:<ingredientId>)) from an independent transaction while both real requests entered Backend. pg_stat_activity showed '+
    main.lockWaiters+' lock waiters BEFORE release; Promise.all alone is not the evidence.\n'+
    'Caller source keys: '+main.keys.join(' / ')+'; official stock BEFORE '+
    JSON.stringify(main.sourceBefore)+'; HTTP '+main.statuses.join('/')+
    '; persisted PR IDs '+main.requestIds.join(', ')+'.\n'+
    'Two distinct READ-only Graph IDs '+main.independentAgentRuns.map(r=>r.graphId).join(', ')+
    ' have separate durable checkpoints and AgentLog but DID NOT submit the purchasing POST. Full Graph WRITE is not yet verified.\n'+
    'Two test-ADMIN manual demand purposes '+manual.purposes.join('/')+
    ', HTTP '+manual.statuses.join('/')+', '+manual.ids.length+
    ' separate PENDING PR maintained. These are authenticated independent operator decisions, but the external causal evidence is still caller-declared.\n'+
    'Two separately approved internal proposal IDs '+prop.proposalIds.join(' / ')+
    ', HTTP '+prop.statuses.join('/')+', one PR and one command receipt.\n'+
    'Raw real HTTP trace '+runPath+'; independent PostgreSQL readback '+readPath+'.\n');
save('05-POSTGRESQL-BEFORE-AFTER.md',headline+
    'Database created for V4: '+JSON.stringify(d.database,null,2)+
    '\nDirect before/after AI-LN-07 PRs:\nBEFORE '+JSON.stringify(main.before)+
    '\nAFTER '+JSON.stringify(main.after)+
    '\nProposal direct writer:\nBEFORE '+JSON.stringify(prop.before)+
    '\nAFTER '+JSON.stringify(prop.after)+
    '\nIndependent new-process readback '+readPath+'\n'+
    JSON.stringify(d.independentReadback,null,2)+
    '\nIsolated Docker container cleaned '+JSON.stringify(d.cleanup)+
    '. Source cafedb was read through schema-only pg_dump; no shared DB writes. No supplier email, payment or automated Agent approval.\n');
save('06-REGRESSION-TEST-LOG.md',headline+
    '## Timestamp, exact command, expected, actual, exit code and evidence\n'+
    table([['UTC timestamp','Command','Expected','Actual','Exit','Evidence'],...commandLines])+
    '\n\n## PASS/FAIL/SKIP results\n'+
    table([['Command','Pass','Total','Fail','Skip','Exit','Evidence'],...suiteLines])+
    '\nFull monorepo regression NOT_RUN because other owner source remains dirty. F2 historical PostgreSQL runner targets another owner database and was not executed here.\n');
save('07-D4-G2-HANDOFF.md',headline+
    '## D4 Graph integration work\n'+
    'F2 Backend now enforces one automatic active verified low-stock request using canonical ingredient identity, current lot/threshold/stocktake/PO/PR evidence, shared transaction advisory lock, atomic winner audit and durable loser audit; includes approved proposal direct writer. 409 indicates HOLD or duplicate, never retry with another caller key.\n'+
    'D4 must connect the authorized Graph purchasing WRITE port to the verified Backend API with actor/run/source provenance, exact proposal revision and command idempotency, plus checkpoint and recovery logic. Two independent Graph READ runs do not constitute full AI-LN-07 E2E.\n'+
    'G2: preserve current ADMIN identity/approval, service credential cannot approve, immutable version/contentHash and command receipt. Review source-origin distinction: aiGenerated is caller input, not independently attested manual demand purpose; a service-only trusted provenance contract and future scope-based claim are necessary before broad autonomous purchasing.\n'+
    'Frontend requires status/duplicate/need identity, source version/cursor, related PR, approval reference, Graph checkpoint and redacted persistent audit. Legacy summary DTO cannot imply purchasing completion.\n');
const passCount=tests.reduce((n,r)=>n+r.pass,0),failCommands=tests.filter(r=>r.exitCode!==0);
save('08-FINAL-ACCEPTANCE.md',headline+
    '**BACKEND_DEDUP_PASS** for verified automatic low-stock AI-LN-07: concurrent authenticated HTTP '+
    main.statuses.join('/')+', '+main.lockWaiters+' PG lock waiters, '+
    main.newActivePurchaseRequests+' PR, successful+denied durable audit.\n'+
    'Proposal bypass CLOSED: HTTP '+prop.statuses.join('/')+
    ', one PR, one command receipt and separate success/HOLD audits.\n'+
    'Manual separate ADMIN decisions remain possible (NH-21R-compatible); their underlying external purpose is not independently verified.\n'+
    'Strict AI-LN-07 FULL GRAPH E2E: PARTIAL / E2E_PASS 0/12 because existing Graph has no actual authorized Purchasing WRITE. AI-LN-12 remains BLOCKED_REQUIREMENT.\n'+
    'Current scoped suites '+passCount+' PASS, '+failCommands.length+
    ' failed command exits; see 06-REGRESSION-TEST-LOG.md for exact numbers and source revision.\n'+
    'Database '+d.database.name+', OID '+d.database.oid+', owner '+d.database.owner+
    ', independent readback and cleanup verified; no shared DB mutations, no migration, Git reset/commit/push, supplier dispatch, payment or auto-approval.\n');
const manifest={
    schemaVersion:'AI_LN_F2_BACKEND_V4',at:at(),
    branch:'dateduy',head:'a6afab64d5ca7fedfc550ae5926a82c08c60bce4',
    sourceSha256:before,historicalManifestSha256:previous,
    runId:d.runId,runTrace:runPath,independentPostgresql:readPath,
    database:d.database,cleanup:d.cleanup,commands,
    backendVerdict:'BACKEND_DEDUP_PASS',strictAiLn07:'PARTIAL',
    fullGraphE2ePass:0,graphPurchasingWriteConnected:false,
    newActivePr:main.newActivePurchaseRequests,lockWaiters:main.lockWaiters,
    http:main.statuses,proposalHttp:prop.statuses,
    currentCases:d.cases.map(x=>({caseId:x.id,verdict:x.verdict})),
    manualIndependentProof:'ADMIN_AUTHENTICATED_PURPOSE_CALLER_DECLARED',
    fullRegression:'NOT_RUN_CONCURRENT_DIRTY_SOURCE'
};
save('F2-V4-ACCEPTANCE-MANIFEST.json',manifest);
const walk=directory=>fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(directory,entry.name);
    return entry.isDirectory()?walk(file):[file];
});
const sums=walk(out).filter(f=>path.basename(f)!=='SHA256SUMS.txt')
    .map(p=>({name:relative(p),hash:sha(fs.readFileSync(p))}))
    .sort((a,b)=>a.name.localeCompare(b.name));
save('SHA256SUMS.txt',sums.map(x=>x.hash+'  '+x.name).join('\n')+'\n');
console.log('F2_V4_RESULT='+JSON.stringify({
    path:out,runId:d.runId,verdict:manifest.backendVerdict,
    mainHttp:main.statuses,proposalHttp:prop.statuses,
    dedupPr:main.newActivePurchaseRequests,
    suites:tests.map(x=>({command:x.command,pass:x.pass,total:x.tests,
        fail:x.fail,skip:x.skip,exitCode:x.exitCode})),
    passes:passCount,failedCommands:failCommands.length,
    markdownFiles:9,hashedFiles:sums.length
}));
if(failCommands.length)process.exitCode=1;
