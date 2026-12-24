const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');

require('ts-node').register({
    transpileOnly: true,
    compilerOptions: {
        module: 'commonjs',
        target: 'es2020'
    }
});

const { upsertSetting } = require(path.resolve(__dirname, '../src/modules/system-setting/system-setting.service.ts'));
const { systemSettingRepository } = require(path.resolve(__dirname, '../src/modules/system-setting/system-setting.repository.ts'));
const { emailAccountRepository } = require(path.resolve(__dirname, '../src/modules/email-account/email-account.repository.ts'));

const withEnv = async (overrides, fn) => {
    const previous = {};
    for (const [key, value] of Object.entries(overrides)) {
        previous[key] = process.env[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    try {
        return await fn();
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
};

const withStubs = async (stubs, fn) => {
    const originals = {
        withEmailActivationLock: systemSettingRepository.withEmailActivationLock,
        upsert: systemSettingRepository.upsert,
        findActive: emailAccountRepository.findActive
    };
    if (stubs.withEmailActivationLock) systemSettingRepository.withEmailActivationLock = stubs.withEmailActivationLock;
    if (stubs.upsert) systemSettingRepository.upsert = stubs.upsert;
    if (stubs.findActive) emailAccountRepository.findActive = stubs.findActive;
    try {
        return await fn();
    } finally {
        systemSettingRepository.withEmailActivationLock = originals.withEmailActivationLock;
        systemSettingRepository.upsert = originals.upsert;
        emailAccountRepository.findActive = originals.findActive;
    }
};

const VALID_SMTP_ENV = {
    SMTP_HOST: 'smtp.gmail.com',
    SMTP_PORT: '587',
    SMTP_USER: 'store@cafereal.vn',
    SMTP_PASS: 'app-secret-pass',
    SMTP_FROM: 'store@cafereal.vn',
    SMTP_ALLOWED_FROM: undefined
};

test('AC01 & AC04: updates store.email inside advisory lock with same tx and normalizes email', async () => {
    const events = [];
    const fakeTx = { id: 'tx-ac01' };
    const now = new Date('2026-12-23T12:00:00Z');

    await withEnv(VALID_SMTP_ENV, () =>
        withStubs(
            {
                withEmailActivationLock: async (work) => {
                    events.push('lock:acquire');
                    const res = await work(fakeTx, true);
                    events.push('lock:release');
                    return res;
                },
                findActive: async (tx) => {
                    events.push(['findActive', tx]);
                    return null;
                },
                upsert: async (key, value, client) => {
                    events.push(['upsert', key, value, client]);
                    return { key, value, updatedAt: now };
                }
            },
            async () => {
                const result = await upsertSetting('store.email', '  STORE@CafeReal.VN  ');
                assert.deepEqual(result, {
                    key: 'store.email',
                    value: 'store@cafereal.vn',
                    updatedAt: now
                });
            }
        )
    );

    assert.equal(events[0], 'lock:acquire');
    assert.deepEqual(events[1], ['findActive', fakeTx]);
    assert.deepEqual(events[2], ['upsert', 'store.email', 'store@cafereal.vn', fakeTx]);
    assert.equal(events[3], 'lock:release');
    assert.equal(events.length, 4, 'must not call upsert outside transaction');
});

test('AC02: rejects store.email update with HTTP 409 when ACTIVE email account exists', async () => {
    const fakeTx = { id: 'tx-ac02' };
    let upsertCalls = 0;

    await withEnv(VALID_SMTP_ENV, () =>
        withStubs(
            {
                withEmailActivationLock: async (work) => work(fakeTx, true),
                findActive: async (tx) => {
                    assert.equal(tx, fakeTx);
                    return { id: 'acc-1', email: 'active@cafereal.vn', status: 'ACTIVE' };
                },
                upsert: async () => {
                    upsertCalls += 1;
                    throw new Error('upsert must not be called');
                }
            },
            async () => {
                await assert.rejects(
                    () => upsertSetting('store.email', 'store@cafereal.vn'),
                    (err) => err.statusCode === 409 && err.code === 'STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT'
                );
            }
        )
    );

    assert.equal(upsertCalls, 0);
});

test('AC03: rejects invalid format and unauthorized SMTP store.email without writing', async () => {
    const fakeTx = { id: 'tx-ac03' };
    let upsertCalls = 0;

    await withEnv(VALID_SMTP_ENV, () =>
        withStubs(
            {
                withEmailActivationLock: async (work) => work(fakeTx, true),
                findActive: async () => null,
                upsert: async () => {
                    upsertCalls += 1;
                    throw new Error('upsert must not be called');
                }
            },
            async () => {
                await assert.rejects(
                    () => upsertSetting('store.email', 'not-an-email'),
                    (err) => err.statusCode === 400 && err.code === 'STORE_EMAIL_INVALID_FORMAT'
                );
                await assert.rejects(
                    () => upsertSetting('store.email', 'other@cafereal.vn'),
                    (err) => err.statusCode === 409 && err.code === 'STORE_EMAIL_SMTP_UNAUTHORIZED'
                );
            }
        )
    );

    assert.equal(upsertCalls, 0);
});

test('AC08: transaction failure propagates without any fallback write outside tx', async () => {
    const fakeTx = { id: 'tx-ac08' };
    let upsertCalls = 0;

    await withEnv(VALID_SMTP_ENV, () =>
        withStubs(
            {
                withEmailActivationLock: async (work) => work(fakeTx, true),
                findActive: async () => null,
                upsert: async (_k, _v, client) => {
                    upsertCalls += 1;
                    assert.equal(client, fakeTx);
                    throw new Error('simulated db failure');
                }
            },
            async () => {
                await assert.rejects(
                    () => upsertSetting('store.email', 'store@cafereal.vn'),
                    /simulated db failure/
                );
            }
        )
    );

    assert.equal(upsertCalls, 1);
});

test('AC09: skips findActive when PurchaseOrderEmailAccount table is absent (hasAccountTable=false)', async () => {
    const fakeTx = { id: 'tx-ac09' };
    let findActiveCalls = 0;
    let capturedClient = null;

    await withEnv(VALID_SMTP_ENV, () =>
        withStubs(
            {
                withEmailActivationLock: async (work) => work(fakeTx, false),
                findActive: async () => {
                    findActiveCalls += 1;
                    throw new Error('findActive must not be called when table is absent');
                },
                upsert: async (key, value, client) => {
                    capturedClient = client;
                    return { key, value, updatedAt: new Date('2026-12-23T12:00:00Z') };
                }
            },
            async () => {
                const res = await upsertSetting('store.email', 'store@cafereal.vn');
                assert.equal(res.value, 'store@cafereal.vn');
            }
        )
    );

    assert.equal(findActiveCalls, 0);
    assert.equal(capturedClient, fakeTx);
});

test('AC10: non-store.email settings bypass email activation lock and use default upsert', async () => {
    let lockCalls = 0;
    let upsertArgs = null;

    await withStubs(
        {
            withEmailActivationLock: async () => {
                lockCalls += 1;
                throw new Error('lock must not be called for other settings');
            },
            upsert: async (key, value, client) => {
                upsertArgs = { key, value, client };
                return { key, value, updatedAt: new Date('2026-12-23T12:00:00Z') };
            }
        },
        async () => {
            const res = await upsertSetting('store.name', 'Cafe Morning');
            assert.equal(res.key, 'store.name');
            assert.equal(res.value, 'Cafe Morning');
        }
    );

    assert.equal(lockCalls, 0);
    assert.deepEqual(upsertArgs, { key: 'store.name', value: 'Cafe Morning', client: undefined });
});
