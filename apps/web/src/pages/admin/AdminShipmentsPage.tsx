import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Banknote,
  Clock,
  RefreshCw,
  Search,
  Truck,
  UserCheck,
} from "lucide-react";
import {
  createShipmentRequestId,
  getShipmentErrorMessage,
  shipmentsApi,
} from "../../api/shipments.api";
import { usersApi } from "../../api/users.api";
import { Alert } from "../../components/common/Alert";
import { Loading } from "../../components/common/Loading";
import { Modal } from "../../components/common/Modal";
import { useToast } from "../../contexts/ToastContext";
import { getShipmentStatusTone } from "../../features/shipment/shipment.utils";
import type { User } from "../../types/auth.types";
import {
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_TRANSITIONS,
  type Shipment,
  type ShipmentStatus,
} from "../../types/shipment.types";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";

const ASSIGNABLE_STATUSES = new Set<ShipmentStatus>([
  "PENDING_ASSIGN",
  "ASSIGNED",
  "DELIVERY_FAILED",
]);

type ActiveTab = "dispatch" | "cod";

export const AdminShipmentsPage = () => {
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<ActiveTab>("dispatch");
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [couriers, setCouriers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Dispatch filters
  const [statusFilter, setStatusFilter] = useState<ShipmentStatus | "">("");
  const [courierFilter, setCourierFilter] = useState("");
  const [codFilter, setCodFilter] = useState<"" | "UNSETTLED" | "SETTLED">("");
  const [dateFilter, setDateFilter] = useState("");
  const [search, setSearch] = useState("");

  // Assign modal
  const [assignTarget, setAssignTarget] = useState<Shipment | null>(null);
  const [assignCourierId, setAssignCourierId] = useState("");
  const [assignReason, setAssignReason] = useState("");

  // Transition modal
  const [transitionTarget, setTransitionTarget] = useState<Shipment | null>(null);
  const [nextStatus, setNextStatus] = useState<ShipmentStatus | "">("");
  const [transitionReason, setTransitionReason] = useState("");

  // Timeline modal
  const [timelineShipment, setTimelineShipment] = useState<Shipment | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);

  // COD settlement tab state
  const [unsettledShipments, setUnsettledShipments] = useState<Shipment[]>([]);
  const [codLoading, setCodLoading] = useState(false);
  const [settlementCourierId, setSettlementCourierId] = useState("");
  const [selectedShipmentIds, setSelectedShipmentIds] = useState<string[] | null>(null);
  const [settlementNote, setSettlementNote] = useState("");

  const loadShipments = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const rows = await shipmentsApi.getShipments({
        status: statusFilter || undefined,
        courierId: courierFilter || undefined,
        codStatus: codFilter || undefined,
        date: dateFilter || undefined,
      });
      setShipments(rows);
    } catch (e) {
      setError(getShipmentErrorMessage(e, "Không thể tải danh sách vận đơn."));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, courierFilter, codFilter, dateFilter]);

  const loadUnsettledCod = useCallback(async () => {
    setCodLoading(true);
    try {
      const rows = await shipmentsApi.getShipments({ codUnsettled: true });
      setUnsettledShipments(rows);
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Không thể tải danh sách COD chưa đối soát."));
    } finally {
      setCodLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    let active = true;
    const fetchCouriers = async () => {
      try {
        const users = await usersApi.getUsers();
        if (!active) return;
        setCouriers(
          users.filter(
            (u) => (u.role === "STAFF" || u.role === "ADMIN") && u.isActive !== false,
          ),
        );
      } catch {
        // Non-blocking
      }
    };
    void fetchCouriers();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const fetchShipments = async () => {
      try {
        const rows = await shipmentsApi.getShipments({
          status: statusFilter || undefined,
          courierId: courierFilter || undefined,
          codStatus: codFilter || undefined,
          date: dateFilter || undefined,
        });
        if (!active) return;
        setShipments(rows);
        setError("");
      } catch (e) {
        if (!active) return;
        setError(getShipmentErrorMessage(e, "Không thể tải danh sách vận đơn."));
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchShipments();
    return () => {
      active = false;
    };
  }, [statusFilter, courierFilter, codFilter, dateFilter]);

  useEffect(() => {
    if (activeTab !== "cod") return;
    let active = true;
    const fetchUnsettledCod = async () => {
      try {
        const rows = await shipmentsApi.getShipments({ codUnsettled: true });
        if (!active) return;
        setUnsettledShipments(rows);
      } catch (e) {
        if (!active) return;
        toast.error(getShipmentErrorMessage(e, "Không thể tải danh sách COD chưa đối soát."));
      } finally {
        if (active) setCodLoading(false);
      }
    };
    void fetchUnsettledCod();
    return () => {
      active = false;
    };
  }, [activeTab, toast]);

  const filteredShipments = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("vi");
    if (!q) return shipments;
    return shipments.filter((s) => {
      const hay = [
        s.id,
        s.orderId,
        s.order?.shippingName,
        s.order?.shippingPhone,
        s.order?.shippingAddress,
        s.assignedCourier?.name,
        s.assignedCourier?.phone,
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase("vi");
      return hay.includes(q);
    });
  }, [shipments, search]);

  const stats = useMemo(() => {
    let pendingAssign = 0;
    let inProgress = 0;
    let issues = 0;
    let unsettledCodTotal = 0;

    for (const s of shipments) {
      if (s.status === "PENDING_ASSIGN") pendingAssign += 1;
      if (s.status === "ASSIGNED" || s.status === "PICKED_UP" || s.status === "IN_TRANSIT") {
        inProgress += 1;
      }
      if (s.status === "DELIVERY_FAILED" || s.status === "RETURNING") issues += 1;
      if (s.codAmount > 0 && s.codCollectedAt && !s.codSettledAt) {
        unsettledCodTotal += s.codAmount;
      }
    }

    return { total: shipments.length, pendingAssign, inProgress, issues, unsettledCodTotal };
  }, [shipments]);

  // COD settlement grouped by courier
  const unsettledByCourier = useMemo(() => {
    const map = new Map<
      string,
      { courierId: string; courierName: string; courierPhone?: string | null; items: Shipment[]; total: number }
    >();
    for (const s of unsettledShipments) {
      if (!s.assignedCourierId) continue;
      const existing = map.get(s.assignedCourierId) ?? {
        courierId: s.assignedCourierId,
        courierName: s.assignedCourier?.name || s.assignedCourierId,
        courierPhone: s.assignedCourier?.phone,
        items: [],
        total: 0,
      };
      existing.items.push(s);
      existing.total += Number(s.codAmount ?? 0);
      map.set(s.assignedCourierId, existing);
    }
    return Array.from(map.values());
  }, [unsettledShipments]);

  const activeCourierGroup = useMemo(
    () =>
      unsettledByCourier.find((g) => g.courierId === settlementCourierId) ??
      unsettledByCourier[0] ??
      null,
    [unsettledByCourier, settlementCourierId],
  );

  const effectiveSelectedShipmentIds = useMemo(() => {
    if (!activeCourierGroup) return [];
    if (selectedShipmentIds === null) {
      return activeCourierGroup.items.map((item) => item.id);
    }
    const validIds = new Set(activeCourierGroup.items.map((item) => item.id));
    return selectedShipmentIds.filter((id) => validIds.has(id));
  }, [activeCourierGroup, selectedShipmentIds]);

  const selectedCodTotal = useMemo(() => {
    if (!activeCourierGroup) return 0;
    const selectedSet = new Set(effectiveSelectedShipmentIds);
    return activeCourierGroup.items
      .filter((s) => selectedSet.has(s.id))
      .reduce((sum, s) => sum + Number(s.codAmount ?? 0), 0);
  }, [activeCourierGroup, effectiveSelectedShipmentIds]);

  const openTimeline = async (shipment: Shipment) => {
    setTimelineShipment(shipment);
    setTimelineLoading(true);
    try {
      const detail = await shipmentsApi.getShipmentById(shipment.id);
      setTimelineShipment(detail);
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Không thể tải timeline vận đơn."));
    } finally {
      setTimelineLoading(false);
    }
  };

  const handleAssignSubmit = async () => {
    if (!assignTarget || !assignCourierId) return;
    setBusy(true);
    try {
      await shipmentsApi.assignShipment(assignTarget.id, {
        courierId: assignCourierId,
        expectedVersion: assignTarget.version,
        reason: assignReason.trim() || undefined,
        requestId: createShipmentRequestId("assign"),
      });
      toast.success("Đã gán shipper nội bộ thành công.");
      setAssignTarget(null);
      setAssignReason("");
      await loadShipments();
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Không thể gán shipper."));
    } finally {
      setBusy(false);
    }
  };

  const handleTransitionSubmit = async () => {
    if (!transitionTarget || !nextStatus) return;
    if (nextStatus === "DELIVERY_FAILED" && !transitionReason.trim()) {
      toast.error("Vui lòng nhập lý do giao thất bại.");
      return;
    }
    setBusy(true);
    try {
      const res = await shipmentsApi.transitionShipment(transitionTarget.id, {
        toStatus: nextStatus,
        expectedVersion: transitionTarget.version,
        requestId: createShipmentRequestId("trans"),
        reason: transitionReason.trim() || undefined,
        failedReason: nextStatus === "DELIVERY_FAILED" ? transitionReason.trim() : undefined,
      });
      toast.success(`Đã cập nhật sang "${SHIPMENT_STATUS_LABELS[nextStatus]}".`);
      if (res.codPaymentUpdated) {
        toast.info("Đã ghi nhận thu tiền COD cho đơn hàng.");
      }
      if (res.refundSuggestion) {
        toast.info("Đơn online đã hoàn hàng — cần xử lý hoàn tiền riêng.");
      }
      setTransitionTarget(null);
      setNextStatus("");
      setTransitionReason("");
      await loadShipments();
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Không thể cập nhật trạng thái."));
    } finally {
      setBusy(false);
    }
  };

  const handleSettleCod = async () => {
    if (!activeCourierGroup || effectiveSelectedShipmentIds.length === 0) return;
    setBusy(true);
    try {
      const res = await shipmentsApi.settleCod({
        courierId: activeCourierGroup.courierId,
        shipmentIds: effectiveSelectedShipmentIds,
        requestId: createShipmentRequestId("cod"),
        expectedTotalAmount: Number(selectedCodTotal.toFixed(2)),
        note: settlementNote.trim() || undefined,
      });
      toast.success(
        `Đã đối soát ${res.shipmentCount} vận đơn · Tổng ${formatCurrency(res.totalCodAmountNumber)}.`,
      );
      setSettlementNote("");
      setSelectedShipmentIds(null);
      await Promise.all([loadUnsettledCod(), loadShipments()]);
    } catch (e) {
      toast.error(getShipmentErrorMessage(e, "Đối soát COD thất bại."));
    } finally {
      setBusy(false);
    }
  };

  const toggleShipmentSelection = (id: string) => {
    setSelectedShipmentIds(
      effectiveSelectedShipmentIds.includes(id)
        ? effectiveSelectedShipmentIds.filter((item) => item !== id)
        : [...effectiveSelectedShipmentIds, id],
    );
  };

  const toggleSelectAllForCourier = () => {
    if (!activeCourierGroup) return;
    const allIds = activeCourierGroup.items.map((item) => item.id);
    if (effectiveSelectedShipmentIds.length === allIds.length) {
      setSelectedShipmentIds([]);
    } else {
      setSelectedShipmentIds(allIds);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-[1440px] mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--admin-accent)] m-0">
            Vận hành giao hàng nội bộ
          </p>
          <h1 className="text-2xl font-bold text-[var(--admin-ink)] mt-1 mb-0">
            Điều phối giao hàng & Đối soát COD
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || codLoading}
            onClick={() => {
              loadShipments();
              if (activeTab === "cod") loadUnsettledCod();
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={15} />
            Tải lại
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[var(--admin-line)]">
        <button
          type="button"
          onClick={() => setActiveTab("dispatch")}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === "dispatch"
              ? "border-[var(--admin-primary)] text-[var(--admin-primary)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]/50"
          }`}
        >
          <Truck size={16} />
          Điều phối giao hàng ({shipments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("cod")}
          className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === "cod"
              ? "border-[var(--admin-primary)] text-[var(--admin-primary)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]/50"
          }`}
        >
          <Banknote size={16} />
          Đối soát COD
        </button>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      {activeTab === "dispatch" ? (
        <>
          {/* Summary KPI cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <p className="text-xs font-medium text-[var(--admin-muted)] m-0">Chờ gán shipper</p>
              <p className="text-2xl font-bold text-[var(--admin-accent)] mt-1 mb-0">{stats.pendingAssign}</p>
            </div>
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <p className="text-xs font-medium text-[var(--admin-muted)] m-0">Đang xử lý / đi giao</p>
              <p className="text-2xl font-bold text-[var(--admin-primary)] mt-1 mb-0">{stats.inProgress}</p>
            </div>
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <p className="text-xs font-medium text-[var(--admin-muted)] m-0">Thất bại / Đang hoàn</p>
              <p className="text-2xl font-bold text-rose-600 mt-1 mb-0">{stats.issues}</p>
            </div>
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <p className="text-xs font-medium text-[var(--admin-muted)] m-0">COD chưa đối soát (theo lọc)</p>
              <p className="text-2xl font-bold text-[var(--admin-primary)] mt-1 mb-0">
                {formatCurrency(stats.unsettledCodTotal)}
              </p>
            </div>
          </div>

          {/* Filter bar */}
          <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--admin-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã đơn, SĐT, người nhận…"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--admin-primary)]/20"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ShipmentStatus | "")}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] focus:border-[var(--admin-primary)] focus:outline-none"
            >
              <option value="">Tất cả trạng thái</option>
              {SHIPMENT_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {SHIPMENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
            <select
              value={courierFilter}
              onChange={(e) => setCourierFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] focus:border-[var(--admin-primary)] focus:outline-none"
            >
              <option value="">Tất cả shipper</option>
              {couriers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.role})
                </option>
              ))}
            </select>
            <select
              value={codFilter}
              onChange={(e) => setCodFilter(e.target.value as "" | "UNSETTLED" | "SETTLED")}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] focus:border-[var(--admin-primary)] focus:outline-none"
            >
              <option value="">Tất cả trạng thái COD</option>
              <option value="UNSETTLED">COD chưa đối soát</option>
              <option value="SETTLED">COD đã đối soát</option>
            </select>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] focus:border-[var(--admin-primary)] focus:outline-none"
            />
          </div>

          {/* Shipments Table */}
          {loading ? (
            <Loading message="Đang tải danh sách vận đơn…" />
          ) : filteredShipments.length === 0 ? (
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-10 text-center text-sm text-[var(--admin-muted)]">
              Không có vận đơn nào phù hợp với bộ lọc hiện tại.
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--admin-line)] bg-[var(--admin-soft)]/50 text-xs uppercase text-[var(--admin-muted)]">
                    <th className="py-3 px-4 font-semibold">Vận đơn / Đơn hàng</th>
                    <th className="py-3 px-4 font-semibold">Người nhận</th>
                    <th className="py-3 px-4 font-semibold">Trạng thái</th>
                    <th className="py-3 px-4 font-semibold">Shipper nội bộ</th>
                    <th className="py-3 px-4 font-semibold">COD</th>
                    <th className="py-3 px-4 font-semibold text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--admin-line)]/50">
                  {filteredShipments.map((s) => {
                    const availableNext = SHIPMENT_TRANSITIONS[s.status] ?? [];
                    return (
                      <tr key={s.id} className="hover:bg-[var(--admin-soft)]/40 transition-colors align-top">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[var(--admin-ink)]">
                            #{s.id.slice(-8).toUpperCase()}
                          </div>
                          <Link
                            to={`/admin/orders/${s.orderId}`}
                            className="text-xs font-medium text-[var(--admin-primary)] hover:text-[var(--admin-hover)] hover:underline"
                          >
                            Đơn #{s.orderId.slice(-8).toUpperCase()}
                          </Link>
                          <div className="text-xs text-[var(--admin-muted)] mt-0.5">
                            {formatDate(s.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-[260px]">
                          <div className="font-medium text-[var(--admin-ink)]">
                            {s.order?.shippingName || "Chưa có tên"}
                          </div>
                          {s.order?.shippingPhone && (
                            <div className="text-xs text-[var(--admin-muted)]">{s.order.shippingPhone}</div>
                          )}
                          {s.order?.shippingAddress && (
                            <div className="text-xs text-[var(--admin-muted)] line-clamp-2 mt-0.5">
                              {s.order.shippingAddress}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getShipmentStatusTone(
                              s.status,
                            )}`}
                          >
                            {SHIPMENT_STATUS_LABELS[s.status]}
                          </span>
                          {s.attemptCount > 0 && (
                            <div className="text-xs text-[var(--admin-muted)] mt-1">
                              Số lần thất bại: {s.attemptCount}
                            </div>
                          )}
                          {s.failedReason && (
                            <div className="text-xs text-rose-600 mt-0.5 max-w-[200px] truncate" title={s.failedReason}>
                              {s.failedReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {s.assignedCourier ? (
                            <>
                              <div className="font-medium text-[var(--admin-ink)]">
                                {s.assignedCourier.name}
                              </div>
                              <div className="text-xs text-[var(--admin-muted)]">
                                {s.assignedCourier.phone || s.assignedCourier.email}
                              </div>
                            </>
                          ) : (
                            <span className="text-xs italic text-[var(--admin-muted)]">Chưa gán</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {s.codAmount > 0 ? (
                            <>
                              <div className="font-semibold text-[var(--admin-ink)]">
                                {formatCurrency(s.codAmount)}
                              </div>
                              <div className="text-xs mt-0.5">
                                {s.codSettledAt ? (
                                  <span className="text-emerald-700 font-medium">Đã đối soát</span>
                                ) : s.codCollectedAt ? (
                                  <span className="text-[var(--admin-accent)] font-medium">
                                    Đã thu · Chờ đối soát
                                  </span>
                                ) : (
                                  <span className="text-[var(--admin-muted)]">Chưa thu</span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="text-xs text-[var(--admin-muted)]">Không COD</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {ASSIGNABLE_STATUSES.has(s.status) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAssignTarget(s);
                                  setAssignCourierId(s.assignedCourierId || "");
                                  setAssignReason("");
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-[var(--admin-primary)]/40 bg-[var(--admin-primary)]/10 text-[var(--admin-primary)] hover:bg-[var(--admin-primary)] hover:text-[var(--admin-on-primary)] transition-colors cursor-pointer"
                              >
                                <UserCheck size={13} />
                                {s.assignedCourierId ? "Đổi" : "Gán"}
                              </button>
                            )}
                            {availableNext.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTransitionTarget(s);
                                  setNextStatus(availableNext[0]);
                                  setTransitionReason("");
                                }}
                                className="px-2.5 py-1 text-xs font-medium rounded-lg bg-[var(--admin-primary)] text-[var(--admin-on-primary)] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer"
                              >
                                Cập nhật
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openTimeline(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
                            >
                              <Clock size={13} />
                              Timeline
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        /* COD Settlement Tab */
        <div className="space-y-4">
          {codLoading ? (
            <Loading message="Đang tải danh sách COD chưa đối soát…" />
          ) : unsettledByCourier.length === 0 ? (
            <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-10 text-center text-sm text-[var(--admin-muted)]">
              Hiện không có vận đơn COD nào đang chờ đối soát.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Courier list */}
              <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 space-y-2">
                <h2 className="text-sm font-semibold text-[var(--admin-ink)] mb-3">
                  Shipper đang giữ tiền COD
                </h2>
                {unsettledByCourier.map((group) => {
                  const active = group.courierId === activeCourierGroup?.courierId;
                  return (
                    <button
                      key={group.courierId}
                      type="button"
                      onClick={() => {
                        setSettlementCourierId(group.courierId);
                        setSelectedShipmentIds(null);
                      }}
                      className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        active
                          ? "border-[var(--admin-primary)] bg-[var(--admin-soft)]/70"
                          : "border-[var(--admin-line)] hover:bg-[var(--admin-soft)]/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[var(--admin-ink)]">
                          {group.courierName}
                        </span>
                        <span className="text-xs font-semibold text-[var(--admin-accent)]">
                          {group.items.length} đơn
                        </span>
                      </div>
                      {group.courierPhone && (
                        <div className="text-xs text-[var(--admin-muted)] mt-0.5">{group.courierPhone}</div>
                      )}
                      <div className="text-sm font-bold text-[var(--admin-primary)] mt-1">
                        {formatCurrency(group.total)}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Selected courier unsettled shipments */}
              <div className="lg:col-span-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 space-y-4">
                {activeCourierGroup && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-[var(--admin-ink)] m-0">
                          Đối soát COD · {activeCourierGroup.courierName}
                        </h2>
                        <p className="text-xs text-[var(--admin-muted)] mt-0.5 mb-0">
                          Chọn các vận đơn shipper đã nộp tiền mặt về cửa hàng để chốt đối soát.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={toggleSelectAllForCourier}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
                      >
                        {effectiveSelectedShipmentIds.length === activeCourierGroup.items.length
                          ? "Bỏ chọn tất cả"
                          : "Chọn tất cả"}
                      </button>
                    </div>

                    <div className="overflow-x-auto border border-[var(--admin-line)] rounded-lg">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead>
                          <tr className="bg-[var(--admin-soft)]/50 border-b border-[var(--admin-line)] text-xs text-[var(--admin-muted)] uppercase">
                            <th className="py-2.5 px-3 w-10"></th>
                            <th className="py-2.5 px-3">Vận đơn / Đơn</th>
                            <th className="py-2.5 px-3">Thu lúc</th>
                            <th className="py-2.5 px-3 text-right">Số tiền COD</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--admin-line)]/50">
                          {activeCourierGroup.items.map((item) => {
                            const checked = effectiveSelectedShipmentIds.includes(item.id);
                            return (
                              <tr key={item.id} className="hover:bg-[var(--admin-soft)]/40 transition-colors">
                                <td className="py-2.5 px-3">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleShipmentSelection(item.id)}
                                    className="rounded border-[var(--admin-line)] accent-[var(--admin-primary)]"
                                  />
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-[var(--admin-ink)]">
                                    #{item.id.slice(-8).toUpperCase()}
                                  </div>
                                  <Link
                                    to={`/admin/orders/${item.orderId}`}
                                    className="text-xs font-medium text-[var(--admin-primary)] hover:text-[var(--admin-hover)] hover:underline"
                                  >
                                    Đơn #{item.orderId.slice(-8).toUpperCase()}
                                  </Link>
                                </td>
                                <td className="py-2.5 px-3 text-xs text-[var(--admin-muted)]">
                                  {item.codCollectedAt ? formatDate(item.codCollectedAt) : "—"}
                                </td>
                                <td className="py-2.5 px-3 text-right font-semibold text-[var(--admin-ink)]">
                                  {formatCurrency(item.codAmount)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="rounded-xl bg-[var(--admin-paper)] border border-[var(--admin-line)] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm text-[var(--admin-muted)]">
                          Đã chọn <strong className="text-[var(--admin-ink)]">{effectiveSelectedShipmentIds.length}</strong> vận đơn
                        </span>
                        <span className="text-lg font-bold text-[var(--admin-primary)]">
                          Tổng cần nhận: {formatCurrency(selectedCodTotal)}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={settlementNote}
                        onChange={(e) => setSettlementNote(e.target.value)}
                        placeholder="Ghi chú đối soát (VD: Đã nhận đủ tiền mặt cuối ca chiều)..."
                        className="w-full rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] px-3 py-2 text-sm focus:border-[var(--admin-primary)] focus:outline-none"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={busy || effectiveSelectedShipmentIds.length === 0}
                          onClick={handleSettleCod}
                          className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--admin-primary)] text-[var(--admin-on-primary)] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {busy ? "Đang đối soát…" : "Xác nhận đã nhận đủ tiền COD"}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: Assign courier */}
      <Modal
        isOpen={Boolean(assignTarget)}
        onClose={() => !busy && setAssignTarget(null)}
        title={`Gán shipper · #${assignTarget?.id.slice(-8).toUpperCase() ?? ""}`}
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Chọn shipper nội bộ
            </label>
            <select
              value={assignCourierId}
              onChange={(e) => setAssignCourierId(e.target.value)}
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
              Ghi chú / lý do (tuỳ chọn)
            </label>
            <input
              type="text"
              value={assignReason}
              onChange={(e) => setAssignReason(e.target.value)}
              placeholder="VD: Gán ca sáng / đổi shipper"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setAssignTarget(null)}
              className="px-4 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || !assignCourierId}
              onClick={handleAssignSubmit}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--admin-primary)] text-[var(--admin-on-primary)] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? "Đang lưu…" : "Xác nhận"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: Transition status */}
      <Modal
        isOpen={Boolean(transitionTarget)}
        onClose={() => !busy && setTransitionTarget(null)}
        title={`Cập nhật trạng thái · #${transitionTarget?.id.slice(-8).toUpperCase() ?? ""}`}
      >
        <div className="space-y-4">
          {transitionTarget && (
            <div className="text-xs text-slate-500">
              Trạng thái hiện tại:{" "}
              <strong className="text-slate-800">
                {SHIPMENT_STATUS_LABELS[transitionTarget.status]}
              </strong>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Trạng thái tiếp theo
            </label>
            <select
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as ShipmentStatus)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {(transitionTarget ? SHIPMENT_TRANSITIONS[transitionTarget.status] : []).map((st) => (
                <option key={st} value={st}>
                  {SHIPMENT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {nextStatus === "DELIVERY_FAILED"
                ? "Lý do giao thất bại (bắt buộc)"
                : "Ghi chú (tuỳ chọn)"}
            </label>
            <textarea
              rows={3}
              value={transitionReason}
              onChange={(e) => setTransitionReason(e.target.value)}
              placeholder={
                nextStatus === "DELIVERY_FAILED"
                  ? "VD: Không liên hệ được khách..."
                  : "Nhập ghi chú nếu có..."
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setTransitionTarget(null)}
              className="px-4 py-2 text-sm rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={
                busy ||
                !nextStatus ||
                (nextStatus === "DELIVERY_FAILED" && !transitionReason.trim())
              }
              onClick={handleTransitionSubmit}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-[var(--admin-primary)] text-[var(--admin-on-primary)] hover:bg-[var(--admin-hover)] transition-colors cursor-pointer disabled:opacity-50"
            >
              {busy ? "Đang cập nhật…" : "Xác nhận"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: Timeline */}
      <Modal
        isOpen={Boolean(timelineShipment)}
        onClose={() => setTimelineShipment(null)}
        title={`Timeline vận đơn #${timelineShipment?.id.slice(-8).toUpperCase() ?? ""}`}
      >
        {timelineLoading ? (
          <Loading message="Đang tải timeline…" />
        ) : timelineShipment ? (
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
              <div>
                Đơn hàng:{" "}
                <Link
                  to={`/admin/orders/${timelineShipment.orderId}`}
                  className="font-semibold text-amber-700 hover:underline"
                >
                  #{timelineShipment.orderId.slice(-8).toUpperCase()}
                </Link>
              </div>
              <div>
                Shipper:{" "}
                <strong>{timelineShipment.assignedCourier?.name || "Chưa gán"}</strong>
              </div>
              <div>
                COD:{" "}
                <strong>{formatCurrency(timelineShipment.codAmount)}</strong>
                {timelineShipment.codSettledAt
                  ? ` · Đã đối soát (${formatDate(timelineShipment.codSettledAt)})`
                  : timelineShipment.codCollectedAt
                    ? ` · Đã thu (${formatDate(timelineShipment.codCollectedAt)})`
                    : ""}
              </div>
            </div>

            {!timelineShipment.events || timelineShipment.events.length === 0 ? (
              <p className="text-sm text-slate-500">Chưa có sự kiện nào.</p>
            ) : (
              <ol className="relative border-l-2 border-[var(--admin-line)] ml-2 space-y-4 pl-5 list-none">
                {timelineShipment.events.map((ev) => (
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
        ) : null}
      </Modal>
    </div>
  );
};
