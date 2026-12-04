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

interface Notification {
  id: string;
  type: "low_stock" | "purchase_request" | "agent_error" | "agent_success" | "new_order" | "success" | "error" | "warning" | "info";
  title: string;
  description: string;
  link?: string;
  time?: string;
  actionUrl?: string;
  actionLabel?: string;
}

const STORAGE_KEY = "admin_read_notifications";

const timeOf = (value?: string) =>
  value
    ? new Date(value).toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function buildAgentNotification(log: AgentLog): Notification | null {
  const status = (log.status || "").toUpperCase();
  const result = (log.result || "").toUpperCase();
  const reason = (log.reason || "").toUpperCase();
  const action = (log.action || "").toUpperCase();
  const time = timeOf(log.createdAt || log.created_at);

  const output = asRecord(log.output) || {};
  const input = asRecord(log.input) || {};

  if (reason === "STOCK_OK" || reason === "ABOVE_THRESHOLD" || result === "STOCK_OK") {
    return null;
  }
  if (action === "SCAN_INVENTORY_SESSION") {
    const sessionTriggerType = output.triggerType || input.triggerType;
    if (sessionTriggerType === "SCHEDULED_CRON_SCAN" && status === "SUCCESS") {
      const needsActionCount = (Number(output.warningCount) || 0) + (Number(output.lowStockCount) || 0) + (Number(output.outOfStockCount) || 0) + (Number(output.errorCount) || 0);
      const scanSessionId = output.scanSessionId || input.scanSessionId || '';
      return {
        id: `agent-notification-${log.id}`,
        type: "info",
        title: "AI Agent đã quét tồn kho",
        description: `AI Agent đã tự động quét tồn kho lúc ${time}. Có ${needsActionCount} sản phẩm cần xử lý.`,
        actionUrl: `/admin/agent-logs?triggerType=SCHEDULED_CRON_SCAN&scanSessionId=${scanSessionId}`,
        actionLabel: "Xem nhật ký",
        time,
      };
    }
    return null;
  }
  if (action === "INVENTORY_ADJUSTED" || result === "INVENTORY_IMPORTED" || result === "INVENTORY_ADJUSTED") {
    return null;
  }

  const pName = log.productName || "sản phẩm";

  if (action === "INVENTORY_IMPORTED") {
    const available = Number(input.availableStock);
    const min = Number(input.minThreshold);
    if (!isNaN(available) && !isNaN(min) && available < min) {
      return {
        id: `agent-notification-${log.id}`,
        type: "warning",
        title: "Tồn kho vẫn thấp sau khi nhập hàng",
        description: `Sản phẩm "${pName}" vẫn dưới ngưỡng tồn kho sau khi nhập hàng.`,
        actionUrl: log.productId ? `/admin/inventory?productId=${log.productId}` : undefined,
        actionLabel: log.productId ? "Xem kho" : undefined,
        time: `Nhập kho · ${time}`,
      };
    }
    return null;
  }
  
  const descFallback = typeof output?.notification === 'object' && output?.notification && 'description' in output.notification && typeof output.notification.description === 'string'
    ? output.notification.description
    : typeof output?.description === 'string' ? output.description
    : typeof output?.message === 'string' ? output.message
    : log.description || log.message || log.reasoning || log.errorMessage || log.error_message || log.error || "AI Agent đã ghi nhận một sự kiện xử lý.";

  let type: Notification["type"] = "info";
  let title = "Thông báo AI Agent";
  
  const mappedTitle = typeof output?.notification === 'object' && output?.notification && 'title' in output.notification && typeof output.notification.title === 'string'
    ? output.notification.title : undefined;

  if (mappedTitle) {
    title = mappedTitle;
  } else if (action === "SCAN_INVENTORY_EXPIRED") {
    title = `Lô hàng đã hết hạn`;
    type = "error";
  } else if (action === "SCAN_INVENTORY_CRITICAL_EXPIRY" || action === "SCAN_INVENTORY_NEAR_EXPIRY") {
    title = `Lô hàng sắp hết hạn`;
    type = "warning";
  } else if (status === "RUNNING") {
    title = "AI Agent đang quét tồn kho...";
    type = "info";
  } else if (status === "SUCCESS" && action === "SCAN_INVENTORY") {
    title = "AI Agent đã quét xong tồn kho.";
    type = "agent_success";
  } else if (status === "FAILED" || result === "FAILED" || result === "ERROR" || result === "AGENT_SCAN_FAILED") {
    title = "AI Agent service không khả dụng";
    type = "agent_error";
  } else if (reason === "LOW_STOCK" || reason === "OUT_OF_STOCK" || result === "LOW_STOCK" || result === "OUT_OF_STOCK") {
    title = `Sản phẩm "${pName}" cần nhập hàng.`;
    type = "warning";
  } else if (action === "SCAN_INGREDIENT_RECONCILE_PURCHASE_REQUEST" || (reason === "ACTIVE_PR_EXISTS" && (result === "ADMIN_REVIEW" || result === "RECONCILED"))) {
    title = "Đối chiếu yêu cầu nhập nguyên liệu";
    type = result === "ADMIN_REVIEW" ? "warning" : "info";
  } else if (reason === "ACTIVE_PR_EXISTS" || result === "SKIPPED_DUPLICATE") {
    title = `Đã có yêu cầu nhập hàng chờ bạn xác nhận`;
    type = "info";
  } else if (reason === "NO_SUPPLIER" || reason === "NO_SUPPLIERS_MAPPED" || result === "NO_SUPPLIER" || reason === "SUPPLIERS_INACTIVE" || reason === "SUPPLIER_INACTIVE" || result === "SUPPLIERS_INACTIVE") {
    title = "Thiếu nhà cung cấp";
    type = "warning";
  } else if (result === "CREATED_PURCHASE_REQUEST" || reason === "PURCHASE_REQUEST_CREATED") {
    const pCode = log.purchaseRequestCode || "";
    title = `AI Agent đã tạo yêu cầu nhập hàng ${pCode}`.trim() + ".";
    type = "agent_success";
  } else if (status === "SUCCESS") {
    title = "AI Agent đã xử lý thành công";
    type = "agent_success";
  }

  let actionUrl: string | undefined;
  let actionLabel: string | undefined;
  if (log.purchaseRequestId) {
    actionUrl = `/admin/purchase-requests/${log.purchaseRequestId}`;
    actionLabel = "Xem yêu cầu";
  } else if (log.productId) {
    actionUrl = `/admin/inventory?productId=${log.productId}`;
    actionLabel = "Xem sản phẩm";
  }

  let finalDescription = descFallback;
  if (!finalDescription || finalDescription === "AI Agent đã ghi nhận một sự kiện xử lý." || finalDescription.includes("SKIPPED_DUPLICATE") || finalDescription.includes("NO_SUPPLIER")) {
    if (reason === "ACTIVE_PR_EXISTS" || result === "SKIPPED_DUPLICATE") {
      finalDescription = `Sản phẩm "${pName}" đã có yêu cầu nhập hàng đang chờ xử lý, AI Agent không tạo trùng.`;
    } else if (reason === "NO_SUPPLIER" || reason === "NO_SUPPLIERS_MAPPED" || result === "NO_SUPPLIER" || reason === "SUPPLIERS_INACTIVE" || reason === "SUPPLIER_INACTIVE" || result === "SUPPLIERS_INACTIVE") {
      finalDescription = `Sản phẩm "${pName}" chưa có nhà cung cấp hoạt động, vui lòng gán nhà cung cấp trước khi tạo yêu cầu nhập hàng.`;
    } else if (status === "FAILED" || result === "FAILED" || result === "ERROR") {
      finalDescription = `Không kết nối được AI Agent service. Vui lòng kiểm tra tiến trình apps/agent.`;
    } else if (result === "CREATED_PURCHASE_REQUEST") {
      finalDescription = `Sản phẩm "${pName}" dưới ngưỡng tồn kho, AI Agent đã tự động tạo yêu cầu nhập hàng.`;
    }
  }

  return {
    id: `agent-notification-${log.id}`,
    type,
    title,
    description: finalDescription,
    actionUrl,
    actionLabel,
    time,
  };
}

function buildNotifications(
  lowStock: Inventory[],
  pendingPRs: PurchaseRequest[],
  agentLogs: AgentLog[],
  orders: Order[]
): Notification[] {
  const items: Notification[] = [];

  const seenAgentLogs = new Set<string>();
  const filteredAgentLogs = [];
  for (const log of agentLogs) {
    const key = `${log.productId || 'none'}:${log.action || 'none'}:${log.reason || 'none'}:${log.purchaseRequestId || ''}`;
    if (!seenAgentLogs.has(key)) {
      seenAgentLogs.add(key);
      filteredAgentLogs.push(log);
    }
  }

  filteredAgentLogs.slice(0, 10).forEach((log) => {
    const notification = buildAgentNotification(log);
    if (notification) items.push(notification);
  });

  if (items.length < 15) {
    orders
      .filter((order) => order.status === "PENDING" || order.status === "CONFIRMED")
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
        description: `"${name}" chỉ còn ${inventory.quantity} đơn vị (ngưỡng tối thiểu: ${min})`,
        link: "/admin/inventory",
        time: "Vừa cập nhật",
      });
    });

    pendingPRs.slice(0, 3).forEach((request) => {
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

export const NotificationPanel: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [apiNotifications, setApiNotifications] = useState<Notification[]>([]);
  const globalToast = useToast();
  const isInitialMount = useRef(true);
  const lastLogId = useRef<string | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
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
    const fetchNotifications = async (isPolling = false, skipToast = false) => {
      if (!isPolling) setLoading(true);
      try {
        const [inventoryResult, purchaseResult, logResult, orderResult] = await Promise.allSettled([
          inventoryApi.getLowStock(),
          purchaseRequestsApi.getPurchaseRequests({ status: "PENDING" }),
          agentLogsApi.getAgentLogs({ page: 1, limit: 20 }),
          ordersApi.getOrders(),
        ]);

        const agentLogs = logResult.status === "fulfilled" ? logResult.value : [];
        
        if (!isInitialMount.current && !skipToast) {
            const newLogs = [];
            for (const log of agentLogs) {
                if (log.id === lastLogId.current) break;
                newLogs.push(log);
            }
            newLogs.reverse().forEach(log => {
                const reason = log.reason || "";
                const result = log.result || "";
                const action = log.action || "";
                const output = (log.output as { notification?: { title?: string; description?: string; productName?: string; batchCode?: string; daysLeft?: number } } | undefined) || {};
                const notification = output.notification || {};
                const pName = notification.productName || log.productName || "sản phẩm";
                
                if (reason === "STOCK_OK" || result === "STOCK_OK" || result === "SKIPPED_DUPLICATE" || reason === "ACTIVE_PR_EXISTS") {
                    return;
                }

                if (action === "SCAN_INVENTORY_EXPIRED") {
                    globalToast.error(`Lô hàng ${notification.batchCode || ''} của "${pName}" đã HẾT HẠN.`);
                } else if (action === "SCAN_INVENTORY_CRITICAL_EXPIRY") {
                    globalToast.warning(`Lô hàng ${notification.batchCode || ''} của "${pName}" sắp hết hạn nghiêm trọng (${notification.daysLeft} ngày).`);
                } else if (action === "SCAN_INVENTORY_NEAR_EXPIRY") {
                    globalToast.warning(`Lô hàng ${notification.batchCode || ''} của "${pName}" sắp đến hạn (${notification.daysLeft} ngày).`);
                } else if (result === "CREATED_PURCHASE_REQUEST" || reason === "PURCHASE_REQUEST_CREATED") {
                    globalToast.success("AI Agent", `Vừa tạo yêu cầu nhập hàng cho ${pName}`, log.purchaseRequestId ? `/admin/purchase-requests/${log.purchaseRequestId}` : undefined);
                } else if (log.status === "FAILED" || result === "FAILED" || result === "ERROR" || result === "AGENT_SCAN_FAILED") {
                    globalToast.error("Lỗi AI Agent", "Không kết nối được AI Agent service.");
                } else if (reason === "NO_SUPPLIER" || reason === "NO_SUPPLIERS_MAPPED" || result === "NO_SUPPLIER" || reason === "SUPPLIERS_INACTIVE") {
                    globalToast.warning("AI Agent Cảnh báo", `Thiếu nhà cung cấp cho sản phẩm ${pName}`);
                }
            });
        }

        if (agentLogs.length > 0) {
            lastLogId.current = agentLogs[0].id;
        }
        isInitialMount.current = false;

        setApiNotifications(
          buildNotifications(
            inventoryResult.status === "fulfilled" ? inventoryResult.value : [],
            purchaseResult.status === "fulfilled" ? purchaseResult.value : [],
            agentLogs,
            orderResult.status === "fulfilled" ? orderResult.value : []
          )
        );
      } catch (error) {
        if (isPolling) {
          console.log("Lỗi khi tải thông báo (polling)", error);
        } else {
          console.error(error);
        }
      } finally {
        if (!isPolling) setLoading(false);
      }
    };

    fetchNotifications();
    
    const interval = setInterval(() => {
      fetchNotifications(true, false);
    }, 45000);

    const handleRefresh = () => {
      fetchNotifications(false, true);
    };
    window.addEventListener("refresh-notifications", handleRefresh);
    window.addEventListener("agent-logs-updated", handleRefresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("refresh-notifications", handleRefresh);
      window.removeEventListener("agent-logs-updated", handleRefresh);
    };
  }, [globalToast]);

  const notifications = apiNotifications;
  const unreadCount = notifications.filter((notification) => !readIds.has(notification.id)).length;

  const markAllRead = () => {
    const allIds = new Set(notifications.map((notification) => notification.id));
    setReadIds(allIds);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...allIds]));
  };

  const markRead = (id: string) => {
    const next = new Set(readIds).add(id);
    setReadIds(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        id="notification-bell-btn"
        onClick={() => setOpen((prev) => !prev)}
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
                <span className="text-sm font-bold text-[var(--admin-ink)]">Thông báo AI Agent</span>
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
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--admin-muted)]">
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
