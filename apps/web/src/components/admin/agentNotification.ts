import type { AgentLog } from "../../types/agentLog.types";

export interface Notification {
  id: string;
  type: "low_stock" | "purchase_request" | "agent_error" | "agent_success" | "new_order" | "success" | "error" | "warning" | "info";
  title: string;
  description: string;
  link?: string;
  time?: string;
  actionUrl?: string;
  actionLabel?: string;
}

export const timeOf = (value?: string) =>
  value
    ? new Date(value).toLocaleTimeString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
export function buildAgentNotification(log: AgentLog): Notification | null {
  const status = (log.status || "").toUpperCase();
  const result = (log.result || "").toUpperCase();
  const reason = (log.reason || "").toUpperCase();
  const action = (log.action || "").toUpperCase();
  const time = timeOf(log.createdAt || log.created_at);

  const output = asRecord(log.output) || {};
  const input = asRecord(log.input) || {};
  const itemName = log.ingredientName || log.productName || String(output.itemName || input.itemName || 'Mặt hàng');
  const detailUrl = `/admin/agent-logs?logId=${encodeURIComponent(log.id)}`;
  if (action === "BACKEND_LOW_STOCK_ALERT") {
    const notice = asRecord(output.notification);
    return { id: `stock-alert-${log.id}`, type: "low_stock", title: String(notice?.title || (result === "EXPIRY_RISK" ? "Cảnh báo hạn sử dụng" : result === "NEAR_LOW_STOCK" ? "Cảnh báo tồn kho sắp hết" : "Cảnh báo tồn kho thấp")),
      description: `${String(notice?.description || `${itemName}: tồn kho cần kiểm tra.`)} ${result === 'EXPIRY_RISK' ? 'Kiểm tra hạn sử dụng từng lô.' : result === 'NEAR_LOW_STOCK' ? 'Theo dõi lượng hàng còn lại.' : 'Kiểm tra nhu cầu nhập hàng.'}`,
      actionUrl: log.productId ? `/admin/inventory?productId=${encodeURIComponent(log.productId)}` : '/admin/inventory', actionLabel: 'Xem kho hàng', time };
  }

  if (reason === "STOCK_OK" || reason === "ABOVE_THRESHOLD" || result === "STOCK_OK") {
    return null;
  }
  if (action === "SCAN_INVENTORY_SESSION") {
    const sessionTriggerType = output.triggerType || input.triggerType;
    if (sessionTriggerType === "SCHEDULED_CRON_SCAN" && status === "SUCCESS") {
      const needsActionCount = (Number(output.warningCount) || 0) + (Number(output.lowStockCount) || 0) + (Number(output.outOfStockCount) || 0) + (Number(output.errorCount) || 0);
      if (!needsActionCount) return null;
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

  const pName = itemName;
  const codes = [reason, result, output.errorCode, output.reasonCode, output.status, action].join(' ').toUpperCase();
  const outcome = (title: string, description: string, type: Notification['type'] = 'warning'): Notification => ({ id: `agent-notification-${log.id}`, title, description, type, time, actionUrl: detailUrl, actionLabel: 'Xem nhật ký xử lý' });
  if (action === 'BACKEND_INVENTORY_EVENT_QUALIFIED') return null;
  if (action === 'AGENT_INVENTORY_EVENT_ACCEPTED') {
    const notice = asRecord(output.notification);
    return outcome('AI Agent đã tiếp nhận biến động kho', String(notice?.description || `${itemName}: AI Agent đã bắt đầu phân tích nhu cầu nhập hàng.`), 'info');
  }
  if (action === 'AGENT_PENDING_PR_HELD' && output.state === 'EXISTS') {
    const review = asRecord(output.review);
    const notice = asRecord(output.notification);
    const requests = Array.isArray(output.requests) ? output.requests : [];
    const requestId = asRecord(requests[0])?.id;
    const reconciliation = asRecord(review?.reconciliation);
    const adjustment = reconciliation?.inboundEvidence === 'NONE' ? asRecord(reconciliation.suggestedAdjustment) : null;
    const direction = adjustment?.direction;
    const title = direction === 'INCREASE' ? 'AI Agent đề xuất tăng lượng nhập' :
      direction === 'DECREASE' ? 'AI Agent đề xuất giảm lượng nhập' :
      direction === 'KEEP' ? 'AI Agent đề xuất giữ nguyên lượng nhập' : 'Đề xuất điều chỉnh nhu cầu nhập hàng';
    const detail = String(review?.message || notice?.description || log.reasoning || log.message || 'Cần đối chiếu nhu cầu mới với yêu cầu nhập đang mở.');
    const description = itemName !== 'Mặt hàng' ? `${itemName}: ${detail}` : detail;
    return { ...outcome(title, description),
      ...(typeof requestId === 'string' ? { actionUrl: `/admin/purchase-requests/${encodeURIComponent(requestId)}`, actionLabel: 'Xem yêu cầu nhập' } : {}) };
  }
  if (action === 'AGENT_SERVICE_UNAVAILABLE' && (log.triggerType || input.triggerType) === 'GET_AGENT_LOGS') return null;
  if (action === 'AGENT_SERVICE_UNAVAILABLE') return outcome('Chưa kết nối được AI Agent', 'Hệ thống chưa nhận được phản hồi từ AI Agent. Chưa thể xác nhận kết quả xử lý.', 'agent_error');
  if (/PROVIDER_REQUEST_FAILED|PROVIDER_TIMEOUT|PROVIDER_UNAVAILABLE/.test(codes)) return outcome('Chưa hoàn tất phân tích nhập hàng', `${pName}: dịch vụ AI chưa phản hồi thành công. Chưa xác nhận được nhu cầu nhập hàng.`, 'agent_error');
  if (/ACTIVE_PR_EXISTS|SKIPPED_DUPLICATE|PRODUCT_OPEN_PURCHASE_REQUEST/.test(codes)) return outcome('Đã có yêu cầu nhập hàng', `${pName} đã có yêu cầu đang xử lý. Không lập thêm yêu cầu trùng.`, 'info');
  if (/CREATED_PURCHASE_REQUEST|PURCHASE_REQUEST_CREATED/.test(codes) && log.purchaseRequestId) return outcome('Yêu cầu nhập hàng chờ duyệt', `${pName}: AI Agent đã lập yêu cầu nhập hàng. Vui lòng kiểm tra và phê duyệt.`, 'agent_success');
  if (/NO_SUPPLIER|SUPPLIER_MISSING|SUPPLIERS_INACTIVE|SUPPLIER_INACTIVE/.test(codes)) return outcome('Cần bổ sung nhà cung cấp', `${pName}: chưa có nhà cung cấp phù hợp để lập yêu cầu nhập hàng.`);
  if (/SPARSE_DEMAND/.test(codes)) return outcome('Chưa đủ dữ liệu dự báo', `${pName}: lịch sử tiêu thụ chưa đủ tin cậy để xác định lượng cần nhập.`);
  if (/HELD|FAILED|ERROR|UNCONFIRMED/.test(codes) || status === 'FAILED') return outcome('Cần kiểm tra kết quả phân tích', `${pName}: chưa hoàn tất phân tích nhập hàng. Xem nhật ký để biết bước cần kiểm tra.`, 'warning');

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
  } else if (status === "SUCCESS" && !mappedTitle) return null;

  let actionUrl: string | undefined = detailUrl;
  let actionLabel: string | undefined = 'Xem nhật ký xử lý';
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
