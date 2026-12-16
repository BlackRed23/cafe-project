import { randomUUID } from 'node:crypto';
import { demoTrace } from '../../integrations/llm/demo-trace';
import { isDeepStrictEqual } from 'node:util';
import { TOOL_CONTRACTS, ToolError, PENDING_DRAFT_ACTION_CONTRACT,
    type PendingDraftActionInput, type P1ToolName } from '../contracts/tool-contracts';

export interface ToolAuthorization {
    authorize(actorId: string, permission: string): Promise<unknown>;
}

export type ToolServices = ToolAuthorization & {
    purchaseDraftPlan?(input: { itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string }, actorId: string): Promise<unknown>;
    productInventory?(id: string): Promise<unknown>;
    availability?(id: string): Promise<unknown>;
    batches?(id: string): Promise<unknown>;
    recipe?(id: string): Promise<unknown>;
    suppliers?(id: string): Promise<unknown>;
    estimate?(input: { ingredientId: string; supplierId: string; quantityBase: string }): Promise<unknown>;
    sales?(input: { productId: string; from: string; to: string }): Promise<unknown>;
    reorder?(input: { ingredientId: string; supplierId?: string }): Promise<unknown>;
    stocktake?(input: { stocktakeId: string; ingredientId: string }): Promise<unknown>;
    inbound?(input: { purchaseOrderId: string; ingredientId: string }): Promise<unknown>;
    openPurchaseRequests?(ingredientId: string, actorId: string): Promise<unknown>;
    purchaseReconciliation?(ingredientId: string, actorId: string): Promise<unknown>;
};
export type ToolEvidence = {
    tool: string; version: string; actorId: string; mode: 'MOCK' | 'BACKEND';
    startedAt: string; durationMs: number; attempts: number;
    status: 'SUCCEEDED' | 'FAILED'; validated: boolean; durable: false;
};
export type ToolOutcome = { ok: true; output: unknown; evidence: ToolEvidence } |
    { ok: false; error: ToolError['code']; evidence: ToolEvidence };
export interface UnifiedToolRegistry {
    dispatch(actorId: string, name: string, input: unknown, version?: string, guard?: () => Promise<unknown>): Promise<ToolOutcome>;
    capabilities(): { name: P1ToolName; version: string; bound: boolean; mode: 'MOCK' | 'BACKEND' }[];
}

/** One bounded call; no planner, graph, approval emulation or business writes. */
export function createToolRegistry(services: ToolServices, mode: 'MOCK' | 'BACKEND',
    pendingDraft?: { actorId: string; input: PendingDraftActionInput;
        execute(input: PendingDraftActionInput, actorId: string): Promise<unknown> }): UnifiedToolRegistry {
    if (pendingDraft && mode !== 'BACKEND') throw new ToolError('FORBIDDEN');
    const action = PENDING_DRAFT_ACTION_CONTRACT;
    return Object.freeze({
        capabilities: () => Object.values(TOOL_CONTRACTS).map(c => pendingDraft && c.name === action.name
            ? { name: c.name, version: action.version, mode, bound: true }
            : { name: c.name, version: c.version,
                mode, bound: c.binding !== null && typeof services[c.binding] === 'function' && c.status === 'IMPLEMENTED' }),
        async dispatch(actorId: string, name: string, raw: unknown, version = '1.0.0', guard?: () => Promise<unknown>): Promise<ToolOutcome> {
            const started = Date.now();
            const toolCallId = randomUUID();
            const evidence: ToolEvidence = { tool: name, version, actorId, mode, startedAt: new Date(started).toISOString(),
                durationMs: 0, attempts: 0, status: 'FAILED', validated: false, durable: false };
            let timer: ReturnType<typeof setTimeout> | undefined;
            let expired = false;
            let stage = 'VALIDATE_INPUT';
            let timeoutMs: number | undefined;
            const liveDiagnostic = mode === 'BACKEND' && Object.prototype.hasOwnProperty.call(TOOL_CONTRACTS, name);
            const diagnostic = (status: string, code?: string) => {
                if (liveDiagnostic) console.info('[AgentTool]', JSON.stringify({
                    toolCallId, startedAt: evidence.startedAt, tool: name, status, stage, timeoutMs, durationMs: Date.now() - started,
                    ...(code ? { code } : {})
                }));
            };
            try {
                if (!Object.prototype.hasOwnProperty.call(TOOL_CONTRACTS, name)) throw new ToolError('UNKNOWN_TOOL');
                const scopedDraft = Boolean(pendingDraft && name === action.name && version === action.version);
                const legacy = TOOL_CONTRACTS[name as P1ToolName];
                const contract = scopedDraft ? action : legacy;
                if (version !== contract.version) throw new ToolError('VERSION_MISMATCH');
                const parsed = contract.input.safeParse(raw);
                if (!parsed.success) throw new ToolError('INVALID_INPUT');
                if (typeof actorId !== 'string' || !actorId.trim()) throw new ToolError('FORBIDDEN');
                if (scopedDraft && (actorId !== pendingDraft!.actorId ||
                    !isDeepStrictEqual(parsed.data, pendingDraft!.input))) throw new ToolError('FORBIDDEN');
                if (!scopedDraft && (legacy.category === 'WRITE' || legacy.status !== 'IMPLEMENTED' || !legacy.binding))
                    throw new ToolError('BLOCKED');
                const handler = scopedDraft ? pendingDraft!.execute : services[legacy.binding!];
                if (typeof handler !== 'function') throw new ToolError('BLOCKED');
                timeoutMs = contract.policy.timeoutMs;
                diagnostic('START');
                if (liveDiagnostic) demoTrace('[TOOL_START]', { toolCallId, name, arguments: parsed.data });
                const output = await Promise.race([
                    (async () => {
                        stage = 'WORKFLOW_GUARD';
                        await guard?.(); // Trusted workflow agent.run gate shares tool deadline/evidence.
                        if (expired) throw new ToolError('TIMEOUT');
                        stage = 'AUTHORIZE';
                        await services.authorize(actorId, contract.permission);
                        if (expired) throw new ToolError('TIMEOUT');
                        stage = 'BACKEND_HANDLER';
                        evidence.attempts = 1;
                        const input = parsed.data as Record<string, string>;
                        const result = scopedDraft ?
                            await pendingDraft!.execute(parsed.data as PendingDraftActionInput, actorId)
                            : legacy.binding === 'purchaseDraftPlan' ?
                            await services.purchaseDraftPlan!(parsed.data as { itemType: 'INGREDIENT' | 'PRODUCT'; itemId: string }, actorId)
                            : legacy.binding === 'openPurchaseRequests' ? await services.openPurchaseRequests!(input.ingredientId!, actorId)
                            : legacy.binding === 'purchaseReconciliation' ? await services.purchaseReconciliation!(input.ingredientId!, actorId)
                            : legacy.binding === 'stocktake' ? await services.stocktake!({ stocktakeId: input.stocktakeId!, ingredientId: input.ingredientId! })
                            : legacy.binding === 'inbound' ? await services.inbound!({ purchaseOrderId: input.purchaseOrderId!, ingredientId: input.ingredientId! })
                            : legacy.binding === 'sales' ? await services.sales!({ productId: input.productId!, from: input.from!, to: input.to! })
                            : legacy.binding === 'reorder' ? await services.reorder!({ ingredientId: input.ingredientId!, ...(input.supplierId ? { supplierId: input.supplierId } : {}) })
                            : legacy.binding === 'estimate'
                            ? await services.estimate!({ ingredientId: input.ingredientId!, supplierId: input.supplierId!, quantityBase: input.quantityBase! })
                            : await (handler as (id: string) => Promise<unknown>).call(services, input.ingredientId ?? input.productId!);
                        stage = 'VALIDATE_OUTPUT';
                        const validated = contract.output.safeParse(result);
                        if (!validated.success) throw new ToolError('INVALID_OUTPUT');
                        return validated.data;
                    })(),
                    new Promise<never>((_, reject) => { timer = setTimeout(() => { expired = true; reject(new ToolError('TIMEOUT')); }, contract.policy.timeoutMs); }),
                ]);
                diagnostic('VERIFIED');
                if (liveDiagnostic) demoTrace('[TOOL_VALIDATED]', { toolCallId, name, output });
                return { ok: true, output, evidence: { ...evidence, status: 'SUCCEEDED', validated: true, durationMs: Date.now() - started } };
            } catch (error) {
                const status = (error as { statusCode?: number; status?: number } | null)?.statusCode ?? (error as { status?: number } | null)?.status;
                const errCode = (error as { code?: string } | null)?.code;
                const code = error instanceof ToolError ? error.code
                    : status === 401 || status === 403 ? 'FORBIDDEN'
                    : status === 404 ? (errCode === 'SUPPLIER_NOT_FOUND' || errCode === 'INGREDIENT_NOT_FOUND' ? errCode : 'NOT_FOUND')
                    : status === 409 && errCode === 'BLOCKED' ? 'BLOCKED' : 'BACKEND_FAILURE';
                diagnostic('FAILED', code);
                return { ok: false, error: code, evidence: { ...evidence, durationMs: Date.now() - started } };
            } finally { if (timer) clearTimeout(timer); }
        },
    });
}

/** P1 compatibility facade; named handlers use same catalog and dispatch. */
export function createReadToolAdapter(services: ToolServices) {
    const registry = createToolRegistry(services, 'BACKEND');
    function named<N extends P1ToolName>(name: N) {
        return async (actorId: string, input: unknown): Promise<import('zod').infer<(typeof TOOL_CONTRACTS)[N]['output']>> => {
            const result = await registry.dispatch(actorId, name, input);
            if (!result.ok) throw new ToolError(result.error);
            return result.output as import('zod').infer<(typeof TOOL_CONTRACTS)[N]['output']>;
        };
    }
    return Object.freeze({ getIngredientAvailability: named('getIngredientAvailability'), getIngredientBatches: named('getIngredientBatches'),
        getRecipeRequirements: named('getRecipeRequirements'), findIngredientSuppliers: named('findIngredientSuppliers'), estimatePurchaseCost: named('estimatePurchaseCost') });
}
