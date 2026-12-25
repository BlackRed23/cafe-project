import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Clock,
  Phone,
  RefreshCw,
  Truck,
  UserCheck,
} from "lucide-react";
import { getShipmentErrorMessage, shipmentsApi } from "../../api/shipments.api";
import { getShipmentStatusTone } from "./shipment.utils";
import {
  SHIPMENT_STATUS_LABELS,
  type OrderTracking,
  type ShipmentStatus,
} from "../../types/shipment.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";

const PROGRESS_STEPS: readonly ShipmentStatus[] = [
  "PENDING_ASSIGN",
  "ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "DELIVERED",
];

const getProgressIndex = (status: ShipmentStatus): number => {
  const idx = PROGRESS_STEPS.indexOf(status);
  if (idx !== -1) return idx;
  if (status === "DELIVERY_FAILED" || status === "RETURNING" || status === "RETURNED") {
    return 3;
  }
  return 0;
};

interface CustomerOrderTrackingProps {
  orderId: string;
}

export const CustomerOrderTracking: React.FC<CustomerOrderTrackingProps> = ({
  orderId,
}) => {
  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadTracking = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await shipmentsApi.getOrderTracking(orderId);
      setTracking(data);
    } catch (e) {
      setError(
        getShipmentErrorMessage(e, "Không thể tải thông tin theo dõi giao hàng."),
      );
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    let active = true;
    const fetchTracking = async () => {
      try {
        const data = await shipmentsApi.getOrderTracking(orderId);
        if (!active) return;
        setTracking(data);
        setError("");
      } catch (e) {
        if (!active) return;
        setError(
          getShipmentErrorMessage(e, "Không thể tải thông tin theo dõi giao hàng."),
        );
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchTracking();
    return () => {
      active = false;
    };
  }, [orderId]);

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
          <Truck size={12} /> Theo dõi giao hàng
        </h4>
        <button
          type="button"
          onClick={() => void loadTracking()}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--color-cafe-brand)] hover:text-[var(--color-cafe-brand-hover)] transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          Cập nhật
        </button>
      </div>

      <div className="bg-white border border-[var(--color-cafe-line)]/70 rounded-2xl p-4 shadow-sm space-y-4">
        {loading ? (
          <p className="text-xs text-slate-500 py-2">
            Đang tải trạng thái giao hàng...
          </p>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-rose-50 border border-rose-100 px-3 py-2.5 text-xs text-rose-700">
            <span className="flex items-center gap-1.5">
              <AlertCircle size={14} className="shrink-0" />
              {error}
            </span>
            <button
              type="button"
              onClick={() => void loadTracking()}
              className="shrink-0 font-semibold underline"
            >
              Thử lại
            </button>
          </div>
        ) : tracking?.orderStatus === "CANCELLED" && !tracking.currentShipment ? (
          <div className="text-xs text-slate-500 py-1">
            Đơn hàng đã hủy.
          </div>
        ) : !tracking?.currentShipment ? (
          <div className="flex items-center gap-2.5 text-xs text-slate-500 py-1">
            <Clock size={14} className="text-amber-700 shrink-0" />
            <span>
              Đơn hàng đang được chuẩn bị và chưa bàn giao cho shipper nội bộ.
            </span>
          </div>
        ) : (
          (() => {
            const shipment = tracking.currentShipment;
            const currentIdx = getProgressIndex(shipment.status);
            const isExceptionStatus =
              shipment.status === "DELIVERY_FAILED" ||
              shipment.status === "RETURNING" ||
              shipment.status === "RETURNED" ||
              shipment.status === "CANCELLED";

            return (
              <>
                {/* Current Status & Courier Summary */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getShipmentStatusTone(
                        shipment.status,
                      )}`}
                    >
                      {SHIPMENT_STATUS_LABELS[shipment.status]}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      #{shipment.id.slice(-8).toUpperCase()}
                    </span>
                  </div>

                  {shipment.codAmount > 0 && (
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                      <Banknote size={14} />
                      <span>
                        {shipment.codCollectedAt
                          ? `Đã thu COD: ${formatCurrency(shipment.codAmount)}`
                          : `Thu hộ COD: ${formatCurrency(shipment.codAmount)}`}
                      </span>
                    </div>
                  )}
                </div>

                {/* Courier Info */}
                {shipment.courier && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--color-cafe-paper)] border border-[var(--color-cafe-line)]/50 px-3 py-2.5 text-xs">
                    <div className="flex items-center gap-2 text-[var(--color-cafe-ink)]">
                      <UserCheck size={14} className="text-[var(--color-cafe-brand)] shrink-0" />
                      <span>
                        Shipper nội bộ:{" "}
                        <strong className="text-[var(--color-cafe-ink)]">
                          {shipment.courier.name}
                        </strong>
                      </span>
                    </div>
                    {shipment.courier.phone && (
                      <a
                        href={`tel:${shipment.courier.phone}`}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--color-cafe-success)] hover:underline"
                      >
                        <Phone size={12} />
                        {shipment.courier.phone}
                      </a>
                    )}
                  </div>
                )}

                {/* Progress Stepper */}
                {!isExceptionStatus && (
                  <div className="grid grid-cols-5 gap-1 pt-1">
                    {PROGRESS_STEPS.map((step, idx) => {
                      const done = idx <= currentIdx;
                      return (
                        <div
                          key={step}
                          className="flex flex-col items-center text-center gap-1"
                        >
                          <div
                            className={`h-1.5 w-full rounded-full ${
                              done ? "bg-[var(--color-cafe-success)]" : "bg-[var(--color-cafe-line)]"
                            }`}
                          />
                          <span
                            className={`text-[10px] leading-tight ${
                              done
                                ? "font-semibold text-[var(--color-cafe-success)]"
                                : "text-[var(--color-cafe-muted)]"
                            }`}
                          >
                            {SHIPMENT_STATUS_LABELS[step]}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {shipment.failedReason && (
                  <div className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-800">
                    <strong>Ghi chú giao hàng:</strong> {shipment.failedReason}
                  </div>
                )}

                {/* Chronological Timeline */}
                {shipment.timeline.length > 0 && (
                  <ol className="relative border-l-2 border-[var(--color-cafe-line)] ml-2 pl-4 space-y-3 pt-1">
                    {[...shipment.timeline].reverse().map((event, idx) => {
                      const isLatest = idx === 0;
                      return (
                        <li key={event.id} className="relative">
                          <span
                            className={`absolute -left-[22px] top-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border-2 border-white ${
                              isLatest ? "bg-[var(--color-cafe-brand)]" : "bg-[var(--color-cafe-line)]"
                            }`}
                          >
                            {isLatest && event.toStatus === "DELIVERED" && (
                              <CheckCircle2 size={10} className="text-white" />
                            )}
                          </span>
                          <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5">
                            <span
                              className={`text-xs ${
                                isLatest
                                  ? "font-bold text-slate-900"
                                  : "font-semibold text-slate-600"
                              }`}
                            >
                              {SHIPMENT_STATUS_LABELS[event.toStatus]}
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {formatDate(event.createdAt)}
                            </span>
                          </div>
                          {event.reason && (
                            <p className="text-xs text-slate-500 mt-0.5">
                              {event.reason}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            );
          })()
        )}
      </div>
    </div>
  );
};
