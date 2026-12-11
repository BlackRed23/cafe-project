import React, { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle, Clock, Eye, Info, PauseCircle } from "lucide-react";
import { agentLogsApi } from "../../api/agentLogs.api";
import { agentWorkspaceApi } from "../../api/agentWorkspace.api";
import type { WorkflowRunEvidence } from "../../features/agent/agentWorkspace.types";
import type { AgentLog, AgentLogsPagination, AgentLogStatus } from "../../types/agentLog.types";
import { formatDate } from "../../utils/formatDate";
import { Loading } from "../../components/common/Loading";
import { EmptyState } from "../../components/common/EmptyState";
import { Modal } from "../../components/common/Modal";
import { Button } from "../../components/common/Button";
import { useAuth } from "../../contexts/AuthContext";
import { AgentTechnicalPanel } from "../../features/agent/AgentTechnicalPanel";
import { WorkflowEvidenceDetail } from "../../features/agent/WorkflowEvidenceDetail";
import { agentTriggerLabel, knownAgentReasonText } from "../../features/agent/agentWorkspace.presentation";

const STATUS_META: Record<AgentLogStatus, { label: string; className: string; icon: React.ReactNode }> = {
  SUCCESS: {
    label: "Thành công",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
    icon: <CheckCircle size={14} />,
  },
  SKIPPED: {
    label: "Bỏ qua",
    className: "bg-amber-50 text-amber-700 border-amber-200",
    icon: <PauseCircle size={14} />,
  },
  FAILED: {
    label: "Thất bại",
    className: "bg-rose-50 text-rose-700 border-rose-200",
    icon: <AlertCircle size={14} />,
  },
  RUNNING: {
    label: "Đang xử lý",
    className: "bg-blue-50 text-blue-700 border-blue-200",
    icon: <Clock size={14} />,
  },
};

const PAGE_SIZE = 20;
const LOW_PRIORITY_STOCK_REASONS = new Set(["STOCK_OK", "ABOVE_THRESHOLD"]);
type AgentLogFilter = "" | AgentLogStatus | "SIMULATION";

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const getLogScanSessionId = (log: AgentLog): string => {
  const value =
    log.scanSessionId ||
    asRecord(log.input).analysisSessionId ||
    asRecord(log.output).analysisSessionId ||
    asRecord(log.input).scanSessionId ||
    asRecord(log.output).scanSessionId;
  return typeof value === "string" ? value : "";
};
const parentScanId = (id: string) => id.replace(/^(scan_[0-9]+_[a-z0-9]+)_[0-9]+(?:_retry1)?$/, "$1");
const scanFacts = (log: AgentLog) => {
  const out = asRecord(log.output);
  return log.action === "SCAN_INVENTORY_SESSION" && typeof out.total === "number" &&
    typeof out.verified === "number" && typeof out.failed === "number" &&
    out.total === out.verified + out.failed ? { total: out.total, verified: out.verified,
      failed: out.failed, scope: out.scope,
      purchaseBlocked: typeof out.purchaseBlocked === "number" ? out.purchaseBlocked : null,
      createdCount: typeof out.createdPurchaseRequestCount === "number" ? out.createdPurchaseRequestCount : null } : null;
};

// Keep audit activity separate from the purchasing advice shown in the inventory workspace.
function WorkflowActivitySummary({ run }: { run: WorkflowRunEvidence }) {
  const reads = run.events.filter(event => event.verifiedRead);
  const failed = run.events.filter(event => event.title === "Thực thi công cụ" && event.state === "held");
  const collected = run.events.some(event => event.title === "Thu thập dữ liệu" && event.state === "verified");
  const recommendation = run.recommendation;
  const toolEvents = run.events.filter(event => event.tool && (event.verifiedRead || event.title.startsWith('Mô hình AI chọn công cụ') || event.title.startsWith('Thực thi')));
  const reconciliation = run.reconciliation;
  const unit = run.perception[0]?.baseUnit ?? run.productEvidence?.[0]?.unit ?? '';
  return <div className="space-y-3">
    {run.inventoryObservationOnly && <div className="space-y-2">
      <p>{run.inventoryVerified ? "Đã xác minh tồn kho" : "Chưa xác minh đầy đủ tồn kho"}</p>
      {run.perception.map(p => <div key={p.ingredientId} className="space-y-1 py-2">
        <p>Tồn thực tế: {p.physicalQuantity} {p.baseUnit} · Giữ chỗ: {p.reservedQuantity} {p.baseUnit}</p>
        <p>Khả dụng: {p.availableQuantity} {p.baseUnit} · Ngưỡng: {p.thresholdQuantity} {p.baseUnit}</p>
        {run.inventoryVerified && <p>{Number(p.availableQuantity) < Number(p.thresholdQuantity) ?
          "Thiếu " + (Number(p.thresholdQuantity) - Number(p.availableQuantity)) + " " + p.baseUnit + " so với ngưỡng." : "Không thấp hơn ngưỡng tồn."}</p>}
        {p.batchCount != null && <p>Số lô: {p.batchCount} · Lô còn hàng đủ điều kiện: {p.eligibleBatchCount ?? "Chưa ghi nhận"}</p>}
      </div>)}
      {(run.productEvidence ?? []).map(p => <div key={p.productId} className="space-y-1 py-2">
        <p>Tồn thực tế: {p.physical} {p.unit} · Giữ chỗ: {p.reserved} {p.unit}</p>
        <p>Khả dụng hợp lệ: {p.usable} {p.unit} · Ngưỡng: {p.minThreshold} {p.unit}</p>
        <p>Số lô: {p.batchCount} · Hết hạn: {p.expired} {p.unit}</p>
        {run.inventoryVerified && <p>{p.usable < p.minThreshold ? "Thiếu " + (p.minThreshold - p.usable) + " " + p.unit : "Không thấp hơn ngưỡng tồn."}</p>}
      </div>)}
      {run.findings.map((finding, index) => <p key={index}>{finding}</p>)}
    </div>}
    <ol className="space-y-2 list-decimal pl-5">
      {collected && <li><b>Đọc dữ liệu tồn kho.</b> {run.perception.map(p =>
        `${run.ingredients.find(item => item.id === p.ingredientId)?.name || "Nguyên liệu"}: tồn khả dụng ${p.availableQuantity} ${p.baseUnit}, đang giữ chỗ ${p.reservedQuantity} ${p.baseUnit}.`).join(" ")}</li>}
      {reads.length > 0 && <li>Đã kiểm tra dữ liệu phục vụ phân tích ({reads.length} lượt).</li>}
      {failed.length > 0 && <li>Một số dữ liệu chưa lấy được ({failed.length} lượt).</li>}
      {run.evaluated && <li><b>Đánh giá dữ liệu nghiệp vụ.</b> {recommendation?.confirmed && run.perception.length === 1
        ? `Thiếu ${recommendation.confirmed.shortageBase} ${run.perception[0].baseUnit} so với mức tồn mục tiêu trước đối chiếu hàng đang đặt.`
        : "Đã lưu kết quả đánh giá."}</li>}
      {run.decisionRecorded && <li><b>Ghi nhận quyết định.</b> {recommendation?.status === "HOLD"
        ? "Chuyển người quản lý xem xét, chưa đủ căn cứ đặt hàng."
        : recommendation?.status === "NO_PURCHASE_NEEDED" ? "Chưa cần bổ sung theo đánh giá."
        : "Đã ghi nhận phương án cần xem xét."} {run.readOnly && "Phiên chỉ đọc, không tự tạo yêu cầu mua hàng."}</li>}
    </ol>
    <section className="space-y-2 border-t border-[var(--admin-line)] pt-3">
      <h4 className="font-semibold">Công cụ AI Agent đã lựa chọn và thực hiện</h4>
      {toolEvents.length === 0 && <p>Chưa ghi nhận lựa chọn hoặc thực thi công cụ trong phiên này.</p>}
      {toolEvents.map(event => <div key={event.order} className="space-y-1 py-2 border-b border-[var(--admin-line)]">
        <p className="font-medium">{event.tool}</p>
        {event.toolName && <p className="text-xs break-all text-[var(--admin-muted)]">{event.toolName}</p>}
        <p>{event.title.startsWith('Mô hình AI chọn công cụ') ? 'LLM đã lựa chọn công cụ; chưa phải kết quả thực thi.' : event.verifiedRead ? 'Đã nhận và kiểm tra kết quả.' : event.state === 'held' ? 'Chưa hoàn thành.' : event.description}</p>
        {event.reason && <p>{event.reason}</p>}
      </div>)}
    </section>
    <section className="space-y-2 border-t border-[var(--admin-line)] pt-3">
      <h4 className="font-semibold">Căn cứ quyết định nhập hàng</h4>
      {run.perception.map(p => <div key={p.ingredientId} className="space-y-1">
        <p>Thời gian dự kiến còn hàng: {p.projectedDaysRemaining == null ? 'Chưa ghi nhận' : `${p.projectedDaysRemaining} ngày`}</p>
        <p>Khoảng lịch sử tiêu thụ: {p.demandWindowDays == null ? 'Chưa ghi nhận' : `${p.demandWindowDays} ngày`}</p>
        <p>Yêu cầu nhập đang xử lý: {p.outstandingPurchaseRequests == null ? 'Chưa ghi nhận' : p.outstandingPurchaseRequests.length}</p>
      </div>)}
      {run.productEvidence?.map(p => <p key={p.productId}>Yêu cầu nhập đang xử lý: {p.openPurchaseRequestCount}</p>)}
      {recommendation?.confirmed && <><p>Tồn mục tiêu: {recommendation.confirmed.targetBase} {unit}</p><p>Nhu cầu bổ sung trước đối chiếu: {recommendation.confirmed.shortageBase} {unit}</p></>}
      {reconciliation ? <><p>Nhu cầu nhập: {reconciliation.grossDemandBase ?? 'Chưa xác định'} {unit}</p><p>Lượng hàng đang xử lý đã đối chiếu: {reconciliation.outstandingBase ?? 'Chưa xác định'} {unit}</p><p>Chênh lệch: {reconciliation.deltaBase ?? 'Chưa xác định'} {unit}</p><p>{reconciliation.evidenceComplete ? 'Đã đủ dữ liệu đối chiếu.' : 'Chưa đủ dữ liệu đối chiếu.'}</p>{reconciliation.reasons.map((reason, i) => <p key={i}>{reason}</p>)}</> : <p>Chưa có kết quả đối chiếu số lượng hàng đang đặt được xác minh trong phiên này.</p>}
      {recommendation?.supplier ? <><p>Quy cách đặt: {recommendation.supplier.packSizeBase} {unit}/{recommendation.supplier.purchaseUnit}</p><p>Đặt tối thiểu: {recommendation.supplier.minimumPacks} {recommendation.supplier.purchaseUnit}</p><p>Số lượng đề xuất: {recommendation.confirmed?.purchasePacks ?? 'Chưa xác định'} {recommendation.supplier.purchaseUnit}</p></> : <p>Chưa có quy cách đặt hàng được xác minh trong kết quả phân tích này.</p>}
    </section>
    {run.completion ? <div className="space-y-1.5 py-2">
      <p className="font-semibold">{run.completion.state === "completed" ? "Kết thúc tại" : "Dừng tại"}: {run.completion.stage}</p>
      <p><b>Lý do:</b> {run.completion.reason}</p>
    </div> : !run.evaluated && <p>{run.reason || "Chưa có bằng chứng hoàn tất đánh giá nghiệp vụ."}</p>}
    {recommendation?.status === "HOLD" && recommendation.reasons.length > 0 &&
      <p><b>Lý do dừng:</b> {recommendation.reasons.join(" ")}</p>}
    {run.replayCached && <p className="text-xs text-[var(--admin-muted)]">Kết quả từ lần phân tích đã lưu.</p>}
  </div>;
}

const getAgentActionLabel = (log: AgentLog) => {
  const action = log.action;
  const result = log.result;
  const reason = log.reason;
  const isIngredient =
    log.itemType === "INGREDIENT" ||
    Boolean(log.ingredientId) ||
    String(action || "").includes("INGREDIENT");

  if (action === "AGENT_SERVICE_UNAVAILABLE") return "Tiếp nhận kết quả từ AI Agent";
  if (action === "PACKAGED_INVENTORY_ANALYSIS_SESSION") return "Phân tích kho đóng gói (Chỉ đọc)";
  if (action === "PREPARED_INVENTORY_ANALYSIS_SESSION") return "Phân tích kho pha chế (Chỉ đọc)";
  if (action === "INVENTORY_ANALYSIS_RETRY_FAILED") return "Thử lại phân tích kho";
  if (action === "SCAN_INVENTORY_SESSION") return "Kiểm tra tồn kho";
  if (action === "AGENT_PENDING_PR_HELD" || action === "AGENT_PENDING_PR_CREATED")
    return isIngredient ? "Lập yêu cầu nhập nguyên liệu" : "Lập yêu cầu nhập hàng";
  if (action.startsWith("AGENT_LANGGRAPH_")) return "Phân tích nghiệp vụ bằng AI Agent";

  if (
    action === "SCAN_INVENTORY_CREATE_PURCHASE_REQUEST" ||
    action === "SCAN_INGREDIENT_CREATE_PURCHASE_REQUEST" ||
    result === "CREATED_PURCHASE_REQUEST"
  ) {
    return isIngredient ? "Tạo yêu cầu nhập nguyên liệu" : "Tạo yêu cầu nhập hàng";
  }

  if (
    action === "SCAN_INVENTORY_SKIP_DUPLICATE" ||
    action === "SCAN_INGREDIENT_SKIP_DUPLICATE" ||
    reason === "ACTIVE_PR_EXISTS" ||
    result === "SKIPPED_DUPLICATE" ||
    reason === "EXISTING_PR_SUPPLIER_INACTIVE" ||
    reason === "ACTIVE_PR_SUPPLIER_INACTIVE"
  ) {
    return isIngredient ? "Kiểm tra yêu cầu nhập nguyên liệu" : "Kiểm tra yêu cầu nhập hàng";
  }

  if (
    action === "SCAN_INVENTORY_NO_SUPPLIER" ||
    action === "SCAN_INGREDIENT_NO_SUPPLIER" ||
    action === "SCAN_INVENTORY_INACTIVE_SUPPLIER" ||
    action === "SCAN_INGREDIENT_INACTIVE_SUPPLIER" ||
    reason === "NO_SUPPLIER" ||
    reason === "SUPPLIERS_INACTIVE"
  ) {
    return "Kiểm tra nhà cung cấp";
  }

  if (action === "SCAN_INVENTORY_DISABLED" || reason === "AI_DISABLED") {
    return "Kiểm tra cấu hình AI Agent";
  }

  if (
    action === "SCAN_INVENTORY_STOCK_OK" ||
    action === "SCAN_INGREDIENT_STOCK_OK" ||
    reason === "STOCK_OK" ||
    reason === "ABOVE_THRESHOLD"
  ) {
    return isIngredient ? "Kiểm tra tồn kho nguyên liệu" : "Kiểm tra tồn kho";
  }

  if (
    action === "SCAN_INVENTORY_FAILED" ||
    action === "SCAN_INGREDIENT_FAILED" ||
    log.status === "FAILED"
  ) {
    return isIngredient ? "Kiểm tra nguyên liệu thất bại" : "Kiểm tra tồn kho thất bại";
  }

  if (
    action === "RECOMMEND_REORDER" ||
    action === "RECOMMEND_REORDER_INGREDIENT" ||
    result === "RECOMMENDED"
  ) {
    return isIngredient ? "Đề xuất nhập nguyên liệu" : "Đề xuất nhập hàng";
  }

  if (action === "RECOMMEND_REORDER_SKIP" || action === "RECOMMEND_REORDER_SKIP_THRESHOLD") {
    return "Kiểm tra đề xuất nhập hàng";
  }

  if (action === "SEND_SUPPLIER_EMAIL") {
    return "Gửi email nhà cung cấp";
  }

  if (result === "CONVERTED_TO_PR") {
    return "Chuyển đề xuất thành yêu cầu nhập hàng";
  }

  if (
    action === "SCAN_INVENTORY_EXPIRED" ||
    action === "SCAN_INGREDIENT_EXPIRED" ||
    action === "SCAN_INVENTORY_CRITICAL_EXPIRY" ||
    action === "SCAN_INGREDIENT_CRITICAL_EXPIRY" ||
    action === "SCAN_INVENTORY_NEAR_EXPIRY" ||
    action === "SCAN_INGREDIENT_NEAR_EXPIRY" ||
    reason === "EXPIRED" ||
    reason === "CRITICAL_EXPIRY" ||
    reason === "NEAR_EXPIRY"
  ) {
    return isIngredient ? "Cảnh báo HSD nguyên liệu" : "Cảnh báo hạn sử dụng";
  }

  return isIngredient ? "Xử lý nguyên liệu" : "Xử lý tồn kho";
};

const getAgentStatusLabel = (log: AgentLog) => {
  if (log.action === "PACKAGED_INVENTORY_ANALYSIS_SESSION" || log.action === "PREPARED_INVENTORY_ANALYSIS_SESSION") {
    const verification = asRecord(log.output).verificationStatus;
    if (verification === "VERIFIED") return "Đã xác minh";
    if (verification === "PARTIAL") return "Xác minh một phần";
    if (verification === "STALE") return "Dữ liệu đã cũ";
    if (verification === "UNVERIFIED") return "Chưa xác minh";
  }
  if (log.action === 'BACKEND_LOW_STOCK_ALERT') return 'Đã phát cảnh báo tồn kho';
  if (log.action === 'BACKEND_INVENTORY_EVENT_QUALIFIED') return 'Kho đủ điều kiện kích hoạt Agent';
  if (log.action === 'AGENT_INVENTORY_EVENT_ACCEPTED') return 'Agent đã tiếp nhận biến động kho';
  if (log.action === 'AGENT_PENDING_PR_HELD' && asRecord(log.output).state === 'EXISTS') return 'Đã đề xuất xem lại nhu cầu nhập';
  if (log.action.startsWith('AGENT_LANGGRAPH_') && (log.action.endsWith('_HELD') || asRecord(log.output).status === 'HELD_POLICY')) return 'Phân tích chưa hoàn thành';
  const facts = scanFacts(log);
  if (facts) return facts.failed > 0 ? "Chưa kiểm tra đầy đủ" :
    (facts.purchaseBlocked ?? 0) > 0 ? "Chưa hoàn tất lập yêu cầu" : "Đã kiểm tra tồn kho";
  if (log.action === "AGENT_PENDING_PR_HELD") return "Chưa tạo yêu cầu nhập";
  if (log.action === "AGENT_PENDING_PR_CREATED" && log.status === "SUCCESS") return "Đã tạo yêu cầu nhập";
  if (log.reason === "INVENTORY_OBSERVATION_VERIFIED" && log.status === "SUCCESS") return "Đã xác minh tồn kho";
  if (log.reason === "AGENT_SERVICE_TIMEOUT") return "Chưa nhận được kết quả";
  if (log.reason === "AGENT_SERVICE_UNAVAILABLE") return "Chưa kết nối được";
  if (log.action.startsWith("AGENT_LANGGRAPH_") && log.status === "SKIPPED") return "Tạm dừng, cần xem xét";
  if (log.action === "SCAN_INVENTORY_SESSION" && log.status === "SKIPPED") return "Đã dừng kiểm tra";
  if (log.status === "SUCCESS" && log.result === "CREATED_PURCHASE_REQUEST") {
    return "Đã tạo yêu cầu nhập hàng";
  }

  if (log.status === "SKIPPED" && (log.reason === "ACTIVE_PR_EXISTS" || log.result === "SKIPPED_DUPLICATE")) {
    return "Bỏ qua tạo yêu cầu mới";
  }

  if (log.status === "SKIPPED" && (log.reason === "EXISTING_PR_SUPPLIER_INACTIVE" || log.reason === "ACTIVE_PR_SUPPLIER_INACTIVE")) {
    return "Bỏ qua cần xử lý";
  }

  if (log.status === "SKIPPED" && (log.reason === "NO_SUPPLIER" || log.reason === "SUPPLIERS_INACTIVE" || log.result === "NO_SUPPLIER")) {
    return "Bỏ qua vì thiếu nhà cung cấp";
  }

  if (log.status === "SKIPPED" && log.reason === "AI_DISABLED") {
    return "Bỏ qua vì AI Agent đang tắt";
  }

  if (log.status === "SKIPPED" && (log.reason === "STOCK_OK" || log.reason === "ABOVE_THRESHOLD")) {
    return "Bỏ qua vì tồn kho an toàn";
  }

  if (log.result === "WARNING" && (log.reason === "EXPIRED" || log.reason === "CRITICAL_EXPIRY" || log.reason === "NEAR_EXPIRY")) {
    return "Cảnh báo";
  }

  if (log.status === "FAILED") {
    return "Xử lý thất bại";
  }

  if (log.status === "RUNNING") {
    return "Đang xử lý";
  }

  if (log.status === "SUCCESS") {
    return "Thành công";
  }

  return "Đã xử lý";
};

const getReasonText = (code: string | undefined | null) => {
  if (!code) return "";
  const known = knownAgentReasonText(code);
  if (known) return known;
  switch (code) {
    case "DATABASE_ERROR": return "AI Agent không thể xử lý do lỗi cơ sở dữ liệu.";
    case "SERVER_ERROR": return "AI Agent xử lý thất bại do lỗi hệ thống.";
    case "INVALID_DATA": return "AI Agent xử lý thất bại do dữ liệu đầu vào không hợp lệ.";
    case "SMTP_ERROR": return "Gửi email nhà cung cấp thất bại. Vui lòng kiểm tra cấu hình email.";
    case "ACTIVE_PR_EXISTS": 
    case "SKIPPED_DUPLICATE": return "Sản phẩm đã có yêu cầu nhập hàng chờ bạn xác nhận, nên AI Agent không tạo thêm yêu cầu mới.";
    case "EXISTING_PR_SUPPLIER_INACTIVE":
    case "ACTIVE_PR_SUPPLIER_INACTIVE": return "Yêu cầu nhập hàng đang chờ xử lý nhưng nhà cung cấp đã bị tắt.";
    case "NO_SUPPLIER":
    case "SUPPLIERS_INACTIVE": return "Sản phẩm tồn kho thấp nhưng chưa có nhà cung cấp hợp lệ.";
    case "AI_DISABLED": return "Hệ thống đã phát hiện biến động tồn kho nhưng AI Agent đang bị tắt trong cấu hình.";
    case "STOCK_OK":
    case "ABOVE_THRESHOLD": return "Tồn kho hiện tại vẫn cao hơn ngưỡng cảnh báo.";
    case "CREATED_PURCHASE_REQUEST": return "AI Agent đã tạo yêu cầu nhập hàng cho sản phẩm này.";
    case "RECOMMENDED": return "AI Agent đã tạo đề xuất nhập hàng cho sản phẩm này.";
    case "CONVERTED_TO_PR": return "Đề xuất nhập hàng đã được chuyển thành yêu cầu nhập hàng.";
    case "EXPIRED": return "Phát hiện lô hàng đã hết hạn.";
    case "CRITICAL_EXPIRY": return "Phát hiện lô hàng sắp hết hạn mức độ nghiêm trọng.";
    case "NEAR_EXPIRY": return "Phát hiện lô hàng cận hạn.";
    default: return "";
  }
};

const getAgentLogDisplayDescription = (log: AgentLog): string => {
  const input = asRecord(log.input);
  const output = asRecord(log.output);
  if (log.action === 'BACKEND_LOW_STOCK_ALERT') return log.message || 'Backend đã phát hiện tồn kho cần chú ý.';
  if (log.action === 'BACKEND_INVENTORY_EVENT_QUALIFIED') return log.reasoning || log.message || 'Backend đã ghi nhận sự kiện kho cần phân tích.';
  if (log.action === 'AGENT_INVENTORY_EVENT_ACCEPTED') return log.reasoning || log.message || 'AI Agent đã tiếp nhận biến động kho và đang phân tích.';
  const facts = scanFacts(log);
  if (facts) return `Đã kiểm tra ${facts.verified}/${facts.total} mặt hàng.` +
    (facts.createdCount !== null ? ` Đã tạo ${facts.createdCount} yêu cầu nhập.` : "") +
    ((facts.purchaseBlocked ?? 0) > 0 ? ` ${facts.purchaseBlocked} mặt hàng chưa hoàn tất lập yêu cầu.` : "") +
    (facts.failed > 0 ? ` Chưa kiểm tra được: ${facts.failed}.` : "");
  if (log.action === "AGENT_PENDING_PR_HELD") {
    if (output.state === 'EXISTS') {
      const review = asRecord(output.review);
      return typeof review.message === 'string' ? review.message : log.reasoning || log.message || 'Đã phân tích lại yêu cầu nhập đang mở.';
    }
    return log.reason === "AUTO_PENDING_PR_DISABLED" ? "Chưa bật quyền tạo yêu cầu nhập chờ duyệt cho AI Agent." : log.message;
  }
  if (log.action === "AGENT_PENDING_PR_CREATED" && log.status === "SUCCESS") return "Đã tạo yêu cầu nhập hàng chờ quản lý phê duyệt.";
  if (log.reason === "INVENTORY_OBSERVATION_VERIFIED" && log.status === "SUCCESS") return log.message;

  if (log.action === "AGENT_SERVICE_UNAVAILABLE" || log.action.startsWith("AGENT_LANGGRAPH_")) {
    return knownAgentReasonText(log.reason) || knownAgentReasonText(typeof output.reason === "string" ? output.reason : null) ||
      (log.status === "SUCCESS" ? "AI Agent đã ghi nhận kết quả phân tích. Cần đối chiếu bằng chứng của phiên." : "Chưa xác nhận được kết quả phân tích. Cần xem lại nhật ký và dữ liệu nguồn.");
  }
  if (log.action === "SCAN_INVENTORY_SESSION" && log.status === "SKIPPED") {
    return "Phiên kiểm tra đã dừng. Cần xem kết quả của từng bước để xác định nguyên nhân.";
  }

  if (log.action === "RECEIVE_PURCHASE_REQUEST") {
    return "Backend đã ghi nhận nhận hàng và cập nhật tồn kho. Kết quả đánh giá lại của AI Agent được ghi trong phiên phân tích riêng.";
  }

  const realMessage =
    output?.description ||
    output?.message ||
    log.description ||
    log.message ||
    input?.description ||
    input?.message ||
    getReasonText(log.reason || log.result || (output?.reason as string) || (output?.result as string));

  if (realMessage) {
    return String(realMessage);
  }

  if (log.status === "FAILED") {
    return "AI Agent chưa hoàn tất tác vụ. Cần kiểm tra dữ liệu đầu vào và nhật ký xử lý.";
  }
  
  if (log.status === "RUNNING") {
    return "AI Agent đang xử lý tác vụ tồn kho.";
  }

  return "Agent đã ghi nhận một sự kiện xử lý.";
};

const STATUS_FILTER_LABEL: Record<AgentLogStatus, string> = {
  SUCCESS: "Thành công",
  SKIPPED: "Bỏ qua",
  FAILED: "Thất bại",
  RUNNING: "Đang xử lý",
};

const isLowPriorityStockLog = (log: AgentLog) =>
  [log.reason, log.result].some((value) => LOW_PRIORITY_STOCK_REASONS.has((value || "").toUpperCase()));

const shouldShowLowPriorityStockLog = (log: AgentLog, query: string, statusFilter: AgentLogFilter) => {
  if (!isLowPriorityStockLog(log)) return true;
  if (statusFilter) return true;
  if (!query) return false;

  return LOW_PRIORITY_STOCK_REASONS.has(query.toUpperCase());
};

const isSimulationAgentLog = (log: AgentLog) => {
  const input = asRecord(log.input);
  const output = asRecord(log.output);
  const values = [
    log.triggerType,
    log.sourceType,
    input.triggerType,
    input.sourceType,
    output.sourceType,
  ];

  if (values.some((value) => String(value || "").toUpperCase() === "SIMULATE_SALE")) return true;

  const text = [log.message, log.reasoning, input.note, output.message]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return text.includes("simulate sale") || text.includes("mô phỏng") || text.includes("mo phong");
};

const getSimulationDedupeKey = (log: AgentLog) => {
  const timestamp = log.createdAt ? new Date(log.createdAt).getTime() : 0;
  const timeBucket = Number.isFinite(timestamp) && timestamp > 0 ? Math.floor(timestamp / 10000) : 0;

  return [
    log.action,
    log.status,
    log.reason || log.result,
    log.productId,
    log.sourceId,
    timeBucket,
  ].join("|");
};

const isToday = (dateString?: string) => {
  if (!dateString) return false;
  const date = new Date(dateString);
  const today = new Date();
  return date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
};

const isInventoryScanLog = (log: AgentLog) => {
  const triggerType = String(log.triggerType || "").toUpperCase();
  const action = String(log.action || "").toUpperCase();
  const reason = String(log.reason || "").toUpperCase();
  const result = String(log.result || "").toUpperCase();
  const message = String(log.message || "").toLowerCase();

  const inventoryTriggers = [
    "MANUAL_ADMIN_SCAN",
    "ORDER_COMPLETED",
    "SIMULATE_SALE",
    "INVENTORY_IMPORTED",
    "INVENTORY_ADJUSTED",
    "PURCHASE_RECEIVED",
    "INGREDIENT_WASTE",
    "INGREDIENT_IMPORTED",
  ];
  if (inventoryTriggers.includes(triggerType)) return true;

  if (action.startsWith("SCAN_INVENTORY") || action.startsWith("SCAN_INGREDIENT") || action.startsWith("AGENT_PENDING_PR_")) return true;

  if (["CREATED_PURCHASE_REQUEST", "ACTIVE_PR_EXISTS", "SKIPPED_DUPLICATE", "NO_SUPPLIER", "NO_SUPPLIERS_MAPPED", "SUPPLIERS_INACTIVE", "STOCK_OK", "ABOVE_THRESHOLD", "EXPIRED", "CRITICAL_EXPIRY", "NEAR_EXPIRY"].includes(result) || ["CREATED_PURCHASE_REQUEST", "ACTIVE_PR_EXISTS", "SKIPPED_DUPLICATE", "NO_SUPPLIER", "NO_SUPPLIERS_MAPPED", "SUPPLIERS_INACTIVE", "STOCK_OK", "ABOVE_THRESHOLD", "EXPIRED", "CRITICAL_EXPIRY", "NEAR_EXPIRY"].includes(reason)) return true;

  if (message.includes("tồn kho") || message.includes("nguyên liệu") || message.includes("inventory") || message.includes("nhập hàng") || message.includes("hết hạn") || message.includes("cận hạn")) return true;

  return false;
};

export const AdminAgentLogsPage: React.FC = () => <LegacyAdminAgentLogsPage />;

const LegacyAdminAgentLogsPage: React.FC = () => {
  const { isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const runIdParam = searchParams.get("runId") || "";
  const proposalGraphParam = searchParams.get("proposalGraph") || "";
  const isTraceView = isAdmin && (searchParams.get("tab") === "trace" || Boolean(runIdParam) || Boolean(proposalGraphParam));
  const [logs, setLogs] = useState<AgentLog[]>([]);
  const [pagination, setPagination] = useState<AgentLogsPagination | undefined>();
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<AgentLogFilter>(
    searchParams.get("tab") === "simulation" ? "SIMULATION" : ""
  );
  const [triggerTypeFilter, setTriggerTypeFilter] = useState<string>(
    searchParams.get("triggerType") || ""
  );
  const [dateFilter, setDateFilter] = useState<string>(
    searchParams.get("date") || ""
  );
  const [itemTypeFilter] = useState<"ALL" | "PRODUCT" | "INGREDIENT">("ALL");
  const [showSessionLogs, setShowSessionLogs] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<AgentLog | null>(null);
  const logIdParam = searchParams.get('logId') || '';
  const [detailError, setDetailError] = useState('');
  const [previousLogId, setPreviousLogId] = useState(logIdParam);
  if (previousLogId !== logIdParam) {
    setPreviousLogId(logIdParam);
    if (logIdParam) {
      setSelectedLog(null);
      setDetailError('');
    }
  }
  useEffect(() => {
    if (!logIdParam) return;
    let active = true;
    agentLogsApi.getAgentLogs({ logId: logIdParam, limit: 1 }).then(items => {
      if (!active) return;
      const exact = items.find(item => item.id === logIdParam);
      if (exact) setSelectedLog(exact);
      else setDetailError('Không tìm thấy nhật ký tương ứng với thông báo này.');
    }).catch(() => { if (active) setDetailError('Không tải được chi tiết nhật ký. Vui lòng thử lại.'); });
    return () => { active = false; };
  }, [logIdParam]);
  const closeLog = () => {
    setSelectedLog(null);
    setDetailError('');
    setSearchParams(prev => { const next = new URLSearchParams(prev); next.delete('logId'); return next; }, { replace: true });
  };
  const [selectedEvidence, setSelectedEvidence] = useState<{ logId: string; run: WorkflowRunEvidence | null; runs: WorkflowRunEvidence[]; error: boolean } | null>(null);
  const evidenceLog = selectedLog && (selectedLog.action.startsWith("AGENT_LANGGRAPH_") ||
    selectedLog.action === "SCAN_INVENTORY_SESSION") ? selectedLog : null;
  useEffect(() => {
    if (!evidenceLog) return;
    let active = true;
    const sessionId = getLogScanSessionId(evidenceLog);
    agentWorkspaceApi.workflowRuns(undefined, evidenceLog.action === "SCAN_INVENTORY_SESSION" && sessionId ?
      { scanSessionId: sessionId } : { auditIds: [evidenceLog.id] }).then(data => {
      if (!active) return;
      const run = data.runs.find(item => item.auditId === evidenceLog.id ||
        (evidenceLog.action === "SCAN_INVENTORY_SESSION" && !!sessionId && item.scanSessionId === sessionId)) ?? null;
      setSelectedEvidence({ logId: evidenceLog.id, run, runs: data.runs, error: false });
    }).catch(() => {
      if (active) setSelectedEvidence({ logId: evidenceLog.id, run: null, runs: [], error: true });
    });
    return () => { active = false; };
  }, [evidenceLog]);

  const scanSessionIdParam = searchParams.get("scanSessionId") || "";
  const sessionView = !!scanSessionIdParam && searchParams.get('view') === 'session';
  const [sessionRuns, setSessionRuns] = useState<{ id: string; runs: WorkflowRunEvidence[]; error: boolean } | null>(null);
  const [sessionAuditId, setSessionAuditId] = useState('');
  const [previousSession, setPreviousSession] = useState({ sessionView, scanSessionIdParam });
  if (previousSession.sessionView !== sessionView || previousSession.scanSessionIdParam !== scanSessionIdParam) {
    setPreviousSession({ sessionView, scanSessionIdParam });
    if (sessionView) {
      setSessionAuditId('');
      setSessionRuns(null);
    }
  }
  useEffect(() => {
    if (!sessionView) return;
    let active = true;
    agentWorkspaceApi.workflowRuns(undefined, { scanSessionId: scanSessionIdParam }).then(data => {
      if (active) setSessionRuns({ id: scanSessionIdParam, runs: data.runs.filter(run => run.scanSessionId === scanSessionIdParam || parentScanId(run.scanSessionId) === scanSessionIdParam), error: false });
    }).catch(() => { if (active) setSessionRuns({ id: scanSessionIdParam, runs: [], error: true }); });
    return () => { active = false; };
  }, [sessionView, scanSessionIdParam]);
  const productIdParam = searchParams.get("productId") || "";
  const sourceIdParam = searchParams.get("sourceId") || "";
  const productNameParam = searchParams.get("productName") || "";

  const [summaryLogs, setSummaryLogs] = useState<AgentLog[]>([]);
  const [isSummaryLoading, setIsSummaryLoading] = useState(true);

  // Fetch summary logs once
  useEffect(() => {
    const fetchSummary = async () => {
      try {
        setIsSummaryLoading(true);
        const data = await agentLogsApi.getAgentLogsResponse({
          page: 1,
          limit: 100, // fetch up to 100 recent logs to build summary
        });
        setSummaryLogs(data.logs || []);
      } catch (err) {
        console.error("Lỗi tải log summary:", err);
      } finally {
        setIsSummaryLoading(false);
      }
    };
    fetchSummary();
  }, []);

  const cronSummary = useMemo(() => {
    const cronSessions = summaryLogs.filter(log => 
      log.action === "SCAN_INVENTORY_SESSION" && 
      (log.triggerType === "SCHEDULED_CRON_SCAN" || asRecord(log.output)?.triggerType === "SCHEDULED_CRON_SCAN" || asRecord(log.input)?.triggerType === "SCHEDULED_CRON_SCAN")
    );
    const latestCronSession = cronSessions.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())[0];

    if (!latestCronSession) return null;

    const output = asRecord(latestCronSession.output) || {};
    
    return {
      scanSessionId: String(output.scanSessionId || latestCronSession.scanSessionId || asRecord(latestCronSession.input)?.scanSessionId || ''),
      time: formatDate(latestCronSession.createdAt!),
      totalChecked: Number(output.totalProductsScanned ?? output.totalChecked ?? 0),
      createdCount: Number(output.purchaseRequestCreatedCount ?? output.createdPurchaseRequestCount ?? 0),
      warningCount: (Number(output.warningCount) || 0) + (Number(output.atThresholdCount) || 0) + (Number(output.lowStockCount) || 0) + (Number(output.outOfStockCount) || 0),
      duplicateCount: Number(output.skippedDuplicatePrCount ?? output.skippedDuplicateCount ?? 0),
      noSupplierCount: Number(output.noSupplierCount ?? 0),
      errorCount: Number(output.errorCount ?? output.failedCount ?? 0),
    };
  }, [summaryLogs]);

  const scanSummary = useMemo(() => {
    const todayLogs = summaryLogs.filter(log => isToday(log.createdAt));
    const todayScanLogs = todayLogs.filter(isInventoryScanLog);

    const createdCount = todayScanLogs.filter(log =>
      log.result === "CREATED_PURCHASE_REQUEST" || log.action === "SCAN_INVENTORY_CREATE_PURCHASE_REQUEST" || (log.status === "SUCCESS" && log.action === "AGENT_PENDING_PR_CREATED")
    ).length;

    const duplicateCount = todayScanLogs.filter(log =>
      log.reason === "ACTIVE_PR_EXISTS" || log.result === "SKIPPED_DUPLICATE"
    ).length;

    const noSupplierCount = todayScanLogs.filter(log =>
      log.reason === "NO_SUPPLIER" || log.reason === "NO_SUPPLIERS_MAPPED" || log.reason === "SUPPLIERS_INACTIVE" || log.result === "NO_SUPPLIER"
    ).length;

    const failedCount = todayScanLogs.filter(log =>
      log.status === "FAILED" || log.result === "ERROR"
    ).length;

    // Group by scanSessionId if available, fallback to minute bucket
    const scanSessions = new Set<string>();
    todayScanLogs.forEach(log => {
      if (log.scanSessionId) {
        scanSessions.add(parentScanId(log.scanSessionId));
      } else {
        const sourceId = log.sourceId || asRecord(log.input)?.sourceId || asRecord(log.input)?.scanId || asRecord(log.input)?.requestId;
        if (sourceId) {
          scanSessions.add(`${log.triggerType || 'UNKNOWN'}-${sourceId}`);
        } else {
          const timestamp = log.createdAt ? new Date(log.createdAt).getTime() : 0;
          const minuteBucket = Math.floor(timestamp / 60000); // 1 minute window
          scanSessions.add(`${log.triggerType || 'UNKNOWN'}-${minuteBucket}`);
        }
      }
    });

    return {
      scanCount: scanSessions.size,
      totalLogs: todayScanLogs.length,
      createdCount,
      duplicateCount,
      noSupplierCount,
      failedCount,
      lastScanTime: todayScanLogs.length > 0 && todayScanLogs[0].createdAt ? formatDate(todayScanLogs[0].createdAt) : "Chưa có",
    };
  }, [summaryLogs]);

  const simulationTab = searchParams.get("tab") === "simulation";
  const [previousSimulationTab, setPreviousSimulationTab] = useState(simulationTab);
  if (simulationTab !== previousSimulationTab) {
    setPreviousSimulationTab(simulationTab);
    if (simulationTab) {
      setStatusFilter("SIMULATION");
      setPage(1);
    }
  }

  useEffect(() => {
    const fetchLogs = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const data = await agentLogsApi.getAgentLogsResponse({
          page,
          limit: PAGE_SIZE,
          status: statusFilter !== "SIMULATION" ? statusFilter || undefined : undefined,
          triggerType: statusFilter === "SIMULATION" ? "SIMULATE_SALE" : triggerTypeFilter || undefined,
          productId: productIdParam || undefined,
          groupByScan: !sessionView && !showSessionLogs && !productIdParam,
          scanSessionId: scanSessionIdParam || undefined,
        });
        setLogs(data.logs);
        setPagination(data.pagination);
      } catch {
        setError("Không thể tải nhật ký hoạt động AI Agent.");
      } finally {
        setIsLoading(false);
      }
    };

    fetchLogs();
  }, [page, statusFilter, triggerTypeFilter, productIdParam, showSessionLogs, scanSessionIdParam, sessionView]);

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase();

    const matchedLogs = logs.filter((log) => {
      if (statusFilter === "SIMULATION" && !isSimulationAgentLog(log)) return false;
      if (itemTypeFilter !== "ALL") {
        const isIngredientLog =
          log.itemType === "INGREDIENT" ||
          Boolean(log.ingredientId) ||
          String(log.action || "").includes("INGREDIENT");
        if (itemTypeFilter === "INGREDIENT" && !isIngredientLog) return false;
        if (itemTypeFilter === "PRODUCT" && isIngredientLog) return false;
      }
      if (!shouldShowLowPriorityStockLog(log, query, statusFilter)) return false;
      if (!query) return true;

      return [
        getAgentActionLabel(log),
        getAgentStatusLabel(log),
        log.action,
        log.result,
        log.reason,
        log.message,
        log.triggerType,
        log.sourceType,
        log.sourceId,
        log.productName,
        log.ingredientName,
        log.productId,
        log.ingredientId,
        log.purchaseRequestId,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });

    let paramFilteredLogs = matchedLogs;

    // Parent summaries are the default view; detailed mode preserves all audits.

    if (scanSessionIdParam || productIdParam || sourceIdParam) {
      const getLogProductId = (log: AgentLog) =>
        log.productId || asRecord(log.input).productId || asRecord(log.output).productId || log.product?.id || log.referenceProductId || "";
      const getLogProductName = (log: AgentLog) =>
        log.productName || asRecord(log.input).productName || asRecord(log.output).productName || log.product?.name || "";
      const getLogSourceId = (log: AgentLog) =>
        log.sourceId || asRecord(log.input).sourceId || asRecord(log.output).sourceId || "";
      const isSessionSummary = (log: AgentLog) => log.action === "SCAN_INVENTORY_SESSION";

      let scopedLogs = paramFilteredLogs;

      if (productIdParam) {
        scopedLogs = scopedLogs.filter((log) => {
          if (isSessionSummary(log)) return false;
          return getLogProductId(log) === productIdParam || (productNameParam && getLogProductName(log) === productNameParam);
        });
      }

      if (scanSessionIdParam) {
        const bySession = scopedLogs.filter((log) => getLogScanSessionId(log) === scanSessionIdParam ||
          parentScanId(getLogScanSessionId(log)) === scanSessionIdParam);
        if (bySession.length > 0 || !productIdParam) {
          scopedLogs = bySession;
        }
      }

      if (sourceIdParam) {
        const bySource = scopedLogs.filter((log) => getLogSourceId(log) === sourceIdParam);
        if (bySource.length > 0 || !productIdParam) {
          scopedLogs = bySource;
        }
      }

      paramFilteredLogs = scopedLogs;
    }

    if (dateFilter) {
      paramFilteredLogs = paramFilteredLogs.filter(log => log.createdAt && log.createdAt.startsWith(dateFilter));
    }

    if (statusFilter !== "SIMULATION") return paramFilteredLogs;

    const seen = new Set<string>();
    return paramFilteredLogs.filter((log) => {
      const key = getSimulationDedupeKey(log);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [logs, search, statusFilter, itemTypeFilter, showSessionLogs, scanSessionIdParam, productIdParam, sourceIdParam, productNameParam, dateFilter]);

  // Collapse only adjacent, visually identical generic records; keep every audit entry accessible.
  const groupedLogs = useMemo(() => {
    const groups: AgentLog[][] = [];
    for (const log of filteredLogs) {
      const previous = groups[groups.length - 1];
      const first = previous?.[0];
      const sameEvent = first &&
        getAgentActionLabel(log) === "Xử lý tồn kho" &&
        getAgentActionLabel(first) === getAgentActionLabel(log) &&
        getAgentStatusLabel(first) === getAgentStatusLabel(log) &&
        getAgentLogDisplayDescription(first) === getAgentLogDisplayDescription(log) &&
        first.action === log.action &&
        first.reason === log.reason &&
        first.result === log.result &&
        first.sourceId === log.sourceId &&
        first.productId === log.productId &&
        first.ingredientId === log.ingredientId &&
        first.purchaseRequestId === log.purchaseRequestId;
      if (sameEvent) previous.push(log);
      else groups.push([log]);
    }
    return groups;
  }, [filteredLogs]);
  const filterNote = useMemo(() => {
    if (!productIdParam || filteredLogs.length === 0) return null;
    const getLogSourceId = (log: AgentLog) => log.sourceId || asRecord(log.input).sourceId || asRecord(log.output).sourceId || "";

    if (sourceIdParam && !filteredLogs.some(log => getLogSourceId(log) === sourceIdParam)) {
      return "Không tìm thấy log theo sourceId, đang hiển thị nhật ký theo sản phẩm.";
    }
    if (scanSessionIdParam && !filteredLogs.some(log => getLogScanSessionId(log) === scanSessionIdParam)) {
      return "Không tìm thấy log theo phiên quét, đang hiển thị nhật ký theo sản phẩm.";
    }
    return null;
  }, [filteredLogs, productIdParam, sourceIdParam, scanSessionIdParam]);

  const handleStatusChange = (value: AgentLogFilter) => {
    setStatusFilter(value);
    setPage(1);
    
    // Giữ lại các param lọc
    const newParams = new URLSearchParams(searchParams);
    if (value === "SIMULATION") {
      newParams.set("tab", "simulation");
      newParams.delete("triggerType");
    } else {
      newParams.delete("tab");
    }
    setSearchParams(newParams);
  };

  const clearFilters = () => {
    setStatusFilter("");
    setTriggerTypeFilter("");
    setDateFilter("");
    setSearch("");
    setPage(1);
    setSearchParams(new URLSearchParams());
  };

  const selectTechnical = (key: "runId" | "proposalGraph", id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", "trace");
    next.set(key, id);
    setSearchParams(next);
  };

  const switchLogsView = (nextView: "logs" | "trace") => {
    const next = new URLSearchParams(searchParams);
    if (nextView === "trace") {
      next.set("tab", "trace");
    } else {
      if (next.get("tab") === "trace") next.delete("tab");
      next.delete("runId");
      next.delete("proposalGraph");
    }
    setSearchParams(next);
  };

  if (isLoading && logs.length === 0 && !isTraceView) {
    return <Loading message="Đang tải nhật ký hoạt động AI..." />;
  }

  if (sessionView) {
    const summary = logs.find(log => log.action === 'SCAN_INVENTORY_SESSION' && getLogScanSessionId(log) === scanSessionIdParam);
    const evidence = sessionRuns?.id === scanSessionIdParam ? sessionRuns : null;
    const run = evidence?.runs.find(item => item.auditId === sessionAuditId);
    return <div className="space-y-5 text-[var(--admin-ink)]">
      <Link to="/admin/agent-logs" className="text-sm underline">Quay lại nhật ký AI Agent</Link>
      <section className="space-y-3 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-5">
        <h1 className="text-xl font-bold">{run ? 'Chi tiết phân tích mặt hàng' : 'Chi tiết phiên kiểm tra tồn kho'}</h1>
        {summary ? <><p>{summary.createdAt ? formatDate(summary.createdAt) : 'Chưa ghi nhận thời gian'} · {getAgentStatusLabel(summary)}</p><p>{getAgentLogDisplayDescription(summary)}</p></> : <p>Chưa tìm thấy bản ghi tổng kết của phiên này.</p>}
        <details className="text-xs text-[var(--admin-muted)]"><summary>Mã đối chiếu phiên kiểm tra</summary><p className="break-all">{scanSessionIdParam}</p></details>
      </section>
      {run ? <section className="space-y-4 rounded-xl border border-[var(--admin-line)] p-5">
        <Button onClick={() => setSessionAuditId('')}>Quay lại danh sách mặt hàng</Button>
        <div className="agent-workspace"><WorkflowEvidenceDetail run={run} showAuditLink={false} /></div>
        <details className="text-sm"><summary className="cursor-pointer font-semibold">Tóm tắt nhật ký hoạt động</summary><div className="mt-3"><WorkflowActivitySummary run={run}/></div></details>
      </section> : <section className="space-y-3 rounded-xl border border-[var(--admin-line)] p-5">
        <h2 className="font-bold">Kết quả phân tích từng mặt hàng</h2>
        {!evidence ? <p>Đang tải kết quả phân tích...</p> : evidence.error ? <p>Không tải được dữ liệu phân tích của phiên này.</p> : !evidence.runs.length ? <p>Chưa có bằng chứng phân tích từng mặt hàng được lưu cho phiên này.</p> : evidence.runs.map(item => <div key={item.auditId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--admin-line)] p-4"><div><p className="font-semibold">{[...item.ingredients, ...(item.products ?? [])].map(value => value.name || value.id).join(', ') || 'Chưa ghi nhận mặt hàng'}</p><p className="text-sm text-[var(--admin-muted)]">{item.completion?.reason || (item.evaluated ? 'Đã ghi nhận đánh giá' : 'Chưa hoàn tất đánh giá')}</p></div><Button onClick={() => setSessionAuditId(item.auditId)}>Xem phân tích</Button></div>)}
      </section>}
      <Link className="text-sm underline" to={'/admin/agent-logs?scanSessionId=' + encodeURIComponent(scanSessionIdParam)}>Xem nhật ký gốc của phiên</Link>
    </div>;
  }

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--admin-line)] pb-3" role="tablist" aria-label="Chế độ xem Nhật ký Agent">
          <button
            type="button"
            role="tab"
            aria-selected={!isTraceView}
            onClick={() => switchLogsView("logs")}
            className={"inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-md px-4 py-2 text-sm font-semibold transition-colors " +
              (!isTraceView
                ? "bg-[var(--admin-primary)] text-[var(--admin-on-primary)]"
                : "text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]")}
          >
            Nhật ký hoạt động
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isTraceView}
            onClick={() => switchLogsView("trace")}
            className={"inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-md px-4 py-2 text-sm font-semibold transition-colors " +
              (isTraceView
                ? "bg-[var(--admin-primary)] text-[var(--admin-on-primary)]"
                : "text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]")}
          >
            Truy vết phiên &amp; Graph
          </button>
        </div>
      )}

      {isTraceView ? (
        <div className="agent-workspace">
          <AgentTechnicalPanel
            selectedId={runIdParam}
            selectedGraph={proposalGraphParam}
            selectRun={(id) => selectTechnical("runId", id)}
            selectGraph={(id) => selectTechnical("proposalGraph", id)}
          />
        </div>
      ) : (
        <>
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium rounded-xl">
          {error}
        </div>
      )}

      {/* Cron Summary */}
      {cronSummary && (
        <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-2xl border border-blue-100 shadow-sm p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-800">Tóm tắt quét tồn kho ban đêm (Cron)</h2>
              <p className="text-xs text-slate-500 mt-1">
                Lần quét gần nhất lúc {cronSummary.time}
              </p>
            </div>
            <Link to={`/admin/agent-logs?triggerType=SCHEDULED_CRON_SCAN&scanSessionId=${cronSummary.scanSessionId}`}>
              <Button size="sm" variant="outline" className="bg-white border-blue-200 text-blue-700">Xem chi tiết lần quét này</Button>
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-xl border border-indigo-100 bg-indigo-50/50 flex flex-col">
              <span className="text-xs font-semibold text-indigo-600 uppercase">Đã kiểm tra</span>
              <div className="text-2xl font-bold text-indigo-700 mt-1">{cronSummary.totalChecked}</div>
            </div>
            <div className="p-3 rounded-xl border border-emerald-100 bg-emerald-50/50 flex flex-col">
              <span className="text-xs font-semibold text-emerald-600 uppercase">Đã tạo yêu cầu</span>
              <div className="text-2xl font-bold text-emerald-700 mt-1">{cronSummary.createdCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-amber-100 bg-amber-50/50 flex flex-col">
              <span className="text-xs font-semibold text-amber-600 uppercase">Cần chú ý / Thấp</span>
              <div className="text-2xl font-bold text-amber-700 mt-1">{cronSummary.warningCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-orange-100 bg-orange-50/50 flex flex-col">
              <span className="text-xs font-semibold text-orange-600 uppercase">Thiếu NCC</span>
              <div className="text-2xl font-bold text-orange-700 mt-1">{cronSummary.noSupplierCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-purple-100 bg-purple-50/50 flex flex-col">
              <span className="text-xs font-semibold text-purple-600 uppercase">Đã có PR</span>
              <div className="text-2xl font-bold text-purple-700 mt-1">{cronSummary.duplicateCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-rose-100 bg-rose-50/50 flex flex-col">
              <span className="text-xs font-semibold text-rose-600 uppercase">Lỗi kỹ thuật</span>
              <div className="text-2xl font-bold text-rose-700 mt-1">{cronSummary.errorCount}</div>
            </div>
          </div>
        </div>
      )}

      {/* Daily Summary */}
      <div className="min-w-0 space-y-5 rounded-2xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 shadow-sm sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-[var(--admin-ink)]">Tóm tắt quét tồn kho hôm nay</h2>
          </div>
          <select className="text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-700 px-3 py-1.5 outline-none min-w-[120px]">
            <option value="today">Hôm nay</option>
          </select>
        </div>

        {isSummaryLoading ? (
          <div className="py-8 text-center text-slate-400 text-sm">
            <Loading message="Đang tải dữ liệu tóm tắt..." />
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-3 min-[375px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Số lần quét hôm nay</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[var(--admin-primary)]">{scanSummary.scanCount}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Đã tạo yêu cầu</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[light-dark(#246345,#a7dfba)]">{scanSummary.createdCount}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Đã có yêu cầu</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[light-dark(#80521b,#f1cf96)]">{scanSummary.duplicateCount}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Thiếu nhà cung cấp</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[light-dark(#9a4c1f,#ffbd8a)]">{scanSummary.noSupplierCount}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Lỗi Agent</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[light-dark(#a12536,#ffb4be)]">{scanSummary.failedCount}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Log phát sinh</span>
              <div className="text-2xl font-bold leading-tight tabular-nums text-[var(--admin-ink)]">{scanSummary.totalLogs}</div>
            </div>
            <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 min-[375px]:col-span-2 sm:col-span-1 lg:col-span-2">
              <span className="text-xs font-semibold leading-snug text-[var(--admin-muted)]">Lần quét gần nhất</span>
              <div className="flex min-w-0 flex-1 items-center break-words text-lg font-bold leading-tight text-[var(--admin-ink)] sm:text-xl">
                {scanSummary.lastScanTime}
              </div>
            </div>
          </div>
        )}
      </div>

      {(scanSessionIdParam || productIdParam || sourceIdParam) && (
        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs text-[var(--admin-ink)]">
            <Info size={14} className="shrink-0 text-[var(--admin-accent)]" />
            {productNameParam || productIdParam ? (
              <span className="font-medium break-all">Sản phẩm: {productNameParam || productIdParam}</span>
            ) : null}
            {scanSessionIdParam && (
              <span className="min-w-0 truncate" title={scanSessionIdParam}>
                Phiên quét: <span className="font-mono">{scanSessionIdParam.length > 24 ? `${scanSessionIdParam.slice(0, 12)}…${scanSessionIdParam.slice(-8)}` : scanSessionIdParam}</span>
              </span>
            )}
            {sourceIdParam && !scanSessionIdParam && !productIdParam && <span>Đang lọc theo nguồn xử lý</span>}
            {filterNote && <span className="basis-full text-[var(--admin-muted)]">{filterNote}</span>}
          </div>
          <Button size="sm" variant="outline" className="shrink-0" onClick={clearFilters}>
            Xóa bộ lọc
          </Button>
        </div>
      )}

      <div className="rounded-2xl border border-slate-100 bg-white shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Tìm theo hành động, trạng thái, sản phẩm, nội dung..."
            className="w-full lg:max-w-md rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none transition focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
          />
          <div className="flex gap-2 flex-wrap">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => {
                setDateFilter(e.target.value);
                const newParams = new URLSearchParams(searchParams);
                if (e.target.value) newParams.set("date", e.target.value);
                else newParams.delete("date");
                setSearchParams(newParams);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none text-slate-600 focus:border-amber-700"
            />
            <select
              value={triggerTypeFilter}
              onChange={(e) => {
                setTriggerTypeFilter(e.target.value);
                const newParams = new URLSearchParams(searchParams);
                if (e.target.value) newParams.set("triggerType", e.target.value);
                else newParams.delete("triggerType");
                setSearchParams(newParams);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none text-slate-600 focus:border-amber-700"
            >
              <option value="">Tất cả sự kiện</option>
              <option value="SCHEDULED_CRON_SCAN">Cron Ban Đêm</option>
              <option value="MANUAL_ADMIN_SCAN">Quét Thủ Công</option>
              <option value="ORDER_COMPLETED">Đơn Hàng Mới</option>
              <option value="PURCHASE_RECEIVED">Nhập Hàng</option>
              <option value="INGREDIENT_WASTE">Hao Hụt Nguyên Liệu</option>
              <option value="INGREDIENT_IMPORTED">Nhập Kho Nguyên Liệu</option>
            </select>
          </div>
        </div>
        <div className="px-4 py-3 border-b border-slate-100 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between bg-slate-50/50">
          <div className="flex flex-wrap items-center gap-2">
            {(["", "SUCCESS", "SKIPPED", "FAILED", "RUNNING", "SIMULATION"] as AgentLogFilter[]).map((status) => (
              <button
                key={status || "ALL"}
                onClick={() => handleStatusChange(status)}
                className={`px-3 py-2 rounded-xl border text-xs font-bold transition ${
                  statusFilter === status
                    ? "bg-amber-800 text-white border-amber-800"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {status === "SIMULATION" ? "Mô phỏng" : status ? STATUS_FILTER_LABEL[status] : "Tất cả"}
              </button>
            ))}
            <div className="w-px h-6 bg-slate-200 mx-1"></div>
            <button
              onClick={() => { setShowSessionLogs(!showSessionLogs); setPage(1); }}
              className={`px-3 py-2 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 ${
                showSessionLogs
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                  : "bg-white text-slate-500 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {showSessionLogs ? "Đang xem từng nhật ký" : "Xem từng nhật ký"}
            </button>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          productIdParam ? (
            <EmptyState title="Không tìm thấy nhật ký" description="Không tìm thấy nhật ký Agent của sản phẩm này." />
          ) : (scanSessionIdParam || sourceIdParam) ? (
            <EmptyState title="Không tìm thấy nhật ký" description="Không tìm thấy nhật ký xử lý theo điều kiện lọc hiện tại." />
          ) : (
            <EmptyState title="Nhật ký trống" description="Chưa ghi nhận hoạt động nào từ AI Agent." />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-100 text-left text-xs uppercase text-slate-500">
                  <th className="px-4 py-3 font-bold">Thời gian</th>
                  <th className="px-4 py-3 font-bold">Hành động</th>
                  <th className="px-4 py-3 font-bold">Trạng thái</th>
                  <th className="px-4 py-3 font-bold">Nội dung xử lý</th>
                  <th className="px-4 py-3 font-bold" title="Tên nguyên liệu hoặc sản phẩm; liên kết yêu cầu nhập hàng khi nhật ký có PR">Đối tượng xử lý</th>
                  <th className="px-4 py-3 font-bold text-right">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedLogs.map((group) => {
                  const log = group[0];
                  const meta = STATUS_META[log.status] || STATUS_META.SUCCESS;
                  return (
                    <tr key={log.id} className="transition-colors duration-150 hover:bg-[var(--admin-soft)] motion-reduce:transition-none">
                      <td className="px-4 py-3 whitespace-nowrap text-[var(--admin-muted)]">
                        {group.length === 1 ? (log.createdAt ? formatDate(log.createdAt) : "—") : (
                          <details>
                            <summary className="cursor-pointer font-semibold text-[var(--admin-ink)] hover:text-[var(--admin-accent)]">
                              {log.createdAt ? formatDate(log.createdAt) : "—"} · {group.length} lượt
                            </summary>
                            <div className="mt-2 space-y-1 border-l-2 border-[var(--admin-line)] pl-2">
                              {group.map(entry => (
                                <button type="button" key={entry.id} onClick={() => setSelectedLog(entry)}
                                  className="block rounded px-2 py-1 text-left text-xs text-[var(--admin-muted)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-ink)]">
                                  {entry.createdAt ? formatDate(entry.createdAt) : "Chưa ghi nhận"} · Xem chi tiết
                                </button>
                              ))}
                            </div>
                          </details>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold">
                          {getAgentActionLabel(log)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-xs font-bold ${meta.className}`}>
                          {meta.icon}
                          {getAgentStatusLabel(log)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 max-w-sm">
                        <span className="line-clamp-2">{getAgentLogDisplayDescription(log)}</span>
                      </td>
                      <td className="px-4 py-3 text-[var(--admin-ink)]">
                        <div className="flex flex-col items-start gap-1">
                          {(log.ingredientName || log.productName || log.ingredientId || log.productId) && (
                            <span className="max-w-[220px] break-words text-xs font-medium">
                              {log.ingredientName || log.productName || log.ingredientId || log.productId}
                            </span>
                          )}
                          {log.purchaseRequestId && (
                            <Link to={"/admin/purchase-requests/" + log.purchaseRequestId}
                              className="rounded border border-[var(--admin-line)] px-2 py-1 text-xs font-semibold text-[var(--admin-ink)] hover:bg-[var(--admin-soft)] hover:text-[var(--admin-accent)]">
                              Xem yêu cầu nhập hàng
                            </Link>
                          )}
                          {scanFacts(log) && <span>{scanFacts(log)?.scope === "INGREDIENT" ? "Kho nguyên liệu" : scanFacts(log)?.scope === "PRODUCT" ? "Kho sản phẩm đóng gói" : "Toàn bộ kho"}</span>}
                          {!scanFacts(log) && !log.ingredientName && !log.productName && !log.ingredientId &&
                            !log.productId && !log.purchaseRequestId && (
                              <span className="text-[var(--admin-muted)]">—</span>
                            )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => setSelectedLog(log)}
                          className="rounded-lg p-1.5 text-[var(--admin-muted)] transition-colors hover:bg-[var(--admin-panel)] hover:text-[var(--admin-ink)] focus-visible:text-[var(--admin-ink)] motion-reduce:transition-none"
                          title="Xem chi tiết xử lý"
                        >
                          <Eye size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between bg-slate-50/50">
            <span className="text-xs text-slate-500">
              Trang {pagination.page}/{pagination.totalPages} - {pagination.total} log
            </span>
            <div className="flex items-center gap-2">
              <Button disabled={page <= 1 || isLoading} onClick={() => setPage((prev) => Math.max(1, prev - 1))}>
                Trước
              </Button>
              <Button
                disabled={page >= pagination.totalPages || isLoading}
                onClick={() => setPage((prev) => prev + 1)}
              >
                Sau
              </Button>
            </div>
          </div>
        )}
      </div>

      {detailError && <Modal isOpen={true} onClose={closeLog} title="Chi tiết thông báo" size="lg"><p>{detailError}</p><Button onClick={closeLog}>Đóng lại</Button></Modal>}
      {selectedLog && (
        <Modal
          isOpen={true}
          onClose={closeLog}
          title={selectedLog.action === "SCAN_INVENTORY_SESSION" ? "Nhật ký phiên quét AI Agent" : "Chi tiết xử lý của AI Agent"}
          size="lg"
        >
          <div className="space-y-5 text-sm">
            <div className="space-y-3 text-[var(--admin-ink)]">
              <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--admin-ink)]">
                <Info size={14} className="text-[var(--admin-accent)]" /> Thông tin xử lý
              </h4>
              {!(evidenceLog && selectedEvidence?.logId === evidenceLog.id && selectedEvidence.run) &&
                <p className="font-semibold text-[var(--admin-ink)]">{getAgentLogDisplayDescription(selectedLog)}</p>}
              <div className="grid gap-2 text-xs text-[var(--admin-muted)] sm:grid-cols-2">
                <span>Trạng thái: <b>{getAgentStatusLabel(selectedLog)}</b></span>
                {(selectedLog.ingredientName || selectedLog.productName) && <span>Mặt hàng: <b>{selectedLog.ingredientName || selectedLog.productName}</b></span>}
                <span>Hoạt động: <b>{getAgentActionLabel(selectedLog)}</b></span>
                <span>Nguồn kích hoạt: <b>{agentTriggerLabel(selectedLog.triggerType || String(asRecord(selectedLog.output).triggerType || asRecord(selectedLog.input).triggerType || ''))}</b></span>
                <span>Thời gian: <b>{selectedLog.createdAt ? formatDate(selectedLog.createdAt) : "Chưa ghi nhận"}</b></span>
              </div>
            </div>

            {evidenceLog && <section className="space-y-3 border-t border-[var(--admin-line)] pt-4">
              <h4 className="font-semibold">Kết quả phân tích mặt hàng</h4>
              {selectedEvidence?.logId !== evidenceLog.id ? <p>Đang tải bằng chứng đã lưu…</p> :
                selectedEvidence.runs.length > 0 ? <div className="space-y-3">
                  {selectedEvidence.runs.map(run => evidenceLog.action === "SCAN_INVENTORY_SESSION" ?
                    <details key={run.auditId} className="border-b border-[var(--admin-line)] py-3">
                      <summary className="cursor-pointer font-semibold">{[...run.ingredients, ...(run.products ?? [])].map(item => item.name || item.id).join(", ") || "Phiên phân tích"} · {run.inventoryVerified ? "Đã xác minh" : run.status === "SUCCEEDED" ? "Đã xử lý" : "Chưa xác minh"}</summary>
                      <div className="mt-3"><WorkflowActivitySummary run={run} /></div>
                    </details> : <WorkflowActivitySummary key={run.auditId} run={run} />)}
                </div> :
                <p>{selectedEvidence.error ? "Không tải được bằng chứng hoặc không có quyền truy cập." : "Chưa tìm thấy bằng chứng đã lưu cho đúng nhật ký này."} Không suy diễn dữ liệu từ nhật ký khác.</p>}
            </section>}

            {selectedLog.reason === "AGENT_SERVICE_TIMEOUT" && (
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-[var(--admin-muted)] uppercase tracking-wider block">Hướng xử lý</span>
                <p className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-panel)] p-4 leading-relaxed text-[var(--admin-ink)]">
                  Kiểm tra nhật ký mới nhất của nguyên liệu trước khi quét lại. Yêu cầu đã quá thời gian chờ nhưng phiên phân tích có thể vẫn đang xử lý hoặc đã hoàn tất.
                </p>
              </div>
            )}




            <div className="pt-3 border-t border-slate-100 flex flex-wrap justify-end gap-2">
              {selectedLog.purchaseRequestId && (
                <Link to={`/admin/purchase-requests/${selectedLog.purchaseRequestId}`}>
                  <Button>Xem yêu cầu nhập hàng</Button>
                </Link>
              )}
              <Button onClick={closeLog}>Đóng lại</Button>
            </div>
          </div>
        </Modal>
      )}
        </>
      )}
    </div>
  );
};
