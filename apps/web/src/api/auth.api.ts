import { apiClient, unwrapApiData } from "./client";
import type { ForgotPasswordPayload, GoogleAuthPayload, LoginPayload, RegisterPayload, ResetPasswordPayload, AuthResponse } from "../types/auth.types";

export const authApi = {
  login: async (payload: LoginPayload): Promise<AuthResponse> => {
    const response = await apiClient.post<AuthResponse>("/auth/login", payload);
    return unwrapApiData<AuthResponse>(response.data);
  },

  register: async (payload: RegisterPayload): Promise<AuthResponse> => {
    const response = await apiClient.post<AuthResponse>("/auth/register", payload);
    return unwrapApiData<AuthResponse>(response.data);
  },

  google: async (payload: GoogleAuthPayload): Promise<AuthResponse> => {
    const response = await apiClient.post<AuthResponse>("/auth/google", payload);
    return unwrapApiData<AuthResponse>(response.data);
  },

  getMe: async (signal?: AbortSignal): Promise<AuthResponse> => {
    const response = await apiClient.get<AuthResponse["user"]>("/auth/me", { signal, timeout: 10000 });
    if (response.status !== 200 || (response.data && typeof response.data === "object" &&
        "success" in response.data && response.data.success !== true)) throw new Error("INVALID_ME");
    return { user: unwrapApiData<AuthResponse["user"]>(response.data) };
  },

  changePassword: async (payload: { currentPassword: string; newPassword: string }): Promise<void> => {
    await apiClient.patch("/auth/change-password", payload);
  },

  forgotPassword: async (payload: ForgotPasswordPayload): Promise<void> => {
    await apiClient.post("/auth/forgot-password", payload);
  },

  resetPassword: async (payload: ResetPasswordPayload): Promise<void> => {
    await apiClient.post("/auth/reset-password", payload);
  },
};
