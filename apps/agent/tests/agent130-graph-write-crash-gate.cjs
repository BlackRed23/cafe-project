'use strict';
/**
 * Strict, append-only, READ-ONLY preflight for future crash/replay testing.
 * NEVER kills a process or dispatches a WRITE until a production Graph
 * proposal exists and an independently authenticated human ADMIN approval
 * has been observed. A report from test bridge is not eligible.
 *
 * Windows Node:
 * AGENT130_CRASH_SOURCE=<absolute strict-run JSON>
 * AGENT130_CRASH_OUT=<new absolute JSON path>
 * node apps/agent/tests/agent130-graph-write-crash-gate.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const now = () => new Date().toISOString();
const sourcePath = process.env.AGENT130_CRASH_SOURCE;
const outputPath = process.env.AGENT130_CRASH_OUT;
assert.ok(sourcePath && outputPath && path.isAbsolute(sourcePath) &&
  path.isAbsolute(outputPath),'Absolute source/output paths required');
assert.ok(fs.existsSync(sourcePath),'Cannot evaluate absent immutable evidence');
assert.ok(!fs.existsSync(outputPath),'Append-only output must not exist');
assert.notEqual(path.resolve(sourcePath),path.resolve(outputPath));
const content = fs.readFileSync(sourcePath);
const evidence = JSON.parse(content.toString('utf8').replace(/^\uFEFF/,''));
const graphId = evidence.scan?.graphId ?? null;
const refs = evidence.scan?.createdProposals ?? [];
const child = evidence.acceptance?.independentProcess;
const blockers = [];
if(evidence.claim !== 'STRICT_PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE_NO_SIMULATED_HUMAN_APPROVAL' ||
   evidence.acceptance?.mode !== 'PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE' ||
   evidence.acceptance?.unsafeTestBridgeInvoked !== false)
  blockers.push('ORIGINAL_GRAPH_SOURCE_NOT_INDEPENDENT_OF_TEST_BRIDGE');
if(!graphId || !/^[a-f0-9]{64}$/.test(graphId) ||
   !refs.some(r => r.proposalId === 'graph-'+graphId) ||
   !evidence.scan.trace?.some(e => e.node === 'd4_proposal_create' &&
     e.status === 'PROPOSAL_PERSISTED_AWAITING_ADMIN'))
  blockers.push('PRODUCTION_GRAPH_CREATED_PROPOSAL_NOT_PROVEN');
if(!child || child.exitCode !== 0 || child.result?.graphId !== graphId ||
   child.result?.graphFound !== true || child.result?.db?.name !== evidence.database?.name ||
   child.result?.db?.oid !== evidence.database?.oid ||
   child.result?.db?.role !== 'agent130_graph_owner' ||
   child.result?.db?.owner !== 'agent130_graph_owner' ||
   !/^[a-f0-9]{64}$/.test(child.result?.checkpointDigest ?? ''))
  blockers.push('SOURCE_CHECKPOINT_AND_FRESH_PROCESS_PG_IDENTITY_UNVERIFIED');
if(!evidence.externalHumanAdminApproval?.verified ||
   evidence.externalHumanAdminApproval?.actor !== 'ADMIN' ||
   evidence.externalHumanAdminApproval?.proposalId !== 'graph-'+graphId ||
   !Number.isInteger(evidence.externalHumanAdminApproval?.version) ||
   !/^[a-f0-9]{64}$/.test(evidence.externalHumanAdminApproval?.contentHash ?? ''))
  blockers.push('INDEPENDENT_REAL_HUMAN_ADMIN_APPROVAL_UNVERIFIED');
if(evidence.cleanup?.ownedRemoved !== true ||
   evidence.safety?.sharedCafedbWritten !== false)
  blockers.push('DISPOSABLE_DB_OWNERSHIP_OR_CLEANUP_UNVERIFIED');
// This preflight NEVER treats its own positive result as authority to kill,
// because a fresh owned database and hooked process boundary must be created
// by a separately reviewed, authorized crash E2E runner.
const report = {
  at:now(),sourceFile:path.resolve(sourcePath),
  sourceSha256:createHash('sha256').update(content).digest('hex'),
  caseId:'GRAPH_WRITE_CRASH_REPLAY',sourceGraphId:graphId,
  decision:blockers.length?'BLOCKED_CAPABILITY':'PRECONDITIONS_ONLY_NOT_RUN',
  blockers,processKillExecuted:false,concurrentResumeExecuted:false,
  purchaseWriteExecuted:false,testBridgeUsed:false,adminAutoApproved:false,
  nextRequirement:'Once real Graph draft and independently authenticated human ADMIN approval exist, create a NEW owned isolated PG; verify name/OID/role/owner/schema before writes; start two separate Agent processes against the same Graph request ID, inject process kill ONLY between authenticated Backend PR commit and Graph checkpoint, restart and concurrently resume with identical command key; independently read original Graph trace+AgentLog and assert exactly one PR+receipt and no PO, then cleanup.'
};
fs.mkdirSync(path.dirname(outputPath),{recursive:true});
fs.writeFileSync(outputPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({
  decision:report.decision,blockers,output:outputPath,
  processKillExecuted:false,concurrentResumeExecuted:false}));
