import { PurchaseRequestStatus, type Prisma } from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { getHistoricalPurchaseEmail } from '../purchase/purchase.service';
import { decryptEmailCredential, isCredentialEncryptionKeyConfigured } from '../email-account/credential-encryption';
import { emailAccountRepository } from '../email-account/email-account.repository';

const EMAIL_ADDRESS_REGEX = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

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

const extractConfiguredEmail = (raw: string | undefined): string | null => {
    if (!raw || hasControlChars(raw)) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const angleMatch = trimmed.match(/<([^<>]+)>/);
    const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
    if (!candidate || candidate.length > 254 || !EMAIL_ADDRESS_REGEX.test(candidate) || isExampleEmail(candidate)) {
        return null;
    }
    return candidate;
};

const sanitizeDisplayName = (storeName: string | null | undefined): string =>
    (storeName ?? '')
        .split('')
        .filter((char) => {
            const code = char.charCodeAt(0);
            return code > 31 && code !== 127;
        })
        .join('')
        .replace(/["\\]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100);

const formatFromHeader = (storeName: string | null | undefined, email: string): string => {
    const safeName = sanitizeDisplayName(storeName);
    return safeName ? `"${safeName}" <${email}>` : email;
};

export type StoreEmailVerificationResult =
    | { ok: true; email: string; verificationStatus: 'VERIFIED_CONFIGURED_IDENTITY' }
    | { ok: false; status: number; code: string; message: string };

export type PurchaseOrderSenderResolution =
    | {
        ok: true;
        mode: 'DYNAMIC_ACCOUNT' | 'LEGACY_ENV';
        accountId: string | null;
        configurationVersion: number;
        provider: string;
        storeName: string;
        from: string;
        replyTo: string;
        senderEmail: string;
        verificationStatus: 'VERIFIED_DYNAMIC_ACCOUNT' | 'VERIFIED_CONFIGURED_IDENTITY';
        blockedReason: null;
        errorCode: null;
    }
    | {
        ok: false;
        mode: 'DYNAMIC_ACCOUNT' | 'LEGACY_ENV' | 'UNCONFIGURED';
        accountId: string | null;
        configurationVersion: number | null;
        provider: string | null;
        storeName: string;
        from: null;
        replyTo: null;
        senderEmail: null;
        verificationStatus: 'UNVERIFIED';
        blockedReason: string;
        errorCode: string;
    };

export type PurchaseOrderDispatchTransport = {
    host: string;
    port: number;
    secure: boolean;
    requireTLS?: boolean;
    tls?: {
        minVersion: 'TLSv1.2';
        rejectUnauthorized: true;
    };
    auth: {
        user: string;
        pass: string;
    };
};

export const validateStoreEmailFormat = (
    raw: string
): { valid: true; email: string } | { valid: false; code: string; message: string } => {
    if (hasControlChars(raw)) {
        return {
            valid: false,
            code: 'STORE_EMAIL_INVALID_CHARS',
            message: 'Email cửa hàng chứa ký tự điều khiển không hợp lệ.'
        };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
        return {
            valid: false,
            code: 'STORE_EMAIL_EMPTY',
            message: 'Email cửa hàng không được để trống.'
        };
    }
    const normalized = trimmed.toLowerCase();
    if (normalized.length > 254 || !EMAIL_ADDRESS_REGEX.test(normalized)) {
        return {
            valid: false,
            code: 'STORE_EMAIL_INVALID_FORMAT',
            message: 'Email cửa hàng không đúng định dạng.'
        };
    }
    if (isExampleEmail(normalized)) {
        return {
            valid: false,
            code: 'STORE_EMAIL_EXAMPLE_NOT_ALLOWED',
            message: 'Không được sử dụng địa chỉ email mẫu làm email gửi của cửa hàng.'
        };
    }
    return { valid: true, email: normalized };
};

const getAuthorizedSmtpSenders = () => {
    const host = process.env.SMTP_HOST?.trim() ?? '';
    const port = Number(process.env.SMTP_PORT) || 587;
    const user = process.env.SMTP_USER?.trim() ?? '';
    const pass = process.env.SMTP_PASS ?? '';
    const configured = Boolean(host && user && pass);

    const allowed = new Set<string>();
    if (configured) {
        const userEmail = extractConfiguredEmail(user);
        if (userEmail) allowed.add(userEmail);

        const fromEmail = extractConfiguredEmail(process.env.SMTP_FROM);
        if (fromEmail) allowed.add(fromEmail);

        const extraAllowed = process.env.SMTP_ALLOWED_FROM;
        if (extraAllowed) {
            for (const entry of extraAllowed.split(/[,;]/)) {
                const parsed = extractConfiguredEmail(entry);
                if (parsed) allowed.add(parsed);
            }
        }
    }

    return { configured, host, port, user, pass, allowedEmails: [...allowed] };
};

export const verifyStoreEmailForSmtp = (rawEmail: string): StoreEmailVerificationResult => {
    const format = validateStoreEmailFormat(rawEmail);
    if (!format.valid) {
        return { ok: false, status: 400, code: format.code, message: format.message };
    }

    const smtp = getAuthorizedSmtpSenders();
    if (!smtp.configured) {
        return {
            ok: false,
            status: 409,
            code: 'SMTP_NOT_CONFIGURED',
            message: 'Không thể xác minh quyền gửi của email cửa hàng vì máy chủ chưa cấu hình đầy đủ dịch vụ SMTP.'
        };
    }

    if (smtp.allowedEmails.length === 0) {
        return {
            ok: false,
            status: 409,
            code: 'SMTP_SENDER_IDENTITY_UNVERIFIABLE',
            message: 'Không thể xác minh quyền gửi của email cửa hàng với cấu hình SMTP hiện tại.'
        };
    }

    if (!smtp.allowedEmails.includes(format.email)) {
        return {
            ok: false,
            status: 409,
            code: 'STORE_EMAIL_SMTP_UNAUTHORIZED',
            message: 'Email này chưa được cấp quyền gửi thư qua dịch vụ SMTP hiện tại.'
        };
    }

    return {
        ok: true,
        email: format.email,
        verificationStatus: 'VERIFIED_CONFIGURED_IDENTITY'
    };
};

export const emailService = {
    getSmtpTransportConfig() {
        const smtp = getAuthorizedSmtpSenders();
        if (!smtp.configured) {
            throw new HttpError(
                500,
                'Hệ thống chưa cấu hình đầy đủ dịch vụ gửi email SMTP.',
                'SMTP_NOT_CONFIGURED'
            );
        }
        return { host: smtp.host, port: smtp.port, user: smtp.user, pass: smtp.pass };
    },

    async resolvePurchaseOrderSender(
        tx?: Pick<Prisma.TransactionClient, 'systemSetting' | 'purchaseOrderEmailAccount'>
    ): Promise<PurchaseOrderSenderResolution> {
        const db = tx ?? prisma;
        const [rows, activeAccount, hasDynamicHistory] = await Promise.all([
            db.systemSetting.findMany({
                where: { key: { in: ['store.email', 'store.name'] } }
            }),
            emailAccountRepository.findActive(tx),
            emailAccountRepository.hasAnyAccount(tx)
        ]);
        const byKey = new Map(rows.map((row) => [row.key, row.value]));
        const storeName = sanitizeDisplayName(byKey.get('store.name') || 'Cafe System');

        if (activeAccount) {
            if (!isCredentialEncryptionKeyConfigured()) {
                return {
                    ok: false,
                    mode: 'DYNAMIC_ACCOUNT',
                    accountId: activeAccount.id,
                    configurationVersion: activeAccount.configurationVersion,
                    provider: activeAccount.provider,
                    storeName,
                    from: null,
                    replyTo: null,
                    senderEmail: null,
                    verificationStatus: 'UNVERIFIED',
                    blockedReason: 'Máy chủ chưa cấu hình khóa mã hóa thông tin xác thực tài khoản gửi email đặt hàng.',
                    errorCode: 'PO_EMAIL_ENCRYPTION_KEY_MISSING'
                };
            }

            const emailCheck = validateStoreEmailFormat(activeAccount.email);
            if (!emailCheck.valid) {
                return {
                    ok: false,
                    mode: 'DYNAMIC_ACCOUNT',
                    accountId: activeAccount.id,
                    configurationVersion: activeAccount.configurationVersion,
                    provider: activeAccount.provider,
                    storeName,
                    from: null,
                    replyTo: null,
                    senderEmail: null,
                    verificationStatus: 'UNVERIFIED',
                    blockedReason: emailCheck.message,
                    errorCode: 'PO_EMAIL_INVALID_ADDRESS'
                };
            }

            return {
                ok: true,
                mode: 'DYNAMIC_ACCOUNT',
                accountId: activeAccount.id,
                configurationVersion: activeAccount.configurationVersion,
                provider: activeAccount.provider,
                storeName,
                from: formatFromHeader(storeName, emailCheck.email),
                replyTo: emailCheck.email,
                senderEmail: emailCheck.email,
                verificationStatus: 'VERIFIED_DYNAMIC_ACCOUNT',
                blockedReason: null,
                errorCode: null
            };
        }

        if (hasDynamicHistory) {
            return {
                ok: false,
                mode: 'UNCONFIGURED',
                accountId: null,
                configurationVersion: null,
                provider: null,
                storeName,
                from: null,
                replyTo: null,
                senderEmail: null,
                verificationStatus: 'UNVERIFIED',
                blockedReason: 'Chưa có tài khoản gửi email đặt hàng đang hoạt động. Vui lòng kích hoạt tài khoản tại Cài đặt hệ thống.',
                errorCode: 'PO_EMAIL_ACCOUNT_NOT_CONFIGURED'
            };
        }

        // Legacy .env fallback ONLY before any dynamic account has ever been activated
        const storeEmail = byKey.get('store.email') ?? '';
        if (!storeEmail.trim()) {
            return {
                ok: false,
                mode: 'LEGACY_ENV',
                accountId: null,
                configurationVersion: 0,
                provider: 'LEGACY_ENV',
                storeName,
                from: null,
                replyTo: null,
                senderEmail: null,
                verificationStatus: 'UNVERIFIED',
                blockedReason: 'Chưa cấu hình email cửa hàng. Hãy kết nối tài khoản gửi email đặt hàng tại Cài đặt hệ thống trước khi gửi đơn mua.',
                errorCode: 'STORE_EMAIL_EMPTY'
            };
        }

        const verification = verifyStoreEmailForSmtp(storeEmail);
        if (!verification.ok) {
            return {
                ok: false,
                mode: 'LEGACY_ENV',
                accountId: null,
                configurationVersion: 0,
                provider: 'LEGACY_ENV',
                storeName,
                from: null,
                replyTo: null,
                senderEmail: null,
                verificationStatus: 'UNVERIFIED',
                blockedReason: verification.message,
                errorCode: verification.code
            };
        }

        return {
            ok: true,
            mode: 'LEGACY_ENV',
            accountId: null,
            configurationVersion: 0,
            provider: 'LEGACY_ENV',
            storeName,
            from: formatFromHeader(storeName, verification.email),
            replyTo: verification.email,
            senderEmail: verification.email,
            verificationStatus: verification.verificationStatus,
            blockedReason: null,
            errorCode: null
        };
    },

    async resolveDispatchTransport(
        tx: Pick<Prisma.TransactionClient, 'purchaseOrderEmailAccount'> | undefined,
        expected: { accountId: string | null; configurationVersion: number | null }
    ): Promise<PurchaseOrderDispatchTransport> {
        if (expected.accountId) {
            const activeAccount = await emailAccountRepository.findActive(tx);
            if (
                !activeAccount ||
                activeAccount.id !== expected.accountId ||
                (expected.configurationVersion !== null && activeAccount.configurationVersion !== expected.configurationVersion)
            ) {
                throw new HttpError(
                    409,
                    'Tài khoản gửi email đã thay đổi. Vui lòng tải lại bản xem trước trước khi gửi.',
                    'PO_EMAIL_PREVIEW_STALE'
                );
            }

            const decryptedPass = decryptEmailCredential(
                {
                    encryptedCredential: activeAccount.encryptedCredential,
                    credentialNonce: activeAccount.credentialNonce,
                    credentialAuthTag: activeAccount.credentialAuthTag,
                    encryptionKeyVersion: activeAccount.encryptionKeyVersion
                },
                {
                    provider: activeAccount.provider,
                    email: activeAccount.email
                }
            );

            return {
                host: activeAccount.smtpHost,
                port: activeAccount.smtpPort,
                secure: false,
                requireTLS: true,
                tls: {
                    minVersion: 'TLSv1.2',
                    rejectUnauthorized: true
                },
                auth: {
                    user: activeAccount.email,
                    pass: decryptedPass
                }
            };
        }

        const activeAccount = await emailAccountRepository.findActive(tx);
        if (activeAccount) {
            throw new HttpError(
                409,
                'Tài khoản gửi email đã thay đổi sang tài khoản động. Vui lòng tải lại bản xem trước.',
                'PO_EMAIL_PREVIEW_STALE'
            );
        }

        const legacy = this.getSmtpTransportConfig();
        return {
            host: legacy.host,
            port: legacy.port,
            secure: legacy.port === 465,
            auth: {
                user: legacy.user,
                pass: legacy.pass
            }
        };
    },

    async getSmtpConfig(tx?: Pick<Prisma.TransactionClient, 'systemSetting' | 'purchaseOrderEmailAccount'>) {
        const sender = await this.resolvePurchaseOrderSender(tx);
        if (!sender.ok) {
            throw new HttpError(409, sender.blockedReason, sender.errorCode);
        }
        const transport = await this.resolveDispatchTransport(tx, {
            accountId: sender.accountId,
            configurationVersion: sender.configurationVersion
        });
        return {
            host: transport.host,
            port: transport.port,
            user: transport.auth.user,
            pass: transport.auth.pass,
            from: sender.from,
            replyTo: sender.replyTo,
            senderEmail: sender.senderEmail,
            accountId: sender.accountId,
            configurationVersion: sender.configurationVersion,
            provider: sender.provider
        };
    },

    async getPreview(id: string) {
        const request = await prisma.purchaseRequest.findUnique({
            where: { id },
            select: {
                status: true, emailContent: true, emailSentAt: true,
                retryCount: true, lastEmailError: true
            }
        });
        if (!request) throw new HttpError(404, 'Không tìm thấy yêu cầu nhập hàng.');
        if (request.status !== PurchaseRequestStatus.APPROVED && request.status !== PurchaseRequestStatus.SENT)
            throw new HttpError(400, 'Chỉ tra cứu email của yêu cầu đã duyệt hoặc đã ghi nhận gửi.');
        const history = getHistoricalPurchaseEmail(request);
        return {
            to: history.to, subject: history.subject, body: history.body,
            canSend: false, emailStatus: request.emailSentAt ? 'SENT' :
                (request.retryCount > 0 ? 'FAILED' : 'PENDING'),
            retryCount: request.retryCount, lastEmailError: request.lastEmailError,
            sentAt: request.emailSentAt
        };
    }
};
