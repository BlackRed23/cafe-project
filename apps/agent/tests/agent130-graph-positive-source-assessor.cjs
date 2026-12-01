'use strict';
/** Strict source-qualified positive Graph E2E: NEVER accepts a test bridge. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const file = process.env.AGENT130_POSITIVE_GRAPH_EVIDENCE;
assert.ok(file && fs.existsSync(file),'Exact immutable run JSON required');
const r = JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));

test('real Backend order prepare source, no fabricated CONSUME or payment',()=>{
  assert.equal(r.orderSource?.source,'REAL_AUTHENTICATED_BACKEND_ORDER_CONSUME');
  assert.equal(r.sourcePreflight?.orderLinkedConsumptionRecords,1);
  assert.equal(r.orderSource?.orderStatus,'PREPARING');
  assert.equal(r.orderSource?.paymentStatus,'PENDING');
  assert.notEqual(r.orderSource?.paymentAttemptStatus,'PAID');
  assert.match(r.orderSource.consumeTransactionId,/^[a-zA-Z0-9_-]+$/);
  assert.ok(r.sourcePreflight?.reorderEvidence?.demandRecords>=1);
  assert.equal(r.sourcePreflight?.supplierEligibility?.status,
    'UNKNOWN_NOT_SUPPLIER_CONFIRMATION');
  assert.equal(r.sourcePreflight?.reorderEvidence?.settingsSource,'DATABASE');
});

test('Graph itself persisted draft, test ADMIN external JWT approval exact revision/hash',()=>{
  assert.equal(r.acceptance?.mode,'PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE');
  assert.equal(r.acceptance?.unsafeTestBridgeInvoked,false);
  assert.equal(r.acceptance?.verifiedDraft?.source,
    'ACTUAL_PRODUCTION_D4_PROPOSAL_WRITER');
  assert.match(r.scan.graphId,/^[a-f0-9]{64}$/);
  assert.equal(r.acceptance?.verifiedDraft?.proposalId,'graph-'+r.scan.graphId);
  assert.ok(r.scan.trace.some(e=>e.node==='d4_proposal_create' &&
    e.status==='PROPOSAL_PERSISTED_AWAITING_ADMIN'));
  assert.equal(r.acceptance?.testAdminApproval?.staffHttpStatus,403);
  assert.equal(r.acceptance?.testAdminApproval?.approveHttpStatus,200);
  assert.equal(r.acceptance?.testAdminApproval?.source,
    'TEST_FIXTURE_EXTERNAL_JWT_ACTION_NOT_REAL_HUMAN');
  assert.equal(r.acceptance?.testAdminApproval?.proposalId,
    r.acceptance?.verifiedDraft?.proposalId);
  assert.equal(r.acceptance?.testAdminApproval?.version,
    r.acceptance?.verifiedDraft?.version);
  assert.equal(r.acceptance?.testAdminApproval?.contentHash,
    r.acceptance?.verifiedDraft?.contentHash);
});

test('same scanSessionId Graph RESUME executed exactly one PR and receipt',()=>{
  assert.equal(r.verdict,'E2E_PASS_TEST_ADMIN_APPROVAL_FIXTURE');
  assert.equal(r.acceptance?.resumedGraph?.graphId,r.scan.graphId);
  assert.equal(r.acceptance?.resumedGraph?.scanSessionId,r.scan.scanSessionId);
  assert.equal(r.acceptance?.resumedGraph?.status,'SUCCEEDED');
  assert.ok(r.acceptance?.resumedGraph?.trace?.some(e=>
    e.node==='d4_proposal_execute' && e.status==='PR_VERIFIED'));
  assert.ok(r.acceptance?.verifiedPR?.id);
  assert.equal(r.acceptance?.verifiedPR?.proposalId,
    r.acceptance?.verifiedDraft?.proposalId);
  assert.equal(r.acceptance?.verifiedPR?.poCount,0);
});

test('fresh Node process reopens guarded owned PG, checkpoint matches AgentLog and exactly one PR/receipt',()=>{
  const fresh=r.acceptance?.postWriteReadback;
  assert.equal(fresh?.exitCode,0);
  assert.equal(fresh?.result?.graphId,r.scan.graphId);
  assert.equal(fresh?.result?.graphFound,true);
  assert.equal(fresh?.result?.graphStatus,'SUCCEEDED');
  assert.ok(fresh?.result?.agentLogId);
  assert.match(fresh?.result?.checkpointDigest,/^[0-9a-f]{64}$/);
  assert.equal(fresh?.result?.db?.name,r.database?.name);
  assert.equal(fresh?.result?.db?.oid,r.database?.oid);
  assert.equal(fresh?.result?.db?.role,'agent130_graph_owner');
  assert.equal(fresh?.result?.db?.owner,'agent130_graph_owner');
  assert.equal(fresh?.result?.db?.schema,'public');
  assert.equal(fresh?.result?.proposalCount,1);
  assert.equal(fresh?.result?.prCount,1);
  assert.equal(fresh?.result?.receiptCount,1);
  assert.equal(fresh?.result?.poCount,0);
  assert.equal(r.cleanup?.ownedRemoved,true);
  assert.equal(r.safety?.sharedCafedbWritten,false);
  assert.equal(r.safety?.realSupplierContact,false);
  assert.equal(r.safety?.agentAutoApproval,false);
});
