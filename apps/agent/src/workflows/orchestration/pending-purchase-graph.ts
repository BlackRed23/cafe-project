import { createHash, randomUUID } from 'node:crypto';
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import { prisma, isInventoryAlertClaimCurrent } from '@cafe-project/database';
import { requireAgentUser, requireInternalSecret } from '../../internal-auth';
import { backendReadBaseUrl } from '../../integrations/backend/demand-risk';
import { restrictedReadIdentity, restrictedReadToken, requireRestrictedReadScope,
    requireRestrictedProductReadScope } from '../../integrations/backend/restricted-read-identity';
import { selectNativePendingDraft } from '../../integrations/llm/native-tool-planner';
import { PENDING_DRAFT_ACTION_CONTRACT, pendingDraftActionInput, pendingDraftActionOutput,
    type PurchaseDraftPlan, type PendingDraftActionResult } from '../../tools/contracts/tool-contracts';
import { createToolRegistry } from '../../tools/registry/tool-registry';
import { PostgresAgentRepository } from '../../repositories/postgres-agent.repository';
import { agentRepository } from '../../repositories/agent.repository';
import type { AgentGraphEvent } from './agent-langgraph';

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tool = PENDING_DRAFT_ACTION_CONTRACT;
const reasons: Record<string, string> = {
    NO_SHORTAGE: 'Tồn khả dụng không thấp hơn ngưỡng tối thiểu.',
    ACTIVE_REQUEST_EXISTS: 'Đã có yêu cầu nhập đang xử lý; không tạo trùng.',
    DRAFT_SUPPLIER_MISSING: 'Chưa có nhà cung cấp đang hoạt động cho mặt hàng.',
    DRAFT_SUPPLIER_TERMS_INVALID: 'Giá, MOQ hoặc quy cách nhà cung cấp không hợp lệ. Kiểm tra liên kết nhà cung cấp.',
    DRAFT_DEMAND_HISTORY_UNVERIFIED: 'Lịch sử tiêu hao chưa đủ bằng chứng để tính nhu cầu nhập.',
    DRAFT_SUPPLIER_CAPACITY: 'Nhà cung cấp chưa đáp ứng số lượng cần nhập.',
    DRAFT_SHELF_LIFE_RISK: 'Lượng nhập có nguy cơ không dùng hết trước hạn sử dụng.',
    AI_LN_DUPLICATE_VERIFIED_SHORTAGE: 'Đã có yêu cầu hoặc đơn mua đang xử lý; không tạo trùng.',
    AI_LN_SHORTAGE_SOURCE_REVIEW_REQUIRED: 'Cần đối chiếu tồn kho, kiểm kê và hàng đang về trước khi lập yêu cầu.',
    DRAFT_SOURCE_CHANGED: 'Tồn kho hoặc điều kiện cung cấp đã thay đổi; cần quét lại.',
    SNAPSHOT_CHANGED: 'Dữ liệu tồn kho hoặc báo giá liên tục thay đổi khi xác nhận; đã tạm giữ để tránh lập PR sai số liệu.',
    IDEMPOTENCY_CONFLICT: 'Khóa idempotency đã được dùng cho nội dung PR khác.',
    GRAPH_EVIDENCE_STALE: 'Bằng chứng phân tích đã hết thời hạn; cần quét lại.',
    DRAFT_AMOUNT_INVALID: 'Số lượng hoặc giá trị yêu cầu vượt giới hạn hợp lệ.',
    REQUEST_LIMIT_EXCEEDED: 'Quá nhiều yêu cầu đang xử lý để đối chiếu an toàn.',
    DRAFT_PRODUCT_INVALID: 'Sản phẩm không còn đủ điều kiện nhập hàng.',
    AI_DISABLED: 'AI Agent đang tắt.',
    AUTO_PENDING_PR_DISABLED: 'Chưa bật quyền tạo yêu cầu nhập chờ duyệt cho AI Agent.',
    FORBIDDEN: 'Không đủ quyền tạo yêu cầu nhập.',
    PROVIDER_TIMEOUT: 'Mô hình AI quá thời gian phản hồi khi chọn công cụ mua hàng.',
    PROVIDER_UNAVAILABLE: 'Dịch vụ mô hình AI tạm thời không khả dụng.',
    PROVIDER_REQUEST_FAILED: 'Không nhận được phản hồi hợp lệ từ mô hình AI.',
    LLM_READ_SELECTION_DENIED: 'Mô hình AI chưa trả về lời gọi tạo yêu cầu hợp lệ.',
    INVENTORY_LLM_UNAVAILABLE: 'Chưa cấu hình đầy đủ mô hình lựa chọn công cụ AI.',
    GRAPH_EVIDENCE_UNVERIFIED: 'Bằng chứng phân tích chưa đủ để lập yêu cầu.',
    GRAPH_CHECKPOINT_INVALID: 'Không xác minh được dữ liệu lưu tiến trình.',
    GRAPH_ANALYSIS_INCOMPLETE: 'Chưa đủ bằng chứng đọc tồn kho và lập kế hoạch nhập.',
    DRAFT_ACTION_UNVERIFIED: 'Chưa xác minh được lời gọi tạo yêu cầu nhập của LLM.',
    DRAFT_VERIFICATION_UNCONFIRMED: 'Chưa xác nhận được kết quả giao dịch. Kiểm tra yêu cầu nhập và nhật ký, không tự thử lại.',
    PURCHASE_PLAN_UNVERIFIED: 'Chưa xác minh được kế hoạch nhập hàng.',
    SCAN_TIME_BUDGET: 'Phiên quét đã gần giới hạn thời gian; chưa thực hiện tạo yêu cầu.',
    INVALID_OUTPUT: 'Kết quả công cụ tạo yêu cầu không đúng hợp đồng.',
    TIMEOUT: 'Công cụ quá thời gian phản hồi; chưa xác nhận được kết quả.',
    BACKEND_FAILURE: 'Không xác nhận được kết quả từ Backend.'
};
const safeReason = (value: unknown) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(reasons, value)
    ? value : 'PURCHASE_PLAN_UNVERIFIED';
export const pendingPurchaseReason = (code: unknown) => reasons[safeReason(code)]!;
export type PurchaseScanOutcome = {
    state: 'NOT_NEEDED' | 'CREATED' | 'EXISTS' | 'BLOCKED' | 'UNCONFIRMED';
    reasonCode?: string; reason?: string; actionGraphId?: string;
    request?: PendingDraftActionResult;
    requests?: PurchaseDraftPlan['requests'];
    review?: PurchaseDraftPlan['review'];
};
const stopped = (state: 'BLOCKED' | 'UNCONFIRMED', code: string): PurchaseScanOutcome =>
    ({ state, reasonCode: code, reason: pendingPurchaseReason(code) });
const ActionState = Annotation.Root({
    outcome: Annotation<PurchaseScanOutcome | undefined>(),
    response: Annotation<PendingDraftActionResult | undefined>(),
    dispatchCode: Annotation<string | undefined>(),
});

/** The durable read Graph is completed first. This separate, linked LangGraph
 * continuation grants exactly one PENDING draft invocation, never approval or
 * other WRITE tools. Backend owns the transaction and verifies both checkpoints. */
export async function runPendingPurchaseGraph(actorId: string, source: {
    graphId: string; scanSessionId: string; auditId: string; plan: PurchaseDraftPlan;
}): Promise<PurchaseScanOutcome> {
    const { plan } = source;
    const system = actorId === 'SYSTEM_READ_ONLY';
    if (plan.decision === 'EXISTING') return { state: 'EXISTS', reasonCode: 'ACTIVE_REQUEST_EXISTS',
        reason: plan.review?.message ?? pendingPurchaseReason('ACTIVE_REQUEST_EXISTS'), requests: plan.requests, review: plan.review };
    if (plan.decision !== 'READY' || !plan.plan) return stopped('BLOCKED', safeReason(plan.reason));
    const terms = plan.plan;
    const requestId = randomUUID();
    const actionGraphId = sha([actorId, requestId]);
    const input = pendingDraftActionInput.parse({ auditId: source.auditId, itemType: plan.itemType,
        itemId: plan.itemId, planHash: terms.planHash, actionGraphId });
    const inputHash = sha([actorId, source.graphId,
        [input.itemType, input.itemId, input.auditId, input.planHash, input.actionGraphId]]);
    const store = await PostgresAgentRepository.forGraph(prisma,
        process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1', actionGraphId);
    const demandSourceKey = 'agent-draft:' + sha([source.graphId, plan.itemType, plan.itemId]);
    const trace = async (event: Omit<AgentGraphEvent, 'at'>) => {
        const entry: AgentGraphEvent = { ...event, at: new Date().toISOString() };
        await store.atomic(state => {
            const run = state.graphRuns?.[actionGraphId];
            if (!run || run.actorId !== actorId || run.inputHash !== inputHash || run.status !== 'RUNNING')
                throw new Error('GRAPH_CHECKPOINT_INVALID');
            run.trace.push(entry);
            run.updatedAt = entry.at;
        });
        console.info('[AgentGraph]', JSON.stringify({ graphId: actionGraphId, parentGraphId: source.graphId,
            scanSessionId: source.scanSessionId, node: event.node, next: event.edge,
            status: event.status, code: event.code, tool: event.tool, recordedAt: entry.at }));
    };
    let stage = 'pending_draft_intake';
    let dispatched = false;
    let backendCode: string | undefined;
    let initialized = false;
    const authorize = async () => {
        if (system) {
            const identity = restrictedReadIdentity();
            if (!identity?.alertAttempt || identity.scanSessionId !== source.scanSessionId ||
                !restrictedReadToken()) throw new Error('FORBIDDEN');
            if (plan.itemType === 'PRODUCT') requireRestrictedProductReadScope(actorId, plan.itemId);
            else requireRestrictedReadScope(actorId, plan.itemId);
            if (!await isInventoryAlertClaimCurrent(prisma, plan.itemType, plan.itemId, identity.alertAttempt))
                throw new Error('DRAFT_SOURCE_CHANGED');
        } else await requireAgentUser(actorId, ['ADMIN']);
        if (process.env.AGENT_AUTO_PENDING_PR !== 'YES') throw new Error('AUTO_PENDING_PR_DISABLED');
        if (process.env.AGENT_GRAPH_PG_READONLY !== 'YES' || process.env.AGENT_GRAPH_LLM_READ_PLANNER !== 'YES')
            throw new Error('GRAPH_EVIDENCE_UNVERIFIED');
        if ((await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
            throw new Error('AI_DISABLED');
    };
    const registry = createToolRegistry({
        authorize: async (actor, permission) => {
            if (actor !== actorId || permission !== tool.permission) throw Object.assign(new Error('FORBIDDEN'), { statusCode: 403 });
            await authorize();
        }
    }, 'BACKEND', {
        actorId, input,
        execute: async (args, actor) => {
            const url = new URL('/api/agent/internal/pending-purchase-requests', backendReadBaseUrl());
            const response = await fetch(url, { method: 'POST', redirect: 'error',
                signal: AbortSignal.timeout(22000),
                headers: { 'x-agent-internal-token': requireInternalSecret(), 'Content-Type': 'application/json',
                    ...(system ? { 'x-agent-read-attestation': restrictedReadToken()! } : {}) },
                body: JSON.stringify({ actorId: actor, ...args }) });
            const data = await response.json() as { success?: unknown; data?: unknown; code?: unknown };
            if (!response.ok || data.success !== true) {
                backendCode = typeof data.code === 'string' && Object.prototype.hasOwnProperty.call(reasons, data.code)
                    ? data.code : response.status === 403 ? 'FORBIDDEN' : 'BACKEND_FAILURE';
                throw Object.assign(new Error(backendCode), { statusCode: response.status });
            }
            return data.data;
        }
    });
    const verify = async (response?: PendingDraftActionResult) => {
        const row = await prisma.purchaseRequest.findUnique({ where: { demandSourceKey },
            select: { id: true, requestNumber: true, status: true, requestedBy: true, aiGenerated: true,
                supplierId: true, supplier: { select: { name: true } }, approvedBy: true, approvedAt: true,
                items: { select: { ingredientId: true, productId: true, quantity: true, unitPrice: true } } } });
        if (!row || !row.aiGenerated || row.requestedBy !== null || row.status !== 'PENDING' ||
            row.approvedBy !== null || row.approvedAt !== null || row.supplierId !== terms.supplierId || !row.supplier || row.items.length !== 1)
            return undefined;
        const item = row.items[0]!;
        if ((plan.itemType === 'INGREDIENT' ? item.ingredientId : item.productId) !== plan.itemId ||
            item.quantity !== terms.quantity || item.unitPrice?.toFixed(2) !== terms.unitPrice ||
            response && (response.purchaseRequestId !== row.id || response.requestNumber !== row.requestNumber ||
                response.requestStatus !== row.status || response.supplierId !== row.supplierId ||
                response.quantity !== item.quantity || response.unitPrice !== terms.unitPrice))
            return undefined;
        // Reconcile an uncertain HTTP response only against the committed PR
        // and its transaction-owned audit, never resend the POST.
        const audit = await prisma.agentLog.findFirst({ where: { action: 'AGENT_PENDING_PR_CREATED',
            result: 'SUCCESS', createdBy: system ? null : actorId, reference_type: 'PurchaseRequest', reference_id: row.id,
            input: { contains: JSON.stringify(actionGraphId) } }, select: { input: true } });
        if (!audit) return undefined;
        const lineage = JSON.parse(audit.input || '{}');
        if (lineage.graphId !== source.graphId || lineage.actionGraphId !== actionGraphId ||
            lineage.auditId !== source.auditId || lineage.itemId !== plan.itemId || lineage.executionPrincipal !== actorId)
            return undefined;
        if (system && lineage.alertAttempt !== restrictedReadIdentity()?.alertAttempt) return undefined;
        return pendingDraftActionOutput.parse({ status: response?.status ?? 'CREATED',
            purchaseRequestId: row.id, requestNumber: row.requestNumber, requestStatus: row.status,
            supplierId: row.supplierId, supplierName: row.supplier.name, quantity: item.quantity,
            unitPrice: terms.unitPrice, message: 'Đã xác nhận yêu cầu nhập chờ duyệt trong PostgreSQL.' });
    };
    try {
        const now = new Date().toISOString();
        await store.atomic(state => {
            const read = state.graphRuns?.[source.graphId];
            if (!read || read.actorId !== actorId || read.status !== 'SUCCEEDED')
                throw new Error('GRAPH_EVIDENCE_UNVERIFIED');
            state.graphRuns ??= {};
            if (state.graphRuns[actionGraphId]) throw new Error('GRAPH_CHECKPOINT_INVALID');
            state.graphRuns[actionGraphId] = { requestId, actorId, inputHash, status: 'RUNNING',
                trace: [], startedAt: now, updatedAt: now };
        });
        initialized = true;
        const graph = new StateGraph(ActionState)
            .addNode('pending_draft_intake', async () => {
                stage = 'pending_draft_intake';
                await authorize();
                await trace({ node: stage, edge: 'pending_draft_selection', status: 'AUTHORIZED' });
                return {};
            })
            .addNode('pending_draft_selection', async () => {
                stage = 'pending_draft_selection';
                const proof = await selectNativePendingDraft(input, process.env, terms);
                await trace({ node: stage, edge: 'pending_draft_registry', status: 'LLM_ACTION_SELECTION_VERIFIED',
                    tool: tool.name, nativeSelection: proof });
                return {};
            })
            .addNode('pending_draft_registry', async () => {
                stage = 'pending_draft_registry';
                await trace({ node: stage, edge: 'pending_draft_verification', status: 'ACTION_DISPATCH_STARTED', tool: tool.name });
                dispatched = true;
                const outcome = await registry.dispatch(actorId, tool.name, input, tool.version);
                return outcome.ok ? { response: pendingDraftActionOutput.parse(outcome.output) } :
                    { dispatchCode: backendCode || outcome.error };
            })
            .addNode('pending_draft_verification', async state => {
                stage = 'pending_draft_verification';
                const confirmed = await verify(state.response);
                if (confirmed) {
                    await trace({ node: stage, edge: 'pending_draft_audit', status: 'PENDING_PR_VERIFIED',
                        tool: tool.name, purchaseRequestId: confirmed.purchaseRequestId });
                    return { outcome: { state: confirmed.status, request: confirmed } satisfies PurchaseScanOutcome };
                }
                const code = state.dispatchCode && state.dispatchCode !== 'BACKEND_FAILURE' &&
                    state.dispatchCode !== 'TIMEOUT' && state.dispatchCode !== 'INVALID_OUTPUT'
                    ? safeReason(state.dispatchCode) : 'DRAFT_VERIFICATION_UNCONFIRMED';
                const outcome = stopped(code === 'DRAFT_VERIFICATION_UNCONFIRMED' ? 'UNCONFIRMED' : 'BLOCKED', code);
                await trace({ node: stage, edge: 'pending_draft_audit', status: 'ACTION_HELD', code, tool: tool.name });
                return { outcome };
            })
            .addNode('pending_draft_audit', async state => {
                stage = 'pending_draft_audit';
                await trace({ node: stage, edge: END, status: 'CHECKPOINTED',
                    ...(state.outcome?.request ? { purchaseRequestId: state.outcome.request.purchaseRequestId } : {}) });
                return {};
            })
            .addEdge(START, 'pending_draft_intake').addEdge('pending_draft_intake', 'pending_draft_selection')
            .addEdge('pending_draft_selection', 'pending_draft_registry')
            .addEdge('pending_draft_registry', 'pending_draft_verification')
            .addEdge('pending_draft_verification', 'pending_draft_audit').addEdge('pending_draft_audit', END)
            .compile();
        const result = await graph.invoke({}, { recursionLimit: 10 });
        const outcome = result.outcome ?? stopped('UNCONFIRMED', 'DRAFT_VERIFICATION_UNCONFIRMED');
        await store.atomic(state => {
            const run = state.graphRuns![actionGraphId]!;
            run.status = outcome.request ? 'SUCCEEDED' : outcome.state === 'UNCONFIRMED' ? 'UNKNOWN' : 'HELD_POLICY';
            run.purchaseRequestId = outcome.request?.purchaseRequestId;
            run.updatedAt = new Date().toISOString();
        });
        if (!outcome.request) await recordHold(outcome);
        return { ...outcome, actionGraphId };
    } catch (error) {
        const code = dispatched ? 'DRAFT_VERIFICATION_UNCONFIRMED' : safeReason(error instanceof Error ? error.message : null);
        const outcome = stopped(dispatched ? 'UNCONFIRMED' : 'BLOCKED', code);
        if (initialized) {
            try {
                await trace({ node: stage, edge: END, status: 'ACTION_HELD', code, tool: tool.name });
                await store.atomic(state => {
                    const run = state.graphRuns![actionGraphId]!;
                    run.status = dispatched ? 'UNKNOWN' : 'HELD_POLICY';
                    run.updatedAt = new Date().toISOString();
                });
            } catch { /* Keep original durable evidence; never retry a possible write. */ }
        }
        await recordHold(outcome);
        return { ...outcome, actionGraphId };
    }
    async function recordHold(outcome: PurchaseScanOutcome) {
        await agentRepository.createLog({ action: 'AGENT_PENDING_PR_HELD', result: 'SKIPPED', fallback_used: false,
            ...(system ? {} : { creator: { connect: { id: actorId } } }),
            reference_type: 'AgentGraphReadOnly', reference_id: actionGraphId,
            input: JSON.stringify({ scanSessionId: source.scanSessionId, graphId: source.graphId,
                actionGraphId, auditId: source.auditId, itemType: plan.itemType, itemId: plan.itemId,
                ...(plan.itemType === 'INGREDIENT' ? { ingredientId: plan.itemId } : { productId: plan.itemId }) }),
            output: JSON.stringify({ scanSessionId: source.scanSessionId, reason: outcome.reasonCode, stage, state: outcome.state }),
            reasoning: outcome.reason });
    }
}
