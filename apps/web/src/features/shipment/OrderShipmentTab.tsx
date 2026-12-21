import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  createShipmentRequestId,
  getShipmentErrorMessage,
  shipmentsApi,
} from "../../api/shipments.api";
import { usersApi } from "../../api/users.api";
import { Alert } from "../../components/common/Alert";
import { Loading } from "../../components/common/Loading";
import { Modal } from "../../components/common/Modal";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import type { User } from "../../types/auth.types";
import type { Order } from "../../types/order.types";
import {
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_TRANSITIONS,
  type OrderTracking,
  type Shipment,
  type ShipmentStatus,
} from "../../types/shipment.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";
import { getShipmentStatusTone } from "./shipment.utils";

const ACTIVE_STATUSES = new Set<ShipmentStatus>([
  "PENDING_ASSIGN",
  "ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "DELIVERY_FAILED",
  "RETURNING",
]);

const ASSIGNABLE_STATUSES = new Set<ShipmentStatus>([
  "PENDING_ASSIGN",
  "ASSIGNED",
  "DELIVERY_FAILED",
]);

interface OrderShipmentTabProps {
  order: Order;
  onOrderRefresh?: () => Promise<void>;
}

export const OrderShipmentTab = ({ order, onOrderRefresh }: OrderShipmentTabProps) => {
  const { isAdmin } = useAuth();
  const toast = useToast();

  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const [shipmentDetail, setShipmentDetail] = useState<Shipment | null>(null);
  const [couriers, setCouriers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Create shipment state
  const [createCourierId, setCreateCourierId] = useState("");
  const [createNote, setCreateNote] = useState("");

  // Assign modal state
  const [assignOpen, setAssignOpen] = useState(false);
  const [selectedCourierId, setSelectedCourierId] = useState("");
  const [assignReason, setAssignReason] = useState("");

  // Transition modal state
  const [transitionOpen, setTransitionOpen] = useState(false);
  const [targetStatus, setTargetStatus] = useState<ShipmentStatus | "">("");
  const [transitionReason, setTransitionReason] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const trackingRes = await shipmentsApi.getOrderTracking(order.id);
      setTracking(trackingRes);

      if (isAdmin) {
        const [detailRes, usersRes] = await Promise.all([
          trackingRes.currentShipment
            ? shipmentsApi.getShipmentById(trackingRes.currentShipment.id)
            : Promise.resolve(null),
          usersApi.getUsers().catch(() => [] as User[]),
        ]);
        setShipmentDetail(detailRes);
        const internalCouriers = usersRes.filter(
          (u) => (u.role === "STAFF" || u.role === "ADMIN") && u.isActive !== false,
        );
        setCouriers(internalCouriers);
      } else {
        setShipmentDetail(null);
      }
    } catch (e) {
      setError(getShipmentErrorMessage(e, "Không thể tải thông tin vận đơn."));
    } finally {
      setLoading(false);
    }
  }, [order.id, isAdmin]);

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        const trackingRes = await shipmentsApi.getOrderTracking(order.id);
        if (!active) return;
        setTracking(trackingRes);
        setError("");

        if (isAdmin) {
          const [detailRes, usersRes] = await Promise.all([
            trackingRes.currentShipment
              ? shipmentsApi.getShipmentById(trackingRes.currentShipment.id)
              : Promise.resolve(null),
            usersApi.getUsers().catch(() => [] as User[]),
          ]);
          if (!active) return;
          setShipmentDetail(detailRes);
          const internalCouriers = usersRes.filter(
            (u) => (u.role === "STAFF" || u.role === "ADMIN") && u.isActive !== false,
          );
          setCouriers(internalCouriers);
        } else {
          setShipmentDetail(null);
        }
      } catch (e) {
        if (!active) return;
        setError(getShipmentErrorMessage(e, "Không thể tải thông tin vận đơn."));
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchData();
    return () => {
      active = false;
    };
  }, [order.id, isAdmin]);

  const currentShipment = tracking?.currentShipment ?? null;
  const hasActiveShipment = currentShipment ? ACTIVE_STATUSES.has(currentShipment.status) : false;
  const canCreateShipment =
    isAdmin &&
    !hasActiveShipment &&
    (order.status === "PREPARING" || order.status === "COMPLETED") &&
    (order.paymentMethod === "CASH" || order.paymentStatus === "PAID");

  const nextStatuses = shipmentDetail ? SHIPMENT_TRANSITIONS[shipmentDetail.status] ?? [] : [];

  const handleCreateShipment = async () => {
    setBusy(true);
    setError("");
    try {
      await shipmentsApi.createShipment({
        orderId: order.id,
        assignedCourierId: createCourierId || undefined,
        note: createNote.trim() || undefined,
        requestId: createShipmentRequestId("create"),
      });
      toast.success("Đã tạo vận đơn giao hàng nội bộ.");
      setCreateCourierId("");
      setCreateNote("");
      await loadData();
    } catch (e) {
      const msg = getShipmentErrorMessage(e, "Không thể tạo vận đơn.");
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignCourier = async () => {
    if (!shipmentDetail || !selectedCourierId) return;
    setBusy(true);
    setError("");
    try {
      await shipmentsApi.assignShipment(shipmentDetail.id, {
        courierId: selectedCourierId,
        expectedVersion: shipmentDetail.version,
        reason: assignReason.trim() || undefined,
        requestId: createShipmentRequestId("assign"),
      });
      toast.success("Đã gán shipper nội bộ.");
      setAssignOpen(false);
      setAssignReason("");
      await loadData();
    } catch (e) {
      const msg = getShipmentErrorMessage(e, "Không thể gán shipper.");
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async () => {
    if (!shipmentDetail || !targetStatus) return;
    if (targetStatus === "DELIVERY_FAILED" && !transitionReason.trim()) {
      setError("Vui lòng nhập lý do giao thất bại.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await shipmentsApi.transitionShipment(shipmentDetail.id, {
        toStatus: targetStatus,
        expectedVersion: shipmentDetail.version,
        requestId: createShipmentRequestId("trans"),
        reason: transitionReason.trim() || undefined,
        failedReason: targetStatus === "DELIVERY_FAILED" ? transitionReason.trim() : undefined,
      });
      toast.success(`Đã chuyển trạng thái vận đơn sang "${SHIPMENT_STATUS_LABELS[targetStatus]}".`);
      if (result.codPaymentUpdated) {
        toast.info("Đã ghi nhận thu tiền COD cho đơn hàng.");
      }
      if (result.refundSuggestion) {
        toast.info("Đơn thanh toán online đã hoàn hàng — cần xử lý hoàn tiền riêng.");
      }
      setTransitionOpen(false);
      setTargetStatus("");
      setTransitionReason("");
      await loadData();
      if (result.codPaymentUpdated && onOrderRefresh) {
        await onOrderRefresh();
      }
    } catch (e) {
      const msg = getShipmentErrorMessage(e, "Không thể cập nhật trạng thái vận đơn.");
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <Loading message="Đang tải thông tin vận đơn…" />;
  }

  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <section className="sales-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="!mb-1">Vận đơn giao hàng nội bộ</h2>
            <p className="sales-muted !m-0">
              Theo dõi trạng thái giao hàng, gán shipper và lịch sử thao tác cho đơn #{order.id.slice(-8).toUpperCase()}.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <Link
                to="/admin/shipments"
                className="px-3 py-1.5 text-sm font-medium rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors"
              >
                Mở trang Điều phối
              </Link>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={loadData}
              className="px-3 py-1.5 text-sm font-medium rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
            >
              Tải lại
            </button>
          </div>
        </div>

        {!currentShipment ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-5 space-y-4">
            <p className="text-sm text-slate-600 m-0">
              Đơn hàng này chưa có vận đơn giao hàng nào.
            </p>
            {isAdmin ? (
              canCreateShipment ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Gán shipper ngay (tuỳ chọn)
                    </label>
                    <select
                      value={createCourierId}
                      onChange={(e) => setCreateCourierId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">-- Chưa gán (Chờ điều phối) --</option>
                      {couriers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.role}){c.phone ? ` · ${c.phone}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Ghi chú giao hàng
                    </label>
                    <input
                      type="text"
                      value={createNote}
                      onChange={(e) => setCreateNote(e.target.value)}
                      placeholder="VD: Giao trước 18h, gọi trước khi đến..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCreateShipment}
                      className="sales-primary w-full"
                    >
                      {busy ? "Đang tạo…" : "Tạo vận đơn nội bộ"}
                    </button>
                  </div>
                </div>
              ) : (
                <Alert tone="warning">
                  Chỉ có thể tạo vận đơn khi đơn hàng ở trạng thái <strong>Đang pha chế / Hoàn thành</strong> và thanh toán hợp lệ (đã thanh toán online hoặc thu hộ COD tiền mặt).
                </Alert>
              )
            ) : (
              <p className="text-xs text-slate-500 m-0">
                Liên hệ quản trị viên để tạo vận đơn cho đơn hàng này.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4">
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wide m-0">Mã vận đơn</p>
                <p className="text-sm font-semibold text-slate-900 mt-1 mb-0">
                  #{currentShipment.id.slice(-8).toUpperCase()}
                </p>
                <p className="text-xs text-slate-500 mt-0.5 mb-0">
                  Kênh: Nội bộ · Lần thử: {currentShipment.attemptCount}
                  {shipmentDetail ? ` · v${shipmentDetail.version}` : ""}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wide m-0">Trạng thái</p>
                <div className="mt-1">
                  <span
                    className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getShipmentStatusTone(
                      currentShipment.status,
                    )}`}
                  >
                    {SHIPMENT_STATUS_LABELS[currentShipment.status]}
                  </span>
                </div>
                {currentShipment.failedReason && (
                  <p className="text-xs text-rose-600 mt-1 mb-0">
                    Lý do: {currentShipment.failedReason}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wide m-0">Shipper nội bộ</p>
                <p className="text-sm font-semibold text-slate-900 mt-1 mb-0">
                  {currentShipment.courier?.name || "Chưa gán shipper"}
                </p>
                {currentShipment.courier?.phone && (
                  <p className="text-xs text-slate-500 mt-0.5 mb-0">{currentShipment.courier.phone}</p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wide m-0">Tiền thu hộ (COD)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1 mb-0">
                  {currentShipment.codAmount > 0 ? formatCurrency(currentShipment.codAmount) : "0 đ (Không COD)"}
                </p>
                {currentShipment.codAmount > 0 && (
                  <p className="text-xs mt-0.5 mb-0 text-slate-600">
                    {shipmentDetail?.codSettledAt
                      ? `Đã đối soát: ${formatDate(shipmentDetail.codSettledAt)}`
                      : currentShipment.codCollectedAt
                        ? `Đã thu (${formatDate(currentShipment.codCollectedAt)}) · Chưa đối soát`
                        : "Chưa thu tiền COD"}
                  </p>
                )}
              </div>
            </div>

            {isAdmin && shipmentDetail && (
              <div className="flex flex-wrap items-center gap-2">
                {ASSIGNABLE_STATUSES.has(shipmentDetail.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setSelectedCourierId(shipmentDetail.assignedCourierId || "");
                      setAssignReason("");
                      setAssignOpen(true);
                    }}
                    className="px-3.5 py-2 text-sm font-medium rounded-lg border border-[var(--admin-primary)]/40 bg-[var(--admin-primary)]/10 text-[var(--admin-primary)] hover:bg-[var(--admin-primary)] hover:text-[var(--admin-on-primary)] transition-colors cursor-pointer"
                  >
                    {shipmentDetail.assignedCourierId ? "Đổi shipper" : "Gán shipper"}
                  </button>
                )}
                {nextStatuses.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTargetStatus(nextStatuses[0]);
                      setTransitionReason("");
                      setTransitionOpen(true);
                    }}
                    className="sales-primary"
                  >
                    Cập nhật trạng thái giao
                  </button>
                )}
              </div>
            )}

            <div>
              <h3 className="text-sm font-semibold text-slate-800 mb-3">Timeline vận đơn</h3>
              {currentShipment.timeline.length === 0 ? (
                <p className="text-sm text-slate-500">Chưa có sự kiện nào.</p>
              ) : (
                <ol className="relative border-l-2 border-[var(--admin-line)] ml-2 space-y-4 pl-5 list-none">
                  {currentShipment.timeline.map((ev) => (
                    <li key={ev.id} className="relative">
                      <span className="absolute -left-[27px] top-1 w-3 h-3 rounded-full bg-[var(--admin-primary)] border-2 border-[var(--admin-panel)]" />
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${getShipmentStatusTone(
                            ev.toStatus,
                          )}`}
                        >
                          {SHIPMENT_STATUS_LABELS[ev.toStatus]}
                        </span>
                        <span className="text-xs text-slate-500">{formatDate(ev.createdAt)}</span>
                      </div>
                      {ev.reason && (
                        <p className="text-xs text-slate-600 mt-1 mb-0">Ghi chú: {ev.reason}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </section>

      <Modal
        isOpen={assignOpen}
        onClose={() => !busy && setAssignOpen(false)}
        title="Gán / đổi shipper nội bộ"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Chọn shipper nội bộ
            </label>
            <select
              value={selectedCourierId}
              onChange={(e) => setSelectedCourierId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">-- Chọn nhân viên --</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.role}){c.phone ? ` · ${c.phone}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Lý do / ghi chú (tuỳ chọn)
            </label>
            <input
              type="text"
              value={assignReason}
              onChange={(e) => setAssignReason(e.target.value)}
              placeholder="VD: Gán ca chiều / đổi shipper gần khu vực"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setAssignOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || !selectedCourierId}
              onClick={handleAssignCourier}
              className="sales-primary"
            >
              {busy ? "Đang lưu…" : "Xác nhận gán"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={transitionOpen}
        onClose={() => !busy && setTransitionOpen(false)}
        title="Cập nhật trạng thái vận đơn"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Trạng thái tiếp theo
            </label>
            <select
              value={targetStatus}
              onChange={(e) => setTargetStatus(e.target.value as ShipmentStatus)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {nextStatuses.map((st) => (
                <option key={st} value={st}>
                  {SHIPMENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {targetStatus === "DELIVERY_FAILED"
                ? "Lý do giao thất bại (bắt buộc)"
                : "Ghi chú (tuỳ chọn)"}
            </label>
            <textarea
              rows={3}
              value={transitionReason}
              onChange={(e) => setTransitionReason(e.target.value)}
              placeholder={
                targetStatus === "DELIVERY_FAILED"
                  ? "VD: Khách không nghe máy 3 lần, hẹn giao lại..."
                  : "Nhập ghi chú nếu cần..."
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setTransitionOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={
                busy ||
                !targetStatus ||
                (targetStatus === "DELIVERY_FAILED" && !transitionReason.trim())
              }
              onClick={handleTransition}
              className="sales-primary"
            >
              {busy ? "Đang cập nhật…" : "Xác nhận"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
