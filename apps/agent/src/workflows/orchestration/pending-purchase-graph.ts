import { createHash, randomUUID } from 'node:crypto';
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import { prisma, isInventoryAlertClaimCurrent } from '@cafe-project/database';
import { z } from 'zod';
import { requireAgentUser, requireInternalSecret } from '../../internal-auth';
import { backendReadBaseUrl } from '../../integrations/backend/demand-risk';
import { withRestrictedReadIdentity, type RestrictedReadIdentity, restrictedReadIdentity, restrictedReadToken, requireRestrictedReadScope,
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
    prType?: 'PR_CREATED_STANDARD' | 'PR_CREATED_PRELIMINARY';
    fallbackReason?: string;
    supplierHoldReason?: string | null;
};
export type PreliminaryFallbackReason =
    | 'NO_CONSUMPTION_HISTORY'
    | 'MISSING_SUPPLY_EVIDENCE'
    | 'NO_ELIGIBLE_SUPPLIER'
    | 'SUPPLIER_TERMS_INCOMPLETE';
export type PurchaseReadSource = {
    graphId: string; scanSessionId: string; auditId: string;
    plan: PurchaseDraftPlan; attestation?: string; identity?: RestrictedReadIdentity;
};
export const purchaseReadKey = (plan: PurchaseDraftPlan) => plan.itemType + ':' + plan.itemId;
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
export async function runPendingPurchaseGraph(actorId: string, source: PurchaseReadSource, batch?: DraftBatch): Promise<PurchaseScanOutcome> {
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
    if (!batch) throw new Error('DRAFT_BATCH_REQUIRED');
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
        execute: async args => batch.dispatch(source, args)
    });
    const verify = async (response?: PendingDraftActionResult) => {
        const row = await prisma.purchaseRequest.findFirst({ where: {
            demandSourceKey: { startsWith: batch.sourceKey + ':' },
            items: { some: plan.itemType === 'INGREDIENT' ? { ingredientId: plan.itemId } : { productId: plan.itemId } }
        },
            select: { id: true, requestNumber: true, status: true, requestedBy: true, aiGenerated: true,
                supplierId: true, supplier: { select: { name: true } }, approvedBy: true, approvedAt: true,
                items: { select: { ingredientId: true, productId: true, quantity: true, unitPrice: true } } } });
        if (!row || row.aiGenerated !== system || row.requestedBy !== (system ? null : actorId) || row.status !== 'PENDING' ||
            row.approvedBy !== null || row.approvedAt !== null || row.supplierId !== terms.supplierId || !row.supplier)
            return undefined;
        const item = row.items.find(line => (plan.itemType === 'INGREDIENT' ? line.ingredientId : line.productId) === plan.itemId);
        if (!item) return undefined;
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
        const lineage = z.object({ lineage: z.array(z.object({
            graphId: z.string(), actionGraphId: z.string(), auditId: z.string(), itemId: z.string()
        })) }).parse(JSON.parse(audit.input || '{}')).lineage;
        if (!lineage.some(entry => entry.graphId === source.graphId && entry.actionGraphId === actionGraphId &&
            entry.auditId === source.auditId && entry.itemId === plan.itemId)) return undefined;
        if (!response) {
            // A missing transport response is not proof of a failed transaction.
            // Record the independently verified PR once, even for several lines.
            const id = 'recovery-' + sha([row.id, 'MISSING_RESPONSE']).slice(0, 24);
            const itemIds = row.items.map(line => line.ingredientId ?? line.productId);
            await prisma.agentLog.upsert({ where: { id }, update: {}, create: {
                id, action: 'AGENT_SCAN_RECOVERY', result: 'COMPLETED', reference_type: 'PurchaseRequest',
                reference_id: row.id, output: JSON.stringify({
                    reason: 'MISSING_ACTION_RESPONSE', existingPrIds: [row.id], createdPrIds: [],
                    completed: itemIds, remaining: [], lineage,
                    notification: { title: 'Đã xác minh PR sau khi thiếu phản hồi',
                        description: `Đã đối soát ${itemIds.length} dòng của ${row.requestNumber.slice(0, 20)}. Không gửi lại yêu cầu tạo PR.` }
                })
            } }).catch(() => console.warn('[NOTIFICATION] AGENT_SCAN_RECOVERY_WRITE_FAILED', id));
        }
        return pendingDraftActionOutput.parse({ status: response?.status ?? 'CREATED',
            purchaseRequestId: row.id, requestNumber: row.requestNumber, requestStatus: row.status,
            supplierId: row.supplierId, supplierName: row.supplier.name, quantity: item.quantity,
            unitPrice: terms.unitPrice, message: 'Đã xác nhận yêu cầu nhập chờ duyệt trong PostgreSQL.' });
    };
    try {
        const now = new Date().toISOString();
        const parent = await PostgresAgentRepository.forGraph(prisma,
            process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1', source.graphId);
        const verified = await parent.atomic(state => {
            const read = state.graphRuns?.[source.graphId];
            return read?.actorId === actorId && read.status === 'SUCCEEDED';
        });
        if (!verified) throw new Error('GRAPH_EVIDENCE_UNVERIFIED');
        await store.atomic(state => {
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
                await batch.selected();
                dispatched = true;
                const outcome = await registry.dispatch(actorId, tool.name, input, tool.version);
                return outcome.ok ? { response: pendingDraftActionOutput.parse(outcome.output) } :
                    { dispatchCode: outcome.error };
            })
            .addNode('pending_draft_verification', async state => {
                stage = 'pending_draft_verification';
                const confirmed = await verify(state.response);
                if (confirmed) {
                    await trace({ node: stage, edge: 'pending_draft_audit', status: 'PENDING_PR_VERIFIED',
                        tool: tool.name, purchaseRequestId: confirmed.purchaseRequestId });
                    return { outcome: { state: confirmed.status, prType: confirmed.status === 'CREATED' ? 'PR_CREATED_STANDARD' : undefined, request: confirmed } satisfies PurchaseScanOutcome };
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

const preliminaryResponseEnvelope = z.object({ success: z.literal(true), data: z.unknown() });
const preliminaryResponseSchema = z.object({
    status: z.enum(['CREATED', 'EXISTS']),
    prMode: z.literal('PRELIMINARY'),
    prType: z.literal('PR_CREATED_PRELIMINARY'),
    purchaseRequestId: z.string().min(1),
    requestNumber: z.string().min(1),
    requestStatus: z.enum(['PENDING', 'APPROVED', 'SENT', 'RECEIVED', 'COMPLETED', 'REJECTED', 'MERGED']),
    supplierId: z.string().nullable(),
    supplierName: z.string().nullable(),
    supplierHoldReason: z.string().nullable(),
    quantity: z.number().int().positive(),
    unitPrice: z.string().nullable(),
    fallbackReason: z.string(),
    message: z.string()
});

async function dispatchPreliminaryPurchaseRequest(
    actorId: string,
    read: PurchaseReadSource,
    fallbackReason: PreliminaryFallbackReason,
    fallbackDetail?: string
): Promise<PurchaseScanOutcome> {
    const system = actorId === 'SYSTEM_READ_ONLY';
    const attestation = read.attestation ?? restrictedReadToken();
    if (system && !attestation) return stopped('BLOCKED', 'FORBIDDEN');
    try {
        const response = await fetch(new URL('/api/agent/internal/pending-purchase-requests', backendReadBaseUrl()), {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(25000),
            headers: {
                'x-agent-internal-token': requireInternalSecret(),
                'Content-Type': 'application/json',
                ...(system ? { 'x-agent-read-attestation': attestation! } : {})
            },
            body: JSON.stringify({
                actorId,
                auditId: read.auditId,
                itemType: read.plan.itemType,
                itemId: read.plan.itemId,
                fallbackReason,
                ...(fallbackDetail ? { fallbackDetail } : {}),
                scanSessionId: read.scanSessionId
            })
        });
        const raw = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
        if (!response.ok) {
            const code = response.status === 401 ? 'AUTHENTICATION_FAILURE' : response.status === 403 ? 'FORBIDDEN'
                : typeof raw?.code === 'string' && /^[A-Z][A-Z0-9_]{2,79}$/.test(raw.code) ? raw.code : 'BACKEND_FAILURE';
            return stopped(response.status >= 500 ? 'UNCONFIRMED' : 'BLOCKED', safeReason(code));
        }
        const parsed = preliminaryResponseSchema.parse(preliminaryResponseEnvelope.parse(raw).data);
        const request: PendingDraftActionResult = {
            status: parsed.status,
            purchaseRequestId: parsed.purchaseRequestId,
            requestNumber: parsed.requestNumber,
            requestStatus: parsed.requestStatus,
            supplierId: parsed.supplierId ?? 'UNASSIGNED_SUPPLIER',
            supplierName: parsed.supplierName ?? 'Chưa gán nhà cung cấp (cần ADMIN xác minh)',
            quantity: parsed.quantity,
            unitPrice: parsed.unitPrice ?? '0.00',
            message: parsed.message
        };
        return {
            state: parsed.status,
            prType: 'PR_CREATED_PRELIMINARY',
            fallbackReason: parsed.fallbackReason,
            supplierHoldReason: parsed.supplierHoldReason,
            reason: parsed.message,
            request
        };
    } catch {
        return stopped('UNCONFIRMED', 'DRAFT_VERIFICATION_UNCONFIRMED');
    }
}

export function verificationReason(plan: PurchaseDraftPlan): PreliminaryFallbackReason | undefined {
    if (plan.decision !== 'BLOCKED') return;
    switch (plan.reason) {
        case 'DRAFT_SUPPLIER_MISSING': return 'NO_ELIGIBLE_SUPPLIER';
        case 'DRAFT_SUPPLIER_TERMS_INVALID': return 'SUPPLIER_TERMS_INCOMPLETE';
        case 'DRAFT_DEMAND_HISTORY_UNVERIFIED': return 'NO_CONSUMPTION_HISTORY';
    }
}

type DraftProof = z.infer<typeof pendingDraftActionInput> & { graphId: string; attestation?: string };
const batchResponse = z.object({ created: z.array(z.object({
    purchaseRequestId: z.string(), requestNumber: z.string(), status: z.string(), replayed: z.boolean(),
    supplierId: z.string().nullable(), supplierName: z.string().nullable(),
    items: z.array(z.object({ itemType: z.string(), itemId: z.string(), quantity: z.number(), unitPrice: z.string().nullable() }))
})) });

async function sendBatch(path: 'plan' | 'requests', body: object) {
    const response = await fetch(new URL('/api/agent/internal/unified-purchase-' + path, backendReadBaseUrl()), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(22000),
        headers: { 'x-agent-internal-token': requireInternalSecret(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    const envelope = z.object({ success: z.boolean(), data: z.unknown() }).parse(await response.json());
    if (!response.ok || !envelope.success) throw new Error('DRAFT_SOURCE_CHANGED');
    return envelope.data;
}

// One transaction after every selected item reaches its authorized registry handler.
// Never start a write if a sibling graph stopped before dispatch.
function coordinateDrafts(actorId: string, reads: PurchaseReadSource[], scanSessionId: string,
    beforeCommit?: () => Promise<void>) {
    const items = reads.map(({ plan: { itemType, itemId } }) => ({ itemType, itemId }));
    const sourceKey = 'agent-batch:' + sha([actorId, scanSessionId]);
    const proofs: DraftProof[] = [];
    let selectedCount = 0, cancelled = false;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    let finish!: (value: z.infer<typeof batchResponse> | undefined) => void;
    const committed = new Promise<z.infer<typeof batchResponse> | undefined>(resolve => { finish = resolve; });
    const cancel = () => { cancelled = true; release(); finish(undefined); };
    return {
        sourceKey, cancel,
        async selected() {
            if (++selectedCount === reads.length) release();
            await ready;
            if (cancelled) throw new Error('DRAFT_ACTION_UNVERIFIED');
        },
        async dispatch(source: PurchaseReadSource, args: z.infer<typeof pendingDraftActionInput>) {
            if (cancelled) throw new Error('DRAFT_ACTION_UNVERIFIED');
            proofs.push({ ...args, graphId: source.graphId, attestation: restrictedReadToken() });
            if (proofs.length === reads.length) {
                try {
                    await beforeCommit?.();
                    if (cancelled) throw new Error('DRAFT_ACTION_UNVERIFIED');
                    finish(batchResponse.parse(await sendBatch('requests', {
                        actorId, items, proofs, scanSessionId, demandSourceKey: sourceKey
                    })));
                } catch (error) { cancel(); throw error; }
            }
            const result = await committed;
            for (const pr of result?.created ?? []) {
                const line = pr.items.find(i => i.itemType === args.itemType && i.itemId === args.itemId);
                if (line) return { status: pr.replayed ? 'EXISTS' : 'CREATED', purchaseRequestId: pr.purchaseRequestId,
                    requestNumber: pr.requestNumber, requestStatus: pr.status, supplierId: pr.supplierId,
                    supplierName: pr.supplierName, quantity: line.quantity, unitPrice: line.unitPrice,
                    message: 'Đã đối soát yêu cầu nhập hàng.' };
            }
            throw new Error('DRAFT_SOURCE_CHANGED');
        }
    };
}
type DraftBatch = ReturnType<typeof coordinateDrafts>;

export async function runPendingPurchaseBatch(
    actorId: string,
    reads: PurchaseReadSource[],
    options?: { batchId: string; beforeCommit: () => Promise<void> }
): Promise<Map<string, PurchaseScanOutcome>> {
    const result = new Map<string, PurchaseScanOutcome>();
    const unique = [...new Map(reads.map(read => [purchaseReadKey(read.plan), read])).values()];
    const ready = unique.filter(read => read.plan.decision === 'READY' && read.plan.plan);
    if (ready.length) {
        const batch = coordinateDrafts(actorId, ready, options?.batchId ?? sha(ready.map(r => r.graphId).sort()), options?.beforeCommit);
        try {
            const items = ready.map(({ plan: { itemType, itemId } }) => ({ itemType, itemId }));
            const preview = z.object({ groups: z.array(z.object({ supplierId: z.string().nullable(),
                items: z.array(z.object({ itemType: z.string(), itemId: z.string(), quantity: z.number(), unitPrice: z.string().nullable() }))
            })) }).parse(await sendBatch('plan', { actorId, items }));
            if (ready.some(({ plan }) => !preview.groups.some(g => g.supplierId === plan.plan?.supplierId &&
                g.items.some(i => i.itemType === plan.itemType && i.itemId === plan.itemId &&
                    i.quantity === plan.plan?.quantity && i.unitPrice === plan.plan?.unitPrice)))) throw new Error('DRAFT_SOURCE_CHANGED');
            await Promise.all(ready.map(async read => {
                const execute = () => runPendingPurchaseGraph(actorId, read, batch);
                try {
                    const outcome = await (read.identity ? withRestrictedReadIdentity(read.identity, execute) : execute());
                    result.set(purchaseReadKey(read.plan), outcome);
                    if (!outcome.request) batch.cancel();
                } catch { batch.cancel(); result.set(purchaseReadKey(read.plan), stopped('UNCONFIRMED', 'DRAFT_VERIFICATION_UNCONFIRMED')); }
            }));
        } catch {
            batch.cancel();
            for (const read of ready) result.set(purchaseReadKey(read.plan), stopped('BLOCKED', 'DRAFT_SOURCE_CHANGED'));
        }
    }
    for (const read of unique) {
        const p = read.plan;
        const key = purchaseReadKey(p);
        // A repeated item must not dispatch twice or hide its first outcome.
        if (result.has(key)) continue;
        const reason = verificationReason(p);
        if (reason) {
            await options?.beforeCommit();
            result.set(key, await dispatchPreliminaryPurchaseRequest(actorId, read, reason, pendingPurchaseReason(p.reason)));
        } else if (p.reason === 'NO_SHORTAGE') {
            result.set(key, { state: 'NOT_NEEDED', reasonCode: p.reason, reason: pendingPurchaseReason(p.reason) });
        } else {
            result.set(key, await runPendingPurchaseGraph(actorId, read));
        }
    }
    return result;
}
