'use strict';
// Safety contract: importing auth/Agent audit adapters can never by itself
// mutate an ambient DATABASE_URL. No live or synthetic DB writes in this test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const { recordBackendDenial } = require('../../api/src/modules/auth/security-denial-audit.ts');
const { recordAgentInternalDenial } = require('../src/services/security/agent-denial-audit.ts');

const req = Object.freeze({
    method: 'GET', baseUrl: '/api/agent',
    // Untrusted request fields must never be accepted as audit context.
    headers: Object.freeze({ authorization: 'Bearer SEC_G2_FAKE_MARKER' }),
    originalUrl: '/api/agent/logs?token=SEC_G2_FAKE_MARKER'
});

test('SEC-11 audit is default-off and never contacts ambient PostgreSQL', async () => {
    const before = process.env.SECURITY_DENIAL_AUDIT_ENABLED;
    delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
    try {
        const result = await recordBackendDenial(req, 'JWT_MISSING_OR_MALFORMED');
        const internal = await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', 'GET');
        assert.equal(result.persisted, false);
        assert.equal(internal.persisted, false);
        assert.match(result.correlationId, /^[0-9a-f-]{36}$/);
        assert.match(internal.correlationId, /^[0-9a-f-]{36}$/);
    } finally {
        if (before === undefined) delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
        else process.env.SECURITY_DENIAL_AUDIT_ENABLED = before;
    }
});

test('SEC-11 truthy-looking flags never enable a write', async () => {
    const before = process.env.SECURITY_DENIAL_AUDIT_ENABLED;
    try {
        for (const value of ['yes', 'true', '1', 'NO', 'Yes']) {
            process.env.SECURITY_DENIAL_AUDIT_ENABLED = value;
            const a = await recordBackendDenial(req, 'JWT_INVALID');
            const b = await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', 'POST');
            assert.equal(a.persisted, false, value);
            assert.equal(b.persisted, false, value);
        }
    } finally {
        if (before === undefined) delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
        else process.env.SECURITY_DENIAL_AUDIT_ENABLED = before;
    }
});
