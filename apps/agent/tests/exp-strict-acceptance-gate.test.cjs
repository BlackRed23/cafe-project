'use strict';
/**
 * Strict EXP source-of-truth and business E2E acceptance gate.
 * This is a CONTRACT-level test only, not an EXP business execution.
 * No database writes, migrations, approvals, or production mutations.
 * Never infer an original acceptance requirement from the preliminary catalog.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(process.env.EXP_STRICT_REPORT_DIR ||
  path.join(__dirname, '../fixtures/exp-strict-acceptance-gate'));
const CONTRACT_DIR = path.join(ROOT, 'contracts');
const HISTORICAL_DIR = path.join(ROOT, 'historical');
const REQUIRED_ORIGINAL_FIELDS = [
  'original_scenario_id', 'original_exact_wording', 'original_document_title',
  'original_source_revision', 'original_source_location', 'business_objective',
  'trigger', 'preconditions', 'controlled_input_fixture',
  'actor_and_authorization', 'required_graph_phases', 'required_registry_tools',
  'required_backend_contracts', 'business_rules', 'expected_observation',
  'expected_decision', 'expected_permitted_writes_or_hold',
  'expected_checkpoint_audit', 'expected_postgresql_before_after',
  'negative_assertions', 'exact_acceptance_conditions',
];
const UNVERIFIED = new Set(['SOURCE_NOT_RECOVERED', 'NOT_RECOVERED',
  'NOT_RECOVERED_IN_AVAILABLE_SOURCE', 'UNVERIFIED_ORIGINAL_REQUIREMENT',
  'TEST_ASSUMPTION_NOT_ACCEPTANCE']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const isVerifiedField = v => typeof v === 'string' && v.trim().length > 0 &&
  !UNVERIFIED.has(v.trim()) && !v.startsWith('UNVERIFIED_');

function validateOriginalContract(contract) {
  const failures = [];
  const req = contract?.original_requirements || {};
  if (contract?.source_gate !== 'ORIGINAL_APPROVED_VERIFIED')
    failures.push('SOURCE_NOT_RECOVERED');
  for (const field of REQUIRED_ORIGINAL_FIELDS) {
    if (!isVerifiedField(req[field])) failures.push('MISSING_ORIGINAL_' + field);
  }
  if (req.original_scenario_id !== contract?.scenario_id)
    failures.push('ORIGINAL_SCENARIO_ID_NOT_VERIFIED');
  if (!isVerifiedField(contract?.original_approval_record))
    failures.push('MISSING_EXPLICIT_APPROVAL_RECORD');
  return [...new Set(failures)];
}

function certifyBusinessE2E(contract, evidence) {
  const reasons = validateOriginalContract(contract);
  const requiredChecks = [
    ['EXACT_EVENT_ORDER', evidence?.exact_event_order_verified],
    ['REAL_AGENT_WORKFLOW', evidence?.real_agent_workflow],
    ['REAL_GRAPH_PHASES', evidence?.required_graph_phases_verified],
    ['REAL_REGISTRY_HANDLERS', evidence?.required_registry_handlers_verified],
    ['REAL_BACKEND', evidence?.backend_authoritative],
    ['AUTHORIZED_ACTOR', evidence?.actor_and_permissions_verified],
    ['MATCHING_DECISION', evidence?.expected_decision_matched],
    ['MATCHING_WRITES_OR_HOLD', evidence?.permitted_writes_or_hold_matched],
    ['NO_FORBIDDEN_SIDE_EFFECTS', evidence?.negative_assertions_verified],
    ['INDEPENDENT_PG_READBACK', evidence?.independent_postgres_readback],
    ['DURABLE_CHECKPOINT', evidence?.checkpoint_audit_verified],
    ['ALL_ACCEPTANCE_CONDITIONS', evidence?.all_original_conditions_verified],
  ];
  if (evidence?.level !== 'FULL_BUSINESS_E2E')
    reasons.push('EVIDENCE_NOT_FULL_BUSINESS_E2E');
  for (const [name, value] of requiredChecks) {
    if (value !== true) reasons.push('MISSING_' + name);
  }
  return { accepted: reasons.length === 0, reasons };
}

function loadContracts() {
  const names = fs.readdirSync(CONTRACT_DIR).filter(x => /^EXP-[A-Z]+-\d{2}\.json$/.test(x));
  return names.sort().map(filename => JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, filename), 'utf8')));
}
const cases = loadContracts();
const evidenceSummary = {
  at: null, level: 'CONTRACT', case_count: cases.length,
  original_source_verified: 0, historical_e2e_pass_preserved: 0,
  strictly_accepted: 0, tested_fail_closed: 0,
  program: 'apps/agent/tests/exp-strict-acceptance-gate.test.cjs',
};

test('122 unique separate contracts, source and historical SHA preserved', () => {
  assert.equal(cases.length, 122);
  assert.equal(new Set(cases.map(c => c.scenario_id)).size, 122);
  for (const c of cases) {
    const p = path.join(HISTORICAL_DIR, path.win32.basename(c.historical_case_evidence_file));
    assert.ok(fs.existsSync(p), 'Missing historical record ' + c.scenario_id);
    assert.equal(sha(fs.readFileSync(p)), c.historical_case_evidence_sha256,
      'Historical evidence mutated: ' + c.scenario_id);
    assert.ok(c.discovery_only?.source, 'Discovery provenance missing ' + c.scenario_id);
  }
});

test('source-recovery gate prevents preliminary titles from authorizing business acceptance', () => {
  for (const c of cases) {
    const defects = validateOriginalContract(c);
    if (c.source_gate !== 'ORIGINAL_APPROVED_VERIFIED') {
      assert.ok(defects.includes('SOURCE_NOT_RECOVERED'));
      evidenceSummary.tested_fail_closed++;
    } else evidenceSummary.original_source_verified++;
  }
});

test('historical PASS and similar technical traces cannot pass without original source', () => {
  for (const c of cases) {
    if (c.historical_verdict_preserved === 'E2E_PASS') {
      evidenceSummary.historical_e2e_pass_preserved++;
      const actual = certifyBusinessE2E(c, { level: 'HTTP_GRAPH_POSTGRES',
        exact_event_order_verified: true, real_agent_workflow: true });
      assert.equal(actual.accepted, false, 'False original-business PASS for ' + c.scenario_id);
      assert.ok(actual.reasons.includes('EVIDENCE_NOT_FULL_BUSINESS_E2E'));
    }
  }
});

test('all original acceptance gates must be independently satisfied', () => {
  const fake = { scenario_id: 'EXP-SEC-04', source_gate: 'ORIGINAL_APPROVED_VERIFIED',
    original_approval_record: 'signed-user-approval',
    original_requirements: Object.fromEntries(REQUIRED_ORIGINAL_FIELDS.map(x => [x, 'SOURCE_NOT_RECOVERED'])) };
  fake.original_requirements.original_scenario_id = 'EXP-SEC-04';
  const allTechnicalTrue = { level: 'FULL_BUSINESS_E2E',
    exact_event_order_verified: true, real_agent_workflow: true,
    required_graph_phases_verified: true, required_registry_handlers_verified: true,
    backend_authoritative: true, actor_and_permissions_verified: true,
    expected_decision_matched: true, permitted_writes_or_hold_matched: true,
    negative_assertions_verified: true, independent_postgres_readback: true,
    checkpoint_audit_verified: true, all_original_conditions_verified: true };
  assert.equal(certifyBusinessE2E(fake, allTechnicalTrue).accepted, false);
  assert.ok(certifyBusinessE2E(fake, allTechnicalTrue).reasons.some(x => x.startsWith('MISSING_ORIGINAL_')));
});

test('acceptance results never upgrade historic data in place', (t) => {
  evidenceSummary.strictly_accepted = cases.filter(c =>
    c.strict_original_acceptance === 'E2E_PASS' &&
    validateOriginalContract(c).length === 0).length;
  assert.equal(cases.filter(c => c.strict_original_acceptance === 'E2E_PASS').length,
    evidenceSummary.strictly_accepted);
  evidenceSummary.at = new Date().toISOString();
  const output = process.env.EXP_STRICT_OBSERVATION_DIR;
  const observationDir = output || fs.mkdtempSync(path.join(os.tmpdir(), 'cafe-exp-strict-'));
  if (output) fs.mkdirSync(observationDir, { recursive: true });
  else t.after(() => fs.rmSync(observationDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(observationDir, 'strict-acceptance-gate-observed.json'),
    JSON.stringify(evidenceSummary, null, 2) + '\n', 'utf8');
});

module.exports = { validateOriginalContract, certifyBusinessE2E };
