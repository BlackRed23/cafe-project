'use strict';
// G2: isolated hardening/unit and HTTP error redaction regression; NO database writes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const express = require('express');
require('ts-node').register({ project: 'apps/agent/tsconfig.json', transpileOnly: true });
const {
    sanitizePublicAgentLog, publicAgentLogContext
} = require('../src/services/security/agent-log-redaction.ts');
const { errorHandler } = require('../../api/src/common/error-handler.ts');

const secret = 'SEC_G2_SYNTHETIC_PRIVATE_VALUE_NOT_REAL';
const fauxJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0LXVzZXIifQ.SYNTHETIC_ONLY_DO_NOT_USE';
function fixture(overrides = {}) {
    return {
        id: randomUUID(), action: 'SCAN_INVENTORY', status: 'SUCCESS',
        result: 'STOCK_OK', reason: 'STOCK_OK',
        message: 'Đã quét nguyên liệu.',
        triggerType: 'MANUAL', scanSessionId: randomUUID(),
        ingredientId: 'milk-01', ingredientName: 'Milk',
        productId: 'latte-01', baseUnit: 'ml',
        input: { ingredientId: 'milk-01', nested: { bearer: fauxJwt, secret } },
        output: { ingredientId: 'milk-01', availableStock: 3, available: 3,
            secret, metadata: { internalToken: secret } },
        reasoning: 'Raw AI prompt: ' + secret,
        errorMessage: 'Stack trace\n  at private (' + secret + ':1:1)',
        error_message: secret,
        createdBy: { id: 'staff-01', name: 'Staff', email: 'private@example.invalid' },
        createdAt: new Date('2026-11-20T10:00:00.000Z'),
        ...overrides
    };
}
test('SEC-10 G2 allowlist excludes nested JWT/internal-secret fields and raw evidence', () => {
    const x = sanitizePublicAgentLog(fixture());
    const serialized = JSON.stringify(x);
    for (const value of [secret, fauxJwt, 'private@example.invalid',
        'Raw AI prompt', 'Stack trace', 'internalToken', 'metadata']) {
        assert.equal(serialized.includes(value), false, value);
    }
    assert.equal(x.input.ingredientId, 'milk-01');
    assert.equal(x.output.availableStock, 3);
    assert.equal(x.output.ingredientId, 'milk-01');
    assert.equal(Object.hasOwn(x.output, 'secret'), false);
});
test('SEC-10 G2 public projection preserves permitted status, actor name and IDs', () => {
    const raw = fixture();
    const x = sanitizePublicAgentLog(raw);
    assert.equal(x.id, raw.id);
    assert.equal(x.scanSessionId, raw.scanSessionId);
    assert.equal(x.action, 'SCAN_INVENTORY');
    assert.equal(x.status, 'SUCCESS');
    assert.equal(x.reason, 'STOCK_OK');
    assert.equal(x.ingredientName, 'Milk');
    assert.equal(x.createdBy.name, 'Staff');
    assert.equal(x.createdBy.id, 'staff-01');
    assert.equal(x.createdBy.email, undefined);
    assert.equal(x.createdAt, '2026-11-20T10:00:00.000Z');
});
test('SEC-10 G2 suspicious free-text and bearer values fail closed', () => {
    const x = sanitizePublicAgentLog(fixture({
        message: 'Authorization Bearer ' + fauxJwt,
        ingredientName: secret,
        productName: 'at parser (private/module.ts:4:11)',
        reason: 'SEC_G2_PRIVATE_VALUE',
        sourceId: secret,
        referenceId: 'internal_token_' + secret
    }));
    assert.equal(x.message, 'Nhật ký Agent đã được ghi nhận.');
    assert.equal(x.ingredientName, null);
    assert.equal(x.productName, null);
    assert.equal(x.reason, null);
    assert.equal(x.sourceId, null);
    assert.equal(x.referenceId, null);
    assert.equal(JSON.stringify(x).includes(secret), false);
});
test('SEC-10 G2 unknown fields are not copied, even with valid-looking values', () => {
    const x = sanitizePublicAgentLog(fixture({
        apiSecret: 'shortvalue', authentication: { role: 'ADMIN' },
        verified: true, debug: { stack: 'trace' },
        requestHeaders: { authorization: 'not-needed' }
    }));
    for (const key of ['apiSecret', 'authentication', 'verified', 'debug', 'requestHeaders'])
        assert.equal(Object.hasOwn(x, key), false);
});
test('SEC-10 G2 unknown nested keys and prototype spoofing do not survive', () => {
    const payload = JSON.parse('{"ingredientId":"milk-01","__proto__":{"isAdmin":true},"nested":{"token":"fake"}}');
    const context = publicAgentLogContext(payload);
    assert.deepEqual(context, { ingredientId: 'milk-01' });
    assert.equal(({}).isAdmin, undefined);
});
test('SEC-10 G2 only finite numbers and enums survive from untrusted output', () => {
    const context = publicAgentLogContext({
        ingredientId: 'milk-01', baseUnit: 'ml', availableStock: Infinity,
        recommendedQuantity: -1, reason: 'STOCK_OK',
        confidence: 'VERIFIED', credential: secret
    });
    assert.deepEqual(context, { ingredientId: 'milk-01', baseUnit: 'ml',
        recommendedQuantity: -1, reason: 'STOCK_OK' });
    assert.equal(JSON.stringify(context).includes('VERIFIED'), false);
});
test('SEC-10 G2 malformed dates, arbitrary objects and arrays fail closed', () => {
    const x = sanitizePublicAgentLog(fixture({
        createdAt: 'not-a-date',
        input: [{ secret }],
        output: null, createdBy: { name: secret, id: secret }
    }));
    assert.equal(x.createdAt, null);
    assert.equal(x.input, null);
    assert.equal(x.output, null);
    assert.deepEqual(x.createdBy, { id: null, name: null });
});
test('SEC-10 G2 public idempotence: rerender never restores a hidden field', () => {
    const a = sanitizePublicAgentLog(fixture());
    const b = sanitizePublicAgentLog(a);
    assert.deepEqual(b, a);
});
test('SEC-11 G2 audit correlation IDs in UUID form remain readable, not a token', () => {
    const correlationId = randomUUID();
    const x = sanitizePublicAgentLog(fixture({ referenceId: correlationId,
        input: { reasonCode: 'JWT_INVALID', correlationId,
            operation: 'GET', timestamp: '2026-11-20T10:00:00.000Z',
            token: secret } }));
    assert.equal(x.referenceId, correlationId);
    assert.equal(x.input.correlationId, correlationId);
    assert.equal(x.input.reasonCode, 'JWT_INVALID');
    assert.equal(x.input.operation, 'GET');
    assert.equal(JSON.stringify(x).includes(secret), false);
});
test('SEC-10 G2 real error handler hides synthetic stack in development HTTP response/log', async () => {
    const marker = 'SEC_G2_SYNTHETIC_STACK_SECRET';
    const app = express();
    app.get('/g2-error', (_req, _res, next) => {
        const error = new Error(marker);
        error.stack = 'Error: ' + marker + '\n at internal (' + marker + ':3:4)';
        next(error);
    });
    app.use(errorHandler);
    const server = http.createServer(app);
    const originalEnv = process.env.NODE_ENV;
    const originalConsole = console.error;
    const output = [];
    process.env.NODE_ENV = 'development';
    console.error = (...args) => output.push(JSON.stringify(args));
    try {
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/g2-error');
        const payload = await res.json();
        assert.equal(res.status, 500);
        assert.equal(JSON.stringify(payload).includes(marker), false);
        assert.equal(output.some(s => s.includes(marker)), false);
    } finally {
        console.error = originalConsole;
        if (originalEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnv;
        await new Promise(resolve => server.close(resolve));
    }
});

{
    const { recordBackendDenial } = require('../../api/src/modules/auth/security-denial-audit.ts');
    const { recordAgentInternalDenial } = require('../src/services/security/agent-denial-audit.ts');
    const auditReq = Object.freeze({
        method: 'GET', baseUrl: '/api/agent',
        headers: Object.freeze({ authorization: 'Bearer SEC_G2_FAKE_MARKER' }),
        originalUrl: '/api/agent/logs?token=SEC_G2_FAKE_MARKER'
    });

    test('SEC-11 audit is default-off and never contacts ambient PostgreSQL', async () => {
        const before = process.env.SECURITY_DENIAL_AUDIT_ENABLED;
        delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
        try {
            const result = await recordBackendDenial(auditReq, 'JWT_MISSING_OR_MALFORMED');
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
                const a = await recordBackendDenial(auditReq, 'JWT_INVALID');
                const b = await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', 'POST');
                assert.equal(a.persisted, false, value);
                assert.equal(b.persisted, false, value);
            }
        } finally {
            if (before === undefined) delete process.env.SECURITY_DENIAL_AUDIT_ENABLED;
            else process.env.SECURITY_DENIAL_AUDIT_ENABLED = before;
        }
    });
}
