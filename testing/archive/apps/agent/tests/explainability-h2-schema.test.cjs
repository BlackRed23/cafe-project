'use strict';
// Pure EXP_V1 + H2 adapter structure tests. NO Graph / Backend / DB I/O.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
Module._extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(
    fs.readFileSync(f, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
            esModuleInterop: true }
    }).outputText, f);
after(() => { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; });
const {
    explanationRequestSchema, explanationScopeSchema, expInventorySchema,
    explanationResultSchema, explanationSnapshotSchema
} = require('../src/workflows/evaluation/explainability.schema.ts');
const {
    expEvidencePrincipalSchema, expEvidenceRunSchema,
    expEvidenceLedgerEntrySchema, expEvidenceDecisionSchema,
    digestExplanationProjection
} = require('../src/workflows/evaluation/explainability-evidence-adapter.ts');
const request = () => ({
    contractVersion: 'EXP_V1', runId: 'schema-run',
    graphId: 'schema-graph', actorId: 'admin',
    decisionId: 'schema-decision', topic: 'EXP-01', locale: 'vi'
});
const inventory = () => ({
    ingredientId: 'ingredient', sourceId: 'backend', sourceVersion: 'v12',
    rowVersion: 12, movementCursor: '123', readAt: '2026-11-20T12:19:00.000Z',
    evidenceRef: 'evidence-1', unit: 'g', physical: '200',
    eligible: '200', reserved: '50', available: '150'
});
test('H2 schema: request is versioned and rejects injected token', () => {
    assert.equal(explanationRequestSchema.safeParse(request()).success, true);
    assert.equal(explanationRequestSchema.safeParse({ ...request(), jwt: 'private' }).success, false);
    assert.equal(explanationRequestSchema.safeParse({ ...request(), topic: 'EXP-11' }).success, false);
    assert.equal(explanationRequestSchema.safeParse({ ...request(), actorId: '../other' }).success, false);
});
test('H2 schema: scope cannot carry raw session credentials', () => {
    const scope = { runId: 'schema-run', graphId: 'schema-graph',
        actorId: 'admin', role: 'ADMIN', canReadDecision: true,
        now: '2026-11-20T12:20:00.000Z', maxAgeMs: 300000 };
    assert.ok(explanationScopeSchema.safeParse(scope).success);
    assert.equal(explanationScopeSchema.safeParse({ ...scope, authorization: 'Bearer jwt' }).success, false);
    assert.equal(explanationScopeSchema.safeParse({ ...scope, maxAgeMs: -1 }).success, false);
});
test('H2 schema: inventory refuses float, unknown unit and untrusted reason', () => {
    assert.ok(expInventorySchema.safeParse(inventory()).success);
    assert.equal(expInventorySchema.safeParse({ ...inventory(), available: 150.0 }).success, false);
    assert.equal(expInventorySchema.safeParse({ ...inventory(), unit: 'liters' }).success, false);
    assert.equal(expInventorySchema.safeParse({ ...inventory(), prompt: 'private' }).success, false);
});
test('H2 schema: principal and run only admit known identities and roles', () => {
    assert.ok(expEvidencePrincipalSchema.safeParse({
        actorId: 'admin', role: 'ADMIN', active: true
    }).success);
    assert.equal(expEvidencePrincipalSchema.safeParse({
        actorId: 'admin', role: 'ROOT', active: true
    }).success, false);
    assert.ok(expEvidenceRunSchema.safeParse({
        runId: 'schema-run', graphId: 'schema-graph',
        ownerActorId: 'admin', state: 'RUNNING'
    }).success);
    assert.equal(expEvidenceRunSchema.safeParse({
        runId: 'schema-run', graphId: 'schema-graph',
        ownerActorId: 'admin', state: 'APPROVED'
    }).success, false);
});
test('H2 schema: ledger requires valid digest, audit and checkpoint', () => {
    const e = {
        eventId: 'event-1', runId: 'schema-run', graphId: 'schema-graph',
        actorId: 'admin', decisionId: 'schema-decision',
        phase: 'PER', occurredAt: '2026-11-20T12:19:00.000Z',
        state: 'EXECUTED', payloadDigest: digestExplanationProjection(inventory()),
        auditRef: 'audit-1', checkpointRef: 'checkpoint-1',
        sourceId: 'backend', sourceVersion: 'v12'
    };
    assert.ok(expEvidenceLedgerEntrySchema.safeParse(e).success);
    assert.equal(expEvidenceLedgerEntrySchema.safeParse({ ...e, payloadDigest: 'claimed' }).success, false);
    assert.equal(expEvidenceLedgerEntrySchema.safeParse({ ...e, phase: 'WRITE' }).success, false);
    assert.equal(expEvidenceLedgerEntrySchema.safeParse({ ...e, jwt: 'secret' }).success, false);
});
test('H2 schema: stored decision rejects fabricated provenance, event list or prompt', () => {
    const decision = { ...request() };
    delete decision.topic;
    delete decision.locale;
    const baseline = { ...decision, inventoryAtDecision: inventory() };
    assert.ok(expEvidenceDecisionSchema.safeParse(baseline).success);
    assert.equal(expEvidenceDecisionSchema.safeParse({
        ...baseline, provenance: 'SOURCE_ATTESTED'
    }).success, false);
    assert.equal(expEvidenceDecisionSchema.safeParse({ ...baseline, evidence: [] }).success, false);
    assert.equal(expEvidenceDecisionSchema.safeParse({ ...baseline, rawPrompt: 'private' }).success, false);
});
test('H2 schema: source and result schemas never accept unbounded private fields', () => {
    const snapshot = {
        ...request(), provenance: 'TEST_FIXTURE', evidence: []
    };
    delete snapshot.topic;
    delete snapshot.locale;
    assert.ok(explanationSnapshotSchema.safeParse(snapshot).success);
    assert.equal(explanationSnapshotSchema.safeParse({
        ...snapshot, hiddenReasoning: 'private'
    }).success, false);
    assert.equal(explanationResultSchema.safeParse({ ...snapshot, status: 'EXPLAINED' }).success, false);
});
