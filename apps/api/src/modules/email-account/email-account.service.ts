import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { PurchaseOrderEmailAccount, PurchaseOrderEmailAccountAudit } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { encryptEmailCredential, isCredentialEncryptionKeyConfigured } from './credential-encryption';
import { emailAccountRepository } from './email-account.repository';
import {
    PROVIDER_ALLOWLIST,
    type EmailAccountAuditDto,
    type EmailAccountStatusResponse,
    type EmailAccountVerifyResponse,
    type ProviderSmtpPolicy,
    type SanitizedEmailAccountDto,
    type SupportedEmailAuthMethod,
    type SupportedEmailProvider
} from './email-account.types';
import type {
    ActivateEmailAccountInput,
    UpdateEmailCredentialInput,
    VerifyEmailAccountInput
} from './email-account.validator';

type Actor = { id: string; role: string };

const EMAIL_ADDRESS_REGEX = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const VERIFICATION_PROOF_TTL_MS = 5 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;

type VerificationProofEntry = {
    fingerprint: Buffer;
    verifiedAt: Date;
    expiresAt: number;
};

const verificationProofs = new Map<string, VerificationProofEntry>();
const rateLimitBuckets = new Map<string, number[]>();

const requireAdmin = (actor: Actor) => {
    if (actor.role !== 'ADMIN') {
        throw new HttpError(403, 'Chỉ ADMIN được quản lý tài khoản gửi email đặt hàng.');
    }
};

const hasControlChars = (value: string): boolean =>
    Array.from(value).some((char) => {
        const code = char.charCodeAt(0);
        return code <= 31 || code === 127;
    });

const isExampleEmail = (address: string): boolean => {
    const domain = address.split('@').pop()?.toLowerCase() ?? '';
    return /(?:^|\.)(?:invalid|test|example|localhost)$/.test(domain) ||
        /(?:^|\.)example\.(?:com|net|org)$/.test(domain);
};

const normalizeAndValidateEmail = (raw: string): string => {
    if (hasControlChars(raw)) {
        throw new HttpError(400, 'Địa chỉ email chứa ký tự điều khiển không hợp lệ.', 'PO_EMAIL_INVALID_ADDRESS');
    }
    const normalized = raw.trim().toLowerCase();
    if (!normalized || normalized.length > 254 || !EMAIL_ADDRESS_REGEX.test(normalized)) {
        throw new HttpError(400, 'Địa chỉ email không đúng định dạng.', 'PO_EMAIL_INVALID_ADDRESS');
    }
    if (isExampleEmail(normalized)) {
        throw new HttpError(400, 'Không được sử dụng địa chỉ email mẫu làm tài khoản gửi email.', 'PO_EMAIL_INVALID_ADDRESS');
    }
    return normalized;
};

const resolveProviderPolicy = (providerRaw: string, authMethodRaw: string): {
    policy: ProviderSmtpPolicy;
    authMethod: SupportedEmailAuthMethod;
} => {
    const providerKey = providerRaw.trim().toUpperCase();
    if (!(providerKey in PROVIDER_ALLOWLIST)) {
        throw new HttpError(
            400,
            'Nhà cung cấp email chưa được hỗ trợ trong phiên bản hiện tại.',
            'PO_EMAIL_PROVIDER_UNSUPPORTED'
        );
    }
    const policy = PROVIDER_ALLOWLIST[providerKey as SupportedEmailProvider];
    const authMethodKey = authMethodRaw.trim().toUpperCase();
    if (!policy.authMethods.includes(authMethodKey as SupportedEmailAuthMethod)) {
        throw new HttpError(
            400,
            'Phương thức xác thực chưa được hỗ trợ cho nhà cung cấp email này.',
            'PO_EMAIL_PROVIDER_UNSUPPORTED'
        );
    }
    return { policy, authMethod: authMethodKey as SupportedEmailAuthMethod };
};

const normalizeCredential = (raw: string, authMethod: SupportedEmailAuthMethod): string => {
    if (hasControlChars(raw)) {
        throw new HttpError(400, 'Thông tin xác thực chứa ký tự điều khiển không hợp lệ.', 'PO_EMAIL_INVALID_CREDENTIAL');
    }
    const normalized = authMethod === 'APP_PASSWORD' ? raw.replace(/\s+/g, '') : raw.trim();
    if (!normalized || normalized.length < 8) {
        throw new HttpError(400, 'Mật khẩu ứng dụng không hợp lệ. Vui lòng kiểm tra lại.', 'PO_EMAIL_INVALID_CREDENTIAL');
    }
    return normalized;
};

const enforceRateLimit = (actorId: string) => {
    const now = Date.now();
    const recent = (rateLimitBuckets.get(actorId) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
        rateLimitBuckets.set(actorId, recent);
        throw new HttpError(
            429,
            'Bạn đã thực hiện kiểm tra kết nối quá nhiều lần. Vui lòng thử lại sau vài phút.',
            'PO_EMAIL_CONFIGURATION_RATE_LIMITED'
        );
    }
    recent.push(now);
    rateLimitBuckets.set(actorId, recent);
};

const pruneExpiredProofs = () => {
    const now = Date.now();
    for (const [token, entry] of verificationProofs.entries()) {
        if (entry.expiresAt <= now) {
            verificationProofs.delete(token);
        }
    }
};

const computeProofFingerprint = (
    actorId: string,
    provider: SupportedEmailProvider,
    email: string,
    authMethod: SupportedEmailAuthMethod,
    credential: string
): Buffer =>
    createHash('sha256')
        .update(`${actorId}\0${provider}\0${email}\0${authMethod}\0${credential}`)
        .digest();

const issueVerificationProof = (
    actorId: string,
    provider: SupportedEmailProvider,
    email: string,
    authMethod: SupportedEmailAuthMethod,
    credential: string,
    verifiedAt: Date
): { token: string; expiresAt: Date } => {
    pruneExpiredProofs();
    const token = randomBytes(32).toString('hex');
    const expiresAtMs = verifiedAt.getTime() + VERIFICATION_PROOF_TTL_MS;
    verificationProofs.set(token, {
        fingerprint: computeProofFingerprint(actorId, provider, email, authMethod, credential),
        verifiedAt,
        expiresAt: expiresAtMs
    });
    return { token, expiresAt: new Date(expiresAtMs) };
};

const consumeVerificationProof = (
    token: string,
    actorId: string,
    provider: SupportedEmailProvider,
    email: string,
    authMethod: SupportedEmailAuthMethod,
    credential: string
): Date => {
    pruneExpiredProofs();
    const entry = verificationProofs.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
        verificationProofs.delete(token);
        throw new HttpError(
            409,
            'Phiên kiểm tra kết nối đã hết hạn. Vui lòng kiểm tra kết nối lại trước khi kích hoạt.',
            'PO_EMAIL_VERIFICATION_EXPIRED'
        );
    }

    const expected = computeProofFingerprint(actorId, provider, email, authMethod, credential);
    if (entry.fingerprint.length !== expected.length || !timingSafeEqual(entry.fingerprint, expected)) {
        throw new HttpError(
            409,
            'Thông tin tài khoản hoặc mật khẩu ứng dụng đã thay đổi sau lần kiểm tra kết nối. Vui lòng kiểm tra kết nối lại.',
            'PO_EMAIL_VERIFICATION_EXPIRED'
        );
    }

    verificationProofs.delete(token);
    return entry.verifiedAt;
};

const classifySmtpError = (error: unknown): HttpError => {
    const err = error as { code?: string; responseCode?: number; command?: string };
    const code = typeof err?.code === 'string' ? err.code.toUpperCase() : '';
    const responseCode = typeof err?.responseCode === 'number' ? err.responseCode : 0;

    if (code === 'EAUTH' || responseCode === 534 || responseCode === 535 || responseCode === 530) {
        return new HttpError(
            400,
            'Không thể xác thực tài khoản email. Vui lòng kiểm tra lại email và mật khẩu ứng dụng.',
            'PO_EMAIL_SMTP_AUTH_FAILED'
        );
    }

    if (code === 'ETLS' || code === 'ESOCKET' || code.includes('TLS') || code.includes('CERT')) {
        return new HttpError(
            502,
            'Kết nối bảo mật TLS tới máy chủ SMTP không thành công. Không thể kích hoạt tài khoản này.',
            'PO_EMAIL_TLS_REQUIRED'
        );
    }

    return new HttpError(
        502,
        'Không thể kết nối tới máy chủ SMTP của nhà cung cấp email. Vui lòng kiểm tra mạng hoặc thử lại sau.',
        'PO_EMAIL_SMTP_CONNECTION_FAILED'
    );
};

const verifySmtpConnection = async (
    policy: ProviderSmtpPolicy,
    email: string,
    credential: string
): Promise<Date> => {
    const transporter = nodemailer.createTransport({
        host: policy.smtpHost,
        port: policy.smtpPort,
        secure: false,
        requireTLS: policy.requireTLS,
        tls: {
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true
        },
        auth: {
            user: email,
            pass: credential
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });

    try {
        await transporter.verify();
        return new Date();
    } catch (error) {
        throw classifySmtpError(error);
    } finally {
        transporter.close();
    }
};

const toSanitizedDto = (account: PurchaseOrderEmailAccount): SanitizedEmailAccountDto => ({
    id: account.id,
    provider: account.provider,
    email: account.email,
    smtpHost: account.smtpHost,
    smtpPort: account.smtpPort,
    smtpSecurity: account.smtpSecurity,
    authMethod: account.authMethod,
    status: account.status,
    hasCredential: Boolean(account.encryptedCredential && account.credentialNonce && account.credentialAuthTag),
    configurationVersion: account.configurationVersion,
    verifiedAt: account.verifiedAt.toISOString(),
    activatedAt: account.activatedAt ? account.activatedAt.toISOString() : null,
    updatedAt: account.updatedAt.toISOString()
});

const toAuditDto = (entry: PurchaseOrderEmailAccountAudit): EmailAccountAuditDto => ({
    id: entry.id,
    accountId: entry.accountId,
    actorId: entry.actorId,
    action: entry.action,
    provider: entry.provider,
    previousEmail: entry.previousEmail,
    newEmail: entry.newEmail,
    configurationVersion: entry.configurationVersion,
    verificationStatus: entry.verificationStatus,
    activationStatus: entry.activationStatus,
    errorCode: entry.errorCode,
    createdAt: entry.createdAt.toISOString()
});

export const emailAccountService = {
    async getStatus(actor: Actor): Promise<EmailAccountStatusResponse> {
        requireAdmin(actor);
        const [active, hasAny, storeEmail] = await Promise.all([
            emailAccountRepository.findActive(),
            emailAccountRepository.hasAnyAccount(),
            emailAccountRepository.readStoreEmail()
        ]);

        const legacySmtpConfigured = Boolean(
            process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS
        );

        const mode = active
            ? 'DYNAMIC_ACCOUNT'
            : !hasAny && legacySmtpConfigured
                ? 'LEGACY_ENV'
                : 'UNCONFIGURED';

        return {
            mode,
            encryptionKeyConfigured: isCredentialEncryptionKeyConfigured(),
            activeAccount: active ? toSanitizedDto(active) : null,
            legacyStoreEmail: mode === 'LEGACY_ENV' && storeEmail.trim() ? storeEmail.trim().toLowerCase() : null,
            legacySmtpConfigured,
            supportedProviders: Object.values(PROVIDER_ALLOWLIST).map((policy) => ({
                provider: policy.provider,
                label: policy.label,
                authMethods: policy.authMethods
            }))
        };
    },

    async verify(input: VerifyEmailAccountInput, actor: Actor): Promise<EmailAccountVerifyResponse> {
        requireAdmin(actor);
        enforceRateLimit(actor.id);

        const { policy, authMethod } = resolveProviderPolicy(input.provider, input.authMethod);
        const email = normalizeAndValidateEmail(input.email);
        const credential = normalizeCredential(input.credential, authMethod);

        try {
            const verifiedAt = await verifySmtpConnection(policy, email, credential);
            const proof = issueVerificationProof(actor.id, policy.provider, email, authMethod, credential, verifiedAt);

            await emailAccountRepository.recordAudit({
                actorId: actor.id,
                action: 'VERIFY_CONNECTION',
                provider: policy.provider,
                newEmail: email,
                verificationStatus: 'VERIFIED_MAILBOX_AUTH',
                activationStatus: 'NOT_ACTIVATED'
            });

            return {
                provider: policy.provider,
                email,
                authMethod,
                smtpConnected: true,
                smtpAuthenticated: true,
                senderIdentityVerified: true,
                verificationBasis: 'AUTHENTICATED_MAILBOX_MATCH',
                eligibleForActivation: true,
                verificationProof: proof.token,
                expiresAt: proof.expiresAt.toISOString()
            };
        } catch (error) {
            const code = error instanceof HttpError ? error.code ?? 'PO_EMAIL_SMTP_CONNECTION_FAILED' : 'PO_EMAIL_SMTP_CONNECTION_FAILED';
            await emailAccountRepository.recordAudit({
                actorId: actor.id,
                action: 'VERIFY_CONNECTION',
                provider: policy.provider,
                newEmail: email,
                verificationStatus: 'FAILED',
                activationStatus: 'NOT_ACTIVATED',
                errorCode: code
            });
            throw error;
        }
    },

    async activate(input: ActivateEmailAccountInput, actor: Actor): Promise<SanitizedEmailAccountDto> {
        requireAdmin(actor);
        enforceRateLimit(actor.id);

        if (!isCredentialEncryptionKeyConfigured()) {
            throw new HttpError(
                500,
                'Máy chủ chưa cấu hình khóa mã hóa thông tin xác thực email đặt hàng (PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY). Không thể kích hoạt tài khoản mới.',
                'PO_EMAIL_ENCRYPTION_KEY_MISSING'
            );
        }

        const { policy, authMethod } = resolveProviderPolicy(input.provider, input.authMethod);
        const email = normalizeAndValidateEmail(input.email);
        const credential = normalizeCredential(input.credential, authMethod);

        let verifiedAt: Date;
        if (input.verificationProof) {
            verifiedAt = consumeVerificationProof(
                input.verificationProof,
                actor.id,
                policy.provider,
                email,
                authMethod,
                credential
            );
        } else {
            verifiedAt = await verifySmtpConnection(policy, email, credential);
        }

        const encrypted = encryptEmailCredential(credential, {
            provider: policy.provider,
            email
        });

        try {
            const activated = await emailAccountRepository.activateAtomically({
                actorId: actor.id,
                provider: policy.provider,
                email,
                smtpHost: policy.smtpHost,
                smtpPort: policy.smtpPort,
                smtpSecurity: policy.smtpSecurity,
                authMethod,
                encryptedCredential: encrypted.encryptedCredential,
                credentialNonce: encrypted.credentialNonce,
                credentialAuthTag: encrypted.credentialAuthTag,
                encryptionKeyVersion: encrypted.encryptionKeyVersion,
                verifiedAt,
                expectedConfigurationVersion: input.expectedConfigurationVersion
            });

            return toSanitizedDto(activated);
        } catch (error) {
            const code = error instanceof HttpError ? error.code ?? 'PO_EMAIL_ACTIVATION_FAILED' : 'PO_EMAIL_ACTIVATION_FAILED';
            await emailAccountRepository.recordAudit({
                actorId: actor.id,
                action: 'ACTIVATE_ACCOUNT',
                provider: policy.provider,
                newEmail: email,
                verificationStatus: 'VERIFIED_MAILBOX_AUTH',
                activationStatus: 'FAILED',
                errorCode: code
            });
            throw error;
        }
    },

    async updateCredential(input: UpdateEmailCredentialInput, actor: Actor): Promise<SanitizedEmailAccountDto> {
        requireAdmin(actor);
        enforceRateLimit(actor.id);

        if (!isCredentialEncryptionKeyConfigured()) {
            throw new HttpError(
                500,
                'Máy chủ chưa cấu hình khóa mã hóa thông tin xác thực email đặt hàng (PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY).',
                'PO_EMAIL_ENCRYPTION_KEY_MISSING'
            );
        }

        const active = await emailAccountRepository.findActive();
        if (!active) {
            throw new HttpError(
                409,
                'Chưa có tài khoản gửi email đặt hàng đang hoạt động để cập nhật thông tin xác thực.',
                'PO_EMAIL_ACCOUNT_NOT_CONFIGURED'
            );
        }

        const { policy, authMethod } = resolveProviderPolicy(active.provider, active.authMethod);
        const credential = normalizeCredential(input.credential, authMethod);

        let verifiedAt: Date;
        if (input.verificationProof) {
            verifiedAt = consumeVerificationProof(
                input.verificationProof,
                actor.id,
                policy.provider,
                active.email,
                authMethod,
                credential
            );
        } else {
            verifiedAt = await verifySmtpConnection(policy, active.email, credential);
        }

        const encrypted = encryptEmailCredential(credential, {
            provider: policy.provider,
            email: active.email
        });

        const updated = await emailAccountRepository.updateActiveCredentialAtomically({
            actorId: actor.id,
            accountId: active.id,
            encryptedCredential: encrypted.encryptedCredential,
            credentialNonce: encrypted.credentialNonce,
            credentialAuthTag: encrypted.credentialAuthTag,
            encryptionKeyVersion: encrypted.encryptionKeyVersion,
            verifiedAt,
            expectedConfigurationVersion: input.expectedConfigurationVersion
        });

        return toSanitizedDto(updated);
    },

    async getHistory(actor: Actor): Promise<EmailAccountAuditDto[]> {
        requireAdmin(actor);
        const entries = await emailAccountRepository.listAuditHistory(30);
        return entries.map(toAuditDto);
    }
};
