import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import { z } from 'zod';
import { requireAgentUser, requireInternalSecret } from '../../internal-auth';
import { backendReadBaseUrl } from '../../integrations/backend/demand-risk';
import { selectNativeOptimizedDraft } from '../../integrations/llm/native-tool-planner';
import { runProcurementMilpGraph, type ProcurementSnapshot } from '../planning/procurement-milp-graph';
import type { PurchaseDraftPlan, PendingDraftActionResult } from '../../tools/contracts/tool-contracts';
import { pendingPurchaseReason, type PurchaseScanOutcome } from './pending-purchase-graph';
import { isDeepStrictEqual } from 'node:util';

export type ProcurementReadSource = { graphId: string; scanSessionId: string; auditId: string;
    plan: PurchaseDraftPlan; attestation?: string };
export type ProcurementOutcome = PurchaseScanOutcome & { optimizedRequests?: PendingDraftActionResult[] };
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const procurementKey = (plan: PurchaseDraftPlan) => plan.itemType + ':' + plan.itemId;
const responseSchema = z.object({ success: z.literal(true), data: z.unknown() });
function hold(reasonCode: string, uncertain = false): ProcurementOutcome {
    return { state: uncertain ? 'UNCONFIRMED' : 'BLOCKED', reasonCode,
        reason: ['PROCUREMENT_NO_ELIGIBLE_PLAN', 'NO_ELIGIBLE_SUPPLY_FOR_REQUIRED_ITEM', 'PROCUREMENT_NOT_OPTIMAL', 'MILP_INFEASIBLE'].includes(reasonCode)
            ? 'Chưa có phương án MILP khả thi với dữ liệu cung ứng còn hiệu lực.' : pendingPurchaseReason(reasonCode) };
}
export async function runOptimizedPendingBatch(actorId: string, reads: ProcurementReadSource[]) {
    const result = new Map<string, ProcurementOutcome>();
    const ready = reads.filter(read => {
        const p = read.plan;
        if (p.decision === 'READY' && p.plan) return true;
        result.set(procurementKey(p), p.decision === 'EXISTING' ? {
            state: 'EXISTS', reasonCode: 'ACTIVE_REQUEST_EXISTS', requests: p.requests,
            reason: p.review?.message ?? pendingPurchaseReason('ACTIVE_REQUEST_EXISTS'), review: p.review
        } : hold(p.reason ?? 'PURCHASE_PLAN_UNVERIFIED'));
        return false;
    });
    if (!ready.length) return result;
    const fail = (reason: string, uncertain = false) => {
        for (const read of ready) result.set(procurementKey(read.plan), hold(reason, uncertain));
        return result;
    };
    const system = actorId === 'SYSTEM_READ_ONLY';
    if (ready.length > 100 || system && ready.some(r => !r.attestation) ||
        new Set(ready.map(r => procurementKey(r.plan))).size !== ready.length)
        return fail('GRAPH_SCOPE_INVALID');
    let dispatched = false;
    try {
        if (!system) await requireAgentUser(actorId, ['ADMIN']);
        if (process.env.AGENT_AUTO_PENDING_PR !== 'YES' || process.env.AGENT_GRAPH_PG_READONLY !== 'YES' ||
            process.env.AGENT_GRAPH_LLM_READ_PLANNER !== 'YES') return fail('AUTO_PENDING_PR_DISABLED');
        const sources = ready.map(r => ({ auditId: r.auditId, itemType: r.plan.itemType, itemId: r.plan.itemId,
            planHash: r.plan.plan!.planHash }));
        const scope = { actorId, sources, ...(system ? { attestations: ready.map(r => r.attestation!) } : {}) };
        async function call(path: string, body: unknown) {
            const response = await fetch(new URL('/api/agent/internal/procurement-milp/' + path, backendReadBaseUrl()), {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(path === 'commit' ? 50000 : 35000),
                headers: { 'x-agent-internal-token': requireInternalSecret(), 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });
            const raw = await response.json();
            if (!response.ok) throw Object.assign(new Error(typeof raw?.code === 'string' ? raw.code : 'BACKEND_FAILURE'),
                { confirmedRejection: response.status >= 400 && response.status < 500 });
            return responseSchema.parse(raw).data;
        }
        const optimized = await runProcurementMilpGraph(async () =>
            await call('snapshot', scope) as ProcurementSnapshot);
        if (optimized.status !== 'OPTIMIZED') return fail(optimized.reason);
        if (!optimized.plan.groups.length) return fail('PROCUREMENT_NO_ELIGIBLE_PLAN');
        const { plan, snapshotDigest } = optimized;
        const actionGraphId = sha([actorId, randomUUID()]);
        const solutionDigest = sha({ groups: plan.groups, totalCost: plan.totalCost });
        const args = { actionGraphId, snapshotDigest, solutionDigest };
        // The LLM may only choose the exact batch digest; cannot supply items,
        // suppliers, quantities, prices or any approval/PO fields.
        const proof = await selectNativeOptimizedDraft(args, process.env, {
            groupCount: plan.groups.length, lineCount: plan.groups.reduce((n, g) => n + g.lines.length, 0),
            landedCostVnd: plan.totalCost === null ? null : plan.totalCost / 100, status: plan.status
        });
        await prisma.agentLog.create({ data: { action: 'AGENT_MILP_ACTION_SELECTED', result: 'SUCCESS', fallback_used: false,
            createdBy: system ? null : actorId, reference_type: 'AgentProcurementMilp', reference_id: actionGraphId,
            input: JSON.stringify({ actorId, sources, ...args }), output: JSON.stringify(proof),
            reasoning: 'MILP đã tối ưu và kiểm tra lại snapshot; chỉ cho phép lập PR chờ duyệt.' } });
        dispatched = true;
        let response: unknown;
        try { response = await call('commit', { ...scope, ...args }); }
        catch (error) {
            if ((error as { confirmedRejection?: boolean }).confirmedRejection) return fail(error instanceof Error ? error.message : 'BACKEND_FAILURE');
            // A lost response is not permission to dispatch again. Reconcile below.
        }
        const confirmed = new Map<string, PendingDraftActionResult[]>();
        const requests: string[] = [];
        for (const group of plan.groups) {
            const demandSourceKey = 'agent-milp:' + sha([actionGraphId, group.supplierId]);
            const row = await prisma.purchaseRequest.findUnique({ where: { demandSourceKey },
                include: { supplier: true, items: true } });
            if (!row || row.status !== 'PENDING' || !row.aiGenerated || row.requestedBy !== null ||
                row.approvedBy !== null || row.approvedAt !== null || row.supplierId !== group.supplierId ||
                !row.supplier || row.items.length !== group.lines.length) return fail('DRAFT_VERIFICATION_UNCONFIRMED', true);
            const audit = await prisma.agentLog.findFirst({ where: { action: 'AGENT_PENDING_PR_CREATED',
                result: 'SUCCESS', createdBy: system ? null : actorId, reference_type: 'PurchaseRequest',
                reference_id: row.id, input: { contains: JSON.stringify(actionGraphId) } } });
            if (!audit || !isDeepStrictEqual(JSON.parse(audit.input || '{}'),
                { ...args, sources, executionPrincipal: actorId }) ||
                !isDeepStrictEqual(JSON.parse(audit.output || '{}').group, group)) return fail('DRAFT_VERIFICATION_UNCONFIRMED', true);
            for (const line of group.lines) {
                const read = ready.find(r => procurementKey(r.plan) === line.itemId);
                if (!read) return fail('DRAFT_VERIFICATION_UNCONFIRMED', true);
                const entry = row.items.find(item => read.plan.itemType === 'INGREDIENT'
                    ? item.ingredientId === read.plan.itemId : item.productId === read.plan.itemId);
                const quantity = read.plan.itemType === 'INGREDIENT' ? line.packs : line.baseQuantity / 1000;
                if (!entry || entry.quantity !== quantity || !entry.unitPrice ||
                    !entry.unitPrice.mul(quantity).mul(100).eq(line.subtotal)) return fail('DRAFT_VERIFICATION_UNCONFIRMED', true);
                const values = confirmed.get(line.itemId) ?? [];
                values.push({ status: 'CREATED', purchaseRequestId: row.id, requestNumber: row.requestNumber,
                    requestStatus: row.status, supplierId: row.supplierId, supplierName: row.supplier.name,
                    quantity, unitPrice: entry.unitPrice.toFixed(2), message: 'PR MILP chờ ADMIN duyệt.' });
                confirmed.set(line.itemId, values);
            }
            requests.push(row.id);
        }
        if (response !== undefined) {
            const parsed = z.object({ status: z.literal('CREATED'), snapshotDigest: z.string(), solutionDigest: z.string(),
                requests: z.array(z.object({ purchaseRequestId: z.string() })) }).safeParse(response);
            if (!parsed.success || parsed.data.snapshotDigest !== snapshotDigest ||
                parsed.data.solutionDigest !== solutionDigest ||
                !isDeepStrictEqual(parsed.data.requests.map(r => r.purchaseRequestId).sort(), requests.sort()))
                return fail('DRAFT_VERIFICATION_UNCONFIRMED', true);
        }
        for (const read of ready) {
            const key = procurementKey(read.plan);
            const rows = confirmed.get(key);
            result.set(key, rows?.length ? { state: 'CREATED', actionGraphId, request: rows[0], optimizedRequests: rows } :
                { state: 'NOT_NEEDED', reasonCode: 'NO_SHORTAGE', reason: pendingPurchaseReason('NO_SHORTAGE') });
        }
        return result;
    } catch {
        return fail(dispatched ? 'DRAFT_VERIFICATION_UNCONFIRMED' : 'PROCUREMENT_NO_ELIGIBLE_PLAN', dispatched);
    } finally {
        const held = ready.map(r => ({ auditId: r.auditId, itemType: r.plan.itemType, itemId: r.plan.itemId,
            outcome: result.get(procurementKey(r.plan)) })).filter(r => r.outcome?.state === 'BLOCKED' ||
                r.outcome?.state === 'UNCONFIRMED');
        if (held.length) {
            try {
                await prisma.agentLog.create({ data: { action: 'AGENT_MILP_HELD', result: 'SKIPPED', fallback_used: false,
                    createdBy: system ? null : actorId, reference_type: 'AgentProcurementMilp',
                    reference_id: sha(ready.map(r => r.auditId)),
                    input: JSON.stringify({ actorId, auditIds: ready.map(r => r.auditId) }),
                    output: JSON.stringify(held), reasoning: 'Không tạo PR ngoài phạm vi tối ưu hoặc chưa xác minh được transaction.' } });
            } catch { /* Never retry a possible purchase write because a hold log failed. */ }
        }
    }
}

