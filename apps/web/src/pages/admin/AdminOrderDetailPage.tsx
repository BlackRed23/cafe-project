import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ordersApi } from "../../api/orders.api";
import { paymentsApi, type PaymentRefundRecord } from "../../api/payments.api";
import type { Order } from "../../types/order.types";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { Alert } from "../../components/common/Alert";
import { Modal } from "../../components/common/Modal";
import { Loading } from "../../components/common/Loading";
import { formatCurrency } from "../../utils/formatCurrency";
import { formatDate } from "../../utils/formatDate";
import { getPaymentMethodLabel } from "../../utils/payment";
import { getZoneLabel } from "../../utils/shipping";
import {
  beforePreparation,
  displayStatus,
  errorStatus,
  lifecycle,
  nextStatus,
  salesError,
  salesLabels,
} from "../../features/sales/salesFeedback";
import { SalesOperations } from "../../features/sales/SalesOperations";
import { OrderShipmentTab } from "../../features/shipment/OrderShipmentTab";
import "../../features/sales/sales.css";

export const AdminOrderDetailPage = () =>
  <SalesDetail />;
type Action = {
  kind: "status" | "payment" | "refund" | "request_refund" | "attest_cash_refund";
  label: string;
  status?: string;
  expectedVersion?: number;
};

const REFUND_STATUS_LABELS: Record<string, string> = {
  REQUESTED: "Đã tạo yêu cầu hoàn tiền",
  PENDING: "Đang xử lý hoàn tiền",
  SUCCEEDED: "Đã hoàn tiền thành công",
  FAILED: "Hoàn tiền thất bại",
};

const extractServerErrorMessage = (error: unknown): string | null => {
  const message = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data?.message;
  return typeof message === "string" && message.trim() ? message.trim() : null;
};
function SalesDetail() {
  const { id } = useParams();
  return <SalesDetailContent key={id} id={id} />;
}
function SalesDetailContent({ id }: { id?: string }) {
  const { isAdmin, isStaff } = useAuth();
  const toast = useToast();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const [activeTab, setActiveTab] = useState<"detail" | "shipment">("detail");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [confirmBankTxnRef, setConfirmBankTxnRef] = useState("");
  const [confirmNote, setConfirmNote] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundApprovalRef, setRefundApprovalRef] = useState("");
  const [refundRequestId, setRefundRequestId] = useState("");
  const [cashReceiptRef, setCashReceiptRef] = useState("");
  const [activeRefund, setActiveRefund] = useState<PaymentRefundRecord | null>(null);
  const lock = useRef(false);
  const reload = async () => {
    if (id) {
      const row = await ordersApi.getOrderById(id);
      setOrder(row);
      setStale(false);
    }
  };
  useEffect(() => {
    let active = true;
    if (id)
      ordersApi
        .getOrderById(id)
        .then((row) => {
          if (active) setOrder(row);
        })
        .catch((e) => {
          if (active) setError(salesError(e, "Không thể tải đơn hàng."));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    return () => {
      active = false;
    };
  }, [id]);
  async function perform() {
    if (!order || !action || lock.current || stale) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (action.kind === "status")
        setOrder(
          await ordersApi.updateOrderStatus(order.id, {
            status: action.status,
            expectedVersion: action.expectedVersion,
          }),
        );
      else if (action.kind === "payment")
        setOrder(
          await ordersApi.confirmPayment(order.id, {
            ...(confirmNote.trim() ? { note: confirmNote.trim() } : {}),
            ...(order.paymentMethod === "VIET_QR" && confirmBankTxnRef.trim()
              ? { bankTxnRef: confirmBankTxnRef.trim() }
              : {}),
          }),
        );
      else if (action.kind === "request_refund") {
        if (!isAdmin) throw new Error("Chỉ ADMIN mới có quyền tạo yêu cầu hoàn tiền.");
        if (!order.payment?.id) throw new Error("Payment missing");
        const cleanAmount = refundAmount.trim();
        const cleanReason = refundReason.trim();
        const cleanApproval = refundApprovalRef.trim();
        if (!/^[1-9]\d{0,11}$/.test(cleanAmount)) {
          throw new Error("Số tiền hoàn phải là số VND nguyên dương.");
        }
        if (Number(cleanAmount) > Math.round(order.payment.amount)) {
          throw new Error("Số tiền hoàn không được vượt quá số tiền đã thanh toán.");
        }
        if (cleanReason.length < 8) {
          throw new Error("Lý do hoàn tiền phải có ít nhất 8 ký tự.");
        }
        if (cleanApproval.length < 8) {
          throw new Error("Mã phê duyệt phải có ít nhất 8 ký tự.");
        }
        const createdRefund = await paymentsApi.requestRefund(order.payment.id, {
          requestId: refundRequestId,
          amount: cleanAmount,
          reason: cleanReason,
          approvalRef: cleanApproval,
        });
        setActiveRefund(createdRefund);
      } else if (action.kind === "attest_cash_refund") {
        if (!isAdmin) throw new Error("Chỉ ADMIN mới có quyền xác nhận biên nhận hoàn tiền.");
        if (!order.payment?.id || !activeRefund?.id) {
          throw new Error("Thiếu thông tin giao dịch hoặc yêu cầu hoàn tiền.");
        }
        const cleanReceipt = cashReceiptRef.trim();
        if (!/^[a-zA-Z0-9_-]{8,120}$/.test(cleanReceipt)) {
          throw new Error("Mã biên nhận phải dài 8–120 ký tự, chỉ gồm chữ, số, '-' hoặc '_'.");
        }
        const attested = await paymentsApi.attestCashRefund(
          order.payment.id,
          activeRefund.id,
          { receiptRef: cleanReceipt },
        );
        setActiveRefund(attested);
      } else if (action.kind === "refund") {
        if (!isAdmin) throw new Error("Chỉ ADMIN mới có quyền xác nhận hoàn tiền.");
        if (!order.payment?.id) throw new Error("Payment missing");
        const payment = await paymentsApi.markPaymentRefunded(
          order.payment.id,
          refundReason.trim() || undefined,
        );
        if (!payment?.id || payment.status !== "REFUNDED")
          throw new Error("Refund response not confirmed");
        setOrder({ ...order, payment, paymentStatus: "REFUNDED" });
      } else throw new Error("Payment missing");
      toast.success(`${action.label}: máy chủ đã xác nhận.`);
      setAction(null);
      setConfirmBankTxnRef("");
      setConfirmNote("");
      setRefundReason("");
      setCashReceiptRef("");
      try {
        await reload();
      } catch {
        setError(
          "Thao tác đã thành công; chưa tải được dữ liệu mới. Vui lòng tải lại.",
        );
        setStale(true);
      }
    } catch (e) {
      const serverMsg = extractServerErrorMessage(e);
      const localMsg =
        e instanceof Error && !errorStatus(e) ? e.message : null;
      const msg = serverMsg || localMsg || salesError(e);
      setError(msg);
      toast.error(msg);
      if (errorStatus(e) === 409) setStale(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (loading) return <Loading message="Đang tải đơn hàng…" />;
  if (!order)
    return (
      <div className="sales-workspace">
        <Alert tone="danger">{error || "Không tìm thấy đơn hàng."}</Alert>
        <Link to="/admin/orders">Về danh sách</Link>
      </div>
    );
  const state = displayStatus(order),
    next = nextStatus(order),
    role = isAdmin || isStaff;
  const pendingReplacement = order.itemHistory?.some(
    (item) =>
      item.originalItemId &&
      item.attemptType === "SALE" &&
      item.consumptionStatus === "PENDING" &&
      !item.replacedAt,
  ) ?? false;
  const manualPayment =
    role &&
    state !== "CANCELLED" &&
    order.paymentStatus === "PENDING" &&
    (order.paymentMethod === "CASH" || order.paymentMethod === "VIET_QR");
  const isPaymentRefunded =
    order.paymentStatus === "REFUNDED" || order.payment?.status === "REFUNDED";
  const canMarkRefunded =
    isAdmin &&
    !isPaymentRefunded &&
    order.payment?.method === "CASH" &&
    order.payment.status === "PAID" &&
    order.payment.failureCode === "REFUND_REQUIRED";
  const canRequestRefund =
    isAdmin &&
    !isPaymentRefunded &&
    order.payment?.status === "PAID" &&
    (order.payment.method === "CASH" || order.payment.method === "VIET_QR");
  const canAttestCashRefund =
    isAdmin &&
    !isPaymentRefunded &&
    order.payment?.method === "CASH" &&
    order.payment.status === "PAID" &&
    activeRefund?.status === "REQUESTED";
  const openStatus = (status: string) =>
    setAction({
      kind: "status",
      status,
      label: salesLabels[status],
      expectedVersion: order.version,
    });
  const openRequestRefund = () => {
    if (!isAdmin || !order.payment) return;
    setError("");
    setRefundAmount(String(Math.round(order.payment.amount)));
    setRefundReason("");
    setRefundApprovalRef(`ADMIN-REFUND-${order.id.slice(-8).toUpperCase()}`);
    setRefundRequestId(`ref_${Date.now()}_${order.id.slice(-6).replace(/[^a-zA-Z0-9]/g, "")}`);
    setAction({
      kind: "request_refund",
      label: "Tạo yêu cầu hoàn tiền",
    });
  };
  const openMarkRefunded = () => {
    if (!isAdmin || !order.payment) return;
    setError("");
    setRefundReason("");
    setAction({
      kind: "refund",
      label: "Xác nhận đã hoàn tiền mặt",
    });
  };
  const openAttestCashRefund = () => {
    if (!isAdmin || !activeRefund) return;
    setError("");
    setCashReceiptRef(`CASH-RCPT-${order.id.slice(-8).toUpperCase()}`);
    setAction({
      kind: "attest_cash_refund",
      label: "Xác nhận biên nhận hoàn tiền mặt",
    });
  };
  const refreshActiveRefund = async () => {
    if (!isAdmin || !order.payment?.id || !activeRefund?.id || busy) return;
    try {
      setBusy(true);
      const latest = await paymentsApi.getRefund(order.payment.id, activeRefund.id);
      setActiveRefund(latest);
      if (latest.status === "SUCCEEDED") {
        await reload();
      }
    } catch (e) {
      const msg = extractServerErrorMessage(e) || salesError(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sales-workspace">
      <Link className="sales-link" to="/admin/orders">
        ← Danh sách đơn hàng
      </Link>
      <header className="sales-header">
        <div>
          <p className="sales-eyebrow">
            CHI TIẾT ĐƠN HÀNG · PHIÊN BẢN {order.version ?? "—"}
          </p>
          <h1>Đơn #{order.id.slice(-8).toUpperCase()}</h1>
          <p>{formatDate(order.createdAt)}</p>
        </div>
        <div className="sales-actions">
          <span className="sales-badge" data-status={state}>
            {salesLabels[state] || state}
          </span>
          <button
            disabled={busy}
            onClick={async () => {
              try {
                await reload();
                setAction(null);
                setError("");
              } catch (e) {
                setError(salesError(e));
              }
            }}
          >
            Tải lại
          </button>
        </div>
      </header>
      {error && <Alert tone="danger">{error}</Alert>}
      <ol className="sales-timeline" aria-label="Tiến trình đơn hàng">
        {lifecycle.map((step, index) => (
          <li
            key={step}
            aria-current={state === step ? "step" : undefined}
            data-done={
              state !== "CANCELLED" &&
              index <= lifecycle.indexOf(state as (typeof lifecycle)[number])
            }
          >
            <span>{index + 1}</span>
            {salesLabels[step]}
          </li>
        ))}
      </ol>
      {state === "CANCELLED" && (
        <Alert tone="warning">
          Đơn đã hủy. Lịch sử tiêu hao và thanh toán được giữ nguyên.
        </Alert>
      )}
      <div className="flex items-center gap-2 border-b border-[var(--admin-line)] mb-4">
        <button
          type="button"
          onClick={() => setActiveTab("detail")}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === "detail"
              ? "border-[var(--admin-primary)] text-[var(--admin-primary)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]/50"
          }`}
        >
          Chi tiết đơn hàng
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("shipment")}
          className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === "shipment"
              ? "border-[var(--admin-primary)] text-[var(--admin-primary)]"
              : "border-transparent text-[var(--admin-muted)] hover:text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]/50"
          }`}
        >
          Vận đơn giao hàng (Shipment)
        </button>
      </div>
      {activeTab === "shipment" ? (
        <OrderShipmentTab order={order} onOrderRefresh={reload} />
      ) : (
        <>
      <div className="sales-detail-grid">
        <div className="sales-stack">
          <section className="sales-panel">
            <h2>Thông tin đơn hàng</h2>
            <div className="sales-info-grid">
              <div>
                <h3>Khách hàng</h3>
                <p>{order.customer?.name || "Khách hàng"}</p>
                <p>{order.customer?.email}</p>
              </div>
              <div>
                <h3>Giao hàng</h3>
                <p>{order.shippingName || "Chưa cung cấp"}</p>
                <p>{order.shippingPhone}</p>
                <p>{order.shippingAddress}</p>
                {order.shippingZone && (
                  <p>{getZoneLabel(order.shippingZone)}</p>
                )}
              </div>
            </div>
            <h3>Ghi chú</h3>
            <p>{order.note || "Không có ghi chú."}</p>
          </section>
          <section className="sales-panel">
            <h2>Món trong đơn</h2>
            <p className="sales-muted">
              Giá, công thức và giá vốn theo dữ liệu đã ghi nhận.
            </p>
            {order.items?.map((item) => (
              <article className="sales-item" key={item.id}>
                <div className="sales-line">
                  <div>
                    <h3>
                      {item.productName || item.product?.name || item.productId}
                    </h3>
                    <p>
                      {item.quantity} ×{" "}
                      {formatCurrency(item.unitPrice ?? item.price)}
                    </p>
                  </div>
                  <strong>
                    {formatCurrency(
                      item.subtotal ?? item.price * item.quantity,
                    )}
                  </strong>
                </div>
                {item.toppings?.map((t) => (
                  <p key={t.id}>
                    + {t.toppingName || "Topping"} × {t.quantity} ·{" "}
                    {formatCurrency((t.unitPrice ?? t.price) * t.quantity)}
                  </p>
                ))}
                <small>
                  Công thức v{item.recipeVersion ?? "—"} ·{" "}
                  {salesLabels[item.consumptionStatus ?? ""] ||
                    item.consumptionStatus}
                </small>
                {item.totalCost != null && (
                  <p>Giá vốn: {formatCurrency(item.totalCost)}</p>
                )}
                {item.ingredientCost != null && (
                  <small>
                    Nguyên liệu: {formatCurrency(item.ingredientCost)} ·
                    Topping: {formatCurrency(item.toppingCost ?? 0)}
                  </small>
                )}
                {item.grossProfit != null && (
                  <p>Lợi nhuận gộp: {formatCurrency(item.grossProfit)}</p>
                )}
              </article>
            ))}
          </section>
          <section className="sales-panel">
            <h2>Lịch sử món</h2>
            <p className="sales-muted">
              Bao gồm món vô hiệu, món đã thay và lần pha lại.
            </p>
            <div className="sales-table-wrap">
              <table className="sales-table">
                <thead>
                  <tr>
                    <th>Món / liên kết</th>
                    <th>Loại</th>
                    <th>Giá ghi nhận</th>
                    <th>Tiêu hao</th>
                  </tr>
                </thead>
                <tbody>
                  {order.itemHistory?.map((item) => (
                    <tr key={item.id}>
                      <td>
                        {item.productId}
                        <small>
                          #{item.id.slice(-8)}
                          {item.originalItemId &&
                            ` ← #${item.originalItemId.slice(-8)}`}
                        </small>
                        <small>
                          Công thức v{item.recipeVersion ?? "—"}
                          {item.replacedAt && " · Đã thay thế"}
                        </small>
                      </td>
                      <td>
                        {salesLabels[item.attemptType ?? ""] ||
                          item.attemptType}
                      </td>
                      <td>
                        {item.quantity} × {formatCurrency(item.price)}
                      </td>
                      <td>
                        {salesLabels[item.consumptionStatus ?? ""] ||
                          item.consumptionStatus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <aside className="sales-stack">
          <section className="sales-panel">
            <h2>Thanh toán</h2>
            <p>
              {getPaymentMethodLabel(order.paymentMethod)} ·{" "}
              {order.paymentStatus === "PENDING"
                ? "Chờ thanh toán"
                : salesLabels[order.paymentStatus] || order.paymentStatus}
            </p>
            <dl className="sales-totals">
              {[
                ["Tiền hàng", order.totalAmount - (order.shippingFee ?? 0)],
                ["Vận chuyển", order.shippingFee],
                ["Tổng gốc", order.totalAmount],
                ["Điều chỉnh", order.adjustmentTotal],
                ["Phải trả sau điều chỉnh", order.adjustedPayable],
                ["Cần thu thêm", order.additionalAmountDue],
                ["Cần hoàn", order.refundDue],
                ["Giá vốn", order.totalCogs],
                ["Lợi nhuận gộp", order.grossProfit],
              ].map(
                ([label, value]) =>
                  value != null && (
                    <div key={String(label)}>
                      <dt>{label}</dt>
                      <dd>{formatCurrency(Number(value))}</dd>
                    </div>
                  ),
              )}
            </dl>
            {order.payment && (
              <p className="sales-muted">
                Giao dịch #{order.payment.id.slice(-8)} ·{" "}
                {formatCurrency(order.payment.amount)} ·{" "}
                {salesLabels[order.payment.status] || order.payment.status}
                {order.payment.merchantRef &&
                  ` · Mã CK: ${order.payment.merchantRef}`}
                {order.payment.providerTxnId &&
                  ` · Mã GD: ${order.payment.providerTxnId}`}
                {order.payment.paidAt &&
                  ` · ${formatDate(order.payment.paidAt)}`}
              </p>
            )}
            <p className="sales-muted">
              Điều chỉnh không đồng nghĩa đã thu tiền hoặc hoàn tiền.
            </p>
            {order.payment?.failureCode === "REFUND_REQUIRED" && !isPaymentRefunded && (
              <Alert tone="warning">
                Cần hoàn tiền riêng. Hoàn tiền trực tuyến phải đối soát với nhà
                cung cấp.
              </Alert>
            )}
            {isPaymentRefunded && (
              <Alert tone="success">
                Giao dịch đã được hoàn tiền ({salesLabels.REFUNDED}).
              </Alert>
            )}
            {isAdmin && activeRefund && (
              <div className="mt-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[var(--admin-ink)]">
                    Yêu cầu hoàn tiền #{activeRefund.id.slice(-8).toUpperCase()}
                  </strong>
                  <span className="sales-badge" data-status={activeRefund.status}>
                    {REFUND_STATUS_LABELS[activeRefund.status] || activeRefund.status}
                  </span>
                </div>
                <p>Số tiền: <strong>{formatCurrency(Number(activeRefund.amount))}</strong></p>
                <p>Lý do: {activeRefund.reason}</p>
                <p>Mã duyệt: <span className="font-mono">{activeRefund.approvalRef}</span></p>
                {activeRefund.providerRefundId && (
                  <p>Biên nhận / Mã hoàn: <span className="font-mono">{activeRefund.providerRefundId}</span></p>
                )}
                <div className="pt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={refreshActiveRefund}
                  >
                    Cập nhật trạng thái hoàn tiền
                  </button>
                  {canAttestCashRefund && (
                    <button
                      type="button"
                      className="sales-primary"
                      disabled={busy || stale}
                      onClick={openAttestCashRefund}
                    >
                      Xác nhận biên nhận hoàn tiền mặt
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
          {role && (
            <section className="sales-panel">
              <h2>Thao tác đơn hàng</h2>
              <div className="sales-action-stack">
                {next && (
                  <button
                    className="sales-primary"
                    disabled={busy || stale || order.version == null || (next === "COMPLETED" && pendingReplacement)}
                    onClick={() => openStatus(next)}
                  >
                    {next === "CONFIRMED"
                      ? "Xác nhận đơn"
                      : next === "PREPARING"
                        ? "Bắt đầu pha chế"
                        : "Hoàn thành đơn"}
                  </button>
                )}
                {next === "COMPLETED" && pendingReplacement && (
                  <Alert tone="warning">
                    Còn món thay thế chưa pha. Hoàn tất pha chế các món này trước khi kết thúc đơn.
                  </Alert>
                )}
                {beforePreparation(order) && (
                  <button
                    disabled={busy || stale || order.version == null}
                    onClick={() => openStatus("CANCELLED")}
                  >
                    Hủy trước pha chế
                  </button>
                )}
                {manualPayment && (
                  <button
                    disabled={busy || stale}
                    onClick={() => {
                      setConfirmBankTxnRef("");
                      setConfirmNote("");
                      setAction({
                        kind: "payment",
                        label: "Xác nhận đã nhận tiền",
                      });
                    }}
                  >
                    Xác nhận đã nhận tiền
                  </button>
                )}
                {canMarkRefunded && (
                  <button
                    type="button"
                    disabled={busy || stale}
                    onClick={openMarkRefunded}
                  >
                    {order.payment?.method === "CASH"
                      ? "Xác nhận đã hoàn tiền mặt"
                      : "Xác nhận đã hoàn tiền"}
                  </button>
                )}
                {canRequestRefund && (
                  <button
                    type="button"
                    disabled={busy || stale}
                    onClick={openRequestRefund}
                  >
                    Tạo yêu cầu hoàn tiền
                  </button>
                )}
                {canAttestCashRefund && (
                  <button
                    type="button"
                    className="sales-primary"
                    disabled={busy || stale}
                    onClick={openAttestCashRefund}
                  >
                    Xác nhận biên nhận hoàn tiền mặt
                  </button>
                )}
              </div>
              <p className="sales-muted">
                Xác nhận giữ nguyên tồn vật lý. Bắt đầu pha chế tiêu hao nguyên
                liệu; hoàn thành không trừ lần nữa.
              </p>
            </section>
          )}
        </aside>
      </div>
      <SalesOperations
        order={order}
        onRefresh={reload}
        disabled={busy || stale}
      />
        </>
      )}
      <Modal
        isOpen={!!action}
        onClose={() => {
          if (!busy) {
            setAction(null);
            setConfirmBankTxnRef("");
            setConfirmNote("");
            setRefundReason("");
            setCashReceiptRef("");
          }
        }}
        title={action?.label || "Xác nhận"}
      >
        <div className="sales-workspace sales-form">
          {error && <Alert tone="danger">{error}</Alert>}
          <p>
            {action?.status === "PREPARING"
              ? "Bắt đầu tiêu hao nguyên liệu theo FEFO. Xác nhận bắt đầu pha chế?"
              : action?.status === "COMPLETED"
                ? "Hoàn thành đơn, không tiêu hao kho thêm. Thanh toán được xử lý riêng."
                : action?.kind === "refund"
                  ? order.payment?.method === "CASH"
                    ? "Chỉ xác nhận sau khi đã thực trả tiền mặt cho khách."
                    : "Chỉ xác nhận sau khi đã đối soát hoàn tiền chuyển khoản cho khách."
                  : action?.kind === "request_refund"
                    ? `Tạo yêu cầu hoàn tiền cho giao dịch ${getPaymentMethodLabel(order.payment?.method ?? order.paymentMethod)} đã thanh toán (chỉ ADMIN).`
                    : action?.kind === "attest_cash_refund"
                      ? "Xác nhận biên nhận đã hoàn tiền mặt cho yêu cầu hoàn tiền đang chờ."
                      : action?.kind === "payment"
                        ? order.paymentMethod === "VIET_QR"
                          ? "Đối chiếu sao kê ngân hàng trước khi xác nhận đã nhận tiền chuyển khoản VietQR."
                          : "Chỉ xác nhận khi đã thực nhận tiền từ khách."
                        : `Xác nhận thao tác “${action?.label}”?`}
          </p>
          {action?.kind === "refund" && (
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3 text-sm">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Lý do / ghi chú hoàn tiền
                </span>
                <textarea
                  rows={3}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: Đã hoàn đủ tiền cho khách theo yêu cầu hủy/trả hàng"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
            </div>
          )}
          {action?.kind === "request_refund" && order.payment && (
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3 text-sm">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                  Số tiền đã thanh toán tối đa
                </span>
                <p className="mt-0.5 font-bold text-[var(--admin-ink)]">
                  {formatCurrency(order.payment.amount)}
                </p>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Số tiền hoàn (VND) *
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value.replace(/[^\d]/g, ""))}
                  disabled={busy}
                  placeholder="Ví dụ: 50000"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm font-mono text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Lý do hoàn tiền (tối thiểu 8 ký tự) *
                </span>
                <textarea
                  rows={3}
                  maxLength={500}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: Khách hủy đơn sau khi đã chuyển khoản / trả hàng không đạt chất lượng"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Mã phê duyệt (tối thiểu 8 ký tự) *
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={refundApprovalRef}
                  onChange={(e) => setRefundApprovalRef(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: ADMIN-REFUND-20261231"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm font-mono text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
            </div>
          )}
          {action?.kind === "attest_cash_refund" && activeRefund && (
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3 text-sm">
              <p className="text-xs text-[var(--admin-muted)]">
                Yêu cầu #{activeRefund.id.slice(-8).toUpperCase()} · Số tiền:{" "}
                <strong>{formatCurrency(Number(activeRefund.amount))}</strong>
              </p>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Mã biên nhận hoàn tiền mặt (8–120 ký tự) *
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={cashReceiptRef}
                  onChange={(e) => setCashReceiptRef(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: CASH-RCPT-20261231"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm font-mono text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
            </div>
          )}
          {action?.kind === "payment" && order.paymentMethod === "VIET_QR" && (
            <div className="flex flex-col gap-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-paper)] p-3 text-sm">
              <div>
                <span className="text-xs font-semibold uppercase tracking-wide text-[var(--admin-muted)]">
                  Mã nội dung chuyển khoản (merchantRef)
                </span>
                <p className="mt-0.5 font-mono text-base font-bold text-[var(--admin-ink)]">
                  {order.payment?.merchantRef || `CF${order.id.slice(-8).toUpperCase()}`}
                </p>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Mã giao dịch sao kê ngân hàng (bankTxnRef)
                </span>
                <input
                  type="text"
                  value={confirmBankTxnRef}
                  onChange={(e) => setConfirmBankTxnRef(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: FT26354123456"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm font-mono text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--admin-ink)]">
                  Ghi chú xác nhận
                </span>
                <textarea
                  rows={2}
                  value={confirmNote}
                  onChange={(e) => setConfirmNote(e.target.value)}
                  disabled={busy}
                  placeholder="Ví dụ: Đã kiểm tra tiền vào tài khoản MB lúc 21:30"
                  className="rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 text-sm text-[var(--admin-ink)] placeholder:text-[var(--admin-muted)] focus:border-[var(--admin-primary)] focus:outline-none"
                />
              </label>
            </div>
          )}
          <button
            className="sales-primary"
            disabled={busy || stale}
            onClick={perform}
          >
            {busy ? "Đang xử lý…" : "Xác nhận"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
