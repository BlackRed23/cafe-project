'use strict';
/** D4 fixture-only authority tests: NO PostgreSQL connection or writes. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) => mod._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText, file);
let createSessionD4AuthorityFromReaders;
try {
    ({ createSessionD4AuthorityFromReaders } =
        require('../src/integrations/backend/session-d4-authority.ts'));
} finally {
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function sample(tool = 'getIngredientAvailability') {
    const now = new Date('2026-11-20T12:00:02.000Z');
    const at = '2026-11-20T12:00:00.000Z';
    const recordedAt = '2026-11-20T12:00:01.000Z';
    const scope = { graphId: 'graph-d4', runId: 'graph-d4', actorId: 'admin-d4',
        invocationId: 'act-1', toolName: tool };
    const result = tool === 'getIngredientAvailability'
        ? { ingredientId: 'milk-1', baseUnit: 'ml', quantity: 100,
            reserved: 10, available: 90, active: true, rowVersion: 2 }
        : { ingredientId: 'milk-1', baseUnit: 'ml', batches: [
            { id: 'lot-1', quantityRemaining: 100,
                expirationDate: '2099-01-01T00:00:00.000Z',
                receivedAt: '2026-11-19T10:00:00.000Z' }
        ] };
    const decision = {
        schemaVersion: '1.0.0', observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
        trustedResult: result, evidenceReferences: [], warnings: [],
        requiresFreshRead: false, requiresHumanReview: false,
        auditTraceId: 'obs-d4',
        stateUpdateProposal: {
            action: 'PROPOSE_OBSERVATION', runId: scope.runId,
            invocationId: scope.invocationId, actorId: scope.actorId,
            toolName: tool, attemptNumber: 1, proposedStatus: 'OBSERVED',
            verifiedForBusiness: true
        }
    };
    const terminal = { node: 'act_executor', edge: 'allowlisted_tools', status: 'ACT_SUCCEEDED',
        at, tool, stepId: scope.invocationId, attempt: 1,
        actorId: scope.actorId, actCycle: 0 };
    const record = { ...scope, observationId: 'obs-d4',
        observationAuditTraceId: 'obs-d4',
        terminalCheckpointId: 'act-' + digest([
            scope.graphId, scope.invocationId, at, 'ACT_SUCCEEDED', 1
        ]).slice(0, 32),
        terminalAt: at, recordedAt, persistedObservationDigest: digest(decision), decision };
    const run = { requestId: 'req-d4', actorId: scope.actorId, inputHash: 'hash-d4',
        status: 'RUNNING', startedAt: at, updatedAt: recordedAt,
        leaseOwner: 'session-d4', leaseUntil: '2026-11-20T12:01:00.000Z',
        actCycle: 0,
        trace: [terminal, {
            node: 'observation', edge: 'observation_validation',
            status: 'OBS_SUCCESS', at: recordedAt, actorId: scope.actorId,
            tool, stepId: scope.invocationId, attempt: 1, observationTraceId: 'obs-d4'
        }], sessionDObservations: { '0:act-1': record } };
    const row = { id: 'milk-1', baseUnit: 'ml', quantity: '100', reserved: '10',
        rowVersion: 2, movementCursor: '4', pendingStocktake: false,
        batches: [{ id: 'lot-1', quantityRemaining: '100',
            qualityStatus: 'AVAILABLE', expirationDate: '2099-01-01T00:00:00.000Z',
            receivedAt: '2026-11-19T10:00:00.000Z' }] };
    const calls = { authorized: 0, read: 0 };
    const fixedPlan = [{ tool: 'inventory.read', input: null },
        { tool: 'inventory.recommend', input: null }];
    const canonical = v => {
        if (v === null || typeof v !== 'object') return JSON.stringify(v);
        if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
        return '{' + Object.keys(v).sort().map(k =>
            JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
    };
    const execution = { id: 'execution-d4', actorId: scope.actorId, status: 'PLANNED',
        plan: fixedPlan, versions: {}, revision: '1', revisions: [],
        budget: 2, spent: 0, reserved: 0, result: [],
        hash: createHash('sha256').update(canonical({
            plan: fixedPlan, versions: {}, revision: '1'
        })).digest('hex'),
        planning: { evidence: [], attribution: [], decision: fixedPlan } };
    run.executionId = execution.id;
    const source = createSessionD4AuthorityFromReaders({
        authorizeAdmin: async actorId => {
            calls.authorized++;
            if (actorId !== scope.actorId) throw new Error('FORBIDDEN');
        },
        loadGraphRun: async graphId => graphId === scope.graphId ? structuredClone(run) : undefined,
        loadFixedIdentity: async graphId => graphId === scope.graphId
            ? { run: structuredClone(run), execution: structuredClone(execution), approvalCount: 0 }
            : undefined,
        readIngredient: async ingredientId => {
            calls.read++;
            return ingredientId === row.id ? structuredClone(row) : undefined;
        },
        now: () => now
    });
    return { now, scope, run, row, record, source, calls, execution };
}
const anomaly = (f, p) => ({
    contractVersion: 'ANM_OBSERVATION_V1',
    runId: f.scope.runId, actorId: f.scope.actorId,
    observationId: f.record.observationId,
    observation: {
        observationStatus: 'SUCCESS', dataQuality: 'VERIFIED_SCHEMA',
        auditTraceId: 'obs-d4', verifiedForBusiness: true
    },
    source: p.source, entity: p.entity, stock: p.stock, batches: p.batches
});
test('D4-UNIT-01 authenticates checkpoint, terminal/digest, PG-sourced lot stock and sourceId', async () => {
    const f = sample();
    const source = await f.source.loadPersistedSource(f.scope);
    assert.equal(source.source.sourceId, 'milk-1');
    assert.equal(source.source.sourceVersion, 'v2');
    assert.equal(source.source.movementCursor, '4');
    assert.equal(source.source.rowVersion, 2);
    assert.equal(source.source.traceRef, f.record.terminalCheckpointId);
    assert.deepEqual(source.stock, {
        physical: '100', eligible: '100', reserved: '10', available: '90'
    });
    assert.equal(source.batches[0].eligibleForSale, true);
    const proof = await f.source.anomalyAuthority.verify(anomaly(f, source));
    assert.equal(proof.sourceId, 'milk-1');
    assert.equal(proof.evidenceHash, digest(anomaly(f, source)));
    assert.equal(proof.policyRef, 'D4_READ_ONLY_AUTHORITY_V1');
    assert.ok(f.calls.read >= 2 && f.calls.authorized >= 2);
});
test('D4-UNIT-02 rejects a forged actor before returning any source', async () => {
    const f = sample();
    await assert.rejects(f.source.loadPersistedSource({ ...f.scope, actorId: 'staff-d4' }),
        /FORBIDDEN/);
    assert.equal(f.calls.read, 0);
});
test('D4-UNIT-03 rejects altered OBS digest and forged ACT terminal checkpoint', async () => {
    const f = sample();
    f.run.sessionDObservations['0:act-1'].persistedObservationDigest = 'f'.repeat(64);
    await assert.rejects(f.source.loadPersistedSource(f.scope), /D4_OBS_CHECKPOINT_UNVERIFIED/);
    const g = sample();
    g.run.sessionDObservations['0:act-1'].terminalCheckpointId = 'act-forged';
    await assert.rejects(g.source.loadPersistedSource(g.scope), /D4_ACT_TERMINAL_UNVERIFIED/);
});
test('D4-UNIT-04 fails closed on independent rowVersion/cursor drift', async () => {
    const f = sample();
    const source = await f.source.loadPersistedSource(f.scope);
    f.row.movementCursor = '5';
    await assert.rejects(f.source.anomalyAuthority.verify(anomaly(f, source)),
        /D4_ANOMALY_SOURCE_DRIFT/);
    const g = sample();
    g.row.rowVersion = 3;
    await assert.rejects(g.source.loadPersistedSource(g.scope), /D4_SOURCE_VERSION_DRIFT/);
});
test('D4-UNIT-05 non-AVAILABLE batch is never misrepresented as sellable', async () => {
    const f = sample('getIngredientBatches');
    f.row.batches[0].qualityStatus = 'QUARANTINED';
    const source = await f.source.loadPersistedSource(f.scope);
    assert.equal(source.batches[0].eligibleForSale, false);
    assert.equal(source.stock.physical, '100');
    assert.equal(source.stock.eligible, '0');
    assert.equal(source.stock.available, '-10');
    await assert.rejects(f.source.anomalyAuthority.verify({
        ...anomaly(f, source), batches: [{
            ...source.batches[0], qualityStatus: 'AVAILABLE', eligibleForSale: true
        }]
    }), /D4_ANOMALY_SOURCE_DRIFT/);
});
test('D4-UNIT-06 pending stocktake and missing authoritative ingredient HOLD', async () => {
    const f = sample();
    f.row.pendingStocktake = true;
    await assert.rejects(f.source.loadPersistedSource(f.scope), /D4_STOCKTAKE_UNVERIFIED/);
    const g = sample();
    g.row.id = 'different-ingredient';
    await assert.rejects(g.source.loadPersistedSource(g.scope), /D4_SOURCE_ID_UNVERIFIED/);
});
test('D4-UNIT-07 REP never invents a validated PLN plan or KEEP_PLAN', async () => {
    const f = sample();
    await assert.rejects(f.source.loadPersistedReplanInput(f.scope),
        /D4_TRUSTED_PLN_PLAN_UNAVAILABLE/);
    await assert.rejects(f.source.replanAuthority.verify({}),
        /D4_TRUSTED_PLN_PLAN_UNAVAILABLE/);
});
test('D4-UNIT-08 expired lease, missing OBS cycle and stale terminal all HOLD', async () => {
    const f = sample();
    f.run.leaseUntil = '2026-11-20T11:59:00.000Z';
    await assert.rejects(f.source.loadPersistedSource(f.scope), /D4_GRAPH_CHECKPOINT_UNVERIFIED/);
    const g = sample();
    g.run.actCycle = 1;
    await assert.rejects(g.source.loadPersistedSource(g.scope), /D4_OBS_CHECKPOINT_MISSING/);
    const h = sample();
    h.run.sessionDObservations['0:act-1'].terminalAt = '2026-11-19T11:00:00.000Z';
    await assert.rejects(h.source.loadPersistedSource(h.scope), /D4_OBS_CHECKPOINT_UNVERIFIED/);
});
test('D4-UNIT-09 current ACT output must exactly match quantity, reservation, lots and expiry', async () => {
    const f = sample();
    f.row.quantity = '99';
    await assert.rejects(f.source.loadPersistedSource(f.scope),
        /D4_ACT_SOURCE_CONTRADICTION/);
    const g = sample('getIngredientBatches');
    g.row.batches[0].expirationDate = '2098-01-01T00:00:00.000Z';
    await assert.rejects(g.source.loadPersistedSource(g.scope),
        /D4_ACT_SOURCE_CONTRADICTION/);
    const h = sample('getIngredientBatches');
    h.row.batches[0].quantityRemaining = '99';
    await assert.rejects(h.source.loadPersistedSource(h.scope),
        /D4_ACT_SOURCE_CONTRADICTION/);
    const i = sample('getIngredientBatches');
    i.row.batches[0].receivedAt = '2026-11-18T10:00:00.000Z';
    await assert.rejects(i.source.loadPersistedSource(i.scope),
        /D4_ACT_SOURCE_CONTRADICTION/);
});
function addAnomalyToFixture(f, key, record) {
    const a = {
        contractVersion: 'ANM_OBSERVATION_V1',
        runId: f.scope.runId, observationId: record.observationId,
        sourceVerified: true, evidenceLevel: 'SOURCE_ATTESTED',
        status: 'NORMAL', readOnly: true, canApprove: false, canPurchase: false,
        requiresFreshRead: false, requiresHumanReview: false, findings: []
    };
    f.run.sessionDAnomalies ??= {};
    f.run.sessionDAnomalies[key] = {
        graphId: f.scope.graphId, runId: f.scope.runId,
        actorId: f.scope.actorId, invocationId: record.invocationId,
        toolName: record.toolName, observationId: record.observationId,
        observationAuditTraceId: record.observationAuditTraceId,
        checkpointId: 'anm-d4-' + record.invocationId, recordedAt: record.recordedAt,
        anomalyDigest: digest(a), anomaly: a
    };
}
function attestedFixedGraph() {
    const f = sample();
    const second = structuredClone(sample('getIngredientBatches').record);
    second.invocationId = 'act-2';
    second.observationId = 'obs-d4-second';
    second.observationAuditTraceId = 'obs-d4-second';
    second.decision.auditTraceId = 'obs-d4-second';
    second.decision.stateUpdateProposal.invocationId = 'act-2';
    second.persistedObservationDigest = digest(second.decision);
    second.terminalCheckpointId = 'act-' + digest([
        f.scope.graphId, 'act-2', second.terminalAt, 'ACT_SUCCEEDED', 1
    ]).slice(0, 32);
    f.run.sessionDObservations['0:act-2'] = second;
    f.run.trace.push({
        node: 'act_executor', edge: 'allowlisted_tools', status: 'ACT_SUCCEEDED',
        at: second.terminalAt, tool: second.toolName,
        stepId: 'act-2', attempt: 1, actorId: f.scope.actorId, actCycle: 0
    });
    f.run.trace.push({
        node: 'observation', edge: 'observation_validation', status: 'OBS_SUCCESS',
        at: second.recordedAt, actorId: f.scope.actorId,
        tool: second.toolName, stepId: 'act-2', attempt: 1,
        observationTraceId: second.observationAuditTraceId
    });
    addAnomalyToFixture(f, '0:act-1', f.record);
    addAnomalyToFixture(f, '0:act-2', second);
    f.run.trace.push({
        node: 'anomaly_classification', edge: 'replanning_decision',
        status: 'ANM_VERIFIED', at: '2026-11-20T12:00:01.000Z'
    });
    return f;
}
test('D4-UNIT-10 fixed two-step READ identity independently proves REP NOT_APPLICABLE', async () => {
    const f = attestedFixedGraph();
    const proof = await f.source.verifyFixedReadIdentity(f.scope);
    assert.deepEqual(proof, {
        status: 'REP_NOT_APPLICABLE',
        reason: 'FIXED_READ_IDENTITY_NO_VERIFIED_PLN',
        graphId: f.scope.graphId, actorId: f.scope.actorId,
        executionId: f.execution.id, sourceAttested: true
    });
    assert.ok(f.calls.read >= 2 && f.calls.authorized >= 3);
});
test('D4-UNIT-11 fixed identity rejects fake PLN revision or an untrusted ANM', async () => {
    const f = attestedFixedGraph();
    f.execution.revisions.push({ revision: '1', hash: 'forged', plan: [] });
    await assert.rejects(f.source.verifyFixedReadIdentity(f.scope),
        /D4_TRUSTED_PLN_PLAN_UNAVAILABLE/);
    const g = attestedFixedGraph();
    g.run.sessionDAnomalies['0:act-2'].anomaly.status = 'HOLD';
    await assert.rejects(g.source.verifyFixedReadIdentity(g.scope),
        /D4_FIXED_READ_ANOMALY_UNVERIFIED/);
});
test('D4-UNIT-12 recovered HELD lease needs fresh same-cycle ACT OBS and ANM', async () => {
    const stale = attestedFixedGraph();
    stale.run.status = 'HELD_POLICY';
    await assert.rejects(stale.source.verifyFixedReadIdentity(stale.scope),
        /D4_FIXED_IDENTITY_UNVERIFIED/);
    const f = attestedFixedGraph();
    f.run.status = 'HELD_POLICY';
    f.run.actCycle = 1;
    for (const stepId of ['act-1', 'act-2']) {
        f.run.sessionDObservations['1:' + stepId] =
            f.run.sessionDObservations['0:' + stepId];
        f.run.sessionDAnomalies['1:' + stepId] =
            f.run.sessionDAnomalies['0:' + stepId];
        delete f.run.sessionDObservations['0:' + stepId];
        delete f.run.sessionDAnomalies['0:' + stepId];
    }
    for (const event of f.run.trace) {
        if (event.node === 'act_executor') event.actCycle = 1;
    }
    const proof = await f.source.verifyFixedReadIdentity(f.scope);
    assert.equal(proof.status, 'REP_NOT_APPLICABLE');
    assert.equal(proof.executionId, f.execution.id);
    const wrongCycle = attestedFixedGraph();
    wrongCycle.run.status = 'HELD_POLICY';
    wrongCycle.run.actCycle = 1;
    await assert.rejects(wrongCycle.source.verifyFixedReadIdentity(wrongCycle.scope),
        /D4_FIXED_READ_ANOMALY_UNVERIFIED/);
});
