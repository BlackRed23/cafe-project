import { randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@cafe-project/database';
import type { ScanPhase, ScanScope, ScanItemKind } from '@cafe-project/types';
import { AgentHttpError } from '../errors/http-error';
import { getScanConfig } from '../config/scan-config';
import type { PurchaseScanOutcome, PurchaseReadSource } from '../workflows/orchestration/pending-purchase-graph';

export type ScanTarget = { id: string; name: string; kind: ScanItemKind };
export type PurchaseScanItem = ScanTarget & {
    verified: boolean; graphId?: string; reason?: string; reasonCode?: string;
    attempts: number; previousGraphId?: string; purchase?: PurchaseScanOutcome;
    failureType?: 'TECHNICAL' | 'BUSINESS';
    reused?: boolean;
    excluded?: boolean;
    stock?: {
        physical: string; reserved: string; available: string; threshold: string;
        shortage: string; unit: string; batchCount: number; expired: string;
        qualityHold?: string; nearExpiry: boolean; supplierCount?: number; openPurchaseRequestCount?: number;
    };
};
export type PurchaseScanRequest = { scope: ScanScope; ingredientIds?: string[]; productIds?: string[] };
export type SavedItem = { version?: number; item: PurchaseScanItem; read?: PurchaseReadSource; savedAt: number };
export type ScanResult = {
    scanSessionId?: string; sessionStatus?: string; activeScanSessionId?: string;
    scanSummary?: {
        scope: ScanScope; total: number; skippedSafe: number; verified: number; failed: number;
        purchaseRequestsCreated: number; purchaseBlocked: number; items: PurchaseScanItem[];
    };
};
export type SessionMeta = {
    version: number;
    id: string; actorId: string; request: PurchaseScanRequest; phase: ScanPhase;
    createdAt: number; finishedAt?: number; owner?: string; leaseUntil?: number;
    logId: string; targets?: ScanTarget[]; skippedSafe: number;
    result?: ScanResult; warning?: string;
    reconcileAttempts?: number;
};
export type Session = SessionMeta & {
    completed: Record<string, SavedItem>;
};

const PREFIX = 'agent.inventory-scan.';
const SCAN_PREFIX = 'agent.scan.';
const LATEST = PREFIX + 'latest';
const ACTIVE_KEY = SCAN_PREFIX + 'active';
const LOCK = 'agent:manual-ai-purchase-proposal';

export const metaKey = (id: string) => `${SCAN_PREFIX}${id}.meta`;
export const itemKey = (id: string, kind: ScanItemKind, itemId: string) => `${SCAN_PREFIX}${id}.item.${kind}.${itemId}`;
const itemPrefix = (id: string) => `${SCAN_PREFIX}${id}.item.`;
const legacySessionKey = (id: string) => `${PREFIX}session.${id}`;

export const scanTargetKey = (target: ScanTarget) => target.kind + ':' + target.id;
export const validScanSessionId = (value: string) => /^scan_[0-9]+_[a-f0-9]{16}$/.test(value);
const isRunningPhase = (phase?: ScanPhase) => Boolean(phase && (phase === 'QUEUED' || phase === 'RUNNING' || phase === 'AGGREGATING'));
const running = (session?: SessionMeta | null) => Boolean(session && isRunningPhase(session.phase));

type DbClient = Prisma.TransactionClient | typeof prisma;

async function locked<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    // Only serialize queue/meta state transitions. Never hold a transaction across a graph or a provider call.
    const start = Date.now();
    let poolMs = 0, lockMs: number | undefined;
    return prisma.$transaction(async tx => {
        poolMs = Date.now() - start;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK}, 0))::text`;
        lockMs = Date.now() - start - poolMs;
        return fn(tx);
    }, { maxWait: 5000, timeout: 10000 }).finally(() => {
        if (Date.now() - start >= 1000 || process.env.AGENT_LOG_TRANSACTIONS === 'YES')
            console.info('[AgentTransaction]', { worker: 'purchase-scan-session', pid: process.pid,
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

async function loadMeta(db: DbClient, id?: string): Promise<SessionMeta | null> {
    const latest = id ?? (await db.systemSetting.findUnique({ where: { key: LATEST } }))?.value;
    if (!latest) return null;
    if (!validScanSessionId(latest)) throw new Error('INVALID_SCAN_SESSION');
    const row = await db.systemSetting.findUnique({ where: { key: metaKey(latest) } });
    if (row) {
        const meta = JSON.parse(row.value) as SessionMeta;
        if (meta.id !== latest || !meta.logId || !meta.request) throw new Error('INVALID_SCAN_SESSION');
        return meta;
    }
    const legacy = await db.systemSetting.findUnique({ where: { key: legacySessionKey(latest) } });
    if (!legacy) return null;
    const parsed = JSON.parse(legacy.value) as Session;
    if (parsed.id !== latest || !parsed.logId || !parsed.request) throw new Error('INVALID_SCAN_SESSION');
    return { ...parsed, version: parsed.version ?? 1 };
}

async function loadItems(db: DbClient, id: string): Promise<Record<string, SavedItem>> {
    const rows = await db.systemSetting.findMany({
        where: { key: { startsWith: itemPrefix(id) } }
    });
    const completed: Record<string, SavedItem> = {};
    for (const row of rows) {
        const saved = JSON.parse(row.value) as SavedItem;
        if (saved?.item) completed[scanTargetKey(saved.item)] = saved;
    }
    if (rows.length === 0) {
        const legacy = await db.systemSetting.findUnique({ where: { key: legacySessionKey(id) } });
        if (legacy) {
            const parsed = JSON.parse(legacy.value) as Session;
            if (parsed.completed) return parsed.completed;
        }
    }
    return completed;
}

async function load(db: DbClient, id?: string): Promise<Session | null> {
    const meta = await loadMeta(db, id);
    if (!meta) return null;
    const completed = await loadItems(db, meta.id);
    return { ...meta, completed };
}

async function saveMeta(db: DbClient, meta: SessionMeta): Promise<number> {
    const expected = meta.version ?? 0;
    const payload = (version: number): SessionMeta => {
        const copy = { ...meta, version };
        delete (copy as Partial<Session>).completed;
        return copy;
    };
    const nextVersion = await saveOptimistic(db, metaKey(meta.id), expected, payload);
    meta.version = nextVersion;
    return nextVersion;
}

export async function saveItemOptimistic(
    sessionId: string,
    item: PurchaseScanItem,
    read?: PurchaseReadSource
): Promise<SavedItem> {
    const key = itemKey(sessionId, item.kind, item.id);
    for (let attempt = 0; attempt < 3; attempt++) {
        const existing = await prisma.systemSetting.findUnique({ where: { key } });
        const expectedVersion = existing ? ((JSON.parse(existing.value) as SavedItem).version ?? 1) : 0;
        const savedAt = Date.now();
        try {
            const nextVersion = await saveOptimistic(prisma, key, expectedVersion, (version) => ({
                version,
                item,
                ...(read ? { read } : {}),
                savedAt,
            }));
            return { version: nextVersion, item, read, savedAt };
        } catch (error) {
            if (error instanceof Error && error.message === 'OPTIMISTIC_CONFLICT' && attempt < 2) {
                continue;
            }
            throw error;
        }
    }
    throw new Error('OPTIMISTIC_CONFLICT');
}

async function cooldown(tx: Prisma.TransactionClient) {
    const cfg = getScanConfig();
    const last = await tx.agentLog.findFirst({
        where: { action: 'AI_PURCHASE_PROPOSAL_COMPLETED' },
        orderBy: { triggered_at: 'desc' },
        select: { triggered_at: true }
    });
    return last ? Math.max(0, Math.ceil((last.triggered_at.getTime() + cfg.cooldownMs - Date.now()) / 1000)) : 0;
}

function publicSession(session: Session | null) {
    if (!session) return null;
    const items = Object.values(session.completed).map(value => value.item);
    return {
        id: session.id,
        scope: session.request.scope,
        phase: session.phase,
        createdAt: session.createdAt,
        finishedAt: session.finishedAt,
        total: session.targets?.length ?? null,
        completed: items.length,
        verified: items.filter(item => item.verified).length,
        failed: items.filter(item => !item.verified).length,
        skippedSafe: session.skippedSafe,
        items,
        result: session.result,
        warning: session.warning
    };
}

async function status(tx: Prisma.TransactionClient, session: Session | null) {
    const current = await loadMeta(tx);
    return { running: running(current), cooldownRemainingSeconds: await cooldown(tx), session: publicSession(session) };
}

export const getPurchaseScanStatus = (id?: string) => locked(async tx => {
    const session = await load(tx, id);
    if (id && !session) throw new AgentHttpError(404, 'Không tìm thấy phiên quét.');
    return status(tx, session);
});

// Legacy synchronous scan (POST /internal/agent/scan-inventory) shares the same
// DB lock row (ACTIVE_KEY) as queued sessions; liveness is a renewable lease,
// never process memory.
const SYNC_LEASE_KEY = SCAN_PREFIX + 'sync-lease';
type SyncLease = { id: string; triggerType: string; startedAt: number; leaseUntil: number };
export type SyncScanLock =
    | { acquired: true }
    | { acquired: false; activeScanSessionId: string; activeTriggerType: string | null; startedAt: number | null };

async function readSyncLease(tx: Prisma.TransactionClient, id: string): Promise<SyncLease | null> {
    const row = await tx.systemSetting.findUnique({ where: { key: SYNC_LEASE_KEY } });
    if (!row) return null;
    try {
        const lease = JSON.parse(row.value) as SyncLease;
        return lease.id === id ? lease : null;
    } catch { return null; }
}

/** Returns the live holder of ACTIVE_KEY, or null after clearing a stale row. */
async function activeHolder(tx: Prisma.TransactionClient) {
    const activeRow = await tx.systemSetting.findUnique({ where: { key: ACTIVE_KEY } });
    if (!activeRow) return null;
    if (validScanSessionId(activeRow.value)) {
        const session = await load(tx, activeRow.value);
        if (running(session)) return { kind: 'QUEUED' as const, session: session!,
            id: session!.id, triggerType: 'MANUAL_ADMIN_SCAN', startedAt: session!.createdAt };
    } else {
        const lease = await readSyncLease(tx, activeRow.value);
        if (lease && lease.leaseUntil > Date.now()) return { kind: 'SYNC' as const, session: null,
            id: lease.id, triggerType: lease.triggerType, startedAt: lease.startedAt };
    }
    await tx.systemSetting.deleteMany({ where: { key: { in: [ACTIVE_KEY, SYNC_LEASE_KEY] } } });
    return null;
}

const hasDurableSettingStore = () =>
    typeof prisma.$transaction === 'function' && Boolean(prisma.systemSetting);

export async function acquireSyncScanLock(id: string, triggerType: string): Promise<SyncScanLock> {
    if (!hasDurableSettingStore()) return { acquired: true };
    const cfg = getScanConfig();
    return locked(async tx => {
        const holder = await activeHolder(tx);
        const latest = holder ? null : await loadMeta(tx);
        if (holder || running(latest)) {
            return { acquired: false, activeScanSessionId: holder?.id ?? latest!.id,
                activeTriggerType: holder?.triggerType ?? 'MANUAL_ADMIN_SCAN',
                startedAt: holder?.startedAt ?? latest!.createdAt };
        }
        const now = Date.now();
        await tx.systemSetting.create({ data: { key: ACTIVE_KEY, value: id } });
        const lease: SyncLease = { id, triggerType, startedAt: now, leaseUntil: now + cfg.leaseMs };
        await tx.systemSetting.upsert({ where: { key: SYNC_LEASE_KEY },
            create: { key: SYNC_LEASE_KEY, value: JSON.stringify(lease) }, update: { value: JSON.stringify(lease) } });
        return { acquired: true };
    });
}

export async function renewSyncScanLock(id: string): Promise<boolean> {
    if (!hasDurableSettingStore()) return true;
    const cfg = getScanConfig();
    return locked(async tx => {
        const activeRow = await tx.systemSetting.findUnique({ where: { key: ACTIVE_KEY } });
        const lease = await readSyncLease(tx, id);
        if (activeRow?.value !== id || !lease) return false;
        await tx.systemSetting.update({ where: { key: SYNC_LEASE_KEY },
            data: { value: JSON.stringify({ ...lease, leaseUntil: Date.now() + cfg.leaseMs }) } });
        return true;
    });
}

export async function releaseSyncScanLock(id: string): Promise<void> {
    if (!hasDurableSettingStore()) return;
    await locked(async tx => {
        const lease = await readSyncLease(tx, id);
        await tx.systemSetting.deleteMany({ where: { key: ACTIVE_KEY, value: id } });
        if (lease) await tx.systemSetting.deleteMany({ where: { key: SYNC_LEASE_KEY } });
    });
}

export async function enqueuePurchaseScan(actorId: string, request: PurchaseScanRequest) {
    return locked(async tx => {
        const holder = await activeHolder(tx);
        if (holder?.kind === 'QUEUED') return status(tx, holder.session);
        if (holder?.kind === 'SYNC') return { ...await status(tx, await load(tx)), running: true };
        const latest = await load(tx);
        if (running(latest) || await cooldown(tx) > 0) return status(tx, latest);

        const id = 'scan_' + Date.now() + '_' + randomUUID().replace(/-/g, '').slice(0, 16);
        const createdAt = Date.now();
        const log = await tx.agentLog.create({
            data: {
                action: 'SCAN_INVENTORY_SESSION',
                result: 'RUNNING',
                createdBy: actorId,
                triggered_at: new Date(createdAt),
                reference_type: 'AgentScan',
                reference_id: id,
                input: JSON.stringify({
                    scanSessionId: id,
                    triggerType: 'MANUAL_ADMIN_SCAN',
                    sourceType: 'AI_PURCHASE_PROPOSAL',
                    createPendingPurchaseRequests: true,
                    scope: request.scope,
                    startedAt: new Date(createdAt).toISOString()
                }),
                output: JSON.stringify({ scanSessionId: id, phase: 'QUEUED' }),
                reasoning: 'Đã lưu phiên quét, đang chờ Agent xử lý.'
            }
        });

        await tx.systemSetting.create({ data: { key: ACTIVE_KEY, value: id } });
        const meta: SessionMeta = {
            version: 0,
            id,
            actorId,
            request,
            phase: 'QUEUED',
            createdAt,
            logId: log.id,
            skippedSafe: 0
        };
        await saveMeta(tx, meta);
        await tx.systemSetting.upsert({ where: { key: LATEST }, create: { key: LATEST, value: id }, update: { value: id } });
        return status(tx, { ...meta, completed: {} });
    });
}

export async function saveScanItems(tx: Prisma.TransactionClient, session: Session, items: PurchaseScanItem[]) {
    for (const item of items) {
        const stored = session.completed[scanTargetKey(item)];
        if (stored) {
            stored.item = item;
            stored.version = await saveOptimistic(tx, itemKey(session.id, item.kind, item.id), stored.version ?? 0, (version) => ({
                version,
                item,
                ...(stored.read ? { read: stored.read } : {}),
                savedAt: stored.savedAt
            }));
        }
    }
}

async function finalize(
    tx: Prisma.TransactionClient,
    session: Session,
    phase: ScanPhase,
    result?: ScanResult,
    warning?: string
) {
    session.phase = phase;
    session.finishedAt = Date.now();
    session.owner = undefined;
    session.leaseUntil = undefined;
    await saveScanItems(tx, session, result?.scanSummary?.items ?? []);
    session.result = result;
    if (result?.scanSummary?.items.some(item => item.purchase?.state === 'UNCONFIRMED')) {
        session.phase = 'UNCONFIRMED';
        phase = 'UNCONFIRMED';
    }
    session.warning = warning;
    await saveMeta(tx, session);
    await tx.systemSetting.deleteMany({ where: { key: ACTIVE_KEY, value: session.id } });
    const cfg = getScanConfig();
    if (!result) {
        await tx.agentLog.update({
            where: { id: session.logId },
            data: {
                result: phase === 'BLOCKED' ? 'SKIPPED' : 'FAILED',
                reasoning: warning,
                output: JSON.stringify({ scanSessionId: session.id, phase, completed: Object.keys(session.completed).length, warning })
            }
        });
    }
    await tx.agentLog.create({
        data: {
            action: 'AI_PURCHASE_PROPOSAL_COMPLETED',
            result: phase === 'COMPLETED' ? 'SUCCESS' : phase === 'PARTIAL' || phase === 'BLOCKED' ? 'SKIPPED' : 'FAILED',
            createdBy: session.actorId,
            triggered_at: new Date(),
            reference_type: 'AgentScan',
            reference_id: session.id,
            output: JSON.stringify({
                scanSessionId: session.id,
                sessionStatus: phase,
                cooldownSeconds: Math.round(cfg.cooldownMs / 1000),
                warning
            })
        }
    });
}

async function claim() {
    const candidate = await loadMeta(prisma);
    if (!candidate || !running(candidate) || (candidate.leaseUntil ?? 0) > Date.now()) return null;
    if (candidate.phase === 'AGGREGATING') {
        const { reconcileSessionWithBackend } = await import('./scan-recovery');
        await reconcileSessionWithBackend(candidate.id);
        return null;
    }
    const cfg = getScanConfig();
    return locked(async tx => {
        const session = await load(tx);
        if (!session || !running(session) || (session.leaseUntil ?? 0) > Date.now()) return null;
        if (session.phase === 'AGGREGATING') return null; // Reconcile outside this lock on next poll.
        session.phase = 'RUNNING';
        session.owner = randomUUID();
        session.leaseUntil = Date.now() + cfg.leaseMs;
        await saveMeta(tx, session);
        return session;
    });
}

export type ScanExecution = {
    id: string; owner: string; logId: string; targets?: ScanTarget[]; skippedSafe: number;
    completed: Record<string, SavedItem>;
    initialize(targets: ScanTarget[], skippedSafe: number): Promise<void>;
    persist(item: PurchaseScanItem, read?: PurchaseReadSource): Promise<void>;
    beginAggregation(): Promise<void>;
    assertOwner(): Promise<void>;
};

function executionFor(session: Session): ScanExecution {
    const cfg = getScanConfig();
    const owner = session.owner!;
    const mutateMeta = async (fn: (current: SessionMeta, itemsCount: number) => void | Promise<void>) => locked(async tx => {
        const current = await loadMeta(tx, session.id);
        if (!current || current.owner !== owner || !running(current) || (current.leaseUntil ?? 0) <= Date.now()) {
            throw new Error('SCAN_LEASE_LOST');
        }
        const itemsCount = await tx.systemSetting.count({ where: { key: { startsWith: itemPrefix(session.id) } } });
        await fn(current, itemsCount);
        current.leaseUntil = Date.now() + cfg.leaseMs;
        await saveMeta(tx, current);
    });

    return {
        id: session.id,
        owner,
        logId: session.logId,
        targets: session.targets,
        skippedSafe: session.skippedSafe,
        completed: session.completed,
        initialize: (targets, skippedSafe) => mutateMeta(current => {
            if (!current.targets) {
                current.targets = targets;
                current.skippedSafe = skippedSafe;
            }
        }),
        persist: async (item, read) => {
            const current = await loadMeta(prisma, session.id);
            if (!current || current.owner !== owner || current.phase !== 'RUNNING' || (current.leaseUntil ?? 0) <= Date.now()) {
                throw new Error('SCAN_LEASE_LOST');
            }
            if (!current.targets?.some(target => scanTargetKey(target) === scanTargetKey(item))) {
                throw new Error('INVALID_SCAN_PROGRESS');
            }
            const saved = await saveItemOptimistic(session.id, item, read);
            session.completed[scanTargetKey(item)] = saved;
        },
        beginAggregation: () => mutateMeta((current, itemsCount) => {
            if (current.phase !== 'RUNNING' || !current.targets || current.targets.length !== itemsCount) {
                throw new Error('SCAN_INCOMPLETE');
            }
            current.phase = 'AGGREGATING';
        }),
        assertOwner: () => mutateMeta(() => undefined)
    };
}

export function startPurchaseScanWorker(run: (actorId: string, request: PurchaseScanRequest, execution: ScanExecution) => Promise<ScanResult>) {
    const cfg = getScanConfig();
    let busy = false;
    let stopped = false;
    const processNext = async () => {
        if (busy || stopped) return;
        busy = true;
        try {
            const session = await claim();
            if (!session) {
                const latest = await loadMeta(prisma);
                if (latest && latest.phase === 'UNCONFIRMED' && (latest.reconcileAttempts ?? 0) < cfg.reconcileMaxRetries) {
                    const { reconcileSessionWithBackend } = await import('./scan-recovery');
                    await reconcileSessionWithBackend(latest.id);
                }
                return;
            }
            const execution = executionFor(session);
            let heartbeatBusy = false;
            const heartbeat = setInterval(() => {
                if (heartbeatBusy) return;
                heartbeatBusy = true;
                void execution.assertOwner()
                    .catch(error => console.warn('[InventoryScan] heartbeat', error instanceof Error ? error.message : 'FAILED'))
                    .finally(() => { heartbeatBusy = false; });
            }, cfg.heartbeatIntervalMs);
            try {
                let result: ScanResult | undefined;
                try {
                    result = await run(session.actorId, session.request, execution);
                } catch (error) {
                    console.error('[InventoryScan] execution failed', session.id, error instanceof Error ? error.message : 'FAILED');
                }
                await locked(async tx => {
                    const current = await load(tx, session.id);
                    if (!current || current.owner !== session.owner || (current.leaseUntil ?? 0) <= Date.now()) return;
                    if (result?.activeScanSessionId && !result.scanSessionId && current.phase === 'RUNNING') {
                        current.phase = 'QUEUED';
                        current.owner = undefined;
                        current.leaseUntil = undefined;
                        await saveMeta(tx, current);
                        return;
                    }
                    if (!result || result.scanSessionId !== session.id) {
                        await finalize(
                            tx,
                            current,
                            current.phase === 'AGGREGATING' ? 'UNCONFIRMED' : 'FAILED',
                            undefined,
                            current.phase === 'AGGREGATING'
                                ? 'Chưa xác nhận kết quả lập PR. Kiểm tra nhật ký trước khi thử lại.'
                                : 'Phiên quét không hoàn tất. Kiểm tra nhật ký Agent.'
                        );
                    } else {
                        const phase: ScanPhase =
                            result.sessionStatus === 'PURCHASE_SCAN_COMPLETED' ? 'COMPLETED' :
                            result.sessionStatus === 'PURCHASE_SCAN_BLOCKED' ? 'BLOCKED' :
                            result.sessionStatus === 'PURCHASE_SCAN_PARTIAL' ? 'PARTIAL' : 'FAILED';
                        await finalize(tx, current, phase, result);
                    }
                });
            } finally {
                clearInterval(heartbeat);
            }
        } catch (error) {
            console.error('[InventoryScan] worker', error instanceof Error ? error.name : 'FAILED');
        } finally {
            busy = false;
        }
    };
    const timer = setInterval(() => void processNext(), cfg.pollIntervalMs);
    void processNext();
    return () => { stopped = true; clearInterval(timer); };
}

export { locked, load, loadMeta, loadItems, saveMeta, finalize, isRunningPhase, running };
