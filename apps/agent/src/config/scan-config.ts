import './env';

function intEnv(name: string, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER): number {
    const raw = process.env[name];
    if (!raw || !raw.trim()) return fallback;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
    return parsed;
}

export function getScanConfig(env: Record<string, string | undefined> = process.env) {
    const num = (name: string, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER) => {
        const raw = env[name];
        if (!raw || !raw.trim()) return fallback;
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
    };
    return {
        recoveryIntervalMs: num('AGENT_RECOVERY_INTERVAL_MS', 300000, 10000, 86400000),
        pollIntervalMs: num('AGENT_SCAN_POLL_MS', 2000, 500, 60000),
        heartbeatIntervalMs: num('AGENT_SCAN_HEARTBEAT_MS', 15000, 1000, 60000),
        leaseMs: num('AGENT_SCAN_LEASE_MS', 90000, 10000, 600000),
        cooldownMs: num('AGENT_SCAN_COOLDOWN_MS', 300000, 0, 3600000),
        concurrency: num('AGENT_SCAN_CONCURRENCY', 3, 1, 10),
        evidenceFreshMs: num('AGENT_SCAN_EVIDENCE_FRESH_MS', 240000, 10000, 300000),
        itemMaxAttempts: num('AGENT_SCAN_ITEM_MAX_ATTEMPTS', 2, 1, 5),
        cacheTtlMs: num('AGENT_SCAN_CACHE_TTL_MS', 30 * 60 * 1000, 0, 24 * 60 * 60 * 1000),
        analysisPolicyVersion: (env.ANALYSIS_POLICY_VERSION || 'v1').trim() || 'v1',
        reconcileMaxRetries: num('AGENT_SCAN_RECONCILE_MAX_RETRIES', 5, 1, 20),
        // Same default (true) as manual ADMIN scan prefilter unless explicitly disabled.
        includeNearThreshold: !/^(false|0|no)$/i.test((env.AGENT_SCAN_INCLUDE_NEAR_THRESHOLD ?? '').trim()),
        // Shared mode flags for scan orchestrator, batch commit and scheduled runScan.
        graphReadOnlyEnabled: env.AGENT_GRAPH_READONLY === 'YES' && env.AGENT_GRAPH_PG_READONLY === 'YES',
        orchestratorGraphEnabled: env.AGENT_GRAPH_READONLY === 'YES' && env.AGENT_GRAPH_PG_READONLY === 'YES' &&
            env.AGENT_GRAPH_LLM_READ_PLANNER === 'YES',
        autoPendingPrEnabled: env.AGENT_AUTO_PENDING_PR === 'YES' && env.AGENT_GRAPH_PG_READONLY === 'YES' &&
            env.AGENT_GRAPH_LLM_READ_PLANNER === 'YES',
        scheduledScanMode: !(env.AGENT_GRAPH_READONLY === 'YES' && env.AGENT_GRAPH_PG_READONLY === 'YES')
            ? ('LOG_ONLY' as const)
            : (env.AGENT_AUTO_PENDING_PR === 'YES' && env.AGENT_GRAPH_LLM_READ_PLANNER === 'YES'
                ? ('GRAPH_AUTO_PENDING_PR' as const)
                : ('GRAPH_READONLY' as const)),
    };
}

export function getLlmGateConfig(env: Record<string, string | undefined> = process.env) {
    const num = (name: string, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER) => {
        const raw = env[name];
        if (!raw || !raw.trim()) return fallback;
        const parsed = Number.parseInt(raw, 10);
        return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
    };
    return {
        maxConcurrency: num('LLM_MAX_CONCURRENCY', 2, 1, 10),
        requestsPerMinute: num('LLM_RPM_LIMIT', 60, 1, 1000),
        timeoutMs: num('LLM_TIMEOUT_MS', 30000, 1000, 120000),
        queueTimeoutMs: num('LLM_QUEUE_TIMEOUT_MS', 30000, 1000, 120000),
        maxRetries: num('LLM_MAX_RETRIES', 2, 0, 5),
        sessionRetryBudget: num('LLM_SESSION_RETRY_BUDGET', 15, 0, 100),
        baseBackoffMs: num('LLM_BASE_BACKOFF_MS', 1000, 100, 30000),
        maxBackoffMs: num('LLM_MAX_BACKOFF_MS', 15000, 1000, 60000),
    };
}

export { intEnv };
