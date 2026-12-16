import type { AgentLog } from '../../types/agentLog.types';
import type {
  BusinessRunStatus,
  BusinessRunStatusCode,
  ToolBusinessSummary,
  WorkflowRunEvidence,
} from './agentWorkspace.types';

export type SemanticTone = 'good' | 'warn' | 'bad' | 'neutral';

/** 4 semantic text color groups for Dark Espresso flat UI (no box/pill fills). */
export const SEMANTIC_TEXT_CLASS: Record<SemanticTone, string> = {
  good: 'text-[light-dark(#246345,#9cdbb2)]',
  warn: 'text-[light-dark(#9a4c1f,#f1c387)]',
  bad: 'text-[light-dark(#a12536,#f39ca8)]',
  neutral: 'text-[var(--admin-muted)]',
};

export const SEMANTIC_BORDER_CLASS: Record<SemanticTone, string> = {
  good: 'border-l-[light-dark(#246345,#9cdbb2)]',
  warn: 'border-l-[light-dark(#9a4c1f,#f1c387)]',
  bad: 'border-l-[light-dark(#a12536,#f39ca8)]',
  neutral: 'border-l-[var(--admin-line)]',
};

const TOOL_LABELS_VI: Record<string, string> = {
  getIngredientAvailability: 'Kiểm tra lượng tồn kho',
  getIngredientBatches: 'Kiểm tra các lô nguyên liệu',
  findIngredientSuppliers: 'Tìm nhà cung cấp đủ điều kiện',
  calculateReorderQuantity: 'Tính nhu cầu nhập bổ sung',
  getStocktakeStatus: 'Kiểm tra tình trạng kiểm kê',
  getInboundPurchaseOrder: 'Kiểm tra hàng đang về',
  getRecipeRequirements: 'Kiểm tra định lượng pha chế',
  getSalesHistory: 'Kiểm tra lịch sử bán hàng',
  estimatePurchaseCost: 'Ước tính chi phí nhập hàng',
  getOpenPurchaseRequests: 'Kiểm tra yêu cầu nhập đang mở',
  reconcilePurchaseDemand: 'Đối chiếu nhu cầu nhập hàng',
  getProductInventoryEvidence: 'Kiểm tra tồn kho và lô sản phẩm đóng gói',
  getPurchaseDraftPlan: 'Đối chiếu nhu cầu nhập và nhà cung cấp',
};

export function toolLabelVi(toolName: string): string {
  return TOOL_LABELS_VI[toolName] ?? 'Kiểm tra dữ liệu nghiệp vụ';
}

export function businessStatusTone(code: BusinessRunStatusCode): SemanticTone {
  switch (code) {
    case 'NO_PURCHASE_NEEDED':
    case 'PROPOSAL_CREATED':
    case 'READONLY_COMPLETED':
      return 'good';
    case 'MISSING_SUPPLIER':
    case 'MISSING_FORECAST_DATA':
    case 'EXISTING_PR_SUFFICIENT':
    case 'EXISTING_PR_RECONCILE':
    case 'AWAITING_ADMIN_REVIEW':
      return 'warn';
    case 'LLM_INTERRUPTED':
    case 'TECHNICAL_FAILURE':
      return 'bad';
    default:
      return 'neutral';
  }
}

export function resolveLogBusinessStatus(
  log: AgentLog,
  run: WorkflowRunEvidence | null
): { status: BusinessRunStatus; tone: SemanticTone } {
  if (run?.businessStatus) {
    return {
      status: run.businessStatus,
      tone: businessStatusTone(run.businessStatus.code),
    };
  }
  const reason = run?.completion?.reasonCode ?? log.reason ?? '';
  if (
    ['AGENT_SERVICE_TIMEOUT', 'PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'PROVIDER_REQUEST_FAILED', 'LLM_UNAVAILABLE_OR_INVALID'].includes(reason)
  ) {
    return {
      status: { code: 'LLM_INTERRUPTED', label: 'Phân tích bị gián đoạn', category: 'TECHNICAL' },
      tone: 'bad',
    };
  }
  if (
    log.status === 'FAILED' ||
    ['AGENT_SERVICE_UNAVAILABLE', 'DATABASE_ERROR', 'SERVER_ERROR', 'INVALID_DATA', 'BACKEND_FAILURE', 'TIMEOUT'].includes(reason)
  ) {
    return {
      status: { code: 'TECHNICAL_FAILURE', label: 'Không thể hoàn tất phân tích', category: 'TECHNICAL' },
      tone: 'bad',
    };
  }
  if (['STOCK_OK', 'ABOVE_THRESHOLD', 'NO_SHORTAGE'].includes(reason)) {
    return {
      status: { code: 'NO_PURCHASE_NEEDED', label: 'Không cần nhập hàng', category: 'BUSINESS' },
      tone: 'good',
    };
  }
  if (
    ['SUPPLIER_NOT_FOUND', 'NO_SUPPLIER', 'NO_SUPPLIERS_MAPPED', 'SUPPLIERS_INACTIVE', 'DRAFT_SUPPLIER_MISSING', 'PRODUCT_SUPPLIER_MISSING'].includes(reason)
  ) {
    return {
      status: { code: 'MISSING_SUPPLIER', label: 'Chưa thể đề xuất nhập hàng', category: 'BUSINESS' },
      tone: 'warn',
    };
  }
  if (['ACTIVE_PR_EXISTS', 'SKIPPED_DUPLICATE', 'EXISTING_PURCHASE_REQUEST', 'ACTIVE_REQUEST_EXISTS'].includes(reason)) {
    return {
      status: { code: 'EXISTING_PR_SUFFICIENT', label: 'Đã có yêu cầu nhập hàng', category: 'BUSINESS' },
      tone: 'warn',
    };
  }
  if (['PURCHASE_RECONCILIATION_ADMIN_REVIEW'].includes(reason)) {
    return {
      status: { code: 'EXISTING_PR_RECONCILE', label: 'Cần đối chiếu nhu cầu nhập', category: 'BUSINESS' },
      tone: 'warn',
    };
  }
  if (['SPARSE_HISTORY_FALLBACK', 'DEMAND_SOURCE_UNVERIFIED', 'D4_CONTEXT_UNVERIFIED'].includes(reason)) {
    return {
      status: { code: 'MISSING_FORECAST_DATA', label: 'Cần bổ sung dữ liệu', category: 'BUSINESS' },
      tone: 'warn',
    };
  }
  if (
    log.action === 'AGENT_PENDING_PR_CREATED' ||
    log.result === 'CREATED_PURCHASE_REQUEST' ||
    log.result === 'RECOMMENDED'
  ) {
    return {
      status: { code: 'PROPOSAL_CREATED', label: 'Đã đề xuất nhập hàng', category: 'BUSINESS' },
      tone: 'good',
    };
  }
  if (
    log.action === 'PACKAGED_INVENTORY_ANALYSIS_SESSION' ||
    log.action === 'PREPARED_INVENTORY_ANALYSIS_SESSION' ||
    reason === 'INVENTORY_OBSERVATION_VERIFIED' ||
    reason === 'INVENTORY_READ_ONLY_SCOPE'
  ) {
    return {
      status: { code: 'READONLY_COMPLETED', label: 'Đã hoàn thành kiểm tra tồn kho', category: 'BUSINESS' },
      tone: 'good',
    };
  }
  return {
    status: { code: 'AWAITING_ADMIN_REVIEW', label: 'Chờ quản lý xem xét', category: 'BUSINESS' },
    tone: 'warn',
  };
}

export interface MergedBusinessStep {
  toolName: string;
  label: string;
  resultSummary: string | null;
  statusLabel: string;
  tone: SemanticTone;
  evidenceVerified: boolean;
}

export function buildMergedBusinessSteps(run: WorkflowRunEvidence): MergedBusinessStep[] {
  const summaries: ToolBusinessSummary[] =
    run.toolSummaries && run.toolSummaries.length > 0
      ? run.toolSummaries
      : deriveFallbackToolSummaries(run);

  return summaries.map(item => {
    let statusLabel = 'Đã kiểm tra';
    let tone: SemanticTone = 'good';
    if (item.status === 'VERIFIED') {
      statusLabel = 'Đã kiểm tra';
      tone = 'good';
    } else if (item.status === 'MISSING_DATA') {
      statusLabel = 'Thiếu dữ liệu';
      tone = 'warn';
    } else if (item.status === 'BLOCKED') {
      statusLabel = 'Chưa đáp ứng';
      tone = 'warn';
    } else if (item.status === 'FAILED') {
      statusLabel = 'Lỗi thực thi';
      tone = 'bad';
    } else {
      statusLabel = 'Chưa thực thi';
      tone = 'neutral';
    }
    return {
      toolName: item.toolName,
      label: toolLabelVi(item.toolName),
      resultSummary: item.resultSummary,
      statusLabel,
      tone,
      evidenceVerified: item.evidenceVerified,
    };
  });
}

function deriveFallbackToolSummaries(run: WorkflowRunEvidence): ToolBusinessSummary[] {
  const seen: string[] = [];
  const execMap = new Map<string, WorkflowRunEvidence['events'][number]>();
  for (const ev of run.events) {
    const key = ev.toolName || ev.tool;
    if (!key) continue;
    if (!seen.includes(key)) seen.push(key);
    const isSelectionOnly =
      ev.title.startsWith('Mô hình AI chọn công cụ') || ev.title === 'Kiểm tra quyền công cụ';
    if (!isSelectionOnly && (ev.verifiedRead || ev.title.startsWith('Thực thi') || ev.title === 'Đối chiếu nhu cầu nhập')) {
      execMap.set(key, ev);
    }
  }
  return seen.map(toolName => {
    const last = execMap.get(toolName);
    if (!last) {
      return {
        toolName,
        status: 'NOT_EXECUTED',
        resultSummary: null,
        reasonCode: null,
        originalReasonCode: null,
        evidenceVerified: false,
      };
    }
    if (last.verifiedRead) {
      return {
        toolName,
        status: 'VERIFIED',
        resultSummary: null,
        reasonCode: null,
        originalReasonCode: last.originalReasonCode ?? null,
        evidenceVerified: true,
      };
    }
    return {
      toolName,
      status: last.state === 'held' ? 'FAILED' : 'MISSING_DATA',
      resultSummary: last.reason,
      reasonCode: last.originalReasonCode ?? null,
      originalReasonCode: last.originalReasonCode ?? null,
      evidenceVerified: false,
    };
  });
}

export interface StopConclusion {
  headline: string;
  explanation: string;
  tone: SemanticTone;
}

export function buildStopConclusion(
  log: AgentLog,
  run: WorkflowRunEvidence | null,
  businessStatus: BusinessRunStatus
): StopConclusion | null {
  const isStopped =
    businessStatus.category === 'TECHNICAL' ||
    ['MISSING_SUPPLIER', 'MISSING_FORECAST_DATA', 'EXISTING_PR_RECONCILE', 'AWAITING_ADMIN_REVIEW'].includes(businessStatus.code) ||
    run?.completion?.state === 'held' ||
    log.status === 'FAILED';

  if (!isStopped) return null;

  const tone = businessStatusTone(businessStatus.code);
  const code = run?.completion?.reasonCode ?? log.reason ?? null;

  if (code === 'SUPPLIER_NOT_FOUND' || code === 'DRAFT_SUPPLIER_MISSING' || code === 'PRODUCT_SUPPLIER_MISSING' || code === 'NO_SUPPLIER' || code === 'NO_SUPPLIERS_MAPPED') {
    return {
      headline: 'Chưa thể tính nhu cầu nhập do thiếu nhà cung cấp đủ điều kiện',
      explanation:
        run?.completion?.reason ||
        'Mặt hàng hiện chưa có nhà cung cấp đang hoạt động với quy cách và đơn vị quy đổi phù hợp.',
      tone: 'warn',
    };
  }
  if (code === 'INGREDIENT_NOT_FOUND') {
    return {
      headline: 'Không tìm thấy nguyên liệu đang hoạt động',
      explanation:
        run?.completion?.reason ||
        'Nguyên liệu có thể đã bị ngừng hoạt động hoặc xóa khỏi danh mục tại thời điểm kiểm tra.',
      tone: 'bad',
    };
  }
  if (businessStatus.code === 'LLM_INTERRUPTED') {
    return {
      headline: 'Phân tích bị gián đoạn trước khi hoàn tất',
      explanation:
        run?.completion?.reason ||
        'Mô hình AI không phản hồi kịp trong thời gian cho phép. Kiểm tra nhật ký mới nhất trước khi quét lại.',
      tone: 'bad',
    };
  }
  if (businessStatus.code === 'TECHNICAL_FAILURE') {
    return {
      headline: 'Không thể hoàn tất phân tích do lỗi truy vấn dữ liệu',
      explanation:
        run?.completion?.reason ||
        'Hệ thống chưa xác minh được đầy đủ bằng chứng thực thi trong phiên này.',
      tone: 'bad',
    };
  }
  const headline =
    run?.completion?.stage
      ? `Dừng tại bước ${run.completion.stage.toLowerCase()}`
      : businessStatus.label;
  const explanation =
    run?.completion?.reason ||
    run?.reason ||
    'Phiên phân tích tạm dừng để người quản lý xem xét thêm.';
  return { headline, explanation, tone };
}

export interface DetailActionCta {
  label: string;
  to: string;
}

/**
 * Only returns verified routes from AppRoutes.tsx:
 * - /admin/suppliers (AdminOnlyRoute)
 * - /admin/ingredients or /admin/ingredients/:id
 * - /admin/purchase-requests or /admin/purchase-requests/:id
 */
export function resolveDetailCta(
  log: AgentLog,
  run: WorkflowRunEvidence | null,
  isAdmin: boolean
): DetailActionCta | null {
  const code = run?.completion?.reasonCode ?? log.reason ?? null;
  const missingSupplier =
    code !== null &&
    ['SUPPLIER_NOT_FOUND', 'DRAFT_SUPPLIER_MISSING', 'PRODUCT_SUPPLIER_MISSING', 'NO_SUPPLIER', 'NO_SUPPLIERS_MAPPED', 'SUPPLIERS_INACTIVE', 'DRAFT_SUPPLIER_TERMS_INVALID'].includes(code);

  if (missingSupplier && isAdmin) {
    return { label: 'Quản lý nhà cung cấp', to: '/admin/suppliers' };
  }

  if (code === 'INGREDIENT_NOT_FOUND') {
    return { label: 'Mở danh mục nguyên liệu', to: '/admin/ingredients' };
  }

  const prId = log.purchaseRequestId || run?.reconciliation?.purchaseRequestIds?.[0] || null;
  if (prId) {
    return { label: 'Xem yêu cầu nhập hàng', to: `/admin/purchase-requests/${encodeURIComponent(prId)}` };
  }

  if (
    run?.businessStatus?.code === 'EXISTING_PR_SUFFICIENT' ||
    run?.businessStatus?.code === 'EXISTING_PR_RECONCILE'
  ) {
    return { label: 'Xem yêu cầu nhập hàng', to: '/admin/purchase-requests' };
  }

  const ingredientId = run?.ingredients?.[0]?.id || log.ingredientId || null;
  if (ingredientId && run?.businessStatus?.code === 'MISSING_FORECAST_DATA') {
    return { label: 'Mở danh mục nguyên liệu', to: `/admin/ingredients/${encodeURIComponent(ingredientId)}` };
  }

  return null;
}

export function formatAvailableStock(run: WorkflowRunEvidence | null): string {
  if (!run) return '—';
  const p = run.perception?.[0];
  if (p && p.availableQuantity !== '' && Number.isFinite(Number(p.availableQuantity))) {
    const unit = p.baseUnit === 'piece' ? 'cái' : p.baseUnit;
    const avail = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(p.availableQuantity));
    const res = Number.isFinite(Number(p.reservedQuantity)) && Number(p.reservedQuantity) > 0
      ? ` (giữ chỗ ${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(p.reservedQuantity))} ${unit})`
      : '';
    return `${avail} ${unit}${res}`;
  }
  const prod = run.productEvidence?.[0];
  if (prod && Number.isFinite(prod.usable)) {
    const avail = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(prod.usable);
    return `${avail} ${prod.unit}`;
  }
  return '—';
}
