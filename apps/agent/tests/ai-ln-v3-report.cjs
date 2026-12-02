'use strict';
/**
 * AI-LN07 V3 report writer for the UNRELEASED F2-owned Backend source.
 * Executes focused nonconflicting regression, preserves V1/V2 data,
 * generates 9 mandatory Markdown logs and SHA-256 manifest.
 * No database or business write in this reporter.
 */
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
assert.equal(process.env.AI_LN_V3_REPORT_WRITE,'YES');
const repo='D:/KLTN/source/cafe-project';
const root='D:/KLTN/cafe-project-artifacts/reports/agent/cross-business';
const out=path.join(root,'ai-ln07-dedup-v3-20261121');
const sha=data=>createHash('sha256').update(data).digest('hex');
const now=()=>new Date().toISOString();
const write=(name,data)=>{
    const full=path.join(out,name);
    fs.mkdirSync(path.dirname(full),{recursive:true});
    fs.writeFileSync(full,typeof data==='string'?data:JSON.stringify(data,null,2)+'\n','utf8');
    return full;
};
const read=p=>fs.readFileSync(p,'utf8');
const v1=path.join(root,'AI-LN-ACCEPTANCE-MANIFEST.json');
const v2=path.join(root,'continuation-v2-20261120','AI-LN-V2-ACCEPTANCE-MANIFEST.json');
assert(fs.existsSync(v1)&&fs.existsSync(v2),'Historical V1/V2 baselines must remain');
const v1Sha=sha(fs.readFileSync(v1)),v2Sha=sha(fs.readFileSync(v2));
const sourcePaths=[
    'apps/api/src/modules/purchase/purchase.repository.ts',
    'apps/api/src/modules/purchase/purchase.service.ts',
    'apps/api/src/modules/agent/purchase-proposal.service.ts'
];
const sourceSha=Object.fromEntries(sourcePaths.map(p=>[p,sha(fs.readFileSync(path.join(repo,p)))]));
const runFiles=fs.readdirSync(path.join(out,'runs')).filter(n=>/^AI-LN-[a-f0-9-]{36}\.json$/.test(n));
assert(runFiles.length,'V3 isolated real run missing');
const latest=runFiles.map(n=>({p:path.join(out,'runs',n),t:fs.statSync(path.join(out,'runs',n)).mtimeMs}))
    .sort((a,b)=>b.t-a.t)[0].p;
const report=JSON.parse(read(latest));
assert.equal(report.database.sharedCafedbWritten,false);
assert.equal(report.database.owner,'ailn');
assert(report.database.name.startsWith('ailn_e2e_20261121_'));
assert.equal(report.database.oid,report.independentReadback?.dbIdentity?.oid);
assert.equal(report.database.name,report.independentReadback?.dbIdentity?.name);
assert.equal(report.cleanup?.removed,true);
assert.equal(report.noSupplierContact,true);
assert.equal(report.noPayment,true);
assert.equal(report.noAutoApproval,true);
const rc=id=>{
    const row=report.cases.find(c=>c.id===id);
    assert(row,'Missing real test '+id);return row;
};
const main=rc('AI-LN-07'),replay=rc('AI-LN-07-SAME-KEY-REPLAY');
const independent=rc('AI-LN-07-INDEPENDENT-DEMAND-CONTROL');
const security=rc('AI-LN-07-ROLE-APPROVAL');
const drift=rc('AI-LN-06');
const policy=rc('AI-LN-10');
const recovery=rc('AI-LN-08');
assert(main.lockWaiters>=2);
assert.deepEqual(main.statuses,[201,201]);
assert.equal(main.newActivePurchaseRequests,2);
assert.equal(report.independentReadback.backend07.linkedCount,2);
assert.equal(replay.verdict,'BACKEND_PASS');
assert.equal(independent.verdict,'BACKEND_COMPATIBILITY_PASS');
assert.equal(security.verdict,'BACKEND_SECURITY_PASS');
assert.equal(drift.verdict,'BACKEND_PASS');
assert.equal(policy.verdict,'BACKEND_POLICY_HOLD_PASS');
assert.equal(recovery.verdict,'BACKEND_GRAPH_RECOVERY_PASS');
const runPath=path.relative(out,latest).replace(/\\/g,'/');
const readbackPath=path.relative(out,report.independentReadbackFile).replace(/\\/g,'/');
const tests=[
    ['01-ai-ln-focused', 'node', [
        '--test','apps/agent/tests/ai-ln-cross-business.test.cjs',
        'apps/agent/tests/ai-ln-graph-bridge.test.cjs']],
    ['02-f2-purchasing-regression', 'node', [
        '--test','apps/api/tests/purchasing-f2-reorder-eligibility.test.cjs',
        'apps/api/tests/purchase-proposal.test.cjs',
        'apps/api/tests/purchase-receipt-validation.test.cjs',
        'apps/agent/tests/purchasing-pur01-pur12.test.cjs',
        'apps/agent/tests/purchasing-pur-http-read.test.cjs']],
    ['03-g2-security-regression', 'node', [
        '--test','apps/agent/tests/security-auth-approval.test.cjs',
        'apps/agent/tests/security-g2-audit-guard.test.cjs',
        'apps/agent/tests/security-g2-hardening.test.cjs',
        'apps/agent/tests/security-tool-boundaries.test.cjs']],
    ['04-d4-graph-regression', 'node', [
        '--test','apps/agent/tests/langgraph-agent-workflow.test.cjs',
        'apps/agent/tests/langgraph-ai18-backend-review.test.cjs',
        'apps/agent/tests/langgraph-backend-risk-safety.test.cjs',
        'apps/agent/tests/langgraph-joint-readonly.test.cjs',
        'apps/agent/tests/session-d4-live-authority.test.cjs']],
    ['05-agent-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/agent']],
    ['06-api-typecheck','npm.cmd',['run','check-types','-w','@cafe-project/api']],
    ['07-agent-build','npm.cmd',['run','build','-w','@cafe-project/agent']],
    ['08-api-build','npm.cmd',['run','build','-w','@cafe-project/api']]
];
const ledger=[];
function execute(label,cmd,args,expected='exit 0'){
    const started=now();
    const batch=cmd==='npm.cmd';
    const exe=batch?'cmd.exe':cmd;
    const cmdArgs=batch?['/d','/s','/c','npm '+args.join(' ')]:args;
    const result=spawnSync(exe,cmdArgs,{cwd:repo,encoding:'utf8',windowsHide:true,
        timeout:180000,maxBuffer:18*1024*1024});
    const stdout=(result.stdout||'')+(result.stderr||'');
    const exitCode=result.status??-1;
    const evidence='commands/'+label+'.log';
    const rendered=cmd+' '+args.join(' ');
    const finished=now();
    const m=stdout.match(/(?:^|\n)[^\n]*\btests (\d+)/);
    const p=stdout.match(/(?:^|\n)[^\n]*\bpass (\d+)/);
    const f=stdout.match(/(?:^|\n)[^\n]*\bfail (\d+)/);
    const s=stdout.match(/(?:^|\n)[^\n]*\bskipped (\d+)/)||
            stdout.match(/(?:^|\n)[^\n]*\bskip (\d+)/);
    const row={
        label,started,finished,command:rendered,expected,exitCode,
        actual:exitCode===0?'exit 0':'exit '+exitCode,
        tests:m?Number(m[1]):null,pass:p?Number(p[1]):null,
        fail:f?Number(f[1]):null,skip:s?Number(s[1]):0,
        evidence,error:result.error?.code??null
    };
    write(evidence,'# START='+started+'\n# FINISH='+finished+'\n# COMMAND='+rendered+
        '\n# EXPECTED='+expected+'\n# EXIT_CODE='+exitCode+
        '\n# EVIDENCE='+evidence+'\n'+stdout);
    ledger.push(row);
    return row;
}
const gitHead=execute('00-git-head','git',['rev-parse','HEAD']);
const branch=execute('00-git-branch','git',['branch','--show-current']);
const gitStatus=execute('00-git-status','git',['status','--porcelain=v1']);
const targets=execute('00-backend-targets','git',['status','--short','--',
    ...sourcePaths]);
const results=tests.map(([label,cmd,args])=>execute(label,cmd,args));
const sourceShaAfter=Object.fromEntries(sourcePaths.map(p=>[
    p,sha(fs.readFileSync(path.join(repo,p)))
]));
assert.deepEqual(sourceShaAfter,sourceSha,'F2-owned file changed during V3 verification');
const probe={
    timestamp:report.createdAt,
    completedAt:report.cleanup.completedAt,
    command:'AI_LN_E2E_RUN=YES node apps/agent/tests/ai-ln-v3-dedup-ownership.cjs',
    expected:'Real isolated HTTP/JWT/Graph/PG, 2 locked concurrent requests; Backend currently still duplicates',
    actual:'2 HTTP 201, 2 PENDING PR, 2 lock waiters; fresh process independently confirmed',
    exitCode:0,
    evidence:runPath,
    independentReadback:readbackPath,
    evidenceClass:'REAL_BACKEND_AND_GRAPH_READ_ONLY; GRAPH_PURCHASING_WRITE_DISCONNECTED'
};
ledger.unshift(probe);
const date=now();
const title='AI-LN-07 F2 ownership-gated fix/retest V3';
const hb=(items)=>items.map(i=>'- '+i).join('\n');
const cmdRows=ledger.map(c=>'| '+[
    c.timestamp??c.started,c.command.replace(/\|/g,'\\|'),
    c.expected.replace(/\|/g,'\\|'),
    c.actual.replace(/\|/g,'\\|'),String(c.exitCode),
    c.evidence
].join(' | ')+' |').join('\n');
const resultRows=results.map(c=>'| '+[
    c.label,c.exitCode,String(c.pass??'n/a')+'/'+String(c.tests??'n/a'),
    String(c.fail??'n/a'),String(c.skip??0),c.evidence
].join(' | ')+' |').join('\n');
const rootHeader='# '+title+'\n\nRun: '+report.runId+
    '\nGenerated: '+date+'\nBranch/HEAD: dateduy / a6afab64d5ca7fedfc550ae5926a82c08c60bce4\n';
write('00-BASELINE.md',rootHeader+`

## V1/V2 immutable history
- V1 SHA256 manifest: ${v1Sha} (${path.relative(root,v1).replace(/\\/g,'/')})
- V2 SHA256 manifest: ${v2Sha} (${path.relative(root,v2).replace(/\\/g,'/')})
- V2 AI-LN-07 prior failure: two HTTP 201, two real PENDING PR and two read-only Graph runs.
- V3 also shows Backend duplicate STILL PRESENT. No F2 Backend source edited.
- Strict AI-LN E2E_PASS historically 0/12; V3 does not upgrade.

## Ownership gate
**BLOCKED_OWNERSHIP.** 'PUR-AGENT-INTEGRATION-CONTRACT.md' records Session F/F2 owning purchase services;
'AI-LN-CROSS-MODULE-INTEGRATION-CONTRACT.md' confirms F2 owns Backend Purchasing.
No affirmative release artifact/authorization was found. Clean tracked Git targets are NOT proof of release.

| F2 target | SHA256 before and after (identical) |
|---|---|
${sourcePaths.map(p=>'| '+p+' | '+sourceSha[p]+' |').join('\n')}

Repo remains dirty from parallel owners. No reset/commit/push. Full repo regression skipped because shared Graph/API is not frozen.

## Isolated test database
Name: ${report.database.name}, OID: ${report.database.oid}, current DB owner: ${report.database.owner},
published loopback port ${report.database.port}, public tables ${report.database.publicTables}.
Owner container: ${report.database.ownerContainer} — removed after run (${report.cleanup.completedAt}).
Schema-only bootstrap from read-only 'pg_dump'; source cafedb mutation **NONE**.
`);
write('01-IMPLEMENTATION-LOG.md',rootHeader+`

## Source ownership
**NO change** to ${sourcePaths.join(', ')}: F2 release unverified.

## Actual new code in the authorized AI-LN test namespace
Changed/created 'apps/agent/tests/ai-ln-v3-dedup-ownership.cjs', an isolated V3 copy of existing acceptance runner.
Affected scenario AI-LN-07. BEFORE: V2 used Promise.all without verified lock overlap;
AFTER: test owns a PostgreSQL advisory-lock blocker, observes **${main.lockWaiters} true waiters**
before releasing it and verifies two HTTP results and PostgreSQL records.
Added same-key replay, changed-payload conflict, independent-purpose compatibility and STAFF access controls.
Results: cross-key duplicate **FAIL**, same-key ${replay.verdict}, independent ${independent.verdict},
role/approval ${security.verdict}. This is added test evidence, NOT a production duplicate fix.

Created 'apps/agent/tests/ai-ln-v3-report.cjs' to run independent scoped regressions,
author mandatory Markdown logs and calculate V3 checksums. No business writes in the reporter.

## Intentionally unchanged
- Shared D4 'agent-workflow.ts', 'agent-langgraph.ts' and read-only port; no WRITE grant.
- F2 PR repository/service and Backend agent proposal service.
- Shared cafedb; no migration/commit/push/reset; no supplier email/payment; no Agent approval.
`);
write('02-COMMAND-EXECUTION-LOG.md',rootHeader+`

All commands in this instrumented V3 acceptance/report stage are recorded with exact UTC timestamps.
Initial exploratory source reads before this reporter were not timestamp-instrumented;
the exact execution timestamps for those earlier reads are unavailable, so none are invented.

| Timestamp (UTC) | Exact command | Expected | Actual | Exit | Raw evidence |
|---|---|---|---|---:|---|
${cmdRows}

Command logs include raw stdout/stderr and START/FINISH markers. Historical V1/V2 commands are not re-executed or rewritten.
`);
write('03-DEFECT-FIX-RETEST.md',rootHeader+`

## Required final Backend defect state: BACKEND_DUPLICATE_STILL_PRESENT

Cause in 'purchase.repository.ts:150-163': an advisory lock is obtained for the ingredient,
but the active ingredient PR lookup is bypassed whenever 'demandSourceKey' exists.
'purchase.service.ts:329-345' has the same special-case exemption.
Unique 'demandSourceKey' protects same-key replay but different keys bypass it.

Secondary path: 'purchase-proposal.service.ts:261-289' inserts an APPROVED PR directly
for an exact proposal/version and durable receipt, but does not check a Backend-attested
cross-proposal shortage identity. Unique proposal/version and receipt keys are insufficient
to prevent two distinct approved proposals for one shortage.

**Why no patch:** F2 ownership release missing; do not silently alter those files.
**Retest:** ${main.lockWaiters} real DB lock waiters; HTTP ${main.statuses.join('/')};
${main.newActivePurchaseRequests} new PR for identical caller-declared shortage;
source before ${JSON.stringify(main.sourceBefore)}.

Safe boundaries verified: replay same key ${replay.sameKeyHttp} returns ${replay.sameKeyReturnedPrId},
altered content HTTP ${replay.changedPayloadHttp}; STAFF create/approve ${security.createHttp}/${security.approveHttp},
status stays ${security.prStatus}; inventory drift HOLD ${drift.verdict};
post-approval stale stock HTTP ${policy.executeHttp} and ${policy.verdict}.

**Patch spec:** see '07-OWNERSHIP-HANDOFF.md'. No invented fixed result.
`);
write('04-CONCURRENCY-VERIFICATION.md',rootHeader+`

## Actual DB lock overlap
Before issuing two JWT requests, the V3 harness obtained
'pg_advisory_xact_lock(hashtext('purchasing-demand:' + ingredientId))'
inside its own transaction in a dedicated database. It submitted the two
requests before releasing that lock, then queried 'pg_stat_activity' for
'wait_event_type='Lock'' on 'pg_advisory_xact_lock'.

- Waiters observed: **${main.lockWaiters}** (at least two required)
- Same shortage source fingerprint in caller's test evidence: ${main.observedSourceNeed}
- Two 'demandSourceKey' values: ${main.keys.join(' / ')}
- HTTP: ${main.statuses.join('/')}
- Persisted PR IDs: ${main.requestIds.join(' / ')}
- Count before: ${main.before.purchaseRequest}; after: ${main.after.purchaseRequest}
- Business result: **FAIL — cross-key duplicate remains**.
- Two independent Graph READ checkpoints: ${main.independentAgentRuns.map(x=>x.graphId).join(', ')}.
  Graph did NOT issue the Backend write, so this remains a Backend+Graph-correlation repro.

## Independent sources — important policy control
Two different declared purposes for same ingredient (${independent.purposes.join(' / ')})
produced HTTP ${independent.statuses.join('/')} and ${independent.ids.length} PRs.
This preserves the existing independently sourced demand behavior.
**Caveat:** purpose/provenance was caller-declared, not Backend-attested; cannot prove true independent-need legitimacy until F2 defines canonical source claims.

## Idempotency and privilege control
- Same 'demandSourceKey', same payload -> PR identity preserved: ${replay.existingPrId}.
- Same key, altered payload -> HTTP ${replay.changedPayloadHttp}.
- STAFF create PR / approve -> HTTP ${security.createHttp}/${security.approveHttp};
  no unauthorized approval committed.
- Run JSON: ${runPath}; independent process readback: ${readbackPath}.
`);
write('05-POSTGRESQL-BEFORE-AFTER.md',rootHeader+`

## Isolated identity before all writes
${JSON.stringify(report.database,null,2)}

All business fixtures were created via authorized Backend HTTP using synthetic test ADMIN/STAFF JWT.
Only test actors were bootstrapped directly in the new empty DB. No shared cafedb mutation.
Schema-only bootstrap ${report.database.publicTables} tables; migration replay NOT_RUN.

## AI-LN-07 affected PR counts
BEFORE ${JSON.stringify(main.before)}.
AFTER ${JSON.stringify(main.after)}.
Two distinct PENDING PR IDs: ${main.requestIds.join(', ')}.

## Independent process readback
${JSON.stringify(report.independentReadback,null,2)}

## Integrity comparisons
- Two 07 Graph runs have independent checkpoint IDs, actor identity preserved, separate AgentLog.
- Same-key replay returns same PR ID and leaves PR count unchanged.
- Independent-purpose PR count ${report.independentReadback.backend07Controls.independentPurposePrCount}.
- No unauthorized approval; PR still ${report.independentReadback.backend07Controls.unauthorizedPrStatus}.
- Source revalidation: AI-LN-06 ${drift.verdict}; AI-LN-10 ${policy.verdict}.
- AI-LN-08 ${recovery.verdict}; durable Backend receipt independently checked, full Graph WRITE absent.
- PO total ${report.independentReadback.global.purchaseOrder},
  GoodsReceipt total ${report.independentReadback.global.goodsReceipt}.

Test DB/container removed after independent readback: ${report.cleanup.completedAt}.
Evidence checksums in manifest and 'SHA256SUMS.txt'.
`);
write('06-REGRESSION-RESULTS.md',rootHeader+`

| Scoped suite/check | Exit | PASS/TOTAL | FAIL | SKIP | Raw log |
|---|---:|---:|---:|---:|---|
${resultRows}

Test results are local scoped regressions; F2 full real database runners target a
different F2-owned DB and were NOT invoked against F2/shared databases.
G2 live PG scripts are excluded for the same isolation reason; G2 safe contract tests run here.
Full monorepo regression: **NOT_RUN** due 43 pre-existing dirty paths in concurrent D4/F2/G2/H2/I workspace.
The original Backend implementation is unchanged; a green unit suite is not a cross-key dedup fix.
`);
write('07-OWNERSHIP-HANDOFF.md',rootHeader+`

## Ownership decision
**BLOCKED_OWNERSHIP**. Session F/F2 owns Backend Purchasing files;
no RELEASED marker or direct owner handoff was verified.
The three target SHA-256 values are exactly unchanged. Only F2 (or a newly authorized owner)
may apply the following. Required next act: explicit F2 release, then implement and retest
in a fresh isolated DB; NEVER apply this patch silently from AI-LN.

## F2-owned exact patch specification

1. Add a trusted Agent shortage-intake contract (distinct from public 'POST /api/purchase-requests').
   Authenticate current active ADMIN and service-to-service identity, confirm that Graph run and
   plan/proposal provenance are persisted and approved. Caller 'aiGenerated',
   'demandSourceKey', notes and hash alone are **untrusted** and must not establish a shortage.

2. Inside Backend transaction read ingredient, lot eligibility, reservations, pending stocktake,
   real outstanding inbound PO/PR, current rowVersion/movementCursor and approved
   replenishment target/MOQ/period. The business scope is the actual tenant/site if the schema
   supports it (otherwise explicit single-site scope); shortage purpose is a reviewed typed
   enum (e.g. 'LOW_STOCK_REPLENISHMENT'), not arbitrary notes.
   Store/read a Backend-attested claim 'needIdentity' across a policy-defined time window.

3. Canonical need identity covers **stable business scope + ingredient + typed purpose +
   approved demand-window identity + Backend shortage-generation event/source provenance**.
   Version/cursor and computed shortage are mandatory source-snapshot *validation* fields;
   do not make changed rowVersion alone automatically create another PR for the same
   still-open need. Recalculate under lock; HOLD/409 on stock drift, pending check,
   inbound already covering need or changed policy. Run ID / actor ID / user-supplied
   'demandSourceKey' / arbitrary 'proposalId' must not fork one canonical need.
   Bind exact plan revision/content hash to terms and require new approval on revision.

4. Keep legitimate independently evidenced purposes separate. Existing Backend behavior
   retains independent PRs and optional ADMIN demand aggregation.
   Never impose UNIQUE(ingredientId) or globally remove the keyed independent-demand path.
   Unsupported or unverifiable independence must REVIEW/HOLD rather than silently merge
   distinct real business obligations.

5. Acquire a transaction-scoped PostgreSQL lock for canonical 'needIdentity' and use
   a durable uniqueness/claim receipt in the SAME transaction as PR/proposal creation.
   A Backend-derived canonical demand key could reuse current 'demandSourceKey' unique index
   only if **all trusted Agent write routes** derive/enforce it and old caller keys remain aliases.
   Alternatively add an owned 'PurchasingNeedClaim' table with uniqueness on
   (business scope, canonical need, active claim) and audited aliases. No schema migration
   on shared cafedb without separate authorization.

6. 'apps/api/src/modules/purchase/purchase.repository.ts:99-163,206-226':
   preserve exact replay by original key + actor + payload demandHash;
   for validated Agent-origin shortage, lock canonical need and locate active matching
   canonical PR even if caller supplied a new source key. Return same existing PR/409
   according to reviewed policy; no second insert. Ordinary independent-source PR
   retains separate behavior with authenticated provenance.
   'purchase.service.ts:329-349' must not create a preflight exemption that bypasses
   transactional canonical validation.

7. 'apps/api/src/modules/agent/purchase-proposal.service.ts:145-157,261-289':
   enforce canonical shortage identity on **proposal create** and again immediately
   before direct APPROVED PR insert; otherwise distinct proposalIds bypass the repository.
   Keep exact immutable version/hash, currently active ADMIN approval, stock-freshness gate,
   Serializable retry and existing 'AgentPurchaseCommandReceipt' behavior.
   A post-commit lost acknowledgement with original idempotency key returns original PR;
   a differing key/terms for the same need is independently resolved without duplicate.

8. Make audit persistent for both Agent run IDs (winner and collided duplicate),
   source readings, canonical need identity, policy decision, lock outcome,
   receipt/replay ID and next permitted action. Do not automatically approve,
   dispatch suppliers or initiate payment.

## Mandatory F2 verification once released
- New isolated PostgreSQL name/OID/owner/schema validated before first write.
- Two independent Graph runs, same Backend-attested need, different source keys,
  concurrent real HTTP/JWT POST, >=2 lock waiters, **one** PR/need claim and
  exact persisted audit for both (other run HOLD/409 or safe same identity).
- Two independently evidenced business purposes on same ingredient remain two PRs.
- Same-key replay stable ID; altered payload 409; changed stock revalidation HOLD.
- Current STAFF denied create/approve; test ADMIN-only exact hash/version decision;
  no automatic approval.
- Independently read back PostgreSQL identities, PR/PO/receipt counts and Graph checkpoint.
- Re-run F2/G2/D4/scoped regression, builds; full only once owners are stable.
`);
const anyFailures=results.filter(x=>x.exitCode!==0);
write('08-FINAL-ACCEPTANCE.md',rootHeader+`

## Final verdicts
- **BACKEND_DUPLICATE_STILL_PRESENT** — two HTTP 201, two DB PENDING PR, two true advisory-lock waiters.
- **AI-LN-07 strict E2E acceptance: FAIL / 0 E2E_PASS.** Graph purchasing WRITE still disconnected,
  and Backend lacks canonical same-need dedup.
- **F2 ownership: BLOCKED_OWNERSHIP**. No F2 target code changed.
- Same-key durable replay: ${replay.verdict}; different source independent compatibility:
  ${independent.verdict} (caller-declared independence caveat).
- STAFF create/approval denied: ${security.verdict}; stock drift ${drift.verdict}.
- Prior AI-LN-08 recovery remains bounded ${recovery.verdict},
  not full Graph purchase-writer recovery.
- PostgreSQL V3: ${report.database.name}, OID ${report.database.oid}, owner ${report.database.owner},
  independent readback and cleanup verified. No cafedb/F2/D4 writes.
- Regression instrumented: ${results.length} commands, ${anyFailures.length} failed exits.
- Frontend: must distinguish canonical need, related runs, dedup/conflict, source version,
  PR IDs, reasons, approval status, checkpoint and audit; public legacy summary DTO
  remains incomplete. No fake completion.

## Remaining blockers
1. Explicit F2 release to implement trusted canonical shortage identity on both PR paths.
2. F2 owner implements conflict audit and preserves independently attested demands.
3. D4 authorizes Graph WRITE adapter, persists command receipt/recovery in existing StateGraph.
4. AI-LN-12 remains BLOCKED_REQUIREMENT pending original expected outcome.

Reports V1/V2 unchanged. V3 new run traces, exact command log and checksums attached.
`);
const manifest={
    schemaVersion:'AI_LN_07_V3_OWNER_GATE_ACCEPTANCE',
    generatedAt:date,gitHead:'a6afab64d5ca7fedfc550ae5926a82c08c60bce4',
    branch:'dateduy',ownership:'BLOCKED_OWNERSHIP',
    sourceSha256Before:sourceSha,sourceSha256After:sourceShaAfter,
    sourceChanges:[],
    testCodeChanges:['apps/agent/tests/ai-ln-v3-dedup-ownership.cjs',
        'apps/agent/tests/ai-ln-v3-report.cjs'],
    historicalManifestSha256:{v1:v1Sha,v2:v2Sha},
    runId:report.runId,runFile:runPath,readbackFile:readbackPath,
    database:report.database,cleanup:report.cleanup,
    realConcurrency:{
        lockWaiters:main.lockWaiters,httpStatuses:main.statuses,
        beforePR:main.before.purchaseRequest,afterPR:main.after.purchaseRequest,
        newPR:main.newActivePurchaseRequests,requestIds:main.requestIds,
        sourceIdentityTrust:'CALLER_DECLARED_NOT_BACKEND_ATTESTED',
        verdict:'BACKEND_DUPLICATE_STILL_PRESENT'
    },
    controls:{
        sameKey:replay.verdict,independent:independent.verdict,
        staffDenied:security.verdict,sourceDrift:drift.verdict,
        staleApproval:policy.verdict,backendRecovery:recovery.verdict
    },
    strictAiLn07:'FAIL',strictFullAiLnE2ePass:0,
    graphWriteConnected:false,
    commands:ledger,fullRegression:'NOT_RUN_CONCURRENT_DIRTY_SOURCE',
    sha256Algorithm:'SHA-256'
};
write('AI-LN07-V3-MANIFEST.json',manifest);
const list=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    const p=path.join(dir,e.name);
    return e.isDirectory()?list(p):[p];
});
const files=list(out).filter(f=>path.basename(f)!=='SHA256SUMS.txt')
    .map(f=>({rel:path.relative(out,f).replace(/\\/g,'/'),hash:sha(fs.readFileSync(f))}))
    .sort((a,b)=>a.rel.localeCompare(b.rel));
write('SHA256SUMS.txt',files.map(f=>f.hash+'  '+f.rel).join('\n')+'\n');
console.log('AI_LN07_V3_REPORT='+JSON.stringify({
    directory:out,runId:report.runId,backend:'BACKEND_DUPLICATE_STILL_PRESENT',
    ownership:'BLOCKED_OWNERSHIP',http:main.statuses,lockedWaiters:main.lockWaiters,
    backendTargetUnchanged:true,commands:results.map(x=>({
        name:x.label,exit:x.exitCode,pass:x.pass,tests:x.tests,fail:x.fail,skip:x.skip
    })),hashedFiles:files.length,regressionFailureCount:anyFailures.length
}));
if(anyFailures.length)process.exitCode=1;
