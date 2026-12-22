'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const before = Module._extensions['.ts'];
Module._extensions['.ts'] = (mod, file) =>
    mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText, file);
let perceptionHoldReason;
try { ({ perceptionHoldReason } = require('../src/workflows/perception/perception-hold-reason.ts')); }
finally {
    if (before) Module._extensions['.ts'] = before;
    else delete Module._extensions['.ts'];
}
const event = (node, status, code) => ({
    node, edge: 'audit', status, code, at: '2026-11-19T00:00:00.000Z'
});

test('PER-05: benign sparse history does not mask inbound business HOLD', () => {
    const trace = [
        event('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY', 'SPARSE_HISTORY_FALLBACK'),
        event('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY', 'INBOUND_NOT_PHYSICAL'),
        event('backend_demand_risk', 'POLICY_HOLD', 'BACKEND_RISK_UNVERIFIED')
    ];
    assert.equal(perceptionHoldReason(trace), 'INBOUND_NOT_PHYSICAL');
});

test('PER-06: pending count is causally identified over unrelated trend warning', () => {
    assert.equal(perceptionHoldReason([
        event('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY', 'DEMAND_LOW_CONFIDENCE'),
        event('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY', 'STOCKTAKE_UNCERTAIN'),
        event('backend_demand_risk', 'POLICY_HOLD', 'BACKEND_RISK_UNVERIFIED')
    ]), 'STOCKTAKE_UNCERTAIN');
});

test('PER-08/09: actual error nodes outrank previously observed risk codes', () => {
    for (const [status, code] of [
        ['BACKEND_READ_FAILED', 'BACKEND_RISK_UNVERIFIED'],
        ['PERCEPTION_REJECTED', 'STALE_CONTEXT'],
        ['ANALYSIS_REJECTED', 'INBOUND_UNVERIFIED'],
        ['STALE_REGISTERED_READ', 'STALE_CONTEXT']
    ]) {
        assert.equal(perceptionHoldReason([
            event('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY', 'SPARSE_HISTORY_FALLBACK'),
            event('data_collector', status, code)
        ]), code);
    }
});

test('No fabricated reason when no verified code is available', () => {
    assert.equal(perceptionHoldReason([event('audit', 'CHECKPOINTED')]), 'UNVERIFIED_GRAPH_READ');
});
