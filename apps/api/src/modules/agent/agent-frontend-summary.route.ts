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

// Historical Graph evidence, separate from AgentExecution. The server checks
// ownership and lineage before projecting only allowlisted business facts.
const graphRef = z.string().regex(/^[a-f0-9]{64}$/);
const sessionRef = z.string().regex(/^scan_[0-9]+_[a-z0-9]+$/).max(100);
const ingredientRef = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
const quantity = z.string().regex(/^\d{1,16}(\.\d{1,6})?$/);
const graphStatuses = z.enum(['RUNNING', 'AWAITING_APPROVAL', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'UNKNOWN', 'DEGRADED_LLM', 'HELD_POLICY']);
const graphActions = ['AGENT_LANGGRAPH_READONLY', 'AGENT_LANGGRAPH_READONLY_HELD', 'AGENT_LANGGRAPH_PURCHASING', 'AGENT_LANGGRAPH_PURCHASING_PENDING_OR_HELD'];
const graphTools: Record<string, string> = {
    getIngredientAvailability: 'Kiểm tra lượng tồn kho', getIngredientBatches: 'Kiểm tra các lô nguyên liệu',
    findIngredientSuppliers: 'Tìm nhà cung cấp', calculateReorderQuantity: 'Tính nhu cầu nhập bổ sung',
    getStocktakeStatus: 'Kiểm tra tình trạng kiểm kê', getInboundPurchaseOrder: 'Kiểm tra hàng đang về',
    getRecipeRequirements: 'Kiểm tra định lượng pha chế', getSalesHistory: 'Kiểm tra lịch sử bán hàng',
    estimatePurchaseCost: 'Ước tính chi phí nhập hàng',
    getOpenPurchaseRequests: 'Kiểm tra yêu cầu nhập đang mở',
    reconcilePurchaseDemand: 'Đối chiếu nhu cầu nhập hàng',
};
const graphReasons: Record<string, string> = {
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
    DEMAND_SOURCE_UNVERIFIED: 'Nguồn dữ liệu tiêu thụ chưa được xác minh.',
    SUPPLIER_LEAD_TIME_UNVERIFIED: 'Chưa xác minh thời gian giao hàng của nhà cung cấp.',
    TRUSTED_PROVENANCE_MISSING_OR_STALE: 'Thiếu dữ liệu nguồn đáng tin cậy hoặc dữ liệu đã cũ.',
    SUPPLIER_READ_UNVERIFIED: 'Chưa xác minh được thông tin nhà cung cấp.',
    REORDER_READ_UNVERIFIED: 'Chưa xác minh được số lượng nhập bổ sung.',
    EXISTING_PURCHASE_REQUEST: 'Đã có yêu cầu nhập hàng đang xử lý.',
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
};
const textFor = (dictionary: Record<string, string>, value: unknown) =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(dictionary, value) ? dictionary[value]! : null;
const eventSchema = z.object({
    node: z.string(), status: z.string(), at: z.iso.datetime(), code: z.string().optional(), tool: z.string().optional(),
    d4Plan: z.object({ steps: z.array(z.object({ tool: z.string() })).max(10) }).optional().catch(undefined),
    d4Step: z.object({ tool: z.string(), attempt: z.number().int().min(1).max(2),
        evidence: z.object({ validated: z.boolean(), mode: z.string(), status: z.string(),
            durationMs: z.number().finite().nonnegative() }) }).optional().catch(undefined),
});
const graphAuditSchema = z.object({
    graphId: graphRef, requestId: z.uuid(), scanSessionId: sessionRef, source: z.literal('LANGGRAPH_STATEGRAPH'),
    status: graphStatuses, readOnly: z.boolean(), checkpointDurable: z.boolean(), auditDurable: z.literal(true),
    replayCached: z.boolean().optional(), reason: z.string().optional(), ingredientIds: z.array(ingredientRef).min(1).max(4),
    trace: z.array(eventSchema).max(1000), classifications: z.array(z.string()).max(150).optional().catch(undefined),
    perception: z.array(z.object({ ingredientId: ingredientRef, dataQualityStatus: z.literal('VERIFIED'),
        baseUnit: z.enum(['ml', 'g', 'piece']), physicalQuantity: quantity, reservedQuantity: quantity,
        availableQuantity: quantity, thresholdQuantity: quantity })).max(4).optional().catch(undefined),
    d4Recommendation: z.object({ status: z.enum(['HOLD', 'NO_PURCHASE_NEEDED', 'REVIEW_CANDIDATE']),
        reasons: z.array(z.string()).max(100), confirmed: z.object({ stockBase: quantity, targetBase: quantity,
            shortageBase: quantity, purchaseBase: quantity.nullable() }).nullable() }).optional().catch(undefined),
});
const eventDescriptions: Record<string, [string, string, 'recorded' | 'held' | 'verified']> = {
    'intake:AUTHORIZED': ['Tiếp nhận', 'Đã xác minh quyền thực hiện nhiệm vụ.', 'verified'],
    'intake:DENIED': ['Tiếp nhận', 'Yêu cầu không được cấp quyền.', 'held'],
    'data_collector:READ_VERIFIED': ['Thu thập dữ liệu', 'Đã đọc và kiểm tra cấu trúc dữ liệu tồn kho.', 'verified'],
    'data_collector:READ_REJECTED': ['Thu thập dữ liệu', 'Chưa xác minh được dữ liệu tồn kho.', 'held'],
    'perception_collection:LOT_AWARE_READ_VERIFIED': ['Nhận thức', 'Đã đối chiếu lượng tồn, lô nguyên liệu và phiên bản nguồn.', 'verified'],
    'perception_collection:PERCEPTION_REJECTED': ['Nhận thức', 'Dữ liệu nhận thức chưa hợp lệ.', 'held'],
    'inventory_analysis:ANALYSIS_VERIFIED': ['Phân tích ban đầu', 'Đã kiểm tra mức tồn với nhu cầu bổ sung ban đầu.', 'verified'],
    'inventory_analysis:ANALYSIS_REJECTED': ['Phân tích ban đầu', 'Chưa xác minh được kết quả phân tích tồn kho.', 'held'],
    'backend_demand_risk:BACKEND_READ_REVIEW_ONLY': ['Đọc dữ liệu nghiệp vụ', 'Đã tiếp nhận thông tin rủi ro từ hệ thống nghiệp vụ.', 'recorded'],
    'backend_demand_risk:POLICY_HOLD': ['Kiểm tra rủi ro', 'Cần xem xét điều kiện nghiệp vụ trước khi tiếp tục.', 'held'],
    'backend_demand_risk:BACKEND_READ_FAILED': ['Đọc dữ liệu nghiệp vụ', 'Chưa xác minh được dữ liệu rủi ro.', 'held'],
    'd4_planning:CONTEXT_PLAN_VERIFIED': ['Lập kế hoạch', 'Đã xác minh kế hoạch truy vấn trong phạm vi được cấp quyền.', 'verified'],
    'd4_planning:LLM_READ_SELECTION_VERIFIED': ['Mô hình AI chọn công cụ', 'Đã nhận và kiểm tra lựa chọn công cụ của mô hình AI.', 'verified'],
    'd4_planning:PLANNING_HELD': ['Lập kế hoạch và chọn công cụ', 'Phiên phân tích tạm dừng trước khi thực thi công cụ.', 'held'],
    'd4_tool_selection:DYNAMIC_SELECTED': ['Kiểm tra quyền công cụ', 'Đã chọn công cụ chỉ đọc phù hợp với kế hoạch.', 'verified'],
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
    'd4_recommendation:HUMAN_REVIEW_REQUIRED_NO_WRITE': ['Quyết định', 'Chuyển kết quả để người quản lý xem xét; không tự thực hiện mua hàng.', 'held'],
    'd4_recommendation:PROPOSAL_SOURCE_HELD': ['Quyết định', 'Chưa đủ căn cứ lập đề xuất mua hàng.', 'held'],
    'd4_recommendation:VERIFIED_DRAFT_CANDIDATE': ['Quyết định', 'Đã ghi nhận phương án đủ điều kiện xem xét lập đề xuất.', 'recorded'],
    'audit:CHECKPOINTED': ['Lưu nhật ký', 'Đã ghi nhận bước lưu tiến trình.', 'recorded'],
};
export type AgentGraphAuditRow = { id: string; action: string; output: string | null; reference_id: string | null;
    createdBy: string | null; triggered_at: Date };
export function toAgentGraphAuditSummary(row: AgentGraphAuditRow, actorId: string) {
    if (row.createdBy !== actorId || !graphActions.includes(row.action)) return null;
    let raw: unknown;
    try { raw = JSON.parse(row.output ?? 'null'); } catch { return null; }
    const parsed = graphAuditSchema.safeParse(raw);
    if (!parsed.success) return null;
    const graph = parsed.data;
    const hash = (parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    if (row.reference_id !== graph.graphId || hash([actorId, graph.requestId]) !== graph.graphId) return null;
    if (graph.checkpointDurable) {
        const h = hash([actorId, graph.scanSessionId]);
        const requestId = [h.slice(0, 8), h.slice(8, 12), '5' + h.slice(13, 16),
            ((parseInt(h[16]!, 16) & 3) | 8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join('-');
        if (graph.requestId !== requestId) return null;
    }
    const events = graph.trace.map((event, i) => {
        const key = event.node + ':' + event.status;
        const known = Object.prototype.hasOwnProperty.call(eventDescriptions, key) ? eventDescriptions[key] : undefined;
        const tool = textFor(graphTools, event.tool);
        const proof = event.d4Step;
        const verifiedRead = key === 'd4_registry_execution:REGISTERED_READ_VERIFIED' && !!tool &&
            !!proof && proof.tool === event.tool && proof.evidence.validated === true && proof.evidence.mode === 'BACKEND' && proof.evidence.status === 'SUCCEEDED';
        return { order: i + 1, at: event.at, title: known?.[0] ?? 'Bước xử lý khác',
            description: verifiedRead ? 'Công cụ đã trả dữ liệu nghiệp vụ hợp lệ và được kiểm tra.' : known?.[1] ?? 'Đã ghi nhận sự kiện; chưa có diễn giải được xác minh.',
            state: verifiedRead ? 'verified' as const : known?.[2] ?? 'recorded' as const,
            tool, reason: textFor(graphReasons, event.code), attempt: proof?.attempt ?? null,
            plannedTools: (event.d4Plan?.steps ?? []).map(step => textFor(graphTools, step.tool)).filter((name): name is string => name !== null),
            durationMs: proof?.evidence.durationMs ?? null, verifiedRead };
    });
    const occurred = (node: string, status: string) => graph.trace.some(e => e.node === node && e.status === status);
    const selected = graph.trace.find(e => e.node === 'd4_planning' && e.status === 'LLM_READ_SELECTION_VERIFIED');
    const selectedTool = textFor(graphTools, selected?.tool);
    const llmReadVerified = !!selectedTool && events.some((event, i) => event.verifiedRead &&
        graph.trace[i]?.tool === selected?.tool && graph.trace.indexOf(selected!) < i);
    const reasons = (values: string[]) => [...new Set(values.map(v => textFor(graphReasons, v) ?? 'Có điều kiện nghiệp vụ cần đối chiếu thêm.'))];
    return { graphId: graph.graphId, scanSessionId: graph.scanSessionId, auditId: row.id,
        status: graph.status, recordedAt: row.triggered_at.toISOString(), readOnly: graph.readOnly,
        checkpointDurable: graph.checkpointDurable, replayCached: graph.replayCached === true,
        ingredientIds: graph.ingredientIds, perception: (graph.perception ?? []).filter(p => graph.ingredientIds.includes(p.ingredientId)),
        reason: textFor(graphReasons, graph.reason) ?? (graph.reason ? 'Cần đối chiếu nguyên nhân trong nhật ký hệ thống.' : null),
        findings: reasons(graph.classifications ?? []), events,
        selectedTool, llmReadVerified, registeredReads: events.filter(e => e.verifiedRead).length,
        planVerified: occurred('d4_planning', 'CONTEXT_PLAN_VERIFIED'),
        evaluated: occurred('d4_evaluation', 'EVALUATED_READ_ONLY'),
        decisionRecorded: graph.trace.some(e => e.node === 'd4_recommendation' && ['HUMAN_REVIEW_REQUIRED_NO_WRITE', 'PROPOSAL_SOURCE_HELD', 'VERIFIED_DRAFT_CANDIDATE'].includes(e.status)),
        auditRecorded: occurred('audit', 'CHECKPOINTED'),
        recommendation: graph.d4Recommendation && occurred('d4_evaluation', 'EVALUATED_READ_ONLY') ? { status: graph.d4Recommendation.status,
            reasons: reasons(graph.d4Recommendation.reasons), confirmed: graph.d4Recommendation.confirmed } : null };
}
type GraphAuditLoader = (actorId: string) => Promise<AgentGraphAuditRow[]>;
const loadGraphAudits: GraphAuditLoader = actorId => prisma.agentLog.findMany({
    where: { createdBy: actorId, reference_type: 'AgentGraphReadOnly', action: { in: graphActions } },
    select: { id: true, action: true, output: true, reference_id: true, createdBy: true, triggered_at: true },
    orderBy: [{ triggered_at: 'desc' }, { id: 'desc' }], take: 30
});

/** Injection is for isolated signed-JWT HTTP contract verification only. */
export function createAgentFrontendSummaryRouter(
    loader: AgentSummaryLoader = loadAgentFrontendExecution,
    authentication: RequestHandler = authenticate,
    graphLoader: GraphAuditLoader = loadGraphAudits
) {
    const router = Router();
    router.get('/workflow-runs', authentication, requireRole(['ADMIN']), asyncHandler(async (req, res) => {
        const actor = (req as AuthenticatedRequest).user;
        if (!actor?.id) throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const rows = await graphLoader(actor.id);
        const runs = rows.map(row => toAgentGraphAuditSummary(row, actor.id)).filter(r => r !== null);
        const ids = [...new Set(runs.flatMap(run => run.ingredientIds))];
        const ingredients = ids.length ? await prisma.ingredient.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
        const names = new Map(ingredients.map(ingredient => [ingredient.id, ingredient.name]));
        sendSuccess(res, 200, 'Nhật ký phân tích đã lưu của tài khoản hiện tại.', {
            runs: runs.map(run => ({ ...run, ingredients: run.ingredientIds.map(id => ({ id, name: names.get(id) ?? null })) })),
            omitted: rows.length - runs.length
        });
    }));
    router.post('/workflow-verification', authentication, requireRole(['ADMIN']), asyncHandler(async (req, res) => {
        const actor = (req as AuthenticatedRequest).user;
        const parsed = z.strictObject({ ingredientId: ingredientRef }).safeParse(req.body);
        if (!parsed.success) throw new HttpError(400, 'INVALID_INGREDIENT_ID');
        if (!actor?.id) throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const result = z.object({ state: z.enum(['MODE_UNAVAILABLE', 'DISABLED', 'BUSY', 'COOLDOWN', 'RECORDED', 'NO_EVIDENCE', 'UNCONFIRMED']),
            scanSessionId: sessionRef.optional(), graphId: graphRef.optional(), cooldownRemainingSeconds: z.number().int().positive().optional() })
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
