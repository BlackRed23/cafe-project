'use strict';
// Genuine executeActReadStep -> UnifiedToolRegistry -> OBS boundary.
// Checkpoints and handlers are test-owned in-memory fixtures; NOT StateGraph/PG E2E.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), Module = require('node:module'), ts = require('typescript');
const { randomUUID } = require('node:crypto');
const evidenceRows = [];
function recordCase(caseId, step, fixture, handoffResult, extra = {}) {
    evidenceRows.push({ caseId, runId: step.runId, stepId: step.stepId,
        actorId: step.actorId, toolName: step.tool,
        actStatus: handoffResult?.actResult.status ?? 'NOT_EXECUTED',
        actAttempts: handoffResult?.actResult.attempts ?? 0,
        obsStatus: handoffResult?.observation.observationStatus ?? 'NOT_EXECUTED',
        errorCode: handoffResult?.observation.errorCode ?? null,
        auditTraceId: handoffResult?.observation.auditTraceId ?? null,
        checkpointEvents: fixture.events.map(e => ({ runId: e.runId, stepId: e.stepId,
            actorId: e.actorId, attempt: e.attempt, status: e.status, at: e.at, code: e.code ?? null })),
        stateGraph: 'NOT_EXECUTED', database: 'NOT_EXECUTED',
        checkpointId: null, durableAuditId: null, ...extra });
}
process.on('exit', () => console.log('OBS_PHASE2_EVIDENCE=' + JSON.stringify(evidenceRows)));
const old = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, path) => mod._compile(ts.transpileModule(
    fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, path);
let handoff, createToolRegistry;
try {
    ({ executeAndObserveActRead: handoff } = require('../src/workflows/evaluation/act-observation-handoff.ts'));
    ({ createToolRegistry } = require('../src/tools/registry/tool-registry.ts'));
} finally { if (old) Module._extensions['.ts'] = old; else delete Module._extensions['.ts']; }

function scope(override = {}) {
    const runId = randomUUID();
    return { runId, stepId: 'step-1', actorId: 'admin', tool: 'getIngredientAvailability',
        input: { ingredientId: 'milk' }, version: '1.0.0', ...override };
}
const valid = ingredientId => ({ ingredientId, baseUnit: 'ml', quantity: 10,
    reserved: 0, available: 10, active: true, rowVersion: 2 });
function fixture({ availability, suppliers, deny, checkpoint, sourceVersion } = {}) {
    let reads = 0;
    let writes = 0;
    const events = [];
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (deny || actor !== 'admin' || !['inventory.read', 'supplier.read'].includes(permission)) {
                throw Object.assign(new Error('unauthorized secret'), { statusCode: 403 });
            }
        },
        availability: async ingredientId => { reads++; return availability ? availability(ingredientId, reads) : valid(ingredientId); },
        suppliers: async ingredientId => { reads++; return suppliers ? suppliers(ingredientId) : []; },
        createPurchase: async () => { writes++; throw Error('SHOULD_NOT_WRITE'); }
    }, 'BACKEND');
    const boundary = {
        registry,
        authorize: async (actor, permission) => {
            if (deny || actor !== 'admin' || !['agent.run', 'inventory.read', 'supplier.read'].includes(permission))
                throw new Error('FORBIDDEN');
        },
        checkpoint: async event => { await checkpoint?.(event); events.push(event); },
        ...(sourceVersion ? { sourceVersion } : {})
    };
    return { boundary, events, get reads(){return reads;}, get writes(){return writes;} };
}
function ctx(s, overrides = {}) {
    return { runId: s.runId, stepId: s.stepId, actorId: s.actorId,
        toolName: s.tool, ...overrides };
}

test('HANDOFF-01 real ACT success is OBS SUCCESS, same terminal checkpoint/actor/step', async () => {
    const s = scope(), f = fixture();
    const r = await handoff(s, f.boundary, ctx(s, { expectedRowVersion: 2 }));
    assert.equal(r.actResult.status, 'SUCCEEDED');
    assert.equal(r.observation.observationStatus, 'SUCCESS');
    assert.equal(r.terminalEvent.at, f.events.at(-1).at);
    assert.equal(r.terminalEvent.status, 'SUCCEEDED');
    assert.equal(r.observation.stateUpdateProposal.runId, s.runId);
    assert.equal(r.observation.stateUpdateProposal.invocationId, s.stepId);
    assert.deepEqual(f.events.map(e => e.status), ['STARTED', 'SUCCEEDED']);
    assert.equal(f.reads, 1); assert.equal(f.writes, 0);
    recordCase('OBS-01', s, f, r);
});

test('HANDOFF-02 ACT registered 404 returns real failure envelope to OBS', async () => {
    const s = scope(), f = fixture({ availability: async () => {
        throw Object.assign(new Error('unsafe backend trace'), { statusCode: 404 });
    }});
    const r = await handoff(s, f.boundary, ctx(s));
    assert.equal(r.actResult.status, 'HELD_POLICY');
    assert.equal(r.actResult.code, 'NOT_FOUND');
    assert.equal(r.observation.observationStatus, 'FAILED');
    assert.equal(r.observation.errorCode, 'NOT_FOUND');
    assert.equal(JSON.stringify(r.observation).includes('unsafe backend trace'), false);
    assert.equal(f.events.at(-1).status, 'HELD');
    recordCase('OBS-02', s, f, r);
});

test('HANDOFF-03 real empty suppliers is insufficient, not fake supplier', async () => {
    const s = scope({ tool: 'findIngredientSuppliers' });
    const f = fixture({ suppliers: async () => [] });
    const r = await handoff(s, f.boundary, ctx(s));
    assert.equal(r.actResult.status, 'SUCCEEDED');
    assert.equal(r.observation.observationStatus, 'INSUFFICIENT_DATA');
    assert.equal(r.observation.trustedResult, undefined);
    assert.equal(f.writes, 0);
    recordCase('OBS-03', s, f, r);
});

test('HANDOFF-04 invalid Backend output is rejected by Registry/ACT then classified by OBS', async () => {
    const s = scope(), f = fixture({ availability: async ingredientId => ({ ...valid(ingredientId),
        quantity: 'bad', apiKey: 'SECRET_NOT_TO_LEAK' }) });
    const r = await handoff(s, f.boundary, ctx(s));
    assert.equal(r.actResult.code, 'INVALID_OUTPUT');
    assert.equal(r.observation.observationStatus, 'FAILED');
    assert.equal(r.observation.errorCode, 'INVALID_OUTPUT');
    assert.equal(JSON.stringify(r.observation).includes('SECRET_NOT_TO_LEAK'), false);
    recordCase('OBS-04', s, f, r);
});

test('HANDOFF-05 trusted rowVersion mismatch after genuine ACT read gives STALE', async () => {
    const s = scope(), f = fixture();
    const r = await handoff(s, f.boundary, ctx(s, { expectedRowVersion: 3 }));
    assert.equal(r.actResult.status, 'SUCCEEDED');
    assert.equal(r.observation.observationStatus, 'STALE');
    assert.equal(r.observation.requiresFreshRead, true);
    assert.equal(f.reads, 1);
    recordCase('OBS-05', s, f, r);
});

test('HANDOFF-06 same run, real two independent ordered reads, distinct step ID', async () => {
    const s1 = scope(), s2 = { ...s1, stepId: 'step-2', tool: 'findIngredientSuppliers',
        dependencies: ['step-1'], completedDependencies: ['step-1'] };
    const f = fixture({ suppliers: async id => [{ supplierId: 's-1', ingredientId: id,
        purchaseUnit: 'box', conversionQuantity: 10, baseUnit: 'ml', pricePerBaseUnit: 1 }] });
    const a = await handoff(s1, f.boundary, ctx(s1));
    const b = await handoff(s2, f.boundary, ctx(s2, { completedDependencies: ['step-1'] }), a.ledger);
    assert.equal(a.observation.observationStatus, 'SUCCESS');
    assert.equal(b.observation.observationStatus, 'SUCCESS');
    assert.equal(a.observation.stateUpdateProposal.runId, b.observation.stateUpdateProposal.runId);
    assert.notEqual(a.observation.stateUpdateProposal.invocationId, b.observation.stateUpdateProposal.invocationId);
    assert.equal(Object.keys(b.ledger).length, 2); assert.equal(f.reads, 2);
    recordCase('OBS-06', s1, f, b, { firstStep: s1.stepId, secondStep: s2.stepId,
        firstObs: a.observation.observationStatus, secondObs: b.observation.observationStatus });
});

test('HANDOFF-07 forged context actor and dependency proof blocked BEFORE dispatch', async () => {
    const s = scope(), f = fixture();
    await assert.rejects(handoff(s, f.boundary, ctx(s, { actorId: 'attacker' })),
        /OBS_ACT_BOUNDARY_MISMATCH/);
    assert.equal(f.reads, 0); assert.equal(f.events.length, 0);
    recordCase('OBS-07', s, f, undefined, { denial: 'OBS_ACT_BOUNDARY_MISMATCH' });
    const tampered = { ...s, dependencies: ['step-0'], completedDependencies: ['step-0'] };
    await assert.rejects(handoff(tampered, f.boundary, ctx(tampered)), /OBS_DEPENDENCY_PROOF_MISMATCH/);
    assert.equal(f.reads, 0); assert.equal(f.events.length, 0);
});

test('HANDOFF-08 rejects replay as observation, without implying ACT deduplication', async () => {
    const s = scope(), f = fixture();
    const first = await handoff(s, f.boundary, ctx(s));
    const second = await handoff(s, f.boundary, ctx(s), first.ledger);
    assert.equal(first.observation.observationStatus, 'SUCCESS');
    // Genuine ACT leaf executes again: no idempotent Graph claim.
    assert.equal(f.reads, 2);
    // If both real calls complete in the same millisecond, identical evidence
    // is a DUPLICATE; otherwise a changed same-attempt envelope is a replay.
    assert.ok(['REJECTED', 'DUPLICATE'].includes(second.observation.observationStatus));
    assert.ok(['REPLAY_OR_OUT_OF_ORDER', 'ALREADY_OBSERVED'].includes(second.observation.errorCode));
    assert.equal(f.writes, 0);
    recordCase('OBS-08', s, f, second, { previousObservation: first.observation.observationStatus,
        actInvokedTwice: f.reads === 2 });
});

test('HANDOFF-09 pre-dispatch durable checkpoint failure prevents Registry and OBS', async () => {
    const s = scope(), f = fixture({ checkpoint: async e => {
        if (e.status === 'STARTED') throw Error('CHECKPOINT_UNAVAILABLE');
    } });
    await assert.rejects(handoff(s, f.boundary, ctx(s)), /CHECKPOINT_UNAVAILABLE/);
    assert.equal(f.reads, 0); assert.equal(f.writes, 0);
});

test('HANDOFF-10 actual ACT retry preserved terminal attempt=2 in OBS', async () => {
    const s = scope(), f = fixture({ availability: async (id, n) => {
        if (n === 1) throw Object.assign(Error('503 temporary'), { statusCode: 503 });
        return valid(id);
    } });
    const r = await handoff(s, f.boundary, ctx(s));
    assert.equal(r.actResult.status, 'SUCCEEDED');
    assert.equal(r.actResult.attempts, 2);
    assert.equal(r.terminalEvent.attempt, 2);
    assert.equal(r.observation.stateUpdateProposal.attemptNumber, 2);
    assert.deepEqual(f.events.map(e => e.status),
        ['STARTED', 'RETRY_SCHEDULED', 'STARTED', 'SUCCEEDED']);
});

test('HANDOFF-11 ACT source drift returns genuine policy HOLD and OBS FAILED', async () => {
    const s = scope({ expectedSourceVersion: 'v1' });
    const f = fixture({ sourceVersion: async () => 'v2' });
    const r = await handoff(s, f.boundary, ctx(s));
    assert.equal(r.actResult.code, 'STALE_CONTEXT');
    assert.equal(r.observation.observationStatus, 'FAILED');
    assert.equal(r.observation.errorCode, 'STALE_CONTEXT');
    assert.equal(r.observation.requiresFreshRead, true);
    assert.equal(f.reads, 0);
});
