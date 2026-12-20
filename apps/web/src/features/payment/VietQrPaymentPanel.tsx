import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  QrCode,
  RefreshCw,
  ShoppingBag,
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
  onViewOrders?: () => void;
  compact?: boolean;
}

const POLL_INTERVAL_MS = 4000;

export const VietQrPaymentPanel: React.FC<VietQrPaymentPanelProps> = ({
  orderId,
  onPaid,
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

  const paidNotifiedRef = useRef(false);
  const onPaidRef = useRef(onPaid);

  useEffect(() => {
    onPaidRef.current = onPaid;
  }, [onPaid]);

  const shortOrderCode = `#${orderId.slice(-8).toUpperCase()}`;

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

        if (data.paymentStatus === "PAID") {
          if (!paidNotifiedRef.current) {
            paidNotifiedRef.current = true;
            toast.success("Thanh toán thành công!");
            onPaidRef.current?.(data);
          }
        } else if (mode === "manual") {
          toast.info("Hệ thống chưa ghi nhận giao dịch mới. Vui lòng thử lại sau ít giây.");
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
    [orderId, toast]
  );

  useEffect(() => {
    paidNotifiedRef.current = false;
    let active = true;
    const loadInitial = async () => {
      try {
        const data = await paymentsApi.getOrderVietQr(orderId);
        if (!active) return;
        setQrImageError(false);
        setQrData(data);
        setError(null);

        if (data.paymentStatus === "PAID" && !paidNotifiedRef.current) {
          paidNotifiedRef.current = true;
          toast.success("Thanh toán thành công!");
          onPaidRef.current?.(data);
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
  }, [orderId, toast]);

  useEffect(() => {
    if (!qrData) return;
    if (qrData.paymentStatus !== "PENDING" || qrData.orderStatus === "CANCELLED") {
      return;
    }

    const timer = window.setInterval(() => {
      fetchVietQr("poll");
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [qrData, fetchVietQr]);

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
      <div className="rounded-3xl border border-amber-900/10 bg-white p-8 shadow-sm">
        <Loading message="Đang tạo mã chuyển khoản VietQR..." />
      </div>
    );
  }

  if (error || !qrData) {
    return (
      <div className="rounded-3xl border border-amber-900/10 bg-white p-6 sm:p-8 shadow-lg space-y-5 font-sans">
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">
          <AlertCircle size={20} className="shrink-0 mt-0.5 text-rose-600" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold">Chưa thể hiển thị mã thanh toán VietQR</h3>
            <p className="text-xs leading-relaxed text-rose-700">
              {error || "Cấu hình VietQR hiện không khả dụng."}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-900/10 bg-[#faf6f0] p-4 text-sm text-slate-700 space-y-1.5">
          <p>
            Mã đơn hàng của bạn:{" "}
            <strong className="font-mono text-amber-900">{shortOrderCode}</strong>
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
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
            className="gap-1.5"
          >
            <RefreshCw size={14} />
            Thử lại
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleViewOrders}
            className="gap-1.5 bg-amber-800 hover:bg-amber-900 text-white border-none"
          >
            <ShoppingBag size={14} />
            Xem đơn hàng của tôi
          </Button>
        </div>
      </div>
    );
  }

  if (qrData.paymentStatus === "PAID") {
    return (
      <div className="rounded-3xl border border-emerald-200 bg-white p-6 sm:p-10 shadow-xl text-center space-y-5 font-sans">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
          <CheckCircle2 size={36} />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-2xl font-extrabold text-slate-900">
            Thanh toán thành công!
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Hệ thống đã xác nhận thanh toán{" "}
            <strong className="text-emerald-700">{formatCurrency(qrData.amount)}</strong>{" "}
            cho đơn hàng <strong className="font-mono">{shortOrderCode}</strong>.
          </p>
        </div>
        <div className="pt-2 flex justify-center">
          <Button
            type="button"
            onClick={handleViewOrders}
            className="gap-2 bg-amber-800 hover:bg-amber-900 text-white border-none px-6 py-3"
          >
            <ShoppingBag size={16} />
            Xem đơn hàng của tôi
          </Button>
        </div>
      </div>
    );
  }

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
      className={`rounded-3xl border border-amber-900/10 bg-white font-sans ${
        compact ? "p-4 sm:p-5 space-y-5" : "p-6 sm:p-8 shadow-xl space-y-6"
      }`}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-amber-900/10 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1e130e] text-[#c49b76]">
            <QrCode size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Chuyển khoản VietQR · {shortOrderCode}
            </h2>
            <p className="text-xs text-slate-500">
              Quét mã QR hoặc chuyển khoản đúng nội dung để hệ thống tự động xác nhận.
            </p>
          </div>
        </div>
        <div className="inline-flex items-center gap-2 self-start sm:self-center rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-semibold text-amber-800">
          <span className="h-2 w-2 rounded-full bg-amber-600 animate-pulse" />
          Đang chờ thanh toán
        </div>
      </div>

      {/* Body Grid */}
      <div className="grid md:grid-cols-[260px_1fr] gap-6 items-start">
        {/* QR Column */}
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-amber-900/10 bg-[#faf6f0] p-4">
          {!qrImageError ? (
            <img
              src={qrData.src}
              alt={`Mã VietQR thanh toán đơn ${shortOrderCode}`}
              onError={() => setQrImageError(true)}
              className="w-full max-w-[220px] rounded-xl bg-white p-2 shadow-sm object-contain"
            />
          ) : (
            <div className="w-full rounded-xl border border-dashed border-amber-800/30 bg-white p-5 text-center text-xs text-slate-600 space-y-1.5">
              <QrCode size={28} className="mx-auto text-amber-700/60" />
              <p className="font-semibold text-slate-700">Không tải được ảnh QR</p>
              <p>Vui lòng nhập thủ công thông tin chuyển khoản ở bên cạnh.</p>
            </div>
          )}
          <p className="text-[11px] text-center text-slate-500 leading-relaxed">
            Mở ứng dụng ngân hàng bất kỳ, chọn <strong>Quét mã QR</strong> và xác nhận thanh toán.
          </p>
        </div>

        {/* Transfer Details Table */}
        <div className="space-y-4">
          <div className="overflow-hidden rounded-2xl border border-amber-900/10 divide-y divide-amber-900/10 bg-white">
            {transferRows.map((row) => {
              const isCopied = copiedField === row.key;
              return (
                <div
                  key={row.key}
                  className={`flex items-center justify-between gap-3 px-4 py-3 ${
                    row.highlight ? "bg-amber-50/50" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {row.label}
                    </p>
                    <p
                      className={`mt-0.5 text-sm break-all ${
                        row.mono ? "font-mono" : ""
                      } ${
                        row.highlight
                          ? "font-extrabold text-amber-900"
                          : "font-bold text-slate-800"
                      }`}
                    >
                      {row.displayValue}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(row.key, row.label.toLowerCase(), row.copyValue)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-900/15 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-50 transition-colors"
                  >
                    {isCopied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                    {isCopied ? "Đã chép" : "Sao chép"}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200/70 px-4 py-3 text-xs text-amber-900 leading-relaxed">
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
              className="gap-1.5 border-amber-800/30 text-amber-900 hover:bg-amber-50"
            >
              <RefreshCw size={14} className={isChecking ? "animate-spin" : ""} />
              Kiểm tra ngay
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleViewOrders}
              className="gap-1.5 text-slate-600 border-slate-200 hover:bg-slate-50"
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
