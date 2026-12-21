import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  MapPin,
  Navigation,
  PackageCheck,
  Phone,
  RefreshCw,
  RotateCcw,
  Truck,
  XCircle,
} from "lucide-react";
import {
  createShipmentRequestId,
  getShipmentErrorMessage,
  shipmentsApi,
} from "../../api/shipments.api";
import { Alert } from "../../components/common/Alert";
import { Loading } from "../../components/common/Loading";
import { Modal } from "../../components/common/Modal";
import { useToast } from "../../contexts/ToastContext";
import { getShipmentStatusTone } from "../../features/shipment/shipment.utils";
import {
  SHIPMENT_STATUS_LABELS,
  type Shipment,
  type ShipmentStatus,
} from "../../types/shipment.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";

const MAX_DELIVERY_ATTEMPTS = 3;

const ACTIVE_COURIER_STATUSES = new Set<ShipmentStatus>([
  "ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "DELIVERY_FAILED",
  "RETURNING",
]);

const QUICK_FAIL_REASONS = [
  "Khách không nghe máy",
  "Khách hẹn giao lại sau",
  "Sai địa chỉ / không tìm thấy địa chỉ",
  "Khách từ chối nhận hàng",
];

type FilterTab = "active" | "all" | "delivered" | "returned";

export const CourierShipmentsPage = () => {
  const toast = useToast();

  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filterTab, setFilterTab] = useState<FilterTab>("active");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Fail modal (requires reason)
  const [failTarget, setFailTarget] = useState<Shipment | null>(null);
  const [failReason, setFailReason] = useState("");

  // Deliver confirmation modal (especially for COD collection)
  const [deliverTarget, setDeliverTarget] = useState<Shipment | null>(null);

  // Return confirmation modal
  const [returnTarget, setReturnTarget] = useState<{
    shipment: Shipment;
    toStatus: "RETURNING" | "RETURNED";
  } | null>(null);
  const [returnReason, setReturnReason] = useState("");

  const loadShipments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const rows = await shipmentsApi.getMyShipments();
      setShipments(rows);
    } catch (e) {
      setError(getShipmentErrorMessage(e, "Không thể tải danh sách đơn giao của bạn."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const fetchShipments = async () => {
      try {
        const rows = await shipmentsApi.getMyShipments();
        if (!active) return;
        setShipments(rows);
        setError("");
      } catch (e) {
        if (!active) return;
        setError(getShipmentErrorMessage(e, "Không thể tải danh sách đơn giao của bạn."));
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchShipments();
    return () => {
      active = false;
    };
  }, []);

  const stats = useMemo(() => {
    let activeCount = 0;
    let deliveredCount = 0;
    let pendingCod = 0;
    let collectedUnsettledCod = 0;

    for (const s of shipments) {
      if (ACTIVE_COURIER_STATUSES.has(s.status)) {
        activeCount += 1;
        if (s.codAmount > 0 && !s.codCollectedAt) {
          pendingCod += s.codAmount;
        }
      }
      if (s.status === "DELIVERED") {
        deliveredCount += 1;
      }
      if (s.codCollectedAt && !s.codSettledAt && s.codAmount > 0) {
        collectedUnsettledCod += s.codAmount;
      }
    }

    return { activeCount, deliveredCount, pendingCod, collectedUnsettledCod };
  }, [shipments]);

  const visibleShipments = useMemo(() => {
    switch (filterTab) {
      case "active":
        return shipments.filter((s) => ACTIVE_COURIER_STATUSES.has(s.status));
      case "delivered":
        return shipments.filter((s) => s.status === "DELIVERED");
      case "returned":
        return shipments.filter(
          (s) => s.status === "RETURNING" || s.status === "RETURNED",
        );
      default:
        return shipments;
    }
  }, [shipments, filterTab]);

  const runTransition = async (
    shipment: Shipment,
    toStatus: ShipmentStatus,
    options?: { reason?: string; failedReason?: string },
  ) => {
    setBusyId(shipment.id);
    try {
      const result = await shipmentsApi.transitionShipment(shipment.id, {
        toStatus,
        requestId: createShipmentRequestId(`courier-${toStatus.toLowerCase()}`),
        expectedVersion: shipment.version,
        reason: options?.reason,
        failedReason: options?.failedReason,
      });

      if (toStatus === "DELIVERED" && result.codPaymentUpdated) {
        toast.success(
          `Giao thành công! Đã ghi nhận thu hộ COD ${formatCurrency(shipment.codAmount)}.`,
        );
      } else if (toStatus === "RETURNED" && result.refundSuggestion) {
        toast.success(
          "Đã xác nhận hoàn hàng và tạo gợi ý hoàn tiền cho đơn thanh toán online.",
        );
      } else {
        toast.success(`Đã chuyển trạng thái: ${SHIPMENT_STATUS_LABELS[toStatus]}.`);
      }

      await loadShipments();
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Không thể cập nhật trạng thái vận đơn."));
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        await loadShipments();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmFail = async () => {
    if (!failTarget) return;
    const trimmed = failReason.trim();
    if (!trimmed) {
      toast.error("Vui lòng nhập lý do giao thất bại.");
      return;
    }
    const target = failTarget;
    setFailTarget(null);
    setFailReason("");
    await runTransition(target, "DELIVERY_FAILED", {
      failedReason: trimmed,
      reason: trimmed,
    });
  };

  const handleConfirmDeliver = async () => {
    if (!deliverTarget) return;
    const target = deliverTarget;
    setDeliverTarget(null);
    await runTransition(target, "DELIVERED", {
      reason:
        target.codAmount > 0
          ? `Đã giao hàng và thu COD ${formatCurrency(target.codAmount)}`
          : "Đã giao hàng thành công",
    });
  };

  const handleConfirmReturn = async () => {
    if (!returnTarget) return;
    const { shipment, toStatus } = returnTarget;
    const reason =
      returnReason.trim() ||
      (toStatus === "RETURNING"
        ? "Shipper bắt đầu hoàn hàng về cửa hàng"
        : "Đã trả hàng hoàn về cửa hàng");
    setReturnTarget(null);
    setReturnReason("");
    await runTransition(shipment, toStatus, { reason });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-8">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--admin-accent)] m-0">
            Giao nhận nội bộ
          </p>
          <h1 className="text-xl font-bold text-[var(--admin-ink)] flex items-center gap-2 mt-0.5">
            <Truck className="h-5 w-5 text-[var(--admin-primary)]" />
            Đơn giao của tôi
          </h1>
          <p className="text-xs text-[var(--admin-muted)] mt-0.5">
            Cập nhật trạng thái lấy hàng, giao hàng và thu hộ COD theo thời gian thực.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadShipments()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-xs font-semibold text-[var(--admin-ink)] shadow-sm active:scale-95 hover:bg-[var(--admin-soft)] transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Làm mới
        </button>
      </div>

      {/* Mobile-first KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-3">
          <p className="text-[11px] font-medium text-[var(--admin-muted)]">Đang xử lý</p>
          <p className="mt-1 text-xl font-bold text-[var(--admin-ink)]">{stats.activeCount}</p>
        </div>
        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-3">
          <p className="text-[11px] font-medium text-[var(--admin-muted)]">Đã giao</p>
          <p className="mt-1 text-xl font-bold text-[var(--admin-primary)]">{stats.deliveredCount}</p>
        </div>
        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-3">
          <p className="text-[11px] font-medium text-[var(--admin-muted)]">COD cần thu</p>
          <p className="mt-1 text-base font-bold text-[var(--admin-accent)] truncate">
            {formatCurrency(stats.pendingCod)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-3">
          <p className="text-[11px] font-medium text-[var(--admin-muted)]">COD giữ chưa nộp</p>
          <p className="mt-1 text-base font-bold text-[var(--admin-ink)] truncate">
            {formatCurrency(stats.collectedUnsettledCod)}
          </p>
        </div>
      </div>

      {/* Filter Pills */}
      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        {(
          [
            ["active", `Cần giao (${stats.activeCount})`],
            ["delivered", `Đã giao (${stats.deliveredCount})`],
            ["returned", "Hoàn hàng"],
            ["all", `Tất cả (${shipments.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterTab(key)}
            className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer border ${
              filterTab === key
                ? "bg-[var(--admin-primary)] text-[var(--admin-on-primary)] border-[var(--admin-primary)]"
                : "bg-[var(--admin-panel)] text-[var(--admin-muted)] border-[var(--admin-line)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {loading ? (
        <Loading message="Đang tải đơn giao được gán..." />
      ) : visibleShipments.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <PackageCheck className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-700">
            Không có vận đơn nào trong mục này
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Khi quản trị viên gán đơn giao mới, vận đơn sẽ xuất hiện ngay tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleShipments.map((shipment) => {
            const isBusy = busyId === shipment.id;
            const order = shipment.order;
            const phone = order?.shippingPhone?.trim() || "";
            const address = order?.shippingAddress?.trim() || "Chưa có địa chỉ giao hàng";
            const recipient = order?.shippingName?.trim() || "Khách hàng";
            const hasCod = shipment.codAmount > 0;
            const maxAttemptsReached = shipment.attemptCount >= MAX_DELIVERY_ATTEMPTS;

            return (
              <article
                key={shipment.id}
                className="rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 shadow-sm hover:border-[var(--admin-primary)]/60 transition-colors space-y-3"
              >
                {/* Top row: IDs + Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        #{shipment.orderId.slice(-8).toUpperCase()}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        v{shipment.version}
                      </span>
                      {shipment.attemptCount > 0 && (
                        <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-700">
                          Lần giao thất bại: {shipment.attemptCount}/{MAX_DELIVERY_ATTEMPTS}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tạo lúc {formatDate(shipment.createdAt)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${getShipmentStatusTone(
                      shipment.status,
                    )}`}
                  >
                    {SHIPMENT_STATUS_LABELS[shipment.status]}
                  </span>
                </div>

                {/* Recipient, Phone, Address */}
                <div className="rounded-xl bg-slate-50 p-3 space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 truncate">
                      {recipient}
                    </span>
                    {phone ? (
                      <a
                        href={`tel:${phone}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--admin-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--admin-on-primary)] active:scale-95 hover:bg-[var(--admin-hover)] transition-colors"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {phone}
                      </a>
                    ) : (
                      <span className="text-xs text-[var(--admin-muted)]">Không có SĐT</span>
                    )}
                  </div>

                  <div className="flex items-start gap-2 text-xs text-[var(--admin-ink)]">
                    <MapPin className="h-4 w-4 text-[var(--admin-muted)] shrink-0 mt-0.5" />
                    <span className="flex-1 leading-relaxed">{address}</span>
                  </div>

                  {order?.shippingAddress && (
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                        order.shippingAddress,
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--admin-primary)] hover:text-[var(--admin-hover)] hover:underline"
                    >
                      <Navigation className="h-3.5 w-3.5" />
                      Mở bản đồ chỉ đường
                    </a>
                  )}
                </div>

                {/* COD Box */}
                <div
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 ${
                    hasCod
                      ? shipment.codCollectedAt
                        ? "border-emerald-200 bg-emerald-50/70"
                        : "border-amber-200 bg-amber-50/80"
                      : "border-slate-200 bg-slate-50/70"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Banknote
                      className={`h-4 w-4 ${
                        hasCod
                          ? shipment.codCollectedAt
                            ? "text-emerald-700"
                            : "text-amber-700"
                          : "text-slate-400"
                      }`}
                    />
                    <span className="text-xs font-semibold text-slate-700">
                      {hasCod
                        ? shipment.codCollectedAt
                          ? shipment.codSettledAt
                            ? "COD đã đối soát"
                            : "Đã thu COD (chờ nộp)"
                          : "Tiền thu hộ (COD)"
                        : "Đã thanh toán trước"}
                    </span>
                  </div>
                  <span
                    className={`text-sm font-bold ${
                      hasCod
                        ? shipment.codCollectedAt
                          ? "text-emerald-800"
                          : "text-amber-900"
                        : "text-slate-600"
                    }`}
                  >
                    {hasCod ? formatCurrency(shipment.codAmount) : "0đ"}
                  </span>
                </div>

                {/* Failed reason callout */}
                {shipment.failedReason && (
                  <div className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-800">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Lý do giao thất bại gần nhất: </span>
                      {shipment.failedReason}
                    </div>
                  </div>
                )}

                {/* Status-based Mobile Action Buttons */}
                <div className="pt-1 flex flex-col sm:flex-row gap-2">
                  {shipment.status === "ASSIGNED" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runTransition(shipment, "PICKED_UP", {
                          reason: "Shipper đã nhận hàng tại quán",
                        })
                      }
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] shadow-sm active:scale-[0.99] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <PackageCheck className="h-4 w-4" />
                      {isBusy ? "Đang cập nhật..." : "Đã lấy hàng"}
                    </button>
                  )}

                  {shipment.status === "PICKED_UP" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runTransition(shipment, "IN_TRANSIT", {
                            reason: "Shipper đang trên đường giao hàng",
                          })
                        }
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] shadow-sm active:scale-[0.99] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Truck className="h-4 w-4" />
                        {isBusy ? "Đang cập nhật..." : "Đang giao"}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setReturnTarget({ shipment, toStatus: "RETURNING" });
                          setReturnReason("");
                        }}
                        className="sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="h-4 w-4" />
                        Hoàn hàng
                      </button>
                    </>
                  )}

                  {shipment.status === "IN_TRANSIT" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDeliverTarget(shipment)}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] shadow-sm active:scale-[0.99] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {isBusy ? "Đang cập nhật..." : "Giao thành công"}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setFailTarget(shipment);
                          setFailReason("");
                        }}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" />
                        Giao thất bại
                      </button>
                    </>
                  )}

                  {shipment.status === "DELIVERY_FAILED" && (
                    <>
                      {!maxAttemptsReached && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runTransition(shipment, "IN_TRANSIT", {
                              reason: "Shipper giao lại lần tiếp theo",
                            })
                          }
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--admin-primary)] px-4 py-2.5 text-sm font-semibold text-[var(--admin-on-primary)] shadow-sm hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Truck className="h-4 w-4" />
                          Giao lại
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setReturnTarget({ shipment, toStatus: "RETURNING" });
                          setReturnReason(
                            maxAttemptsReached
                              ? `Vượt quá ${MAX_DELIVERY_ATTEMPTS} lần giao thất bại`
                              : "",
                          );
                        }}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--admin-accent)] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="h-4 w-4" />
                        {maxAttemptsReached
                          ? "Hoàn về cửa hàng (quá số lần giao)"
                          : "Hoàn về cửa hàng"}
                      </button>
                    </>
                  )}

                  {shipment.status === "RETURNING" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setReturnTarget({ shipment, toStatus: "RETURNED" });
                        setReturnReason("");
                      }}
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-800 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="h-4 w-4" />
                      {isBusy ? "Đang cập nhật..." : "Xác nhận đã trả hàng tại cửa hàng"}
                    </button>
                  )}

                  {shipment.status === "DELIVERED" && shipment.deliveredAt && (
                    <p className="text-xs text-emerald-700 font-medium">
                      Đã giao lúc {formatDate(shipment.deliveredAt)}
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Delivery Failed (Mandatory Reason) */}
      <Modal
        isOpen={Boolean(failTarget)}
        onClose={() => setFailTarget(null)}
        title="Báo giao hàng thất bại"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Vui lòng chọn hoặc nhập lý do giao thất bại cho đơn{" "}
            <span className="font-mono font-semibold text-slate-900">
              #{failTarget?.orderId.slice(-8).toUpperCase()}
            </span>
            .
          </p>

          <div className="flex flex-wrap gap-2">
            {QUICK_FAIL_REASONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setFailReason(preset)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  failReason === preset
                    ? "border-rose-500 bg-rose-50 text-rose-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Lý do chi tiết <span className="text-rose-600">*</span>
            </label>
            <textarea
              rows={3}
              value={failReason}
              onChange={(e) => setFailReason(e.target.value)}
              placeholder="Nhập lý do giao không thành công..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFailTarget(null)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!failReason.trim()}
              onClick={() => void handleConfirmFail()}
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
            >
              Xác nhận thất bại
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: Confirm Delivery & COD */}
      <Modal
        isOpen={Boolean(deliverTarget)}
        onClose={() => setDeliverTarget(null)}
        title="Xác nhận giao thành công"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Xác nhận đã giao đơn{" "}
            <span className="font-mono font-semibold text-slate-900">
              #{deliverTarget?.orderId.slice(-8).toUpperCase()}
            </span>{" "}
            cho khách hàng{" "}
            <span className="font-semibold text-slate-900">
              {deliverTarget?.order?.shippingName || "Khách hàng"}
            </span>
            ?
          </p>

          {deliverTarget && deliverTarget.codAmount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">
                Xác nhận đã thu đủ tiền mặt COD:{" "}
                {formatCurrency(deliverTarget.codAmount)}
              </p>
              <p className="mt-1 text-xs text-amber-800">
                Hệ thống sẽ tự động cập nhật trạng thái thanh toán đơn hàng sang Đã thanh toán.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeliverTarget(null)}
              className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-4 py-2 text-sm font-medium text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDeliver()}
              className="rounded-xl bg-[var(--admin-primary)] px-4 py-2 text-sm font-semibold text-[var(--admin-on-primary)] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer"
            >
              Xác nhận đã giao
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: Confirm Return */}
      <Modal
        isOpen={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={
          returnTarget?.toStatus === "RETURNING"
            ? "Bắt đầu hoàn hàng về cửa hàng"
            : "Xác nhận đã trả hàng hoàn"
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Đơn{" "}
            <span className="font-mono font-semibold text-slate-900">
              #{returnTarget?.shipment.orderId.slice(-8).toUpperCase()}
            </span>{" "}
            sẽ chuyển sang trạng thái{" "}
            <span className="font-semibold text-slate-900">
              {returnTarget ? SHIPMENT_STATUS_LABELS[returnTarget.toStatus] : ""}
            </span>
            .
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Ghi chú (tùy chọn)
            </label>
            <textarea
              rows={2}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Ghi chú tình trạng hàng hoàn..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReturnTarget(null)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmReturn()}
              className="rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700"
            >
              Xác nhận
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
