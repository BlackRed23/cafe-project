'use strict';
// Controlled test-owned HTTP server; verifies retry/fail-closed behavior,
// NOT live Backend database authorization or production uptime.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');
const previous = Module._extensions['.ts'];
const httpEvidence = [];
if (process.env.PERCEPTION_HTTP_FILE) process.on('exit', () => fs.writeFileSync(
    process.env.PERCEPTION_HTTP_FILE,
    JSON.stringify({ source: 'TEST_OWNED_LOOPBACK_HTTP_NOT_AUTHENTICATED_BACKEND',
        collectedAt: new Date().toISOString(), requests: httpEvidence }, null, 2)));
Module._extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
let fetchBackendRiskJson, backendRiskEvidenceSchema;
try {
    ({ fetchBackendRiskJson, backendRiskEvidenceSchema } =
        require('../src/integrations/backend/demand-risk.ts'));
} finally { if (previous) Module._extensions['.ts'] = previous; else delete Module._extensions['.ts']; }

async function withServer(responder, check) {
    const server = http.createServer((req, res) => {
        const original = res.writeHead;
        res.writeHead = function (status, ...rest) {
            httpEvidence.push({ method: req.method, path: req.url, status,
                at: new Date().toISOString(), token: 'REDACTED' });
            return original.call(this, status, ...rest);
        };
        responder(req, res);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
        const url = new URL('http://127.0.0.1:' + server.address().port +
            '/api/agent/internal/demand-risk/milk?actorId=admin');
        await check(url);
    } finally { await new Promise(resolve => server.close(resolve)); }
}
const json = (response, status, payload) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
};

test('PER-08: controlled HTTP 503 recovers on one bounded safe GET retry', async () => {
    let calls = 0;
    await withServer((req, res) => {
        calls++;
        assert.equal(req.headers['x-agent-internal-token'], 'test-only-token');
        json(res, calls === 1 ? 503 : 200, { success: calls !== 1, data: { available: '3' } });
    }, async url => {
        assert.deepEqual(await fetchBackendRiskJson(url, 'test-only-token'),
            { success: true, data: { available: '3' } });
    });
    assert.equal(calls, 2);
});

test('PER-08: persistent 503 terminates after 2 attempts, never fabricates inventory', async () => {
    let calls = 0;
    await withServer((_req, res) => { calls++; json(res, 503, { success: false }); },
        async url => assert.rejects(fetchBackendRiskJson(url, 'test-only-token'),
            /BACKEND_RISK_UNVERIFIED/));
    assert.equal(calls, 2);
});

test('PER-08: authentication rejection and malformed body never retried', async () => {
    for (const variant of ['unauthorized', 'invalid-json']) {
        let calls = 0;
        await withServer((_req, res) => {
            calls++;
            if (variant === 'unauthorized') json(res, 401, { message: 'Unauthorized' });
            else { res.writeHead(200, { 'content-type': 'application/json' }); res.end('not-json'); }
        }, async url => assert.rejects(fetchBackendRiskJson(url, 'test-only-token'),
            /BACKEND_RISK_UNVERIFIED/));
        assert.equal(calls, 1, variant);
    }
});

test('PER-08: direct HTTP helper rejects non-internal target (SSRF boundary)', async () => {
    await assert.rejects(fetchBackendRiskJson(new URL('https://evil.example/api/agent/internal/demand-risk/milk'),
        'test-only-token'), /BACKEND_RISK_UNVERIFIED/);
});

test('PER-02/05/06: malformed or missing Backend evidence rejected by strict parser', () => {
    assert.equal(backendRiskEvidenceSchema.safeParse({ codes: [], observations: [{}] }).success, false);
    assert.equal(backendRiskEvidenceSchema.safeParse({ codes: ['INBOUND_NOT_PHYSICAL'],
        observations: [{ ingredientId: 'milk', movementCursor: 'not-a-cursor' }] }).success, false);
});
