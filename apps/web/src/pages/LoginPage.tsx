import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useGoogleLogin, type TokenResponse } from "@react-oauth/google";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { Input } from "../components/common/Input";
import { Button } from "../components/common/Button";
import { getErrorMessage } from "../api/client";
import { AuthEditorial } from "../features/auth/AuthEditorial";

const describeLoginError = (error: unknown, google = false): string => {
  const message = getErrorMessage(error);
  const details = error && typeof error === "object"
    ? (error as { code?: string; response?: { status?: number } })
    : null;
  if (details?.code === "ERR_NETWORK" || /^(network error|failed to fetch|load failed)$/i.test(message)) {
    return "Không thể kết nối đến máy chủ. Vui lòng kiểm tra kết nối và thử lại sau.";
  }
  if (details?.code === "ECONNABORTED" || /timeout|timed out/i.test(message)) {
    return "Kết nối đến máy chủ đã quá thời gian chờ. Vui lòng thử lại sau.";
  }
  if (details?.response?.status === 401 || /invalid credentials|incorrect password/i.test(message)) {
    return google ? "Thông tin xác thực Google không hợp lệ hoặc đã hết hạn. Vui lòng chọn lại tài khoản Google." : "Email hoặc mật khẩu không chính xác.";
  }
  if (google && details?.response?.status === 403) {
    return "Tài khoản này chưa đủ điều kiện đăng nhập bằng Google. Vui lòng kiểm tra tài khoản đã liên kết và trạng thái hoạt động.";
  }
  if (google && details?.response?.status === 503) {
    return "Dịch vụ xác thực Google tạm thời không khả dụng. Vui lòng thử lại sau.";
  }
  if (details?.response?.status === 429) {
    return "Có quá nhiều yêu cầu đăng nhập. Vui lòng thử lại sau.";
  }
  if (details?.response?.status && details.response.status >= 500) {
    return "Máy chủ đang gặp sự cố. Vui lòng thử lại sau.";
  }
  return message || "Đăng nhập không thành công. Vui lòng thử lại.";
};
export const LoginPage: React.FC = () => {
  const { login, loginWithGoogle } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});

  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors: { email?: string; password?: string } = {};

    if (!email.trim()) {
      newErrors.email = "Email không được để trống";
    }
    if (!password.trim()) {
      newErrors.password = "Mật khẩu không được để trống";
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setErrors({});
    setIsLoading(true);

    try {
      const user = await login({ email, password });
      const returnUrl = location.state?.returnUrl;
      const home = user?.role === "ADMIN" || user?.role === "STAFF" ? "/admin/dashboard" : "/";
      const target = typeof returnUrl === "string" && /^\/(?![/\\])/.test(returnUrl) ? returnUrl : home;
      const destination = new URL(target, window.location.origin);
      window.location.replace(destination.origin === window.location.origin ? destination.href : home);
    } catch (err: unknown) {
      const errorMessage = describeLoginError(err);
      toast.error("Đăng nhập thất bại", errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = useGoogleLogin({
    onSuccess: async ({ access_token }: TokenResponse) => {
      setIsGoogleLoading(true);
      try {
        await loginWithGoogle(access_token);
        toast.success("Đăng nhập Google thành công.");
      } catch (err: unknown) {
        const errorMessage = describeLoginError(err, true);
        toast.error("Đăng nhập Google thất bại", errorMessage);
      } finally {
        setIsGoogleLoading(false);
      }
    },
    onError: () => {
      toast.error("Đăng nhập Google thất bại", "Không thể lấy quyền truy cập từ Google.");
    },
    scope: "openid email profile",
  });

  return (
    <AuthEditorial mode="login">

      {/* Form */}
      <form onSubmit={handleSubmit} className="auth-form" aria-busy={isLoading}>
        {location.search === "?session=expired" &&
          <p role="alert">Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.</p>}
        <Input
          label="Email"
          type="email"
          placeholder="name@domain.com"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />

        <Input
          label="Mật khẩu"
          type="password"
          placeholder="••••••"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />

        <Button type="submit" className="auth-submit" isLoading={isLoading}>
          {isLoading ? "Đang đăng nhập…" : "Đăng nhập"}
        </Button>
      </form>

      <div className="auth-divider">
        <div className="auth-divider-line" />
        <span className="auth-muted">Hoặc</span>
        <div className="auth-divider-line" />
      </div>

      <Button
        type="button"
        variant="secondary"
        className="auth-google"
        isLoading={isGoogleLoading}
        onClick={() => handleGoogleLogin()}
      >
        <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-sm font-bold text-slate-700">
          G
        </span>
        {isGoogleLoading ? "Đang kết nối…" : "Đăng nhập với Google"}
      </Button>

      <div className="auth-recovery">
        <Link to="/forgot-password" className="auth-link">
          Quên mật khẩu?
        </Link>
      </div>

      {/* Navigation to Register */}
      <p className="auth-switch">
        Chưa có tài khoản?{" "}
        <Link to="/register" className="auth-link">
          Đăng ký ngay
        </Link>
      </p>


    </AuthEditorial>
  );
};
