const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { IncomingMessage, ServerResponse } = require('node:http');
const { PassThrough } = require('node:stream');
const Module = require('node:module');
const { test, mock } = require('node:test');

require('ts-node').register({ project: require.resolve('../tsconfig.json'), transpileOnly: true });
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const express = require('express');
const secret = 'test-only-signing-key';
const audience = 'test-client.apps.googleusercontent.com';
const roles = { CUSTOMER: 'CUSTOMER', STAFF: 'STAFF', ADMIN: 'ADMIN' };
const rows = new Map();
const user = {
    findUnique: async ({ where }) => [...rows.values()].find(row =>
        Object.entries(where).every(([key, value]) => row[key] === value)) ?? null,
    create: async ({ data }) => {
        const row = { id: 'new-account', isActive: true, ...data };
        rows.set(row.id, row);
        return row;
    },
    update: async ({ where, data }) => Object.assign(rows.get(where.id), data),
    findFirst: async ({ where }) => [...rows.values()].find(row => matchesReset(row, where)) ?? null,
    updateMany: async ({ where, data }) => {
        assert.equal(typeof where.id, 'string');
        const row = rows.get(where.id);
        if (!row || !matchesReset(row, where)) return { count: 0 };
        assert.equal(data.resetToken, null);
        assert.equal(data.resetTokenExpiresAt, null);
        Object.assign(row, data);
        return { count: 1 };
    }
};

function matchesReset(row, where) {
    assert.equal(typeof where.resetToken, 'string');
    assert.equal(where.isActive, true);
    assert.ok(where.resetTokenExpiresAt.gt instanceof Date);
    return row.isActive && row.resetToken === where.resetToken &&
        row.resetTokenExpiresAt > where.resetTokenExpiresAt.gt;
}

const originalLoad = Module._load;
const load = mock.method(Module, '_load', function (name, parent, isMain) {
    if (name === '@cafe-project/database') return { prisma: { user }, UserRole: roles };
    if (name === '../../common/env') return { env: { jwtSecret: secret, jwtExpiresIn: '1h' } };
    return originalLoad.call(this, name, parent, isMain);
});
const { loginWithGoogle, resetPassword, verifyAuthToken } = require('../src/modules/auth/auth.service');
const { throttleAuth } = require('../src/modules/auth/auth.throttle');
const { googleAuthSchema } = require('../src/modules/auth/auth.validation');
const app = express();
app.use(express.json());
app.use('/auth', require('../src/modules/auth/auth.routes').default);
app.use(require('../src/common/error-handler').errorHandler);
load.mock.restore();

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const base = { sub: 'subject-one', email: 'customer@gmail.com', email_verified: true };
function idToken(claims = {}, options = {}) {
    return jwt.sign({ ...base, ...claims }, privateKey, {
        algorithm: 'RS256', keyid: 'test-key', audience, issuer: 'https://accounts.google.com',
        expiresIn: '1h', ...options
    });
}

test('Google ID token requires trusted signature, audience, issuer, expiry, verified email and subject', async t => {
    const previous = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = audience;
    t.after(() => {
        if (previous === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = previous;
    });
    let accessSubject = base.sub;
    let accessAudience = audience;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url.endsWith('/certs')) return Response.json({ 'test-key': publicKey.export({ type: 'spki', format: 'pem' }) });
        assert.equal(options.headers.Authorization, 'Bearer fake-access-token');
        if (url.endsWith('/tokeninfo')) {
            assert.equal(options.method, 'POST');
            return Response.json({
                aud: accessAudience, azp: audience, sub: base.sub,
                exp: String(Math.floor(Date.now() / 1000) + 3600)
            });
        }
        assert.ok(url.endsWith('/userinfo'));
        return Response.json({ ...base, sub: accessSubject });
    });

    assert.equal(googleAuthSchema.safeParse({ id_token: 'id', access_token: 'access' }).success, false);
    const valid = idToken();
    const parts = valid.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    for (const token of [
        parts.join('.'),
        idToken({}, { audience: 'wrong-client' }),
        idToken({}, { issuer: 'https://example.invalid' }),
        idToken({}, { expiresIn: -1 }),
        idToken({ email_verified: false }),
        idToken({ azp: 'wrong-client' }),
        idToken({ sub: '' }),
        jwt.sign(base, secret, { keyid: 'test-key' })
    ]) {
        await assert.rejects(loginWithGoogle({ id_token: token }), { statusCode: 401 });
    }

    const local = { id: 'local', email: base.email, provider: 'local', isActive: true, role: 'CUSTOMER' };
    rows.set(local.id, local);
    await assert.rejects(loginWithGoogle({ id_token: idToken() }), { statusCode: 403 });
    assert.equal(local.googleId, undefined);
    local.googleId = base.sub;
    await assert.rejects(loginWithGoogle({ id_token: idToken() }), { statusCode: 403 });
    rows.clear();
    await assert.rejects(loginWithGoogle({ id_token: idToken({ email: 'external@example.net' }) }), { statusCode: 403 });
    const signedIn = await loginWithGoogle({ id_token: valid });
    assert.equal(verifyAuthToken(signedIn.accessToken).role, 'CUSTOMER');
    const returning = await loginWithGoogle({ id_token: idToken({ email: 'renamed@gmail.com' }) });
    assert.equal(returning.user.id, signedIn.user.id);
    assert.equal(returning.user.email, base.email);
    await assert.rejects(loginWithGoogle({ id_token: idToken({ sub: 'different-subject' }) }), { statusCode: 403 });

    accessAudience = 'wrong-client';
    await assert.rejects(loginWithGoogle({ access_token: 'fake-access-token' }), { statusCode: 401 });
    accessAudience = audience;
    accessSubject = 'wrong-subject';
    await assert.rejects(loginWithGoogle({ access_token: 'fake-access-token' }), { statusCode: 401 });
    accessSubject = base.sub;
    assert.equal((await loginWithGoogle({ access_token: 'fake-access-token' })).user.id, signedIn.user.id);

    // The verified Google subject remains the identity when an authorized
    // administrator has changed the persisted role. OAuth cannot choose it.
    const linked = rows.get(signedIn.user.id);
    for (const role of ['CUSTOMER', 'STAFF', 'ADMIN']) {
        linked.role = role;
        const fromIdToken = await loginWithGoogle({ id_token: idToken({ role: 'ADMIN' }) });
        const fromAccessToken = await loginWithGoogle({ access_token: 'fake-access-token' });
        for (const result of [fromIdToken, fromAccessToken]) {
            assert.equal(result.user.id, signedIn.user.id);
            assert.equal(result.user.role, role);
            assert.equal(verifyAuthToken(result.accessToken).role, role);
        }
        await assert.rejects(loginWithGoogle({ id_token: idToken({ sub: 'different-subject' }) }), { statusCode: 403 });
        linked.isActive = false;
        await assert.rejects(loginWithGoogle({ id_token: idToken() }), { statusCode: 403 });
        linked.isActive = true;
    }
    linked.role = 'OWNER';
    await assert.rejects(loginWithGoogle({ id_token: idToken() }), { statusCode: 403 });
    linked.role = 'ADMIN';
    linked.provider = 'local';
    await assert.rejects(loginWithGoogle({ id_token: idToken() }), { statusCode: 403 });
    linked.provider = 'google';
    linked.role = 'CUSTOMER';
});

test('application JWT enforces algorithm, expiry and typed claims', () => {
    const payload = { id: 'customer', email: 'customer@example.net', role: 'CUSTOMER' };
    assert.deepEqual(verifyAuthToken(jwt.sign(payload, secret, { expiresIn: '1h' })), payload);
    for (const token of [
        jwt.sign(payload, secret, { algorithm: 'HS384', expiresIn: '1h' }),
        jwt.sign(payload, secret),
        jwt.sign(payload, secret, { expiresIn: -1 }),
        jwt.sign(payload, secret, { expiresIn: '1h', noTimestamp: true }),
        jwt.sign({ ...payload, role: 'OWNER' }, secret, { expiresIn: '1h' }),
        jwt.sign({ ...payload, id: { id: 'customer' } }, secret, { expiresIn: '1h' })
    ]) {
        assert.throws(() => verifyAuthToken(token), { statusCode: 401 });
    }
});

test('parallel password resets yield a single password update and reject replay and expiry', async () => {
    const row = { id: 'reset-user', isActive: true, resetToken: 'synthetic-reset-token',
        resetTokenExpiresAt: new Date(Date.now() + 60_000) };
    rows.set(row.id, row);
    const token = row.resetToken;
    const passwords = ['Correct1!', 'Correct2!'];
    const results = await Promise.allSettled(passwords.map(newPassword => resetPassword({ token, newPassword })));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const winner = results.findIndex(result => result.status === 'fulfilled');
    assert.equal(results[1 - winner].reason.statusCode, 400);
    assert.ok(await bcrypt.compare(passwords[winner], row.password));
    await assert.rejects(resetPassword({ token, newPassword: passwords[0] }), { statusCode: 400 });
    row.resetToken = token;
    row.resetTokenExpiresAt = new Date(Date.now() - 1);
    await assert.rejects(resetPassword({ token, newPassword: passwords[0] }), { statusCode: 400 });
});

function request(route, forwardedFor) {
    const socket = new PassThrough();
    Object.defineProperty(socket, 'remoteAddress', { value: '192.0.2.1' });
    const req = new IncomingMessage(socket);
    req.method = 'POST';
    req.url = '/auth/' + route;
    req.headers = { 'x-forwarded-for': forwardedFor };
    req.push(null);
    const res = new ServerResponse(req);
    return new Promise(resolve => {
        res.end = () => resolve({ status: res.statusCode, retry: res.getHeader('Retry-After') });
        app(req, res);
    });
}

test('all five routes throttle before validation and ignore untrusted forwarding headers', async () => {
    for (const [route, limit] of Object.entries({
        register: 10, login: 20, google: 20, 'forgot-password': 5, 'reset-password': 10
    })) {
        for (let n = 0; n < limit; n++) assert.equal((await request(route, '198.51.100.1')).status, 400);
        const blocked = await request(route, '198.51.100.2');
        assert.equal(blocked.status, 429);
        assert.ok(Number(blocked.retry) > 0);
    }
});

test('throttle bounds client storage, groups IPv6 prefixes and recovers when the window expires', t => {
    let now = 100;
    t.mock.method(Date, 'now', () => now);
    const middleware = throttleAuth(1, 1000, 2);
    function hit(ip) {
        let result;
        middleware({ ip }, { setHeader() {} }, error => { result = error?.statusCode ?? 200; });
        return result;
    }
    assert.equal(hit('2001:db8:1:2::10'), 200);
    assert.equal(hit('2001:db8:1:2::11'), 429);
    assert.equal(hit('::ffff:192.0.2.3'), 200);
    assert.equal(hit('192.0.2.3'), 429);
    assert.equal(hit('192.0.2.4'), 429);
    now += 1000;
    assert.equal(hit('192.0.2.4'), 200);
});
