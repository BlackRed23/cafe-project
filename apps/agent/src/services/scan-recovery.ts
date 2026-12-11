import { z } from 'zod';
import { prisma } from '@cafe-project/database';
import { getScanConfig } from '../config/scan-config';
import { backendReadBaseUrl } from '../integrations/backend/demand-risk';
import { requireInternalSecret } from '../internal-auth';
import {
    locked,
    load,
    saveMeta,
    finalize,
    saveItemOptimistic,
    type Session
} from './purchase-scan-session';
import { isTechnicalScanFailure } from './scan-error-classifier';

const reconcileResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        found: z.boolean(),
        requests: z.array(z.object({
            idempotencyKey: z.string(),
            requestHash: z.string(),
            purchaseRequestId: z.string(),
            requestNumber: z.string(),
            requestStatus: z.enum(['PENDING', 'APPROVED', 'SENT', 'RECEIVED', 'COMPLETED', 'REJECTED', 'MERGED']),
            supplierId: z.string().nullable(),
            supplierName: z.string()
        }))
    })
});

export async function fetchBackendReconcile(params: string | { scanSessionId?: string; idempotencyKey?: string }) {
    const query = typeof params === 'string' ? { scanSessionId: params } : params;
    const url = new URL('/api/agent/internal/procurement-milp/reconcile', backendReadBaseUrl());
    if (query.scanSessionId) url.searchParams.set('scanSessionId', query.scanSessionId);
    if (query.idempotencyKey) url.searchParams.set('idempotencyKey', query.idempotencyKey);
    const response = await fetch(url, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { 'x-agent-internal-token': requireInternalSecret() }
    });
    if (!response.ok) throw new Error(`RECONCILE_HTTP_${response.status}`);
    return reconcileResponseSchema.parse(await response.json()).data;
}

async function resetExpiredRunningItems(session: Session) {
    const cfg = getScanConfig();
    for (const saved of Object.values(session.completed)) {
        const item = saved.item;
        if (!item.verified && item.attempts < cfg.itemMaxAttempts && isTechnicalScanFailure(item)) {
            // Leave eligible for retry in the next worker pass
            continue;
        }
    }
}

export async function reconcileSessionWithBackend(sessionId: string): Promise<boolean> {
    const cfg = getScanConfig();
    let reconcileData: Awaited<ReturnType<typeof fetchBackendReconcile>>;
    try {
        reconcileData = await fetchBackendReconcile(sessionId);
    } catch (error) {
        console.warn('[ScanRecovery] Backend reconcile unreachable for', sessionId, error instanceof Error ? error.message : 'FAILED');
        await locked(async tx => {
            const current = await load(tx, sessionId);
            if (!current || !['AGGREGATING', 'UNCONFIRMED'].includes(current.phase)) return;
            current.phase = 'UNCONFIRMED';
            current.reconcileAttempts = (current.reconcileAttempts ?? 0) + 1;
            current.warning = 'Không kết nối được Backend để đối soát kết quả lập PR. Hệ thống sẽ tự đối soát lại.';
            await saveMeta(tx, current);
        });
        return false;
    }

    return locked(async tx => {
        const current = await load(tx, sessionId);
        if (!current || !['AGGREGATING', 'UNCONFIRMED'].includes(current.phase)) return false;

        if (reconcileData.found && reconcileData.requests.length > 0) {
            const createdPurchaseRequests = reconcileData.requests.map(r => ({
                id: r.purchaseRequestId,
                requestNumber: r.requestNumber,
                supplierName: r.supplierName,
                status: r.requestStatus
            }));
            const items = Object.values(current.completed).map(saved => {
                const item = { ...saved.item };
                if (saved.read?.plan.decision === 'READY' && (!item.purchase || item.purchase.state === 'UNCONFIRMED')) {
                    const first = reconcileData.requests[0]!;
                    item.purchase = {
                        state: 'CREATED',
                        request: {
                            status: 'CREATED',
                            purchaseRequestId: first.purchaseRequestId,
                            requestNumber: first.requestNumber,
                            requestStatus: first.requestStatus,
                            supplierId: first.supplierId ?? '',
                            supplierName: first.supplierName,
                            quantity: saved.read.plan.plan?.quantity ?? 1,
                            unitPrice: saved.read.plan.plan?.unitPrice ?? '0.00',
                            message: 'Đã đối soát PR chờ ADMIN duyệt sau khi khôi phục.'
                        }
                    };
                }
                return item;
            });
            for (const item of items) {
                const saved = current.completed[`${item.kind}:${item.id}`];
                await saveItemOptimistic(current.id, item, saved?.read);
            }
            const verifiedCount = items.filter(i => i.verified).length;
            await finalize(tx, current, 'COMPLETED', {
                scanSessionId: current.id,
                sessionStatus: 'PURCHASE_SCAN_COMPLETED',
                scanSummary: {
                    scope: current.request.scope,
                    total: current.targets?.length ?? items.length,
                    skippedSafe: current.skippedSafe,
                    verified: verifiedCount,
                    failed: items.length - verifiedCount,
                    purchaseRequestsCreated: createdPurchaseRequests.length,
                    purchaseBlocked: 0,
                    items
                }
            });
            console.info(`[ScanRecovery] Reconciled session ${current.id} -> COMPLETED (${createdPurchaseRequests.length} PRs)`);
            return true;
        }

        if (current.phase === 'AGGREGATING') {
            current.phase = 'QUEUED';
            current.owner = undefined;
            current.leaseUntil = undefined;
            await saveMeta(tx, current);
            console.info(`[ScanRecovery] Session ${current.id} had no PR in Backend; re-queued from AGGREGATING`);
            return true;
        }

        if ((current.reconcileAttempts ?? 0) >= cfg.reconcileMaxRetries) {
            return false;
        }
        current.reconcileAttempts = (current.reconcileAttempts ?? 0) + 1;
        await saveMeta(tx, current);
        return false;
    });
}

export async function recoverScanOnStartup(): Promise<void> {
    const latest = await prisma.systemSetting.findUnique({ where: { key: 'agent.inventory-scan.latest' } });
    if (!latest?.value) return;
    const session = await locked(async tx => load(tx, latest.value));
    if (!session) return;

    if (session.phase === 'RUNNING' && (session.leaseUntil ?? 0) <= Date.now()) {
        await resetExpiredRunningItems(session);
        await locked(async tx => {
            const current = await load(tx, session.id);
            if (!current || current.phase !== 'RUNNING' || (current.leaseUntil ?? 0) > Date.now()) return;
            current.phase = 'QUEUED';
            current.owner = undefined;
            current.leaseUntil = undefined;
            await saveMeta(tx, current);
            console.info(`[ScanRecovery] Reset expired RUNNING session ${current.id} to QUEUED`);
        });
        return;
    }

    if (session.phase === 'AGGREGATING' || session.phase === 'UNCONFIRMED') {
        await reconcileSessionWithBackend(session.id);
    }
}
