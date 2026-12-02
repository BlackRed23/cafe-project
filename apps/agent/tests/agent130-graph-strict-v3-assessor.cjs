'use strict';
/** Read-only, source-faithful negative Graph acceptance; never exercises a test bridge. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const file = process.env.AGENT130_STRICT_V3_EVIDENCE;
assert.ok(file && fs.existsSync(file), 'Set AGENT130_STRICT_V3_EVIDENCE to exact guarded run JSON');
const e = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

test('strict Graph policy HOLD: no test-generated approval/proposal/PR and source remains unattested', () => {
  assert.equal(e.claim, 'STRICT_PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE_NO_SIMULATED_HUMAN_APPROVAL');
  assert.equal(e.verdict, 'BLOCKED_CAPABILITY_SOURCE_EVIDENCE');
  assert.equal(e.acceptance.mode, 'PRODUCTION_GRAPH_ONLY_NO_TEST_BRIDGE');
  assert.equal(e.acceptance.unsafeTestBridgeInvoked, false);
  assert.equal(e.acceptance.actorApproval, 'NOT_PERFORMED_NO_REAL_HUMAN_AUTHORIZATION');
  assert.equal(e.acceptance.committedProposalCount, 0);
  assert.equal(e.acceptance.backendPRCount, 0);
  assert.equal(e.sourcePreflight.orderLinkedConsumptionRecords, 0);
  assert.equal(e.sourcePreflight.reorderPlanningPeriod, 'WEEKLY');
  assert.equal(e.sourcePreflight.supplierAvailabilityConfirmation,
    'UNAVAILABLE_NO_AUTHENTICATED_BACKEND_CONFIRMATION');
  assert.equal(e.sourcePreflight.noFabricatedSupplierAvailability, true);
});

test('real production LangGraph D4 checkpoint/AUDIT persists HOLD, independently read in a new Node process', () => {
  assert.ok(e.scan.graphId && /^[a-f0-9]{64}$/.test(e.scan.graphId));
  assert.equal(e.scan.checkpointDurable, true);
  // Strict Graph-purchasing path reports the actual Graph terminal status,
  // unlike the legacy read-only scan's GRAPH_READONLY_HELD wrapper label.
  assert.equal(e.scan.sessionStatus, 'HELD_POLICY');
  assert.ok(e.scan.trace.some(x=>x.node==='d4_planning' &&
    x.status==='CONTEXT_PLAN_VERIFIED'));
  assert.ok(e.scan.trace.some(x=>x.node==='d4_recommendation' &&
    x.status==='PROPOSAL_SOURCE_HELD'));
  const r = e.acceptance.independentProcess;
  assert.equal(r.exitCode,0);
  assert.equal(r.result.graphId,e.scan.graphId);
  assert.equal(r.result.graphFound,true);
  assert.equal(r.result.graphStatus,'HELD_POLICY');
  assert.match(r.result.checkpointDigest,/^[a-f0-9]{64}$/);
  assert.ok(r.result.agentLogId);
  assert.equal(r.result.db.name,e.database.name);
  assert.equal(r.result.db.oid,e.database.oid);
  assert.equal(r.result.db.role,'agent130_graph_owner');
  assert.equal(r.result.db.owner,'agent130_graph_owner');
  assert.equal(r.result.db.schema,'public');
});

test('no unapproved purchasing side effects, no shared database writes, disposable container cleaned', () => {
  assert.equal(e.acceptance.independentProcess.result.proposalCount,0);
  assert.equal(e.acceptance.independentProcess.result.prCount,0);
  assert.equal(e.acceptance.independentProcess.result.receiptCount,0);
  assert.equal(e.acceptance.independentProcess.result.poCount,0);
  assert.equal(e.cleanup.ownedRemoved,true);
  assert.equal(e.safety.sharedCafedbWritten,false);
  assert.equal(e.safety.realSupplierContact,false);
  assert.equal(e.safety.paymentPerformed,false);
  assert.equal(e.safety.agentAutoApproval,false);
});
