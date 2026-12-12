import { Prisma, prisma, type PurchaseOrderEmailAccount, type PurchaseOrderEmailAccountAudit } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import type { SupportedEmailAuthMethod, SupportedEmailProvider } from './email-account.types';

type DbClient = Pick<Prisma.TransactionClient, 'purchaseOrderEmailAccount' | 'purchaseOrderEmailAccountAudit' | 'systemSetting'>;

const isMissingTableError = (error: unknown): boolean =>
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021';

export const emailAccountRepository = {
    async findActive(tx?: Pick<Prisma.TransactionClient, 'purchaseOrderEmailAccount'>): Promise<PurchaseOrderEmailAccount | null> {
        const client = tx ?? prisma;
        try {
            return await client.purchaseOrderEmailAccount.findFirst({
                where: { status: 'ACTIVE' },
                orderBy: { configurationVersion: 'desc' }
            });
        } catch (error) {
            if (isMissingTableError(error)) return null;
            throw error;
        }
    },

    async hasAnyAccount(tx?: Pick<Prisma.TransactionClient, 'purchaseOrderEmailAccount'>): Promise<boolean> {
        const client = tx ?? prisma;
        try {
            const found = await client.purchaseOrderEmailAccount.findFirst({
                select: { id: true }
            });
            return found !== null;
        } catch (error) {
            if (isMissingTableError(error)) return false;
            throw error;
        }
    },

    async listAuditHistory(limit = 30): Promise<PurchaseOrderEmailAccountAudit[]> {
        try {
            return await prisma.purchaseOrderEmailAccountAudit.findMany({
                orderBy: { createdAt: 'desc' },
                take: limit
            });
        } catch (error) {
            if (isMissingTableError(error)) return [];
            throw error;
        }
    },

    async recordAudit(data: {
        accountId?: string | null;
        actorId: string;
        action: string;
        provider: string;
        previousEmail?: string | null;
        newEmail?: string | null;
        configurationVersion?: number | null;
        verificationStatus: string;
        activationStatus: string;
        errorCode?: string | null;
    }): Promise<void> {
        try {
            await prisma.purchaseOrderEmailAccountAudit.create({
                data: {
                    accountId: data.accountId ?? null,
                    actorId: data.actorId,
                    action: data.action,
                    provider: data.provider,
                    previousEmail: data.previousEmail ?? null,
                    newEmail: data.newEmail ?? null,
                    configurationVersion: data.configurationVersion ?? null,
                    verificationStatus: data.verificationStatus,
                    activationStatus: data.activationStatus,
                    errorCode: data.errorCode ?? null
                }
            });
        } catch (error) {
            if (isMissingTableError(error)) return;
            throw error;
        }
    },

    async activateAtomically(params: {
        actorId: string;
        provider: SupportedEmailProvider;
        email: string;
        smtpHost: string;
        smtpPort: number;
        smtpSecurity: string;
        authMethod: SupportedEmailAuthMethod;
        encryptedCredential: string;
        credentialNonce: string;
        credentialAuthTag: string;
        encryptionKeyVersion: number;
        verifiedAt: Date;
        expectedConfigurationVersion?: number;
    }): Promise<PurchaseOrderEmailAccount> {
        return prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('po-email-account-activation'))::text`;

            const currentActive = await tx.purchaseOrderEmailAccount.findFirst({
                where: { status: 'ACTIVE' },
                orderBy: { configurationVersion: 'desc' }
            });
            const latestAccount = await tx.purchaseOrderEmailAccount.findFirst({
                orderBy: { configurationVersion: 'desc' },
                select: { configurationVersion: true }
            });
            const currentVersion = currentActive?.configurationVersion ?? latestAccount?.configurationVersion ?? 0;

            if (
                params.expectedConfigurationVersion !== undefined &&
                params.expectedConfigurationVersion !== currentVersion
            ) {
                throw new HttpError(
                    409,
                    'Cấu hình tài khoản gửi email vừa được cập nhật bởi thao tác khác. Vui lòng tải lại trang và kiểm tra lại.',
                    'PO_EMAIL_ACCOUNT_VERSION_CONFLICT'
                );
            }

            if (currentActive) {
                await tx.purchaseOrderEmailAccount.update({
                    where: { id: currentActive.id },
                    data: { status: 'INACTIVE', updatedById: params.actorId }
                });
            }

            const nextVersion = currentVersion + 1;
            const now = new Date();
            const created = await tx.purchaseOrderEmailAccount.create({
                data: {
                    provider: params.provider,
                    email: params.email,
                    smtpHost: params.smtpHost,
                    smtpPort: params.smtpPort,
                    smtpSecurity: params.smtpSecurity,
                    authMethod: params.authMethod,
                    encryptedCredential: params.encryptedCredential,
                    credentialNonce: params.credentialNonce,
                    credentialAuthTag: params.credentialAuthTag,
                    encryptionKeyVersion: params.encryptionKeyVersion,
                    status: 'ACTIVE',
                    configurationVersion: nextVersion,
                    verifiedAt: params.verifiedAt,
                    activatedAt: now,
                    createdById: params.actorId,
                    updatedById: params.actorId
                }
            });

            await tx.systemSetting.upsert({
                where: { key: 'store.email' },
                update: { value: params.email },
                create: { key: 'store.email', value: params.email }
            });

            await tx.purchaseOrderEmailAccountAudit.create({
                data: {
                    accountId: created.id,
                    actorId: params.actorId,
                    action: 'ACTIVATE_ACCOUNT',
                    provider: params.provider,
                    previousEmail: currentActive?.email ?? null,
                    newEmail: params.email,
                    configurationVersion: nextVersion,
                    verificationStatus: 'VERIFIED_MAILBOX_AUTH',
                    activationStatus: 'ACTIVATED',
                    errorCode: null
                }
            });

            return created;
        }, { timeout: 15000 });
    },

    async updateActiveCredentialAtomically(params: {
        actorId: string;
        accountId: string;
        encryptedCredential: string;
        credentialNonce: string;
        credentialAuthTag: string;
        encryptionKeyVersion: number;
        verifiedAt: Date;
        expectedConfigurationVersion?: number;
    }): Promise<PurchaseOrderEmailAccount> {
        return prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('po-email-account-activation'))::text`;

            const currentActive = await tx.purchaseOrderEmailAccount.findFirst({
                where: { status: 'ACTIVE' },
                orderBy: { configurationVersion: 'desc' }
            });

            if (!currentActive || currentActive.id !== params.accountId) {
                throw new HttpError(
                    409,
                    'Tài khoản gửi email đang hoạt động đã thay đổi. Vui lòng tải lại trước khi cập nhật mật khẩu ứng dụng.',
                    'PO_EMAIL_ACCOUNT_VERSION_CONFLICT'
                );
            }

            if (
                params.expectedConfigurationVersion !== undefined &&
                params.expectedConfigurationVersion !== currentActive.configurationVersion
            ) {
                throw new HttpError(
                    409,
                    'Phiên bản cấu hình tài khoản gửi email đã thay đổi. Vui lòng tải lại và thử lại.',
                    'PO_EMAIL_ACCOUNT_VERSION_CONFLICT'
                );
            }

            const nextVersion = currentActive.configurationVersion + 1;
            const updated = await tx.purchaseOrderEmailAccount.update({
                where: { id: currentActive.id },
                data: {
                    encryptedCredential: params.encryptedCredential,
                    credentialNonce: params.credentialNonce,
                    credentialAuthTag: params.credentialAuthTag,
                    encryptionKeyVersion: params.encryptionKeyVersion,
                    configurationVersion: nextVersion,
                    verifiedAt: params.verifiedAt,
                    updatedById: params.actorId
                }
            });

            await tx.purchaseOrderEmailAccountAudit.create({
                data: {
                    accountId: updated.id,
                    actorId: params.actorId,
                    action: 'UPDATE_CREDENTIAL',
                    provider: updated.provider,
                    previousEmail: updated.email,
                    newEmail: updated.email,
                    configurationVersion: nextVersion,
                    verificationStatus: 'VERIFIED_MAILBOX_AUTH',
                    activationStatus: 'ACTIVATED',
                    errorCode: null
                }
            });

            return updated;
        }, { timeout: 15000 });
    },

    async readStoreEmail(tx?: Pick<DbClient, 'systemSetting'>): Promise<string> {
        const client = tx ?? prisma;
        const row = await client.systemSetting.findUnique({ where: { key: 'store.email' } });
        return row?.value ?? '';
    }
};
