'use strict';
// Independent fixture tests only. NOT Graph/Backend/PostgreSQL E2E evidence.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(
    fs.readFileSync(file, 'utf8'), { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
    } }).outputText, file);
let observeActRead, observeActBatch;
try { ({ observeActRead, observeActBatch } = require('../src/workflows/evaluation/observation.ts')); }
finally { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; }

const begin = '2026-11-19T16:29:50.000Z';
const completed = '2026-11-19T16:29:59.000Z';
const received = '2026-11-19T16:30:00.000Z';
const availability = (id = 'milk') => ({ ingredientId: id, baseUnit: 'ml', quantity: 10,
    reserved: 2, available: 8, active: true, rowVersion: 7 });
const evidence = (tool = 'getIngredientAvailability', extra = {}) => ({
    tool, version: '1.0.0', actorId: 'admin', mode: 'BACKEND', startedAt: begin,
    durationMs: 9, attempts: 1, status: 'SUCCEEDED', validated: true, durable: false, ...extra
});
function fixture(overrides = {}) {
    const input = {
        schemaVersion: '1.0.0', runId: 'run-1', invocationId: 'step-1', actorId: 'admin',
        toolName: 'getIngredientAvailability', toolInput: { ingredientId: 'milk' },
        expectedSchemaVersion: '1.0.0', completedAt: completed,
        actResult: { status: 'SUCCEEDED', attempts: 1, outcome: {
            ok: true, output: availability(), evidence: evidence()
        } }, ...overrides
    };
    const boundary = { runId: 'run-1', invocationId: 'step-1', actorId: 'admin',
        toolName: 'getIngredientAvailability', receivedAt: received };
    return { input, boundary };
}
const exec = (f, ledger) => observeActRead(f.input, f.boundary, ledger);

test('OBS-01 authorized, correlated, strict output => safe success proposal', () => {
    const f = fixture({ source: { rowVersion: 7, evidenceReferences: ['trace-01'] } });
    const { decision: d } = exec(f);
    assert.equal(d.observationStatus, 'SUCCESS');
    assert.equal(d.dataQuality, 'VERIFIED_SCHEMA');
    assert.equal(d.trustedResult.rowVersion, 7);
    assert.deepEqual(d.evidenceReferences, ['trace-01']);
    assert.equal(d.stateUpdateProposal.action, 'PROPOSE_OBSERVATION');
    assert.equal(d.stateUpdateProposal.verifiedForBusiness, true);
    assert.match(d.auditTraceId, /^obs-[a-f0-9]{32}$/);
});

test('OBS-02 failed ACT step is failure, sanitized error, never fake success', () => {
    const f = fixture({ actResult: { status: 'HELD_POLICY', attempts: 2, code: 'TIMEOUT' } });
    const { decision: d } = exec(f);
    assert.equal(d.observationStatus, 'FAILED');
    assert.equal(d.errorCode, 'TIMEOUT');
    assert.equal(d.trustedResult, undefined);
    assert.equal(d.stateUpdateProposal.proposedStatus, 'FAILED');
    assert.equal(d.stateUpdateProposal.action, 'HOLD');
    const poisoned = fixture({ actResult: { status: 'HELD_POLICY', attempts: 1,
        code: 'token: secret secret secret' } });
    const invalid = exec(poisoned).decision;
    assert.equal(invalid.errorCode, 'INVALID_ACT_FAILURE');
    assert.equal(JSON.stringify(invalid).includes('secret'), false);
});

test('OBS-03 empty suppliers is insufficient, but real zero inventory is valid', () => {
    const f = fixture({ toolName: 'findIngredientSuppliers',
        actResult: { status: 'SUCCEEDED', attempts: 1, outcome: {
            ok: true, output: [], evidence: evidence('findIngredientSuppliers')
        } } });
    f.boundary.toolName = 'findIngredientSuppliers';
    const empty = exec(f).decision;
    assert.equal(empty.observationStatus, 'INSUFFICIENT_DATA');
    assert.equal(empty.requiresFreshRead, true);
    const zero = fixture();
    zero.input.actResult.outcome.output = { ...availability(), quantity: 0, reserved: 0, available: 0 };
    assert.equal(exec(zero).decision.observationStatus, 'SUCCESS');
});

test('OBS-04 invalid quantity, unknown fields, bad timestamp not trusted', () => {
    for (const patch of [{ quantity: '-1' }, { injectedToken: 'secret' }, { rowVersion: -2 }]) {
        const f = fixture();
        f.input.actResult.outcome.output = { ...availability(), ...patch };
        const d = exec(f).decision;
        assert.equal(d.observationStatus, 'INVALID_OUTPUT');
        assert.equal(d.errorCode, 'INVALID_TOOL_OUTPUT');
        assert.equal(d.trustedResult, undefined);
    }
    const f = fixture({ completedAt: 'invalid-date' });
    assert.equal(exec(f).decision.errorCode, 'INVALID_OBS_ENVELOPE');
    const invalidLotTimestamp = fixture({ toolName: 'getIngredientBatches',
        actResult: { status: 'SUCCEEDED', attempts: 1, outcome: {
            ok: true, evidence: evidence('getIngredientBatches'),
            output: { ingredientId: 'milk', baseUnit: 'ml', batches: [{
                id: 'lot-1', quantityRemaining: 10, expirationDate: 'bad-date', receivedAt: begin
            }] }
        } } });
    invalidLotTimestamp.boundary.toolName = 'getIngredientBatches';
    assert.equal(exec(invalidLotTimestamp).decision.errorCode, 'INVALID_TOOL_OUTPUT');
});

test('OBS-05 stale timestamp/version/cursor requests refresh', () => {
    const old = fixture({ completedAt: '2026-11-19T14:00:00.000Z' });
    assert.equal(exec(old).decision.observationStatus, 'STALE');
    const version = fixture(); version.boundary.expectedRowVersion = 8;
    assert.equal(exec(version).decision.errorCode, 'SOURCE_VERSION_UNVERIFIED');
    const rowConflict = fixture({ source: { rowVersion: 8 } });
    assert.equal(exec(rowConflict).decision.errorCode, 'SOURCE_VERSION_CONFLICT');
    const cursor = fixture({ source: { movementCursor: 'cursor-8' } });
    cursor.boundary.expectedMovementCursor = 'cursor-9';
    assert.equal(exec(cursor).decision.requiresFreshRead, true);
});

test('OBS-06 multi-tool outcomes partial, no cross-scope evidence mixing', () => {
    const a = fixture();
    const b = fixture({ invocationId: 'step-2', actResult: { status: 'HELD_POLICY',
        attempts: 1, code: 'NOT_FOUND' } });
    b.boundary.invocationId = 'step-2';
    const mixed = observeActBatch([{ input: a.input, boundary: a.boundary },
        { input: b.input, boundary: b.boundary }]);
    assert.equal(mixed.status, 'PARTIAL');
    assert.deepEqual(mixed.decisions.map(x => x.observationStatus), ['SUCCESS', 'FAILED']);
    assert.equal(Object.keys(mixed.ledger).length, 2);
    b.boundary.actorId = 'staff';
    const isolated = observeActBatch([{ input: a.input, boundary: a.boundary },
        { input: b.input, boundary: b.boundary }]);
    assert.equal(isolated.decisions[1].errorCode, 'CROSS_SCOPE_BATCH');
    assert.equal(Object.keys(isolated.ledger).length, 1);
});

test('OBS-06 contradictory same-version snapshots reject both before state proposal', () => {
    const a = fixture();
    const b = fixture({ invocationId: 'step-2' });
    b.boundary.invocationId = 'step-2';
    b.input.actResult.outcome.output = { ...availability(), quantity: 100 };
    const r = observeActBatch([{ input: a.input, boundary: a.boundary },
        { input: b.input, boundary: b.boundary }]);
    assert.equal(r.status, 'REJECTED');
    assert.deepEqual(r.decisions.map(d => d.errorCode),
        ['CONTRADICTORY_BATCH_EVIDENCE', 'CONTRADICTORY_BATCH_EVIDENCE']);
    assert.equal(Object.keys(r.ledger).length, 0);
});

test('OBS-07 deny forged actor/identity/tokens; MOCK is fixture only', () => {
    const f = fixture();
    f.input.actorId = 'other';
    assert.equal(exec(f).decision.errorCode, 'CORRELATION_MISMATCH');
    const spoofed = fixture();
    spoofed.input.actResult.outcome.evidence.actorId = 'other';
    assert.equal(exec(spoofed).decision.errorCode, 'INVALID_ACT_EVIDENCE');
    const identity = fixture();
    identity.input.actResult.outcome.output.ingredientId = 'coffee';
    assert.equal(exec(identity).decision.errorCode, 'SOURCE_IDENTITY_MISMATCH');
    const mock = fixture(); mock.input.actResult.outcome.evidence.mode = 'MOCK';
    const d = exec(mock).decision;
    assert.equal(d.dataQuality, 'TEST_FIXTURE');
    assert.equal(d.stateUpdateProposal.verifiedForBusiness, false);
    assert.ok(d.warnings.includes('FIXTURE_ONLY'));
});

test('OBS-08 pure state proposal, deterministic replay rejection and no DB write', () => {
    const f = fixture();
    const first = exec(f);
    assert.equal(first.decision.stateUpdateProposal.action, 'PROPOSE_OBSERVATION');
    const replay = exec(f, first.ledger);
    assert.equal(replay.decision.observationStatus, 'DUPLICATE');
    assert.strictEqual(replay.ledger, first.ledger);
    assert.equal(replay.decision.stateUpdateProposal.proposedStatus, 'UNCHANGED');
    const changed = fixture(); changed.input.actResult.outcome.output.quantity = 12;
    const conflict = exec(changed, first.ledger);
    assert.equal(conflict.decision.errorCode, 'REPLAY_OR_OUT_OF_ORDER');
    assert.strictEqual(conflict.ledger, first.ledger);
    assert.deepEqual(Object.keys(first.ledger), ['run-1:step-1']);
    assert.equal(JSON.stringify(first.ledger).includes('quantity'), false);
});

test('OBS additional: dependency, future timestamps, malformed success and attempt ordering', () => {
    const f = fixture({ dependencies: ['prior-1'] });
    f.boundary.dependencies = ['prior-1'];
    assert.equal(exec(f).decision.errorCode, 'DEPENDENCY_NOT_VERIFIED');
    f.boundary.completedDependencies = ['prior-1'];
    assert.equal(exec(f).decision.observationStatus, 'SUCCESS');
    const future = fixture({ completedAt: '2026-11-19T16:31:00.000Z' });
    assert.equal(exec(future).decision.errorCode, 'STALE_OBSERVATION');
    const malformed = fixture({ actResult: { status: 'SUCCEEDED', attempts: 0 } });
    assert.equal(exec(malformed).decision.errorCode, 'INCONSISTENT_ACT_SUCCESS');
    const second = fixture({ actResult: { status: 'HELD_POLICY', attempts: 2, code: 'TIMEOUT' },
        completedAt: '2026-11-19T16:30:00.000Z' });
    second.boundary.receivedAt = '2026-11-19T16:30:01.000Z';
    const existing = exec(f).ledger;
    // This is a separate key; do not accidentally require success globally.
    second.input.invocationId = second.boundary.invocationId = 'step-3';
    assert.equal(exec(second, existing).decision.observationStatus, 'FAILED');
});

test('OBS additional: matching unverified cursor never constitutes Backend proof', () => {
    const f = fixture({ source: { movementCursor: 'cursor-7' } });
    f.boundary.expectedMovementCursor = 'cursor-7';
    assert.equal(exec(f).decision.errorCode, 'PENDING_ACT_CURSOR_PROVENANCE');
    const stale = fixture(); stale.input.actResult.outcome.evidence.startedAt =
        '2026-11-19T10:00:00.000Z';
    assert.equal(exec(stale).decision.errorCode, 'STALE_TOOL_PROVENANCE');
});
