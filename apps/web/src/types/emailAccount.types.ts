export type SupportedEmailProvider = "GMAIL";
export type SupportedEmailAuthMethod = "APP_PASSWORD";
export type EmailAccountMode = "DYNAMIC_ACCOUNT" | "LEGACY_ENV" | "UNCONFIGURED";

export interface SanitizedEmailAccount {
  id: string;
  provider: SupportedEmailProvider;
  email: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: string;
  authMethod: SupportedEmailAuthMethod;
  status: "UNCONFIGURED" | "ACTIVE" | "INACTIVE";
  hasCredential: boolean;
  configurationVersion: number;
  verifiedAt: string;
  activatedAt: string | null;
  updatedAt: string;
}

export interface EmailAccountStatus {
  mode: EmailAccountMode;
  encryptionKeyConfigured: boolean;
  activeAccount: SanitizedEmailAccount | null;
  legacyStoreEmail: string | null;
  legacySmtpConfigured: boolean;
  supportedProviders: Array<{
    provider: SupportedEmailProvider;
    label: string;
    authMethods: SupportedEmailAuthMethod[];
  }>;
}

export interface EmailAccountVerifyResult {
  provider: SupportedEmailProvider;
  email: string;
  authMethod: SupportedEmailAuthMethod;
  smtpConnected: boolean;
  smtpAuthenticated: boolean;
  senderIdentityVerified: boolean;
  verificationBasis: "AUTHENTICATED_MAILBOX_MATCH";
  eligibleForActivation: boolean;
  verificationProof: string;
  expiresAt: string;
}

export interface EmailAccountAuditEntry {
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
}
