'use strict';
// Disposable PostgreSQL concurrency, advisory lock, rollback, and missing-table verification for BE-04 (AC05-AC09).
// Uses official CAFE_REGRESSION_PG_URL disposable database; never touches cafedb or drops shared schema tables.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const pgUrl = process.env.CAFE_REGRESSION_PG_URL || process.env.DATABASE_URL;
assert.ok(pgUrl, 'Disposable CAFE_REGRESSION_PG_URL is required for PostgreSQL suite');

const parsedUrl = new URL(pgUrl);
assert.ok(
    parsedUrl.protocol === 'postgresql:' || parsedUrl.protocol === 'postgres:',
    'CAFE_REGRESSION_PG_URL must use postgres/postgresql protocol'
);
assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(parsedUrl.hostname),
    `Refusing non-loopback PostgreSQL host: ${parsedUrl.hostname}`
);
const urlDbName = parsedUrl.pathname.replace(/^\//, '').toLowerCase();
assert.ok(urlDbName && urlDbName !== 'cafedb', `Refusing business database: ${urlDbName || '(empty)'}`);

process.env.DATABASE_URL = pgUrl;
process.env.SMTP_HOST = 'smtp.gmail.com';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'manual@cafereal.vn';
process.env.SMTP_PASS = 'test-secret-pass';
process.env.SMTP_FROM = 'manual@cafereal.vn';
process.env.SMTP_ALLOWED_FROM = 'manual@cafereal.vn,race-manual@cafereal.vn,legacy-no-table@cafereal.vn';

require('ts-node').register({
    transpileOnly: true,
    compilerOptions: { module: 'commonjs', target: 'es2020' }
});

const { prisma } = require('@cafe-project/database');
const { upsertSetting } = require(path.resolve(__dirname, '../src/modules/system-setting/system-setting.service.ts'));
const { systemSettingRepository } = require(path.resolve(__dirname, '../src/modules/system-setting/system-setting.repository.ts'));
const { emailAccountRepository } = require(path.resolve(__dirname, '../src/modules/email-account/email-account.repository.ts'));

test('BE-04 disposable PostgreSQL verification (AC05-AC09)', async (t) => {
    const [identity] = await prisma.$queryRaw`
        SELECT current_database() AS db, current_user AS usr
    `;
    assert.ok(identity && identity.db, 'Failed to verify PostgreSQL database identity');
    assert.notEqual(String(identity.db).toLowerCase(), 'cafedb', 'Refusing to write to business database cafedb');

    const actorId = `admin-be04-${randomUUID().slice(0, 8)}`;

    const resetStoreEmailState = async () => {
        await prisma.purchaseOrderEmailAccountAudit.deleteMany({});
        await prisma.purchaseOrderEmailAccount.deleteMany({});
        await prisma.systemSetting.deleteMany({ where: { key: 'store.email' } });
    };

    const activateParams = (email) => ({
        actorId,
        provider: 'GMAIL',
        email,
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecurity: 'STARTTLS',
        authMethod: 'APP_PASSWORD',
        encryptedCredential: 'enc-cred',
        credentialNonce: 'nonce-1',
        credentialAuthTag: 'tag-1',
        encryptionKeyVersion: 1,
        verifiedAt: new Date('2026-12-23T12:00:00Z')
    });

    try {
        await t.test('AC05: ACTIVE email account blocks subsequent store.email update with HTTP 409', async () => {
            await resetStoreEmailState();
            await emailAccountRepository.activateAtomically(activateParams('active1@cafereal.vn'));
            assert.equal(await emailAccountRepository.readStoreEmail(), 'active1@cafereal.vn');

            await assert.rejects(
                () => upsertSetting('store.email', 'manual@cafereal.vn'),
                (err) => err.statusCode === 409 && err.code === 'STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT'
            );
            assert.equal(await emailAccountRepository.readStoreEmail(), 'active1@cafereal.vn');
        });

        await t.test('AC06: update store.email then activate account syncs store.email to activated account', async () => {
            await resetStoreEmailState();
            const updated = await upsertSetting('store.email', 'manual@cafereal.vn');
            assert.equal(updated.value, 'manual@cafereal.vn');
            assert.equal(await emailAccountRepository.readStoreEmail(), 'manual@cafereal.vn');

            await emailAccountRepository.activateAtomically(activateParams('active2@cafereal.vn'));
            assert.equal(await emailAccountRepository.readStoreEmail(), 'active2@cafereal.vn');
        });

        await t.test('AC07a: advisory lock contention blocks store.email until activation commits and rejects stale write', async () => {
            await resetStoreEmailState();

            let releaseLockHold;
            const lockAcquired = new Promise((resolve) => {
                releaseLockHold = resolve;
            });
            let allowCommit;
            const waitToCommit = new Promise((resolve) => {
                allowCommit = resolve;
            });

            const activationTx = prisma.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('po-email-account-activation'))::text`;
                releaseLockHold();
                await waitToCommit;

                await tx.purchaseOrderEmailAccount.create({
                    data: {
                        provider: 'GMAIL',
                        email: 'locked-active@cafereal.vn',
                        smtpHost: 'smtp.gmail.com',
                        smtpPort: 587,
                        smtpSecurity: 'STARTTLS',
                        authMethod: 'APP_PASSWORD',
                        encryptedCredential: 'enc',
                        credentialNonce: 'n',
                        credentialAuthTag: 't',
                        encryptionKeyVersion: 1,
                        status: 'ACTIVE',
                        configurationVersion: 1,
                        verifiedAt: new Date(),
                        activatedAt: new Date(),
                        createdById: actorId,
                        updatedById: actorId
                    }
                });
                await tx.systemSetting.upsert({
                    where: { key: 'store.email' },
                    update: { value: 'locked-active@cafereal.vn' },
                    create: { key: 'store.email', value: 'locked-active@cafereal.vn' }
                });
            });

            await lockAcquired;

            let manualSettledEarly = false;
            const manualUpdate = upsertSetting('store.email', 'race-manual@cafereal.vn').finally(() => {
                manualSettledEarly = true;
            });

            await new Promise((r) => setTimeout(r, 150));
            assert.equal(manualSettledEarly, false, 'store.email update must wait while activation holds advisory lock');

            allowCommit();
            await activationTx;

            await assert.rejects(
                () => manualUpdate,
                (err) => err.statusCode === 409 && err.code === 'STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT'
            );
            assert.equal(await emailAccountRepository.readStoreEmail(), 'locked-active@cafereal.vn');
        });

        await t.test('AC07b: concurrent activateAtomically and upsertSetting always keep store.email synced with ACTIVE account', async () => {
            for (let round = 1; round <= 5; round += 1) {
                await resetStoreEmailState();
                const activeEmail = `concurrent-active-${round}@cafereal.vn`;
                const [actRes, manualRes] = await Promise.allSettled([
                    emailAccountRepository.activateAtomically(activateParams(activeEmail)),
                    upsertSetting('store.email', 'race-manual@cafereal.vn')
                ]);

                assert.equal(actRes.status, 'fulfilled');
                if (manualRes.status === 'rejected') {
                    assert.equal(manualRes.reason.statusCode, 409);
                    assert.equal(manualRes.reason.code, 'STORE_EMAIL_MANAGED_BY_EMAIL_ACCOUNT');
                }
                assert.equal(await emailAccountRepository.readStoreEmail(), activeEmail);
            }
        });

        await t.test('AC08: failed transaction rolls back store.email completely and releases advisory lock', async () => {
            await resetStoreEmailState();
            await upsertSetting('store.email', 'manual@cafereal.vn');

            await assert.rejects(
                () =>
                    systemSettingRepository.withEmailActivationLock(async (tx) => {
                        await systemSettingRepository.upsert('store.email', 'race-manual@cafereal.vn', tx);
                        throw new Error('forced rollback');
                    }),
                /forced rollback/
            );

            assert.equal(await emailAccountRepository.readStoreEmail(), 'manual@cafereal.vn');

            const after = await upsertSetting('store.email', 'race-manual@cafereal.vn');
            assert.equal(after.value, 'race-manual@cafereal.vn');
        });

        await t.test('AC09: missing PurchaseOrderEmailAccount table in isolated schema does not abort transaction', async () => {
            const isolatedSchema = `be04_ac09_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
            const isolatedUrl = new URL(pgUrl);
            isolatedUrl.searchParams.set('schema', isolatedSchema);

            await prisma.$executeRawUnsafe(`CREATE SCHEMA "${isolatedSchema}"`);
            try {
                await prisma.$executeRawUnsafe(`
                    CREATE TABLE "${isolatedSchema}"."SystemSetting" (
                        "key" TEXT PRIMARY KEY,
                        "value" TEXT NOT NULL,
                        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
                    )
                `);

                const childScript = `
                    const assert = require('node:assert/strict');
                    const path = require('node:path');
                    require('ts-node').register({
                        transpileOnly: true,
                        compilerOptions: { module: 'commonjs', target: 'es2020' }
                    });
                    const { prisma } = require('@cafe-project/database');
                    const { upsertSetting } = require(path.resolve(${JSON.stringify(path.resolve(__dirname, '../src/modules/system-setting/system-setting.service.ts'))}));
                    const { emailAccountRepository } = require(path.resolve(${JSON.stringify(path.resolve(__dirname, '../src/modules/email-account/email-account.repository.ts'))}));
                    (async () => {
                        const res = await upsertSetting('store.email', 'legacy-no-table@cafereal.vn');
                        assert.equal(res.value, 'legacy-no-table@cafereal.vn');
                        assert.equal(await emailAccountRepository.readStoreEmail(), 'legacy-no-table@cafereal.vn');
                    })().finally(() => prisma.$disconnect());
                `;

                const run = spawnSync(process.execPath, ['-e', childScript], {
                    cwd: path.resolve(__dirname, '../../..'),
                    encoding: 'utf8',
                    windowsHide: true,
                    env: {
                        ...process.env,
                        DATABASE_URL: isolatedUrl.toString()
                    }
                });
                assert.equal(run.status, 0, `AC09 isolated schema child failed:\n${run.stderr}\n${run.stdout}`);
            } finally {
                await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${isolatedSchema}" CASCADE`);
            }
        });
    } finally {
        await resetStoreEmailState().catch(() => {});
        await prisma.$disconnect();
    }
});
