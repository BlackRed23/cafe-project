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

const formatVnd = (amount: number): string =>
  `${Math.round(amount).toLocaleString("vi-VN")}đ`;

const formatQty = (value: number): string =>
  value.toLocaleString("vi-VN", { maximumFractionDigits: 3 });

const formatUnit = (unit: unknown): string => {
  if (typeof unit !== "string" || !unit.trim()) return "";
  return unit.trim() === "piece" ? "cái" : unit.trim();
};

const finiteNum = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
};

export function isPrCreatedLog(log: AgentLog): boolean {
  const action = (log.action || "").toUpperCase();
  const status = (log.status || "").toUpperCase();
  const result = (log.result || "").toUpperCase();
  const reason = (log.reason || "").toUpperCase();
  const output = asRecord(log.output) || {};
  const prId =
    (typeof output.purchaseRequestId === "string" && output.purchaseRequestId) ||
    log.purchaseRequestId ||
    log.purchase_request_id ||
    (log.referenceType === "PurchaseRequest" ? log.referenceId : undefined);
  if (!prId) return false;
  if (action === "AGENT_PENDING_PR_CREATED") {
    return status === "SUCCESS" || result === "SUCCESS";
  }
  return result === "CREATED_PURCHASE_REQUEST" || reason === "PURCHASE_REQUEST_CREATED";
}

function buildPrCreatedNotification(log: AgentLog, time: string): Notification | null {
  const output = asRecord(log.output) || {};
  const input = asRecord(log.input) || {};
  const prId =
    (typeof output.purchaseRequestId === "string" && output.purchaseRequestId) ||
    log.purchaseRequestId ||
    log.purchase_request_id ||
    (log.referenceType === "PurchaseRequest" ? log.referenceId : undefined);
  if (!prId) return null;

  const prCode =
    (typeof output.requestNumber === "string" && output.requestNumber) ||
    (typeof output.purchaseRequestCode === "string" && output.purchaseRequestCode) ||
    log.purchaseRequestCode ||
    "";
  const prType = typeof output.prType === "string" ? output.prType.toUpperCase() : "";
  const prMode = typeof output.prMode === "string" ? output.prMode.toUpperCase() : "";
  const supplierHoldReason = typeof output.supplierHoldReason === "string" ? output.supplierHoldReason : "";
  const fallbackReason = typeof output.fallbackReason === "string" ? output.fallbackReason : "";
  const isPreliminary =
    prType === "PR_CREATED_PRELIMINARY" ||
    prMode === "PRELIMINARY" ||
    Boolean(supplierHoldReason) ||
    Boolean(fallbackReason) ||
    prCode.startsWith("AI-PRELIM-");

  const itemCount = finiteNum(output.itemCount) ?? 1;
  const supplierName =
    (typeof output.supplierName === "string" && output.supplierName.trim()) ||
    (typeof output.supplierId === "string" && output.supplierId.trim()) ||
    "";
  const hasSupplier = Boolean(supplierName) && supplierHoldReason !== "NO_ELIGIBLE_SUPPLIER";
  const estimatedCost = finiteNum(output.estimatedTotalCost);
  const actionUrl = `/admin/purchase-requests/${encodeURIComponent(prId)}`;
  const actionLabel = "Xem yêu cầu nhập hàng";
  const id = `pr-created-${prId}`;

  // Case C: Multi-item PR (1 notification per PR document)
  if (itemCount > 1) {
    const parts: string[] = [];
    if (prCode) parts.push(`Mã PR: ${prCode}`);
    if (hasSupplier) parts.push(`NCC: ${supplierName}`);
    parts.push(`${itemCount} mặt hàng`);
    if (estimatedCost !== null && estimatedCost > 0) parts.push(`Chi phí dự kiến: ${formatVnd(estimatedCost)}`);
    parts.push("Trạng thái: Chờ ADMIN duyệt.");
    return {
      id,
      type: "agent_success",
      title: isPreliminary ? "AI Agent đã tạo yêu cầu nhập hàng sơ bộ" : "AI Agent đã tạo yêu cầu nhập hàng",
      description: parts.join(" · "),
      actionUrl,
      actionLabel,
      time,
    };
  }

  const itemName =
    (typeof output.itemName === "string" && output.itemName.trim()) ||
    log.ingredientName ||
    log.productName ||
    (typeof input.itemName === "string" && input.itemName.trim()) ||
    "Mặt hàng";
  const sku = typeof output.sku === "string" && output.sku.trim() ? output.sku.trim() : "";
  const itemLabel = sku ? `${itemName} (${sku})` : itemName;
  const available = finiteNum(output.availableStock);
  const minThreshold = finiteNum(output.minThreshold);
  const qty = finiteNum(output.quantity);
  const unit = formatUnit(output.unit || output.baseUnit || log.baseUnit);
  const unitSuffix = unit ? ` ${unit}` : "";

  // Case B: Preliminary PR
  if (isPreliminary) {
    const parts: string[] = [itemLabel];
    if (available !== null && minThreshold !== null) {
      parts.push(`Tồn khả dụng: ${formatQty(available)}/${formatQty(minThreshold)}${unitSuffix}`);
    }
    if (qty !== null) {
      parts.push(`AI Agent đã lập yêu cầu nhập ${formatQty(qty)}${unitSuffix}`);
    }
    if (hasSupplier) {
      parts.push(`NCC: ${supplierName}`);
      const verifyText =
        (typeof output.verificationNote === "string" && output.verificationNote.trim()) ||
        "Cần ADMIN xác minh khả năng cung ứng và hạn sử dụng trước khi duyệt.";
      parts.push(verifyText);
    } else {
      parts.push("Chưa có nhà cung cấp phù hợp. Cần ADMIN bổ sung nhà cung cấp trước khi duyệt.");
    }
    return {
      id,
      type: hasSupplier ? "purchase_request" : "warning",
      title: "AI Agent đã tạo yêu cầu nhập hàng sơ bộ",
      description: parts.join(" · "),
      actionUrl,
      actionLabel,
      time,
    };
  }

  // Case A: Standard PR
  const parts: string[] = [itemLabel];
  if (available !== null && minThreshold !== null) {
    parts.push(`Tồn khả dụng: ${formatQty(available)}/${formatQty(minThreshold)}${unitSuffix}`);
  }
  if (qty !== null) {
    parts.push(`Đề xuất nhập: ${formatQty(qty)}${unitSuffix}`);
  }
  if (hasSupplier) {
    parts.push(`Nhà cung cấp: ${supplierName}`);
  }
  if (estimatedCost !== null && estimatedCost > 0) {
    parts.push(`Chi phí dự kiến: ${formatVnd(estimatedCost)}`);
  }
  parts.push("Trạng thái: Chờ ADMIN duyệt.");
  return {
    id,
    type: "agent_success",
    title: "AI Agent đã tạo yêu cầu nhập hàng",
    description: parts.join(" · "),
    actionUrl,
    actionLabel,
    time,
  };
}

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
  if (action === "AGENT_ALERT_RECOVERY" || action === "AGENT_SCAN_RECOVERY") {
    const notice = asRecord(output.notification);
    return { id: `recovery-${log.id}`, type: result === "COMPLETED" ? "success" : result === "PARTIAL" ? "warning" : "error",
      title: String(notice?.title || "Khôi phục kiểm tra tồn kho"),
      description: String(notice?.description || log.message || "Xem nhật ký để kiểm tra kết quả."),
      actionUrl: detailUrl, actionLabel: "Xem nhật ký", time };
  }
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
  if (action === 'SIMULATION_RESTORE_AGENT_SKIPPED') {
    const notice = asRecord(output.notification);
    return outcome(
      String(notice?.title || 'Bỏ qua phân tích AI Agent'),
      String(notice?.description || `${itemName}: Sản phẩm đã ngừng bán. Tồn kho được khôi phục nhưng không cần phân tích nhập hàng mới.`),
      'info'
    );
  }
  if (action === 'SIMULATION_RESTORE_STOCK_SUFFICIENT') {
    const notice = asRecord(output.notification);
    return outcome(
      String(notice?.title || 'Tồn kho đã đủ sau hoàn trả'),
      String(notice?.description || `${itemName}: Tồn kho đã được khôi phục. Không cần đề xuất nhập hàng bổ sung.`),
      'agent_success'
    );
  }
  if (action === 'SIMULATION_RESTORE_AGENT_DISABLED') {
    const notice = asRecord(output.notification);
    return outcome(
      String(notice?.title || 'AI Agent đang tắt'),
      String(notice?.description || `${itemName}: Khôi phục tồn kho thành công nhưng AI Agent đang tắt nên chưa thực hiện được phân tích.`),
      'warning'
    );
  }
  if (action === 'SIMULATION_RESTORE_VERIFICATION_FAILED') {
    const notice = asRecord(output.notification);
    return outcome(
      String(notice?.title || 'Lỗi xác minh sự kiện AI Agent'),
      String(notice?.description || `${itemName}: Khôi phục tồn kho thành công nhưng AI Agent chưa thực hiện được phân tích.`),
      'agent_error'
    );
  }
  if (action === 'AGENT_INVENTORY_EVENT_ACCEPTED') {
    const notice = asRecord(output.notification);
    return outcome('AI Agent đang đánh giá nhu cầu nhập hàng', String(notice?.description || `${itemName}: AI Agent đã tiếp nhận biến động kho và đang đánh giá lại nhu cầu nhập hàng.`), 'info');
  }
  // Prioritize verified PR creation (Standard & Preliminary) before generic HELD/FAILED checks.
  if (isPrCreatedLog(log)) {
    return buildPrCreatedNotification(log, time);
  }
  // Never map LangGraph read-only/observation SUCCEEDED logs to PR-created notifications.
  if (action.startsWith('AGENT_LANGGRAPH_') && status === 'SUCCESS' && !action.endsWith('_HELD')) {
    return null;
  }
  if (action === 'PR_RECONCILIATION_STARTED' || action === 'PR_RECONCILIATION_COMPLETED') return null;
  if (action === 'PR_CANCEL_RECOMMENDED' || action === 'PR_DECREASE_RECOMMENDED' || action === 'PR_INCREASE_RECOMMENDED' || action === 'PR_KEEP_RECOMMENDED') {
    const notice = asRecord(output.notification);
    const prId = typeof output.purchaseRequestId === 'string' ? output.purchaseRequestId : log.purchaseRequestId;
    const titleMap: Record<string, string> = {
      PR_CANCEL_RECOMMENDED: 'AI Agent đề xuất hủy yêu cầu nhập hàng',
      PR_DECREASE_RECOMMENDED: 'AI Agent đề xuất giảm lượng nhập',
      PR_INCREASE_RECOMMENDED: 'AI Agent đề xuất tăng lượng nhập',
      PR_KEEP_RECOMMENDED: 'AI Agent đề xuất giữ nguyên yêu cầu nhập'
    };
    const title = String(notice?.title || titleMap[action] || 'Kết quả đối soát yêu cầu nhập hàng');
    const description = String(notice?.description || log.reasoning || log.message || `${itemName}: cần ADMIN xem xét đề xuất đối soát.`);
    const notifType: Notification['type'] = action === 'PR_KEEP_RECOMMENDED' ? 'info' : 'warning';
    return {
      ...outcome(title, description, notifType),
      ...(typeof prId === 'string' && prId ? { actionUrl: `/admin/purchase-requests/${encodeURIComponent(prId)}`, actionLabel: 'Xem yêu cầu nhập' } : {})
    };
  }
  if (action === 'PR_CANCEL_CONFIRMED') {
    const notice = asRecord(output.notification);
    const prId = typeof output.purchaseRequestId === 'string' ? output.purchaseRequestId : log.purchaseRequestId;
    return {
      ...outcome(
        String(notice?.title || 'Đã hủy yêu cầu nhập hàng theo đề xuất'),
        String(notice?.description || log.reasoning || 'ADMIN đã xác nhận hủy yêu cầu nhập hàng.'),
        'agent_success'
      ),
      ...(typeof prId === 'string' && prId ? { actionUrl: `/admin/purchase-requests/${encodeURIComponent(prId)}`, actionLabel: 'Xem yêu cầu nhập' } : {})
    };
  }
  if (action === 'PR_RECONCILIATION_STALE') {
    const prId = typeof output.purchaseRequestId === 'string' ? output.purchaseRequestId : log.purchaseRequestId;
    return {
      ...outcome(
        'Đề xuất đối soát đã lỗi thời',
        String(log.reasoning || 'Tồn kho, PR hoặc PO vừa thay đổi; cần đánh giá lại trước khi xác nhận.'),
        'warning'
      ),
      ...(typeof prId === 'string' && prId ? { actionUrl: `/admin/purchase-requests/${encodeURIComponent(prId)}`, actionLabel: 'Xem yêu cầu nhập' } : {})
    };
  }
  if (action === 'AGENT_PENDING_PR_HELD' && output.state === 'EXISTS') {
    if (output.reconciliationNotified === true || output.deduplicated === true) return null;
    const review = asRecord(output.review);
    const notice = asRecord(output.notification);
    const requests = Array.isArray(output.requests) ? output.requests : [];
    const requestId = asRecord(requests[0])?.id;
    const reconciliation = asRecord(review?.reconciliation);
    const adjustment = reconciliation?.inboundEvidence === 'NONE' ? asRecord(reconciliation.suggestedAdjustment) : null;
    const direction = reconciliation?.decision ?? adjustment?.direction;
    const title = direction === 'CANCEL' ? 'AI Agent đề xuất hủy yêu cầu nhập hàng' :
      direction === 'INCREASE' ? 'AI Agent đề xuất tăng lượng nhập' :
      direction === 'DECREASE' ? 'AI Agent đề xuất giảm lượng nhập' :
      direction === 'KEEP' ? 'AI Agent đề xuất giữ nguyên lượng nhập' : 'Đề xuất điều chỉnh nhu cầu nhập hàng';
    const detail = String(reconciliation?.decisionReason || review?.message || notice?.description || log.reasoning || log.message || 'Cần đối chiếu nhu cầu mới với yêu cầu nhập đang mở.');
    const description = itemName !== 'Mặt hàng' ? `${itemName}: ${detail}` : detail;
    return { ...outcome(title, description),
      ...(typeof requestId === 'string' ? { actionUrl: `/admin/purchase-requests/${encodeURIComponent(requestId)}`, actionLabel: 'Xem yêu cầu nhập' } : {}) };
  }
  if (action === 'AGENT_SERVICE_UNAVAILABLE' && (log.triggerType || input.triggerType) === 'GET_AGENT_LOGS') return null;
  if (action === 'AGENT_SERVICE_UNAVAILABLE') {
    const triggerType = String(log.triggerType || input.triggerType || '');
    const description = triggerType === 'SIMULATION_CHANGED'
      ? 'Khôi phục tồn kho thành công nhưng AI Agent chưa thực hiện được phân tích (không kết nối được dịch vụ AI Agent).'
      : 'Hệ thống chưa nhận được phản hồi từ AI Agent. Chưa thể xác nhận kết quả xử lý.';
    return outcome('Chưa kết nối được AI Agent', description, 'agent_error');
  }
  if (/DRAFT_VERIFICATION_UNCONFIRMED|UNCONFIRMED/.test(codes)) return outcome('Chưa xác nhận được kết quả tạo yêu cầu', `${pName}: chưa xác minh được kết quả ghi yêu cầu nhập hàng trong hệ thống. Vui lòng kiểm tra nhật ký và danh sách PR.`, 'warning');
  if (/PROVIDER_REQUEST_FAILED|PROVIDER_TIMEOUT|PROVIDER_UNAVAILABLE|AGENT_BUSINESS_EVENT_SCOPE_FAILED/.test(codes)) return outcome('Chưa hoàn tất phân tích nhập hàng', `${pName}: chưa hoàn tất phân tích nhập hàng. Chưa xác nhận được nhu cầu nhập hàng.`, 'agent_error');
  if (/NO_SHORTAGE|NO_PURCHASE_NEEDED/.test(codes)) return outcome('Không cần nhập hàng bổ sung', `${pName}: tồn khả dụng hiện đáp ứng nhu cầu, không cần tạo yêu cầu nhập hàng bổ sung.`, 'info');
  if (/ACTIVE_PR_EXISTS|ACTIVE_REQUEST_EXISTS|SKIPPED_DUPLICATE|PRODUCT_OPEN_PURCHASE_REQUEST/.test(codes)) return outcome('Không tạo yêu cầu trùng', `${pName} đã có yêu cầu nhập hàng đang mở. Không lập thêm yêu cầu trùng.`, 'info');
  if (/NO_SUPPLIER|SUPPLIER_MISSING|SUPPLIERS_INACTIVE|SUPPLIER_INACTIVE/.test(codes)) return outcome('Cần bổ sung nhà cung cấp', `${pName}: chưa có nhà cung cấp phù hợp để lập yêu cầu nhập hàng.`);
  if (/SPARSE_DEMAND/.test(codes)) return outcome('Chưa đủ dữ liệu dự báo', `${pName}: lịch sử tiêu thụ chưa đủ tin cậy để xác định lượng cần nhập.`);
  if (/HELD|FAILED|ERROR/.test(codes) || status === 'FAILED') return outcome('Chưa hoàn tất phân tích nhập hàng', `${pName}: chưa hoàn tất phân tích nhập hàng. Xem nhật ký để biết bước cần kiểm tra.`, 'warning');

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
