type NotificationItem = {
  id: string;
  type: string;
  title: string;
  description: string;
  link?: string;
  time?: string;
  category?: NotificationCategory;
};

type NotificationCategory = 'inventory' | 'purchase' | 'sales' | 'agent' | 'system';
const categories: { id: 'all' | NotificationCategory; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'inventory', label: 'Cảnh báo kho' },
  { id: 'purchase', label: 'Mua hàng' },
  { id: 'sales', label: 'Bán hàng' },
  { id: 'agent', label: 'Phân tích AI' },
  { id: 'system', label: 'Hệ thống' },
];
const categoryOf = (item: NotificationItem): NotificationCategory => item.category || (item.type === 'low_stock' ? 'inventory' : item.type === 'purchase_request' ? 'purchase' : item.type === 'new_order' ? 'sales' : item.type.startsWith('agent_') ? 'agent' : 'system');

import React, { useEffect, useState } from "react";
import {
  Bell,
  AlertTriangle,
  ShoppingCart,
  Bot,
  CheckCircle,
  ClipboardList,
  X,
  Inbox,
  ArrowRight,
} from "lucide-react";
import { Link } from "react-router-dom";
import { inventoryApi } from "../../api/inventory.api";
import { purchaseRequestsApi } from "../../api/purchaseRequests.api";
import { agentLogsApi } from "../../api/agentLogs.api";
import { ordersApi } from "../../api/orders.api";
import { Loading } from "../../components/common/Loading";
import { asRecord, buildAgentNotification, isPrCreatedLog } from '../../components/admin/agentNotification';

import { useAuth } from "../../contexts/AuthContext";

export const AdminNotificationsPage: React.FC = () => {
  const { isAdmin, isStaff } = useAuth();
  const [category, setCategory] = useState<'all' | NotificationCategory>('all');
  const [apiNotifications, setApiNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isAdmin && !isStaff) return;
    const fetchAll = async () => {
      setLoading(true);
      try {
        const [inv, prs, logs, ords] = await Promise.allSettled([
          inventoryApi.getLowStock(),
          isAdmin ? purchaseRequestsApi.getPurchaseRequests({ status: 'PENDING' }) : Promise.resolve([]),
          isAdmin ? agentLogsApi.getAgentLogs() : Promise.resolve([]),
          ordersApi.getOrders(),
        ]);

        const items: NotificationItem[] = [];

        // Low stock
        if (inv.status === "fulfilled") {
          inv.value.forEach((i) => {
            const name = i.product?.name || "Sản phẩm";
            const min = i.minThreshold ?? i.min_threshold ?? 5;
            items.push({
              id: `low-${i.id}`,
              type: "low_stock",
              title: "Tồn kho sắp hết",
              description: `"${name}" còn ${i.availableStock ?? i.quantity} đơn vị khả dụng (ngưỡng: ${min})`,
              link: "/admin/inventory",
            });
          });
        }

        const prIdsFromAgent = new Set<string>();
        const seenPrCreated = new Set<string>();

        // Logs (prioritize AI Agent PR creation notifications over generic pending PR items)
        if (logs.status === "fulfilled") {
          logs.value.forEach((log) => {
            const out = asRecord(log.output);
            const prId = String(out?.purchaseRequestId || log.purchaseRequestId || '');
            if (isPrCreatedLog(log) && prId) {
              if (seenPrCreated.has(prId)) return;
              seenPrCreated.add(prId);
              prIdsFromAgent.add(prId);
            }
            const notification = buildAgentNotification(log);
            if (notification) items.push({ ...notification, category: notification.type === 'low_stock' || /EXPIRY|EXPIRED/.test(log.action) ? 'inventory' : log.purchaseRequestId || /PURCHASE_REQUEST_CREATED|CREATED_PURCHASE_REQUEST|ACTIVE_PR_EXISTS|SKIPPED_DUPLICATE/.test(`${log.reason} ${log.result}`) ? 'purchase' : 'agent', link: notification.actionUrl || notification.link, time: log.createdAt || log.created_at });
          });
        }

        // PRs (skip ones already represented by an AI Agent PR creation notification)
        if (prs.status === "fulfilled") {
          prs.value.filter((pr) => !prIdsFromAgent.has(pr.id)).forEach((pr) => {
            const name = pr.product?.name || "Sản phẩm";
            items.push({
              id: `pr-${pr.id}`,
              type: "purchase_request",
              title: pr.status === "PENDING" ? "Yêu cầu mua hàng" : `Yêu cầu nhập hàng: ${pr.status}`,
              description: `Yêu cầu nhập "${name}"`,
              link: `/admin/purchase-requests/${pr.id}`,
              time: pr.createdAt || pr.created_at,
            });
          });
        }

        // Orders
        if (ords.status === "fulfilled") {
          ords.value.forEach((o) => {
            for (const op of o.operations ?? []) {
              if (op.kind === "REMAKE" && op.status === "APPLIED") items.push({
                id: `remake-${op.id}`, type: "new_order", title: "Đã pha lại món",
                description: `Đơn #${o.id.slice(-8)} · ${op.reason}`,
                link: `/admin/orders/${o.id}`, time: op.createdAt,
              });
            }
            if (o.status !== "PENDING" && o.status !== "PROCESSING") return;
            items.push({
              id: `order-${o.id}`,
              type: "new_order",
              title: `Đơn hàng: ${o.status}`,
              description: `Đơn hàng #${String(o.id).slice(-8).toUpperCase()} - ${o.totalAmount.toLocaleString()}đ`,
              link: `/admin/orders/${o.id}`,
              time: o.createdAt || o.created_at,
            });
          });
        }

        setApiNotifications(items);
      } finally {
        setLoading(false);
      }
    };
    fetchAll();
  }, [isAdmin, isStaff]);

  const all = [...apiNotifications].sort((a, b) => (Date.parse(b.time || '') || 0) - (Date.parse(a.time || '') || 0));
  const visible = all.filter(item => category === 'all' || categoryOf(item) === category);

  const ICON_MAP: Record<string, { icon: React.ReactNode; bg: string }> = {
    low_stock: { icon: <AlertTriangle size={20} />, bg: "bg-amber-50 text-amber-700" },
    purchase_request: { icon: <ShoppingCart size={20} />, bg: "bg-blue-50 text-blue-700" },
    agent_error: { icon: <Bot size={20} />, bg: "bg-rose-50 text-rose-700" },
    agent_success: { icon: <CheckCircle size={20} />, bg: "bg-emerald-50 text-emerald-700" },
    new_order: { icon: <ClipboardList size={20} />, bg: "bg-purple-50 text-purple-700" },
    success: { icon: <CheckCircle size={20} />, bg: "bg-emerald-50 text-emerald-700" },
    error: { icon: <X size={20} />, bg: "bg-rose-50 text-rose-700" },
    warning: { icon: <AlertTriangle size={20} />, bg: "bg-amber-50 text-amber-700" },
    info: { icon: <Bell size={20} />, bg: "bg-blue-50 text-blue-700" },
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-bold text-[var(--admin-ink)]">Tất cả thông báo</h1><p className="mt-1 text-sm text-[var(--admin-muted)]">Theo dõi cảnh báo và kết quả xử lý theo từng nghiệp vụ.</p></div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Loại thông báo">
        {categories.map(tab => <button key={tab.id} type="button" aria-pressed={category === tab.id} onClick={() => setCategory(tab.id)} className={`rounded-lg border border-[var(--admin-line)] px-4 py-2 text-sm font-semibold ${category === tab.id ? 'bg-[var(--admin-primary)] text-[var(--admin-panel)]' : 'bg-[var(--admin-panel)] text-[var(--admin-ink)] hover:bg-[var(--admin-soft)]'}`}>{tab.label} <span className="ml-1 opacity-75">({tab.id === 'all' ? all.length : all.filter(item => categoryOf(item) === tab.id).length})</span></button>)}
      </div>
      <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] overflow-hidden">
        {loading ? (
          <div className="py-24">
            <Loading message="Đang tải thông báo..." />
          </div>
        ) : visible.length === 0 ? (
          <div className="py-24 flex flex-col items-center gap-4 text-slate-400">
            <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center">
              <Inbox size={32} className="text-slate-300" />
            </div>
            <p className="font-semibold text-[var(--admin-muted)]">Không có thông báo thuộc loại này</p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--admin-line)]">
            {visible.map((notif) => {
              const style = ICON_MAP[notif.type] || ICON_MAP.info;
              const inner = (
                <div key={notif.id} className="flex items-start gap-4 p-5 hover:bg-[var(--admin-soft)] transition-colors group">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 ${style.bg}`}>
                    {style.icon}
                  </div>
                  <div className="flex-1 min-w-0 pt-1">
                    <div className="flex justify-between items-start">
                      <p className="font-bold text-[var(--admin-ink)]">{notif.title}</p>
                      {notif.time && (
                        <span className="text-xs font-medium text-slate-400">
                          {new Date(notif.time).toLocaleString("vi-VN")}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-[var(--admin-muted)] mt-1">{notif.description}</p>
                    <p className="mt-2 text-xs text-[var(--admin-muted)]">{categories.find(tab => tab.id === categoryOf(notif))?.label}{notif.link ? ' · Xem chi tiết' : ''}</p>
                  </div>
                  {notif.link && (
                    <div className="pt-2">
                      <ArrowRight size={16} className="text-slate-300 group-hover:text-slate-500 transition-colors" />
                    </div>
                  )}
                </div>
              );

              return notif.link ? (
                <Link key={notif.id} to={notif.link} className="block">
                  {inner}
                </Link>
              ) : (
                <div key={notif.id}>{inner}</div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
