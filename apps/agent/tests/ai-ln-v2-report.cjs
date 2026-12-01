'use strict';
/**
 * AI-LN continuation REPORT-ONLY. Versioned append-only document updates.
 * Never runs DB writes or mutates D4/F2/G2/H2/I reports or source.
 */
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root='D:/KLTN/cafe-project-artifacts/reports/agent/cross-business';
const v2=path.join(root,'continuation-v2-20261120');
const repo='D:/KLTN/source/cafe-project';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const save=(name,data)=>{
    const file=path.join(v2,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
    return file;
};
assert.equal(process.env.AI_LN_V2_REPORT_WRITE,'YES');
const runs=fs.readdirSync(path.join(v2,'runs'))
    .filter(x=>/^AI-LN-[0-9a-f-]{36}\.json$/.test(x))
    .map(x=>path.join(v2,'runs',x))
    .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs);
assert(runs.length,'No isolated real acceptance runs');
const runFile=runs.find(file=>{
    const row=JSON.parse(fs.readFileSync(file,'utf8'));
    return row.cases?.length>=5 && row.independentReadback &&
        row.cleanup?.removed===true;
});
assert(runFile,'No complete real run with independent readback and owned-container cleanup');
const data=JSON.parse(fs.readFileSync(runFile,'utf8'));
assert.equal(data.database.sharedCafedbWritten,false);
assert.equal(data.database.isolated,true);
assert.equal(data.database.owner,'ailn');
assert.equal(data.database.oid,data.independentReadback.dbIdentity.oid);
assert.equal(data.database.name,data.independentReadback.dbIdentity.name);
const byId=new Map(data.cases.map(c=>[c.id,c]));
const ids=Array.from({length:12},(_,i)=>'AI-LN-'+String(i+1).padStart(2,'0'));
const vStatus={
    'AI-LN-01':'PARTIAL','AI-LN-02':'PARTIAL','AI-LN-03':'PARTIAL',
    'AI-LN-04':'PARTIAL','AI-LN-05':'PARTIAL','AI-LN-06':'PARTIAL',
    'AI-LN-07':'FAIL','AI-LN-08':'PARTIAL','AI-LN-09':'PARTIAL',
    'AI-LN-10':'PARTIAL','AI-LN-11':'PARTIAL',
    'AI-LN-12':'BLOCKED_REQUIREMENT'
};
assert.equal(ids.filter(id=>vStatus[id]==='PARTIAL').length,10);
assert.equal(data.cases.length,5);
const createdAt=new Date().toISOString();
const statusTable=ids.map(id=>{
    const c=byId.get(id);
    return '| '+[
        id,vStatus[id],c?.verdict??'NOT_RUN_IN_V2',
        id==='AI-LN-07'?'Two real 201; two active PR; 2 distinct Graph runs':
        id==='AI-LN-08'?'Real post-commit lost-ack; new Agent process, exact receipt/replay':
        id==='AI-LN-05'?'Real STAFF stocktake + test ADMIN approve during read':
        id==='AI-LN-06'?'Real authorized import during read; HOLD':
        id==='AI-LN-10'?'Test ADMIN approval + committed stock drift, execute 409':
        id==='AI-LN-12'?'Original expected behavior incomplete':
        'Not executed as complete case-specific HTTP→Graph→DB'
    ].join(' | ')+' |';
}).join('\n');
const baseline=[
    'AI-LN-01-12-BUSINESS-E2E-VERIFICATION.md',
    'AI-LN-01-12-DEFECT-LOG.md',
    'AI-LN-CROSS-MODULE-INTEGRATION-CONTRACT.md',
    'AI-LN-FRONTEND-API-HANDOFF.md',
    'AI-LN-ACCEPTANCE-SUMMARY.md'
];
const backup=path.join(v2,'baseline-v1-snapshot');
fs.mkdirSync(backup,{recursive:true});
const before={};
for(const file of [...baseline,'AI-LN-ACCEPTANCE-MANIFEST.json','SHA256SUMS.txt']){
    const from=path.join(root,file);
    assert(fs.existsSync(from));
    const to=path.join(backup,file);
    if(!fs.existsSync(to))fs.copyFileSync(from,to);
    before[file]={sha256:sha(fs.readFileSync(to)),bytes:fs.statSync(to).size};
}
function command(name,exe,args){
    const isNpm=exe==='npm.cmd';
    const actual=isNpm?'cmd.exe':exe;
    const argList=isNpm?['/d','/s','/c','npm '+args.join(' ')]:args;
    const res=spawnSync(actual,argList,{
        cwd:repo,encoding:'utf8',windowsHide:true,
        timeout:180000,maxBuffer:15*1024*1024
    });
    const out=(res.stdout||'')+(res.stderr||'');
    const exact=exe+' '+args.join(' ');
    save('verification/'+name+'.log',
        '# GENERATED_AT='+createdAt+'\n# COMMAND='+exact+
        '\n# EXIT_CODE='+String(res.status??-1)+'\n'+out);
    const m=out.match(/(?:^|\n)[^\n]*\btests (\d+)/);
    const p=out.match(/(?:^|\n)[^\n]*\bpass (\d+)/);
    const f=out.match(/(?:^|\n)[^\n]*\bfail (\d+)/);
    return {name,command:exact,exitCode:res.status??-1,
        tests:m?Number(m[1]):null,pass:p?Number(p[1]):null,
        fail:f?Number(f[1]):null,log:'verification/'+name+'.log',
        error:res.error?.code??null};
}
const gitHead=command('00-git-head','git',['rev-parse','HEAD']);
const gitStatus=command('00-git-status','git',['status','--porcelain=v1']);
const verification=[
    command('01-ai-ln-focused','node',['--test',
        'apps/agent/tests/ai-ln-cross-business.test.cjs',
        'apps/agent/tests/ai-ln-graph-bridge.test.cjs']),
    command('02-ai-ln-related-regression','node',['--test',
        'apps/agent/tests/planning-pln01-pln10.test.cjs',
        'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
        'apps/agent/tests/purchasing-pur-http-read.test.cjs',
        'apps/agent/tests/session-d4-live-authority.test.cjs']),
    command('03-backend-graph-policy-regression','node',['--test',
        'apps/api/tests/purchase-proposal.test.cjs',
        'apps/api/tests/purchase-receipt-validation.test.cjs',
        'apps/agent/tests/langgraph-ai18-backend-review.test.cjs',
        'apps/agent/tests/langgraph-backend-risk-safety.test.cjs']),
    command('04-agent-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/agent']),
    command('05-api-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/api']),
    command('06-agent-build','npm.cmd',['run','build','-w','@cafe-project/agent']),
    command('07-api-build','npm.cmd',['run','build','-w','@cafe-project/api'])
];
const runRelative=path.relative(v2,runFile).replace(/\\/g,'/');
const readbackRelative=path.relative(v2,data.independentReadbackFile).replace(/\\/g,'/');
const caseDetails=data.cases.map(c=>[
    '### '+c.id+' — '+c.verdict,
    'Expected: '+c.expected,
    'Actual: '+JSON.stringify({
        status:c.actual??null,reasons:c.reasons??c.decisionReasons??null,
        statuses:c.statuses??null,requests:c.requestIds??c.persistedRequestIds??null,
        checkpoint:c.graphId??c.graph??null,
        responseDropped:c.responseDropped??null,prCount:c.newActivePurchaseRequests??null,
        executeHttp:c.executeHttp??null,receiptCount:c.receiptCount??null
    }),
    'BEFORE: '+JSON.stringify(c.before??c.sourceBefore??null),
    'AFTER: '+JSON.stringify(c.after??c.afterReplay??c.afterLostAck??null),
    'Run evidence: '+runRelative+'; independent readback: '+readbackRelative,
    'Full Graph purchasing writer connected: NO. Strict business verdict: '+vStatus[c.id],
    ''
].join('\n')).join('\n');
const summary=`## AI-LN Continuation V2 — ${createdAt}

**Run:** \`${data.runId}\`; DB \`${data.database.name}\`, OID \`${data.database.oid}\`, owner \`ailn\`,
PostgreSQL isolated container cleaned after acceptance. Source shared \`cafedb\` was queried only via schema-only pg_dump; no business data copied or shared DB writes.

**Strict AI-LN outcome:** E2E_PASS **0/12**, PARTIAL **10/12**, FAIL **1/12** (AI-LN-07 cross-key duplicate PR observed under same test shortage fingerprint), BLOCKED_REQUIREMENT **1/12** (AI-LN-12).

| Case | Strict verdict | Real supporting evidence | Evidence/limitation |
|---|---|---|---|
${statusTable}

This is a versioned continuation; the V1 matrix and case fixture traces remain historical, not overwritten or retroactively promoted. The V2 source uses real JWT HTTP, PostgreSQL and read-only Graph. AI-LN-05/06/10 have real Backend policy/stock checks; AI-LN-08 has a real post-commit network-ack loss, durable Backend receipt and fresh-process Agent Graph review. They are **not full original AI-LN E2E_PASS** because the purchasing WRITE step is still disconnected from D4's Graph; do not conflate a new read-only Agent process with UNKNOWN purchase-resume in the existing writer.

AI-LN-07: two independent Graph read runs (distinct graph IDs, durable checkpoints and AgentLogs) read the same test ingredient need, while two distinct-key authenticated Backend PR POSTs both returned HTTP 201 and persisted two PENDING requests. The Graph did not submit those POSTs. The Backend's approved independent-demand scenario must remain possible; F2 must add canonical, Backend-attested shortage identity. A blanket unique index on ingredient or removal of demandSourceKey exemptions would be wrong.

**New source:** \`apps/agent/src/integrations/backend/graph-bridge.ts\` calls existing D4 Graph first, requires durable checkpoint + audit, enforces Graph HOLD precedence, revalidates Backend JWT read/perception rowVersion/cursor, and appends a sanitized AiLnCrossBusiness AgentLog. It never grants purchase/approve or changes shared Graph node files. It is a service-boundary adapter, **not an internally registered Graph node or a durable purchasing WRITE executor**.

**Independent readback:** \`${readbackRelative}\`; full trace \`${runRelative}\`. All artifacts are test-owned, real Backend calls only, synthetic ADMIN+STAFF actors, zero supplier email/payment.
`;
const defects=`## AI-LN V2 — confirmed defects and owned handoffs

1. **P0 BACKEND DUPLICATE, AI-LN-07 (real reproduction).** Distinct source keys create two PENDING PR for one test-run shortage state. \`apps/api/src/modules/purchase/purchase.repository.ts:150-163\` skips active ingredient PR check when keyed; \`purchase.service.ts:329-349\` repeats exemption. More importantly, \`purchase-proposal.service.ts:145-157,261-289\` allows separate approved proposals to create PR directly without canonical shortage identity. F2 ownership NOT RELEASED: do not modify these files from AI-LN session.
2. **P0 policy nuance.** Multiple independent supplier/demand sources legitimately have separate PR and later optional ADMIN grouping; define Backend-attested unique shortage identity using ingredient, rowVersion/movementCursor, decision/policy, need scope and auditable provenance. Safeguard both proposal creation and execute, but do not dedup independent demands solely by ingredient.
3. **P0 AI-LN-08.** Backend exact proposal version/hash + receipt idempotency and fresh Agent read-only Graph checkpoint verified on isolated PG. Actual AgentWorkflow UNKNOWN purchaseReceipt recovery port remains unconnected (\`agent-live-readonly.ts:284-285\`).
4. **P1 AI-LN-05/06/10.** Real Backend read/stocktake/receipt/approval interleavings and execution-time stale source HOLD verified; full Graph node purchasing writer and same in-flight graph proof not yet integrated.
5. **P1 AI-LN-12.** Only incomplete expected behavior \`C\` supplied. BLOCKED_REQUIREMENT; no inferred acceptance.
6. **P1 Frontend.** Legacy summary DTO lacks the new Graph-to-cross-business persisted phase, source versions, current stocktake/PO and recovery state; add reviewed ADMIN-scoped API DTO.

No source rights assigned to F2/D4 have been silently taken; no migrations, commit, push or shared DB writes.
`;
const frontend=`## AI-LN V2 — authenticated frontend/API handoff

Proposed (NOT implemented): ADMIN-scoped \`GET /api/agent/runs/:graphId/cross-business\` tied to persisted Graph checkpoint and \`AgentLog.reference_type=AiLnCrossBusiness\`. Fields to review: \`caseId, businessNeedFingerprint, runId, actorScope, phaseStatus, graphStatus, bridgeDecision, reasonCodes, ingredientId, sourceRowVersion, sourceMovementCursor, sourceReadAt, pendingStocktakeId, inboundPoIds, proposalReference(version,contentHash), approvalState, commandReceiptRef, recoveryEventIds, auditLogId, allowedActions\`.

Current public \`GET /api/agent/executions/:runId/summary\` covers legacy AgentExecution, not this Graph bridge; do not invent populated DTO fields. UI may show readonly HOLD/REVIEW, but never imply a writable PR, auto-approval, supplier confirmation, current ETA or completed purchase when unavailable.

AI-LN-07 must display **same tested shortage / two distinct-key PRs** as a security/data-consistency defect rather than pretend dedup succeeded. AI-LN-08 must distinguish \`BACKEND_GRAPH_RECOVERY_PASS\` from full Graph UNKNOWN writer recovery. AI-LN-12 displays \`BLOCKED_REQUIREMENT\`, no action assumed.
`;
const integration=`## AI-LN V2 — Graph/Backend ownership contract

- New read-only integration: \`runAiLnVerifiedGraphReadCase\` in \`apps/agent/src/integrations/backend/graph-bridge.ts\`. Current ADMIN is verified twice, D4 existing graph checkpoint/audit read is required before Backend JWT read gate; dangerous business status always stops. Graph is not modified; receipt/supplier/payment never issued.
- Durable Backend proposal recovery is tested with exact version/contentHash and original idempotencyKey after forced response loss. Separate new Agent process reads the Backend status and stores a durable READ-only Graph checkpoint, then same Backend execute command replays to original PR/receipt.
- Ownership gap: Graph D4 needs approved opt-in step to persist cross-business decision in its own StateGraph phases and to connect trusted \`purchaseReceipt\`/\`createPurchase\` under existing permit/ADMIN gates. F2 needs source-verifiable shortage identity and concurrency policy inside the write transaction. Do not infer approval or replace D4's fixed READ identity with guessed PLN.
- AI-LN-07/08 full business acceptance requires *independent* Agent runs with same verified shortage, two different demandSourceKey, exactly one canonical Backend proposal/PR after F2 patch, post-commit Agent crash and independent restarted-process state replay, correlated Graph+Backend+PG records.
- DB validation: ephemeral Docker \`${data.database.ownerContainer}\`, \`${data.database.name}\`, OID \`${data.database.oid}\`, owner \`ailn\`, \`${data.database.publicTables}\` public tables, schema-only bootstrap, migration replay NOT_RUN, container removed. Readback performed by a separate Node process.
`;
const testRows=verification.map(r=>'| \`'+r.command+'\` | '+r.exitCode+
    ' | '+(r.tests===null?'n/a':r.pass+'/'+r.tests)+' | \`'+r.log+'\` |').join('\n');
const tests=`## AI-LN V2 — fresh scoped verification

| Command | Exit | Pass/Total | V2 log |
|---|---:|---:|---|
${testRows}

Full monorepo regression: **NOT_RUN** because numerous concurrent dirty source owners remain; no stale historical green result presented as current. Real DB runner: \`AI_LN_E2E_RUN=YES node apps/agent/tests/ai-ln-real-integration.cjs\`; isolated runtime created and removed by this script. It is not a normal \`node --test\` suite and never targets cafedb for writes.

Git HEAD must be independently compared with the current tree; scripts above are current session results, not immutable historical D4/F2 results.
`;
const portions=[
    summary+'\n'+caseDetails+'\n'+tests,
    defects+'\n'+caseDetails,
    integration+'\n'+summary,
    frontend+'\n'+statusTable,
    summary+'\n'+tests+'\n'+defects
];
const marker='<!-- AI-LN_CONTINUATION_V2_20261120 -->';
for(let i=0;i<baseline.length;i++){
    const name=baseline[i],file=path.join(root,name);
    const addendumName=name.replace(/\.md$/,'.V2-ADDENDUM.md');
    save(addendumName,'# '+name.replace('.md','')+' — V2 addendum\n\n'+portions[i]+'\n');
    const old=fs.readFileSync(file,'utf8');
    if(!old.includes(marker)){
        fs.appendFileSync(file,'\n\n'+marker+'\n\n'+
            '## Phụ lục AI-LN Continuation V2 (2026-11-20)\n\n'+
            'Giữ nguyên nội dung, bằng chứng và verdict V1 ở các phần phía trên. '+
            'Kết quả kiểm chứng V2, phụ lục chi tiết và hash được lưu tại '+
            '\`continuation-v2-20261120/'+addendumName+'\`.\n\n'+
            'Strict V2: 0 E2E_PASS; 10 PARTIAL; 1 FAIL (AI-LN-07); '+
            '1 BLOCKED_REQUIREMENT (AI-LN-12). Các BACKEND_PASS/Graph read-only '+
            'không được coi là full business E2E.\n');
    }
}
const m={
    schemaVersion:'AI_LN_CONTINUATION_V2_ACCEPTANCE_MANIFEST',
    generatedAt:createdAt,
    sourceRunId:data.runId,sourceFile:runRelative,
    sourceSha256:sha(fs.readFileSync(runFile)),
    independentReadbackFile:readbackRelative,
    independentReadbackSha256:sha(fs.readFileSync(data.independentReadbackFile)),
    database:data.database,cleanup:data.cleanup,
    headCommandLog:gitHead.log,gitStatusLog:gitStatus.log,
    originalBaselineSha256:before,
    codeChanged:[
        'apps/agent/src/integrations/backend/graph-bridge.ts',
        'apps/agent/tests/ai-ln-graph-bridge.test.cjs',
        'apps/agent/tests/ai-ln-real-integration.cjs',
        'apps/agent/tests/ai-ln-v2-report.cjs'
    ],
    sourceOwnership:'NEW_AI_LN_FILES_ONLY; F2/D4/G2/H2/I not modified',
    strictAcceptance:{E2E_PASS:0,PARTIAL:10,FAIL:1,BLOCKED_REQUIREMENT:1},
    caseVerdicts:ids.map(id=>({
        id,verdict:vStatus[id],realBoundary:byId.get(id)?.verdict??'NOT_RUN'
    })),
    graphIntegration:data.integration??null,
    tests:verification,
    fullRegression:'NOT_RUN_CONCURRENT_DIRTY_OWNERS',
    noSupplierEmails:true,noPayments:true,noAgentAutoApproval:true,
    hashAlgorithm:'SHA-256'
};
save('AI-LN-V2-ACCEPTANCE-MANIFEST.json',JSON.stringify(m,null,2)+'\n');
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    const p=path.join(dir,e.name);return e.isDirectory()?walk(p):[p];
});
const entries=walk(root).filter(x=>!['SHA256SUMS.txt','AI-LN-V2-SHA256SUMS.txt']
    .includes(path.basename(x))).map(file=>({
        name:path.relative(root,file).replace(/\\/g,'/'),
        hash:sha(fs.readFileSync(file))
    })).sort((a,b)=>a.name.localeCompare(b.name));
fs.writeFileSync(path.join(root,'SHA256SUMS.txt'),
    entries.map(e=>e.hash+'  '+e.name).join('\n')+'\n');
save('AI-LN-V2-SHA256SUMS.txt',
    entries.map(e=>e.hash+'  '+e.name).join('\n')+'\n');
const result={
    reportRoot:root,runId:data.runId,sourceRun:runRelative,
    verifiedReadback:Boolean(data.independentReadback),
    cases:m.strictAcceptance,
    focused:verification[0],scoped:verification[1],
    backendGraph:verification[2],
    agentTypecheck:verification[3].exitCode,apiTypecheck:verification[4].exitCode,
    agentBuild:verification[5].exitCode,apiBuild:verification[6].exitCode,
    reportFiles:baseline.length,hashedFiles:entries.length
};
console.log('AI_LN_V2_REPORT_RESULT='+JSON.stringify(result));
if(verification.some(x=>x.exitCode!==0))process.exitCode=1;
