import { getLlmGateConfig } from '../../config/scan-config';

export type ProviderGateErrorCode =
    | 'PROVIDER_TIMEOUT'
    | 'PROVIDER_UNAVAILABLE'
    | 'PROVIDER_REQUEST_FAILED'
    | 'QUEUE_TIMEOUT'
    | 'RETRY_BUDGET_EXCEEDED'
    | 'INVALID_TOOL_ARGUMENTS';

export type ProviderCallResult<T> = {
    value: T;
    httpStatus: number | null;
    attempt: number;
    latencyMs: number;
    queueWaitMs: number;
};

type GateTaskOptions = {
    sessionId?: string;
    requestId: string;
    shouldRetryError?: (error: unknown) => { retry: boolean; maxAttemptsForError?: number; reasonCode: string; httpStatus?: number | null };
};

let activeRequests = 0;
let pausedUntil = 0;
const waiters: Array<{ resolve: () => void; reject: (err: Error) => void; timer: NodeJS.Timeout }> = [];

// Token bucket for RPM
let tokens = 0;
let lastRefillAt = Date.now();

// Per-session retry budget counter
const sessionRetries = new Map<string, number>();

function refillTokens(rpm: number) {
    const now = Date.now();
    if (tokens === 0 && lastRefillAt === 0) {
        tokens = rpm;
        lastRefillAt = now;
        return;
    }
    const elapsedMs = Math.max(0, now - lastRefillAt);
    const refill = (elapsedMs / 60000) * rpm;
    if (refill > 0) {
        tokens = Math.min(rpm, (tokens || rpm) + refill);
        lastRefillAt = now;
    }
}

async function waitForToken(rpm: number, deadlineAt: number): Promise<void> {
    while (true) {
        refillTokens(rpm);
        if (tokens >= 1) {
            tokens -= 1;
            return;
        }
        const waitMs = Math.min(500, Math.ceil((1 - tokens) * (60000 / rpm)));
        if (Date.now() + waitMs > deadlineAt) {
            throw new Error('QUEUE_TIMEOUT');
        }
        await new Promise(resolve => setTimeout(resolve, waitMs));
    }
}

async function acquireSlot(maxConcurrency: number, queueTimeoutMs: number): Promise<number> {
    const queuedAt = Date.now();
    if (activeRequests < maxConcurrency && waiters.length === 0) {
        activeRequests++;
        return 0;
    }
    await new Promise<void>((resolve, reject) => {
        const entry = {
            resolve: () => {
                clearTimeout(entry.timer);
                resolve();
            },
            reject: (err: Error) => {
                clearTimeout(entry.timer);
                reject(err);
            },
            timer: setTimeout(() => {
                const idx = waiters.indexOf(entry);
                if (idx >= 0) waiters.splice(idx, 1);
                reject(new Error('QUEUE_TIMEOUT'));
            }, queueTimeoutMs)
        };
        waiters.push(entry);
    });
    return Date.now() - queuedAt;
}

function releaseSlot() {
    const next = waiters.shift();
    if (next) {
        next.resolve();
    } else {
        activeRequests = Math.max(0, activeRequests - 1);
    }
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
    if (!headerValue) return null;
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.max(1000, Math.ceil(seconds * 1000));
    }
    const dateMs = Date.parse(headerValue);
    if (Number.isFinite(dateMs)) {
        return Math.max(1000, dateMs - Date.now());
    }
    return null;
}

export function notifyProviderCooldown(retryAfterHeader: string | null, status: number | null) {
    if (status === 429 || status === 503) {
        const delayMs = parseRetryAfterMs(retryAfterHeader) ?? getLlmGateConfig().baseBackoffMs;
        pausedUntil = Math.max(pausedUntil, Date.now() + delayMs);
    }
}

export function computeBackoffWithJitterMs(attempt: number, baseMs: number, maxMs: number): number {
    const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
    const jitter = Math.floor(Math.random() * Math.min(500, Math.max(100, exp * 0.25)));
    return Math.min(maxMs, exp + jitter);
}

const NON_RETRYABLE_CODES = new Set([
    'LLM_API_KEY_MISSING',
    'LLM_BASE_URL_MISSING',
    'LLM_MODEL_MISSING',
    'LLM_PROVIDER_REQUIRED',
    'UNSUPPORTED_LLM_API_TYPE',
    'INVALID_LLM_BASE_URL',
    'INVALID_LLM_TIMEOUT',
    'INVALID_PLANNING_REQUEST',
    'TOOL_CHOICE_POLICY_REQUIRED',
    'LLM_REFUSED',
    'LLM_RESPONSE_TRUNCATED',
    'NO_TOOL_CALL_RETURNED',
    'INVALID_NATIVE_TOOL_CALL',
    'INVALID_TOOL_NAME',
    'INVALID_TOOL_ARGUMENTS',
    'TOOL_NOT_AVAILABLE',
    'INSUFFICIENT_CONTEXT',
    'INVALID_DYNAMIC_PLAN',
    'FORBIDDEN'
]);

export function classifyLlmFailure(error: unknown, httpStatus: number | null): {
    retryable: boolean;
    maxAttemptsForError?: number;
    reasonCode: string;
} {
    const msg = error instanceof Error ? error.message : 'PROVIDER_REQUEST_FAILED';
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 400) {
        return { retryable: false, reasonCode: httpStatus === 401 || httpStatus === 403 ? 'FORBIDDEN' : 'PROVIDER_REQUEST_FAILED' };
    }
    if (NON_RETRYABLE_CODES.has(msg)) {
        return { retryable: false, reasonCode: msg };
    }
    if (msg === 'QUEUE_TIMEOUT' || msg === 'RETRY_BUDGET_EXCEEDED') {
        return { retryable: false, reasonCode: msg };
    }
    if (msg === 'PROVIDER_TIMEOUT' || msg === 'PROVIDER_UNAVAILABLE' || [429, 502, 503, 504].includes(httpStatus ?? 0)) {
        return { retryable: true, reasonCode: msg };
    }
    return { retryable: false, reasonCode: msg };
}

export function clearSessionRetryBudget(sessionId: string) {
    sessionRetries.delete(sessionId);
}

// sử lý timeout retry giới hạn gọi llm
export async function runWithProviderGate<T>(
    options: GateTaskOptions,
    fn: (attempt: number, timeoutMs: number) => Promise<{ result: T; httpStatus: number | null }>
): Promise<ProviderCallResult<T>> {
    const cfg = getLlmGateConfig();
    const maxAttempts = 1 + cfg.maxRetries;
    const sessionKey = options.sessionId || options.requestId;

    for (let attempt = 1; ; attempt++) {
        const queueWaitMs = await acquireSlot(cfg.maxConcurrency, cfg.queueTimeoutMs);
        let released = false;
        const attemptStart = Date.now();
        let httpStatus: number | null = null;
        try {
            const deadlineAt = attemptStart + cfg.queueTimeoutMs;
            while (pausedUntil > Date.now()) {
                const remaining = pausedUntil - Date.now();
                if (Date.now() + remaining > deadlineAt) {
                    throw new Error('PROVIDER_UNAVAILABLE');
                }
                await new Promise(resolve => setTimeout(resolve, remaining));
            }
            await waitForToken(cfg.requestsPerMinute, deadlineAt);
            const { result, httpStatus: status } = await fn(attempt, cfg.timeoutMs);
            httpStatus = status;
            const latencyMs = Date.now() - attemptStart;
            console.info('[ProviderGate]', JSON.stringify({
                requestId: options.requestId, sessionId: options.sessionId, pid: process.pid,
                cooldownMs: Math.max(0, pausedUntil - Date.now()),
                httpStatus,
                attempt,
                delayMs: 0,
                queueWaitMs,
                latencyMs,
                reasonCode: 'OK'
            }));
            return { value: result, httpStatus, attempt, latencyMs, queueWaitMs };
        } catch (error) {
            const latencyMs = Date.now() - attemptStart;
            const classified = options.shouldRetryError
                ? (() => {
                    const c = options.shouldRetryError(error);
                    httpStatus = c.httpStatus ?? null;
                    return { retryable: c.retry, maxAttemptsForError: c.maxAttemptsForError, reasonCode: c.reasonCode };
                })()
                : classifyLlmFailure(error, httpStatus);
            const effectiveMax = Math.min(maxAttempts, classified.maxAttemptsForError ?? maxAttempts);
            const usedBudget = sessionRetries.get(sessionKey) ?? 0;
            const canRetry = pausedUntil - Date.now() <= cfg.queueTimeoutMs && classified.retryable && attempt < effectiveMax && usedBudget < cfg.sessionRetryBudget;
            const delayMs = canRetry
                ? Math.max(
                    pausedUntil > Date.now() ? pausedUntil - Date.now() : 0,
                    computeBackoffWithJitterMs(attempt, cfg.baseBackoffMs, cfg.maxBackoffMs)
                )
                : 0;
            console.warn('[ProviderGate]', JSON.stringify({
                requestId: options.requestId, sessionId: options.sessionId, pid: process.pid,
                cooldownMs: Math.max(0, pausedUntil - Date.now()),
                httpStatus,
                attempt,
                delayMs,
                queueWaitMs,
                latencyMs,
                failure: httpStatus === 429 ? 'RATE_LIMIT' : httpStatus === 401 || httpStatus === 403 ? 'AUTH' :
                    error instanceof SyntaxError ? 'INVALID_RESPONSE' : classified.reasonCode,
                reasonCode: !canRetry && classified.retryable && usedBudget >= cfg.sessionRetryBudget
                    ? 'RETRY_BUDGET_EXCEEDED'
                    : classified.reasonCode
            }));
            if (!canRetry) {
                throw error;
            }
            sessionRetries.set(sessionKey, usedBudget + 1);
            releaseSlot();
            released = true;
            await new Promise(resolve => setTimeout(resolve, delayMs));
        } finally {
            if (!released) releaseSlot();
            if (!options.sessionId && !released) sessionRetries.delete(sessionKey);
        }
    }
}
