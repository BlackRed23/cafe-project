import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const runContext = new AsyncLocalStorage<{ runId: string; llmCalls: number }>();
type Category = 'SYSTEM' | 'TRIGGER' | 'WORKFLOW' | 'LLM' | 'TOOL' | 'RECOVERY' | 'NOTIFICATION' | 'RESULT';

export function runtimeEvent(category: Category, event: string, fields: object, failed = false) {
    try {
        const record = { timestamp: new Date().toISOString(), category, event, runId: runContext.getStore()?.runId, ...fields };
        const line = JSON.stringify(record);
        (failed ? console.warn : console.info)(`[${category}] [${event}]`, line);
    } catch { /* Telemetry must never interrupt execution. */ }
}

const requests = new WeakMap<Response, { requestId: string; started: number }>();
export async function providerFetch(provider: string | undefined, mode: 'native' | 'structured',
    url: string | URL, init: RequestInit, requestId: string = randomUUID(), attempt?: number, correlation?: { graphId?: string; scanSessionId?: string }) {
    const context = runContext.getStore();
    if (context) context.llmCalls++;
    const started = Date.now();
    let payload;
    try { payload = JSON.parse(String(init.body)); } catch { /* No raw fallback */ }
    const model = typeof payload?.model === 'string' && /^[a-zA-Z0-9._:/-]{1,120}$/.test(payload.model) &&
        !/^(sk-|https?:)/i.test(payload.model) ? payload.model : null;
    const meta = { provider, mode, requestId, attempt, model, ...correlation };
    demoTrace('[LLM_INPUT]', { ...meta, payload });
    try {
        const response = await fetch(url, init);
        requests.set(response, { requestId, started });
        runtimeEvent('LLM', 'PROVIDER_HTTP', { ...meta, httpStatus: response.status, durationMs: Date.now() - started }, !response.ok);
        return response;
    } catch (error) {
        runtimeEvent('LLM', 'PROVIDER_FAILED', { ...meta, durationMs: Date.now() - started,
            reason: init.signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR' }, true);
        throw error;
    }
}

export async function providerJson(response: Response) {
    const info = requests.get(response);
    const data = await Promise.resolve().then(() => response.json()).catch(error => {
        runtimeEvent('LLM', 'INVALID_RESPONSE', { requestId: info?.requestId }, true);
        throw error;
    });
    const usage = data?.usage;
    if (Array.isArray(data?.content)) {
        demoTrace('[LLM_TOOL_USE]', { requestId: info?.requestId, calls: data.content.slice(0, 10)
            .filter((entry: { type?: string }) => entry?.type === 'tool_use')
            .map(({ id, name, input }: { id: unknown; name: unknown; input: unknown }) => ({ id, name, input })) });
    }
    const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
    runtimeEvent('LLM', 'PROVIDER_RESPONSE', { requestId: info?.requestId,
        durationMs: info && Date.now() - info.started,
        inputTokens: count(usage?.prompt_tokens ?? usage?.input_tokens),
        outputTokens: count(usage?.completion_tokens ?? usage?.output_tokens),
        totalTokens: count(usage?.total_tokens) });
    return data;
}

/** Local, opt-in terminal evidence. Never changes workflow state or permissions. */
export function demoTrace(label: string, evidence: unknown): void {
    if (process.env.LLM_NATIVE_TOOL_DIAGNOSTICS !== 'YES' || process.env.NODE_ENV === 'production') return;
    try {
        const secrets = [process.env.LLM_API_KEY, process.env.AGENT_INTERNAL_TOKEN]
            .filter((value): value is string => Boolean(value?.trim()));
        const serialized = JSON.stringify(evidence, (key, value: unknown) => {
            if (/token|secret|password|credential|authorization|api[_-]?key|email|phone|smtp|database.?url|customer|address|reasoning|thinking|cookie/i.test(key)) return '[REDACTED]';
            if (typeof value !== 'string') return typeof value === 'bigint' ? value.toString() : value;
            if (/(?:postgres(?:ql)?|smtps?|mysql):\/\/|(?:token|password|secret|api[_-]?key|authorization|customer|email|phone|address)["']?\s*[:=]|[\w.+-]+@[\w.-]+\.\w+|\b0\d{9,10}\b/i.test(value)) return '[REDACTED]';
            let safe = value.slice(0, 12000);
            for (const secret of secrets) safe = safe.split(secret).join('[REDACTED]');
            return safe.replace(/Bearer\s+[^\s"']+/gi, 'Bearer [REDACTED]')
                .replace(/\bsk-[\w-]{12,}/g, '[REDACTED]');
        });
        if (serialized === undefined) return;
        runtimeEvent(label.includes('LLM') ? 'LLM' : label.includes('TOOL') ? 'TOOL' : 'WORKFLOW',
            label.slice(1, -1), serialized.length <= 24000 ? { evidence: JSON.parse(serialized) } : { truncated: true });
    } catch {
        // Diagnostics must not influence the real execution.
    }
}

/** Show the native function arguments without dumping provider reasoning/content. */
export function demoNativeCalls(calls: unknown): unknown {
    if (!Array.isArray(calls)) return null;
    return calls.slice(0, 10).map(call => {
        const raw = call?.function?.arguments;
        let args: unknown = null;
        if (typeof raw === 'string' && raw.length <= 20000) {
            try { args = JSON.parse(raw); } catch { args = '[INVALID_JSON]'; }
        }
        return { id: call?.id, type: call?.type, name: call?.function?.name, arguments: args };
    });
}
