import { apiClient, unwrapApiData } from "./client";
import type {
  EmailAccountAuditEntry,
  EmailAccountStatus,
  EmailAccountVerifyResult,
  SanitizedEmailAccount,
  SupportedEmailAuthMethod,
  SupportedEmailProvider,
} from "../types/emailAccount.types";

export const emailAccountApi = {
  getStatus: async (): Promise<EmailAccountStatus> => {
    const response = await apiClient.get("/purchase-order-email-account");
    return unwrapApiData<EmailAccountStatus>(response.data);
  },

  verify: async (payload: {
    provider: SupportedEmailProvider;
    email: string;
    authMethod: SupportedEmailAuthMethod;
    credential: string;
  }): Promise<EmailAccountVerifyResult> => {
    const response = await apiClient.post("/purchase-order-email-account/verify", payload, {
      timeout: 30000,
    });
    return unwrapApiData<EmailAccountVerifyResult>(response.data);
  },

  activate: async (payload: {
    provider: SupportedEmailProvider;
    email: string;
    authMethod: SupportedEmailAuthMethod;
    credential: string;
    verificationProof?: string;
    expectedConfigurationVersion?: number;
  }): Promise<SanitizedEmailAccount> => {
    const response = await apiClient.post("/purchase-order-email-account/activate", payload, {
      timeout: 30000,
    });
    const data = unwrapApiData<{ account: SanitizedEmailAccount }>(response.data);
    return data.account;
  },

  updateCredential: async (payload: {
    credential: string;
    verificationProof?: string;
    expectedConfigurationVersion?: number;
  }): Promise<SanitizedEmailAccount> => {
    const response = await apiClient.patch("/purchase-order-email-account/credential", payload, {
      timeout: 30000,
    });
    const data = unwrapApiData<{ account: SanitizedEmailAccount }>(response.data);
    return data.account;
  },

  getHistory: async (): Promise<EmailAccountAuditEntry[]> => {
    const response = await apiClient.get("/purchase-order-email-account/history");
    const data = unwrapApiData<{ history: EmailAccountAuditEntry[] }>(response.data);
    return Array.isArray(data?.history) ? data.history : [];
  },
};
