import { createHash } from 'node:crypto';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { procurementMilpInput, solveProcurementMilp, type ProcurementMilpInput,
    type ProcurementMilpResult } from './procurement-milp';

/**
 * Read-only batch planning continuation. Its loader must be an internal
 * authenticated Backend adapter scoped to the current inventory alerts; do
 * not expose the loader or its payload as LLM-provided tool arguments.
 * This leaf never dispatches a purchase or grants ADMIN authority.
 */
export type ProcurementSnapshot = {
    sourceRevision: string;
    problem: ProcurementMilpInput;
};

export type ProcurementGraphResult =
    | { status: 'OPTIMIZED'; snapshotDigest: string; plan: ProcurementMilpResult; requiresHumanApproval: true }
    | { status: 'HELD'; reason: string; requiresHumanApproval: true };

const State = Annotation.Root({
    source: Annotation<ProcurementSnapshot | undefined>(),
    snapshotDigest: Annotation<string | undefined>(),
    plan: Annotation<ProcurementMilpResult | undefined>(),
    outcome: Annotation<ProcurementGraphResult | undefined>()
});

const held = (reason: string): ProcurementGraphResult =>
    ({ status: 'HELD', reason, requiresHumanApproval: true });

function canonicalize(value: unknown): unknown {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) return value.map(canonicalize);
    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(obj).sort()) {
            if (obj[key] !== undefined) sorted[key] = canonicalize(obj[key]);
        }
        return sorted;
    }
    return value;
}

export function computeSnapshotDigest(snapshot: unknown): string {
    return createHash('sha256').update(JSON.stringify(canonicalize(snapshot))).digest('hex');
}

function snapshot(value: ProcurementSnapshot) {
    const parsed = procurementMilpInput.safeParse(value?.problem);
    if (!parsed.success || !/^[a-f0-9]{64}$/.test(value.sourceRevision))
        throw new Error('PROCUREMENT_SNAPSHOT_INVALID');
    const time = Date.parse(parsed.data.asOf);
    if (time > Date.now() + 1000 || Date.now() - time > 60000)
        throw new Error('PROCUREMENT_SNAPSHOT_STALE');
    // Ignore the read clock, but compare all source revisions and inputs.
    const { asOf, ...problem } = parsed.data;
    void asOf; // Exclude the clock from the source digest.
    const digest = computeSnapshotDigest({ revision: value.sourceRevision, ...problem });
    return { source: { sourceRevision: value.sourceRevision, problem: parsed.data }, digest };
}

export async function runProcurementMilpGraph(
    loadVerifiedSnapshot: () => Promise<ProcurementSnapshot>
): Promise<ProcurementGraphResult> {
    const graph = new StateGraph(State)
        .addNode('procurement_read', async () => {
            const read = snapshot(await loadVerifiedSnapshot());
            return { source: read.source, snapshotDigest: read.digest };
        })
        .addNode('procurement_optimize', state => {
            if (!state.source) return { outcome: held('PROCUREMENT_SNAPSHOT_MISSING') };
            const plan = solveProcurementMilp(state.source.problem);
            return plan.status === 'OPTIMAL' ? { plan } :
                { plan, outcome: held(plan.reason ?? 'PROCUREMENT_NOT_OPTIMAL') };
        })
        .addNode('procurement_verify', async state => {
            if (state.outcome || !state.plan || !state.source) return {};
            const current = snapshot(await loadVerifiedSnapshot());
            if (current.digest !== state.snapshotDigest)
                return { outcome: held('PROCUREMENT_SOURCE_CHANGED') };
            // Time can invalidate an otherwise identical evidence snapshot.
            // Re-solve at the fresh Backend clock. Do not publish stale plans.
            const plan = solveProcurementMilp(current.source.problem);
            if (plan.status !== 'OPTIMAL' || plan.totalCost !== state.plan.totalCost ||
                JSON.stringify(plan.groups) !== JSON.stringify(state.plan.groups))
                return { outcome: held('PROCUREMENT_SOLUTION_CHANGED') };
            return { plan, outcome: { status: 'OPTIMIZED', snapshotDigest: current.digest,
                plan, requiresHumanApproval: true } satisfies ProcurementGraphResult };
        })
        .addEdge(START, 'procurement_read')
        .addEdge('procurement_read', 'procurement_optimize')
        .addEdge('procurement_optimize', 'procurement_verify')
        .addEdge('procurement_verify', END)
        .compile();
    try {
        const state = await graph.invoke({});
        return state.outcome ?? held('PROCUREMENT_GRAPH_INCOMPLETE');
    } catch (error) {
        const reason = error instanceof Error && /^[A-Z][A-Z0-9_]{2,79}$/.test(error.message)
            ? error.message : 'PROCUREMENT_GRAPH_READ_OR_VERIFY_FAILED';
        return held(reason);
    }
}
