import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  CheckCircle,
  ClipboardList,
  Inbox,
  ShoppingCart,
  X,
} from "lucide-react";
import { useToast } from "../../contexts/ToastContext";
import { agentLogsApi } from "../../api/agentLogs.api";
import { inventoryApi } from "../../api/inventory.api";
import { ordersApi } from "../../api/orders.api";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import type { AgentLog } from "../../types/agentLog.types";
import type { Inventory } from "../../types/inventory.types";
import type { Order } from "../../types/order.types";
import type { PurchaseRequest } from "../../types/purchaseRequest.types";

import { asRecord, buildAgentNotification, isPrCreatedLog, timeOf, type Notification } from './agentNotification';

import { useAuth } from "../../contexts/AuthContext";

function buildNotifications(
  lowStock: Inventory[],
  pendingPRs: PurchaseRequest[],
  agentLogs: AgentLog[],
  orders: Order[]
): Notification[] {
  const items: Notification[] = [];
  for (const order of orders) {
    for (const op of order.operations ?? []) {
      if (op.kind === "REMAKE" && op.status === "APPLIED") items.push({
        id: `remake-${op.id}`, type: "new_order", title: "Đã pha lại món",
        description: `Đơn #${order.id.slice(-8)} · ${op.reason}`,
        link: `/admin/orders/${order.id}`, time: timeOf(op.createdAt),
      });
    }
  }

  const seenAgentLogs = new Set<string>();
  const prIdsFromAgent = new Set<string>();
  const filteredAgentLogs = [];
  for (const log of agentLogs) {
    const isDirectRestoreAction = [
      'SIMULATION_RESTORE_AGENT_SKIPPED',
      'SIMULATION_RESTORE_STOCK_SUFFICIENT',
      'SIMULATION_RESTORE_AGENT_DISABLED',
      'SIMULATION_RESTORE_VERIFICATION_FAILED',
    ].includes(log.action || '');
    const isReconciliationAction = [
      'PR_CANCEL_RECOMMENDED',
      'PR_DECREASE_RECOMMENDED',
      'PR_INCREASE_RECOMMENDED',
      'PR_KEEP_RECOMMENDED',
      'PR_CANCEL_CONFIRMED',
      'PR_RECONCILIATION_STALE',
    ].includes(log.action || '');
    const out = asRecord(log.output);
    const prId = String(out?.purchaseRequestId || log.purchaseRequestId || '');
    const isPrCreated = isPrCreatedLog(log);
    const key = isPrCreated && prId
      ? `PR_CREATED:${prId}`
      : isReconciliationAction
        ? `${log.action}:${prId}:${String(out?.stateVersion || '')}:${String(out?.decision || '')}`
        : isDirectRestoreAction || log.action === 'AGENT_ALERT_RECOVERY' || log.action === 'AGENT_SCAN_RECOVERY' || log.action === 'BACKEND_LOW_STOCK_ALERT' || log.action === 'AGENT_INVENTORY_EVENT_ACCEPTED' || (log.action === 'AGENT_PENDING_PR_HELD' && out?.state === 'EXISTS')
          ? log.id
          : `${log.productId || log.ingredientId || 'none'}:${log.action || 'none'}:${log.reason || 'none'}:${prId}`;
    if (!seenAgentLogs.has(key)) {
      seenAgentLogs.add(key);
      filteredAgentLogs.push(log);
      if (isPrCreated && prId) prIdsFromAgent.add(prId);
    }
  }

  filteredAgentLogs.forEach((log) => {
    const notification = buildAgentNotification(log);
    if (notification && items.length < 10) items.push(notification);
  });

  if (items.length < 15) {
    orders
      .filter((order) => order.status === "PENDING" || order.status === "PROCESSING")
      .slice(0, 3)
      .forEach((order) => {
        items.push({
          id: `order-${order.id}`,
          type: "new_order",
          title: order.status === "PENDING" ? "Đơn hàng mới chờ duyệt" : "Đơn hàng đang chờ xử lý",
          description: `Đơn hàng #${order.id.slice(-8).toUpperCase()} trị giá ${order.totalAmount.toLocaleString()}đ`,
          link: `/admin/orders/${order.id}`,
          time: timeOf(order.createdAt),
        });
      });

    lowStock.slice(0, 3).forEach((inventory) => {
      const name = inventory.product?.name || "Sản phẩm không rõ";
      const min = inventory.minThreshold ?? inventory.min_threshold ?? 5;
      items.push({
        id: `low-${inventory.id}`,
        type: "low_stock",
        title: "Tồn kho sắp hết",
        description: `"${name}" còn ${inventory.availableStock ?? inventory.quantity} đơn vị khả dụng (ngưỡng tối thiểu: ${min})`,
        link: "/admin/inventory",
        time: "Vừa cập nhật",
      });
    });

    pendingPRs.filter((request) => !prIdsFromAgent.has(request.id)).slice(0, 3).forEach((request) => {
      const name = request.product?.name || "Sản phẩm không rõ";
      items.push({
        id: `pr-${request.id}`,
        type: "purchase_request",
        title: "Yêu cầu mua hàng mới",
        description: `Yêu cầu nhập "${name}" đang chờ phê duyệt`,
        link: `/admin/purchase-requests/${request.id}`,
        time: timeOf(request.createdAt || request.created_at),
      });
    });
  }

  return items;
}

const ICON_MAP = {
  low_stock: {
    icon: <AlertTriangle size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-amber-700",
    dot: "bg-amber-500",
  },
  purchase_request: {
    icon: <ShoppingCart size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-blue-700",
    dot: "bg-blue-500",
  },
  agent_error: {
    icon: <Bot size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-rose-700",
    dot: "bg-rose-500",
  },
  agent_success: {
    icon: <CheckCircle size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-emerald-700",
    dot: "bg-emerald-500",
  },
  new_order: {
    icon: <ClipboardList size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-purple-700",
    dot: "bg-purple-500",
  },
  success: {
    icon: <CheckCircle size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-emerald-700",
    dot: "bg-emerald-500",
  },
  error: {
    icon: <X size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-rose-700",
    dot: "bg-rose-500",
  },
  warning: {
    icon: <AlertTriangle size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-amber-700",
    dot: "bg-amber-500",
  },
  info: {
    icon: <Bell size={16} />,
    bg: "bg-[var(--admin-soft)]",
    border: "border-[var(--admin-line)]",
    color: "text-blue-700",
    dot: "bg-blue-500",
  },
};

const NOTIFICATION_POLL_INTERVAL_MS = 30_000;
const SELF_DISPATCH_EVENT_SOURCE = "notification-panel";

export const NotificationPanel: React.FC = () => {
  const { user, isAdmin, isStaff } = useAuth();
  const storageKey = `admin_read_notifications:${user?.role}:${user?.id}`;
  const [open, setOpen] = useState(false);
  const [apiNotifications, setApiNotifications] = useState<Notification[]>([]);
  const globalToast = useToast();
  const isInitialMount = useRef(true);
  const lastLogId = useRef<string | null>(null);
  const lastAgentLogs = useRef<AgentLog[]>([]);
  const lastConnectionToastAt = useRef(0);
  const toastedKeys = useRef<Set<string>>(new Set());
  const requestRefreshRef = useRef<((mode: "poll" | "silent" | "interactive") => void) | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [loading, setLoading] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  useEffect(() => {
    if (!isAdmin && !isStaff) {
      requestRefreshRef.current = null;
      return;
    }
    let cancelled = false;
    let fetching = false;
    let pendingRefresh = false;
    let pendingInteractive = false;
    let coalesceTimer: ReturnType<typeof setTimeout> | null = null;
    let queuedMode: "poll" | "silent" | "interactive" | null = null;

    const clearCoalesceTimer = () => {
      if (coalesceTimer !== null) {
        clearTimeout(coalesceTimer);
        coalesceTimer = null;
      }
    };

    const fetchNotifications = async (mode: "poll" | "silent" | "interactive"): Promise<void> => {
      if (cancelled) return;
      if (mode === "poll" && typeof document !== "undefined" && document.hidden) {
        return;
      }
      if (fetching) {
        if (mode !== "poll") {
          pendingRefresh = true;
          if (mode === "interactive") {
            pendingInteractive = true;
          }
        }
        return;
      }
      fetching = true;
      const showLoading = mode === "interactive";
      if (showLoading && !cancelled) setLoading(true);
      try {
        const [inventoryResult, purchaseResult, logResult, orderResult] = await Promise.allSettled([
          inventoryApi.getLowStock(),
          isAdmin ? purchaseRequestsApi.getPurchaseRequests({ status: "PENDING" }) : Promise.resolve([]),
          isAdmin ? agentLogsApi.getAgentLogs({ page: 1, limit: 20 }) : Promise.resolve([]),
          ordersApi.getOrders(),
        ]);

        if (cancelled) return;
        lastAgentLogs.current = isAdmin && logResult.status === "fulfilled" ? logResult.value : [];
        const agentLogs = lastAgentLogs.current;
        
        if (!isInitialMount.current && logResult.status === "fulfilled") {
            const newLogs = [];
            for (const log of agentLogs) {
                if (log.id === lastLogId.current) break;
                newLogs.push(log);
            }
            let hasNewPrCreated = false;
            newLogs.reverse().forEach(log => {
                const reason = log.reason || "";
                const result = log.result || "";
                const action = log.action || "";
                const output = (log.output as { notification?: { title?: string; description?: string; productName?: string; batchCode?: string; daysLeft?: number } } | undefined) || {};
                const notification = output.notification || {};
                const pName = notification.productName || log.productName || "sản phẩm";
                // Immediate restore outcomes are already toasted from the HTTP response on AdminSimulateSalePage.
                if ([
                  'SIMULATION_RESTORE_AGENT_SKIPPED',
                  'SIMULATION_RESTORE_STOCK_SUFFICIENT',
                  'SIMULATION_RESTORE_AGENT_DISABLED',
                  'SIMULATION_RESTORE_VERIFICATION_FAILED',
                ].includes(action)) {
                    return;
                }
                if (isPrCreatedLog(log)) {
                    const prId = String(asRecord(log.output)?.purchaseRequestId || log.purchaseRequestId || '');
                    const toastKey = prId ? `PR_CREATED:${prId}` : `PR_CREATED:${log.id}`;
                    if (toastedKeys.current.has(toastKey)) return;
                    toastedKeys.current.add(toastKey);
                    const notice = buildAgentNotification(log);
                    if (notice) {
                        hasNewPrCreated = true;
                        if (notice.type === 'warning') globalToast.warning(notice.title, notice.description, notice.actionUrl);
                        else globalToast.success(notice.title, notice.description, notice.actionUrl);
                    }
                    return;
                }
                if ([
                  'PR_CANCEL_RECOMMENDED',
                  'PR_DECREASE_RECOMMENDED',
                  'PR_INCREASE_RECOMMENDED',
                  'PR_KEEP_RECOMMENDED',
                  'PR_CANCEL_CONFIRMED',
                  'PR_RECONCILIATION_STALE'
                ].includes(action)) {
                    const notice = buildAgentNotification(log);
                    if (notice) {
                        if (action === 'PR_CANCEL_CONFIRMED') globalToast.success(notice.title, notice.description, notice.actionUrl);
                        else if (action === 'PR_KEEP_RECOMMENDED') globalToast.info(notice.title, notice.description, notice.actionUrl);
                        else globalToast.warning(notice.title, notice.description, notice.actionUrl);
                    }
                    return;
                }
                if (action === 'PR_RECONCILIATION_STARTED' || action === 'PR_RECONCILIATION_COMPLETED') {
                    return;
                }
                if (action === 'AGENT_INVENTORY_EVENT_ACCEPTED' || (action === 'AGENT_PENDING_PR_HELD' && asRecord(log.output)?.state === 'EXISTS')) {
                    const notice = buildAgentNotification(log);
                    if (notice) {
                        if (action === 'AGENT_INVENTORY_EVENT_ACCEPTED') globalToast.info(notice.title, notice.description, notice.actionUrl);
                        else {
                            const review = asRecord(asRecord(log.output)?.review);
                            const reconciliation = asRecord(review?.reconciliation);
                            const adjustment = asRecord(reconciliation?.suggestedAdjustment);
                            const unit = typeof review?.baseUnit === 'string' ? review.baseUnit : '';
                            const planned = reconciliation?.plannedBase;
                            const target = reconciliation?.suggestedTotalBase;
                            const delta = adjustment?.deltaBase;
                            const name = log.productName || log.ingredientName || asRecord(log.output)?.itemName;
                            const summary = typeof planned === 'string' && typeof target === 'string' && typeof delta === 'string' && Number.isFinite(Number(delta))
                                ? `${typeof name === 'string' ? name + ': ' : ''}Đang yêu cầu ${planned} ${unit}; đề xuất ${target} ${unit} (${Number(delta) > 0 ? '+' : ''}${delta} ${unit}). Chờ ADMIN xem xét.`
                                : notice.description.split('. ').slice(0, 3).join('. ');
                            globalToast.warning(notice.title, summary, notice.actionUrl);
                        }
                    }
                    return;
                }
                
                if (reason === "STOCK_OK" || result === "STOCK_OK" || result === "SKIPPED_DUPLICATE" || reason === "ACTIVE_PR_EXISTS") {
                    return;
                }

                if (action === "BACKEND_LOW_STOCK_ALERT") {
                    globalToast.warning(notification.title || (result === "EXPIRY_RISK" ? "Cảnh báo hạn sử dụng" : result === "NEAR_LOW_STOCK" ? "Cảnh báo tồn kho sắp hết" : "Cảnh báo tồn kho thấp"), notification.description || "Tồn khả dụng cần được kiểm tra.");
                } else if (action === "SCAN_INVENTORY_EXPIRED") {
                    globalToast.error(`Lô hàng ${notification.batchCode || ''} của "${pName}" đã HẾT HẠN.`);
                } else if (action === "SCAN_INVENTORY_CRITICAL_EXPIRY") {
                    globalToast.warning(`Lô hàng ${notification.batchCode || ''} của "${pName}" sắp hết hạn nghiêm trọng (${notification.daysLeft} ngày).`);
                } else if (action === "SCAN_INVENTORY_NEAR_EXPIRY") {
                    globalToast.warning(`Lô hàng ${notification.batchCode || ''} của "${pName}" sắp đến hạn (${notification.daysLeft} ngày).`);
                } else if (result === "CREATED_PURCHASE_REQUEST" || reason === "PURCHASE_REQUEST_CREATED") {
                    globalToast.success("AI Agent", `Vừa tạo yêu cầu nhập hàng cho ${pName}`, log.purchaseRequestId ? `/admin/purchase-requests/${log.purchaseRequestId}` : undefined);
                } else if (log.status === "FAILED" || result === "FAILED" || result === "ERROR" || result === "AGENT_SCAN_FAILED" || action === 'AGENT_SERVICE_UNAVAILABLE') {
                    const notice = buildAgentNotification(log);
                    if (!notice) return;
                    if (action === 'AGENT_SERVICE_UNAVAILABLE') {
                        if (Date.now() - lastConnectionToastAt.current < 60000) return;
                        lastConnectionToastAt.current = Date.now();
                    }
                    globalToast.error(notice.title, notice.description, notice.actionUrl);
                } else if (reason === "NO_SUPPLIER" || reason === "NO_SUPPLIERS_MAPPED" || result === "NO_SUPPLIER" || reason === "SUPPLIERS_INACTIVE") {
                    globalToast.warning("AI Agent Cảnh báo", `Thiếu nhà cung cấp cho sản phẩm ${pName}`);
                }
            });
            if (hasNewPrCreated) {
                const selfDetail = { detail: { source: SELF_DISPATCH_EVENT_SOURCE } };
                window.dispatchEvent(new CustomEvent("purchase-requests-updated", selfDetail));
                window.dispatchEvent(new CustomEvent("inventory-updated", selfDetail));
                window.dispatchEvent(new CustomEvent("agent-logs-updated", selfDetail));
            }
        }

        if (isInitialMount.current && logResult.status === "fulfilled") {
            agentLogs.forEach(log => {
                if (isPrCreatedLog(log)) {
                    const prId = String(asRecord(log.output)?.purchaseRequestId || log.purchaseRequestId || '');
                    if (prId) toastedKeys.current.add(`PR_CREATED:${prId}`);
                }
            });
        }

        if (agentLogs.length > 0) {
            lastLogId.current = agentLogs[0].id;
        }
        if (logResult.status === "fulfilled") isInitialMount.current = false;

        if (!cancelled) {
          setApiNotifications(
            buildNotifications(
              inventoryResult.status === "fulfilled" ? inventoryResult.value : [],
              purchaseResult.status === "fulfilled" ? purchaseResult.value : [],
              agentLogs,
              orderResult.status === "fulfilled" ? orderResult.value : []
            )
          );
        }
      } catch (error) {
        if (!cancelled) {
          if (mode === "poll") {
            console.log("Lỗi khi tải thông báo (polling)", error);
          } else {
            console.error(error);
          }
        }
      } finally {
        fetching = false;
        if (showLoading && !cancelled) setLoading(false);
        if (!cancelled && pendingRefresh) {
          const nextMode: "interactive" | "silent" = pendingInteractive ? "interactive" : "silent";
          pendingRefresh = false;
          pendingInteractive = false;
          void fetchNotifications(nextMode);
        }
      }
    };

    const scheduleCoalescedRefresh = (mode: "poll" | "silent" | "interactive") => {
      if (cancelled) return;
      if (mode === "poll") {
        if (coalesceTimer !== null) return;
        void fetchNotifications("poll");
        return;
      }
      if (queuedMode !== "interactive") {
        queuedMode = mode;
      }
      if (coalesceTimer !== null) return;
      coalesceTimer = setTimeout(() => {
        coalesceTimer = null;
        const modeToRun = queuedMode ?? "silent";
        queuedMode = null;
        if (!cancelled) {
          void fetchNotifications(modeToRun);
        }
      }, 0);
    };

    requestRefreshRef.current = scheduleCoalescedRefresh;

    void fetchNotifications("interactive");
    
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      scheduleCoalescedRefresh("poll");
    }, NOTIFICATION_POLL_INTERVAL_MS);

    const isSelfDispatchedEvent = (event: Event): boolean => {
      if (!(event instanceof CustomEvent)) return false;
      const detail = asRecord(event.detail);
      return detail?.source === SELF_DISPATCH_EVENT_SOURCE;
    };

    const handleRefresh = (event: Event) => {
      if (isSelfDispatchedEvent(event)) return;
      scheduleCoalescedRefresh("interactive");
    };

    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        scheduleCoalescedRefresh("silent");
      }
    };

    window.addEventListener("refresh-notifications", handleRefresh);
    window.addEventListener("agent-logs-updated", handleRefresh);
    window.addEventListener("admin:notifications-refresh", handleRefresh);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      cancelled = true;
      requestRefreshRef.current = null;
      clearCoalesceTimer();
      clearInterval(interval);
      window.removeEventListener("refresh-notifications", handleRefresh);
      window.removeEventListener("agent-logs-updated", handleRefresh);
      window.removeEventListener("admin:notifications-refresh", handleRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [globalToast, isAdmin, isStaff]);

  const notifications = apiNotifications;
  const unreadCount = notifications.filter((notification) => !readIds.has(notification.id)).length;

  const markAllRead = () => {
    const allIds = new Set(notifications.map((notification) => notification.id));
    setReadIds(allIds);
    localStorage.setItem(storageKey, JSON.stringify([...allIds]));
  };

  const markRead = (id: string) => {
    const next = new Set(readIds).add(id);
    setReadIds(next);
    localStorage.setItem(storageKey, JSON.stringify([...next]));
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        id="notification-bell-btn"
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) {
            requestRefreshRef.current?.("silent");
          }
        }}
        className={`relative w-9 h-9 flex items-center justify-center rounded-xl text-slate-500 transition-all ${
          open ? "bg-[var(--admin-soft)] text-[var(--admin-ink)]" : "bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]"
        }`}
        aria-label="Thông báo"
      >
        <Bell size={17} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-rose-500 border-2 border-white text-white text-[10px] font-black flex items-center justify-center px-0.5 animate-pulse">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div id="notification-panel" className="absolute right-0 top-12 w-96 max-w-[calc(100vw-1rem)] z-[999]">
          <div className="overflow-hidden rounded-lg border border-[var(--admin-line)] bg-[var(--admin-panel)] text-[var(--admin-ink)] shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--admin-line)] bg-[var(--admin-soft)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell size={15} className="text-[var(--admin-muted)]" />
                <span className="text-sm font-bold text-[var(--admin-ink)]">Thông báo hệ thống</span>
                {unreadCount > 0 && (
                  <span className="rounded-full border border-[var(--admin-line)] bg-[var(--admin-panel)] px-2 py-0.5 text-xs font-bold text-[var(--admin-ink)]">
                    {unreadCount} mới
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    onClick={markAllRead}
                    className="text-xs font-semibold text-[var(--admin-accent)] underline-offset-2 transition-colors hover:text-[var(--admin-ink)] hover:underline"
                  >
                    Đánh dấu tất cả đã đọc
                  </button>
                )}
                <button
                  onClick={() => setOpen(false)}
                  className="rounded-md p-1.5 text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-panel)] hover:text-[var(--admin-ink)]"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="max-h-[420px] divide-y divide-[var(--admin-line)] overflow-y-auto bg-[var(--admin-panel)]">
              {loading ? (
                <div className="py-12 flex flex-col items-center gap-3 text-slate-400">
                  <div className="w-8 h-8 border-2 border-slate-200 border-t-amber-500 rounded-full animate-spin" />
                  <span className="text-xs font-medium">Đang tải thông báo...</span>
                </div>
              ) : notifications.length === 0 ? (
                <div className="py-14 flex flex-col items-center gap-3 text-slate-400">
                  <div className="w-14 h-14 bg-slate-100 rounded-2xl flex items-center justify-center">
                    <Inbox size={26} className="text-slate-300" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-semibold text-slate-500">Không có thông báo</p>
                    <p className="text-xs text-slate-400 mt-0.5">Hệ thống đang hoạt động bình thường</p>
                  </div>
                </div>
              ) : (
                notifications.map((notification) => {
                  const style = ICON_MAP[notification.type];
                  const isRead = readIds.has(notification.id);
                  const content = (
                    <div
                      className={`flex items-start gap-3.5 px-5 py-3.5 transition-colors cursor-pointer group ${
                        isRead ? "bg-[var(--admin-panel)] hover:bg-[var(--admin-soft)]" : "bg-[var(--admin-soft)] hover:bg-[var(--admin-paper)]"
                      }`}
                      onClick={() => markRead(notification.id)}
                    >
                      <div className={`flex-shrink-0 w-8 h-8 rounded-xl border ${style.bg} ${style.border} ${style.color} flex items-center justify-center mt-0.5`}>
                        {style.icon}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className={`text-[13px] font-bold leading-tight ${isRead ? "text-[var(--admin-muted)]" : "text-[var(--admin-ink)]"}`}>
                            {notification.title}
                          </p>
                          {!isRead && <span className={`flex-shrink-0 w-2 h-2 mt-1 rounded-full ${style.dot}`} />}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--admin-muted)]">
                          {notification.description}
                        </p>
                        {notification.actionUrl && notification.actionLabel && (
                          <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                            <Link 
                              to={notification.actionUrl} 
                              onClick={() => { markRead(notification.id); setOpen(false); }}
                              className="text-xs font-semibold text-[var(--admin-primary)] underline-offset-2 hover:text-[var(--admin-ink)] hover:underline"
                            >
                              {notification.actionLabel}
                            </Link>
                          </div>
                        )}
                        {notification.time && (
                          <p className="mt-1 text-xs font-medium text-[var(--admin-muted)]">{notification.time}</p>
                        )}
                      </div>

                      {notification.link && (
                        <ArrowRight size={13} className="flex-shrink-0 text-slate-300 group-hover:text-slate-500 transition-colors mt-1" />
                      )}
                    </div>
                  );

                  return notification.link ? (
                    <Link
                      key={notification.id}
                      to={notification.link}
                      onClick={() => {
                        markRead(notification.id);
                        setOpen(false);
                      }}
                    >
                      {content}
                    </Link>
                  ) : (
                    <div key={notification.id}>{content}</div>
                  );
                })
              )}
            </div>

            {notifications.length > 0 && (
              <div className="border-t border-[var(--admin-line)] bg-[var(--admin-soft)] px-5 py-3">
                <Link
                  to="/admin/notifications"
                  onClick={() => setOpen(false)}
                  className="group flex w-full items-center justify-center gap-1.5 text-xs font-bold text-[var(--admin-primary)] transition-colors hover:text-[var(--admin-ink)]"
                >
                  Xem tất cả thông báo
                  <ArrowRight size={12} className="group-hover:translate-x-0.5 transition-transform" />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
