import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { authApi } from "../api/auth.api";
import { audit, authMessage, current, disabledMessage, leaveSession, readToken, snapshot, validUser } from "../api/session";
import type { AuthResponse, User } from "../types/auth.types";
import { schedulePageLoad } from "../utils/schedulePageLoad";
import { AuthContext } from "./AuthContextState";
import { Loading } from "../components/common/Loading";

type State =
  | { status: "initializing" | "verifying" | "anonymous" | "disabled" }
  | { status: "unavailable"; message: string }
  | { status: "authenticated"; user: User };

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<State>(() => ({ status: readToken() ? "initializing" : "anonymous" }));
  const flight = useRef<Promise<void> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const loginAttempt = useRef(0);
  const lastChallenge = useRef(0);
  const interrupted = useRef(false);
  const [owner] = useState(snapshot);

  const finish = useCallback((reason: "expired" | "disabled" | "logout") => {
    if (!current(owner)) return;
    if (reason === "logout") audit("AUTH_LOGOUT", "local", performance.now(), 0, reason);
    leaveSession();
    controller.current?.abort();
    localStorage.removeItem("user");
    localStorage.removeItem("access_token");
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key?.startsWith("checkout_draft_")) {
        localStorage.removeItem(key);
      }
    }
    if (reason === "disabled") {
      setState({ status: "disabled" });
    } else {
      setState({ status: "anonymous" });
      window.location.replace(reason === "expired" ? "/login?session=expired" : "/login");
    }
  }, [owner]);

  const verifySession = useCallback((background = false): Promise<void> => {
    if (flight.current) return flight.current;
    const session = owner;
    if (!session.token || !current(session)) return Promise.resolve();
    const abort = new AbortController();
    controller.current = abort;
    const active = () => current(session) && !abort.signal.aborted;
    // A business challenge does not revoke a previously verified identity.
    if (!background) setState({ status: "verifying" });
    const verify = async () => {
      for (let attempt = 0; attempt < 2 && active(); attempt++) {
        const started = performance.now();
        const log = (event: string, status: number, reason: string) =>
          audit(event, "/auth/me", started, status, reason);
        try {
          const { user } = await authApi.getMe(abort.signal);
          if (!active()) return;
          if (user?.isActive === false || user?.is_active === false) {
            log("AUTH_ACCOUNT_DISABLED", 200, "inactive");
            return finish("disabled");
          }
          if (!validUser(user)) throw new Error("INVALID_ME");
          localStorage.setItem("user", JSON.stringify(user));
          setState({ status: "authenticated", user });
          log(interrupted.current ? "AUTH_SESSION_RECOVERED" : "AUTH_SESSION_VERIFIED", 200, "verified");
          interrupted.current = false;
          return;
        } catch (error) {
          if (!active()) return;
          const response = axios.isAxiosError(error) ? error.response : undefined;
          const status = response?.status ?? 0;
          if (status === 401) {
            log("AUTH_SESSION_INVALID", status, "unauthorized");
            return finish("expired");
          }
          if (status === 403 && disabledMessage(response?.data?.message)) {
            log("AUTH_ACCOUNT_DISABLED", status, "inactive");
            return finish("disabled");
          }
          const network = axios.isAxiosError(error) && !response;
          const retry = Number(response?.headers?.["retry-after"] ?? 1);
          if (!attempt && (network || status === 429 || status >= 500) && retry <= 10 && !axios.isCancel(error)) {
            await new Promise<void>(resolve => {
              const id = setTimeout(resolve, Math.max(1, retry) * 1000);
              abort.signal.addEventListener("abort", () => { clearTimeout(id); resolve(); }, { once: true });
            });
            continue;
          }
          const message = status === 403 ? authMessage.denied : network ? authMessage.network :
            status ? authMessage.outage : authMessage.invalid;
          interrupted.current = true;
          log("AUTH_SESSION_TEMPORARILY_UNAVAILABLE", status, message);
          setState({ status: "unavailable", message });
        }
      }
    };
    flight.current = verify().finally(() => {
      if (controller.current === abort) flight.current = null;
    });
    return flight.current;
  }, [finish, owner]);

  const loadMe = useCallback(() => verifySession(), [verifySession]);

  useEffect(() => {
    const sync = () => {
      if (readToken() === owner.token) return;
      leaveSession();
      controller.current?.abort();
      setState({ status: "initializing" });
      window.location.reload();
    };
    const challenge = () => {
      if (flight.current) return;
      // A second business 401 is not a failed /me. Keep the verified identity.
      if (Date.now() - lastChallenge.current < 15000) return;
      lastChallenge.current = Date.now();
      void verifySession(true);
    };
    const disabled = () => finish("disabled");
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("auth:verify", challenge);
    window.addEventListener("auth:disabled", disabled);
    const cancel = schedulePageLoad(loadMe);
    return () => {
      cancel();
      controller.current?.abort();
      flight.current = null;
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("auth:verify", challenge);
      window.removeEventListener("auth:disabled", disabled);
    };
  }, [finish, loadMe, owner, verifySession]);

  const authenticate = async (kind: "login" | "google" | "register", send: () => Promise<AuthResponse>) => {
    const id = ++loginAttempt.current;
    const started = performance.now();
    const data = await send();
    if (id !== loginAttempt.current || !current(owner)) throw new axios.CanceledError();
    const token = data.accessToken || data.token;
    if (!validUser(data.user)) throw new Error(authMessage.invalid);
    if (kind === "register" && !token) {
      window.location.href = "/login?registered=true";
      return data.user;
    }
    if (typeof token !== "string" || !token.trim()) throw new Error(authMessage.invalid);
    localStorage.setItem("access_token", token);
    leaveSession();
    controller.current?.abort();
    localStorage.setItem("user", JSON.stringify(data.user));
    audit("AUTH_LOGIN_SUCCEEDED", "/auth/" + kind, started, 200, "accepted");
    const staff = data.user.role === "ADMIN" || data.user.role === "STAFF";
    if (kind !== "login") window.location.href = staff ? "/admin/dashboard" : "/";
    return data.user;
  };

  // Gate the entire private subtree before layouts, polls or role guards can mount.
  if (state.status === "initializing" || state.status === "verifying")
    return <Loading message="Đang xác minh phiên đăng nhập..." fullPage />;
  if (state.status === "disabled" || state.status === "unavailable")
    return <main className="mx-auto max-w-lg p-8 text-center" role="alert">
      <p>{state.status === "unavailable" ? state.message : authMessage.disabled}</p>
      {state.status === "unavailable" && <button className="m-4 underline" onClick={loadMe}>Thử lại</button>}
      {state.status === "disabled" ? <a href="/login">Đăng nhập</a> :
        <button className="m-4 underline" onClick={() => finish("logout")}>Đăng xuất</button>}
    </main>;

  const user = state.status === "authenticated" ? state.user : null;
  return <AuthContext.Provider key={user ? `${user.role}:${user.id}` : "guest"} value={{
    user, token: user ? owner.token : null, isAuthenticated: state.status === "authenticated",
    isAdmin: user?.role === "ADMIN", isStaff: user?.role === "STAFF", loading: false,
    login: payload => authenticate("login", () => authApi.login(payload)),
    register: async payload => { await authenticate("register", () => authApi.register(payload)); },
    loginWithGoogle: async access_token => { await authenticate("google", () => authApi.google({ access_token })); },
    logout: () => finish("logout"), loadMe,
  }}>{children}</AuthContext.Provider>;
};
