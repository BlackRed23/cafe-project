import axios from "axios";
import { authMessage, current, disabledMessage, isPublicAuth, snapshot, type Session } from "./session";

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
});

type ApiEnvelope<T> = {
  success?: boolean;
  message?: string;
  data?: T;
};

export function unwrapApiData<T = unknown>(payload: T | ApiEnvelope<T>): T {
  if (payload && typeof payload === "object" && "data" in payload) {
    return (payload as ApiEnvelope<T>).data as T;
  }

  return payload as T;
}

export function unwrapApiField<T = unknown>(payload: unknown, field: string): T {
  const data = unwrapApiData<unknown>(payload);

  if (data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, field)) {
    return Reflect.get(data, field) as T;
  }

  return data as T;
}

export function unwrapApiList<T = unknown>(payload: unknown, field: string): T[] {
  const value = unwrapApiField<T[] | T>(payload, field);
  return Array.isArray(value) ? value : [];
}

const owners = new WeakMap<object, Session>();
apiClient.interceptors.request.use((config) => {
  const owner = snapshot();
  if (!current(owner)) throw new axios.CanceledError("Session changed");
  owners.set(config, owner);
  const token = owner.token;

  if (token && !isPublicAuth(config.url)) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
}, (error) => { throw error; }, { synchronous: true });

apiClient.interceptors.response.use(
  (response) => {
    const owner = owners.get(response.config);
    if (owner && !current(owner)) throw new axios.CanceledError("Stale session");
    return response;
  },
  (error) => {
    const owner = owners.get(error.config);
    if (owner && !current(owner)) return Promise.reject(new axios.CanceledError("Stale session"));
    const status = error.response?.status;
    const url = error.config?.url;
    const disabled = status === 403 && disabledMessage(error.response?.data?.message);
    if (owner?.token && !isPublicAuth(url) && url !== "/auth/me" && !axios.isCancel(error) &&
        (status === 401 || disabled)) {
      window.dispatchEvent(new Event(disabled ? "auth:disabled" : "auth:verify"));
    }

    const message =
      (disabled && authMessage.disabled) ||
      (status === 403 && !isPublicAuth(url) && authMessage.denied) ||
      (status >= 500 && authMessage.outage) ||
      (axios.isAxiosError(error) && !error.response && !axios.isCancel(error) && authMessage.network) ||
      error.response?.data?.message ||
      error.response?.data?.error ||
      error.message ||
      "Đã có lỗi xảy ra. Vui lòng thử lại.";

    if (error && typeof error === "object") {
      (error as { friendlyMessage?: string }).friendlyMessage = message;
    }

    return Promise.reject(error);
  }
);

export function getErrorMessage(error: unknown): string {
  if (!error) return "Đã có lỗi xảy ra.";
  if (typeof error !== "object") return "Đã có lỗi xảy ra.";
  const candidate = error as { friendlyMessage?: unknown; response?: { data?: { message?: unknown; error?: unknown } }; message?: unknown };
  const messages = [candidate.friendlyMessage, candidate.response?.data?.message, candidate.response?.data?.error, candidate.message];
  return messages.find((message): message is string => typeof message === "string" && message.length > 0) ?? "Đã có lỗi xảy ra.";
}
