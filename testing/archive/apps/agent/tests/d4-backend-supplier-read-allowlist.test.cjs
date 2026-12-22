'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { fetchBackendRiskJson } = require('../src/integrations/backend/demand-risk.ts');

test('service-token supplier eligibility path is explicitly allowlisted as READ, never a purchase endpoint', async () => {
    const saved = global.fetch;
    const calls = [];
    global.fetch = async (url, init) => {
        calls.push({ path: new URL(url).pathname, method: init.method ?? 'GET' });
        return new Response(JSON.stringify({ success: true, data: { availabilityStatus: 'UNKNOWN' } }), {
            status: 200, headers: { 'content-type': 'application/json' }
        });
    };
    try {
        const allowed = new URL('http://127.0.0.1:42424/api/agent/internal/ingredients/ingredient123/supplier-eligibility?actorId=admin123');
        const answer = await fetchBackendRiskJson(allowed, 'test-only-secret');
        assert.equal(answer.data.availabilityStatus, 'UNKNOWN');
        assert.deepEqual(calls, [{ path: allowed.pathname, method: 'GET' }]);
        for (const path of [
            '/api/agent/internal/purchase-proposals/abc/execute',
            '/api/agent/internal/ingredients/ingredient123/supplier-eligibility/execute',
            '/api/agent/internal/ingredients/ingredient123/approve',
            '/api/agent/internal/demand-risk/ingredient123/extra'
        ]) {
            await assert.rejects(fetchBackendRiskJson(new URL('http://127.0.0.1:42424' + path), 'test-only-secret'),
                /BACKEND_RISK_UNVERIFIED/);
        }
        assert.equal(calls.length, 1, 'Forbidden path must never reach fetch');
    } finally { global.fetch = saved; }
});
