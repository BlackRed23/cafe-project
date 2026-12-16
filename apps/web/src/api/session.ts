import type { User } from "../types/auth.types";

export const authMessage = {
  expired: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  outage: "Hệ thống đang tạm thời gián đoạn. Vui lòng thử lại.",
  network: "Không thể kết nối đến máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
  denied: "Bạn không có quyền thực hiện chức năng này.",
  disabled: "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ quản trị viên.",
  invalid: "Không thể xác minh thông tin tài khoản. Vui lòng thử lại.",
};

export function validUser(value: unknown): value is User {
  if (!value || typeof value !== "object") return false;
  const u = value as Partial<User>;
  return typeof u.id === "string" && !!u.id.trim() && typeof u.name === "string" &&
    typeof u.email === "string" && !!u.email.trim() &&
    ["ADMIN", "STAFF", "CUSTOMER", "USER"].some(role => role === u.role) &&
    (u.isActive === undefined || u.isActive === true) &&
    (u.is_active === undefined || u.is_active === true);
}

export const readToken = () => localStorage.getItem("access_token");
export const disabledMessage = (message: unknown) => message === "Tài khoản đã bị khóa.";
export const isPublicAuth = (url = "") =>
  /(?:^|\/)auth\/(login|register|google|forgot-password|reset-password)\/?(?:\?|$)/.test(url);

// Bind requests to the document's identity, including a logout/login with the same JWT.
const initialToken = readToken();
let generation = 0;
let leaving = false;
export const snapshot = () => ({ generation, token: initialToken });
export type Session = ReturnType<typeof snapshot>;
export const current = (s: Session) => !leaving && generation === s.generation && readToken() === s.token;

export function clearTransient() {
  localStorage.removeItem("admin_local_toasts");
  for (const key of Object.keys(sessionStorage)) {
    if (/^(auth:(history|floating):|floating_toasts$|cafe\.agent\.scanSessionId$|inventory_analysis_session:|sales-create-intent:)/.test(key))
      sessionStorage.removeItem(key);
  }
}

export function leaveSession() {
  leaving = true;
  generation++;
  clearTransient();
}

export function audit(event: string, endpoint: string, started: number, status: number, reason: string) {
  console.info({ event, endpoint, status, reason, result: event, requestId: crypto.randomUUID?.() ?? String(started),
    durationMs: Math.round(performance.now() - started) });
}
