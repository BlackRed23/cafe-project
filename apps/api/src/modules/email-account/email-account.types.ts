export type SupportedEmailProvider = 'GMAIL';
export type SupportedEmailAuthMethod = 'APP_PASSWORD';

export type ProviderSmtpPolicy = {
    provider: SupportedEmailProvider;
    label: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: 'STARTTLS';
    requireTLS: true;
    authMethods: readonly SupportedEmailAuthMethod[];
};

export const PROVIDER_ALLOWLIST: Record<SupportedEmailProvider, ProviderSmtpPolicy> = {
    GMAIL: {
        provider: 'GMAIL',
        label: 'Gmail (Google)',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecurity: 'STARTTLS',
        requireTLS: true,
        authMethods: ['APP_PASSWORD']
    }
};

export type EmailAccountMode = 'DYNAMIC_ACCOUNT' | 'LEGACY_ENV' | 'UNCONFIGURED';

export type SanitizedEmailAccountDto = {
    id: string;
    provider: SupportedEmailProvider;
    email: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: string;
    authMethod: SupportedEmailAuthMethod;
    status: 'UNCONFIGURED' | 'ACTIVE' | 'INACTIVE';
    hasCredential: boolean;
    configurationVersion: number;
    verifiedAt: string;
    activatedAt: string | null;
    updatedAt: string;
};

export type EmailAccountStatusResponse = {
    mode: EmailAccountMode;
    encryptionKeyConfigured: boolean;
    activeAccount: SanitizedEmailAccountDto | null;
    legacyStoreEmail: string | null;
    legacySmtpConfigured: boolean;
    supportedProviders: Array<{
        provider: SupportedEmailProvider;
        label: string;
        authMethods: readonly SupportedEmailAuthMethod[];
    }>;
};

export type EmailAccountVerifyResponse = {
    provider: SupportedEmailProvider;
    email: string;
    authMethod: SupportedEmailAuthMethod;
    smtpConnected: boolean;
    smtpAuthenticated: boolean;
    senderIdentityVerified: boolean;
    verificationBasis: 'AUTHENTICATED_MAILBOX_MATCH';
    eligibleForActivation: boolean;
    verificationProof: string;
    expiresAt: string;
};

export type EmailAccountAuditDto = {
    id: string;
    accountId: string | null;
    actorId: string;
    action: string;
    provider: string;
    previousEmail: string | null;
    newEmail: string | null;
    configurationVersion: number | null;
    verificationStatus: string;
    activationStatus: string;
    errorCode: string | null;
    createdAt: string;
};
