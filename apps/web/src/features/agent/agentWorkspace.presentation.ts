import type { AgentAuditEvent, AgentRunSummary, AuditStatus, RunStatus, ToolStatus } from './agentWorkspace.types';

export const AGENT_PHASES = [
  ['PER', 'Nhận biết dữ liệu'], ['PLN', 'Lập kế hoạch'], ['TOOL', 'Chọn công cụ'],
  ['ACT', 'Thực thi'], ['OBS', 'Quan sát'], ['ANM', 'Phát hiện bất thường'],
  ['REP', 'Điều chỉnh kế hoạch'], ['PUR', 'Đề xuất mua hàng'], ['EXP', 'Giải thích quyết định']
] as const;

export const EMPTY_EVIDENCE = 'Backend chưa công bố dữ liệu xác thực cho mục này.';

const PURCHASING_CONDITIONS: Record<string, string> = {
  EXISTING_PURCHASE_REQUEST: 'Agent phát hiện đã có yêu cầu nhập hàng; chưa nên lập yêu cầu mới.',
  EXISTING_PURCHASE_REQUEST_RECONCILED: 'Đã đối chiếu yêu cầu nhập hàng hiện có với nhu cầu hiện tại.',
  PURCHASE_RECONCILIATION_ADMIN_REVIEW: 'Người quản lý cần kiểm tra chứng từ của yêu cầu cũ và số lượng còn phải nhận trước khi quyết định đặt thêm.',
  PURCHASE_RECONCILIATION_EVIDENCE_MISMATCH: 'Dữ liệu yêu cầu nhập hàng và kết quả đối chiếu chưa khớp; xem Nhật ký AI Agent.',
  SUPPLIER_AVAILABILITY_UNKNOWN_REQUIRES_ADMIN_REVIEW: 'Đã xác định nhà cung cấp phù hợp nhưng chưa có xác nhận về khả năng cung ứng. Người quản lý cần kiểm tra trước khi đặt hàng.',
  SUPPLIER_AVAILABILITY_UNVERIFIED: 'Người quản lý cần hỏi nhà cung cấp có thể giao đủ số lượng cần mua và giao vào ngày nào. Hệ thống chưa có xác nhận này.',
  SUPPLIER_UNAVAILABLE_REPLAN_REQUIRED: 'Nhà cung cấp hiện không đáp ứng; cần kiểm tra nhà cung cấp thay thế.',
  SUPPLIER_EXPIRY_POLICY_UNKNOWN_REQUIRES_ADMIN_REVIEW: 'Chưa đủ thông tin để đánh giá hạn sử dụng khi nhập hàng; người quản lý cần kiểm tra trước khi đặt hàng.',
  SUPPLIER_EXPIRY_POLICY_UNVERIFIED: 'Người quản lý cần xác nhận hạn sử dụng tối thiểu của nguyên liệu lúc nhận, để tránh mua nhiều hơn lượng có thể dùng trước khi hết hạn.',
  REORDER_TARGET_POLICY_MISMATCH: 'Mục tiêu tồn kho từ chính sách mua hàng không khớp với kết quả phân tích; cần chạy lại sau khi kiểm tra cấu hình.',
  INBOUND_NOT_PHYSICAL: 'Đã có hàng đang nhập; cần đối chiếu cam kết còn hiệu lực trước khi đề xuất thêm.',
  PENDING_STOCKTAKE_HUMAN_REVIEW: 'Phiên kiểm kê chưa được duyệt; cần hoàn tất kiểm kê trước khi đề xuất nhập hàng.'
};

export function purchasingConditionText(code: string): string {
  return PURCHASING_CONDITIONS[code] ??
    'Nhật ký chưa ghi rõ điều kiện mua hàng cần xử lý. Xem chi tiết phiên để đối chiếu.';
}

export function runStatusLabel(status: RunStatus | string | null): string {
  switch (status) {
    case 'RUNNING': return 'Đang xử lý';
    case 'WAITING_APPROVAL': return 'HOLD · Cần xem xét';
    case 'AWAITING_APPROVAL': return 'Chờ phê duyệt';
    case 'HELD_POLICY': return 'Tạm giữ theo chính sách';
    case 'GRAPH_READONLY_HELD':
    case 'GRAPH_PURCHASING_HELD': return 'Tạm dừng, cần xem xét';
    case 'GRAPH_READONLY_VERIFIED': return 'Đã hoàn tất kiểm tra dữ liệu';
    case 'SUCCESS': return 'Đã ghi nhận kết quả';
    case 'DEGRADED_LLM': return 'Phân tích giới hạn';
    case 'UNKNOWN': return 'Chưa có trạng thái xử lý';
    case 'SUCCEEDED': return 'Hoàn tất';
    case 'FAILED': return 'Thất bại';
    case 'TIMEOUT': return 'Quá thời gian';
    case 'CANCELLED': return 'Đã hủy';
    default: return 'Không có dữ liệu';
  }
}

export function toolStatusLabel(status: ToolStatus | string): string {
  switch (status) {
    case 'PENDING': return 'Chưa thực thi';
    case 'RUNNING': return 'Đang chạy';
    case 'SUCCEEDED': return 'Thành công';
    case 'FAILED': return 'Thất bại';
    case 'BLOCKED_BY_PERMISSION': return 'HOLD · Không đủ quyền';
    case 'SKIPPED': return 'Bỏ qua';
    default: return 'Không có dữ liệu';
  }
}

export function statusTone(status: string | null): 'good' | 'bad' | 'warn' | 'neutral' {
  if (status === 'SUCCEEDED' || status === 'SUCCESS') return 'good';
  if (['FAILED', 'TIMEOUT', 'CANCELLED'].includes(status || '')) return 'bad';
  if (['RUNNING', 'WAITING_APPROVAL', 'AWAITING_APPROVAL', 'HELD_POLICY', 'DEGRADED_LLM',
    'BLOCKED_BY_PERMISSION', 'PENDING', 'SKIPPED'].includes(status || '')) return 'warn';
  return 'neutral';
}

export function phaseEvidence(summary: AgentRunSummary | null, phase: string): string {
  if (!summary) return 'Chưa có run được xác minh';
  if (phase === 'ACT' && summary.selectedTools.length) {
    return 'Đã ghi nhận ' + summary.selectedTools.length + ' lời gọi công cụ; xem trạng thái từng lời gọi';
  }
  if (phase === 'TOOL' && summary.selectedTools.length) {
    return 'Có ' + summary.selectedTools.length + ' tên công cụ trong bản ghi; lý do chọn chưa được lưu';
  }
  return 'Chưa có bằng chứng theo pha từ API';
}

export function safeAuditStatus(value: unknown): AuditStatus {
  return value === 'SUCCESS' || value === 'SKIPPED' || value === 'FAILED' || value === 'RUNNING'
    ? value : 'UNAVAILABLE';
}

const safeCode = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Za-z0-9_:-]{1,100}$/.test(value) ? value : null;

const safeBusinessText = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max &&
  !Array.from(value).some(char => char.charCodeAt(0) <= 31) &&
  !/bearer\s+|authorization|password|secret|api[_ -]?key|access[_ -]?token|internal[_ -]?token|stack\s*trace|[A-Za-z0-9_-]{36,}/i.test(value)
    ? value.trim() : null;
const safeCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Explicitly whitelist public fields. Never carry logs' raw input/output/reasoning into UI. */
export function toSafeAuditEvent(value: unknown): AgentAuditEvent | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(row.id)) return null;
  // The Agent API already returns a redacted public projection. Read only
  // the bounded business counters from that projection, not arbitrary payloads.
  const output = row.output && typeof row.output === 'object' && !Array.isArray(row.output)
    ? row.output as Record<string, unknown> : {};
  const total = safeCount(output.total), verified = safeCount(output.verified), failed = safeCount(output.failed);
  const scope: 'INGREDIENT' | 'PRODUCT' | 'ALL' | null =
    output.scope === 'INGREDIENT' || output.scope === 'PRODUCT' || output.scope === 'ALL' ? output.scope : null;
  const scanSummary = row.action === 'SCAN_INVENTORY_SESSION' && total !== null && verified !== null &&
    failed !== null && verified + failed === total
    ? { scope, total, verified, failed, created: safeCount(output.createdPurchaseRequestCount), blocked: safeCount(output.purchaseBlocked) }
    : null;
  return {
    id: row.id,
    action: safeCode(row.action) || 'UNKNOWN',
    status: safeAuditStatus(row.status),
    result: safeCode(row.result),
    reason: safeCode(row.reason),
    createdAt: typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt)) ? row.createdAt : null,
    purchaseRequestId: safeCode(row.purchaseRequestId),
    itemName: safeBusinessText(row.ingredientName, 100) ?? safeBusinessText(row.productName, 100),
    itemType: row.itemType === 'INGREDIENT' || row.itemType === 'PRODUCT' ? row.itemType : null,
    scanSessionId: typeof row.scanSessionId === 'string' &&
      /^(?:scan_[0-9]{1,16}_[a-z0-9]{1,16}(?:_[0-9]{1,8}(?:_retry1|_a[1-9][0-9]{0,5}(?:_[a-f0-9]{8})?)?)?|event_[a-f0-9]{48})$/.test(row.scanSessionId)
      ? row.scanSessionId : null,
    message: safeBusinessText(row.message, 240),
    scanSummary
  };
}

// Natural-language descriptions of public, allowlisted audit codes only.
// These explain what was recorded; they are not claims about unpublished Agent reasoning.
const AUDIT_ACTION_TEXT: Record<string, string> = {
  AGENT_LANGGRAPH_READONLY: 'Phân tích tồn kho và nhu cầu nhập',
  AGENT_LANGGRAPH_PRODUCT_READONLY: 'Phân tích kho sản phẩm đóng gói',
  AGENT_LANGGRAPH_PRODUCT_READONLY_HELD: 'Phân tích sản phẩm cần xem xét',
  AGENT_PENDING_PR_CREATED: 'Lập yêu cầu nhập hàng',
  AGENT_PENDING_PR_HELD: 'Chưa lập được yêu cầu nhập',
  AGENT_SERVICE_UNAVAILABLE: 'Kiểm tra kết nối với dịch vụ AI Agent',
  AGENT_LANGGRAPH_READONLY_HELD: 'Kiểm tra điều kiện cho phép Agent chạy ở chế độ chỉ đọc',
  AI_LN_VERIFIED_READ_GATE: 'Kiểm tra dữ liệu được phép đọc và nguồn xác minh',
  AGENT_SECURITY_DENIAL: 'Kiểm tra quyền thực hiện tác vụ Agent',
  SCAN_INVENTORY_SESSION: 'Tổng hợp phiên kiểm tra tồn kho',
  SCAN_INVENTORY: 'Kiểm tra tình trạng tồn kho',
  SCAN_INVENTORY_DISABLED: 'Kiểm tra cấu hình bật hoặc tắt AI Agent',
  SCAN_INVENTORY_SKIP: 'Kiểm tra điều kiện xử lý sản phẩm',
  SCAN_INVENTORY_STOCK_OK: 'Đối chiếu tồn kho với ngưỡng cảnh báo',
  SCAN_INVENTORY_WARNING: 'Phát hiện tình trạng tồn kho cần chú ý',
  SCAN_INVENTORY_SKIP_DUPLICATE: 'Kiểm tra yêu cầu nhập hàng đã tồn tại',
  SCAN_INVENTORY_NO_SUPPLIER: 'Kiểm tra nhà cung cấp cho hàng cần nhập',
  SCAN_INVENTORY_INACTIVE_SUPPLIER: 'Kiểm tra trạng thái nhà cung cấp',
  SCAN_INVENTORY_PROPOSE_PURCHASE: 'Lập đề xuất nhập hàng để người quản lý xem xét',
  SCAN_INVENTORY_FAILED: 'Kiểm tra tồn kho bằng Agent',
  SCAN_INGREDIENT_STOCK_OK: 'Đối chiếu tồn kho nguyên liệu với ngưỡng cảnh báo',
  SCAN_INGREDIENT_INBOUND_REVIEW: 'Kiểm tra nguyên liệu đang có hàng trên đường nhập',
  SCAN_INGREDIENT_SKIP_DUPLICATE: 'Kiểm tra yêu cầu nhập nguyên liệu đã tồn tại',
  SCAN_INGREDIENT_NO_SUPPLIER: 'Kiểm tra nhà cung cấp nguyên liệu',
  SCAN_INGREDIENT_INACTIVE_SUPPLIER: 'Kiểm tra trạng thái nhà cung cấp nguyên liệu',
  SCAN_INGREDIENT_REVALIDATION_HOLD: 'Kiểm tra lại điều kiện trước khi đề xuất nhập nguyên liệu',
  SCAN_INGREDIENT_PROPOSE_PURCHASE: 'Lập đề xuất nhập nguyên liệu để người quản lý xem xét',
  SCAN_INGREDIENT_FAILED: 'Kiểm tra tồn kho nguyên liệu bằng Agent',
  SCAN_INVENTORY_CREATE_PURCHASE_REQUEST: 'Tạo yêu cầu nhập hàng',
  SCAN_INGREDIENT_CREATE_PURCHASE_REQUEST: 'Tạo yêu cầu nhập nguyên liệu',
  RECOMMEND_REORDER: 'Đề xuất bổ sung hàng tồn kho',
  RECOMMEND_REORDER_INGREDIENT: 'Đề xuất bổ sung nguyên liệu',
  RECOMMEND_REORDER_SKIP: 'Kiểm tra điều kiện đưa ra đề xuất nhập hàng',
  RECOMMEND_REORDER_SKIP_THRESHOLD: 'Kiểm tra ngưỡng cần nhập bổ sung',
  RECOMMEND_REORDER_NO_SUPPLIER: 'Kiểm tra nhà cung cấp trước khi đề xuất nhập',
  RECOMMEND_REORDER_INACTIVE_SUPPLIER: 'Kiểm tra nhà cung cấp đang hoạt động',
  SEND_SUPPLIER_EMAIL: 'Xử lý việc gửi email tới nhà cung cấp',
};

const AUDIT_REASON_TEXT: Record<string, string> = {
  INVENTORY_OBSERVATION_VERIFIED: 'Đã kiểm tra tồn khả dụng, lô hàng và ngưỡng tối thiểu.',
  INVENTORY_READ_ONLY_SCOPE: 'Phiên kiểm tra này chỉ đọc tồn kho, không tạo yêu cầu nhập.',
  PURCHASE_PLAN_VERIFIED: 'Đã kiểm tra kế hoạch nhập; xem yêu cầu nhập để biết kết quả tạo chứng từ.',
  DRAFT_SUPPLIER_MISSING: 'Chưa có nhà cung cấp đang hoạt động cho mặt hàng. Bổ sung liên kết tại trang Nhà cung cấp.',
  DRAFT_SUPPLIER_TERMS_INVALID: 'Giá, MOQ hoặc quy cách nhập của nhà cung cấp chưa hợp lệ. Kiểm tra liên kết cung cấp.',
  DRAFT_SOURCE_CHANGED: 'Tồn kho hoặc điều kiện cung cấp đã thay đổi. Cần kiểm tra lại trước khi lập yêu cầu.',
  NO_SHORTAGE: 'Tồn khả dụng không thấp hơn ngưỡng tối thiểu.',
  ACTIVE_REQUEST_EXISTS: 'Đã có yêu cầu nhập hàng đang xử lý, không tạo thêm yêu cầu trùng.',
  AI_LN_DUPLICATE_VERIFIED_SHORTAGE: 'Đã có yêu cầu hoặc đơn mua đang xử lý, không tạo trùng.',
  AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED: 'Cần đối chiếu tồn kho, kiểm kê hoặc hàng đang về trước khi lập yêu cầu.',
  AUTO_PENDING_PR_DISABLED: 'Chưa bật quyền lập yêu cầu nhập chờ duyệt cho AI Agent.',
  DRAFT_VERIFICATION_UNCONFIRMED: 'Chưa xác nhận được kết quả tạo yêu cầu. Kiểm tra chứng từ và nhật ký trước khi thử lại.',
  PURCHASE_PLAN_UNVERIFIED: 'Chưa hoàn tất kiểm tra số lượng cần mua, nhà cung cấp và điều kiện đặt hàng. Xem chi tiết phiên để biết bước dừng.',
  DRAFT_ACTION_UNVERIFIED: 'Chưa xác nhận hệ thống đã thực hiện thao tác lập yêu cầu nhập. Kiểm tra danh sách yêu cầu trước khi thử lại.',
  GRAPH_EVIDENCE_UNVERIFIED: 'Chưa đủ bằng chứng phân tích để lập yêu cầu nhập.',
  GRAPH_ANALYSIS_INCOMPLETE: 'Chưa hoàn tất kiểm tra tồn kho và kế hoạch nhập.',
  GRAPH_CHECKPOINT_INVALID: 'Không đối chiếu được bản lưu tiến trình của lần kiểm tra. Agent dừng để tránh lập yêu cầu sai.',
  D4_CONTEXT_UNVERIFIED: 'Chưa đủ dữ liệu để hoàn tất kế hoạch mua hàng. Xem chi tiết để biết thông tin còn thiếu.',
    INVENTORY_OBSERVATION_UNVERIFIED: 'Chưa kiểm tra được tồn khả dụng, lô hàng và ngưỡng tối thiểu. Chưa thể tính lượng cần bổ sung.',
    INVALID_BASE_UNIT: 'Đơn vị chuẩn chưa được hỗ trợ. Cần xác minh quy đổi về g, ml hoặc cái.',
    ANOMALOUS_INVENTORY: 'Dữ liệu tồn kho hoặc lô hàng chưa nhất quán. Cần đối chiếu trước khi lập yêu cầu.',
  PURCHASE_SCAN_COMPLETED: 'Đã hoàn tất kiểm tra kho và xử lý việc lập yêu cầu nhập.',
  PURCHASE_SCAN_PARTIAL: 'Một số mặt hàng chưa kiểm tra hoặc chưa lập được yêu cầu nhập. Xem kết quả từng mặt hàng.',
  AGENT_SERVICE_TIMEOUT: 'AI Agent chưa phản hồi trong thời gian cho phép. Chưa xác nhận được kết quả kiểm tra. Hãy xem nhật ký phiên trước khi quét lại.',
  AGENT_SERVICE_UNAVAILABLE: 'Hiện chưa kết nối được với AI Agent. Chưa xác nhận được kết quả xử lý.',
  PROVIDER_UNAVAILABLE: 'Dịch vụ mô hình AI tạm thời không khả dụng. Chưa thể xác nhận việc lựa chọn và sử dụng công cụ.',
  PROVIDER_TIMEOUT: 'Mô hình AI phản hồi quá chậm. Chưa thể hoàn tất phân tích.',
  PROVIDER_REQUEST_FAILED: 'Yêu cầu gửi đến mô hình AI chưa thành công. Cần kiểm tra kết nối dịch vụ.',
  LLM_UNAVAILABLE_OR_INVALID: 'Chưa nhận được kết quả hợp lệ từ mô hình AI. Agent tạm dừng phân tích.',
  INVALID_INVENTORY_SCOPE: 'Phạm vi nguyên liệu cần phân tích chưa hợp lệ. Hãy chọn lại nguyên liệu.',
  APPROVAL_REQUIRED: 'Kết quả cần người quản lý xem xét; chưa được phép tự tạo yêu cầu mua hàng.',
  STALE_CONTEXT: 'Dữ liệu nguồn đã thay đổi hoặc không còn đủ căn cứ. Cần đánh giá lại.',
  TOOL_DENIED: 'Công cụ chưa đáp ứng điều kiện thực thi hoặc quyền truy cập. Agent đã dừng an toàn.',
  TRUSTED_PROVENANCE_MISSING_OR_STALE: 'Chưa có đủ dữ liệu nguồn đáng tin cậy để xác định nhu cầu nhập hàng.',
  AI_DISABLED: 'Chức năng AI Agent đang bị tắt trong cấu hình nên bước xử lý không được chạy.',
  STOCK_OK: 'Tồn kho được ghi nhận ở mức không cần cảnh báo theo ngưỡng hiện có.',
  ABOVE_THRESHOLD: 'Tồn kho hiện cao hơn ngưỡng bổ sung; không cần tạo đề xuất mới.',
  THRESHOLD_REACHED: 'Tồn kho đạt ngưỡng cần xem xét bổ sung.',
  RECEIVED_BUT_LOW_STOCK: 'Đã có thông tin nhập hàng, nhưng mức tồn vẫn thấp theo kiểm tra.',
  PENDING_INBOUND_SUPPLY: 'Đã có nguồn hàng đang chờ nhập; cần đối chiếu trước khi đề xuất bổ sung.',
  PRODUCT_PENDING_DELETE: 'Sản phẩm đang chờ xóa nên không được tiếp tục xử lý theo luồng này.',
  ACTIVE_PR_EXISTS: 'Đã có yêu cầu nhập hàng đang xử lý nên không tạo thêm yêu cầu trùng.',
  EXISTING_PURCHASE_REQUEST: 'Đã có yêu cầu nhập hàng đang xử lý. Cần đối chiếu số lượng còn phải nhận trước khi đề xuất nhập thêm.',
  PURCHASE_RECONCILIATION_ADMIN_REVIEW: 'Cần người quản lý kiểm tra chứng từ và số lượng chưa nhận của yêu cầu nhập hàng hiện có.',
  SKIPPED_DUPLICATE: 'Bước tạo yêu cầu mới được bỏ qua để tránh trùng yêu cầu đang có.',
  EXISTING_PR_SUPPLIER_INACTIVE: 'Đã có yêu cầu nhập hàng nhưng nhà cung cấp gắn với yêu cầu không còn hoạt động.',
  ACTIVE_PR_SUPPLIER_INACTIVE: 'Yêu cầu nhập hàng đang mở có nhà cung cấp không còn hoạt động.',
  NO_SUPPLIER: 'Chưa tìm được nhà cung cấp đáp ứng điều kiện nhập của mặt hàng. Kiểm tra liên kết, trạng thái, giá và quy cách cung cấp.',
  NO_SUPPLIERS_MAPPED: 'Nguyên liệu hoặc sản phẩm chưa được liên kết với nhà cung cấp.',
  SUPPLIERS_INACTIVE: 'Các nhà cung cấp phù hợp hiện không ở trạng thái hoạt động.',
  PROPOSED: 'Hệ thống đã lập đề xuất để xem xét; chưa có căn cứ xác nhận đã đặt hàng.',
  RECOMMENDED: 'Đã ghi nhận đề xuất bổ sung; chưa đồng nghĩa yêu cầu được phê duyệt.',
  CREATED_PURCHASE_REQUEST: 'Đã ghi nhận việc tạo yêu cầu nhập hàng; vẫn cần kiểm tra trạng thái phê duyệt.',
  CONVERTED_TO_PR: 'Đề xuất đã được chuyển thành yêu cầu nhập hàng.',
  SERVER_ERROR: 'Tác vụ không hoàn tất do lỗi hệ thống được ghi nhận.',
  DATABASE_ERROR: 'Tác vụ không hoàn tất do lỗi truy cập dữ liệu được ghi nhận.',
  INVALID_DATA: 'Dữ liệu đầu vào không hợp lệ để tiếp tục tác vụ.',
  SMTP_ERROR: 'Gửi email cho nhà cung cấp gặp lỗi.',
  UNVERIFIED_SOURCE: 'Chưa đối chiếu được dữ liệu nguồn dùng để ra quyết định nhập hàng. Xem nhật ký để biết nguồn dữ liệu gặp vấn đề.',
  PERSISTED_EVIDENCE_UNAVAILABLE: 'Chưa có bằng chứng đã lưu đủ để xác nhận bước tiếp theo.',
  FIXED_READ_IDENTITY_NO_VERIFIED_PLN: 'Chưa có kế hoạch truy vấn phù hợp với phạm vi kiểm tra kho được cấp quyền.',
  EXPIRED: 'Đã ghi nhận lô hàng hết hạn sử dụng.',
  CRITICAL_EXPIRY: 'Đã ghi nhận lô hàng sắp hết hạn ở mức cần ưu tiên xử lý.',
  NEAR_EXPIRY: 'Đã ghi nhận lô hàng cận hạn sử dụng.',
  DENIED: 'Tác vụ bị từ chối theo kiểm tra quyền hoặc chính sách.',
  SKIPPED: 'Bước này được bỏ qua; bản ghi không nêu lý do nghiệp vụ cụ thể.',
  FAILED: 'Bước xử lý thất bại; bản ghi không cung cấp nguyên nhân cụ thể.',
  SUCCESS: 'Hệ thống ghi nhận bước này hoàn tất; không đồng nghĩa mọi nghiệp vụ liên quan đã hoàn thành.',
  WARNING: 'Hệ thống đã ghi nhận cảnh báo; cần xem tình trạng nghiệp vụ liên quan.',
  RUNNING: 'Tác vụ đang được ghi nhận là xử lý; chưa có kết quả cuối cùng.',
};

const AUDIT_RESULT_TEXT: Record<string, string> = {
  CREATED_PURCHASE_REQUEST: 'Đã tạo yêu cầu nhập',
  SKIPPED_DUPLICATE: 'Không tạo trùng yêu cầu',
  NO_SUPPLIER: 'Thiếu nhà cung cấp hợp lệ',
  RECOMMENDED: 'Đã đề xuất, chưa phê duyệt',
  CONVERTED_TO_PR: 'Đã chuyển thành yêu cầu nhập',
  PROPOSED: 'Đã lập đề xuất',
  STOCK_OK: 'Mức tồn được ghi nhận an toàn',
  WARNING: 'Có cảnh báo',
  VALIDATED: 'Đã kiểm tra hợp lệ',
  DENIED: 'Từ chối theo chính sách',
  SKIPPED_DISABLED: 'Bỏ qua vì Agent đang tắt',
  SKIPPED: 'Đã bỏ qua bước xử lý',
  FAILED: 'Bước xử lý thất bại',
  SUCCESS: 'Đã ghi nhận bước xử lý hoàn tất',
};

export function auditActionText(event: AgentAuditEvent): string {
  return AUDIT_ACTION_TEXT[event.action] ||
    (event.action.startsWith('AGENT_LANGGRAPH_') ? 'Phân tích bằng AI Agent' : 'Hoạt động khác của Agent');
}

export function auditReasonText(event: AgentAuditEvent): string {
  if (event.scanSummary) {
    const s = event.scanSummary;
    return `Đã kiểm tra ${s.verified}/${s.total} mặt hàng.` +
      (s.created !== null ? ` Đã tạo ${s.created} yêu cầu nhập.` : '') +
      (s.blocked ? ` ${s.blocked} mặt hàng chưa hoàn tất lập yêu cầu.` : '') +
      (s.failed ? ` ${s.failed} mặt hàng chưa kiểm tra được.` : '');
  }
  if (event.action === 'AGENT_PENDING_PR_CREATED' && event.status === 'SUCCESS' && event.purchaseRequestId)
    return 'Đã tạo yêu cầu nhập hàng. Người quản lý cần kiểm tra trạng thái và phê duyệt nếu phù hợp.';
  const known = knownAgentReasonText(event.reason);
  if (known && !['SUCCESS', 'SKIPPED', 'FAILED'].includes(event.reason || '')) return known;
  if (event.message && event.message !== 'Nhật ký Agent đã được ghi nhận.') return event.message;
  if (known) return known;
  if (!event.reason && event.result && AUDIT_REASON_TEXT[event.result]) return AUDIT_REASON_TEXT[event.result];
  if (event.action === 'AGENT_SERVICE_UNAVAILABLE') {
    return 'Bản ghi cho biết đã xảy ra lỗi kết nối dịch vụ Agent; nguyên nhân chi tiết chưa được xác minh.';
  }
  return 'Chưa có kết quả nghiệp vụ cụ thể trong bản ghi này. Xem chi tiết phiên.';
}

export function knownAgentReasonText(code?: string | null): string | null {
  return code && Object.prototype.hasOwnProperty.call(AUDIT_REASON_TEXT, code)
    ? AUDIT_REASON_TEXT[code]! : null;
}

export function agentTriggerLabel(trigger?: string | null): string {
  switch (trigger) {
    case 'MANUAL': case 'MANUAL_SCAN': case 'MANUAL_ADMIN_SCAN': return 'Người quản lý chủ động kiểm tra';
    case 'SCHEDULED_CRON_SCAN': return 'Kiểm tra tự động theo lịch';
    case 'ORDER_COMPLETED': return 'Sau khi hoàn tất đơn hàng';
    case 'PURCHASE_RECEIVED': return 'Sau khi nhận hàng';
    case 'INGREDIENT_WASTE': return 'Sau khi ghi nhận hao hụt';
    case 'INGREDIENT_IMPORTED': case 'INVENTORY_IMPORTED': return 'Sau khi nhập kho';
    case 'INVENTORY_ADJUSTED': return 'Sau khi điều chỉnh tồn kho';
    case 'GET_AGENT_LOGS': return 'Khi tải nhật ký';
    case 'SIMULATE_SALE': case 'SIMULATION_CHANGED': return 'Sau biến động kho do mô phỏng bán hàng';
    default: return 'Chưa xác định nguồn kích hoạt';
  }
}

/** A contradictory result must not be presented as verified business success. */
export function auditStatusConflict(event: AgentAuditEvent): boolean {
  const result = event.result;
  if (!result) return false;
  if (event.status === 'SUCCESS') {
    return result === 'FAILED' || result === 'SKIPPED' ||
      result === 'DENIED' || result.startsWith('SKIPPED_');
  }
  if (event.status === 'SKIPPED') {
    return result === 'SUCCESS' || result === 'CREATED_PURCHASE_REQUEST' || result === 'RECOMMENDED';
  }
  if (event.status === 'FAILED') {
    return result === 'SUCCESS' || result === 'CREATED_PURCHASE_REQUEST';
  }
  return false;
}

export function auditStatusForDisplay(event: AgentAuditEvent): AuditStatus {
  return auditStatusConflict(event) ? 'UNAVAILABLE' : event.status;
}
export function auditResultText(event: AgentAuditEvent): string | null {
  if (!event.result) return null;
  if ((event.status === 'SUCCESS' && event.result === 'SUCCESS') ||
      (event.status === 'SKIPPED' && event.result === 'SKIPPED') ||
      (event.status === 'FAILED' && event.result === 'FAILED') ||
      (event.status === 'RUNNING' && event.result === 'RUNNING')) return null;
  return AUDIT_RESULT_TEXT[event.result] || 'Kết quả chưa có diễn giải nghiệp vụ được xác minh';
}
export function canReadRunSummary(isAdmin: boolean): boolean { return isAdmin; }

/** HTTP 200 is not a business success. Only Backend's explicit status is evidence. */
export function validateSummary(value: unknown): AgentRunSummary {
  if (!value || typeof value !== 'object') throw new Error('Phản hồi Agent không đúng cấu trúc.');
  const row = value as Record<string, unknown>;
  if (row.source !== 'AGENT_EXECUTION' || typeof row.runId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,120}$/.test(row.runId) ||
    !['RUNNING', 'WAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED'].includes(String(row.status)) ||
    !Array.isArray(row.selectedTools) || !Array.isArray(row.permittedActions) ||
    row.permittedActions.length !== 0 || !row.approval || typeof row.approval !== 'object') {
    throw new Error('Bản tóm tắt run thiếu trường bắt buộc hoặc chưa được xác minh.');
  }
  const approval = row.approval as Record<string, unknown>;
  if (approval.canApproveFromThisEndpoint !== false || !['PENDING_HUMAN', 'NOT_RECORDED'].includes(String(approval.state))) {
    throw new Error('Dữ liệu phê duyệt không hợp lệ; đã giữ an toàn.');
  }
  // Server already restricts toolNames. Client also never renders arbitrary labels.
  const names = new Set(['getIngredientAvailability','getIngredientBatches','getRecipeRequirements',
    'getSalesHistory','findIngredientSuppliers','calculateReorderQuantity','estimatePurchaseCost',
    'getOpenPurchaseRequests','reconcilePurchaseDemand']);
  const selectedTools = row.selectedTools.slice(0, 100).filter((v: unknown) => {
    if (!v || typeof v !== 'object') return false;
    const t = v as Record<string, unknown>;
    return names.has(String(t.name)) && typeof t.stepNo === 'number' &&
      Number.isInteger(t.stepNo) && t.stepNo >= 0 &&
      ['PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED_BY_PERMISSION', 'SKIPPED'].includes(String(t.status));
  }).map((v: { stepNo: number; name: string; status: ToolStatus }) => ({
    stepNo: v.stepNo, name: v.name, status: v.status, selectionReason: null as null
  }));
  return {
    runId: row.runId, source: 'AGENT_EXECUTION', status: row.status as RunStatus,
    startedAt: typeof row.startedAt === 'string' ? row.startedAt : '',
    completedAt: typeof row.completedAt === 'string' ? row.completedAt : null,
    taskIdentity: { type: 'AGENT_EXECUTION', id: row.runId },
    ingredientIdentity: null, perceptionSummary: null, planningSteps: [],
    selectedTools, selectionReasonsStatus: 'NOT_PERSISTED',
    dataQualityStatus: 'NOT_RECORDED',
    warnings: Array.isArray(row.warnings) ? row.warnings.filter(v => v === 'FALLBACK_USED' || v === 'AWAITING_HUMAN_REVIEW') : [],
    approval: { state: approval.state as AgentRunSummary['approval']['state'], canApproveFromThisEndpoint: false },
    blocked: row.status === 'WAITING_APPROVAL' || row.blocked === true,
    errorCode: safeCode(row.errorCode),
    messageVi: typeof row.messageVi === 'string' && row.messageVi.length <= 300 ? row.messageVi : runStatusLabel(String(row.status)),
    permittedActions: []
  };
}
