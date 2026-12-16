import { randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@cafe-project/database';
import type {
    InventoryAnalysisItemProgress,
    InventoryAnalysisPurpose,
    InventoryAnalysisResult,
    InventoryAnalysisScope,
    InventoryAnalysisSessionPhase,
    InventoryAnalysisSessionStatus
} from '@cafe-project/types';
import { AgentHttpError } from '../errors/http-error';
import { getScanConfig } from '../config/scan-config';

export type InventoryAnalysisRequest = {
    purpose: InventoryAnalysisPurpose;
    productIds?: string[];
    ingredientIds?: string[];
};

export type StoredAnalysisItem = {
    version: number;
    progress: InventoryAnalysisItemProgress;
    itemResult?: InventoryAnalysisResult;
    savedAt: number;
};

export type AnalysisSessionMeta = {
    version: number;
    id: string;
    actorId: string;
    purpose: InventoryAnalysisPurpose;
    scope: InventoryAnalysisScope;
    request: InventoryAnalysisRequest;
    phase: InventoryAnalysisSessionPhase;
    createdAt: number;
    finishedAt?: number;
    owner?: string;
    leaseUntil?: number;
    logId: string;
    totalCount: number;
    checkedCount: number;
    skippedSafeCount: number;
    result?: InventoryAnalysisResult;
    warning?: string;
};

export type AnalysisSession = AnalysisSessionMeta & {
    items: Record<string, StoredAnalysisItem>;
};

const NS = 'agent.inventory-analysis.';
const activeKey = (purpose: InventoryAnalysisPurpose) => `${NS}${purpose}.active`;
const latestKey = (purpose: InventoryAnalysisPurpose) => `${NS}${purpose}.latest`;
const metaKey = (id: string) => `${NS}session.${id}.meta`;
const itemKey = (id: string, itemType: 'PRODUCT' | 'INGREDIENT', itemId: string) =>
    `${NS}session.${id}.item.${itemType}.${itemId}`;
const itemPrefix = (id: string) => `${NS}session.${id}.item.`;
const lockName = (purpose: InventoryAnalysisPurpose) => `agent:inventory-analysis:${purpose}`;
const ALL_PURPOSES: readonly InventoryAnalysisPurpose[] = [
    'PACKAGED_INVENTORY_ANALYSIS',
    'PREPARED_INVENTORY_ANALYSIS'
];

export const validInventoryAnalysisSessionId = (value: string) =>
    /^inv_[0-9]+_[a-f0-9]{16}$/.test(value);

const isRunningPhase = (phase?: InventoryAnalysisSessionPhase) =>
    phase === 'QUEUED' || phase === 'RUNNING';

const scopeForPurpose = (purpose: InventoryAnalysisPurpose): InventoryAnalysisScope =>
    purpose === 'PACKAGED_INVENTORY_ANALYSIS' ? 'PRODUCT' : 'INGREDIENT';

const sessionActionForPurpose = (purpose: InventoryAnalysisPurpose): string =>
    purpose === 'PACKAGED_INVENTORY_ANALYSIS'
        ? 'PACKAGED_INVENTORY_ANALYSIS_SESSION'
        : 'PREPARED_INVENTORY_ANALYSIS_SESSION';

type DbClient = Prisma.TransactionClient | typeof prisma;

async function locked<T>(purpose: InventoryAnalysisPurpose, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const start = Date.now();
    let poolMs = 0, lockMs: number | undefined;
    return prisma.$transaction(async tx => {
        poolMs = Date.now() - start;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockName(purpose)}, 0))::text`;
        lockMs = Date.now() - start - poolMs;
        return fn(tx);
    }, { maxWait: 5000, timeout: 10000 }).finally(() => {
        if (Date.now() - start >= 1000 || process.env.AGENT_LOG_TRANSACTIONS === 'YES')
            console.info('[AgentTransaction]', { worker: 'inventory-analysis-session', pid: process.pid,
            poolMs, lockMs, transactionMs: Date.now() - start - poolMs });
    });
}

async function saveOptimistic(
    db: DbClient,
    settingKey: string,
    expectedVersion: number,
    build: (nextVersion: number) => unknown
): Promise<number> {
    const nextVersion = expectedVersion + 1;
    const value = JSON.stringify(build(nextVersion));
    if (expectedVersion === 0) {
        try {
            await db.systemSetting.create({ data: { key: settingKey, value } });
            return nextVersion;
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new Error('OPTIMISTIC_CONFLICT');
            }
            throw error;
        }
    }
    const updated = await db.$executeRaw`
        UPDATE "SystemSetting"
        SET "value" = ${value}, "updatedAt" = NOW()
        WHERE "key" = ${settingKey}
          AND ("value"::jsonb->>'version')::int = ${expectedVersion}
    `;
    if (updated === 0) throw new Error('OPTIMISTIC_CONFLICT');
    return nextVersion;
}

async function loadMetaById(db: DbClient, id: string): Promise<AnalysisSessionMeta | null> {
    if (!validInventoryAnalysisSessionId(id)) return null;
    const row = await db.systemSetting.findUnique({ where: { key: metaKey(id) } });
    if (!row) return null;
    return JSON.parse(row.value) as AnalysisSessionMeta;
}

async function loadLatestMeta(db: DbClient, purpose: InventoryAnalysisPurpose): Promise<AnalysisSessionMeta | null> {
    const latest = await db.systemSetting.findUnique({ where: { key: latestKey(purpose) } });
    if (!latest?.value) return null;
    return loadMetaById(db, latest.value);
}

async function loadItems(db: DbClient, id: string): Promise<Record<string, StoredAnalysisItem>> {
    const rows = await db.systemSetting.findMany({ where: { key: { startsWith: itemPrefix(id) } } });
    const items: Record<string, StoredAnalysisItem> = {};
    for (const row of rows) {
        const stored = JSON.parse(row.value) as StoredAnalysisItem;
        if (stored?.progress) {
            items[`${stored.progress.itemType}:${stored.progress.itemId}`] = stored;
        }
    }
    return items;
}

async function loadSession(db: DbClient, id: string): Promise<AnalysisSession | null> {
    const meta = await loadMetaById(db, id);
    if (!meta) return null;
    const items = await loadItems(db, meta.id);
    return { ...meta, items };
}

async function saveMeta(db: DbClient, meta: AnalysisSessionMeta): Promise<number> {
    const expected = meta.version ?? 0;
    const nextVersion = await saveOptimistic(db, metaKey(meta.id), expected, version => {
        const copy = { ...meta, version };
        delete (copy as Partial<AnalysisSession>).items;
        return copy;
    });
    meta.version = nextVersion;
    return nextVersion;
}

export async function saveAnalysisItemOptimistic(
    sessionId: string,
    progress: InventoryAnalysisItemProgress,
    itemResult?: InventoryAnalysisResult
): Promise<StoredAnalysisItem> {
    const key = itemKey(sessionId, progress.itemType, progress.itemId);
    for (let attempt = 0; attempt < 3; attempt++) {
        const existing = await prisma.systemSetting.findUnique({ where: { key } });
        const expectedVersion = existing ? ((JSON.parse(existing.value) as StoredAnalysisItem).version ?? 1) : 0;
        const savedAt = Date.now();
        try {
            const version = await saveOptimistic(prisma, key, expectedVersion, v => ({
                version: v,
                progress,
                ...(itemResult ? { itemResult } : {}),
                savedAt
            }));
            return { version, progress, itemResult, savedAt };
        } catch (error) {
            if (error instanceof Error && error.message === 'OPTIMISTIC_CONFLICT' && attempt < 2) continue;
            throw error;
        }
    }
    throw new Error('OPTIMISTIC_CONFLICT');
}

function toPublicStatus(session: AnalysisSession | null): InventoryAnalysisSessionStatus {
    if (!session) return { running: false, session: null };
    const itemList = Object.values(session.items).map(entry => entry.progress);
    const analyzedCount = itemList.filter(i => i.state === 'SUCCEEDED' || i.state === 'REUSED').length;
    const failedCount = itemList.filter(i => i.state === 'FAILED').length;
    const skippedSafeCount = Math.max(
        session.skippedSafeCount,
        itemList.filter(i => i.state === 'SKIPPED_SAFE').length
    );
    const checkedCount = Math.max(session.checkedCount, analyzedCount + failedCount + skippedSafeCount);

    return {
        running: isRunningPhase(session.phase),
        session: {
            analysisSessionId: session.id,
            purpose: session.purpose,
            scope: session.scope,
            phase: session.phase,
            createdAt: session.createdAt,
            finishedAt: session.finishedAt,
            totalCount: session.totalCount,
            checkedCount,
            analyzedCount,
            skippedSafeCount,
            failedCount,
            items: itemList,
            result: session.result,
            warning: session.warning
        }
    };
}

export async function enqueueInventoryAnalysis(
    actorId: string,
    request: InventoryAnalysisRequest
): Promise<InventoryAnalysisSessionStatus> {
    return locked(request.purpose, async tx => {
        const activeRow = await tx.systemSetting.findUnique({ where: { key: activeKey(request.purpose) } });
        if (activeRow?.value && validInventoryAnalysisSessionId(activeRow.value)) {
            const activeSession = await loadSession(tx, activeRow.value);
            if (activeSession && isRunningPhase(activeSession.phase)) {
                return toPublicStatus(activeSession);
            }
            await tx.systemSetting.deleteMany({ where: { key: activeKey(request.purpose) } });
        }

        const latest = await loadLatestMeta(tx, request.purpose);
        if (latest && isRunningPhase(latest.phase)) {
            const full = await loadSession(tx, latest.id);
            if (full) return toPublicStatus(full);
        }

        const id = 'inv_' + Date.now() + '_' + randomUUID().replace(/-/g, '').slice(0, 16);
        const createdAt = Date.now();
        const scope = scopeForPurpose(request.purpose);
        const log = await tx.agentLog.create({
            data: {
                action: sessionActionForPurpose(request.purpose),
                result: 'RUNNING',
                createdBy: actorId,
                triggered_at: new Date(createdAt),
                reference_type: 'InventoryAnalysis',
                reference_id: id,
                input: JSON.stringify({
                    analysisSessionId: id,
                    purpose: request.purpose,
                    scope,
                    productIds: request.productIds,
                    ingredientIds: request.ingredientIds,
                    startedAt: new Date(createdAt).toISOString()
                }),
                output: JSON.stringify({ analysisSessionId: id, purpose: request.purpose, scope, phase: 'QUEUED' }),
                reasoning: 'Đã tiếp nhận phiên phân tích kho độc lập, đang chờ xử lý nền.'
            }
        });

        await tx.systemSetting.upsert({
            where: { key: activeKey(request.purpose) },
            create: { key: activeKey(request.purpose), value: id },
            update: { value: id }
        });
        const meta: AnalysisSessionMeta = {
            version: 0,
            id,
            actorId,
            purpose: request.purpose,
            scope,
            request,
            phase: 'QUEUED',
            createdAt,
            logId: log.id,
            totalCount: 0,
            checkedCount: 0,
            skippedSafeCount: 0
        };
        await saveMeta(tx, meta);
        await tx.systemSetting.upsert({
            where: { key: latestKey(request.purpose) },
            create: { key: latestKey(request.purpose), value: id },
            update: { value: id }
        });
        return toPublicStatus({ ...meta, items: {} });
    });
}

export async function getInventoryAnalysisStatus(query: {
    purpose?: InventoryAnalysisPurpose;
    sessionId?: string;
}): Promise<InventoryAnalysisSessionStatus> {
    if (query.sessionId) {
        const meta = await loadMetaById(prisma, query.sessionId);
        if (!meta) throw new AgentHttpError(404, 'Không tìm thấy phiên phân tích kho.');
        const session = await loadSession(prisma, meta.id);
        return toPublicStatus(session);
    }
    if (!query.purpose) throw new AgentHttpError(400, 'Cần chỉ định phạm vi phân tích kho.');
    const meta = await loadLatestMeta(prisma, query.purpose);
    if (!meta) return { running: false, session: null };
    const session = await loadSession(prisma, meta.id);
    return toPublicStatus(session);
}

export async function retryFailedInventoryAnalysisItems(
    sessionId: string,
    actorId: string
): Promise<InventoryAnalysisSessionStatus> {
    const initial = await loadMetaById(prisma, sessionId);
    if (!initial) throw new AgentHttpError(404, 'Không tìm thấy phiên phân tích kho.');

    return locked(initial.purpose, async tx => {
        const session = await loadSession(tx, sessionId);
        if (!session) throw new AgentHttpError(404, 'Không tìm thấy phiên phân tích kho.');
        if (isRunningPhase(session.phase)) {
            throw new AgentHttpError(409, 'Phiên phân tích kho đang chạy; chưa thể thử lại.');
        }
        const failedItems = Object.values(session.items).filter(entry => entry.progress.state === 'FAILED');
        if (failedItems.length === 0) {
            throw new AgentHttpError(409, 'Không có mặt hàng thất bại nào cần thử lại.');
        }

        for (const entry of failedItems) {
            await tx.systemSetting.deleteMany({
                where: { key: itemKey(session.id, entry.progress.itemType, entry.progress.itemId) }
            });
            delete session.items[`${entry.progress.itemType}:${entry.progress.itemId}`];
        }

        session.phase = 'QUEUED';
        session.finishedAt = undefined;
        session.owner = undefined;
        session.leaseUntil = undefined;
        session.warning = undefined;
        await saveMeta(tx, session);
        await tx.systemSetting.upsert({
            where: { key: activeKey(session.purpose) },
            create: { key: activeKey(session.purpose), value: session.id },
            update: { value: session.id }
        });

        await tx.agentLog.create({
            data: {
                action: 'INVENTORY_ANALYSIS_RETRY_FAILED',
                result: 'SUCCESS',
                createdBy: actorId,
                triggered_at: new Date(),
                reference_type: 'InventoryAnalysis',
                reference_id: session.id,
                input: JSON.stringify({
                    analysisSessionId: session.id,
                    purpose: session.purpose,
                    retriedItemIds: failedItems.map(f => f.progress.itemId)
                }),
                reasoning: `ADMIN yêu cầu phân tích lại ${failedItems.length} mặt hàng thất bại.`
            }
        });

        return toPublicStatus(session);
    });
}

export type InventoryAnalysisExecutionHandle = {
    sessionId: string;
    purpose: InventoryAnalysisPurpose;
    scope: InventoryAnalysisScope;
    actorId: string;
    logId: string;
    existingItems: Record<string, StoredAnalysisItem>;
    setTotals(totalCount: number, checkedCount: number, skippedSafeCount: number): Promise<void>;
    persistItem(progress: InventoryAnalysisItemProgress, itemResult?: InventoryAnalysisResult): Promise<void>;
    assertOwner(): Promise<void>;
};

async function claimNextForPurpose(purpose: InventoryAnalysisPurpose): Promise<AnalysisSession | null> {
    const cfg = getScanConfig();
    // Recheck under lock before claiming. Idle polls need no transaction.
    const hint = await prisma.systemSetting.findUnique({ where: { key: activeKey(purpose) } });
    const candidate = hint?.value ? await loadMetaById(prisma, hint.value) : await loadLatestMeta(prisma, purpose);
    if (!candidate || !isRunningPhase(candidate.phase) || (candidate.leaseUntil ?? 0) > Date.now()) return null;
    const claimed = await locked(purpose, async tx => {
        const activeRow = await tx.systemSetting.findUnique({ where: { key: activeKey(purpose) } });
        const candidateId = activeRow?.value;
        const meta = candidateId ? await loadMetaById(tx, candidateId) : await loadLatestMeta(tx, purpose);
        if (!meta || !isRunningPhase(meta.phase) || (meta.leaseUntil ?? 0) > Date.now()) return null;

        meta.phase = 'RUNNING';
        meta.owner = randomUUID();
        meta.leaseUntil = Date.now() + cfg.leaseMs;
        await saveMeta(tx, meta);
        return meta;
    });
    if (!claimed) return null;
    const items = await loadItems(prisma, claimed.id);
    console.info('[InventoryAnalysis] claimed', { pid: process.pid, sessionId: claimed.id, resumedItems: Object.keys(items).length });
    return { ...claimed, items };
}

async function finalizeSession(
    tx: Prisma.TransactionClient,
    session: AnalysisSession,
    phase: InventoryAnalysisSessionPhase,
    result?: InventoryAnalysisResult,
    warning?: string
) {
    session.phase = phase;
    session.finishedAt = Date.now();
    session.owner = undefined;
    session.leaseUntil = undefined;
    session.result = result;
    session.warning = warning;
    await saveMeta(tx, session);
    await tx.systemSetting.deleteMany({ where: { key: activeKey(session.purpose), value: session.id } });

    await tx.agentLog.update({
        where: { id: session.logId },
        data: {
            result: phase === 'COMPLETED' ? 'SUCCESS' : phase === 'PARTIAL' ? 'SKIPPED' : 'FAILED',
            reasoning: warning ?? (result
                ? `Hoàn tất phân tích kho (${result.verificationStatus}): ${result.findings.length} nhận định, ${result.recommendations.length} đề xuất.`
                : 'Phiên phân tích kho không hoàn tất.'),
            output: JSON.stringify({
                analysisSessionId: session.id,
                analysisId: result?.analysisId ?? session.id,
                purpose: session.purpose,
                scope: session.scope,
                phase,
                verificationStatus: result?.verificationStatus ?? 'UNVERIFIED',
                graphId: result?.graphId ?? null,
                auditRef: result?.auditRef ?? session.logId,
                checkpointRef: result?.checkpointRef ?? null,
                summary: result?.summary ?? {
                    totalChecked: session.checkedCount,
                    skippedSafe: session.skippedSafeCount,
                    analyzed: Object.values(session.items).filter(i => ['SUCCEEDED', 'REUSED'].includes(i.progress.state)).length,
                    failed: Object.values(session.items).filter(i => i.progress.state === 'FAILED').length,
                    invalidRecipeProducts: 0,
                    affectedPreparedProducts: 0
                },
                findingsCount: result?.findings.length ?? 0,
                recommendationsCount: result?.recommendations.length ?? 0,
                limitations: result?.limitations ?? [],
                warning
            })
        }
    });
}

function handleFor(session: AnalysisSession): InventoryAnalysisExecutionHandle {
    const cfg = getScanConfig();
    const owner = session.owner!;

    const mutateMeta = async (fn: (current: AnalysisSessionMeta) => void) => locked(session.purpose, async tx => {
        const current = await loadMetaById(tx, session.id);
        if (!current || current.owner !== owner || !isRunningPhase(current.phase) || (current.leaseUntil ?? 0) <= Date.now()) {
            throw new Error('ANALYSIS_LEASE_LOST');
        }
        fn(current);
        current.leaseUntil = Date.now() + cfg.leaseMs;
        await saveMeta(tx, current);
    });

    return {
        sessionId: session.id,
        purpose: session.purpose,
        scope: session.scope,
        actorId: session.actorId,
        logId: session.logId,
        existingItems: session.items,
        setTotals: (totalCount, checkedCount, skippedSafeCount) => mutateMeta(current => {
            current.totalCount = totalCount;
            current.checkedCount = checkedCount;
            current.skippedSafeCount = skippedSafeCount;
        }),
        persistItem: async (progress, itemResult) => {
            const current = await loadMetaById(prisma, session.id);
            if (!current || current.owner !== owner || current.phase !== 'RUNNING' || (current.leaseUntil ?? 0) <= Date.now()) {
                throw new Error('ANALYSIS_LEASE_LOST');
            }
            const saved = await saveAnalysisItemOptimistic(session.id, progress, itemResult);
            session.items[`${progress.itemType}:${progress.itemId}`] = saved;
        },
        assertOwner: () => mutateMeta(() => undefined)
    };
}

export async function recoverInventoryAnalysisOnStartup(): Promise<void> {
    for (const purpose of ALL_PURPOSES) {
        const latest = await loadLatestMeta(prisma, purpose);
        if (latest && latest.phase === 'RUNNING' && (latest.leaseUntil ?? 0) <= Date.now()) {
            await locked(purpose, async tx => {
                const current = await loadMetaById(tx, latest.id);
                if (!current || current.phase !== 'RUNNING' || (current.leaseUntil ?? 0) > Date.now()) return;
                current.phase = 'QUEUED';
                current.owner = undefined;
                current.leaseUntil = undefined;
                await saveMeta(tx, current);
            });
        }
    }
}

export function startInventoryAnalysisWorker(
    runner: (
        request: InventoryAnalysisRequest,
        handle: InventoryAnalysisExecutionHandle
    ) => Promise<{ phase: InventoryAnalysisSessionPhase; result?: InventoryAnalysisResult; warning?: string }>
) {
    const cfg = getScanConfig();
    let busy = false;
    let stopped = false;

    const processNext = async () => {
        if (busy || stopped) return;
        busy = true;
        try {
            for (const purpose of ALL_PURPOSES) {
                if (stopped) break;
                const session = await claimNextForPurpose(purpose);
                if (!session) continue;

                const handle = handleFor(session);
                let hbBusy = false;
                const heartbeat = setInterval(() => {
                    if (hbBusy) return;
                    hbBusy = true;
                    void handle.assertOwner()
                        .catch(err => console.warn('[InventoryAnalysis] heartbeat', err instanceof Error ? err.message : 'FAILED'))
                        .finally(() => { hbBusy = false; });
                }, cfg.heartbeatIntervalMs);

                try {
                    let outcome: { phase: InventoryAnalysisSessionPhase; result?: InventoryAnalysisResult; warning?: string };
                    try {
                        outcome = await runner(session.request, handle);
                    } catch (err) {
                        console.error('[InventoryAnalysis] runner failed', session.id, err instanceof Error ? err.message : 'FAILED');
                        outcome = {
                            phase: 'FAILED',
                            warning: 'Phiên phân tích kho gặp lỗi kỹ thuật. Kiểm tra nhật ký hoặc thử lại.'
                        };
                    }
                    await locked(purpose, async tx => {
                        const current = await loadSession(tx, session.id);
                        if (!current || current.owner !== session.owner || (current.leaseUntil ?? 0) <= Date.now()) return;
                        await finalizeSession(tx, current, outcome.phase, outcome.result, outcome.warning);
                    });
                } finally {
                    clearInterval(heartbeat);
                }
            }
        } catch (err) {
            console.error('[InventoryAnalysis] worker error', err instanceof Error ? err.name : 'FAILED');
        } finally {
            busy = false;
        }
    };

    const timer = setInterval(() => void processNext(), cfg.pollIntervalMs);
    void processNext();
    return () => { stopped = true; clearInterval(timer); };
}
