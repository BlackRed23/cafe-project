import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { URL } from 'node:url';
import dotenv from 'dotenv';
import { requireInternalSecret, validInternalToken, requireAgentUser } from './internal-auth';
import { agentService, type RecommendReorderInput, type ScanInventoryInput } from './services/agent.service';
import { executeApprovedPurchaseProposal } from './integrations/backend/purchase-proposal-client';
import { recordAgentInternalDenial } from './services/security/agent-denial-audit';
import { backendReadBaseUrl } from './integrations/backend/demand-risk';
import { z } from 'zod';
import { startPurchaseScanWorker, validScanSessionId } from './services/purchase-scan-session';
import { retryFailedScanItems, excludeFailedScanItems } from './services/scan-orchestrator';
import { recoverScanOnStartup } from './services/scan-recovery';
import {
    enqueueInventoryAnalysis,
    getInventoryAnalysisStatus,
    recoverInventoryAnalysisOnStartup,
    retryFailedInventoryAnalysisItems,
    startInventoryAnalysisWorker,
    validInventoryAnalysisSessionId
} from './services/inventory-analysis-session';
import { runInventoryAnalysisSession } from './services/inventory-analysis.service';
import { getScanConfig } from './config/scan-config';
import { runtimeEvent } from './integrations/llm/demo-trace';
import { recoverPendingInventoryAlerts } from './services/restricted-analysis';

dotenv.config();


const AGENT_HOST = process.env.AGENT_HOST || '127.0.0.1';

const AGENT_PORT = Number.parseInt(
    process.env.PORT || process.env.AGENT_PORT || '5055',
    10
);

requireInternalSecret();
if (process.env.AGENT_GRAPH_BACKEND_RISK === 'YES') {
    if (!process.env.AGENT_BACKEND_READ_BASE_URL && !process.env.API_INTERNAL_BASE_URL) {
        throw new Error('Backend risk read URL is missing: set AGENT_BACKEND_READ_BASE_URL or API_INTERNAL_BASE_URL.');
    }
    try {
        backendReadBaseUrl();
    } catch {
        throw new Error('Backend risk read URL is invalid: use an allowed API origin without a path or credentials.');
    }
}

const sendJson = (res: ServerResponse, statusCode: number, payload: unknown) => {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(body)
    });
    res.end(body);
};

const readJsonBody = async <T = unknown>(req: IncomingMessage): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('error', reject);
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) return resolve({} as T);
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error('Invalid JSON body.'));
            }
        });
    });

const getQuery = (url: URL) => Object.fromEntries(url.searchParams.entries());

const requireInternalToken = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const token = req.headers['x-agent-internal-token'];
    if (!validInternalToken(token)) {
        await recordAgentInternalDenial('INVALID_INTERNAL_TOKEN', req.method);
        sendJson(res, 401, { message: 'Unauthorized' });
        return false;
    }
    return true;
};

export const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url || '/', 'http://agent.internal');
    const method = req.method || 'GET';

    try {
        if (method === 'GET' && url.pathname === '/health') {
            return sendJson(res, 200, { status: 'OK' });
        }

        if (!url.pathname.startsWith('/internal/agent/')) {
            return sendJson(res, 404, { message: 'Not found' });
        }

        if (!await requireInternalToken(req, res)) return;
        // Only the authenticated backend may assert identity; JSON is never an identity source.
        const systemLog = method === 'POST' && url.pathname === '/internal/agent/logs'
            && req.headers['x-agent-principal'] === 'system';
        const businessEvent = method === 'POST' && url.pathname === '/internal/agent/business-event'
            && req.headers['x-agent-principal'] === 'business-event';
        let userId: string | undefined;
        try {
            userId = systemLog ? undefined : await requireAgentUser(req.headers['x-agent-user-id'],
                businessEvent
                    ? ['ADMIN', 'STAFF'] : ['ADMIN']);
        } catch (error) {
            await recordAgentInternalDenial('INTERNAL_PRINCIPAL_FORBIDDEN', method);
            throw error;
        }

        if (businessEvent) {
            const { businessEventSchema, runCommittedBusinessEvent } = await import('./services/restricted-analysis');
            const parsed = businessEventSchema.safeParse(await readJsonBody(req));
            if (!parsed.success || parsed.data.actorId !== userId) {
                await recordAgentInternalDenial('BUSINESS_EVENT_UNVERIFIED', method);
                return sendJson(res, 403, { message: 'Business event denied.' });
            }
            let data;
            try {
                data = await runCommittedBusinessEvent(parsed.data);
            } catch (error) {
                if (error instanceof Error &&
                    ['BUSINESS_EVENT_FORBIDDEN', 'BUSINESS_EVENT_UNVERIFIED'].includes(error.message)) {
                    await recordAgentInternalDenial('BUSINESS_EVENT_UNVERIFIED', method);
                }
                throw error;
            }
            return sendJson(res, 200, { data });
        }

        // Dedicated verification entry: old servers return 404 rather than
        // ignoring a new request flag and entering legacy purchasing logic.
        if (method === 'POST' && url.pathname === '/internal/agent/workflow-verification') {
            const parsed = z.strictObject({ ingredientId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/) }).safeParse(await readJsonBody(req));
            if (!parsed.success) return sendJson(res, 400, { message: 'Invalid ingredient.' });
            const required = ['AGENT_GRAPH_READONLY', 'AGENT_GRAPH_PG_READONLY', 'AGENT_D4_PURCHASING_INTELLIGENCE',
                'AGENT_GRAPH_LLM_READ_PLANNER', 'AGENT_GRAPH_BACKEND_RISK', 'AGENT_ACT_READ_EXECUTION'];
            if (required.some(key => process.env[key] !== 'YES') || process.env.AGENT_GRAPH_PURCHASING === 'YES') {
                return sendJson(res, 200, { data: { state: 'MODE_UNAVAILABLE' } });
            }
            const result = await agentService.scanInventory({
                scope: 'INGREDIENT', ingredientIds: [parsed.data.ingredientId],
                triggerType: 'MANUAL_ADMIN_SCAN', sourceType: 'MANUAL', sourceId: parsed.data.ingredientId
            }, userId!);
            const scan = z.object({
                scanSessionId: z.string().regex(/^scan_[0-9]+_[a-z0-9]+$/).optional(),
                graph: z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }).nullable().optional(),
                cooldownRemainingSeconds: z.number().int().positive().optional(), activeScanSessionId: z.string().optional(),
                results: z.array(z.object({ result: z.string().optional(), reason: z.string().nullable().optional() })).optional()
            }).safeParse(result);
            if (!scan.success) return sendJson(res, 200, { data: { state: 'UNCONFIRMED' } });
            const value = scan.data;
            const state = value.graph ? 'RECORDED' : value.cooldownRemainingSeconds ? 'COOLDOWN' : value.activeScanSessionId ? 'BUSY' :
                value.results?.some(log => log.result === 'SKIPPED_DISABLED' || log.reason === 'AI_DISABLED') ? 'DISABLED' : 'NO_EVIDENCE';
            return sendJson(res, 200, {
                data: {
                    state, scanSessionId: value.scanSessionId, graphId: value.graph?.id,
                    cooldownRemainingSeconds: value.cooldownRemainingSeconds
                }
            });
        }
        // The manual purchase proposal routes share the authenticated ADMIN
        // principal above; the service owns the lock, cooldown and PR policy.
        if (url.pathname === '/internal/agent/ai-purchase-proposal') {
            if (method === 'GET') {
                const sessionId = url.searchParams.get('sessionId') ?? undefined;
                if (sessionId && !validScanSessionId(sessionId)) return sendJson(res, 400, { message: 'Invalid scan session.' });
                const data = await agentService.aiPurchaseProposalStatus(userId!, sessionId);
                return sendJson(res, 200, { data });
            }
            if (method === 'POST') {
                const parsed = z.strictObject({}).safeParse(await readJsonBody(req).catch(() => null));
                if (!parsed.success) return sendJson(res, 400, { message: 'Only an empty proposal request is allowed.' });
                const data = await agentService.proposePurchases(userId!);
                return sendJson(res, 202, { data });
            }
        }
        const retryMatch = url.pathname.match(/^\/internal\/agent\/ai-purchase-proposal\/([^/]+)\/retry-failed$/);
        if (method === 'POST' && retryMatch) {
            const sessionId = retryMatch[1]!;
            if (!validScanSessionId(sessionId)) return sendJson(res, 400, { message: 'Invalid scan session.' });
            const data = await retryFailedScanItems(sessionId, userId!);
            return sendJson(res, 200, { data });
        }
        const excludeMatch = url.pathname.match(/^\/internal\/agent\/ai-purchase-proposal\/([^/]+)\/exclude-failed$/);
        if (method === 'POST' && excludeMatch) {
            const sessionId = excludeMatch[1]!;
            if (!validScanSessionId(sessionId)) return sendJson(res, 400, { message: 'Invalid scan session.' });
            const data = await excludeFailedScanItems(sessionId, userId!);
            return sendJson(res, 200, { data });
        }

        // Isolated Inventory Analysis endpoints (PACKAGED / PREPARED — zero purchasing access).
        if (method === 'POST' && url.pathname === '/internal/agent/inventory-analysis') {
            const parsed = z.strictObject({
                purpose: z.enum(['PACKAGED_INVENTORY_ANALYSIS', 'PREPARED_INVENTORY_ANALYSIS']),
                productIds: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)).max(200).optional(),
                ingredientIds: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)).max(200).optional()
            }).safeParse(await readJsonBody(req).catch(() => null));
            if (!parsed.success) return sendJson(res, 400, { message: 'Invalid inventory analysis request.' });
            const data = await enqueueInventoryAnalysis(userId!, parsed.data);
            return sendJson(res, 202, { data });
        }
        if (method === 'GET' && url.pathname === '/internal/agent/inventory-analysis/status') {
            const purposeParam = url.searchParams.get('purpose') ?? undefined;
            const sessionId = url.searchParams.get('sessionId') ?? undefined;
            if (sessionId && !validInventoryAnalysisSessionId(sessionId)) {
                return sendJson(res, 400, { message: 'Invalid inventory analysis session.' });
            }
            if (purposeParam && purposeParam !== 'PACKAGED_INVENTORY_ANALYSIS' && purposeParam !== 'PREPARED_INVENTORY_ANALYSIS') {
                return sendJson(res, 400, { message: 'Invalid inventory analysis purpose.' });
            }
            const data = await getInventoryAnalysisStatus({
                purpose: purposeParam as 'PACKAGED_INVENTORY_ANALYSIS' | 'PREPARED_INVENTORY_ANALYSIS' | undefined,
                sessionId
            });
            return sendJson(res, 200, { data });
        }
        const invRetryMatch = url.pathname.match(/^\/internal\/agent\/inventory-analysis\/([^/]+)\/retry-failed$/);
        if (method === 'POST' && invRetryMatch) {
            const sessionId = invRetryMatch[1]!;
            if (!validInventoryAnalysisSessionId(sessionId)) {
                return sendJson(res, 400, { message: 'Invalid inventory analysis session.' });
            }
            const data = await retryFailedInventoryAnalysisItems(sessionId, userId!);
            return sendJson(res, 202, { data });
        }

        // tiếp nhận và quét tồn kho theo phạm vi
        if (method === 'POST' && url.pathname === '/internal/agent/scan-inventory') {
            const body = await readJsonBody<{ input?: ScanInventoryInput }>(req);
            const data = await agentService.scanInventory(body.input || {}, userId!);
            return sendJson(res, 200, { data });
        }
        if (method === 'POST' && url.pathname === '/internal/agent/graph-proposal-review') {
            const body = await readJsonBody<{ input: unknown }>(req);
            // User principal comes exclusively from verified internal headers,
            // NOT from the supplied JSON or a forged ADMIN JWT.
            const { runLiveReadOnlyProposalReview } = await import('./workflows/orchestration/read-only-graph');
            const data = await runLiveReadOnlyProposalReview(body.input, userId!);
            return sendJson(res, 200, { data });
        }
        if (method === 'POST' && url.pathname === '/internal/agent/graph-purchasing-resume') {
            const raw = await readJsonBody(req);
            const parsed = z.strictObject({
                scanSessionId: z.string().min(8).max(200),
                ingredientIds: z.array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/))
                    .min(1).max(4)
            }).safeParse(raw);
            if (!parsed.success || new Set(parsed.data.ingredientIds).size !== parsed.data.ingredientIds.length ||
                process.env.AGENT_GRAPH_PURCHASING !== 'YES') {
                return sendJson(res, 403, { message: 'Graph purchasing resume denied.' });
            }
            const { runLiveReadOnlyGraph } = await import('./workflows/orchestration/read-only-graph');
            const data = await runLiveReadOnlyGraph({
                scope: 'INGREDIENT',
                ingredientIds: parsed.data.ingredientIds
            }, userId!, parsed.data.scanSessionId,
                undefined, true);
            return sendJson(res, 200, { data });
        }
        if (method === 'POST' && url.pathname === '/internal/agent/graph-proposal-risk-review') {
            const body = await readJsonBody<{ input: unknown }>(req);
            const { runLiveReadOnlyJointReview } = await import('./workflows/orchestration/read-only-graph');
            const data = await runLiveReadOnlyJointReview(body.input, userId!);
            return sendJson(res, 200, { data });
        }

        if (method === 'GET' && url.pathname === '/internal/agent/logs') {
            const data = await agentService.logs(getQuery(url));
            return sendJson(res, 200, { data });
        }

        if (method === 'POST' && url.pathname === '/internal/agent/recommend-reorder') {
            const body = await readJsonBody<{ input?: RecommendReorderInput }>(req);
            const data = await agentService.recommendReorder(body.input || {}, userId!);
            return sendJson(res, 200, { data });
        }

        if (method === 'GET' && url.pathname === '/internal/agent/recommendations') {
            const data = await agentService.getRecommendations();
            return sendJson(res, 200, { data });
        }

        const executeMatch = url.pathname.match(/^\/internal\/agent\/purchase-proposals\/([^/]+)\/execute$/);
        if (method === 'POST' && executeMatch) {
            const body = await readJsonBody<{ version: number; contentHash: string; idempotencyKey: string }>(req);
            if (Object.keys(body).some(key => !['version', 'contentHash', 'idempotencyKey'].includes(key))) {
                return sendJson(res, 400, { message: 'Only approved proposal reference allowed.' });
            }
            const data = await executeApprovedPurchaseProposal(executeMatch[1], { version: body.version, contentHash: body.contentHash }, body.idempotencyKey);
            return sendJson(res, 200, { data });
        }
        const createPrMatch = url.pathname.match(/^\/internal\/agent\/recommendations\/([^/]+)\/create-purchase-request$/);
        if (method === 'POST' && createPrMatch) {
            await readJsonBody(req);
            const data = await agentService.createPurchaseRequestFromRecommendation(createPrMatch[1], userId!);
            return sendJson(res, 200, { data });
        }

        if (method === 'POST' && url.pathname === '/internal/agent/logs') {
            const body = await readJsonBody<Parameters<typeof agentService.createLog>[0] & { createdBy?: unknown }>(req);
            const log = { ...body, creator: userId ? { connect: { id: userId } } : undefined };
            delete log.createdBy;
            const data = await agentService.createLog(log);
            return sendJson(res, 201, { data });
        }

        return sendJson(res, 404, { message: 'Not found' });
    } catch (error) {
        // A second authenticated RESUME against the same durable Graph lease
        // is an ordinary concurrency conflict, not an internal HTTP 500.
        // The first invocation may finish normally; never retry a purchasing
        // WRITE here or expose internal checkpoint/credential details.
        if (error instanceof Error && error.message === 'GRAPH_RESUME_IN_PROGRESS') {
            return sendJson(res, 409, { message: 'Graph resume already in progress.' });
        }
        const statusCode = error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
            ? error.statusCode : 500;
        const message = statusCode === 403 ? 'Forbidden' : 'Agent service error.';
        return sendJson(res, statusCode, { message });
    }
};

/** Start the internal Agent HTTP server on the configured host and port. */
let activeServer: http.Server | undefined;
export const startServer = () => {
    if (activeServer) return activeServer;
    const server = http.createServer((req, res) => {
        handleRequest(req, res).catch(() => {
            sendJson(res, 500, { message: 'Agent service error.' });
        });
    });

    activeServer = server;
    const shutdown = () => server.close();
    const release = () => {
        if (activeServer === server) activeServer = undefined;
        process.off('SIGINT', shutdown);
        process.off('SIGTERM', shutdown);
    };
    server.once('close', release);
    server.on('error', (error: NodeJS.ErrnoException) => {
        if (!server.listening) release();
        if (error.code === 'EADDRINUSE') {
            console.error(`[agent-service] Port ${AGENT_PORT} is already in use on ${AGENT_HOST}.`);
            return;
        }
        console.error('[agent-service] Server failed to start:', error.code);
    });

    server.listen(AGENT_PORT, AGENT_HOST, () => {
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
        void recoverScanOnStartup().catch(err => console.warn('[ScanRecovery] startup', err instanceof Error ? err.name : 'FAILED'));
        void recoverInventoryAnalysisOnStartup().catch(err => console.warn('[InventoryAnalysis] startup', err instanceof Error ? err.name : 'FAILED'));
        // A restart during a lease must not strand its alert until the next daily scan.
        let recovering = false;
        const { recoveryIntervalMs, pollIntervalMs } = getScanConfig();
        const recoverAlerts = async (phase: 'STARTUP' | 'PERIODIC') => {
            if (recovering) return;
            recovering = true;
            try {
                await recoverPendingInventoryAlerts(phase);
            } catch {
                runtimeEvent('RECOVERY', 'ALERT_CHECK_FAILED', { phase }, true);
            } finally {
                recovering = false;
            }
        };
        void recoverAlerts('STARTUP');
        const recoveryTimer = setInterval(() => void recoverAlerts('PERIODIC'), recoveryIntervalMs);
        recoveryTimer.unref();
        const stop = startPurchaseScanWorker((actorId, request, execution) => agentService.scanInventory({ ...request, triggerType: 'MANUAL_ADMIN_SCAN', sourceType: 'AI_PURCHASE_PROPOSAL', createPendingPurchaseRequests: true }, actorId, execution));
        const stopAnalysis = startInventoryAnalysisWorker((request, handle) => runInventoryAnalysisSession(request, handle));
        runtimeEvent('SYSTEM', 'HTTP_LISTENING', { recoveryIntervalMs, pollIntervalMs, workers: ['purchase', 'analysis', 'alerts'] });
        server.once('close', () => { clearInterval(recoveryTimer); stop(); stopAnalysis(); });
    });

    return server;
};

if (require.main === module) {
    startServer();
}
