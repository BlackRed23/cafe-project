import { isAxiosError } from "axios";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, KeyRound, Mail, RefreshCw, ShieldAlert } from "lucide-react";
import { emailAccountApi } from "../../api/emailAccount.api";
import { Button } from "../../components/common/Button";
import { useToast } from "../../contexts/ToastContext";
import type {
  EmailAccountAuditEntry,
  EmailAccountStatus,
  EmailAccountVerifyResult,
  SupportedEmailAuthMethod,
  SupportedEmailProvider,
} from "../../types/emailAccount.types";

type PanelMode = "view" | "change-account" | "update-credential";

const formatTimestamp = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
};

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return fallback;
};

const actionLabel = (action: string): string => {
  switch (action) {
    case "ACTIVATE_ACCOUNT":
      return "Kích hoạt tài khoản gửi email";
    case "UPDATE_CREDENTIAL":
      return "Cập nhật mật khẩu ứng dụng";
    case "VERIFY_CONNECTION":
      return "Kiểm tra kết nối SMTP";
    default:
      return action;
  }
};

export const PurchaseOrderEmailAccountPanel: React.FC<{
  sectionId?: string;
  onStatusLoaded?: (status: EmailAccountStatus) => void;
  onAccountActivated?: (email: string) => void;
}> = ({ sectionId = "po-email-account-panel", onStatusLoaded, onAccountActivated }) => {
  const toast = useToast();
  const [status, setStatus] = useState<EmailAccountStatus | null>(null);
  const [history, setHistory] = useState<EmailAccountAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [panelMode, setPanelMode] = useState<PanelMode>("view");
  const [provider, setProvider] = useState<SupportedEmailProvider>("GMAIL");
  const [authMethod, setAuthMethod] = useState<SupportedEmailAuthMethod>("APP_PASSWORD");
  const [email, setEmail] = useState("");
  const [credential, setCredential] = useState("");
  const [verifyResult, setVerifyResult] = useState<EmailAccountVerifyResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [activating, setActivating] = useState(false);
  const [formError, setFormError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const submitLock = useRef(false);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [nextStatus, nextHistory] = await Promise.all([
        emailAccountApi.getStatus(),
        emailAccountApi.getHistory().catch(() => []),
      ]);
      setStatus(nextStatus);
      setHistory(nextHistory);
      onStatusLoaded?.(nextStatus);
    } catch (error) {
      toast.error("Lỗi", getErrorMessage(error, "Không thể tải cấu hình tài khoản gửi email đặt hàng."));
    } finally {
      setLoading(false);
    }
  }, [onStatusLoaded, toast]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return loadData();
    });
    return () => {
      active = false;
    };
  }, [loadData]);

  const resetForm = () => {
    setPanelMode("view");
    setEmail("");
    setCredential("");
    setVerifyResult(null);
    setFormError("");
  };

  const openChangeAccount = () => {
    setProvider("GMAIL");
    setAuthMethod("APP_PASSWORD");
    setEmail(status?.activeAccount?.email ?? status?.legacyStoreEmail ?? "");
    setCredential("");
    setVerifyResult(null);
    setFormError("");
    setPanelMode("change-account");
  };

  const openUpdateCredential = () => {
    if (!status?.activeAccount) return;
    setProvider(status.activeAccount.provider);
    setAuthMethod(status.activeAccount.authMethod);
    setEmail(status.activeAccount.email);
    setCredential("");
    setVerifyResult(null);
    setFormError("");
    setPanelMode("update-credential");
  };

  const handleVerify = async () => {
    if (submitLock.current || verifying || activating) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !credential.trim()) {
      setFormError("Vui lòng nhập đầy đủ địa chỉ email và mật khẩu ứng dụng.");
      return;
    }

    submitLock.current = true;
    setVerifying(true);
    setFormError("");
    setVerifyResult(null);

    try {
      const result = await emailAccountApi.verify({
        provider,
        email: trimmedEmail,
        authMethod,
        credential,
      });
      setVerifyResult(result);
      toast.success("Kiểm tra kết nối thành công", "Đã xác thực tài khoản SMTP. Nhấn Lưu và kích hoạt để áp dụng.");
    } catch (error) {
      const message = getErrorMessage(error, "Không thể kiểm tra kết nối SMTP.");
      setFormError(message);
      toast.error("Kiểm tra kết nối thất bại", message);
    } finally {
      setVerifying(false);
      submitLock.current = false;
    }
  };

  const handleActivate = async () => {
    if (submitLock.current || verifying || activating) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !credential.trim()) {
      setFormError("Vui lòng nhập đầy đủ địa chỉ email và mật khẩu ứng dụng.");
      return;
    }

    submitLock.current = true;
    setActivating(true);
    setFormError("");

    try {
      const activated =
        panelMode === "update-credential"
          ? await emailAccountApi.updateCredential({
              credential,
              verificationProof: verifyResult?.verificationProof,
              expectedConfigurationVersion: status?.activeAccount?.configurationVersion,
            })
          : await emailAccountApi.activate({
              provider,
              email: trimmedEmail,
              authMethod,
              credential,
              verificationProof: verifyResult?.verificationProof,
              expectedConfigurationVersion: status?.activeAccount?.configurationVersion ?? 0,
            });

      setCredential("");
      setVerifyResult(null);
      setPanelMode("view");
      toast.success(
        panelMode === "update-credential"
          ? "Đã cập nhật mật khẩu ứng dụng cho tài khoản gửi email."
          : "Đã lưu và kích hoạt tài khoản gửi email đặt hàng mới."
      );
      onAccountActivated?.(activated.email);
      await loadData();
    } catch (error) {
      const message = getErrorMessage(
        error,
        "Không thể kích hoạt tài khoản mới. Tài khoản hiện tại vẫn được giữ nguyên."
      );
      setFormError(message);
      toast.error("Kích hoạt thất bại", message);
    } finally {
      setActivating(false);
      submitLock.current = false;
    }
  };

  const busy = verifying || activating;
  const modeLabel =
    status?.mode === "DYNAMIC_ACCOUNT"
      ? "Đang hoạt động (Tài khoản động)"
      : status?.mode === "LEGACY_ENV"
        ? "Đang dùng cấu hình môi trường (.env)"
        : "Chưa cấu hình";

  return (
    <section id={sectionId} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-amber-50 p-2.5 text-amber-800">
            <Mail size={18} />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Tài khoản gửi email đặt hàng</h2>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {panelMode === "view" && (
            <>
              <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadData()}>
                <RefreshCw size={14} className="mr-1.5" />
                Tải lại
              </Button>
              {status?.activeAccount && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loading || !status.encryptionKeyConfigured}
                  onClick={openUpdateCredential}
                >
                  <KeyRound size={14} className="mr-1.5" />
                  Đổi mật khẩu ứng dụng
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={loading || !status?.encryptionKeyConfigured}
                onClick={openChangeAccount}
              >
                Thay đổi tài khoản gửi email
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-4 px-5 py-4 text-sm text-slate-800">
        {loading && !status ? (
          <p className="text-slate-500">Đang tải thông tin tài khoản gửi email...</p>
        ) : status ? (
          <>
            {!status.encryptionKeyConfigured && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
              >
                <ShieldAlert size={16} className="mt-0.5 shrink-0 text-amber-700" />
                <span>
                  Máy chủ chưa cấu hình khóa mã hóa (<code>PO_EMAIL_CREDENTIAL_ENCRYPTION_KEY</code>). Chức năng kích
                  hoạt tài khoản gửi email động đang tạm khóa để bảo vệ thông tin xác thực.
                </span>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-100 bg-[var(--admin-paper)] p-3">
                <span className="block text-xs font-semibold text-slate-500">Tài khoản đang hoạt động</span>
                <strong className="mt-1 block break-all text-slate-900">
                  {status.activeAccount?.email ?? status.legacyStoreEmail ?? "Chưa cấu hình"}
                </strong>
              </div>
              <div className="rounded-xl border border-slate-100 bg-[var(--admin-paper)] p-3">
                <span className="block text-xs font-semibold text-slate-500">Nhà cung cấp</span>
                <strong className="mt-1 block text-slate-900">
                  {status.activeAccount
                    ? status.supportedProviders.find((p) => p.provider === status.activeAccount?.provider)?.label ??
                      status.activeAccount.provider
                    : status.mode === "LEGACY_ENV"
                      ? "SMTP (.env)"
                      : "—"}
                </strong>
              </div>
              <div className="rounded-xl border border-slate-100 bg-[var(--admin-paper)] p-3">
                <span className="block text-xs font-semibold text-slate-500">Trạng thái cấu hình</span>
                <strong className="mt-1 block text-slate-900">{modeLabel}</strong>
              </div>
              <div className="rounded-xl border border-slate-100 bg-[var(--admin-paper)] p-3">
                <span className="block text-xs font-semibold text-slate-500">Xác minh / Cập nhật</span>
                <strong className="mt-1 block text-xs text-slate-800">
                  {status.activeAccount
                    ? `${formatTimestamp(status.activeAccount.verifiedAt)} (v${status.activeAccount.configurationVersion})`
                    : "Chưa có"}
                </strong>
              </div>
            </div>

            {panelMode !== "view" && (
              <div className="space-y-4 rounded-xl border border-slate-200 bg-[var(--admin-paper)] p-4">
                <h3 className="text-sm font-bold text-slate-900">
                  {panelMode === "update-credential"
                    ? "Cập nhật mật khẩu ứng dụng"
                    : "Kết nối tài khoản gửi email đặt hàng mới"}
                </h3>

                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="po-email-provider" className="mb-1 block text-xs font-bold text-slate-700">
                      Nhà cung cấp email
                    </label>
                    <select
                      id="po-email-provider"
                      value={provider}
                      disabled={busy || panelMode === "update-credential"}
                      onChange={(event) => {
                        setProvider(event.target.value as SupportedEmailProvider);
                        setVerifyResult(null);
                        setFormError("");
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:border-amber-700 focus:ring-4 focus:ring-amber-700/10 disabled:bg-slate-100"
                    >
                      {status.supportedProviders.map((item) => (
                        <option key={item.provider} value={item.provider}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="po-email-auth-method" className="mb-1 block text-xs font-bold text-slate-700">
                      Phương thức xác thực
                    </label>
                    <select
                      id="po-email-auth-method"
                      value={authMethod}
                      disabled={busy || panelMode === "update-credential"}
                      onChange={(event) => {
                        setAuthMethod(event.target.value as SupportedEmailAuthMethod);
                        setVerifyResult(null);
                        setFormError("");
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:border-amber-700 focus:ring-4 focus:ring-amber-700/10 disabled:bg-slate-100"
                    >
                      <option value="APP_PASSWORD">Mật khẩu ứng dụng (App Password)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="po-email-address" className="mb-1 block text-xs font-bold text-slate-700">
                      Email tài khoản
                    </label>
                    <input
                      id="po-email-address"
                      type="email"
                      autoComplete="off"
                      maxLength={254}
                      value={email}
                      disabled={busy || panelMode === "update-credential"}
                      onChange={(event) => {
                        setEmail(event.target.value);
                        setVerifyResult(null);
                        setFormError("");
                      }}
                      placeholder="Ví dụ: donhang@gmail.com"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:border-amber-700 focus:ring-4 focus:ring-amber-700/10 disabled:bg-slate-100"
                    />
                  </div>

                  <div>
                    <label htmlFor="po-email-credential" className="mb-1 block text-xs font-bold text-slate-700">
                      Mật khẩu ứng dụng
                    </label>
                    <input
                      id="po-email-credential"
                      type="password"
                      autoComplete="new-password"
                      maxLength={512}
                      value={credential}
                      disabled={busy}
                      onChange={(event) => {
                        setCredential(event.target.value);
                        setVerifyResult(null);
                        setFormError("");
                      }}
                      placeholder="Nhập mật khẩu ứng dụng 16 ký tự"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none focus:border-amber-700 focus:ring-4 focus:ring-amber-700/10 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                {verifyResult && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
                  >
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-700" />
                    <span>
                      Kết nối SMTP và xác thực hộp thư <strong>{verifyResult.email}</strong> thành công. Phiên xác minh
                      có hiệu lực đến {formatTimestamp(verifyResult.expiresAt)}.
                    </span>
                  </div>
                )}

                {formError && (
                  <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                    {formError}
                  </p>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={resetForm}>
                    Hủy
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={verifying}
                    disabled={busy || !email.trim() || !credential.trim()}
                    onClick={() => void handleVerify()}
                  >
                    {verifying ? "Đang kiểm tra..." : "Kiểm tra kết nối"}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    isLoading={activating}
                    disabled={busy || !verifyResult?.eligibleForActivation || !status.encryptionKeyConfigured}
                    onClick={() => void handleActivate()}
                  >
                    {activating ? "Đang kích hoạt..." : "Lưu và kích hoạt"}
                  </Button>
                </div>
              </div>
            )}

            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className="text-xs font-semibold text-[var(--admin-primary)] hover:underline"
              >
                {showHistory ? "Ẩn lịch sử thay đổi tài khoản" : `Xem lịch sử thay đổi tài khoản (${history.length})`}
              </button>
              {showHistory && (
                <div className="mt-3 overflow-x-auto">
                  {history.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có lịch sử thay đổi tài khoản gửi email.</p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 pr-3">Thời điểm</th>
                          <th className="py-2 pr-3">Hành động</th>
                          <th className="py-2 pr-3">Email trước → sau</th>
                          <th className="py-2 pr-3">Phiên bản</th>
                          <th className="py-2">Kết quả</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {history.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-2 pr-3 whitespace-nowrap">{formatTimestamp(entry.createdAt)}</td>
                            <td className="py-2 pr-3">{actionLabel(entry.action)}</td>
                            <td className="py-2 pr-3">
                              {entry.previousEmail || "—"} → {entry.newEmail || "—"}
                            </td>
                            <td className="py-2 pr-3">
                              {entry.configurationVersion !== null ? `v${entry.configurationVersion}` : "—"}
                            </td>
                            <td className="py-2">
                              {entry.activationStatus}
                              {entry.errorCode ? ` (${entry.errorCode})` : ""}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
};
