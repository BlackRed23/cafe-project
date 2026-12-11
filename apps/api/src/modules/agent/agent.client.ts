import { prisma, prepareInventoryAlert, readCommittedInventoryEventScope, type InventoryBusinessEvent } from '@cafe-project/database';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';
import { agentFailureLogService } from './agent-failure-log.service';

type ScanInventoryInput = {
    inventoryObservationOnly?: true;
    createPendingPurchaseRequests?: true;
    productIds?: string[];
    ingredientIds?: string[];
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    scanBatch?: boolean;
    triggerType?: string;
    sourceType?: string;
    sourceId?: string;
    note?: string;
};

type RecommendReorderInput = {
    productIds?: string[];
    ingredientIds?: string[];
    scope?: 'ALL' | 'PRODUCT' | 'INGREDIENT';
    force?: boolean;
};

const AGENT_SERVICE_URL = process.env.AGENT_BASE_URL || 'http://localhost:5055';
const internalSecret = () => {
    const secret = process.env.AGENT_INTERNAL_TOKEN;
    if (!secret || !/^[A-Za-z0-9_-]{43,}$/.test(secret) || new Set(secret).size < 12)
        throw new AgentServiceError('Invalid internal Agent authentication configuration.', 503);
    return secret;
};
const authorize = async (method: string, path: string, userId?: string) => {
    if (method === 'POST' && path === '/internal/agent/logs' && !userId) return;
    if (!userId) throw new AgentServiceError('Forbidden', 403);
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } })
        .catch(() => { throw new AgentServiceError('Agent authorization unavailable.', 503); });
    const roles = (method === 'GET' && path === '/internal/agent/logs') ||
        (method === 'POST' && path === '/internal/agent/business-event')
        ? ['ADMIN', 'STAFF'] : ['ADMIN'];
    if (!user?.isActive || !roles.includes(user.role)) throw new AgentServiceError('Forbidden', 403);
};
const rethrowSecurityError = (error: unknown) => {
    if (error instanceof AgentServiceError && [401, 403, 503].includes(error.statusCode || 0)) throw error;
};
const configuredTimeout = Number(process.env.AGENT_SERVICE_TIMEOUT_MS || '5000');
const AGENT_SERVICE_TIMEOUT_MS = Number.isSafeInteger(configuredTimeout) &&
    configuredTimeout > 0 && configuredTimeout <= 300000 ? configuredTimeout : 5000;
// Scan includes provider, Registry reads, source revalidation and audit.
// The Agent process owns its workflow flags; API must not depend on copies
// of those flags to allow sufficient time for a bounded scan response.
const scanDeadline = (method: string, path: string) =>
    path === '/internal/agent/ai-purchase-proposal' || path.startsWith('/internal/agent/inventory-analysis')
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 15000) :
    method === 'POST' && ['/internal/agent/scan-inventory', '/internal/agent/workflow-verification',
        '/internal/agent/business-event'].includes(path)
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 180000) : AGENT_SERVICE_TIMEOUT_MS;

class AgentServiceError extends Error {
    constructor(message: string, readonly statusCode?: number) {
        super(message);
    }
}

export const resumeGraphPurchasing = (input: { scanSessionId: string; ingredientIds: string[] }, actorId: string) =>
    requestJson<unknown>('POST', '/internal/agent/graph-purchasing-resume', input, undefined, actorId);

export const scanCommittedBusinessEvent = async (triggerType: InventoryBusinessEvent['triggerType'],
    sourceId: string, actorId: string): Promise<unknown> => {
    const event = { triggerType, sourceId, actorId };
    // Validate the committed source and evaluate stock BEFORE contacting Agent.
    // Skip safe stock without open purchasing work; deduplicate the event, not the shortage episode.
    const scope = await readCommittedInventoryEventScope(prisma, event);
    let pending = false;
    for (const [kind, ids] of [['INGREDIENT', scope.ingredientIds], ['PRODUCT', scope.productIds]] as const) {
        for (const id of ids) {
            if (await prepareInventoryAlert(prisma, kind, id, event)) pending = true;
        }
    }
    console.info('[AI_AGENT] Inventory event evaluated', { ...event, ...scope, qualified: pending });
    if (!pending) return { status: 'NO_NEW_SHORTAGE', scans: [] };
    if ((await prisma.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false') {
        console.info('[AI_AGENT] Inventory event deferred: AI disabled', event);
        return { status: 'DISABLED', scans: [] };
    }
    try {
        const result = await requestJson<unknown>('POST', '/internal/agent/business-event', event, undefined, actorId);
        console.info('[AI_AGENT] Inventory event response', { ...event, status: typeof result === 'object' && result !== null && 'status' in result ? result.status : 'UNKNOWN' });
        return result;
    } catch (error) {
        // The durable PENDING/RUNNING episode survives service downtime;
        // the existing scheduled scan can pick it up.
        await agentFailureLogService.createServiceUnavailableLog({ triggerType, sourceId,
            scope: 'ALL', ingredientIds: scope.ingredientIds, productIds: scope.productIds }, error, actorId);
        throw error;
    }
};

export const startWorkflowVerificationViaAgentService = async (ingredientId: string, actorId: string): Promise<unknown> => {
    try {
        return await requestJson<unknown>('POST', '/internal/agent/workflow-verification', { ingredientId }, undefined, actorId);
    } catch (error) {
        rethrowSecurityError(error);
        await agentFailureLogService.createServiceUnavailableLog({ triggerType: 'MANUAL_ADMIN_SCAN', scope: 'INGREDIENT',
            ingredientIds: [ingredientId], sourceType: 'MANUAL', sourceId: ingredientId }, error, actorId);
        return { state: 'UNCONFIRMED' };
    }
};

const buildUrl = (path: string, query?: Record<string, unknown>) => {
    const url = new URL(path, AGENT_SERVICE_URL);
    if (query) {
        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
        }
    }
    return url;
};

const requestJson = async <T>(method: 'GET' | 'POST', path: string, body?: unknown, query?: Record<string, unknown>, userId?: string): Promise<T> => {
    const token = internalSecret();
    await authorize(method, path, userId);
    const deadline = path === '/internal/agent/supplier-terms-selection' ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 35000) :
        path === '/internal/agent/graph-purchasing-resume'
        ? Math.max(AGENT_SERVICE_TIMEOUT_MS, 30000) : scanDeadline(method, path);
    return new Promise<T>((resolve, reject) => {
        const url = buildUrl(path, query);
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const transport = url.protocol === 'https:' ? https : http;
        const req = transport.request(
            url,
            {
                method,
                timeout: deadline,
                headers: {
                    'x-agent-internal-token': token,
                    'x-agent-principal': path === '/internal/agent/business-event' ? 'business-event' :
                        userId ? 'user' : 'system',
                    ...(userId ? { 'x-agent-user-id': userId } : {}),
                    ...(payload
                        ? {
                              'content-type': 'application/json',
                              'content-length': Buffer.byteLength(payload)
                          }
                        : {})
                }
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
                res.on('end', () => {
                    try {
                        const raw = Buffer.concat(chunks).toString('utf8');
                        const parsed = raw ? JSON.parse(raw) : {};
                        if ((res.statusCode || 500) >= 400) {
                            reject(new AgentServiceError('Agent service request failed.', res.statusCode));
                            return;
                        }
                        resolve((parsed?.data ?? parsed) as T);
                    } catch {
                        reject(new AgentServiceError('Invalid Agent service response.'));
                    }
                });
            }
        );

        req.on('timeout', () => {
            req.destroy(new AgentServiceError(`Agent service timeout after ${deadline}ms.`));
        });
        req.on('error', (error) => reject(error instanceof AgentServiceError
            ? error : new AgentServiceError('Agent service unavailable.')));
        if (payload) req.write(payload);
        req.end();
    }).catch((error: unknown) => {
        throw error instanceof AgentServiceError ? error : new AgentServiceError('Agent service unavailable.');
    });
};

export type AgentInventoryScan = {
    results?: Array<Record<string, unknown>>;
    createdPurchaseRequests?: Array<Record<string, unknown>>;
    scanSessionId?: string;
    agentWarning?: string;
};

export const aiPurchaseProposalStatusViaAgentService = (actorId: string, sessionId?: string) =>
    requestJson<{ running: boolean; cooldownRemainingSeconds: number }>('GET', '/internal/agent/ai-purchase-proposal', undefined, { sessionId }, actorId);

export const proposePurchasesViaAgentService = (actorId: string) =>
    requestJson<AgentInventoryScan>('POST', '/internal/agent/ai-purchase-proposal', {}, undefined, actorId);

export const retryFailedPurchaseScanViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/retry-failed`, {}, undefined, actorId);

export const excludeFailedPurchaseScanViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/ai-purchase-proposal/${encodeURIComponent(sessionId)}/exclude-failed`, {}, undefined, actorId);

export const startInventoryAnalysisViaAgentService = (
    purpose: 'PACKAGED_INVENTORY_ANALYSIS' | 'PREPARED_INVENTORY_ANALYSIS',
    input: { productIds?: string[]; ingredientIds?: string[] },
    actorId: string
) =>
    requestJson<unknown>('POST', '/internal/agent/inventory-analysis', { purpose, ...input }, undefined, actorId);

export const getInventoryAnalysisStatusViaAgentService = (
    actorId: string,
    query: { purpose?: 'PACKAGED_INVENTORY_ANALYSIS' | 'PREPARED_INVENTORY_ANALYSIS'; sessionId?: string }
) =>
    requestJson<unknown>('GET', '/internal/agent/inventory-analysis/status', undefined, query, actorId);

export const retryFailedInventoryAnalysisViaAgentService = (sessionId: string, actorId: string) =>
    requestJson<unknown>('POST', `/internal/agent/inventory-analysis/${encodeURIComponent(sessionId)}/retry-failed`, {}, undefined, actorId);

export const scanInventoryViaAgentService = async (input: ScanInventoryInput, userId?: string): Promise<AgentInventoryScan> => {
    try {
        return await requestJson<AgentInventoryScan>('POST', '/internal/agent/scan-inventory', { input }, undefined, userId);
    } catch (error) {
        rethrowSecurityError(error);
        const log = await agentFailureLogService.createServiceUnavailableLog(input, error, userId);
        return {
            results: [log],
            createdPurchaseRequests: [],
            agentWarning: log.message
        };
    }
};

export const getAgentLogsViaAgentService = async (query: Record<string, unknown> = {}, userId?: string) => {
    try {
        return await requestJson<unknown>('GET', '/internal/agent/logs', undefined, query, userId);
    } catch (error) {
        rethrowSecurityError(error);
        await agentFailureLogService.createServiceUnavailableLog({ triggerType: 'GET_AGENT_LOGS' }, error);
        return agentFailureLogService.listLogs(query);
    }
};

export const recommendReorderViaAgentService = (input: RecommendReorderInput, userId: string) =>
    requestJson<unknown>('POST', '/internal/agent/recommend-reorder', { input }, undefined, userId);

export const selectSupplierTermsViaAgentService = (evidence: unknown, actorId: string) =>
    requestJson<{ state: 'SELECTED' | 'DISABLED' | 'UNAVAILABLE'; candidateIndex?: number }>(
        'POST', '/internal/agent/supplier-terms-selection', evidence, undefined, actorId);

export const getRecommendationsViaAgentService = (userId?: string) =>
    requestJson<unknown>('GET', '/internal/agent/recommendations', undefined, undefined, userId);

export const createPurchaseRequestFromRecommendationViaAgentService = (id: string, userId: string) =>
    requestJson<unknown>('POST', `/internal/agent/recommendations/${id}/create-purchase-request`, {}, undefined, userId);

export const createAgentLogViaAgentService = async (input: Record<string, unknown>) => {
    try {
        return await requestJson<unknown>('POST', '/internal/agent/logs', input);
    } catch (error) {
        rethrowSecurityError(error);
        return agentFailureLogService.createServiceUnavailableLog({ triggerType: asString(input.action) }, error);
    }
};

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
