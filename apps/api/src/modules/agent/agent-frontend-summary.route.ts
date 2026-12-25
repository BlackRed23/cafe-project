import { Router, type RequestHandler } from 'express';
import { createHash } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import { z } from 'zod';
import { asyncHandler } from '../../common/async-handler';
import { HttpError } from '../../common/http-error';
import { sendSuccess } from '../../common/response';
import { authenticate, requireRole, type AuthenticatedRequest } from '../auth/auth.middleware';
import { recordBackendDenial } from '../auth/security-denial-audit';
import { startWorkflowVerificationViaAgentService } from './agent.client';
import { purchaseRepository } from '../purchase/purchase.repository';
import { resolvePurchaseRequestLineage } from '../purchase/purchase.service';

/**
 * Frontend-safe projection of legacy AgentExecution records.
 * It does NOT represent SystemSetting-backed LangGraph checkpoint state.
 * Never return goal, prompts, tool arguments/results or raw error messages.
 */
const runIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const publicToolNames = new Set([
    'getIngredientAvailability', 'getIngredientBatches', 'getRecipeRequirements',
    'getSalesHistory', 'findIngredientSuppliers', 'calculateReorderQuantity',
    'estimatePurchaseCost', 'getOpenPurchaseRequests', 'reconcilePurchaseDemand'
]);
const statuses = {
    RUNNING: 'Agent đang xử lý nhiệm vụ.',
    WAITING_APPROVAL: 'Agent đang chờ người có thẩm quyền xem xét.',
    SUCCEEDED: 'Nhiệm vụ Agent đã hoàn tất.',
    FAILED: 'Nhiệm vụ Agent thất bại; vui lòng xem trạng thái nghiệp vụ.',
    TIMEOUT: 'Nhiệm vụ Agent đã quá thời gian xử lý.',
    CANCELLED: 'Nhiệm vụ Agent đã bị hủy.'
} as const;
type ExecutionStatus = keyof typeof statuses;
type SafeToolCall = {
    stepNo: number;
    toolName: string;
    status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'BLOCKED_BY_PERMISSION' | 'SKIPPED';
};
export type AgentFrontendExecutionRecord = {
    id: string;
    /** Authoritative Backend user ownership; system-owned runs are not public. */
    triggeredBy: string | null;
    status: ExecutionStatus;
    startedAt: Date;
    endedAt: Date | null;
    fallbackUsed: boolean;
    toolCalls: SafeToolCall[];
};

export type AgentFrontendExecutionSummary = {
    runId: string;
    source: 'AGENT_EXECUTION';
    status: ExecutionStatus;
    startedAt: string;
    completedAt: string | null;
    taskIdentity: { type: 'AGENT_EXECUTION'; id: string };
    ingredientIdentity: null;
    perceptionSummary: null;
    planningSteps: [];
    selectedTools: { stepNo: number; name: string; status: SafeToolCall['status']; selectionReason: null }[];
    selectionReasonsStatus: 'NOT_PERSISTED';
    dataQualityStatus: 'NOT_RECORDED';
    warnings: ('FALLBACK_USED' | 'AWAITING_HUMAN_REVIEW')[];
    approval: { state: 'PENDING_HUMAN' | 'NOT_RECORDED'; canApproveFromThisEndpoint: false };
    blocked: boolean;
    errorCode: 'AGENT_EXECUTION_FAILED' | 'AGENT_EXECUTION_TIMEOUT' | 'AGENT_EXECUTION_CANCELLED' | null;
    messageVi: string;
    permittedActions: [];
};

export function toAgentFrontendExecutionSummary(record: AgentFrontendExecutionRecord): AgentFrontendExecutionSummary {
    const warnings: AgentFrontendExecutionSummary['warnings'] = [];
    if (record.fallbackUsed) warnings.push('FALLBACK_USED');
    if (record.status === 'WAITING_APPROVAL') warnings.push('AWAITING_HUMAN_REVIEW');
    const codes = {
        FAILED: 'AGENT_EXECUTION_FAILED',
        TIMEOUT: 'AGENT_EXECUTION_TIMEOUT',
        CANCELLED: 'AGENT_EXECUTION_CANCELLED'
    } as const;
    return {
        runId: record.id,
        source: 'AGENT_EXECUTION',
        status: record.status,
        startedAt: record.startedAt.toISOString(),
        completedAt: record.endedAt?.toISOString() ?? null,
        taskIdentity: { type: 'AGENT_EXECUTION', id: record.id },
        ingredientIdentity: null,
        perceptionSummary: null,
        planningSteps: [],
        selectedTools: record.toolCalls
            .filter(call => publicToolNames.has(call.toolName))
            .slice(0, 100)
            .map(call => ({
                stepNo: call.stepNo, name: call.toolName, status: call.status,
                selectionReason: null as null
            })),
        selectionReasonsStatus: 'NOT_PERSISTED',
        dataQualityStatus: 'NOT_RECORDED',
        warnings,
        approval: {
            state: record.status === 'WAITING_APPROVAL' ? 'PENDING_HUMAN' : 'NOT_RECORDED',
            canApproveFromThisEndpoint: false
        },
        blocked: record.status === 'WAITING_APPROVAL',
        errorCode: Object.prototype.hasOwnProperty.call(codes, record.status)
            ? codes[record.status as keyof typeof codes] : null,
        messageVi: statuses[record.status],
        permittedActions: []
    };
}

export type AgentSummaryLoader = (id: string) => Promise<AgentFrontendExecutionRecord | null>;
export const loadAgentFrontendExecution: AgentSummaryLoader = async id => {
    return prisma.agentExecution.findUnique({
        where: { id },
        select: {
            id: true, triggeredBy: true, status: true, startedAt: true, endedAt: true, fallbackUsed: true,
            toolCalls: {
                orderBy: { stepNo: 'asc' },
                select: { stepNo: true, toolName: true, status: true },
                take: 100
            }
        }
    });
};

const graphRef = z.string().regex(/^[a-f0-9]{64}$/);
// Match the current Agent batch child identity (index, attempt, optional owner prefix)
// as well as the historical scan and retry identities. Hash checks below remain mandatory.
const manualSessionRef = z.string().regex(/^scan_[0-9]+_[a-z0-9]+(?:_[0-9]+(?:_retry1|_a[1-9][0-9]*(?:_[a-f0-9]{8})?)?)?$/).max(100);
const eventSessionRef = z.string().regex(/^event_[a-f0-9]{48}$/);
const sessionRef = z.union([manualSessionRef, eventSessionRef]);
const isParentManualScan = (value: string) => /^scan_[0-9]+_[a-z0-9]+$/.test(value);
const ingredientRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const quantity = z.string().regex(/^\d{1,16}(\.\d{1,6})?$/);
const graphStatuses = z.enum(['RUNNING', 'AWAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'UNKNOWN', 'DEGRADED_LLM', 'HELD_POLICY']);
const graphActions = ['AGENT_LANGGRAPH_READONLY', 'AGENT_LANGGRAPH_READONLY_HELD',
    'AGENT_LANGGRAPH_PRODUCT_READONLY', 'AGENT_LANGGRAPH_PRODUCT_READONLY_HELD',
    'AGENT_LANGGRAPH_PURCHASING', 'AGENT_LANGGRAPH_PURCHASING_PENDING_OR_HELD'];
const graphTools: Record<string, string> = {
    getIngredientAvailability: 'Kiểm tra lượng tồn kho', getIngredientBatches: 'Kiểm tra các lô nguyên liệu',
    findIngredientSuppliers: 'Tìm nhà cung cấp', calculateReorderQuantity: 'Tính nhu cầu nhập bổ sung',
    getStocktakeStatus: 'Kiểm tra tình trạng kiểm kê', getInboundPurchaseOrder: 'Kiểm tra hàng đang về',
    getRecipeRequirements: 'Kiểm tra định lượng pha chế', getSalesHistory: 'Kiểm tra lịch sử bán hàng',
    estimatePurchaseCost: 'Ước tính chi phí nhập hàng',
    getOpenPurchaseRequests: 'Kiểm tra yêu cầu nhập đang mở',
    reconcilePurchaseDemand: 'Đối chiếu nhu cầu nhập hàng',
    getProductInventoryEvidence: 'Kiểm tra tồn kho và lô sản phẩm đóng gói',
    getPurchaseDraftPlan: 'Đối chiếu nhu cầu nhập và nhà cung cấp',
};
const graphReasons: Record<string, string> = {
    INVALID_BASE_UNIT: 'Đơn vị chuẩn nguyên liệu chưa được hỗ trợ. Cần xác minh quy đổi về g, ml hoặc cái trước khi phân tích.',
    ANOMALOUS_INVENTORY: 'Dữ liệu tồn kho hoặc lô hàng chưa nhất quán. Cần đối chiếu trước khi tạo yêu cầu mua hàng.',
    PROVIDER_UNAVAILABLE: 'Dịch vụ mô hình AI tạm thời không khả dụng.',
    PROVIDER_REQUEST_FAILED: 'Chưa nhận được phản hồi hợp lệ từ mô hình AI.',
    PROVIDER_TIMEOUT: 'Mô hình AI phản hồi quá thời gian cho phép.',
    LLM_UNAVAILABLE_OR_INVALID: 'Chưa có kết quả lựa chọn công cụ hợp lệ từ mô hình AI.',
    LLM_INVALID_RESPONSE: 'Phản hồi của mô hình AI chưa đáp ứng yêu cầu.',
    NO_TOOL_CALL_RETURNED: 'Mô hình AI chưa trả về lựa chọn công cụ.',
    D4_CONTEXT_UNVERIFIED: 'Chưa đủ căn cứ nghiệp vụ để tiếp tục phân tích.',
    INVALID_INVENTORY_SCOPE: 'Phạm vi nguyên liệu cần phân tích chưa hợp lệ.',
    LOW_STOCK: 'Tồn kho thấp hơn ngưỡng cần bổ sung.', NO_SHORTAGE: 'Chưa ghi nhận thiếu hụt theo kết quả kiểm tra.',
    SPARSE_HISTORY_FALLBACK: 'Lịch sử tiêu thụ còn ít; chưa đủ căn cứ dự báo chắc chắn.',
    TREND_UNCERTAIN: 'Chưa xác định được xu hướng tiêu thụ.',
    DEMAND_RATE_UNCERTAIN: 'Chưa xác định được tốc độ tiêu thụ đáng tin cậy.',
    DEMAND_LOW_CONFIDENCE: 'Ước tính nhu cầu có độ tin cậy thấp.',
    PROJECTED_STOCKOUT_BEFORE_LEAD_TIME: 'Có nguy cơ hết nguyên liệu trước thời điểm giao hàng dự kiến.',
    ETA_IS_ESTIMATE_NOT_PROMISE: 'Thời gian giao hàng theo danh mục chỉ là ước tính, chưa phải cam kết giao hàng.',
    DEMAND_SOURCE_UNVERIFIED: 'Nguồn dữ liệu tiêu thụ chưa được xác minh.',
    SUPPLIER_LEAD_TIME_UNVERIFIED: 'Chưa xác minh thời gian giao hàng của nhà cung cấp.',
    TRUSTED_PROVENANCE_MISSING_OR_STALE: 'Thiếu dữ liệu nguồn đáng tin cậy hoặc dữ liệu đã cũ.',
    SUPPLIER_READ_UNVERIFIED: 'Chưa xác minh được thông tin nhà cung cấp.',
    REORDER_READ_UNVERIFIED: 'Chưa xác minh được số lượng nhập bổ sung.',
    EXISTING_PURCHASE_REQUEST: 'Đã có yêu cầu nhập hàng đang xử lý.',
    PURCHASE_RECONCILIATION_ADMIN_REVIEW: 'Cần đối chiếu số lượng chưa nhận và chứng từ của yêu cầu nhập hàng hiện có.',
    PURCHASE_RECONCILIATION_EVIDENCE_MISMATCH: 'Dữ liệu nhu cầu và chứng từ nhập hàng chưa khớp.',
    HISTORICAL_CONVERSION_UNVERIFIED: 'Chưa có bằng chứng quy đổi đơn vị mua tại thời điểm lập yêu cầu cũ.',
    PURCHASING_PURPOSE_UNVERIFIED: 'Chưa xác minh yêu cầu cũ được lập để bổ sung tồn kho theo cùng chính sách.',
    RECEIPT_CONFLICT: 'Số lượng đã nhận và số lượng đã đặt chưa khớp.',
    DELIVERY_TIMING_UNVERIFIED: 'Chưa xác nhận thời điểm giao hàng.',
    PR_PO_OUTSTANDING_CONFLICT: 'Số lượng chưa nhận trên yêu cầu và đơn mua chưa khớp.',
    CURRENT_PLANNING_UNVERIFIED: 'Chưa xác minh được nhu cầu nhập hiện tại.',
    STALE_INVENTORY: 'Dữ liệu tồn kho đã thay đổi khi đối chiếu.',
    SUPPLIER_AVAILABILITY_UNVERIFIED: 'Xác nhận với nhà cung cấp số lượng có thể giao và ngày giao thực tế; hệ thống chưa có cam kết giao đủ hàng.',
    SUPPLIER_EXPIRY_POLICY_UNVERIFIED: 'Xác nhận hạn sử dụng tối thiểu lúc nhận hàng để tránh nhập nhiều hơn lượng có thể dùng.',
    SUPPLIER_AVAILABILITY_UNKNOWN_REQUIRES_ADMIN_REVIEW: 'Cần nhà cung cấp xác nhận khả năng giao hàng.',
    SUPPLIER_EXPIRY_POLICY_UNKNOWN_REQUIRES_ADMIN_REVIEW: 'Cần xác nhận hạn sử dụng khi nhận hàng.',
    STOCKTAKE_UNCERTAIN: 'Số liệu kiểm kê cần được xác minh.',
    PENDING_STOCKTAKE_HUMAN_REVIEW: 'Kiểm kê đang chờ người quản lý xem xét.',
    INBOUND_NOT_PHYSICAL: 'Hàng đang về chưa được tính là tồn kho thực tế.',
    NEAR_EXPIRY_FEFO: 'Có lô nguyên liệu cần ưu tiên sử dụng trước khi hết hạn.',
    EXPIRED_STOCK_PRESENT: 'Có nguyên liệu đã hết hạn.',
    APPROVAL_REQUIRED: 'Cần người quản lý xem xét; chưa cấp quyền mua hàng.',
    TOOL_DENIED: 'Công cụ không đáp ứng điều kiện thực thi.', FORBIDDEN: 'Không đủ quyền thực hiện.',
    TOOL_NOT_AVAILABLE: 'Công cụ hiện không khả dụng.', STALE_CONTEXT: 'Dữ liệu nguồn đã thay đổi; cần đánh giá lại.',
    BACKEND_FAILURE: 'Truy vấn nghiệp vụ chưa thành công.', TIMEOUT: 'Truy vấn quá thời gian cho phép.',
    BACKEND_RISK_UNVERIFIED: 'Chưa xác minh được đầy đủ rủi ro nghiệp vụ.',
    NO_ALERTS: 'Nguồn kiểm tra chưa ghi nhận cảnh báo.',
    BELOW_THRESHOLD: 'Tồn khả dụng thấp hơn ngưỡng tối thiểu.',
    OUT_OF_STOCK: 'Không còn tồn kho khả dụng.',
    QUALITY_HOLD: 'Có lô nguyên liệu chưa đủ điều kiện sử dụng.',
    UNKNOWN_EXPIRY_LOT: 'Có lô nguyên liệu chưa ghi nhận hạn sử dụng.',
    PRODUCT_LOW_STOCK: 'Tồn khả dụng của sản phẩm bằng hoặc thấp hơn ngưỡng.',
    PRODUCT_OUT_OF_STOCK: 'Sản phẩm đã hết tồn khả dụng.',
    PRODUCT_EXPIRED_BATCH: 'Có lô sản phẩm đã hết hạn.',
    PRODUCT_NEAR_EXPIRY: 'Có lô sản phẩm sắp hết hạn.',
    PRODUCT_SUPPLIER_MISSING: 'Chưa có nhà cung cấp phù hợp cho sản phẩm.',
    PRODUCT_SUPPLIER_TERMS_UNVERIFIED: 'Chưa xác minh giá và quy cách nhập sản phẩm.',
    PRODUCT_OPEN_PURCHASE_REQUEST: 'Đã có yêu cầu nhập sản phẩm đang xử lý.',
    PRODUCT_INBOUND_UNVERIFIED: 'Cần đối chiếu số lượng hàng đang về.',
    PRODUCT_SPARSE_DEMAND: 'Chưa đủ lịch sử để xác minh dự báo tiêu thụ.',
    INVENTORY_OBSERVATION_UNVERIFIED: 'Chưa xác minh đầy đủ kết quả phân tích tồn kho.',
    INVENTORY_EVIDENCE_UNVERIFIED: 'Số liệu tồn kho và các lô chưa khớp.',
    INVENTORY_LLM_UNAVAILABLE: 'Chưa có cấu hình lựa chọn công cụ AI hợp lệ.',
    INVENTORY_LLM_SELECTION_UNVERIFIED: 'Chưa xác minh lựa chọn công cụ AI.',
    INVENTORY_READ_ONLY_SCOPE: 'Phiên quét được thực hiện ở chế độ chỉ đọc. Đã kết thúc bước phân tích tồn kho; chưa chạy lập kế hoạch nhập hoặc tạo yêu cầu nhập hàng.',
    PURCHASE_PLAN_READY_NO_WRITE: 'Đã xác minh kế hoạch nhập hàng, nhưng phiên này chỉ đọc; chưa thực hiện công cụ tạo yêu cầu nhập.',
    PURCHASE_PLAN_BLOCKED: 'Kế hoạch nhập hàng chưa đủ điều kiện. Nhật ký chưa xác định được nguyên nhân chi tiết.',
    REQUEST_LIMIT_EXCEEDED: 'Số yêu cầu nhập hàng cần đối chiếu vượt giới hạn kiểm tra.',
    DRAFT_AMOUNT_INVALID: 'Số lượng hoặc giá trị nhập hàng vượt giới hạn hợp lệ.',
    DRAFT_PRODUCT_INVALID: 'Sản phẩm đóng gói không còn đáp ứng điều kiện lập yêu cầu.',
    AI_LN_DUPLICATE_VERIFIED_SHORTAGE: 'Đã có yêu cầu nhập hoặc đơn mua chưa hoàn tất; không tạo trùng.',
    AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED: 'Chưa đáp ứng điều kiện xác minh thiếu hụt: cần kiểm tra lại tồn kho, kiểm kê và hàng đang về.',
    NOT_FOUND: 'Không tìm thấy đối tượng cần kiểm tra.',
    SUPPLIER_NOT_FOUND: 'Thiếu nhà cung cấp đủ điều kiện (chưa có nhà cung cấp đang hoạt động với quy cách phù hợp).',
    INGREDIENT_NOT_FOUND: 'Không tìm thấy nguyên liệu đang hoạt động.',
    UNSPECIFIED_REORDER_FAILURE: 'Chưa xác định được nguyên nhân cụ thể khi tính nhu cầu nhập.',
    INSUFFICIENT_TRACE_EVIDENCE: 'Không đủ bằng chứng xác định nguyên nhân từ nhật ký phiên này.',
    INVALID_OUTPUT: 'Dữ liệu trả về không đáp ứng hợp đồng của công cụ.',
    INVALID_TOOL_ARGUMENTS: 'Tham số công cụ do mô hình AI trả về không hợp lệ.',
    INVALID_NATIVE_TOOL_CALL: 'Lời gọi công cụ của mô hình AI không hợp lệ.',
    LLM_REFUSED: 'Mô hình AI từ chối thực hiện yêu cầu lựa chọn công cụ.',
    LLM_RESPONSE_TRUNCATED: 'Phản hồi mô hình AI chưa đầy đủ.',
    INVALID_GRAPH_CHECKPOINT: 'Không xác minh được dữ liệu lưu tiến trình.',
    UNVERIFIED_GRAPH_READ: 'Chưa xác minh được kết quả thực thi; nhật ký không đủ để kết luận nguyên nhân cụ thể.',
    LLM_READ_SELECTION_DENIED: 'Lựa chọn công cụ chưa đáp ứng phạm vi được phép.',
    PURCHASE_PLAN_UNVERIFIED: 'Chưa xác minh được kế hoạch nhập hàng.',
    ACTIVE_REQUEST_EXISTS: 'Đã có yêu cầu nhập hàng đang xử lý.',
    DRAFT_SUPPLIER_MISSING: 'Chưa có nhà cung cấp với giá và quy cách nhập hợp lệ.',
    DRAFT_SOURCE_CHANGED: 'Dữ liệu tồn kho đã thay đổi, cần phân tích lại.',
};
const textFor = (dictionary: Record<string, string>, value: unknown) =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(dictionary, value) ? dictionary[value]! : null;
const d4BusinessFactsSchema = z.object({
    available: z.number().finite().optional(),
    reserved: z.number().finite().optional(),
    baseUnit: z.string().max(32).optional(),
    batchCount: z.number().int().nonnegative().optional(),
    nonEmptyBatchCount: z.number().int().nonnegative().optional(),
    supplierCount: z.number().int().nonnegative().optional(),
    quantity: z.number().finite().nonnegative().optional(),
    packs: z.number().int().nonnegative().optional(),
    purchaseUnit: z.string().max(64).optional(),
    openRequestCount: z.number().int().nonnegative().optional(),
    decision: z.string().max(40).optional(),
    grossDemandBase: z.string().nullable().optional(),
    outstandingBase: z.string().nullable().optional(),
    deltaBase: z.string().nullable().optional(),
}).optional().catch(undefined);
const eventSchema = z.object({
    node: z.string(), status: z.string(), at: z.iso.datetime(), code: z.string().optional(), tool: z.string().optional(),
    d4Plan: z.object({ steps: z.array(z.object({ tool: z.string() })).max(10) }).optional().catch(undefined),
    d4Step: z.object({
        tool: z.string(), attempt: z.number().int().min(1).max(2),
        result: z.string().optional(),
        businessFacts: d4BusinessFactsSchema,
        evidence: z.object({
            validated: z.boolean(), mode: z.string(), status: z.string(),
            durationMs: z.number().finite().nonnegative()
        })
    }).optional().catch(undefined),
    nativeSelection: z.object({
        httpStatus: z.literal(200), finishReason: z.literal('tool_calls'),
        toolCallsCount: z.literal(1), toolsExposed: z.array(z.string()).max(7),
        nativeToolCallId: z.string().min(1).max(120), argumentsValidation: z.literal('PASS')
    }).optional().catch(undefined),
});
export interface ToolBusinessSummary {
    toolName: string;
    status: 'VERIFIED' | 'MISSING_DATA' | 'BLOCKED' | 'FAILED' | 'NOT_EXECUTED';
    resultSummary: string | null;
    reasonCode: string | null;
    originalReasonCode: string | null;
    evidenceVerified: boolean;
}
export type BusinessRunStatusCode =
    | 'NO_PURCHASE_NEEDED'
    | 'MISSING_SUPPLIER'
    | 'MISSING_FORECAST_DATA'
    | 'EXISTING_PR_SUFFICIENT'
    | 'EXISTING_PR_RECONCILE'
    | 'PROPOSAL_CREATED'
    | 'AWAITING_ADMIN_REVIEW'
    | 'LLM_INTERRUPTED'
    | 'TECHNICAL_FAILURE'
    | 'READONLY_COMPLETED';
export type BusinessRunStatus = {
    code: BusinessRunStatusCode;
    label: string;
    category: 'BUSINESS' | 'TECHNICAL';
};
const productEvidenceSchema = z.object({
    productId: ingredientRef, inventoryId: ingredientRef,
    physical: z.number().int().nonnegative(), reserved: z.number().int().nonnegative(),
    available: z.number().int().nonnegative(), usable: z.number().int().nonnegative(),
    minThreshold: z.number().int().nonnegative(), unit: z.string().trim().min(1).max(64),
    expired: z.number().int().nonnegative(), batchCount: z.number().int().nonnegative(),
    supplierCount: z.number().int().nonnegative(), openPurchaseRequestCount: z.number().int().nonnegative()
}).refine(row => row.available === row.physical - row.reserved &&
    row.usable <= row.available && row.expired <= row.physical);
const graphAuditSchema = z.object({
    graphId: graphRef, requestId: z.uuid(), scanSessionId: sessionRef, source: z.literal('LANGGRAPH_STATEGRAPH'),
    status: graphStatuses, readOnly: z.boolean(), checkpointDurable: z.boolean(), auditDurable: z.literal(true),
    replayCached: z.boolean().optional(), reason: z.string().nullish(),
    inventoryObservationOnly: z.literal(true).optional(),
    ingredientIds: z.array(ingredientRef).max(4),
    productIds: z.array(ingredientRef).max(4).optional().default([]),
    productEvidence: z.array(productEvidenceSchema).max(4).optional().catch(undefined),
    trace: z.array(eventSchema).max(1000), classifications: z.array(z.string()).max(150).optional().catch(undefined),
    perception: z.array(z.object({
        ingredientId: ingredientRef, dataQualityStatus: z.literal('VERIFIED'),
        baseUnit: z.enum(['ml', 'g', 'piece']), physicalQuantity: quantity, reservedQuantity: quantity,
        availableQuantity: quantity, thresholdQuantity: quantity,
        lotBreakdown: z.array(z.object({
            quantityRemaining: quantity,
            expirationDate: z.iso.datetime().nullable(), eligible: z.boolean()
        })).max(1000).optional().catch(undefined),
        excludedQuantityByReason: z.object({ expired: quantity, qualityHold: quantity }).optional().catch(undefined),
        projectedDaysRemaining: z.number().finite().nonnegative().nullable().optional().catch(undefined),
        forecastConfidence: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional().catch(undefined),
        demandWindowDays: z.number().int().positive().max(365).optional().catch(undefined),
        observedConsumptionMovements: z.number().int().nonnegative().optional().catch(undefined),
        outstandingPurchaseRequests: z.array(z.object({
            id: ingredientRef,
            status: z.enum(['PENDING', 'APPROVED', 'SENT'])
        })).max(100).optional().catch(undefined)
    })).max(4).optional().catch(undefined),
    d4Recommendation: z.object({
        status: z.enum(['HOLD', 'NO_PURCHASE_NEEDED', 'REVIEW_CANDIDATE']),
        reasons: z.array(z.string()).max(100), confirmed: z.object({
            stockBase: quantity, targetBase: quantity,
            shortageBase: quantity, purchaseBase: quantity.nullable(),
            purchasePacks: z.number().int().nonnegative().max(1000000000).nullable().optional().catch(undefined)
        }).nullable(),
        supplier: z.object({
            supplierId: ingredientRef, purchaseUnit: z.string().trim().min(1).max(64),
            packSizeBase: quantity, minimumPacks: z.number().int().positive().max(1000000000),
            estimatedCostReference: quantity
        }).nullable().optional().catch(undefined),
        reviewWarnings: z.array(z.string()).max(100).optional().catch(undefined)
    }).optional().catch(undefined),
    purchaseReconciliation: z.object({
        ingredientId: ingredientRef, decision: z.enum(['ADMIN_REVIEW', 'CANCEL', 'INCREASE', 'DECREASE', 'KEEP']),
        grossDemandBase: quantity.nullable(), outstandingBase: quantity.nullable(),
        deltaBase: z.string().regex(/^-?\d{1,16}(\.\d{1,6})?$/).nullable(),
        reasons: z.array(z.string()).max(500), purchaseRequestIds: z.array(ingredientRef).max(100),
        evidenceComplete: z.boolean()
    }).nullable().optional().catch(undefined),
    purchasePlan: z.object({
        decision: z.enum(['READY', 'EXISTING', 'BLOCKED']),
        reason: z.string().nullable().optional(),
        requests: z.array(z.object({ id: ingredientRef })).max(100).optional(),
        plan: z.object({
            quantity: z.number().int().positive(),
            quantityBasis: z.enum(['PURCHASE_PACK', 'INVENTORY_UNIT'])
        }).nullable().optional()
    }).optional().catch(undefined),
    purchaseRequestId: ingredientRef.optional().catch(undefined),
}).refine(graph => graph.ingredientIds.length > 0
    ? graph.productIds.length === 0 : graph.productIds.length > 0);
const eventDescriptions: Record<string, [string, string, 'recorded' | 'held' | 'verified']> = {
    'intake:AUTHORIZED': ['Tiếp nhận', 'Đã xác minh quyền thực hiện nhiệm vụ.', 'verified'],
    'intake:DENIED': ['Tiếp nhận', 'Yêu cầu không được cấp quyền.', 'held'],
    'data_collector:READ_VERIFIED': ['Thu thập dữ liệu', 'Đã đọc và kiểm tra cấu trúc dữ liệu tồn kho.', 'verified'],
    'data_collector:READ_REJECTED': ['Thu thập dữ liệu', 'Chưa xác minh được dữ liệu tồn kho.', 'held'],
    'perception_collection:LOT_AWARE_READ_VERIFIED': ['Nhận thức', 'Đã đối chiếu lượng tồn, lô nguyên liệu và phiên bản nguồn.', 'verified'],
    'perception_collection:PERCEPTION_REJECTED': ['Nhận thức', 'Dữ liệu nhận thức chưa hợp lệ.', 'held'],
    'inventory_analysis:ANALYSIS_VERIFIED': ['Phân tích ban đầu', 'Đã kiểm tra mức tồn với nhu cầu bổ sung ban đầu.', 'verified'],
    'inventory_analysis:ANALYSIS_REJECTED': ['Phân tích ban đầu', 'Chưa xác minh được kết quả phân tích tồn kho.', 'held'],
    'inventory_observation:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ', 'Đã xác minh lời gọi công cụ từ mô hình AI.', 'verified'],
    'inventory_observation:INVENTORY_OBSERVATION_VERIFIED': ['Đánh giá tồn kho', 'Đã xác minh tồn khả dụng, các lô và ngưỡng tối thiểu.', 'verified'],
    'inventory_observation:INVENTORY_OBSERVATION_HELD': ['Phân tích tồn kho', 'Chưa xác minh được đầy đủ dữ liệu tồn kho.', 'held'],
    'tool_registry:BACKEND_READ_VALIDATED': ['Thực thi công cụ', 'Kết quả đọc đã được kiểm tra hợp lệ.', 'verified'],
    'tool_registry:INVENTORY_OBSERVATION_HELD': ['Thực thi hoặc xác minh công cụ', 'Lượt truy vấn tồn kho chưa được xác minh.', 'held'],
    'product_analysis:INVENTORY_OBSERVATION_VERIFIED': ['Đánh giá tồn kho', 'Đã xác minh tồn khả dụng và các lô sản phẩm đóng gói.', 'verified'],
    'product_collector:BACKEND_READ_VERIFIED': ['Thu thập dữ liệu', 'Đã đọc tồn kho sản phẩm.', 'verified'],
    'product_collector:BACKEND_READ_REJECTED': ['Thu thập dữ liệu', 'Chưa xác minh được dữ liệu kho sản phẩm.', 'held'],
    'product_analysis:ANALYSIS_VERIFIED': ['Đánh giá tồn kho', 'Đã kiểm tra tình trạng sản phẩm đóng gói.', 'verified'],
    'product_analysis:POLICY_HOLD': ['Đánh giá tồn kho', 'Cần xem xét điều kiện nghiệp vụ trước khi nhập hàng.', 'held'],
    'product_llm_selection:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ', 'Đã ghi nhận lựa chọn công cụ của mô hình AI.', 'verified'],
    'purchase_planning:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ nhập hàng', 'Đã xác minh lựa chọn công cụ đối chiếu nhu cầu nhập.', 'verified'],
    'purchase_planning:PURCHASE_PLAN_VERIFIED': ['Đối chiếu nhu cầu nhập', 'Đã xác minh kết quả lập kế hoạch nhập hàng; chưa xác nhận tạo chứng từ.', 'verified'],
    'purchase_planning:PURCHASE_NOT_NEEDED': ['Đối chiếu nhu cầu nhập', 'Tồn khả dụng không thấp hơn ngưỡng tối thiểu.', 'verified'],
    'purchase_planning:PURCHASE_PLAN_HELD': ['Đối chiếu nhu cầu nhập', 'Chưa xác minh được kế hoạch nhập hàng.', 'held'],
    'backend_demand_risk:BACKEND_READ_REVIEW_ONLY': ['Đọc dữ liệu nghiệp vụ', 'Đã tiếp nhận thông tin rủi ro từ hệ thống nghiệp vụ.', 'recorded'],
    'backend_demand_risk:POLICY_HOLD': ['Kiểm tra rủi ro', 'Cần xem xét điều kiện nghiệp vụ trước khi tiếp tục.', 'held'],
    'backend_demand_risk:BACKEND_READ_FAILED': ['Đọc dữ liệu nghiệp vụ', 'Chưa xác minh được dữ liệu rủi ro.', 'held'],
    'd4_planning:CONTEXT_PLAN_VERIFIED': ['Lập kế hoạch', 'Đã xác minh kế hoạch truy vấn trong phạm vi được cấp quyền.', 'verified'],
    'd4_planning:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ', 'Đã nhận và kiểm tra lựa chọn công cụ của mô hình AI.', 'verified'],
    'd4_planning:PLANNING_HELD': ['Lập kế hoạch và chọn công cụ', 'Phiên phân tích tạm dừng trước khi thực thi công cụ.', 'held'],
    'd4_tool_selection:DYNAMIC_SELECTED': ['Kiểm tra quyền công cụ', 'Đã chọn công cụ chỉ đọc phù hợp với kế hoạch.', 'verified'],
    'd4_tool_selection:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ tiếp theo', 'Đã kiểm tra lựa chọn công cụ tiếp theo từ mô hình AI.', 'verified'],
    'd4_tool_selection:DENIED_BY_POLICY': ['Kiểm tra quyền công cụ', 'Không được phép thực thi công cụ.', 'held'],
    'd4_tool_selection:INVALID_ARGUMENTS': ['Kiểm tra quyền công cụ', 'Đầu vào công cụ không hợp lệ.', 'held'],
    'd4_registry_execution:REGISTERED_READ_VERIFIED': ['Thực thi và tiếp nhận kết quả', 'Đã ghi nhận kết quả truy vấn công cụ.', 'recorded'],
    'd4_registry_execution:REGISTERED_READ_FAILED': ['Thực thi công cụ', 'Lượt truy vấn chưa thành công.', 'held'],
    'd4_registry_execution:REGISTRY_FAILURE': ['Thực thi công cụ', 'Không thực hiện được truy vấn công cụ.', 'held'],
    'd4_registry_execution:PREREQUISITE_NOT_VERIFIED': ['Thực thi công cụ', 'Bỏ qua bước vì điều kiện phụ thuộc chưa được xác minh.', 'held'],
    'd4_replanning:REVISED_FOR_TOOL_FAILURE': ['Điều chỉnh kế hoạch', 'Đã lập lại kế hoạch sau lỗi công cụ.', 'recorded'],
    'd4_replanning:SOURCE_CHANGED_REPLAN_REQUIRED': ['Kiểm tra lại nguồn', 'Dữ liệu đã thay đổi, cần đánh giá lại.', 'held'],
    'd4_replanning:SOURCE_REVALIDATION_HELD': ['Kiểm tra lại nguồn', 'Chưa xác minh lại được dữ liệu nguồn.', 'held'],
    'd4_evaluation:EVALUATED_READ_ONLY': ['Đánh giá', 'Đã ghi nhận đánh giá chỉ đọc dựa trên dữ liệu quan sát được.', 'recorded'],
    'd4_evaluation:LLM_SELECTED_OBSERVATION_VERIFIED': ['Đối chiếu quan sát', 'Kết quả công cụ được mô hình lựa chọn đã được xác minh.', 'verified'],
    'd4_evaluation:RECONCILIATION_ADMIN_REVIEW': ['Đối chiếu yêu cầu nhập', 'Cần người quản lý kiểm tra số lượng chưa nhận và chứng từ.', 'held'],
    'd4_recommendation:HUMAN_REVIEW_REQUIRED_NO_WRITE': ['Quyết định', 'Chuyển kết quả để người quản lý xem xét; không tự thực hiện mua hàng.', 'held'],
    'd4_recommendation:PROPOSAL_SOURCE_HELD': ['Quyết định', 'Chưa đủ căn cứ lập đề xuất mua hàng.', 'held'],
    'd4_recommendation:VERIFIED_DRAFT_CANDIDATE': ['Quyết định', 'Đã ghi nhận phương án đủ điều kiện xem xét lập đề xuất.', 'recorded'],
    'audit:CHECKPOINTED': ['Lưu nhật ký', 'Đã ghi nhận bước lưu tiến trình.', 'recorded'],
};
export type AgentGraphAuditRow = {
    id: string; action: string; output: string | null; reference_id: string | null;
    createdBy: string | null; triggered_at: Date;
    input?: string | null;
    reference_type?: string | null;
};
export type AgentGraphReadScope =
    | boolean
    | { verifiedPurchaseSource?: boolean; allowVerifiedSystemScope?: boolean };
const systemGraphInputSchema = z.object({
    executionPrincipal: z.literal('SYSTEM_READ_ONLY'),
    scanSessionId: sessionRef,
    ingredientIds: z.array(ingredientRef).max(4).optional().default([]),
    productIds: z.array(ingredientRef).max(4).optional().default([]),
}).refine(input => input.ingredientIds.length > 0
    ? input.productIds.length === 0 : input.productIds.length > 0);
const sameIdList = (left: readonly string[], right: readonly string[]) => {
    if (left.length !== right.length) return false;
    const sortedLeft = [...left].sort();
    const sortedRight = [...right].sort();
    return sortedLeft.every((id, index) => id === sortedRight[index]);
};
function hasVerifiedSystemGraphSource(row: AgentGraphAuditRow, graph: z.infer<typeof graphAuditSchema>): boolean {
    if (row.createdBy !== null || row.reference_type !== 'AgentGraphReadOnly' || !graphActions.includes(row.action)) {
        return false;
    }
    if (typeof row.input !== 'string' || !row.input) return false;
    let rawInput: unknown;
    try { rawInput = JSON.parse(row.input); } catch { return false; }
    const parsedInput = systemGraphInputSchema.safeParse(rawInput);
    if (!parsedInput.success) return false;
    return parsedInput.data.scanSessionId === graph.scanSessionId &&
        sameIdList(parsedInput.data.ingredientIds, graph.ingredientIds) &&
        sameIdList(parsedInput.data.productIds, graph.productIds);
}
export function toAgentGraphAuditSummary(
    row: AgentGraphAuditRow,
    viewerActorId: string,
    scope: AgentGraphReadScope = false
) {
    if (!graphActions.includes(row.action)) return null;
    const verifiedPurchaseSource = typeof scope === 'boolean' ? scope : scope.verifiedPurchaseSource === true;
    const allowVerifiedSystemScope = typeof scope === 'object' && scope !== null && scope.allowVerifiedSystemScope === true;
    let raw: unknown;
    try { raw = JSON.parse(row.output ?? 'null'); } catch { return null; }
    const parsed = graphAuditSchema.safeParse(raw);
    if (!parsed.success) return null;
    const graph = parsed.data;
    let executionPrincipal: string | null = null;
    if (row.createdBy !== null && row.createdBy === viewerActorId) {
        executionPrincipal = viewerActorId;
    } else if (verifiedPurchaseSource && row.createdBy === null && viewerActorId === 'SYSTEM_READ_ONLY') {
        executionPrincipal = 'SYSTEM_READ_ONLY';
    } else if (allowVerifiedSystemScope && viewerActorId !== 'SYSTEM_READ_ONLY' && hasVerifiedSystemGraphSource(row, graph)) {
        executionPrincipal = 'SYSTEM_READ_ONLY';
    }
    if (!executionPrincipal) return null;
    const hash = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    if (row.reference_id !== graph.graphId || hash([executionPrincipal, graph.requestId]) !== graph.graphId) return null;
    if (graph.checkpointDurable) {
        const h = hash([executionPrincipal, graph.scanSessionId]);
        const requestId = [h.slice(0, 8), h.slice(8, 12), '5' + h.slice(13, 16),
        ((parseInt(h[16]!, 16) & 3) | 8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join('-');
        if (graph.requestId !== requestId) return null;
    }
    const events = graph.trace.map((event, i) => {
        const key = event.node + ':' + event.status;
        const known = Object.prototype.hasOwnProperty.call(eventDescriptions, key) ? eventDescriptions[key] : undefined;
        const tool = textFor(graphTools, event.tool);
        const proof = event.d4Step;
        const inventoryRead = key === 'tool_registry:BACKEND_READ_VALIDATED' && graph.inventoryObservationOnly === true &&
            (graph.productIds.length ? event.tool === 'getProductInventoryEvidence' :
                ['getIngredientAvailability', 'getIngredientBatches'].includes(event.tool ?? ''));
        const planRead = key === 'purchase_planning:PURCHASE_PLAN_VERIFIED' &&
            graph.inventoryObservationOnly === true && event.tool === 'getPurchaseDraftPlan';
        const verifiedRead = !!tool && ((graph.checkpointDurable && (inventoryRead || planRead)) ||
            (key === 'd4_registry_execution:REGISTERED_READ_VERIFIED' &&
                !!proof && proof.tool === event.tool && proof.evidence.validated === true &&
                proof.evidence.mode === 'BACKEND' && proof.evidence.status === 'SUCCEEDED'));
        return {
            order: i + 1, at: event.at, title: known?.[0] ?? 'Bước xử lý khác',
            description: verifiedRead ? 'Công cụ đã trả dữ liệu nghiệp vụ hợp lệ và được kiểm tra.' : known?.[1] ?? 'Đã ghi nhận sự kiện; chưa có diễn giải được xác minh.',
            state: verifiedRead ? 'verified' as const : known?.[2] ?? 'recorded' as const,
            tool, toolName: tool ? event.tool ?? null : null, reason: textFor(graphReasons, event.code),
            originalReasonCode: event.code ?? null,
            attempt: proof?.attempt ?? null,
            plannedTools: (event.d4Plan?.steps ?? []).map(step => textFor(graphTools, step.tool)).filter((name): name is string => name !== null),
            durationMs: proof?.evidence.durationMs ?? null, verifiedRead
        };
    });
    const occurred = (node: string, status: string) => graph.trace.some(e => e.node === node && e.status === status);
    const selected = graph.trace.find(e => e.status === 'LLM_READ_SELECTION_VERIFIED' &&
        (e.node === 'd4_planning' || (['inventory_observation', 'product_llm_selection', 'purchase_planning'].includes(e.node) &&
            e.nativeSelection?.toolsExposed.includes(e.tool ?? ''))));
    const selectedTool = textFor(graphTools, selected?.tool);
    const llmReadVerified = !!selectedTool && events.some((event, i) => event.verifiedRead &&
        graph.trace[i]?.tool === selected?.tool && graph.trace.indexOf(selected!) < i);
    const inventoryVerified = graph.inventoryObservationOnly === true && graph.checkpointDurable &&
        llmReadVerified && occurred(graph.productIds.length ? 'product_analysis' : 'inventory_observation',
            'INVENTORY_OBSERVATION_VERIFIED') &&
        (graph.productIds.length
            ? graph.productIds.every(id => graph.productEvidence?.some(row => row.productId === id)) &&
            graph.trace.some((event, i) => event.tool === 'getProductInventoryEvidence' && events[i]?.verifiedRead)
            : graph.ingredientIds.every(id => graph.perception?.some(row => row.ingredientId === id)) &&
            ['getIngredientAvailability', 'getIngredientBatches'].every(tool =>
                graph.trace.some((event, i) => event.tool === tool && events[i]?.verifiedRead)));
    const reasons = (values: string[]) => [...new Set(values.map(v => textFor(graphReasons, v) ?? 'Có điều kiện nghiệp vụ cần đối chiếu thêm.'))];
    const reconciliation = graph.purchaseReconciliation;
    const verifiedReconciliation = reconciliation && graph.ingredientIds.includes(reconciliation.ingredientId) &&
        graph.trace.some((event, i) => event.tool === 'reconcilePurchaseDemand' && events[i]?.verifiedRead)
        ? {
            ingredientId: reconciliation.ingredientId, decision: reconciliation.decision,
            grossDemandBase: reconciliation.grossDemandBase, outstandingBase: reconciliation.outstandingBase,
            deltaBase: reconciliation.deltaBase, evidenceComplete: reconciliation.evidenceComplete,
            purchaseRequestIds: reconciliation.purchaseRequestIds,
            reasons: reasons(reconciliation.reasons.map(value => value.split(':').pop() ?? ''))
        }
        : null;
    const supplier = graph.d4Recommendation?.supplier;
    const confirmed = graph.d4Recommendation?.confirmed;
    const verifiedSupplier = graph.ingredientIds.length === 1 && supplier && confirmed &&
        confirmed.purchaseBase !== null && confirmed.purchasePacks != null &&
        Number(supplier.packSizeBase) > 0 &&
        Math.abs(confirmed.purchasePacks * Number(supplier.packSizeBase) - Number(confirmed.purchaseBase)) <= 0.0001 &&
        graph.trace.some((event, i) => event.tool === 'findIngredientSuppliers' && events[i]?.verifiedRead) &&
        graph.trace.some((event, i) => event.tool === 'calculateReorderQuantity' && events[i]?.verifiedRead)
        ? supplier : null;

    // LOG-02, LOG-09, LOG-11: Extract verified ToolBusinessSummary strictly from same-session evidence.
    const unitLabel = (u: string) => u === 'piece' ? 'cái' : u;
    const fmtNum = (n: number | string) => {
        const v = Number(n);
        return Number.isFinite(v) ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(v) : String(n);
    };
    const isToolExecutionEvent = (e: z.infer<typeof eventSchema>) =>
        (e.node === 'd4_registry_execution' && ['REGISTERED_READ_VERIFIED', 'REGISTERED_READ_FAILED', 'REGISTRY_FAILURE', 'PREREQUISITE_NOT_VERIFIED'].includes(e.status)) ||
        (e.node === 'tool_registry' && ['BACKEND_READ_VALIDATED', 'INVENTORY_OBSERVATION_HELD'].includes(e.status)) ||
        (e.node === 'purchase_planning' && ['PURCHASE_PLAN_VERIFIED', 'PURCHASE_PLAN_HELD', 'PURCHASE_NOT_NEEDED'].includes(e.status));
    const singlePerception = graph.perception?.length === 1 ? graph.perception[0] : null;
    const singleProduct = graph.productEvidence?.length === 1 ? graph.productEvidence[0] : null;
    const orderedToolNames: string[] = [];
    for (const ev of graph.trace) {
        if (ev.tool && Object.prototype.hasOwnProperty.call(graphTools, ev.tool) && !orderedToolNames.includes(ev.tool)) {
            orderedToolNames.push(ev.tool);
        }
    }
    const execEventsFor = (toolName: string) =>
        graph.trace.map((rawEvent, index) => ({ rawEvent, event: events[index]!, index }))
            .filter(item => item.rawEvent.tool === toolName && isToolExecutionEvent(item.rawEvent));
    const lastExecFor = (toolName: string) => {
        const list = execEventsFor(toolName);
        return list.length ? list[list.length - 1]! : null;
    };
    const availLast = lastExecFor('getIngredientAvailability');
    const batchesLast = lastExecFor('getIngredientBatches');
    const suppliersLast = lastExecFor('findIngredientSuppliers');
    const ingredientVerifiedActive = Boolean(singlePerception?.dataQualityStatus === 'VERIFIED' && availLast?.event.verifiedRead);
    const ingredientConfirmedNotFound =
        (availLast && !availLast.event.verifiedRead && ['NOT_FOUND', 'INGREDIENT_NOT_FOUND'].includes(availLast.rawEvent.code ?? '')) ||
        (batchesLast && !batchesLast.event.verifiedRead && ['NOT_FOUND', 'INGREDIENT_NOT_FOUND'].includes(batchesLast.rawEvent.code ?? ''));
    const recordedSupplierCount = suppliersLast?.event.verifiedRead && typeof suppliersLast.rawEvent.d4Step?.businessFacts?.supplierCount === 'number'
        ? suppliersLast.rawEvent.d4Step.businessFacts.supplierCount : null;
    const suppliersVerified = Boolean(suppliersLast?.event.verifiedRead);
    const reorderLast = lastExecFor('calculateReorderQuantity');
    const reorderFailedNotFound = Boolean(reorderLast && !reorderLast.event.verifiedRead && reorderLast.rawEvent.code === 'NOT_FOUND');
    const zeroSuppliersVerifiedInSession =
        recordedSupplierCount === 0 ||
        (recordedSupplierCount === null && suppliersVerified && !verifiedSupplier && reorderFailedNotFound &&
            ingredientVerifiedActive && (graph.classifications ?? []).includes('SUPPLIER_LEAD_TIME_UNVERIFIED'));
    const positiveSuppliersVerifiedInSession =
        (recordedSupplierCount !== null && recordedSupplierCount > 0) || Boolean(verifiedSupplier);

    const resolveHistoricalReorderNotFound = (): { reasonCode: string; status: ToolBusinessSummary['status']; summary: string } => {
        if (ingredientConfirmedNotFound) {
            return { reasonCode: 'INGREDIENT_NOT_FOUND', status: 'FAILED', summary: 'Không tìm thấy nguyên liệu đang hoạt động' };
        }
        if (ingredientVerifiedActive && suppliersVerified && zeroSuppliersVerifiedInSession) {
            return { reasonCode: 'SUPPLIER_NOT_FOUND', status: 'BLOCKED', summary: 'Thiếu nhà cung cấp đủ điều kiện' };
        }
        if (ingredientVerifiedActive && positiveSuppliersVerifiedInSession) {
            return { reasonCode: 'UNSPECIFIED_REORDER_FAILURE', status: 'FAILED', summary: 'Chưa xác định được nguyên nhân cụ thể' };
        }
        return { reasonCode: 'INSUFFICIENT_TRACE_EVIDENCE', status: 'MISSING_DATA', summary: 'Không đủ bằng chứng xác định nguyên nhân' };
    };

    const toolSummaries: ToolBusinessSummary[] = orderedToolNames.map(toolName => {
        const lastExec = lastExecFor(toolName);
        if (!lastExec) {
            return { toolName, status: 'NOT_EXECUTED', resultSummary: null, reasonCode: null, originalReasonCode: null, evidenceVerified: false };
        }
        const facts = lastExec.rawEvent.d4Step?.businessFacts;
        const origCode = lastExec.rawEvent.code ?? null;
        if (lastExec.event.verifiedRead) {
            let resultSummary: string | null = null;
            let status: ToolBusinessSummary['status'] = 'VERIFIED';
            let reasonCode: string | null = null;
            if (toolName === 'getIngredientAvailability') {
                if (facts && typeof facts.available === 'number' && typeof facts.reserved === 'number' && facts.baseUnit) {
                    resultSummary = `Tồn khả dụng ${fmtNum(facts.available)} ${unitLabel(facts.baseUnit)}, giữ chỗ ${fmtNum(facts.reserved)} ${unitLabel(facts.baseUnit)}`;
                } else if (singlePerception) {
                    resultSummary = `Tồn khả dụng ${fmtNum(singlePerception.availableQuantity)} ${unitLabel(singlePerception.baseUnit)}, giữ chỗ ${fmtNum(singlePerception.reservedQuantity)} ${unitLabel(singlePerception.baseUnit)}`;
                }
            } else if (toolName === 'getIngredientBatches') {
                if (facts && typeof facts.nonEmptyBatchCount === 'number') {
                    resultSummary = `${facts.nonEmptyBatchCount} lô còn hàng`;
                } else if (singlePerception && Array.isArray(singlePerception.lotBreakdown)) {
                    const nonEmpty = singlePerception.lotBreakdown.filter(l => Number(l.quantityRemaining) > 0).length;
                    resultSummary = `${nonEmpty} lô còn hàng`;
                }
            } else if (toolName === 'findIngredientSuppliers') {
                if (recordedSupplierCount !== null) {
                    if (recordedSupplierCount === 0) {
                        resultSummary = '0 nhà cung cấp đủ điều kiện';
                        status = 'MISSING_DATA';
                        reasonCode = 'SUPPLIER_NOT_FOUND';
                    } else {
                        resultSummary = `${recordedSupplierCount} nhà cung cấp đủ điều kiện`;
                    }
                } else if (zeroSuppliersVerifiedInSession) {
                    resultSummary = '0 nhà cung cấp đủ điều kiện';
                    status = 'MISSING_DATA';
                    reasonCode = 'SUPPLIER_NOT_FOUND';
                } else if (verifiedSupplier) {
                    resultSummary = 'Có nhà cung cấp đủ điều kiện';
                }
            } else if (toolName === 'calculateReorderQuantity') {
                if (facts && typeof facts.quantity === 'number' && facts.baseUnit) {
                    if (facts.quantity === 0) {
                        resultSummary = 'Không cần nhập thêm';
                    } else if (typeof facts.packs === 'number' && facts.purchaseUnit) {
                        resultSummary = `Đề xuất nhập ${fmtNum(facts.quantity)} ${unitLabel(facts.baseUnit)} (${facts.packs} ${facts.purchaseUnit})`;
                    } else {
                        resultSummary = `Đề xuất nhập ${fmtNum(facts.quantity)} ${unitLabel(facts.baseUnit)}`;
                    }
                } else if (confirmed && singlePerception) {
                    if (confirmed.shortageBase === '0') {
                        resultSummary = 'Không cần nhập thêm';
                    } else if (confirmed.purchaseBase !== null) {
                        const packPart = confirmed.purchasePacks != null && verifiedSupplier?.purchaseUnit
                            ? ` (${confirmed.purchasePacks} ${verifiedSupplier.purchaseUnit})` : '';
                        resultSummary = `Đề xuất nhập ${fmtNum(confirmed.purchaseBase)} ${unitLabel(singlePerception.baseUnit)}${packPart}`;
                    }
                }
            } else if (toolName === 'getOpenPurchaseRequests') {
                if (facts && typeof facts.openRequestCount === 'number') {
                    resultSummary = `${facts.openRequestCount} yêu cầu nhập đang xử lý`;
                } else if (singlePerception && Array.isArray(singlePerception.outstandingPurchaseRequests)) {
                    resultSummary = `${singlePerception.outstandingPurchaseRequests.length} yêu cầu nhập đang xử lý`;
                }
            } else if (toolName === 'reconcilePurchaseDemand') {
                const dec = verifiedReconciliation?.decision ?? facts?.decision ?? null;
                const decText: Record<string, string> = {
                    KEEP: 'Yêu cầu hiện tại đủ đáp ứng',
                    INCREASE: 'Cần xem xét tăng lượng đặt',
                    DECREASE: 'Cần xem xét giảm lượng đặt',
                    ADMIN_REVIEW: 'Cần quản lý đối chiếu chứng từ'
                };
                if (dec && decText[dec]) resultSummary = decText[dec]!;
            } else if (toolName === 'getProductInventoryEvidence' && singleProduct) {
                resultSummary = `Tồn khả dụng ${fmtNum(singleProduct.usable)} ${singleProduct.unit}, ${singleProduct.batchCount} lô, ${singleProduct.supplierCount} nhà cung cấp`;
            } else if (toolName === 'getPurchaseDraftPlan' && graph.purchasePlan) {
                if (graph.purchasePlan.decision === 'READY' && graph.purchasePlan.plan) {
                    resultSummary = `Đề xuất nhập ${fmtNum(graph.purchasePlan.plan.quantity)} ${graph.purchasePlan.plan.quantityBasis === 'PURCHASE_PACK' ? 'đơn vị mua' : 'đơn vị tồn'}`;
                } else if (graph.purchasePlan.decision === 'EXISTING') {
                    resultSummary = `Đã có ${graph.purchasePlan.requests?.length ?? 1} yêu cầu nhập đang xử lý`;
                } else if (graph.purchasePlan.decision === 'BLOCKED') {
                    status = 'BLOCKED';
                    reasonCode = graph.purchasePlan.reason ?? 'PURCHASE_PLAN_BLOCKED';
                    resultSummary = textFor(graphReasons, reasonCode);
                }
            }
            return { toolName, status, resultSummary, reasonCode, originalReasonCode: origCode, evidenceVerified: true };
        }
        // Failed / blocked execution
        if (toolName === 'calculateReorderQuantity') {
            if (origCode === 'SUPPLIER_NOT_FOUND') {
                return { toolName, status: 'BLOCKED', resultSummary: 'Thiếu nhà cung cấp đủ điều kiện', reasonCode: 'SUPPLIER_NOT_FOUND', originalReasonCode: origCode, evidenceVerified: false };
            }
            if (origCode === 'INGREDIENT_NOT_FOUND') {
                return { toolName, status: 'FAILED', resultSummary: 'Không tìm thấy nguyên liệu đang hoạt động', reasonCode: 'INGREDIENT_NOT_FOUND', originalReasonCode: origCode, evidenceVerified: false };
            }
            if (origCode === 'NOT_FOUND') {
                const resolved = resolveHistoricalReorderNotFound();
                return { toolName, status: resolved.status, resultSummary: resolved.summary, reasonCode: resolved.reasonCode, originalReasonCode: origCode, evidenceVerified: false };
            }
        }
        const failStatus: ToolBusinessSummary['status'] =
            origCode === 'BLOCKED' || origCode === 'FORBIDDEN' || origCode === 'SUPPLIER_NOT_FOUND' || origCode === 'DRAFT_SUPPLIER_MISSING'
                ? 'BLOCKED' : 'FAILED';
        return {
            toolName, status: failStatus,
            resultSummary: textFor(graphReasons, origCode),
            reasonCode: origCode, originalReasonCode: origCode, evidenceVerified: false
        };
    });

    // Explain the actual final business transition, not the final audit node.
    // Old observation-only audits have no terminal code; the recorded node,
    // verified read-only flag and absence of any planning event are sufficient
    // to describe what ran, without attributing an unrecorded business blocker.
    let terminalIndex = -1;
    let heldIndex = -1;
    graph.trace.forEach((event, index) => {
        if (event.node === 'audit') return;
        terminalIndex = index;
        if (events[index]?.state === 'held') heldIndex = index;
    });
    const terminal = graph.trace[terminalIndex];
    const stopIndex = graph.status === 'SUCCEEDED' ? terminalIndex : heldIndex >= 0 ? heldIndex : terminalIndex;
    const stopped = graph.trace[stopIndex];
    const stopEvent = events[stopIndex];
    const readOnlyCompleted = graph.status === 'SUCCEEDED' && graph.readOnly && inventoryVerified &&
        terminal?.status === 'INVENTORY_OBSERVATION_VERIFIED' &&
        !graph.trace.some(event => event.node === 'purchase_planning');
    const rawStopCode = readOnlyCompleted ? 'INVENTORY_READ_ONLY_SCOPE' :
        (stopped?.code ?? graph.reason ?? null);
    const reorderSummary = toolSummaries.find(s => s.toolName === 'calculateReorderQuantity');
    const resolvedStopCode =
        stopped?.tool === 'calculateReorderQuantity' && rawStopCode === 'NOT_FOUND' && reorderSummary?.reasonCode
            ? reorderSummary.reasonCode
            : rawStopCode;
    const stopReason = textFor(graphReasons, resolvedStopCode) ??
        textFor(graphReasons, graph.reason) ??
        (graph.status === 'SUCCEEDED'
            ? 'Đã ghi nhận bước cuối của phiên. Chưa có lý do kết thúc cụ thể trong bằng chứng đã lưu.'
            : 'Chưa xác minh được nguyên nhân cụ thể từ bằng chứng của phiên này.');
    const completion = {
        stage: stopEvent?.title ?? 'Chưa xác định bước kết thúc',
        tool: stopEvent?.tool ?? null,
        reason: stopReason,
        reasonCode: textFor(graphReasons, resolvedStopCode) ? resolvedStopCode : null,
        originalReasonCode: rawStopCode,
        state: (graph.status === 'SUCCEEDED' && !['PURCHASE_PLAN_BLOCKED', 'DRAFT_SUPPLIER_MISSING',
            'DRAFT_SOURCE_CHANGED', 'AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED', 'REQUEST_LIMIT_EXCEEDED',
            'DRAFT_AMOUNT_INVALID', 'DRAFT_PRODUCT_INVALID', 'SUPPLIER_NOT_FOUND'].includes(resolvedStopCode ?? '')
            ? 'completed' : 'held') as 'completed' | 'held'
    };

    // LOG-10: Normalize 10 business vs technical run statuses.
    const llmInterruptedCodes = new Set([
        'PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'PROVIDER_REQUEST_FAILED',
        'LLM_UNAVAILABLE_OR_INVALID', 'LLM_INVALID_RESPONSE', 'NO_TOOL_CALL_RETURNED',
        'LLM_REFUSED', 'LLM_RESPONSE_TRUNCATED', 'INVENTORY_LLM_UNAVAILABLE',
        'INVENTORY_LLM_SELECTION_UNVERIFIED'
    ]);
    const technicalFailureCodes = new Set([
        'BACKEND_FAILURE', 'TIMEOUT', 'INVALID_OUTPUT', 'INVALID_GRAPH_CHECKPOINT',
        'INVALID_INVENTORY_SCOPE', 'INGREDIENT_NOT_FOUND', 'UNSPECIFIED_REORDER_FAILURE',
        'INSUFFICIENT_TRACE_EVIDENCE', 'TOOL_NOT_AVAILABLE', 'FORBIDDEN', 'UNVERIFIED_GRAPH_READ'
    ]);
    const missingSupplierCodes = new Set([
        'SUPPLIER_NOT_FOUND', 'DRAFT_SUPPLIER_MISSING', 'PRODUCT_SUPPLIER_MISSING',
        'NO_SUPPLIER', 'NO_SUPPLIERS_MAPPED', 'SUPPLIERS_INACTIVE'
    ]);
    const missingForecastCodes = new Set([
        'SPARSE_HISTORY_FALLBACK', 'DEMAND_SOURCE_UNVERIFIED', 'DEMAND_RATE_UNCERTAIN',
        'TRUSTED_PROVENANCE_MISSING_OR_STALE', 'PRODUCT_SPARSE_DEMAND', 'D4_CONTEXT_UNVERIFIED'
    ]);
    const existingPrCodes = new Set([
        'EXISTING_PURCHASE_REQUEST', 'ACTIVE_REQUEST_EXISTS',
        'AI_LN_DUPLICATE_VERIFIED_SHORTAGE', 'PRODUCT_OPEN_PURCHASE_REQUEST'
    ]);
    const computeBusinessStatus = (): BusinessRunStatus => {
        if (graph.status === 'DEGRADED_LLM' || llmInterruptedCodes.has(resolvedStopCode ?? '')) {
            return { code: 'LLM_INTERRUPTED', label: 'Phân tích bị gián đoạn', category: 'TECHNICAL' };
        }
        if (readOnlyCompleted) {
            return { code: 'READONLY_COMPLETED', label: 'Đã hoàn thành kiểm tra tồn kho', category: 'BUSINESS' };
        }
        if (graph.d4Recommendation?.status === 'NO_PURCHASE_NEEDED' || resolvedStopCode === 'NO_SHORTAGE' || terminal?.status === 'PURCHASE_NOT_NEEDED') {
            return { code: 'NO_PURCHASE_NEEDED', label: 'Không cần nhập hàng', category: 'BUSINESS' };
        }
        if (missingSupplierCodes.has(resolvedStopCode ?? '')) {
            return { code: 'MISSING_SUPPLIER', label: 'Chưa thể đề xuất nhập hàng', category: 'BUSINESS' };
        }
        if ((verifiedReconciliation && ['INCREASE', 'DECREASE', 'ADMIN_REVIEW'].includes(verifiedReconciliation.decision)) ||
            resolvedStopCode === 'PURCHASE_RECONCILIATION_ADMIN_REVIEW') {
            return { code: 'EXISTING_PR_RECONCILE', label: 'Cần đối chiếu nhu cầu nhập', category: 'BUSINESS' };
        }
        if (verifiedReconciliation?.decision === 'KEEP' || graph.purchasePlan?.decision === 'EXISTING' || existingPrCodes.has(resolvedStopCode ?? '')) {
            return { code: 'EXISTING_PR_SUFFICIENT', label: 'Đã có yêu cầu nhập hàng', category: 'BUSINESS' };
        }
        if (missingForecastCodes.has(resolvedStopCode ?? '')) {
            return { code: 'MISSING_FORECAST_DATA', label: 'Cần bổ sung dữ liệu', category: 'BUSINESS' };
        }
        if (graph.status === 'FAILED' || graph.status === 'CANCELLED' || technicalFailureCodes.has(resolvedStopCode ?? '')) {
            return { code: 'TECHNICAL_FAILURE', label: 'Không thể hoàn tất phân tích', category: 'TECHNICAL' };
        }
        if (graph.purchaseRequestId || graph.purchasePlan?.decision === 'READY' ||
            graph.d4Recommendation?.status === 'REVIEW_CANDIDATE' || resolvedStopCode === 'PURCHASE_PLAN_READY_NO_WRITE') {
            return { code: 'PROPOSAL_CREATED', label: 'Đã đề xuất nhập hàng', category: 'BUSINESS' };
        }
        if (graph.status === 'AWAITING_APPROVAL' || graph.status === 'HELD_POLICY' || graph.d4Recommendation?.status === 'HOLD') {
            return { code: 'AWAITING_ADMIN_REVIEW', label: 'Chờ quản lý xem xét', category: 'BUSINESS' };
        }
        return graph.readOnly
            ? { code: 'READONLY_COMPLETED', label: 'Đã hoàn thành kiểm tra tồn kho', category: 'BUSINESS' }
            : { code: 'PROPOSAL_CREATED', label: 'Đã đề xuất nhập hàng', category: 'BUSINESS' };
    };
    const businessStatus = computeBusinessStatus();

    return {
        graphId: graph.graphId, scanSessionId: graph.scanSessionId, auditId: row.id,
        status: graph.status, recordedAt: row.triggered_at.toISOString(), readOnly: graph.readOnly,
        checkpointDurable: graph.checkpointDurable, replayCached: graph.replayCached === true,
        inventoryObservationOnly: graph.inventoryObservationOnly === true, inventoryVerified,
        completion, businessStatus, toolSummaries,
        ingredientIds: graph.ingredientIds, productIds: graph.productIds,
        productEvidence: (graph.productEvidence ?? []).filter(row => graph.productIds.includes(row.productId)),
        perception: (graph.perception ?? []).filter(p => graph.ingredientIds.includes(p.ingredientId)).map(p => {
            const { lotBreakdown, ...facts } = p;
            return {
                ...facts, batchCount: lotBreakdown?.length ?? null,
                eligibleBatchCount: lotBreakdown?.filter(lot => lot.eligible && Number(lot.quantityRemaining) > 0).length ?? null
            };
        }),
        reason: textFor(graphReasons, resolvedStopCode) ?? textFor(graphReasons, graph.reason) ?? (graph.reason ? 'Cần đối chiếu nguyên nhân trong nhật ký hệ thống.' : null),
        findings: reasons(graph.classifications ?? []), events,
        stockoutBeforeLeadTime: graph.ingredientIds.length === 1 &&
            (graph.classifications ?? []).includes('PROJECTED_STOCKOUT_BEFORE_LEAD_TIME'),
        selectedTool, llmReadVerified, registeredReads: events.filter(e => e.verifiedRead).length,
        planVerified: occurred('d4_planning', 'CONTEXT_PLAN_VERIFIED'),
        evaluated: inventoryVerified || occurred('d4_evaluation', 'EVALUATED_READ_ONLY'),
        decisionRecorded: graph.trace.some(e => e.node === 'd4_recommendation' && ['HUMAN_REVIEW_REQUIRED_NO_WRITE', 'PROPOSAL_SOURCE_HELD', 'VERIFIED_DRAFT_CANDIDATE'].includes(e.status)),
        auditRecorded: occurred('audit', 'CHECKPOINTED'),
        reconciliation: verifiedReconciliation,
        recommendation: graph.d4Recommendation && occurred('d4_evaluation', 'EVALUATED_READ_ONLY') ? {
            status: graph.d4Recommendation.status,
            reasons: reasons(graph.d4Recommendation.reasons), confirmed: graph.d4Recommendation.confirmed,
            reviewWarnings: reasons(graph.d4Recommendation.reviewWarnings ?? []), supplier: verifiedSupplier
        } : null
    };
}
type GraphAuditFilter = { auditIds?: string[]; scanSessionId?: string };
type GraphAuditLoader = (actorId: string, ingredientId?: string, filter?: GraphAuditFilter) => Promise<AgentGraphAuditRow[]>;
const loadGraphAudits: GraphAuditLoader = (actorId, ingredientId, filter) => {
    const targetedLookup = Boolean(filter?.auditIds?.length || filter?.scanSessionId);
    return prisma.agentLog.findMany({
        where: {
            reference_type: 'AgentGraphReadOnly',
            action: { in: graphActions },
            ...(targetedLookup
                ? {
                    OR: [
                        { createdBy: actorId },
                        { createdBy: null, input: { contains: '"executionPrincipal":"SYSTEM_READ_ONLY"' } }
                    ]
                }
                : { createdBy: actorId }),
            ...(filter?.auditIds ? { id: { in: filter.auditIds } } : {}),
            AND: [
                ...(ingredientId ? [{ input: { contains: JSON.stringify(ingredientId) } }] : []),
                ...(filter?.scanSessionId ? [{
                    OR: [
                        { input: { contains: JSON.stringify(filter.scanSessionId) } },
                        ...(isParentManualScan(filter.scanSessionId)
                            ? [{ input: { contains: '"scanSessionId":"' + filter.scanSessionId + '_' } }]
                            : [])
                    ]
                }] : [])
            ]
        },
        select: { id: true, action: true, input: true, output: true, reference_type: true, reference_id: true, createdBy: true, triggered_at: true },
        orderBy: [{ triggered_at: 'desc' }, { id: 'desc' }],
        take: filter?.auditIds?.length ?? (filter?.scanSessionId ? 201 : 30)
    });
};

export type RecoveryGraphLink = { graphId: string; scanSessionId: string };
export type RecoveryGraphAuditResult = {
    recoveryFound?: boolean;
    expectedCount?: number;
    links: RecoveryGraphLink[];
    rows: AgentGraphAuditRow[];
};
export type WorkflowEvidenceSummary = {
    expected: number | null;
    found: number;
    verified: number;
    missing: number | null;
    invalid: number;
    complete: boolean;
};
type RecoveryGraphLoader = (recoveryAuditId: string) => Promise<RecoveryGraphAuditResult>;
const recoveryAuditOutputSchema = z.object({
    runId: z.uuid(),
    items: z.array(z.object({
        scanSessionId: eventSessionRef,
        graphId: graphRef.optional()
    })).max(100)
});
const loadRecoveryGraphAudits: RecoveryGraphLoader = async (recoveryAuditId) => {
    const recovery = await prisma.agentLog.findUnique({
        where: { id: recoveryAuditId },
        select: { id: true, action: true, reference_type: true, reference_id: true, createdBy: true, output: true }
    });
    if (!recovery || recovery.action !== 'AGENT_ALERT_RECOVERY' || recovery.reference_type !== 'RECOVERY' ||
        recovery.createdBy !== null || !recovery.reference_id || typeof recovery.output !== 'string') {
        return { recoveryFound: false, expectedCount: 0, links: [], rows: [] };
    }
    let rawOutput: unknown;
    try { rawOutput = JSON.parse(recovery.output); } catch { return { recoveryFound: false, expectedCount: 0, links: [], rows: [] }; }
    const parsed = recoveryAuditOutputSchema.safeParse(rawOutput);
    if (!parsed.success || parsed.data.runId !== recovery.reference_id) {
        return { recoveryFound: false, expectedCount: 0, links: [], rows: [] };
    }
    const expectedCount = parsed.data.items.length;
    const seen = new Set<string>();
    const links: RecoveryGraphLink[] = [];
    for (const item of parsed.data.items) {
        if (!item.graphId) continue;
        const key = `${item.graphId}:${item.scanSessionId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ graphId: item.graphId, scanSessionId: item.scanSessionId });
    }
    if (!links.length) return { recoveryFound: true, expectedCount, links: [], rows: [] };
    const rows = await prisma.agentLog.findMany({
        where: {
            createdBy: null,
            reference_type: 'AgentGraphReadOnly',
            action: { in: graphActions },
            reference_id: { in: links.map(link => link.graphId) },
            input: { contains: '"executionPrincipal":"SYSTEM_READ_ONLY"' }
        },
        select: { id: true, action: true, input: true, output: true, reference_type: true, reference_id: true, createdBy: true, triggered_at: true },
        orderBy: [{ triggered_at: 'desc' }, { id: 'desc' }],
        take: Math.min(Math.max(links.length * 2, links.length), 200)
    });
    return { recoveryFound: true, expectedCount, links, rows };
};

type PurchaseGraphLoader = (purchaseRequestId: string, auditIds: string[]) => Promise<AgentGraphAuditRow[]>;
// Only expose explicitly requested, verified origins of an existing PR. The
// general actor-owned journal and execution summary remain unchanged.
const loadPurchaseGraphAudits: PurchaseGraphLoader = async (purchaseRequestId, auditIds) => {
    const request = await purchaseRepository.findById(purchaseRequestId);
    if (!request) return [];
    const requested = new Set(auditIds);
    const allowed = [...new Set(resolvePurchaseRequestLineage(request).agentOrigins
        .map(origin => origin.auditId).filter(id => requested.has(id)))];
    if (!allowed.length) return [];
    return prisma.agentLog.findMany({
        where: { id: { in: allowed }, reference_type: 'AgentGraphReadOnly',
            action: { in: ['AGENT_LANGGRAPH_READONLY', 'AGENT_LANGGRAPH_PRODUCT_READONLY'] },
            result: 'SUCCESS', fallback_used: false },
        select: { id: true, action: true, output: true, reference_id: true, createdBy: true, triggered_at: true },
        orderBy: [{ triggered_at: 'desc' }, { id: 'desc' }], take: allowed.length
    });
};

/** Injection is for isolated signed-JWT HTTP contract verification only. */
export function createAgentFrontendSummaryRouter(
    loader: AgentSummaryLoader = loadAgentFrontendExecution,
    authentication: RequestHandler = authenticate,
    graphLoader: GraphAuditLoader = loadGraphAudits,
    purchaseGraphLoader: PurchaseGraphLoader = loadPurchaseGraphAudits,
    recoveryGraphLoader: RecoveryGraphLoader = loadRecoveryGraphAudits
) {
    const router = Router();
    router.get('/workflow-runs', authentication, requireRole(['ADMIN']), asyncHandler(async (req, res) => {
        const actor = (req as AuthenticatedRequest).user;
        if (!actor?.id) throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const filter = ingredientRef.optional().safeParse(req.query.ingredientId);
        if (!filter.success) throw new HttpError(400, 'INVALID_INGREDIENT_ID');
        const auditIds = z.string().max(12100).transform(value => value.split(','))
            .pipe(z.array(runIdSchema).min(1).max(100)).optional().safeParse(req.query.auditIds);
        const scanSession = sessionRef.optional().safeParse(req.query.scanSessionId);
        const purchaseRequest = ingredientRef.optional().safeParse(req.query.purchaseRequestId);
        const recoveryAudit = runIdSchema.optional().safeParse(req.query.recoveryAuditId);
        if (!auditIds.success || !scanSession.success || !purchaseRequest.success || !recoveryAudit.success ||
            (auditIds.data && scanSession.data) ||
            (purchaseRequest.data && (!auditIds.data || filter.data || scanSession.data || recoveryAudit.data)) ||
            (recoveryAudit.data && (auditIds.data || scanSession.data || purchaseRequest.data || filter.data)))
            throw new HttpError(400, 'Phạm vi nhật ký không hợp lệ.');
        const requestedIds = auditIds.data ? [...new Set(auditIds.data)] : undefined;
        let rows: AgentGraphAuditRow[];
        let allowedRecoveryLinkKeys: Set<string> | null = null;
        let allowedRecoveryLinks: RecoveryGraphLink[] = [];
        let recoveryFound = false;
        let recoveryExpectedCount = 0;
        if (purchaseRequest.data && requestedIds) {
            rows = await purchaseGraphLoader(purchaseRequest.data, requestedIds);
        } else if (recoveryAudit.data) {
            const recoveryResult = await recoveryGraphLoader(recoveryAudit.data);
            allowedRecoveryLinks = recoveryResult.links.filter(
                link => graphRef.safeParse(link.graphId).success && eventSessionRef.safeParse(link.scanSessionId).success
            );
            allowedRecoveryLinkKeys = new Set(allowedRecoveryLinks.map(link => `${link.graphId}:${link.scanSessionId}`));
            recoveryFound = recoveryResult.recoveryFound ?? (allowedRecoveryLinks.length > 0 || recoveryResult.rows.length > 0);
            recoveryExpectedCount = Math.max(recoveryResult.expectedCount ?? allowedRecoveryLinks.length, allowedRecoveryLinkKeys.size);
            rows = recoveryResult.rows;
        } else {
            rows = await graphLoader(actor.id, filter.data, { auditIds: requestedIds, scanSessionId: scanSession.data });
        }
        const allowSystemScope = Boolean(!purchaseRequest.data && (requestedIds?.length || scanSession.data || recoveryAudit.data));
        const inSession = (value: string) => !scanSession.data || value === scanSession.data ||
            (isParentManualScan(scanSession.data) && value.startsWith(scanSession.data + '_'));
        const seenRecoveryGraphs = new Set<string>();
        const runs = rows.map(row => purchaseRequest.data
            ? toAgentGraphAuditSummary(row, row.createdBy ?? 'SYSTEM_READ_ONLY', true)
            : toAgentGraphAuditSummary(row, actor.id, { allowVerifiedSystemScope: allowSystemScope }))
            .filter(r => r !== null)
            .filter(run => {
                if (allowedRecoveryLinkKeys) {
                    const key = `${run.graphId}:${run.scanSessionId}`;
                    if (!allowedRecoveryLinkKeys.has(key) || seenRecoveryGraphs.has(key)) return false;
                    seenRecoveryGraphs.add(key);
                    return true;
                }
                return (!filter.data || run.ingredientIds.includes(filter.data)) &&
                    (!requestedIds || requestedIds.includes(run.auditId)) && inSession(run.scanSessionId);
            });
        const found = rows.length;
        const verified = runs.length;
        const invalid = rows.length - runs.length;
        let expected: number | null = null;
        let missing: number | null = null;
        let complete = false;
        if (recoveryAudit.data) {
            if (recoveryFound) {
                expected = recoveryExpectedCount;
                const foundGraphIds = new Set(
                    rows.map(r => r.reference_id).filter((id): id is string => typeof id === 'string')
                );
                const foundLinked = allowedRecoveryLinks.filter(link => foundGraphIds.has(link.graphId)).length;
                missing = Math.max(0, expected - foundLinked);
                complete = expected > 0 && verified === expected && missing === 0 && invalid === 0;
            }
        } else if (requestedIds) {
            expected = requestedIds.length;
            const foundRequestedIds = new Set(rows.map(r => r.id).filter(id => requestedIds.includes(id)));
            missing = Math.max(0, expected - foundRequestedIds.size);
            complete = expected > 0 && verified === expected && missing === 0 && invalid === 0;
        } else if (scanSession.data && !isParentManualScan(scanSession.data)) {
            expected = 1;
            missing = found === 0 ? 1 : 0;
            complete = verified >= 1 && missing === 0 && invalid === 0;
        } else {
            complete = verified > 0 && invalid === 0;
        }
        const evidenceSummary: WorkflowEvidenceSummary = { expected, found, verified, missing, invalid, complete };
        const ids = [...new Set(runs.flatMap(run => run.ingredientIds))];
        const ingredients = ids.length ? await prisma.ingredient.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
        const names = new Map(ingredients.map(ingredient => [ingredient.id, ingredient.name]));
        const productIds = [...new Set(runs.flatMap(run => run.productIds))];
        const products = productIds.length ? await prisma.product.findMany({
            where: { id: { in: productIds } }, select: { id: true, name: true }
        }) : [];
        const productNames = new Map(products.map(product => [product.id, product.name]));
        const supplierIds = [...new Set(runs.flatMap(run => run.recommendation?.supplier ? [run.recommendation.supplier.supplierId] : []))];
        const suppliers = supplierIds.length ? await prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } }) : [];
        const supplierNames = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));
        const responseMessage = purchaseRequest.data
            ? (complete ? 'Nhật ký phân tích đã xác minh của yêu cầu mua hàng.' : 'Kết quả đối chiếu bằng chứng của yêu cầu mua hàng chưa đầy đủ.')
            : recoveryAudit.data
                ? (complete ? 'Nhật ký phân tích đã xác minh đầy đủ của phiên khôi phục.' : 'Kết quả đối chiếu bằng chứng của phiên khôi phục chưa đầy đủ.')
                : 'Nhật ký phân tích đã lưu của tài khoản hiện tại.';
        sendSuccess(res, 200, responseMessage, {
            runs: runs.map(run => ({
                ...run, ingredients: run.ingredientIds.map(id => ({ id, name: names.get(id) ?? null })),
                products: run.productIds.map(id => ({ id, name: productNames.get(id) ?? null })),
                recommendation: run.recommendation ? {
                    ...run.recommendation, supplier: run.recommendation.supplier ?
                        { ...run.recommendation.supplier, name: supplierNames.get(run.recommendation.supplier.supplierId) ?? null } : null
                } : null
            })),
            omitted: rows.length - runs.length,
            evidenceSummary
        });
    }));
    router.post('/workflow-verification', authentication, requireRole(['ADMIN']), asyncHandler(async (req, res) => {
        const actor = (req as AuthenticatedRequest).user;
        const parsed = z.strictObject({ ingredientId: ingredientRef }).safeParse(req.body);
        if (!parsed.success) throw new HttpError(400, 'INVALID_INGREDIENT_ID');
        if (!actor?.id) throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const result = z.object({
            state: z.enum(['MODE_UNAVAILABLE', 'DISABLED', 'BUSY', 'COOLDOWN', 'RECORDED', 'NO_EVIDENCE', 'UNCONFIRMED']),
            scanSessionId: manualSessionRef.optional(), graphId: graphRef.optional(), cooldownRemainingSeconds: z.number().int().positive().optional()
        })
            .safeParse(await startWorkflowVerificationViaAgentService(parsed.data.ingredientId, actor.id));
        sendSuccess(res, 200, 'Đã tiếp nhận kết quả kiểm tra.', result.success ? result.data : { state: 'UNCONFIRMED' });
    }));
    router.get('/executions/:runId/summary', authentication, requireRole(['ADMIN']), asyncHandler(async (req, res) => {
        const parsed = runIdSchema.safeParse(req.params.runId);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_RUN_ID', 'INVALID_AGENT_RUN_ID');
        const execution = await loader(parsed.data);
        // Do not expose another ADMIN's run or anonymous/system-owned state.
        // Return the same 404 for missing and foreign run IDs to prevent enumeration.
        const actor = (req as AuthenticatedRequest).user;
        if (!execution || !actor?.id || execution.triggeredBy !== actor.id) {
            await recordBackendDenial(req, 'RESOURCE_SCOPE_DENIED', actor?.id);
            throw new HttpError(404, 'AGENT_EXECUTION_NOT_FOUND', 'AGENT_EXECUTION_NOT_FOUND');
        }
        sendSuccess(res, 200, 'Đã lấy trạng thái thực thi Agent (chỉ đọc).',
            toAgentFrontendExecutionSummary(execution));
    }));
    return router;
}
