import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  QrCode,
  RefreshCw,
  ShoppingBag,
  XCircle,
} from "lucide-react";
import { paymentsApi, type OrderVietQrResponse } from "../../api/payments.api";
import { getOrderErrorMessage } from "../../api/orders.api";
import { formatCurrency } from "../../utils/formatCurrency";
import { Button } from "../../components/common/Button";
import { Loading } from "../../components/common/Loading";
import { useToast } from "../../contexts/ToastContext";

export interface VietQrPaymentPanelProps {
  orderId: string;
  onPaid?: (data: OrderVietQrResponse) => void;
  onExpired?: (data: OrderVietQrResponse) => void;
  onViewOrders?: () => void;
  compact?: boolean;
}

const POLL_INTERVAL_MS = 3000;

const formatCountdown = (totalSeconds: number): string => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
};

export const VietQrPaymentPanel: React.FC<VietQrPaymentPanelProps> = ({
  orderId,
  onPaid,
  onExpired,
  onViewOrders,
  compact = false,
}) => {
  const navigate = useNavigate();
  const toast = useToast();

  const [qrData, setQrData] = useState<OrderVietQrResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrImageError, setQrImageError] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  const paidNotifiedRef = useRef(false);
  const expiredNotifiedRef = useRef(false);
  const expireSyncTriggeredRef = useRef(false);
  const clockOffsetMsRef = useRef(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onPaidRef = useRef(onPaid);
  const onExpiredRef = useRef(onExpired);

  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  useEffect(() => {
    onExpiredRef.current = onExpired;
  }, [onExpired]);

  const syncCountdownFromResponse = useCallback((data: OrderVietQrResponse) => {
    if (data.serverNow) {
      const serverMs = new Date(data.serverNow).getTime();
      if (Number.isFinite(serverMs)) {
        clockOffsetMsRef.current = serverMs - Date.now();
      }
    }
    if (data.expiresAt) {
      const expiresMs = new Date(data.expiresAt).getTime();
      if (Number.isFinite(expiresMs)) {
        const nowSynced = Date.now() + clockOffsetMsRef.current;
        setRemainingSeconds(Math.max(0, Math.ceil((expiresMs - nowSynced) / 1000)));
        return;
      }
    }
    setRemainingSeconds(null);
  }, []);

  const shortOrderCode = `#${orderId.slice(-8).toUpperCase()}`;

  const scrollResultIntoView = useCallback(() => {
    if (!compact) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [compact]);

  const fetchVietQr = useCallback(
    async (mode: "initial" | "poll" | "manual") => {
      if (mode === "initial") {
        setIsLoading(true);
        setError(null);
      } else if (mode === "manual") {
        setIsChecking(true);
      }

      try {
        const data = await paymentsApi.getOrderVietQr(orderId);
        setQrData(data);
        setError(null);
        syncCountdownFromResponse(data);

        if (data.paymentStatus === "PAID") {
          if (!paidNotifiedRef.current) {
            paidNotifiedRef.current = true;
            toast.success(`Thanh toán thành công cho đơn ${shortOrderCode}!`);
            onPaidRef.current?.(data);
            scrollResultIntoView();
          }
        } else if (data.expired || data.orderStatus === "CANCELLED") {
          if (!expiredNotifiedRef.current) {
            expiredNotifiedRef.current = true;
            toast.warning(`Đã hết thời gian thanh toán cho đơn ${shortOrderCode}. Đơn hàng đã tự động hủy.`);
            onExpiredRef.current?.(data);
            scrollResultIntoView();
          }
        } else if (mode === "manual") {
          toast.info(
            "Chưa ghi nhận giao dịch mới. Vui lòng chờ vài giây sau khi chuyển khoản để hệ thống tự động xác nhận."
          );
        }
      } catch (err) {
        const message = getOrderErrorMessage(
          err,
          "Không thể tải thông tin chuyển khoản VietQR."
        );
        if (mode === "initial" || mode === "manual") {
          setError(message);
          if (mode === "manual") toast.error(message);
        }
      } finally {
        if (mode === "initial") setIsLoading(false);
        if (mode === "manual") setIsChecking(false);
      }
    },
    [orderId, shortOrderCode, scrollResultIntoView, syncCountdownFromResponse, toast]
  );

  useEffect(() => {
    paidNotifiedRef.current = false;
    expiredNotifiedRef.current = false;
    expireSyncTriggeredRef.current = false;
    let active = true;
    const loadInitial = async () => {
      try {
        const data = await paymentsApi.getOrderVietQr(orderId);
        if (!active) return;
        setQrImageError(false);
        setQrData(data);
        setError(null);
        syncCountdownFromResponse(data);

        if (data.paymentStatus === "PAID" && !paidNotifiedRef.current) {
          paidNotifiedRef.current = true;
          toast.success(`Thanh toán thành công cho đơn ${shortOrderCode}!`);
          onPaidRef.current?.(data);
        } else if ((data.expired || data.orderStatus === "CANCELLED") && !expiredNotifiedRef.current) {
          expiredNotifiedRef.current = true;
          onExpiredRef.current?.(data);
        }
      } catch (err) {
        if (!active) return;
        const message = getOrderErrorMessage(
          err,
          "Không thể tải thông tin chuyển khoản VietQR."
        );
        setError(message);
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadInitial();
    return () => {
      active = false;
    };
  }, [orderId, shortOrderCode, syncCountdownFromResponse, toast]);

  const qrPaymentStatus = qrData?.paymentStatus;
  const qrOrderStatus = qrData?.orderStatus;
  const qrExpired = qrData?.expired;
  const qrExpiresAt = qrData?.expiresAt;

  useEffect(() => {
    if (!qrPaymentStatus) return;
    if (
      qrPaymentStatus !== "PENDING" ||
      qrOrderStatus === "CANCELLED" ||
      qrExpired
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      fetchVietQr("poll");
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [qrPaymentStatus, qrOrderStatus, qrExpired, fetchVietQr]);

  useEffect(() => {
    if (!qrExpiresAt) return;
    if (
      qrPaymentStatus !== "PENDING" ||
      qrOrderStatus === "CANCELLED" ||
      qrExpired
    ) {
      return;
    }

    const expiresMs = new Date(qrExpiresAt).getTime();
    if (!Number.isFinite(expiresMs)) return;

    const tick = () => {
      const nowSynced = Date.now() + clockOffsetMsRef.current;
      const secsLeft = Math.max(0, Math.ceil((expiresMs - nowSynced) / 1000));
      setRemainingSeconds(secsLeft);
      if (secsLeft <= 0 && !expireSyncTriggeredRef.current) {
        expireSyncTriggeredRef.current = true;
        void fetchVietQr("poll");
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [qrExpiresAt, qrPaymentStatus, qrOrderStatus, qrExpired, fetchVietQr]);

  const handleCopy = async (fieldKey: string, label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(fieldKey);
      toast.success(`Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === fieldKey ? null : prev));
      }, 2000);
    } catch {
      toast.error(`Không thể sao chép ${label}. Vui lòng copy thủ công.`);
    }
  };

  const handleViewOrders = () => {
    if (onViewOrders) {
      onViewOrders();
    } else {
      navigate("/my-orders");
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-3xl border border-[var(--color-cafe-line)] bg-white p-8 shadow-sm">
        <Loading message="Đang tạo mã chuyển khoản VietQR..." />
      </div>
    );
  }

  if (error || !qrData) {
    return (
      <div className="rounded-3xl border border-[var(--color-cafe-line)] bg-white p-6 sm:p-8 shadow-lg space-y-5 font-sans">
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">
          <AlertCircle size={20} className="shrink-0 mt-0.5 text-rose-600" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold">Chưa thể hiển thị mã thanh toán VietQR</h3>
            <p className="text-xs leading-relaxed text-rose-700">
              {error || "Cấu hình VietQR hiện không khả dụng."}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-[var(--color-cafe-line)] bg-[var(--color-cafe-paper)] p-4 text-sm text-[var(--color-cafe-ink)] space-y-1.5">
          <p>
            Mã đơn hàng của bạn:{" "}
            <strong className="font-mono text-[var(--color-cafe-brand)]">{shortOrderCode}</strong>
          </p>
          <p className="text-xs text-[var(--color-cafe-muted)] leading-relaxed">
            Đơn hàng đã được ghi nhận trên hệ thống. Vui lòng thử tải lại hoặc liên hệ trực tiếp với quán kèm mã đơn{" "}
            <strong className="font-mono">{shortOrderCode}</strong> để được hỗ trợ thanh toán.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchVietQr("initial")}
            className="gap-1.5 border-[var(--color-cafe-line)] text-[var(--color-cafe-ink)] hover:bg-[var(--color-cafe-paper)]"
          >
            <RefreshCw size={14} />
            Thử lại
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleViewOrders}
            className="gap-1.5 bg-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand-hover)] text-white border-none transition-colors"
          >
            <ShoppingBag size={14} />
            Xem đơn hàng của tôi
          </Button>
        </div>
      </div>
    );
  }

  if (qrData.paymentStatus === "PAID") {
    const orderStatusLabel =
      qrData.orderStatus === "PROCESSING" || qrData.orderStatus === "CONFIRMED"
        ? "Đã xác nhận / Đang xử lý"
        : qrData.orderStatus === "PREPARING"
          ? "Đang pha chế"
          : qrData.orderStatus === "COMPLETED"
            ? "Hoàn thành"
            : qrData.orderStatus;

    return (
      <div
        ref={panelRef}
        className="rounded-3xl border-2 border-[var(--color-cafe-success)]/40 bg-white p-6 sm:p-10 shadow-xl text-center space-y-5 font-sans"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-[var(--color-cafe-success)]">
          <CheckCircle2 size={36} />
        </div>
        <div className="space-y-1.5">
          <span className="inline-block rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-[var(--color-cafe-success)]">
            Đã thanh toán
          </span>
          <h2 className="text-2xl font-extrabold text-[var(--color-cafe-ink)]">
            Thanh toán thành công!
          </h2>
          <p className="text-sm text-[var(--color-cafe-muted)] max-w-md mx-auto">
            Hệ thống đã xác nhận thanh toán{" "}
            <strong className="text-[var(--color-cafe-success)]">{formatCurrency(qrData.amount)}</strong>{" "}
            cho đơn hàng <strong className="font-mono text-[var(--color-cafe-ink)]">{shortOrderCode}</strong>.
          </p>
        </div>

        <div className="mx-auto max-w-sm rounded-2xl border border-[var(--color-cafe-line)] bg-[var(--color-cafe-paper)] px-4 py-3 text-xs space-y-1.5 text-left">
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-cafe-muted)]">Mã đơn hàng</span>
            <strong className="font-mono text-[var(--color-cafe-ink)]">{shortOrderCode}</strong>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-cafe-muted)]">Số tiền đã thanh toán</span>
            <strong className="text-[var(--color-cafe-success)]">{formatCurrency(qrData.amount)}</strong>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--color-cafe-muted)]">Trạng thái đơn</span>
            <strong className="text-[var(--color-cafe-ink)]">{orderStatusLabel}</strong>
          </div>
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <Button
            type="button"
            onClick={handleViewOrders}
            className="gap-2 bg-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand-hover)] text-white border-none px-6 py-3 transition-colors"
          >
            <ShoppingBag size={16} />
            Xem đơn hàng của tôi
          </Button>
          {!compact && (
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate("/products")}
              className="gap-2 border-[var(--color-cafe-line)] text-[var(--color-cafe-ink)] hover:bg-[var(--color-cafe-paper)] px-5 py-3 transition-colors"
            >
              Tiếp tục mua sắm
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (qrData.expired || qrData.orderStatus === "CANCELLED") {
    return (
      <div
        ref={panelRef}
        className="rounded-3xl border-2 border-rose-200 bg-white p-6 sm:p-10 shadow-xl text-center space-y-5 font-sans"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 text-rose-600">
          <XCircle size={36} />
        </div>
        <div className="space-y-1.5">
          <span className="inline-block rounded-full bg-rose-50 border border-rose-200 px-3 py-1 text-xs font-bold text-rose-700">
            Hết thời gian thanh toán
          </span>
          <h2 className="text-2xl font-extrabold text-[var(--color-cafe-ink)]">
            Đã hết thời gian thanh toán (5 phút)
          </h2>
          <p className="text-sm text-[var(--color-cafe-muted)] max-w-md mx-auto leading-relaxed">
            Đơn hàng <strong className="font-mono text-[var(--color-cafe-ink)]">{shortOrderCode}</strong> đã tự động hủy và hoàn trả lại tồn kho. Vui lòng không chuyển khoản cho mã đơn này.
          </p>
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <Button
            type="button"
            onClick={() => navigate("/products")}
            className="gap-2 bg-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand-hover)] text-white border-none px-6 py-3 transition-colors"
          >
            <ShoppingBag size={16} />
            Đặt đơn mới
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleViewOrders}
            className="gap-2 border-[var(--color-cafe-line)] text-[var(--color-cafe-ink)] hover:bg-[var(--color-cafe-paper)] px-5 py-3 transition-colors"
          >
            Xem đơn hàng của tôi
          </Button>
        </div>
      </div>
    );
  }

  const isUrgentCountdown = remainingSeconds !== null && remainingSeconds <= 60;

  const transferRows: Array<{
    key: string;
    label: string;
    displayValue: string;
    copyValue: string;
    highlight?: boolean;
    mono?: boolean;
  }> = [
    {
      key: "bankName",
      label: "Ngân hàng",
      displayValue: qrData.bankName,
      copyValue: qrData.bankName,
    },
    {
      key: "accountNumber",
      label: "Số tài khoản",
      displayValue: qrData.accountNumber,
      copyValue: qrData.accountNumber,
      mono: true,
    },
    {
      key: "accountName",
      label: "Chủ tài khoản",
      displayValue: qrData.accountName,
      copyValue: qrData.accountName,
    },
    {
      key: "amount",
      label: "Số tiền",
      displayValue: formatCurrency(qrData.amount),
      copyValue: String(qrData.amount),
      highlight: true,
    },
    {
      key: "memo",
      label: "Nội dung chuyển khoản",
      displayValue: qrData.memo,
      copyValue: qrData.memo,
      highlight: true,
      mono: true,
    },
  ];

  return (
    <div
      ref={panelRef}
      className={`rounded-3xl border border-[var(--color-cafe-line)] bg-white font-sans ${
        compact ? "p-4 sm:p-5 space-y-4" : "p-5 sm:p-6 shadow-xl space-y-5"
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--color-cafe-line)] pb-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[var(--color-cafe-brand)] text-white">
            <QrCode size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[var(--color-cafe-ink)]">
              Chuyển khoản VietQR · {shortOrderCode}
            </h2>
            <p className="text-xs text-[var(--color-cafe-muted)]">
              Quét mã QR hoặc chuyển khoản đúng nội dung để hệ thống tự động xác nhận.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          {remainingSeconds !== null && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold font-mono transition-colors ${
                isUrgentCountdown
                  ? "bg-rose-50 border-rose-300 text-rose-700"
                  : "bg-amber-50 border-amber-300 text-amber-900"
              }`}
              title="Thời gian còn lại để hoàn tất chuyển khoản"
            >
              <Clock size={13} />
              <span>Còn lại {formatCountdown(remainingSeconds)}</span>
            </div>
          )}
          <div className="inline-flex items-center gap-2 rounded-full bg-[var(--color-cafe-paper)] border border-[var(--color-cafe-line)] px-3 py-1 text-xs font-semibold text-[var(--color-cafe-brand)]">
            <span className="h-2 w-2 rounded-full bg-[var(--color-cafe-brand)] animate-pulse" />
            Đang chờ thanh toán
          </div>
        </div>
      </div>

      {/* Body Grid */}
      <div className="grid md:grid-cols-[240px_1fr] gap-5 items-start">
        {/* QR Column */}
        <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-[var(--color-cafe-line)] bg-[var(--color-cafe-paper)] p-4">
          {!qrImageError && qrData.src ? (
            <img
              src={qrData.src}
              alt={`Mã VietQR thanh toán đơn ${shortOrderCode}`}
              onError={() => setQrImageError(true)}
              className="w-full max-w-[210px] rounded-xl bg-white p-2 shadow-sm object-contain"
            />
          ) : (
            <div className="w-full rounded-xl border border-dashed border-[var(--color-cafe-line)] bg-white p-5 text-center text-xs text-[var(--color-cafe-muted)] space-y-1.5">
              <QrCode size={28} className="mx-auto text-[var(--color-cafe-brand)]/60" />
              <p className="font-semibold text-[var(--color-cafe-ink)]">Không tải được ảnh QR</p>
              <p>Vui lòng nhập thủ công thông tin chuyển khoản ở bên cạnh.</p>
            </div>
          )}
          <p className="text-[11px] text-center text-[var(--color-cafe-muted)] leading-relaxed">
            Mở ứng dụng ngân hàng bất kỳ, chọn <strong>Quét mã QR</strong> và xác nhận thanh toán.
          </p>
        </div>

        {/* Transfer Details Table */}
        <div className="space-y-4">
          <div className="overflow-hidden rounded-2xl border border-[var(--color-cafe-line)] divide-y divide-[var(--color-cafe-line)]/70 bg-white">
            {transferRows.map((row) => {
              const isCopied = copiedField === row.key;
              return (
                <div
                  key={row.key}
                  className={`flex items-center justify-between gap-3 px-4 py-3 ${
                    row.highlight ? "bg-[var(--color-cafe-paper)]" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-cafe-muted)]">
                      {row.label}
                    </p>
                    <p
                      className={`mt-0.5 text-sm break-all ${
                        row.mono ? "font-mono" : ""
                      } ${
                        row.highlight
                          ? "font-extrabold text-[var(--color-cafe-brand)]"
                          : "font-bold text-[var(--color-cafe-ink)]"
                      }`}
                    >
                      {row.displayValue}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(row.key, row.label.toLowerCase(), row.copyValue)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--color-cafe-line)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--color-cafe-ink)] hover:border-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-paper)] hover:text-[var(--color-cafe-brand)] transition-colors duration-150 cursor-pointer"
                  >
                    {isCopied ? <Check size={13} className="text-[var(--color-cafe-success)]" /> : <Copy size={13} />}
                    {isCopied ? "Đã chép" : "Sao chép"}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl bg-[var(--color-cafe-paper)] border border-[var(--color-cafe-line)] px-4 py-3 text-xs text-[var(--color-cafe-ink)] leading-relaxed">
            <strong>Lưu ý:</strong> Vui lòng giữ nguyên <strong>Nội dung chuyển khoản</strong> và đúng{" "}
            <strong>Số tiền</strong> để hệ thống tự động xác nhận trong vài giây.
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={isChecking}
              disabled={isChecking}
              onClick={() => fetchVietQr("manual")}
              className="gap-1.5 border-[var(--color-cafe-brand)]/40 text-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand)] hover:text-white transition-colors"
            >
              <RefreshCw size={14} className={isChecking ? "animate-spin" : ""} />
              Kiểm tra ngay
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleViewOrders}
              className="gap-1.5 text-[var(--color-cafe-muted)] border-[var(--color-cafe-line)] hover:bg-[var(--color-cafe-paper)] hover:text-[var(--color-cafe-ink)] transition-colors"
            >
              <ShoppingBag size={14} />
              Xem đơn hàng của tôi
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
