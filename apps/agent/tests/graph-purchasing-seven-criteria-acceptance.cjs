'use strict';
/** Strict, READ-ONLY acceptance gate. Never turns a test bridge into Graph evidence. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

const base = 'D:/KLTN/cafe-project-artifacts/reports/agent/experimental-evaluation/run-20261121-agent-live-integration-v02/group-proposal-admin-pr';
const out = 'D:/KLTN/cafe-project-artifacts/reports/agent/final-acceptance/run-20261121-seven-criteria-v01';
const exactReport = process.env.AGENT_SEVEN_EVIDENCE_FILE || path.join(base,
  'agent-proposal-recovery-9968d86d-d133-4421-8a98-2398220d30db.json');
assert.ok(fs.existsSync(exactReport), 'Evidence must exist; never fabricate a result');
const evidence = JSON.parse(fs.readFileSync(exactReport, 'utf8'));
assert.equal(evidence.verdict, 'PARTIAL_E2E_TEST_ORCHESTRATED');
assert.equal(evidence.cleanup?.ownedRemoved, true);
assert.equal(evidence.safety?.sharedCafedbWritten, false);
const events = evidence.scan?.trace || [];
const approvalHttp = evidence.http.filter(x => /\/approve$/.test(x.route || ''));
const recovery = evidence.recovery?.evidence;
const currentStrictDir = 'D:/KLTN/cafe-project-artifacts/reports/agent/final-acceptance/run-20261121-seven-criteria-v01/group-production-graph-enabled-v02';
const currentRunFile = fs.readdirSync(currentStrictDir)
  .filter(name => name.endsWith('.json') && !name.includes('sha256') &&
    !name.includes('recovery-input'))
  .map(name => path.join(currentStrictDir,name))
  .sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0];
assert.ok(currentRunFile,'Fresh production Graph-only proof required');
const strict = JSON.parse(fs.readFileSync(currentRunFile,'utf8'));
assert.equal(strict.acceptance?.mode,'PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE');
assert.equal(strict.acceptance.committedProposalCount,0);
assert.equal(strict.cleanup?.ownedRemoved,true);
assert.equal(strict.safety?.sharedCafedbWritten,false);
assert.equal(strict.acceptance.firstUnmet,'AC-01_PRODUCTION_GRAPH_DID_NOT_CREATE_PROPOSAL');
const strictD4 = strict.scan.trace.findLast(e=>e.d4Recommendation)?.d4Recommendation;
assert.ok(strictD4 && strictD4.status === 'HOLD');
const has = (node, status) => events.some(e => e.node === node && (!status || e.status === status));

const criteria = [
  {id:'AC-01', requirement:'Proposal phải được tạo từ chính Graph production, không phải test bridge.',
    pass:strict.scan.createdProposals.length > 0 &&
      strict.acceptance.committedProposalCount > 0 &&
      strict.scan.trace.some(e=>e.node==='d4_proposal_create' &&
        e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'),
    observed:'Fresh production Graph-only run: no proposal, D4 HOLD due to '+
      strictD4.reasons.join(',')},
  {id:'AC-02', requirement:'ADMIN chỉ phê duyệt đúng phiên bản.',
    pass:approvalHttp.length === 2 && approvalHttp[0]?.status === 403 &&
      approvalHttp[1]?.status === 200 && evidence.proposal?.reference?.version === 1 &&
      /^[A-Za-z0-9_-]{5,120}$/.test(recovery?.revisionApprovedActorId ?? '') &&
      evidence.proposal?.reference?.contentHash?.length === 64,
    observed:'Current JWT ADMIN approved exact version/hash; STAFF HTTP403. Requires binding to the originating Graph for final acceptance'},
  {id:'AC-03', requirement:'Backend tạo đúng một PR.',
    pass:recovery?.prCount === 1 && recovery?.receiptCount === 1 &&
      evidence.executed?.prId === evidence.executed?.replayPrId,
    observed:'One PR and one receipt committed, same-key replay reuses PR; test-orchestrated source'},
  {id:'AC-04', requirement:'Graph quan sát được PR và hoàn tất trạng thái.',
    pass:recovery?.restartGraphId === evidence.scan?.graphId &&
      recovery?.restartGraphStatus === 'SUCCEEDED' &&
      has('graph_purchase_result','PR_VERIFIED'),
    observed:'Distinct read-only proposal-review Graph observed EXECUTED but remained HELD_POLICY'},
  {id:'AC-05', requirement:'Khi Agent restart giữa WRITE, không phát sinh bản ghi trùng.',
    pass:evidence.recovery?.killedBetweenBackendCommitAndGraphCheckpoint === true &&
      recovery?.prCount === 1 && recovery?.receiptCount === 1 &&
      recovery?.restartGraphId === evidence.scan?.graphId,
    observed:'Fresh-process review was demonstrated; actual interrupted WRITE replay was NOT injected'},
  {id:'AC-06', requirement:'Có trace và checkpoint tương ứng cùng một execution.',
    pass:recovery?.restartGraphId === evidence.scan?.graphId &&
      has('graph_purchase_proposal','PROPOSAL_PERSISTED') &&
      has('graph_purchase_result','PR_VERIFIED'),
    observed:'Source inventory Graph and later review Graph have different IDs'},
  {id:'AC-07', requirement:'Có kết quả PostgreSQL đọc độc lập trước/sau.',
    pass:Boolean(recovery?.db?.name && recovery?.db?.oid &&
      evidence.database?.name === recovery.db.name &&
      evidence.database?.oid === recovery.db.oid &&
      recovery?.prCount === 1 && recovery?.receiptCount === 1 &&
      evidence.cleanup?.ownedRemoved),
    observed:'Prewrite name/OID/role/owner/schema guards and independent Node-process postwrite readback verified'}
];

// Prevent component-level evidence from being misreported as final Graph E2E.
for (const c of criteria) {
  c.status = c.pass ? 'COMPONENT_VERIFIED_NOT_FULL_GRAPH_E2E' : 'NOT_ACCEPTED';
  delete c.pass;
}
const fullGraphAcceptance = criteria.every(c => c.status !== 'NOT_ACCEPTED') &&
  criteria[0].status === 'ACCEPTED_GRAPH_E2E';
assert.equal(fullGraphAcceptance,false,
  'The prior orchestrated bridge cannot satisfy production Graph acceptance');

fs.mkdirSync(out,{recursive:true});
const result = {evaluatedAt:new Date().toISOString(),sourceEvidence:path.resolve(exactReport),
  sourceRunId:evidence.runId,verdict:'NOT_ACCEPTED_PRODUCTION_GRAPH',
  criterionCount:criteria.length,notAccepted:criteria.filter(c=>c.status==='NOT_ACCEPTED').length,
  componentOnly:criteria.filter(c=>c.status!=='NOT_ACCEPTED').length,criteria,
  safety:{sharedCafedbWritten:false,externalSupplierContact:false,autoApproval:false}};
const jsonFile=path.join(out,'SEVEN-CRITERIA-ACCEPTANCE.json');
fs.writeFileSync(jsonFile,JSON.stringify(result,null,2)+'\n');
const table=criteria.map(c=>`| ${c.id} | ${c.status} | ${c.observed.replaceAll('|','/')} |`);
const md=[
  '# Seven-criteria production LangGraph purchasing final acceptance',
  '',
  '**NOT ACCEPTED**. Original test-only bridge evidence must not be promoted to production Graph E2E.',
  '',
  '| Criterion | Status | Actual evidence |',
  '|---|---|---|',...table,'',
  '## Production blockers',
  '- The new opt-in `AGENT_GRAPH_PURCHASING=YES` branch includes production `d4_proposal_create`, `d4_proposal_observe`, and `d4_proposal_execute` nodes. However the genuinely sourced D4 candidate was HOLD, not REVIEW_CANDIDATE, so production created **zero** proposals in the fresh isolated PostgreSQL run.',
  '- Real reason codes: '+strictD4.reasons.join(', ')+'. Never forge a consumption source, approved reorder policy or supplier-availability attestation to force a PASS.',
  '- `runLiveReadOnlyProposalReview` inspects Backend status using a different Graph `requestId`/execution; it is not a continuation of the source inventory Graph.',
  '- Crash exactly between a Backend PR commit and a durable Graph checkpoint has not been reproduced with a real OS process and PostgreSQL. The 13/13 scoped LangGraph tests include a simulated lost-response retry, not a real process kill.',
  '- Current live D4 evidence deliberately leaves safety stock without an approved policy value and supplier availability without an independent attestation. Do not forge these to force `REVIEW_CANDIDATE`.',
  '',
  '## Required implementation and proof',
  '1. New opt-in production nodes `d4_proposal_create`, `d4_proposal_observe`, `d4_proposal_execute` and deterministic `graph-<graphId>` proposal identity have been implemented behind `AGENT_GRAPH_PURCHASING=YES`. The flag defaults OFF and the adapter rejects HOLD, missing policy, missing supplier confirmation, stale source or absent trusted demand. No proposal was created in this fresh test.',
  '2. Next: provide a genuinely Backend-attested consumption history, configured reorder policy and independently recorded, current supplier-availability confirmation. Never use an unverified test claim as business authority.',
  '3. Next: verify original graphId RESUME after a separate ADMIN JWT approval of the exact proposal revision/hash, and assert one real PR/receipt and terminal SUCCEEDED in its persisted trace.',
  '4. Next: kill the actual Agent process after Backend PR commit but before Graph checkpoint; restart a new OS process and prove one PR, one receipt, same graphId/execution and independent before/after readback.',
  '5. Preserve strict isolated PostgreSQL name/OID/owner/role/schema prewrite checks, safe cleanup and no shared cafedb writes.',
  '',
  '## Current scoped verification',
  '- `apps/agent/tests/d4-real-graph-planning.test.cjs` 13/13 PASS, including a mocked Backend decision followed by same-Graph PR verification and simulated lost response replay. This is NOT real PostgreSQL crash recovery.',
  '- Agent TypeScript check and 48/48 focused tests PASS. No real supplier communication, payment, ADMIN autoapproval, shared cafedb mutation or git commit/push.',
  '',`Prior test-orchestrated evidence: ${path.resolve(exactReport)}`,
  `Fresh production Graph-only evidence: ${path.resolve(currentRunFile)}`
].join('\n');
const mdFile=path.join(out,'SEVEN-CRITERIA-ACCEPTANCE.md');
fs.writeFileSync(mdFile,md+'\n');
const hashes=[jsonFile,mdFile].map(f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')+'  '+f).join('\n');
fs.writeFileSync(path.join(out,'SEVEN-CRITERIA-SHA256SUMS.txt'),hashes+'\n');
console.log(JSON.stringify({verdict:result.verdict,notAccepted:result.notAccepted,
  componentOnly:result.componentOnly,report:mdFile}));
if(process.env.AGENT_SEVEN_REQUIRE_PASS==='YES') process.exitCode=1;
